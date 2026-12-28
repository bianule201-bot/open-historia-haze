/*! Open Historia — Battle System: allies, trust and commitment tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/battleSystem/allies.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { normalizeBattleSystemState } from "./state.js";
import {
  allyPolicyFor,
  answerAllyCall,
  callAllies,
  commitmentForTrust,
  inviteAlly,
  syncBattleSystemAllies,
} from "./allies.js";

const WAR = {
  id: "war-1",
  title: "Austrian War",
  status: "active",
  sideA: ["France", "Spain", "Naples"],
  sideB: ["Austria"],
  goals: { France: ["F5"], Spain: ["F3"], Austria: ["A5"] },
};

const allyState = (rows = []) => normalizeBattleSystemState({
  version: 1,
  startedDate: "1740-05-01",
  wars: [{ warId: "war-1", startedDate: "1740-05-01", goals: { France: ["F5"], Spain: ["F3"] }, support: { France: 55, Spain: 60, Naples: 60, Austria: 65 } }],
  allies: rows,
});

test("commitment follows trust: full at 60, limited at 30, wavering below", () => {
  assert.equal(commitmentForTrust(80), "full");
  assert.equal(commitmentForTrust(60), "full");
  assert.equal(commitmentForTrust(59), "limited");
  assert.equal(commitmentForTrust(30), "limited");
  assert.equal(commitmentForTrust(29), "wavering");
  assert.equal(commitmentForTrust(0), "wavering");
});

test("syncing a war gives each ally on a shared side its commitment and shared target", () => {
  const state = syncBattleSystemAllies(normalizeBattleSystemState({}), [WAR]);
  const france = state.allies.find((row) => row.warId === "war-1" && row.owner === "France");
  const spain = state.allies.find((row) => row.warId === "war-1" && row.owner === "Spain");
  assert.equal(france.commitment, "full");
  assert.equal(france.trust, 60);
  assert.equal(france.status, "joined");
  assert.equal(france.sharedTarget, "F5");
  assert.equal(spain.sharedTarget, "F5", "the side shares one target");
  assert.equal(state.allies.some((row) => row.owner === "Austria"), false, "a side of one has no ally row");
});

test("full allies join, limited allies hold, wavering allies refuse, and trust follows each answer", () => {
  const world = { wars: [{ ...WAR }] };
  const state = allyState([
    { warId: "war-1", owner: "Spain", commitment: "limited", trust: 40, status: "joined", sharedTarget: "F5" },
    { warId: "war-1", owner: "Naples", commitment: "wavering", trust: 10, status: "joined", sharedTarget: "F5" },
    { warId: "war-1", owner: "Portugal", commitment: "full", trust: 70, status: "holding", sharedTarget: "F5" },
  ]);
  const result = callAllies(world, state, { warId: "war-1", caller: "France", date: "1740-05-03" });
  assert.equal(result.ok, true);
  const byOwner = Object.fromEntries(result.responses.map((row) => [row.owner, row]));
  assert.equal(byOwner.Spain.decision, "hold");
  assert.equal(byOwner.Spain.trustBefore, 40);
  assert.equal(byOwner.Spain.trustAfter, 35);
  assert.equal(byOwner.Naples.decision, "refuse");
  assert.equal(byOwner.Naples.trustAfter, 0, "trust stops at zero");
  assert.equal(byOwner.Portugal.decision, "join");
  assert.equal(byOwner.Portugal.trustAfter, 75);

  const rows = Object.fromEntries(result.state.allies.map((row) => [row.owner, row]));
  assert.equal(rows.Spain.status, "holding");
  assert.equal(rows.Spain.commitment, "limited");
  assert.equal(rows.Naples.status, "refused");
  assert.equal(rows.Naples.commitment, "wavering");
  assert.equal(rows.Portugal.status, "joined");
  assert.equal(rows.Portugal.commitment, "full");

  const sideA = result.world.wars[0].sideA;
  assert.ok(sideA.includes("France"));
  assert.ok(sideA.includes("Spain"), "a holding ally stays on the side");
  assert.equal(sideA.includes("Naples"), false, "a refusing ally is taken off the side");
  assert.ok(sideA.includes("Portugal"), "a joining ally is entered on the side");
  assert.deepEqual(result.world.wars[0].sideB, ["Austria"]);
});

test("a neutral country can be invited to join the caller's side once", () => {
  const world = { wars: [{ ...WAR, sideA: ["France"], sideB: ["Austria"] }] };
  const state = allyState();
  const invited = inviteAlly(world, state, { warId: "war-1", caller: "France", country: "Spain", date: "1740-05-03" });
  assert.equal(invited.ok, true);
  assert.equal(invited.response.owner, "Spain");
  assert.equal(invited.response.decision, "join");
  assert.ok(invited.world.wars[0].sideA.includes("Spain"), "the invited country joins the war's side");
  assert.equal(invited.state.allies.find((row) => row.owner === "Spain").calledDate, "1740-05-03");
  const again = inviteAlly(invited.world, invited.state, { warId: "war-1", caller: "France", country: "Spain", date: "1740-05-04" });
  assert.equal(again.ok, false);
  const enemy = inviteAlly(world, state, { warId: "war-1", caller: "France", country: "Austria", date: "1740-05-03" });
  assert.equal(enemy.reason, "enemyAlly");
});

test("calling an ally that already joined does not grow its trust again", () => {
  const world = { wars: [{ ...WAR, sideA: ["France", "Spain"] }] };
  const state = allyState([{ warId: "war-1", owner: "Spain", commitment: "full", trust: 65, status: "joined", sharedTarget: "F5" }]);
  const result = callAllies(world, state, { warId: "war-1", caller: "France", date: "1740-05-03" });
  const spain = result.responses.find((row) => row.owner === "Spain");
  assert.equal(spain.decision, "join");
  assert.equal(spain.trustAfter, 65);
});

test("a second call to an ally that already answered spends no trust and keeps it on the side", () => {
  const world = { wars: [{ ...WAR, sideA: ["France", "Spain"] }] };
  const state = allyState([{ warId: "war-1", owner: "Spain", commitment: "limited", trust: 40, status: "joined", sharedTarget: "F5" }]);
  const first = callAllies(world, state, { warId: "war-1", caller: "France", date: "1740-05-03" });
  const afterFirst = first.state.allies.find((row) => row.owner === "Spain");
  assert.equal(afterFirst.trust, 35);
  assert.equal(afterFirst.status, "holding");
  assert.equal(afterFirst.calledDate, "1740-05-03");
  const second = callAllies(first.world, first.state, { warId: "war-1", caller: "France", date: "1740-05-04" });
  const afterSecond = second.state.allies.find((row) => row.owner === "Spain");
  assert.equal(afterSecond.trust, 35, "a repeated call costs no trust");
  assert.equal(afterSecond.status, "holding");
  assert.equal(second.responses.find((row) => row.owner === "Spain").repeated, true);
  assert.ok(second.world.wars[0].sideA.includes("Spain"), "the holding ally stays on the side");

  const lowWorld = { wars: [{ ...WAR, sideA: ["France", "Naples"] }] };
  const lowState = allyState([{ warId: "war-1", owner: "Naples", commitment: "wavering", trust: 10, status: "joined", sharedTarget: "F5" }]);
  const refused = callAllies(lowWorld, lowState, { warId: "war-1", caller: "France", date: "1740-05-03" });
  assert.equal(refused.world.wars[0].sideA.includes("Naples"), false, "a first refusal takes the ally off the side");
  const again = callAllies(refused.world, refused.state, { warId: "war-1", caller: "France", date: "1740-05-04" });
  assert.equal(again.state.allies.find((row) => row.owner === "Naples").trust, 0, "a repeated call after refusal costs no more trust");
  assert.equal(again.responses.find((row) => row.owner === "Naples").repeated, true);
});

test("an ally policy is defensive only when limited, holding or refused", () => {
  const state = allyState([
    { warId: "war-1", owner: "Spain", commitment: "limited", trust: 40, status: "holding" },
    { warId: "war-1", owner: "Naples", commitment: "wavering", trust: 0, status: "refused" },
    { warId: "war-1", owner: "Portugal", commitment: "full", trust: 75, status: "joined" },
  ]);
  assert.equal(allyPolicyFor(state, { warId: "war-1", owner: "Spain" }).defensiveOnly, true);
  assert.equal(allyPolicyFor(state, { warId: "war-1", owner: "Naples" }).refused, true);
  assert.equal(allyPolicyFor(state, { warId: "war-1", owner: "Portugal" }).defensiveOnly, false);
  assert.equal(allyPolicyFor(state, { warId: "war-1", owner: "Portugal" }).commitment, "full");
});

test("an explicit answer moves trust and the war ledger the same way", () => {
  const world = { wars: [{ ...WAR, sideA: ["France", "Spain"] }] };
  const state = allyState([{ warId: "war-1", owner: "Spain", commitment: "full", trust: 65, status: "joined" }]);
  const refused = answerAllyCall(world, state, { warId: "war-1", owner: "Spain", caller: "France", decision: "refuse", date: "1740-05-04" });
  assert.equal(refused.ok, true);
  assert.equal(refused.response.trustAfter, 50);
  assert.equal(refused.state.allies[0].status, "refused");
  assert.deepEqual(refused.world.wars[0].sideA, ["France"]);
  assert.equal(answerAllyCall(world, state, { warId: "missing", owner: "Spain" }).reason, "warMissing");
});
