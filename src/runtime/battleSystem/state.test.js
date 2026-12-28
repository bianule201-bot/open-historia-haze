/*! Open Historia — Battle System: saved record tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/battleSystem/state.test.js

import test from "node:test";
import assert from "node:assert/strict";

import {
  BATTLE_SYSTEM_VERSION,
  battleSystemArmyMen,
  emptyBattleSystemState,
  hasLiveBattleSystemState,
  normalizeBattleSystemState,
  unresolvedWarsOf,
} from "./state.js";

test("an absent Battle System record stays absent until the feature is used", () => {
  assert.equal(normalizeBattleSystemState(null), null);
  assert.equal(normalizeBattleSystemState(undefined), null);
  assert.equal(normalizeBattleSystemState("garbage"), null);
  const empty = normalizeBattleSystemState(emptyBattleSystemState());
  assert.equal(empty.version, BATTLE_SYSTEM_VERSION);
  assert.deepEqual(empty, emptyBattleSystemState());
});

test("armies and occupations are cleaned and kept; rows without an owner or place are dropped", () => {
  const state = normalizeBattleSystemState({
    startedDate: "1740-05-01",
    ground: { r1: "rough", r2: "bad", "": "road", r3: "veryRough" },
    armies: [
      { id: "a1", owner: "France", name: "Army of the Rhine", men: { infantry: 22500.4, cavalry: 4500, artillery: 3000 }, morale: 180, supply: "bad", supplyRatio: 4, cutOffDays: -2, locationId: "r1", formation: "wedge", stance: "reckless", status: "gone", targetId: "r2", path: ["r2", "r2", "r3"], marchProgress: -4, corps: [{ kind: "infantry", regionId: "r1", men: { infantry: 22500 } }, { kind: "bad", regionId: "r1" }] },
      { id: "a2", owner: "", men: { infantry: 100 }, locationId: "r1" },
      { id: "a3", owner: "Austria", locationId: "" },
      null,
    ],
    occupations: [
      { regionId: "r2", legalOwner: "Austria", occupier: "France", kind: "openTown", progressDays: 2 },
      { regionId: "r3", legalOwner: "Austria", occupier: "France", kind: "not-a-kind", progressDays: -5 },
      { regionId: "", legalOwner: "Austria", occupier: "France" },
    ],
    intel: [
      { id: "", viewer: "France", armyId: "a2", subjectOwner: "Austria", source: "cavalry", seenMen: 12000.4, atDate: "1740-05-01" },
      { id: "bad", viewer: "France", armyId: "a2", source: "rumour", seenMen: -5 },
      { viewer: "", armyId: "a2" },
      { viewer: "France" },
    ],
  });
  assert.equal(state.armies.length, 1);
  assert.deepEqual(state.armies[0].men, { infantry: 22500, cavalry: 4500, artillery: 3000 });
  assert.equal(state.armies[0].morale, 100);
  assert.equal(state.armies[0].supply, "fed");
  assert.equal(state.armies[0].supplyRatio, 1, "a missing share follows the supply state and is clamped");
  assert.equal(state.armies[0].cutOffDays, 0);
  assert.equal(state.armies[0].formation, "spread");
  assert.equal(state.armies[0].stance, "normal");
  assert.equal(state.armies[0].status, "ready");
  assert.equal(battleSystemArmyMen(state.armies[0]), 30000);
  assert.deepEqual(state.armies[0].path, ["r2", "r3"], "a stored route is cleaned and never repeats a region");
  assert.equal(state.armies[0].marchProgress, 0);
  assert.deepEqual(state.armies[0].corps, [{ id: "a1:infantry", kind: "infantry", regionId: "r1", men: { infantry: 22500, cavalry: 0, artillery: 0 } }]);
  assert.deepEqual(state.ground, { r1: "rough", r3: "veryRough" });
  assert.equal(state.occupations.length, 2);
  assert.equal(state.occupations[0].kind, "openTown");
  assert.equal(state.occupations[1].kind, "openTown");
  assert.equal(state.occupations[1].progressDays, 0);
  assert.deepEqual(state.intel, [
    { id: "France::a2", viewer: "France", armyId: "a2", subjectOwner: "Austria", source: "cavalry", seenMen: 12000, atDate: "1740-05-01" },
    { id: "bad", viewer: "France", armyId: "a2", subjectOwner: "", source: "unscouted", seenMen: 0, atDate: "" },
  ]);
});

test("wars keep support and goals by country and clamp every figure", () => {
  const state = normalizeBattleSystemState({
    wars: [
      {
        warId: "war-1",
        startedDate: "1740-05-01",
        support: { France: 55.4, Austria: 140, "": 20, Bad: "x" },
        goals: { France: ["r1", "r1", "r2"], Austria: [] },
        points: { France: 4.8, Austria: -2 },
      },
      { warId: "" },
    ],
  });
  assert.equal(state.wars.length, 1);
  assert.deepEqual(state.wars[0].support, { France: 55.4, Austria: 100 });
  assert.deepEqual(state.wars[0].goals, { France: ["r1", "r2"], Austria: [] });
  assert.deepEqual(state.wars[0].points, { France: 4.8, Austria: 0 });
});

test("call-ups clamp arrivals to the men ordered", () => {
  const state = normalizeBattleSystemState({
    mobilisations: [
      { id: "m1", owner: "France", cityId: "paris", rate: "massLevy", mix: { infantry: 22500, cavalry: 4500, artillery: 3000 }, orderedMen: 30000, arrivedMen: 50000, orderedDate: "1740-05-01" },
      { id: "m2", owner: "France", orderedMen: 10000, arrivedMen: 2000, status: "cancelled" },
      { id: "m3", owner: "" },
    ],
  });
  assert.deepEqual(state.mobilisations.map((order) => [order.id, order.arrivedMen, order.status]), [
    ["m1", 30000, "done"],
    ["m2", 2000, "cancelled"],
  ]);
});

test("the switch is locked only by live Battle System work, not by ended history", () => {
  assert.equal(hasLiveBattleSystemState(null), false);
  assert.equal(hasLiveBattleSystemState(emptyBattleSystemState()), false);
  assert.equal(hasLiveBattleSystemState({
    armies: [{ id: "a1", owner: "France", locationId: "r1", men: { infantry: 5000 }, status: "ready" }],
  }), true, "an army still under arms holds the switch");
  assert.equal(hasLiveBattleSystemState({
    armies: [{ id: "a1", owner: "France", locationId: "r1", men: { infantry: 0 }, status: "destroyed" }],
    wars: [{ warId: "w1", endedDate: "1742-01-01" }],
  }), false, "a destroyed army and an ended war do not");
  assert.equal(hasLiveBattleSystemState({ occupations: [{ regionId: "r1", legalOwner: "Austria", occupier: "France" }] }), true);
  assert.equal(hasLiveBattleSystemState({ mobilisations: [{ id: "m1", owner: "France", orderedMen: 1000, arrivedMen: 200, status: "arriving" }] }), true);
  assert.equal(hasLiveBattleSystemState({ mobilisations: [{ id: "m1", owner: "France", orderedMen: 1000, arrivedMen: 200, status: "cancelled" }] }), false);
  assert.equal(hasLiveBattleSystemState({ wars: [{ warId: "w1", endedDate: "" }] }), true, "a Battle System war still being fought holds it");
  assert.equal(hasLiveBattleSystemState({ pendingSkip: { skipId: "skip-1" } }), true);
});

test("only wars not ended count as unresolved", () => {
  const wars = [
    { id: "a", status: "active" },
    { id: "c", status: "ceasefire" },
    { id: "e", status: "ended" },
    { id: "n" },
  ];
  assert.deepEqual(unresolvedWarsOf({ wars }).map((war) => war.id), ["a", "c", "n"]);
  assert.deepEqual(unresolvedWarsOf(null), []);
});

test("battle events, notices and a paused time skip survive a save round trip", () => {
  const saved = {
    startedDate: "1740-05-01",
    armies: [{ id: "a1", owner: "France", locationId: "r1", holdsUntilDate: "1740-05-03" }],
    battles: [
      { id: "battle:1", kind: "battle", date: "1740-05-02", regionId: "r1", sides: { attacker: { men: 30000 } }, retreats: [{ armyId: "a1" }] },
      { id: "", kind: "battle" },
      null,
    ],
    notices: [
      { id: "notice:1", date: "1740-05-02", type: "battle", key: "battle:1", owner: "France", regionId: "r1", battleId: "battle:1", data: { ratio: 1.5 } },
      { id: "notice:2", type: "" },
      { date: "1740-05-02" },
    ],
    pendingSkip: {
      skipId: "skip-1",
      startedDate: "1740-05-01",
      targetDate: "1740-05-15",
      pausedDate: "1740-05-06",
      daysDone: 5,
      daysRemaining: 9,
      stage: "battle",
      reasons: [
        { type: "aboutToEngage", key: "aboutToEngage:a:b", owner: "France", armyId: "a1", regionId: "r1", date: "1740-05-06", extra: "dropped" },
        { type: "", key: "bad" },
      ],
      handled: ["aboutToEngage:a:b", "aboutToEngage:a:b", ""],
      context: { previousLocations: { a1: "r1" } },
    },
  };
  const state = normalizeBattleSystemState(saved);
  assert.equal(state.armies[0].holdsUntilDate, "1740-05-03");
  assert.equal(state.battles.length, 1);
  assert.equal(state.battles[0].warId, undefined, "a battle without a war stays without one");
  assert.equal(state.battles[0].retreats[0].armyId, "a1");
  assert.equal(state.notices.length, 1);
  assert.equal(state.notices[0].data.ratio, 1.5);
  assert.equal(state.pendingSkip.stage, "battle");
  assert.equal(state.pendingSkip.daysDone, 5);
  assert.equal(state.pendingSkip.daysRemaining, 9);
  assert.deepEqual(state.pendingSkip.reasons, [
    { type: "aboutToEngage", key: "aboutToEngage:a:b", owner: "France", armyId: "a1", regionId: "r1", date: "1740-05-06" },
  ]);
  assert.deepEqual(state.pendingSkip.handled, ["aboutToEngage:a:b"]);
  assert.deepEqual(state.pendingSkip.context, { previousLocations: { a1: "r1" } });
  const reloaded = normalizeBattleSystemState(JSON.parse(JSON.stringify(state)));
  assert.deepEqual(reloaded, state, "pending skip and its stage survive a reload");
  assert.equal(normalizeBattleSystemState({ pendingSkip: { skipId: "" } }).pendingSkip, null);
  assert.equal(normalizeBattleSystemState({ pendingSkip: { skipId: "s", stage: "weird" } }).pendingSkip.stage, "done");
});
