/*! Open Historia — the map's pixel density: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { MOTION_PIXEL_RATIO, STILL_PIXEL_RATIO_MAX, stillPixelRatioFor } from "./mapPixelRatio.js";

test("the map moves at 1× and rests at the screen's density, up to 2×", () => {
  assert.equal(MOTION_PIXEL_RATIO, 1);
  assert.equal(STILL_PIXEL_RATIO_MAX, 2);
  assert.equal(stillPixelRatioFor(1), 1);
  assert.equal(stillPixelRatioFor(1.25), 1.25);
  assert.equal(stillPixelRatioFor(1.5), 1.5);
  assert.equal(stillPixelRatioFor(2), 2);
  assert.equal(stillPixelRatioFor(2.625), 2);
  assert.equal(stillPixelRatioFor(3), 2);
  assert.equal(stillPixelRatioFor(undefined), 1);
  assert.equal(stillPixelRatioFor(0), 1);
});

test("World lowers the density on a move and raises it when the map is idle", () => {
  const source = fs.readFileSync(new URL("./World.jsx", import.meta.url), "utf8");
  assert.match(source, /applyMapPixelRatio\(MOTION_PIXEL_RATIO\)/);
  assert.match(source, /applyMapPixelRatio\(stillPixelRatioFor\(globalThis\.devicePixelRatio\)\)/);
});
