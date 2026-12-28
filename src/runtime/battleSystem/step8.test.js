/*! Open Historia — Battle System: Step 8 short-war peace test © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/battleSystem/step8.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { normalizeBattleSystemState } from "./state.js";
import { buildRegionGraph } from "./graph.js";
import { advanceBattleSystemDays, setArmyOrder } from "./movement.js";
import { applyBattleSystemOp } from "./ops.js";
import { warPanelModel } from "./panel.js";

const square = (id, col, lat, owner, extra = {}) => ({
  type: "Feature",
  properties: { id, name: id, owner, typeId: "land", ...extra },
  geometry: {
    type: "Polygon",
    coordinates: [[
      [10 + col, lat], [11 + col, lat], [11 + col, lat + 1], [10 + col, lat + 1], [10 + col, lat],
    ]],
  },
});

const MAP = {
  type: "FeatureCollection",
  features: [
    ...Array.from({ length: 5 }, (_, col) => square(`F${col + 1}`, col, 50, "France")),
    ...Array.from({ length: 5 }, (_, col) => square(`A${col + 1}`, col, 49, "Austria", col === 4 ? { capital: true } : {})),
  ],
};
const GRAPH = buildRegionGraph(MAP);
const NAMES = new Map(Array.from({ length: 5 }, (_, col) => [`F${col + 1}`, `France ${col + 1}`])
  .concat(Array.from({ length: 5 }, (_, col) => [`A${col + 1}`, `Austria ${col + 1}`])));
const WAR = { id: "war-fr-at", title: "Austrian War", status: "active", sideA: ["France"], sideB: ["Austria"], goals: { France: ["A5"], Austria: ["F5"] } };
const DATE = "1740-05-01";
const MEN = (total) => ({ infantry: Math.round(total * 0.75), cavalry: Math.round(total * 0.15), artillery: Math.round(total * 0.1) });

const army = (id, owner, locationId, total, extra = {}) => ({
  id, owner, name: `Army of ${owner}`, men: MEN(total), morale: 80, supply: "fed", locationId, targetId: "", path: [],
  formation: "spread", stance: "normal", status: "ready", ...extra,
});

const NO_PAUSE = { aboutToEngage: false, siege: false, cutOff: false, newWar: false, allyCall: false, surrounded: false };

test("a short France-Austria war is fought, occupied and settled through a peace offer", () => {
  const start = normalizeBattleSystemState({
    version: 1,
    startedDate: DATE,
    armies: [
      army("fr-1", "France", "F5", 60000),
      army("at-1", "Austria", "A5", 6000, { stance: "allOut" }),
    ],
  });
  const ordered = setArmyOrder(start, { armyId: "fr-1", targetId: "A5", graph: GRAPH });
  assert.equal(ordered.ok, true);

  const fought = advanceBattleSystemDays(ordered.state, {
    days: 22,
    startDate: DATE,
    graph: GRAPH,
    wars: [WAR],
    playerOwners: ["France"],
    interrupts: NO_PAUSE,
  });
  assert.ok(fought.battles.length >= 1, "France met Austria in battle");
  const battle = fought.battles[0];
  assert.equal(battle.regionId, "A5");
  assert.equal(battle.winnerSide, "attacker");
  assert.ok(fought.occupations.some((row) => row.regionId === "A5" && row.occupier === "France" && row.completed === true), "France occupied the Austrian capital");
  const warRow = fought.wars.find((row) => row.warId === "war-fr-at");
  assert.ok(warRow, "the war has a Battle System row");
  assert.ok(warRow.support.Austria < 65, "Austrian war support fell with the battle and the lost capital");
  assert.ok(warRow.support.France > 55, "French war support rose with the victory");
  assert.ok(warRow.points.France >= 1, "the victory earned war points");

  // The player's panel sees the war, its support and the peace table.
  const worldDuring = {
    wars: [WAR],
    battleSystem: fought,
    regionOwnershipOverrides: { A5: "France" },
    regionSovereigntyOverrides: { A5: "Austria" },
  };
  const model = warPanelModel({
    world: worldDuring,
    state: fought,
    player: "France",
    date: "1740-05-23",
    graph: GRAPH,
    names: NAMES,
  });
  assert.equal(model.hasWar, true);
  assert.equal(model.sharedTargetName, "Austria 5");
  assert.ok(model.peace.points >= 1);
  const demand = model.peace.demands.find((row) => row.regionId === "A5");
  assert.ok(demand, "the occupied capital is offered as a demand");
  assert.equal(demand.occupied, true);
  assert.equal(demand.capital, true);

  // Offer white peace through the panel op: it ends the war, writes a treaty
  // and returns every occupied region to its legal owner.
  const game = { country: "France", gameDate: "1740-05-23" };
  const white = applyBattleSystemOp(worldDuring, game, { op: "offerPeace", warId: "war-fr-at", demands: [] }, { graph: GRAPH });
  assert.equal(white.error, "");
  assert.ok(white.world);
  assert.equal(white.world.wars[0].status, "ended");
  assert.equal(white.world.wars[0].endedDate, "1740-05-23");
  assert.equal(white.world.battleSystem.occupations.length, 0, "the occupation ends with the peace");
  const ownerAfter = white.world.regionSovereigntyOverrides?.A5
    || white.world.regionOwnershipOverrides?.A5
    || GRAPH.regionOf("A5").owner;
  assert.equal(ownerAfter, "Austria", "the occupied capital goes back on a white peace");
  assert.equal(white.world.peaceTreaties.length, 1);
  assert.equal(white.world.peaceTreaties[0].warId, "war-fr-at");
  assert.equal(white.world.peaceTreaties[0].terms.cessions, undefined);
  assert.equal(warPanelModel({ world: white.world, state: white.world.battleSystem, player: "France", date: "1740-05-23", graph: GRAPH }).hasWar, false, "the panel closes after peace");

  // The same war can be settled with a term when the enemy is ready to yield.
  const lowSupport = normalizeBattleSystemState({
    ...fought,
    wars: fought.wars.map((row) => (row.warId === "war-fr-at" ? { ...row, support: { ...row.support, Austria: 20 } } : row)),
  });
  const worldForTerms = { ...worldDuring, battleSystem: lowSupport };
  const annexed = applyBattleSystemOp(worldForTerms, game, {
    op: "offerPeace",
    warId: "war-fr-at",
    demands: [{ regionId: "A5", kind: "annex" }],
  }, { graph: GRAPH });
  assert.equal(annexed.error, "");
  assert.ok(annexed.world);
  assert.equal(annexed.treaty.to, "Austria");
  assert.equal(annexed.world.regionOwnershipOverrides.A5, "France", "the occupied capital is annexed");
  assert.equal(annexed.world.regionSovereigntyOverrides?.A5, undefined);
  assert.equal(annexed.world.wars[0].status, "ended");
});

test("peace ops refuse a demand the enemy will not take, and only the player can call allies or make peace", () => {
  const state = normalizeBattleSystemState({
    version: 1,
    startedDate: DATE,
    wars: [{ warId: "war-fr-at", startedDate: DATE, goals: { France: ["A5"], Austria: ["F5"] }, support: { France: 55, Austria: 65 }, points: {} }],
  });
  const world = { wars: [WAR], battleSystem: state };
  const game = { country: "France", gameDate: "1740-05-23" };
  const refused = applyBattleSystemOp(world, game, { op: "offerPeace", warId: "war-fr-at", demands: [{ regionId: "A2", kind: "annex" }] }, { graph: GRAPH });
  assert.equal(refused.error, "peaceRefused");
  assert.equal(refused.world, null);

  const notInWar = applyBattleSystemOp(world, { country: "Spain", gameDate: "1740-05-23" }, { op: "offerPeace", warId: "war-fr-at", demands: [] }, { graph: GRAPH });
  assert.equal(notInWar.error, "notInWar");
  const notInWarCall = applyBattleSystemOp(world, { country: "Spain", gameDate: "1740-05-23" }, { op: "callAlly", warId: "war-fr-at" }, { graph: GRAPH });
  assert.equal(notInWarCall.error, "notInWar");

  const enemyOrder = applyBattleSystemOp({
    ...world,
    battleSystem: { ...state, armies: [army("at-1", "Austria", "A5", 5000)] },
  }, game, { op: "armyOrder", armyId: "at-1", targetId: "F5" }, { graph: GRAPH });
  assert.equal(enemyOrder.error, "notYourArmy", "the player never commands an ally or enemy army");
});

test("the war panel model names pause reasons and offers a choice when surrounded", () => {
  const state = normalizeBattleSystemState({
    version: 1,
    startedDate: DATE,
    armies: [army("fr-1", "France", "F5", 60000)],
    pendingSkip: {
      skipId: "pause-1",
      startedDate: DATE,
      targetDate: "1740-05-03",
      pausedDate: "1740-05-02",
      daysDone: 1,
      daysRemaining: 1,
      stage: "battle",
      reasons: [
        { type: "aboutToEngage", key: "aboutToEngage:at-1:fr-1", owner: "France", armyId: "fr-1", regionId: "F5", date: "1740-05-02" },
        { type: "siege", key: "siege:A2", owner: "France", armyId: "", regionId: "A2", date: "1740-05-02" },
        { type: "newWar", key: "newWar:Austria:France", owner: "France", armyId: "", regionId: "", date: "1740-05-02" },
        { type: "allyCall", key: "allyCall:Spain:peace", owner: "France", armyId: "", regionId: "", date: "1740-05-02" },
        { type: "surrounded", key: "surrounded:F5:France", owner: "France", armyId: "", regionId: "F5", date: "1740-05-02" },
      ],
      handled: [],
      context: null,
    },
  });
  const world = { wars: [WAR], battleSystem: state };
  const model = warPanelModel({ world, state, player: "France", date: "1740-05-02", graph: GRAPH, names: NAMES });
  assert.equal(model.pause.daysRemaining, 1);
  assert.equal(model.pause.surrounded, true);
  assert.deepEqual(model.pause.choices, ["surrounded:F5:France"]);
  const byType = Object.fromEntries(model.pause.reasons.map((reason) => [reason.type, reason]));
  assert.equal(byType.aboutToEngage.enemyArmyId, "at-1");
  assert.equal(byType.siege.regionName, "Austria 2");
  assert.equal(byType.newWar.from, "Austria");
  assert.equal(byType.allyCall.from, "Spain");
  assert.equal(byType.allyCall.kind, "peace");
});

test("calling allies through the panel op changes their trust and the war's sides", () => {
  const withAllies = { ...WAR, sideA: ["France", "Spain"], goals: { France: ["A5"], Spain: ["F1"] } };
  const state = normalizeBattleSystemState({
    version: 1,
    startedDate: DATE,
    wars: [{ warId: "war-fr-at", startedDate: DATE, goals: { France: ["A5"] }, support: { France: 55, Spain: 60, Austria: 65 } }],
    allies: [{ warId: "war-fr-at", owner: "Spain", commitment: "limited", trust: 40, status: "joined", sharedTarget: "A5" }],
  });
  const world = { wars: [withAllies], battleSystem: state };
  const result = applyBattleSystemOp(world, { country: "France", gameDate: "1740-05-23" }, { op: "callAlly", warId: "war-fr-at" }, { graph: GRAPH });
  assert.equal(result.error, "");
  assert.equal(result.responses.length, 1);
  assert.equal(result.responses[0].decision, "hold");
  assert.equal(result.responses[0].trustAfter, 35);
  assert.equal(result.world.battleSystem.allies.find((row) => row.owner === "Spain").status, "holding");
  assert.ok(result.world.wars[0].sideA.includes("Spain"));
  const panelAfter = warPanelModel({
    world: result.world, state: result.world.battleSystem, player: "France", date: "1740-05-23", graph: GRAPH, names: NAMES,
  });
  assert.equal(panelAfter.alliesInfo.find((row) => row.owner === "Spain").called, true, "the panel knows Spain has answered");

  const repeated = applyBattleSystemOp(result.world, { country: "France", gameDate: "1740-05-23" }, { op: "callAlly", warId: "war-fr-at" }, { graph: GRAPH });
  assert.equal(repeated.error, "");
  assert.equal(repeated.responses[0].repeated, true);
  assert.equal(repeated.world.battleSystem.allies.find((row) => row.owner === "Spain").trust, 35, "a repeated call keeps trust");
  assert.ok(repeated.world.wars[0].sideA.includes("Spain"), "a repeated call keeps Spain on the side");
});
