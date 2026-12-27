/*! Open Historia — tests for the army land grid © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { decodeLandGrid, isLand, landGridFrom, nearestLandPoint } from "./armyLand.js";

// A 40 x 20 grid of 9-degree cells: land only in the cells with col 10..15
// and row 10..12 (a block of land around lng -90..-36, lat 0..27).
const grid = landGridFrom(40, 20, 9, (col, row) => col >= 10 && col <= 15 && row >= 10 && row <= 12);

test("land cells are land, sea cells are not", () => {
  // lng -90 is the centre of col 10, lat 4.5 is the centre of row 10.
  assert.equal(isLand(grid, -90, 4.5), true);
  assert.equal(isLand(grid, -150, 4.5), false);
  // No grid: every place counts as land.
  assert.equal(isLand(null, -150, 4.5), true);
});

test("a sea point moves to the nearest land cell centre; a land point stays", () => {
  // Col 10 spans lng -90..-81, so its centre is -85.5; row 10 spans lat 0..9.
  const onLand = { lng: -85.5, lat: 4.5 };
  assert.deepEqual(nearestLandPoint(grid, onLand), onLand);
  // Sea just west of the land block: lng -94 is in col 9, lat 4.5 in row 10.
  const sea = { lng: -94, lat: 4.5 };
  const snapped = nearestLandPoint(grid, sea);
  assert.equal(snapped.lng, -85.5);
  assert.equal(snapped.lat, 4.5);
  assert.equal(isLand(grid, snapped.lng, snapped.lat), true);
  // Far out in the sea with no land in reach: the place stays.
  assert.deepEqual(nearestLandPoint(grid, { lng: 170, lat: -80 }, { mostCells: 2 }), { lng: 170, lat: -80 });
});

test("the encoded asset decodes, and bad data gives no grid", () => {
  const encoded = { cell: 9, cols: 40, rows: 20, bits: Buffer.from(grid.bytes).toString("base64") };
  const decoded = decodeLandGrid(encoded);
  assert.ok(decoded);
  assert.equal(isLand(decoded, -90, 4.5), true);
  assert.equal(isLand(decoded, -150, 4.5), false);
  assert.equal(decodeLandGrid(null), null);
  assert.equal(decodeLandGrid({ cell: 0, cols: 1, rows: 1, bits: "AA==" }), null);
  assert.equal(decodeLandGrid({ cell: 1, cols: 4, rows: 4, bits: "AA==" }), null);
});
