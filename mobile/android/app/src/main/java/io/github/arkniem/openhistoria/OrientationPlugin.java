/*! Open Historia — the screen turns sideways while he flies or walks inside his ship © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
package io.github.arkniem.openhistoria;

import android.app.Activity;
import android.content.pm.ActivityInfo;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

// The page's half is src/runtime/native/orientation.js: flight and walking aboard ask for
// landscape while they are open, and let the screen turn freely again when they close.
@CapacitorPlugin(name = "OhOrientation")
public class OrientationPlugin extends Plugin {
    private void turn(int orientation) {
        Activity activity = getActivity();
        if (activity != null) activity.runOnUiThread(() -> activity.setRequestedOrientation(orientation));
    }

    @PluginMethod
    public void landscape(PluginCall call) {
        turn(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
        call.resolve();
    }

    @PluginMethod
    public void unlock(PluginCall call) {
        turn(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
        call.resolve();
    }
}
