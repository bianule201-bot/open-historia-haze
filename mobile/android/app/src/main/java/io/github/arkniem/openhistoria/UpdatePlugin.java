/*! Open Historia — the app installs its own updates © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
package io.github.arkniem.openhistoria;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.util.Log;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

// The page's half is src/runtime/native/appInstaller.js. install() downloads the
// new APK into the app's cache, reporting "progress" events, and opens Android's
// installer on it; Android asks the player to confirm (and, the first time, to
// allow installs from this app), and refuses any APK not signed like this one.
// The update used to go through the phone's browser, which left a download for
// the player to find and open.
//
// The APK is large (over 1 GB), so the download takes a long time on a phone and
// a dropped connection is normal: the screen locks, the phone changes network,
// the browser-like socket is closed. The download is therefore retried by itself
// and resumes from the bytes already on disk (an HTTP Range request), and the
// partial file is kept (with its build number) so a later tap on Update continues
// where the last try stopped. Only a complete file is renamed to the APK name.
//
// The APK is kept, with the build it is (the release's build number, which is
// also its versionCode), so a player who closes the installer and taps Update
// later is not sent through the same download again; once the app is on that
// build or newer, load() deletes it.
@CapacitorPlugin(name = "OhUpdate")
public class UpdatePlugin extends Plugin {
    private static final String TAG = "OpenHistoria";
    private static final String APK_TYPE = "application/vnd.android.package-archive";
    // Tries per install() call before the error goes to the page. Each retry
    // resumes from the partial file, so no byte already downloaded is lost.
    private static final int MAX_ATTEMPTS = 30;
    private static final long RETRY_PAUSE_MS = 2500;

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private volatile boolean downloading = false;
    private volatile boolean cancelled = false;

    @Override
    public void load() {
        executor.execute(() -> {
            long installed = installedBuild();
            long kept = keptBuild();
            if (kept > 0 && kept <= installed) {
                deleteKept();
                Log.i(TAG, "The app is on build " + kept + " or newer: its downloaded update is deleted.");
            }
            long part = readLongFile(partialBuildFile());
            if (part > 0 && part <= installed) {
                partialFile().delete();
                partialBuildFile().delete();
            }
        });
    }

    @PluginMethod
    public void install(PluginCall call) {
        String address = call.getString("url", "");
        long build = call.getInt("build", 0);
        if (address == null || !address.startsWith("https://")) {
            call.reject("An update must come over https.");
            return;
        }
        if (downloading) {
            call.reject("An update is already downloading.");
            return;
        }
        downloading = true;
        cancelled = false;
        executor.execute(() -> {
            try {
                File apk = build > 0 && keptBuild() == build && apkFile().isFile() ? apkFile() : download(address, build);
                openInstaller(apk);
                call.resolve();
            } catch (Exception error) {
                String message = error.getMessage() != null ? error.getMessage() : error.toString();
                Log.w(TAG, "The update did not download: " + message);
                call.reject(message);
            } finally {
                downloading = false;
            }
        });
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        cancelled = true;
        call.resolve();
    }

    private File folder() {
        return new File(getContext().getCacheDir(), "updates");
    }

    private File apkFile() {
        return new File(folder(), "open-historia-update.apk");
    }

    private File partialFile() {
        return new File(folder(), "open-historia-update.apk.part");
    }

    private File buildFile() {
        return new File(folder(), "open-historia-update.build");
    }

    // The build the partial file belongs to, so a download for another build
    // never resumes from it.
    private File partialBuildFile() {
        return new File(folder(), "open-historia-update.part.build");
    }

    // The build the kept APK is, or 0.
    private long keptBuild() {
        if (!apkFile().isFile()) return 0;
        return readLongFile(buildFile());
    }

    private long readLongFile(File file) {
        if (!file.isFile()) return 0;
        try (InputStream in = new FileInputStream(file)) {
            ByteArrayOutputStream text = new ByteArrayOutputStream();
            byte[] buffer = new byte[32];
            int read;
            while ((read = in.read(buffer)) != -1) text.write(buffer, 0, read);
            return Long.parseLong(new String(text.toByteArray(), StandardCharsets.UTF_8).trim());
        } catch (Exception error) {
            return 0;
        }
    }

    private void writeBuildFile(File file, long build) {
        try (OutputStream out = new FileOutputStream(file)) {
            out.write(String.valueOf(build).getBytes(StandardCharsets.UTF_8));
        } catch (IOException error) {
            // Not kept for next time; this install still goes ahead.
        }
    }

    private void deleteKept() {
        apkFile().delete();
        buildFile().delete();
    }

    private long installedBuild() {
        try {
            Context context = getContext();
            PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            return Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? info.getLongVersionCode() : info.versionCode;
        } catch (Exception error) {
            return Long.MAX_VALUE; // unknown: never keep an APK that may be installed already
        }
    }

    // "bytes 100-199/2000" -> { 100, 199, 2000 }; a total of "*" is -1. Null when
    // the header is missing or not a plain range for one whole file.
    private long[] parseContentRange(String header) {
        if (header == null) return null;
        String value = header.trim();
        if (!value.startsWith("bytes ")) return null;
        value = value.substring(6).trim();
        int slash = value.indexOf('/');
        int dash = value.indexOf('-');
        if (slash < 0 || dash < 0 || dash > slash) return null;
        try {
            long start = Long.parseLong(value.substring(0, dash).trim());
            long end = Long.parseLong(value.substring(dash + 1, slash).trim());
            String size = value.substring(slash + 1).trim();
            long total = "*".equals(size) ? -1 : Long.parseLong(size);
            if (end < start || (total >= 0 && end >= total)) return null;
            return new long[] { start, end, total };
        } catch (NumberFormatException error) {
            return null;
        }
    }

    private void notifyProgress(int percent) {
        JSObject progress = new JSObject();
        progress.put("percent", percent);
        notifyListeners("progress", progress);
    }

    private File download(String address, long build) throws IOException {
        File folder = folder();
        if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException("There is no room to save the update.");
        File partial = partialFile();
        File target = apkFile();
        deleteKept();

        // Resume only bytes that belong to this same build.
        if (build <= 0 || readLongFile(partialBuildFile()) != build) {
            partial.delete();
            partialBuildFile().delete();
        }
        if (build > 0 && !partialBuildFile().isFile()) writeBuildFile(partialBuildFile(), build);

        IOException last = null;
        long total = 0;
        for (int attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
            if (cancelled) throw new IOException("cancelled");
            HttpURLConnection connection = null;
            try {
                long have = partial.isFile() ? partial.length() : 0;
                if (total > 0 && have > total) {
                    partial.delete();
                    have = 0;
                }
                if (total > 0 && have == total) break; // all the bytes are here

                // GitHub answers a release download with a redirect to its file
                // host; HttpURLConnection follows it as long as it stays on https.
                connection = (HttpURLConnection) new URL(address).openConnection();
                connection.setConnectTimeout(15000);
                connection.setReadTimeout(60000);
                connection.setRequestProperty("Accept-Encoding", "identity");
                if (have > 0) connection.setRequestProperty("Range", "bytes=" + have + "-");
                int status = connection.getResponseCode();
                if (!"https".equals(connection.getURL().getProtocol())) throw new IOException("An update must come over https.");

                long start;
                if (status == HttpURLConnection.HTTP_PARTIAL) {
                    long[] range = parseContentRange(connection.getHeaderField("Content-Range"));
                    if (range == null || range[0] != have) {
                        // The range answer cannot be used: start the file again.
                        partial.delete();
                        throw new IOException("The update server refused to resume the download.");
                    }
                    total = range[2] > 0 ? range[2] : range[1] + 1;
                    start = have;
                } else if (status == HttpURLConnection.HTTP_OK) {
                    partial.delete();
                    start = 0;
                    total = connection.getContentLengthLong();
                } else if (status == 416) {
                    partial.delete();
                    throw new IOException("The update server refused to resume the download.");
                } else {
                    throw new IOException("The update server answered " + status + ".");
                }

                long received = start;
                int reported = -1;
                if (total > 0 && received > 0) {
                    reported = (int) Math.min(100, received * 100 / total);
                    notifyProgress(reported);
                }
                try (InputStream in = new BufferedInputStream(connection.getInputStream());
                     OutputStream out = new FileOutputStream(partial, received > 0)) {
                    byte[] buffer = new byte[64 * 1024];
                    int read;
                    while ((read = in.read(buffer)) != -1) {
                        if (cancelled) throw new IOException("cancelled");
                        out.write(buffer, 0, read);
                        received += read;
                        if (total > 0) {
                            int percent = (int) Math.min(100, received * 100 / total);
                            if (percent != reported) {
                                reported = percent;
                                notifyProgress(percent);
                            }
                        }
                    }
                }
                if (total > 0 && received < total) throw new IOException("The update download stopped at " + received + " of " + total + " bytes.");
                if (total > 0 && received > total) throw new IOException("The update download was larger than expected.");
                last = null;
                break;
            } catch (IOException error) {
                if (cancelled || "cancelled".equals(error.getMessage())) {
                    // Keep the partial file: the next tap continues from it.
                    throw new IOException("cancelled");
                }
                last = error;
                Log.w(TAG, "Update download attempt " + attempt + " of " + MAX_ATTEMPTS + " failed: " + error.getMessage());
                if (attempt >= MAX_ATTEMPTS) throw error;
                try {
                    Thread.sleep(RETRY_PAUSE_MS);
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    throw new IOException("cancelled");
                }
            } finally {
                if (connection != null) connection.disconnect();
            }
        }
        if (last != null) throw last;
        if (!partial.isFile()) throw new IOException("The downloaded update could not be saved.");
        if (!partial.renameTo(target)) throw new IOException("The downloaded update could not be saved.");
        partialBuildFile().delete();
        if (build > 0) writeBuildFile(buildFile(), build);
        return target;
    }

    private void openInstaller(File apk) {
        Context context = getContext();
        Uri uri = FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", apk);
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(uri, APK_TYPE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        context.startActivity(intent);
    }
}
