/*! Open Historia — the map's pixel density while it moves and while it rests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The map draws one screen pixel per CSS pixel while the camera moves: each
// frame of a zoom has the same pixels to draw as before, so zooming stays
// fast. When the camera rests it draws at the screen's own density, up to 2×,
// so text and lines are sharp on a phone or a high-density screen. Switching
// resizes the canvas and rebuilds MapLibre's render targets, so World.jsx does
// it only when a move starts and when the map is idle.
export const MOTION_PIXEL_RATIO = 1;
export const STILL_PIXEL_RATIO_MAX = 2;

// The ratio to use while the camera is still, for a screen's pixel density.
export const stillPixelRatioFor = (devicePixelRatio) => {
  const ratio = Number(devicePixelRatio);
  if (!Number.isFinite(ratio) || ratio <= MOTION_PIXEL_RATIO) return MOTION_PIXEL_RATIO;
  return Math.min(STILL_PIXEL_RATIO_MAX, ratio);
};
