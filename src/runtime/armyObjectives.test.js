/*! Open Historia — the player's marked regions: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/armyObjectives.test.js
import test from "node:test";
import assert from "node:assert/strict";

import {
  MAX_ARMY_OBJECTIVES,
  normalizeArmyObjectives,
  toggleArmyObjective,
  withoutArmyObjective,
} from "./armyObjectives.js";

test("marked regions keep one entry per region, trimmed, with finite places", () => {
  const kept = normalizeArmyObjectives([
    { regionId: " REG_A ", regionName: "  North  Province ", lng: "12.5", lat: 48.25 },
    { regionId: "REG_A", regionName: "Again", lng: 1, lat: 2 },
    { regionId: "REG_B", regionName: "South", lng: "far", lat: null },
    { regionId: "", regionName: "Nowhere" },
    { regionId: "REG_C", regionName: "West", lng: 200, lat: 95 },
    null,
  ]);
  assert.deepEqual(kept, [
    { regionId: "REG_A", regionName: "North Province", lng: 12.5, lat: 48.25 },
    { regionId: "REG_B", regionName: "South", lng: null, lat: null },
    { regionId: "REG_C", regionName: "West", lng: null, lat: null },
  ]);
  assert.deepEqual(normalizeArmyObjectives("not a list"), []);
});

test("marking the same region again unmarks it", () => {
  const one = toggleArmyObjective([], { regionId: "REG_A", regionName: "North", lng: 1, lat: 2 });
  assert.deepEqual(one.map((entry) => entry.regionId), ["REG_A"]);
  const two = toggleArmyObjective(one, { regionId: "REG_B", regionName: "South", lng: 3, lat: 4 });
  assert.deepEqual(two.map((entry) => entry.regionId), ["REG_A", "REG_B"]);
  const back = toggleArmyObjective(two, { regionId: "REG_A" });
  assert.deepEqual(back.map((entry) => entry.regionId), ["REG_B"]);
  assert.deepEqual(toggleArmyObjective(back, {}).map((entry) => entry.regionId), ["REG_B"]);
});

test("the list is capped, and one region can be unmarked by its id", () => {
  const many = Array.from({ length: MAX_ARMY_OBJECTIVES + 5 }, (_, index) => ({
    regionId: `REG_${index}`, regionName: `Region ${index}`, lng: 0, lat: 0,
  }));
  const kept = normalizeArmyObjectives(many);
  assert.equal(kept.length, MAX_ARMY_OBJECTIVES);
  const full = toggleArmyObjective(kept, { regionId: "REG_NEW", lng: 0, lat: 0 });
  assert.equal(full.length, MAX_ARMY_OBJECTIVES);
  assert.ok(!full.some((entry) => entry.regionId === "REG_NEW"));
  const less = withoutArmyObjective(full, "REG_3");
  assert.equal(less.length, MAX_ARMY_OBJECTIVES - 1);
  assert.ok(!less.some((entry) => entry.regionId === "REG_3"));
  assert.equal(withoutArmyObjective(less, "").length, MAX_ARMY_OBJECTIVES - 1);
});
