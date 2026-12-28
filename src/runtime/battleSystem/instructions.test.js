/*! Open Historia — Battle System: story guard tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/battleSystem/instructions.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { BATTLE_SYSTEM_PROMPT_BLOCK, stripBattleSystemEventWarOps } from "./instructions.js";

test("the story is told that armies and ground belong to the Battle System, not the model", () => {
  assert.match(BATTLE_SYSTEM_PROMPT_BLOCK, /\[Battle System\]/);
  assert.match(BATTLE_SYSTEM_PROMPT_BLOCK, /engine decides armies, movement, supply, scouting, battles, retreats, occupation and peace terms/i);
  assert.match(BATTLE_SYSTEM_PROMPT_BLOCK, /Do not write forces, unitOps, regionControlOps, regionTransfers or strikes/);
  assert.match(BATTLE_SYSTEM_PROMPT_BLOCK, /Declarations of war, alliances, peace offers, economy and the wider story are still yours to write/);
});

test("old war operations are stripped, while diplomacy, claims, projects, reports and structures stay", () => {
  const events = [
    {
      id: "e1",
      title: "A battle and an annexation",
      impacts: {
        actionIds: ["order-1"],
        forces: ["France | raise | 2"],
        regionClaims: [{ regionId: "r9", claimant: "France" }],
        regionControlOps: [{ op: "control", regionId: "r1", toCode: "France" }],
        regionTransfers: [{ regionId: "r1", toCode: "France" }],
        reports: [{ title: "A dispatch" }],
        strikes: ["France~bomber~r1~r2~1~0"],
        unitOps: [{ op: "spawn" }],
        markerOps: [{ op: "build" }],
      },
    },
    { id: "e2", title: "A quiet event", impacts: { regionClaims: [{ regionId: "r8", claimant: "Austria" }] } },
  ];
  const out = stripBattleSystemEventWarOps(events);
  assert.equal(out.changed, true);
  assert.deepEqual(out.removed, ["forces: 1", "regionControlOps: 1", "regionTransfers: 1", "strikes: 1", "unitOps: 1"]);
  assert.deepEqual(out.events[0].impacts.forces, []);
  assert.deepEqual(out.events[0].impacts.unitOps, []);
  assert.deepEqual(out.events[0].impacts.regionControlOps, []);
  assert.deepEqual(out.events[0].impacts.regionTransfers, []);
  assert.deepEqual(out.events[0].impacts.strikes, []);
  assert.deepEqual(out.events[0].impacts.actionIds, ["order-1"]);
  assert.equal(out.events[0].impacts.regionClaims.length, 1);
  assert.equal(out.events[0].impacts.reports.length, 1);
  assert.equal(out.events[0].impacts.markerOps.length, 1);
  assert.equal(out.events[1], events[1], "an untouched event is the same object");
  assert.equal(events[0].impacts.unitOps.length, 1, "the input is not changed");
});

test("nothing is reported changed when there is no old war operation", () => {
  const out = stripBattleSystemEventWarOps([{ id: "e1", impacts: { reports: [{ title: "News" }] } }, { id: "e2" }]);
  assert.equal(out.changed, false);
  assert.deepEqual(out.removed, []);
  assert.equal(out.events[0].impacts.reports.length, 1);
});
