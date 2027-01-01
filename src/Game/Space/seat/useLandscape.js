/*! Open Historia — the screen turns sideways while he flies or walks inside his ship © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Only on a touch screen, and only for as long as the picture is open; leaving it turns the screen back.
import { useEffect } from "react";
import { lockLandscape, unlockOrientation } from "../../../runtime/native/orientation.js";

export const useLandscape = (on) => {
  useEffect(() => {
    if (!on) return undefined;
    lockLandscape();
    return () => unlockOrientation();
  }, [on]);
};
