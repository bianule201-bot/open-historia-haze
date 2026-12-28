/*! Open Historia — Battle System: its record survives every world read and write © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/gameState.battleSystem.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { normalizeWorldState } from "./gameState.js";

const sample = {
  version: 1,
  startedDate: "1740-05-01",
  ground: {},
  armies: [{ id: "a1", owner: "France", name: "Army of the Rhine", men: { infantry: 22500, cavalry: 4500, artillery: 3000 }, morale: 80, supply: "fed", supplyRatio: 1, cutOffDays: 0, holdsUntilDate: "", locationId: "r1", targetId: "r2", path: [], marchProgress: 0, lastMoveDate: "", formation: "spread", stance: "cautious", status: "ready", corps: [], createdDate: "" }],
  wars: [{ warId: "war-1", startedDate: "1740-05-01", endedDate: "", support: { France: 55, Austria: 65 }, goals: { France: ["r2"] }, points: { France: 2 }, sought: [] }],
  occupations: [{ regionId: "r3", legalOwner: "Austria", occupier: "France", kind: "garrisoned", progressDays: 4, sinceDate: "" }],
  battles: [{ id: "b1", result: { attacker: "France", winner: "France" } }],
  intel: [{ id: "France::at-1", viewer: "France", armyId: "at-1", subjectOwner: "Austria", source: "cavalry", seenMen: 30000, atDate: "1740-05-01" }],
  mobilisations: [{ id: "m1", owner: "France", cityId: "", orderedMen: 30000, arrivedMen: 6000, rate: "conscription", mix: { infantry: 22500, cavalry: 4500, artillery: 3000 }, orderedDate: "", status: "arriving" }],
  allies: [],
  notices: [],
  pendingSkip: { skipId: "skip-1", startedDate: "", targetDate: "1740-06-01", pausedDate: "", daysDone: 0, daysRemaining: 0, stage: "done", reasons: [], handled: [], context: null },
};

test("a world without a Battle System record reads as null, and one with it keeps every slice", () => {
  assert.equal(normalizeWorldState({}).battleSystem, null);
  const first = normalizeWorldState({ battleSystem: sample });
  assert.deepEqual(first.battleSystem, sample);
  const second = normalizeWorldState(JSON.parse(JSON.stringify(first)));
  assert.deepEqual(second.battleSystem, sample, "a save reads back as it was written");
});

test("a malformed Battle System record is dropped, not turned into a partial war", () => {
  assert.equal(normalizeWorldState({ battleSystem: "broken" }).battleSystem, null);
  assert.equal(normalizeWorldState({ battleSystem: [] }).battleSystem, null);
  const cleaned = normalizeWorldState({ battleSystem: { armies: "no", wars: [{}], battles: [null, { id: "kept" }] } }).battleSystem;
  assert.deepEqual(cleaned.armies, []);
  assert.deepEqual(cleaned.wars, []);
  assert.deepEqual(cleaned.battles, [{ id: "kept" }]);
});
