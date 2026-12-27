/*! Open Historia — build the small land grid the army blocks and armies snap to © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Writes public/assets/land-grid.json: a bitset over 0.25-degree cells
// (1440 x 720) where a set bit means the cell's centre lies inside a stock
// scenario region (land). runtime/armyLand.js reads it to test a point and to
// move an army or its block onto the nearest land.
// Run: node scripts/build-land-grid.mjs
import fs from "node:fs";

const CELL = 0.25;
const COLS = Math.round(360 / CELL);
const ROWS = Math.round(180 / CELL);
const SOURCE = "public/assets/regions-seed.geojson";
const TARGET = "public/assets/land-grid.json";

const data = JSON.parse(fs.readFileSync(SOURCE, "utf8"));
const bits = new Uint8Array(Math.ceil((COLS * ROWS) / 8));
const mark = (col, row) => {
  if (col < 0 || col >= COLS || row < 0 || row >= ROWS) return;
  const index = row * COLS + col;
  bits[index >> 3] |= 1 << (index & 7);
};

const inside = (rings, lng, lat) => {
  let odd = false;
  for (const { xs, ys } of rings) {
    for (let at = 0, before = xs.length - 1; at < xs.length; before = at, at += 1) {
      const yAt = ys[at];
      const yBefore = ys[before];
      if ((yAt > lat) === (yBefore > lat)) continue;
      const x = xs[at] + ((lat - yAt) * (xs[before] - xs[at])) / (yBefore - yAt);
      if (lng < x) odd = !odd;
    }
  }
  return odd;
};

let polygons = 0;
for (const feature of data.features ?? []) {
  const geometry = feature?.geometry;
  if (!geometry) continue;
  const list = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.type === "MultiPolygon" ? geometry.coordinates : [];
  for (const polygon of list) {
    if (!Array.isArray(polygon)) continue;
    const rings = [];
    let west = Infinity;
    let east = -Infinity;
    let south = Infinity;
    let north = -Infinity;
    for (const ring of polygon) {
      if (!Array.isArray(ring) || ring.length < 3) continue;
      const xs = [];
      const ys = [];
      for (const point of ring) {
        const lng = Number(point?.[0]);
        const lat = Number(point?.[1]);
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
        xs.push(lng);
        ys.push(lat);
        if (lng < west) west = lng;
        if (lng > east) east = lng;
        if (lat < south) south = lat;
        if (lat > north) north = lat;
      }
      if (xs.length >= 3) rings.push({ xs, ys });
    }
    if (!rings.length) continue;
    polygons += 1;
    const colFrom = Math.max(0, Math.floor((west + 180) / CELL));
    const colTo = Math.min(COLS - 1, Math.floor((east + 180) / CELL));
    const rowFrom = Math.max(0, Math.floor((south + 90) / CELL));
    const rowTo = Math.min(ROWS - 1, Math.floor((north + 90) / CELL));
    for (let row = rowFrom; row <= rowTo; row += 1) {
      const lat = -90 + (row + 0.5) * CELL;
      if (lat < south || lat > north) continue;
      for (let col = colFrom; col <= colTo; col += 1) {
        const index = row * COLS + col;
        if (bits[index >> 3] & (1 << (index & 7))) continue;
        const lng = -180 + (col + 0.5) * CELL;
        if (lng < west || lng > east) continue;
        if (inside(rings, lng, lat)) mark(col, row);
      }
    }
  }
}

const out = { cell: CELL, cols: COLS, rows: ROWS, bits: Buffer.from(bits).toString("base64") };
fs.writeFileSync(TARGET, JSON.stringify(out));
console.log(`land-grid: ${polygons} polygons, ${COLS}x${ROWS} cells, ${fs.statSync(TARGET).size} bytes`);
