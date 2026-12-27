/*! Open Historia — named armies: sea crossings, ports, sea power and supply: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/armyManoeuvre.test.js
import test from "node:test";
import assert from "node:assert/strict";

import { ARMY_STRAIT_KM, crossesOpenWater, isCoastal, seaPowerFor, suppliedAt, waterRunKm } from "./armyManoeuvre.js";
import { landGridFrom } from "./armyLand.js";

// A world grid at 0.25 degrees with a narrow sea strip (one column, about 28 km)
// and wide open sea elsewhere: cols 0..1439, rows 0..359.
const narrow = landGridFrom(1440, 360, 0.25, (col) => col !== 720);
// Open sea from col 700 to 740 (about 1100 km at the equator).
const wide = landGridFrom(1440, 360, 0.25, (col) => col < 700 || col > 740);
const at = (col, row = 180) => ({ lng: -180 + (col + 0.5) * 0.25, lat: -90 + (row + 0.5) * 0.25 });

test("a narrow strait is crossed on foot, open water is not", () => {
  const west = at(718);
  const east = at(722);
  assert.ok(waterRunKm(narrow, west, east) <= ARMY_STRAIT_KM);
  assert.equal(crossesOpenWater(narrow, west, east), false, "one sea column is a strait");
  const farWest = at(695);
  const farEast = at(745);
  assert.ok(waterRunKm(wide, farWest, farEast) > ARMY_STRAIT_KM);
  assert.equal(crossesOpenWater(wide, farWest, farEast), true, "open sea may not be walked");
  assert.equal(waterRunKm(null, west, east), 0, "no grid, no water check");
  // A point on land is not open water to itself.
  assert.equal(crossesOpenWater(wide, at(100), at(120)), false);
});

test("a coast is land with water within a couple of cells", () => {
  assert.equal(isCoastal(narrow, at(719)), true, "next to the sea column");
  assert.equal(isCoastal(narrow, at(710)), false, "well inland");
  assert.equal(isCoastal(narrow, at(721)), true);
  assert.equal(isCoastal(null, at(719)), false);
});

test("sea power comes from the country's military sea figure, 50 when none is counted", () => {
  const world = {
    countryStats: {
      Aland: { military: { quality: 60, technology: 60, sea: 80 } },
      Borduria: { military: { quality: 50, technology: 50, sea: 0 } },
    },
  };
  assert.equal(seaPowerFor(world, "Aland"), 80);
  assert.equal(seaPowerFor(world, "Borduria"), 0, "no navy sends nothing by sea");
  assert.equal(seaPowerFor(world, "Nowhere"), 50, "unknown country: the middle figure");
});

test("an army is in supply near friendly land and out of supply far from it", () => {
  const places = [
    { id: "REG_A", name: "Home", country: "Aland", lng: 0, lat: 50 },
    { id: "REG_B", name: "Far", country: "Aland", lng: 40, lat: 50 },
    { id: "REG_E", name: "Enemy", country: "Borduria", lng: 5, lat: 50 },
  ];
  const ownership = { REG_A: "Aland" };
  const allowed = new Set(["aland"]);
  assert.equal(suppliedAt({ places, ownership, allowed, point: { lng: 0, lat: 50 } }), true);
  assert.equal(suppliedAt({ places, ownership, allowed, point: { lng: 3, lat: 50 } }), true, "within reach of home");
  assert.equal(suppliedAt({ places, ownership, allowed, point: { lng: 20, lat: 50 } }), false, "far from any friendly land");
  assert.equal(suppliedAt({ places, ownership, allowed, point: { lng: 5, lat: 50 } }), true, "near home, not the enemy's land");
  // An occupied enemy province extends the supply line.
  assert.equal(suppliedAt({ places, ownership: { REG_A: "Aland", REG_E: "Aland" }, allowed, point: { lng: 5, lat: 50 } }), true);
  assert.equal(suppliedAt({ places: [], ownership, allowed, point: { lng: 20, lat: 50 } }), true, "no catalog: nothing to judge by");
});
