/*! Open Historia — army groups: one plan, one goal, one front: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/AI/armyFronts.test.js
import test from "node:test";
import assert from "node:assert/strict";

import { ARMY_FRONT_MODES, frontForArmy, frontLeadOf, makeArmyFront, normalizeArmyFronts } from "../../runtime/armyFronts.js";
import { groupPlayerArmies, removeArmyFront, runArmyTurn, setArmyFront } from "./armyTurn.js";
import { armyStrength } from "../../runtime/armies.js";

const fixedRng = (value = 0.5) => () => value;
const places = [
  { id: "REG_PRUSSIA", name: "Brandenburg", country: "Prussia", lng: 13.4, lat: 52.5 },
  { id: "REG_RHINE", name: "Rhineland", country: "Prussia", lng: 7, lat: 50 },
  { id: "REG_FRANCE", name: "Île-de-France", country: "France", lng: 2.35, lat: 48.85 },
];
const prussian = (id, lng, men) => ({
  id, name: `Prussia Army ${id}`, owner: "Prussia", lng, lat: 50,
  divisions: [{ id: `${id}-inf`, type: "infantry", men }], quality: 70, order: "hold",
});
const world = (extra = {}) => ({
  wars: [{ id: "war-1", status: "active", sideA: ["Prussia"], sideB: ["France"] }],
  warSettings: { warfare: "army" },
  armies: [],
  armyDepots: [],
  armyFronts: [],
  armyBattles: [],
  armyOccupations: [],
  armySieges: [],
  regionOwnershipOverrides: { REG_PRUSSIA: "Prussia", REG_RHINE: "Prussia", REG_FRANCE: "France" },
  countryStats: {
    Prussia: { population: { total: 5e6 }, military: { quality: 70, technology: 60, spending: 55, land: 70 } },
    France: { population: { total: 5e6 }, military: { quality: 60, technology: 60, spending: 60, land: 80 } },
  },
  units: [],
  markers: [],
  ...extra,
});

test("a group keeps its owner, mode, goal and armies; bad values fall back safely", () => {
  const front = makeArmyFront({ id: "f1", owner: "Prussia", mode: "screen", goal: { lng: 7, lat: 50, regionId: "REG_RHINE", regionName: "Rhineland" }, armyIds: ["a", "a", "b", ""] });
  assert.equal(front.mode, "screen");
  assert.deepEqual(front.armyIds, ["a", "b"]);
  assert.equal(front.goal.regionName, "Rhineland");
  assert.equal(makeArmyFront({ id: "f2", owner: "Prussia", mode: "nonsense" }).mode, "advance");
  assert.equal(normalizeArmyFronts([front, front, null]).length, 1);
  assert.deepEqual(ARMY_FRONT_MODES, ["advance", "hold", "screen"]);
});

test("the strongest ready army leads; a routed army never does; an automatic group takes in new armies", () => {
  const front = makeArmyFront({ id: "ai", owner: "Prussia", auto: true });
  const big = prussian("big", 7, 20000);
  const small = prussian("small", 8, 5000);
  const beaten = { ...prussian("beaten", 9, 30000), status: "routed" };
  assert.equal(frontLeadOf(front, [big, small, beaten], armyStrength).id, "big");
  assert.equal(frontForArmy([front], small)?.id, "ai", "an automatic group takes in every army of its country");
  assert.equal(frontForArmy([front], { ...small, owner: "France" }), null);
});

test("the player forms a group, sets its mode and goal, and drops it", () => {
  const start = world({ armies: [prussian("p-1", 7, 12000), prussian("p-2", 10, 9000)] });
  const made = groupPlayerArmies(start, { country: "Prussia" });
  assert.equal(made.ok, true, made.error);
  assert.deepEqual(made.front.armyIds.sort(), ["p-1", "p-2"]);
  assert.equal(made.front.mode, "advance");
  const noMore = groupPlayerArmies(made.world, { country: "Prussia" });
  assert.equal(noMore.ok, false, "all ready armies are already in a group");
  const held = setArmyFront(made.world, { country: "Prussia", frontId: made.front.id, mode: "hold" });
  assert.equal(held.ok, true);
  assert.equal(held.world.armyFronts[0].mode, "hold");
  const goal = setArmyFront(held.world, { country: "Prussia", frontId: made.front.id, mode: "advance", goal: { lng: 7, lat: 50, regionId: "REG_RHINE", regionName: "Rhineland" } });
  assert.equal(goal.world.armyFronts[0].goal.regionName, "Rhineland");
  // Another country cannot change or drop it.
  const stranger = setArmyFront(goal.world, { country: "France", frontId: made.front.id, mode: "hold" });
  assert.equal(stranger.ok, false);
  const dropped = removeArmyFront(goal.world, { country: "Prussia", frontId: made.front.id });
  assert.equal(dropped.armyFronts.length, 0);
});

test("an AI country at war gets one automatic group that marches on the enemy home", () => {
  const start = world({ armies: [prussian("p-1", 7, 12000)] });
  const after = runArmyTurn(start, { fromDate: "1866-07-01", toDate: "1866-07-08", places, rng: fixedRng(0.5) });
  const prussia = (after.armyFronts ?? []).find((front) => front.owner === "Prussia");
  assert.ok(prussia, "Prussia has a group");
  assert.equal(prussia.auto, true);
  assert.ok(prussia.goal, "the group has a goal");
  assert.equal(prussia.goal.regionId, "REG_FRANCE", "the goal is the enemy's home");
  // The player's country is not put in an automatic group.
  const withPlayer = runArmyTurn(start, { fromDate: "1866-07-01", toDate: "1866-07-08", places, rng: fixedRng(0.5), playerCountry: "Prussia" });
  assert.equal((withPlayer.armyFronts ?? []).some((front) => front.owner === "Prussia"), false);
});

test("an advance group marches its armies on the goal together, and hold keeps them in place", () => {
  const start = world({
    armies: [{ ...prussian("p-1", 7, 12000), order: "" }, { ...prussian("p-2", 10, 9000), order: "" }],
    armyFronts: [makeArmyFront({ id: "g1", owner: "Prussia", mode: "advance", goal: { lng: 5, lat: 50, regionId: "", regionName: "Rhine goal" }, armyIds: ["p-1", "p-2"] })],
  });
  const after = runArmyTurn(start, { fromDate: "1866-07-01", toDate: "1866-07-06", places, rng: fixedRng(0.5) });
  const moved = after.armies.find((army) => army.id === "p-1");
  const follower = after.armies.find((army) => army.id === "p-2");
  assert.ok(moved.lng < 7, "the group moved west toward its goal");
  assert.ok(follower.lng < 10, "the follower moved too, not to its own private target");
  // Holding the group stops both armies.
  const held = world({
    armies: [{ ...prussian("p-1", 7, 12000), order: "" }, { ...prussian("p-2", 10, 9000), order: "" }],
    armyFronts: [makeArmyFront({ id: "g1", owner: "Prussia", mode: "hold", goal: { lng: 5, lat: 50 }, armyIds: ["p-1", "p-2"] })],
  });
  const kept = runArmyTurn(held, { fromDate: "1866-07-01", toDate: "1866-07-06", places, rng: fixedRng(0.5) });
  assert.equal(kept.armies.find((army) => army.id === "p-1").lng, 7);
  assert.equal(kept.armies.find((army) => army.id === "p-2").lng, 10);
});
