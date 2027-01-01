/*! Open Historia — turning a phone sideways while he flies or walks inside a ship © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The Android app turns its own screen (OrientationPlugin.java); a browser may lock it while the page is full screen, and is tried quietly.
import { nativePlugin, nativeReady } from "./bridge.js";

export const lockLandscape = () => {
  const native = nativeReady() ? nativePlugin("OhOrientation") : null;
  if (native?.landscape) { Promise.resolve(native.landscape()).catch(() => {}); return; }
  try { Promise.resolve(globalThis.screen?.orientation?.lock?.("landscape")).catch(() => {}); } catch { /* (Nothing to lock with.) */ }
};

export const unlockOrientation = () => {
  const native = nativeReady() ? nativePlugin("OhOrientation") : null;
  if (native?.unlock) { Promise.resolve(native.unlock()).catch(() => {}); return; }
  try { globalThis.screen?.orientation?.unlock?.(); } catch { /* (Nothing to unlock.) */ }
};
