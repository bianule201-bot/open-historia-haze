/*! Open Historia — Battle System: battles, retreats, rearguards, interrupts and pauses tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/battleSystem/battle.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { BATTLE_SYSTEM_SETTINGS as S } from "./settings.js";
import { normalizeBattleSystemState } from "./state.js";
import { buildRegionGraph } from "./graph.js";
import { addGameDays } from "../gameDates.js";
import {
  advanceBattleSystemDays,
  resumeBattleSystemSkip,
  setArmyOrder,
} from "./movement.js";
import { applyTurnBattleSystem } from "./apply.js";
import { applyBattleSystemOp } from "./ops.js";
import {
  battleBandFor,
  battleCavalryShare,
  battleGoodGround,
  battleRandomRoll,
  battleStanceAction,
  battleStrengthForArmy,
  findRetreatRoute,
  planDayBattles,
  regionHopDistance,
  resolveBattle,
  sideIsSurrounded,
} from "./battle.js";

const DATE = "1740-05-02";
const MIX = { infantry: 22500, cavalry: 4500, artillery: 3000 };
const LIGHT = { infantry: 30000, cavalry: 0, artillery: 0 };
const mixOf = (total) => ({
  infantry: Math.round(total * 0.75),
  cavalry: Math.round(total * 0.15),
  artillery: Math.round(total * 0.1),
});

// France's five regions are the top row, Austria's the bottom row; F5 touches
// A5, so the two countries meet along the right-hand edge.
const square = (id, col, lat, owner) => ({
  type: "Feature",
  properties: { id, name: id, owner, typeId: "land" },
  geometry: {
    type: "Polygon",
    coordinates: [[
      [10 + col, lat],
      [11 + col, lat],
      [11 + col, lat + 1],
      [10 + col, lat + 1],
      [10 + col, lat],
    ]],
  },
});

const gridMap = ({ owners = {} } = {}) => ({
  type: "FeatureCollection",
  features: [
    ...Array.from({ length: 5 }, (_, col) => square(`F${col + 1}`, col, 50, owners[`F${col + 1}`] ?? "France")),
    ...Array.from({ length: 5 }, (_, col) => square(`A${col + 1}`, col, 49, owners[`A${col + 1}`] ?? "Austria")),
  ],
});

const gridGraph = ({ owners = {}, ground = null } = {}) => buildRegionGraph(gridMap({ owners }), { ground });
const allOwnedBy = (owner) => Object.fromEntries(
  ["F1", "F2", "F3", "F4", "F5", "A1", "A2", "A3", "A4", "A5"].map((id) => [id, owner]),
);
const allAustria = () => allOwnedBy("Austria");
const allFrance = () => allOwnedBy("France");

const WAR = { id: "war-1", status: "active", sideA: ["France"], sideB: ["Austria"] };

const force = (extra = {}) => ({
  id: "fr-1",
  owner: "France",
  name: "France",
  men: MIX,
  morale: 80,
  supply: "fed",
  locationId: "A3",
  targetId: "",
  path: [],
  formation: "spread",
  stance: "normal",
  status: "ready",
  ...extra,
});

const austria = (extra = {}) => force({
  id: "at-1",
  owner: "Austria",
  name: "Austria",
  ...extra,
});

const stateOf = (...armies) => normalizeBattleSystemState({
  version: 1,
  startedDate: "1740-05-01",
  ground: {},
  armies,
});

const basePlan = (extra = {}) => ({
  war: WAR,
  warId: "war-1",
  regionId: "A3",
  battleRegion: "A3",
  side0Ids: ["fr-1"],
  side1Ids: ["at-1"],
  side0Owners: ["France"],
  side1Owners: ["Austria"],
  defenderSide: 1,
  ...extra,
});

const spyReport = (viewer, armyId, seenMen, atDate = DATE) => ({
  id: `${viewer}::${armyId}`,
  viewer,
  armyId,
  subjectOwner: viewer === "France" ? "Austria" : "France",
  source: "spy",
  seenMen,
  atDate,
});

const resolveOne = ({ state, plan = basePlan(), graph = gridGraph(), intel = [], date = DATE, choices = {}, playerOwners = [] }) => resolveBattle({
  plan,
  battleId: `battle:${date}:war-1:${plan.battleRegion || plan.regionId}`,
  date,
  graph,
  armies: state.armies,
  intel,
  occupations: state.occupations,
  choices,
  playerOwners,
});

test("army strength applies morale, supply, formation, surprise, artillery and good ground", () => {
  const full = battleStrengthForArmy({ men: MIX, morale: 80, supply: "fed", formation: "spread" });
  assert.ok(Math.abs(full - 30000 * 0.8 * 1.1) < 1e-6);
  const massed = battleStrengthForArmy({ men: MIX, morale: 80, supply: "fed", formation: "massed" });
  assert.ok(Math.abs(massed - full * 1.1) < 1e-6);
  const surprised = battleStrengthForArmy({ men: MIX, morale: 80, supply: "fed", formation: "spread" }, { surprised: true });
  assert.ok(Math.abs(surprised - full * 0.85) < 1e-6);
  const massedSurprised = battleStrengthForArmy({ men: MIX, morale: 80, supply: "fed", formation: "massed" }, { surprised: true });
  assert.ok(Math.abs(massedSurprised - massed) < 1e-6, "a massed army never takes the spread surprise penalty");
  const goodGround = battleStrengthForArmy({ men: MIX, morale: 80, supply: "fed", formation: "spread" }, { defenderGoodGround: true });
  assert.ok(Math.abs(goodGround - full * 1.25) < 1e-6);
  assert.ok(Math.abs(battleStrengthForArmy({ men: MIX, morale: 80, supply: "short", formation: "spread" }) - full * 0.8) < 1e-6);
  assert.ok(Math.abs(battleStrengthForArmy({ men: MIX, morale: 80, supply: "starving", formation: "spread" }) - full * 0.6) < 1e-6);
  assert.ok(Math.abs(battleStrengthForArmy({ men: MIX, morale: 80, supply: "cutOff", formation: "spread" }) - full * 0.6) < 1e-6);
  assert.ok(Math.abs(battleStrengthForArmy({ men: MIX, morale: 50, supply: "fed", formation: "spread" }) - full * (50 / 80)) < 1e-6);
  const noGuns = battleStrengthForArmy({ men: LIGHT, morale: 100, supply: "fed", formation: "spread" });
  assert.equal(noGuns, 30000, "no artillery means no artillery bonus");
  const allGuns = battleStrengthForArmy({ men: { infantry: 0, cavalry: 0, artillery: 30000 }, morale: 100, supply: "fed", formation: "spread" });
  assert.equal(allGuns, 30000 * 1.1, "the artillery bonus stops at ten percent");
  assert.equal(battleStrengthForArmy({ men: { infantry: 0, cavalry: 0, artillery: 0 }, morale: 100 }), 0);
});

test("the seeded battle roll stays within twenty percent and is stable for one seed", () => {
  for (const seed of ["a", "b", DATE, "1740-05-02|war-1|A3|fr-1|at-1|attacker", "x".repeat(500)]) {
    const roll = battleRandomRoll(seed);
    assert.ok(roll >= 0.8 - 1e-9 && roll <= 1.2 + 1e-9, `${seed} roll ${roll} stays inside ±20%`);
    assert.equal(battleRandomRoll(seed), roll, "the same seed gives the same roll");
  }
  assert.equal(battleRandomRoll("a", 0), 1);
  assert.ok(battleRandomRoll("a", 0.5) >= 0.5 - 1e-9 && battleRandomRoll("a", 0.5) <= 1.5 + 1e-9);
  assert.notEqual(battleRandomRoll("a"), battleRandomRoll("b"));
});

test("ratio bands and the stance table meet every approved boundary", () => {
  assert.deepEqual(
    [1, 1.2499, 1.25, 1.9999, 2, 3].map((ratio) => {
      const band = battleBandFor(ratio);
      return [band.from, band.below, band.winnerLoss, band.loserLoss, band.winnerMorale, band.loserMorale];
    }),
    [
      [1, 1.25, 0.12, 0.15, 0, -10],
      [1, 1.25, 0.12, 0.15, 0, -10],
      [1.25, 2, 0.08, 0.2, 5, -20],
      [1.25, 2, 0.08, 0.2, 5, -20],
      [2, null, 0.05, 0.35, 10, -35],
      [2, null, 0.05, 0.35, 10, -35],
    ],
  );
  assert.equal(battleBandFor(0.5).from, 1);
  assert.equal(battleBandFor("bad").from, 1);
  for (const stance of ["cautious", "normal", "allOut"]) {
    assert.equal(battleStanceAction(stance, 0.5), "pressOn");
    assert.equal(battleStanceAction(stance, 1.1999), "pressOn");
  }
  assert.equal(battleStanceAction("cautious", 1.2), "retreat");
  assert.equal(battleStanceAction("cautious", 1.9999), "retreat");
  assert.equal(battleStanceAction("cautious", 2), "retreat");
  assert.equal(battleStanceAction("normal", 1.2), "holdAndCall");
  assert.equal(battleStanceAction("normal", 1.9999), "holdAndCall");
  assert.equal(battleStanceAction("normal", 2), "retreat");
  assert.equal(battleStanceAction("allOut", 1.2), "pressOn");
  assert.equal(battleStanceAction("allOut", 1.9999), "pressOn");
  assert.equal(battleStanceAction("allOut", 2), "holdAndCall");
  assert.equal(battleStanceAction("unknown", 1.5), "holdAndCall");
  assert.equal(battleGoodGround({ ground: "rough" }), true);
  assert.equal(battleGoodGround({ ground: "veryRough" }), true);
  assert.equal(battleGoodGround({ ground: "road" }), false);
  assert.equal(battleGoodGround(null), false);
  assert.equal(battleCavalryShare({ men: MIX }), 0.15);
  assert.equal(battleCavalryShare({ men: LIGHT }), 0);
  assert.equal(battleCavalryShare({ men: { infantry: 0, cavalry: 0, artillery: 0 } }), 0);
});

test("region hop distance counts borders and respects its limit", () => {
  const graph = gridGraph();
  assert.equal(regionHopDistance(graph, "A3", "A3"), 0);
  assert.equal(regionHopDistance(graph, "A3", "A1"), 2);
  assert.equal(regionHopDistance(graph, "A3", "F1"), 3);
  assert.equal(regionHopDistance(graph, "A4", "A5"), 1);
  assert.equal(regionHopDistance(graph, "A5", "F1", 4), -1);
  assert.equal(regionHopDistance(graph, "A5", "F1", 5), 5);
  assert.equal(regionHopDistance(graph, "A5", "nowhere", 5), -1);
  assert.equal(regionHopDistance(null, "A5", "F1"), -1);
});

test("good ground raises only the defender and the battle record follows the rolled band", () => {
  const graph = gridGraph({ ground: { A3: "rough" } });
  const state = stateOf(force(), austria());
  const result = resolveOne({ state, graph });
  const battle = result.battle;
  assert.equal(battle.goodGround, true);
  assert.ok(Math.abs(battle.sides.attacker.rawStrength - 26400) < 1e-6);
  assert.ok(Math.abs(battle.sides.defender.rawStrength - 33000) < 1e-6);
  assert.ok(Math.abs(battle.armies.find((row) => row.armyId === "fr-1").strength - 26400) < 1e-6);
  assert.ok(Math.abs(battle.armies.find((row) => row.armyId === "at-1").strength - 33000) < 1e-6);
  assert.equal(battle.sides[battle.winnerSide].strength, Math.max(battle.sides.attacker.strength, battle.sides.defender.strength));
  const winner = battle.sides[battle.winnerSide];
  const loserSide = battle.winnerSide === "attacker" ? "defender" : "attacker";
  const loser = battle.sides[loserSide];
  assert.ok(Math.abs(battle.ratio - Number((winner.strength / loser.strength).toFixed(4))) < 1e-9);
  const band = battleBandFor(battle.ratio);
  assert.equal(battle.winnerLoss, band.winnerLoss);
  assert.equal(battle.loserLoss, band.loserLoss);
  assert.equal(battle.winnerMorale, band.winnerMorale);
  assert.equal(battle.loserMorale, band.loserMorale);
  assert.equal(winner.moraleChange, band.winnerMorale);
  assert.equal(loser.moraleChange, band.loserMorale);
  assert.equal(winner.men - winner.loss, 30000 - winner.loss);
  assert.equal(result.notices.filter((notice) => notice.type === "battle").length, 1, "one battle makes one event");
  assert.equal(battle.roll, undefined, "the record keeps one roll for each side, not a hidden roll");
  assert.ok(battle.sides.attacker.roll >= 0.8 && battle.sides.attacker.roll <= 1.2);
  assert.ok(battle.sides.defender.roll >= 0.8 && battle.sides.defender.roll <= 1.2);
});

test("a spread army with under ten percent cavalry is surprised unless its side scouted the enemy", () => {
  const graph = gridGraph();
  const state = stateOf(
    force({ men: LIGHT, stance: "allOut" }),
    austria({ men: MIX }),
  );
  const blind = resolveOne({ state, graph });
  assert.deepEqual(blind.battle.surprisedArmies, ["fr-1"]);
  assert.equal(blind.battle.sides.attacker.rawStrength, 30000 * 0.8 * 0.85);
  assert.equal(blind.battle.sides.defender.rawStrength, 26400);
  assert.equal(blind.battle.stanceActions.attacker.action, "pressOn");
  assert.equal(blind.battle.stanceActions.defender.action, "pressOn");

  const scouted = resolveOne({
    state,
    graph,
    intel: [
      spyReport("France", "at-1", 30000),
      spyReport("Austria", "fr-1", 30000),
    ],
  });
  assert.deepEqual(scouted.battle.surprisedArmies, []);
  assert.equal(scouted.battle.sides.attacker.rawStrength, 24000);
  assert.equal(scouted.battle.sides.defender.rawStrength, 26400);
  assert.equal(scouted.battle.stanceActions.attacker.action, "pressOn");
  assert.equal(scouted.battle.stanceActions.defender.action, "pressOn");
});

test("cavalry pursuit adds five points unless the loser has cavalry cover, and losses follow the band", () => {
  const graph = gridGraph();
  const uncovered = resolveOne({
    state: stateOf(force({ men: mixOf(40000) }), austria({ men: { infantry: 10000, cavalry: 0, artillery: 0 } })),
    graph,
  });
  assert.equal(uncovered.battle.winnerOwner, "France");
  assert.equal(uncovered.battle.winnerLoss, 0.05);
  assert.equal(uncovered.battle.pursuit, true);
  assert.equal(uncovered.battle.loserLoss, 0.4);
  assert.equal(uncovered.battle.winnerMorale, 10);
  assert.equal(uncovered.battle.loserMorale, -35);
  assert.equal(uncovered.battle.sides.attacker.loss, 2000);
  assert.equal(uncovered.battle.sides.defender.loss, 4000);
  assert.deepEqual(uncovered.armies.find((army) => army.id === "fr-1").men, { infantry: 28500, cavalry: 5700, artillery: 3800 });
  assert.deepEqual(uncovered.armies.find((army) => army.id === "fr-1").morale, 90);
  const uncoveredLoser = uncovered.armies.find((army) => army.id === "at-1");
  assert.deepEqual(uncoveredLoser.men, { infantry: 4800, cavalry: 0, artillery: 0 });
  assert.equal(uncoveredLoser.morale, 45);
  assert.equal(uncovered.battle.retreats[0].rearguard.men.infantry, 1200, "twenty percent of the remaining infantry");
  assert.equal(uncovered.armies.find((army) => army.id === uncovered.battle.rearguardArmyIds[0]).men.infantry, 1200);

  const covered = resolveOne({
    state: stateOf(force({ men: mixOf(40000) }), austria({ men: mixOf(10000) })),
    graph,
  });
  assert.equal(covered.battle.winnerOwner, "France");
  assert.equal(covered.battle.pursuit, false, "fifteen percent cavalry cancels the extra pursuit loss");
  assert.equal(covered.battle.loserLoss, 0.35);
  assert.equal(covered.battle.sides.defender.loss, 3500);
  assert.deepEqual(covered.armies.find((army) => army.id === "at-1").men, { infantry: 3900, cavalry: 975, artillery: 650 });
  assert.equal(covered.battle.retreats[0].rearguard.men.infantry, 975);
});

test("a loser with a one-day lead escapes safely", () => {
  const graph = gridGraph({ owners: { A3: "France", A4: "France", A5: "France" } });
  const state = stateOf(
    force({ men: { infantry: 15000, cavalry: 5000, artillery: 5000 }, locationId: "A4" }),
    austria({ men: { infantry: 10000, cavalry: 0, artillery: 0 }, locationId: "A4" }),
  );
  const result = resolveBattle({
    plan: basePlan({ regionId: "A4", battleRegion: "A4", defenderSide: 0 }),
    battleId: "battle:1740-05-02:war-1:A4",
    date: DATE,
    graph,
    armies: state.armies,
    occupations: state.occupations,
  });
  assert.equal(result.battle.winnerOwner, "France");
  const retreat = result.battle.retreats[0];
  assert.equal(retreat.armyId, "at-1");
  assert.equal(retreat.ok, true);
  assert.equal(retreat.safe, true);
  assert.equal(retreat.rearguard, null);
  assert.equal(retreat.targetId, "A2");
  assert.deepEqual(retreat.path, ["A3", "A2"]);
  assert.equal(retreat.days, 4);
  assert.equal(retreat.enemyDays, 5, "the enemy needs half a day more per region with twenty percent artillery");
  assert.equal(result.battle.rearguardArmyIds.length, 0);
  const loser = result.armies.find((army) => army.id === "at-1");
  assert.equal(loser.status, "retreating");
  assert.equal(loser.targetId, "A2");
  assert.deepEqual(loser.path, ["A3", "A2"]);
  assert.equal(result.armies.some((army) => army.id.includes(":rearguard:")), false);
});

test("a loser without a one-day lead leaves a rearguard that holds for one day", () => {
  const graph = gridGraph();
  const state = stateOf(force({ men: mixOf(40000) }), austria({ men: mixOf(10000) }));
  const result = resolveOne({ state, graph });
  assert.equal(result.battle.winnerOwner, "France");
  const retreat = result.battle.retreats[0];
  assert.equal(retreat.safe, false);
  assert.equal(retreat.targetId, "A2");
  assert.deepEqual(retreat.path, ["A2"]);
  assert.equal(retreat.rearguard.men.infantry, 975);
  assert.equal(retreat.rearguard.holdsDays, 1);
  assert.equal(retreat.rearguard.holdsUntilDate, addGameDays(DATE, 1));
  assert.equal(retreat.rearguard.regionId, "A3");
  const rearguard = result.armies.find((army) => army.id === retreat.rearguard.armyId);
  assert.equal(rearguard.status, "fighting");
  assert.equal(rearguard.locationId, "A3");
  assert.equal(rearguard.holdsUntilDate, "1740-05-03");
  assert.deepEqual(rearguard.men, { infantry: 975, cavalry: 0, artillery: 0 });
  assert.equal(result.battle.rearguardArmyIds[0], rearguard.id);
  assert.equal(result.notices.some((notice) => notice.type === "rearguard"), true);
  assert.equal(result.notices.some((notice) => notice.type === "retreat"), true);

  // The next day the rearguard is gone and a notice records it.
  const nextState = normalizeBattleSystemState({
    version: 1,
    startedDate: DATE,
    armies: result.armies.map((army) => (
      army.id === "fr-1" ? { ...army, locationId: "F5", targetId: "", path: [], marchProgress: 0, status: "ready" } : army
    )),
  });
  const after = advanceBattleSystemDays(nextState, {
    days: 1,
    startDate: DATE,
    targetDate: "1740-05-03",
    graph,
    wars: [WAR],
    playerOwners: [],
  });
  const gone = after.armies.find((army) => army.id === rearguard.id);
  assert.equal(gone.status, "destroyed");
  assert.deepEqual(gone.men, { infantry: 0, cavalry: 0, artillery: 0 });
  assert.equal(after.notices.filter((notice) => notice.type === "rearguardLost").length, 1);
  assert.equal(after.battles.length, 0);
});

test("a surrounded side with no path to supply surrenders instead of retreating", () => {
  const surroundedGraph = gridGraph({ owners: allAustria() });
  const state = stateOf(force({ men: mixOf(40000) }), austria({ men: mixOf(10000) }));
  assert.equal(sideIsSurrounded({ graph: surroundedGraph, armies: state.armies, ids: ["fr-1"], occupations: [] }), true);
  assert.equal(sideIsSurrounded({ graph: surroundedGraph, armies: state.armies, ids: ["at-1"], occupations: [] }), false);
  assert.equal(findRetreatRoute({ graph: surroundedGraph, army: state.armies[0], occupations: [] }).reason, "noPath");
  assert.equal(findRetreatRoute({ graph: null, army: state.armies[0], occupations: [] }).reason, "noMap");
  assert.equal(findRetreatRoute({ graph: gridGraph(), army: state.armies[1], occupations: [] }).ok, true);

  const graph = gridGraph({ owners: allFrance() });
  assert.equal(findRetreatRoute({ graph, army: state.armies[1], occupations: [] }).reason, "noPath");
  const result = resolveBattle({
    plan: basePlan({ defenderSide: 0 }),
    battleId: "battle:1740-05-02:war-1:A3",
    date: DATE,
    graph,
    armies: state.armies,
    occupations: state.occupations,
  });
  assert.equal(result.battle.winnerOwner, "France");
  const loser = result.armies.find((army) => army.id === "at-1");
  assert.equal(loser.status, "surrendered");
  assert.deepEqual(loser.men, { infantry: 0, cavalry: 0, artillery: 0 });
  assert.deepEqual(result.battle.surrenderedArmyIds, ["at-1"]);
  assert.deepEqual(result.battle.surrenderedOwners, ["Austria"]);
  assert.equal(result.notices.some((notice) => notice.type === "surrendered"), true);
  assert.equal(result.notices.some((notice) => notice.type === "battle"), true);
});

test("nearby clashes make one battle and nearby friendly armies join", () => {
  const graph = gridGraph();
  const state = stateOf(
    force({ id: "fr-1", locationId: "A3" }),
    austria({ id: "at-1", locationId: "A3" }),
    force({ id: "fr-2", locationId: "A4" }),
    austria({ id: "at-2", locationId: "A4" }),
    force({ id: "fr-3", locationId: "F3" }),
    force({ id: "fr-4", locationId: "A1" }),
    austria({ id: "at-4", locationId: "A1" }),
  );
  const plans = planDayBattles({ armies: state.armies, previousLocations: new Map(), graph, wars: [WAR] });
  assert.equal(plans.length, 2, "A3 and A4 make one battle; A1 is too far away");
  const nearby = plans.find((plan) => plan.battleRegion === "A3");
  const far = plans.find((plan) => plan.battleRegion === "A1");
  assert.deepEqual(nearby.contactRegions, ["A3", "A4"]);
  assert.deepEqual(nearby.side0Ids, ["fr-1", "fr-2", "fr-3"], "the friendly army within two march days joins");
  assert.deepEqual(nearby.side1Ids, ["at-1", "at-2"]);
  assert.deepEqual(far.contactRegions, ["A1"]);
  assert.deepEqual(far.side0Ids, ["fr-4"]);
  assert.deepEqual(far.side1Ids, ["at-4"]);
  assert.deepEqual(planDayBattles({ armies: state.armies, previousLocations: new Map(), graph, wars: [{ ...WAR, status: "ended" }] }), []);
  assert.deepEqual(planDayBattles({ armies: state.armies, previousLocations: new Map(), graph, wars: [] }), []);

  const result = resolveBattle({
    plan: nearby,
    battleId: "battle:1740-05-02:war-1:A3",
    date: DATE,
    graph,
    armies: state.armies,
    occupations: state.occupations,
  });
  assert.equal(result.battle.regionId, "A3");
  assert.deepEqual(result.battle.sides.attacker.armyIds, ["fr-1", "fr-2", "fr-3"]);
  assert.deepEqual(result.battle.sides.defender.armyIds, ["at-1", "at-2"]);
  assert.equal(result.battle.sides.attacker.men, 90000);
  assert.equal(result.battle.sides.defender.men, 60000);
  assert.equal(result.notices.filter((notice) => notice.type === "battle").length, 1, "one battle is one event");
});

test("stance can withdraw before fighting or hold and call the nearest friendly within four regions", () => {
  const graph = gridGraph();
  const retreatState = stateOf(
    force({ stance: "normal" }),
    austria({ stance: "allOut" }),
  );
  const withdrew = resolveOne({
    state: retreatState,
    graph,
    intel: [
      spyReport("France", "at-1", 120000),
      spyReport("Austria", "fr-1", 60000),
    ],
  });
  assert.equal(withdrew.battle, null);
  assert.equal(withdrew.notices.some((notice) => notice.type === "retreat"), true);
  assert.equal(withdrew.notices.some((notice) => notice.type === "rearguard"), true);
  const french = withdrew.armies.find((army) => army.id === "fr-1");
  assert.equal(french.status, "retreating");
  assert.equal(french.targetId, "F3");
  assert.deepEqual(french.path, ["F3"]);
  assert.equal(french.holdsUntilDate, "", "the army does not hold; its new rearguard does");

  const callState = stateOf(
    force({ id: "fr-1", locationId: "A5", stance: "normal" }),
    austria({ id: "at-1", locationId: "A5", stance: "allOut" }),
    force({ id: "fr-2", locationId: "A4" }),
    force({ id: "fr-far", locationId: "F1" }),
  );
  const callPlan = basePlan({ regionId: "A5", battleRegion: "A5" });
  const called = resolveOne({
    state: callState,
    plan: callPlan,
    graph,
    intel: [
      spyReport("France", "at-1", 40000),
      spyReport("Austria", "fr-1", 60000),
    ],
  });
  assert.equal(called.battle.stanceActions.attacker.action, "holdAndCall");
  assert.equal(called.battle.stanceActions.defender.action, "holdAndCall");
  assert.deepEqual(called.battle.calledArmyIds, ["fr-2"], "only the nearest friendly inside four regions is called");
  assert.deepEqual(called.battle.sides.attacker.armyIds, ["fr-1", "fr-2"]);
  assert.equal(called.battle.sides.attacker.armyIds.includes("fr-far"), false);

  const aloneState = stateOf(
    force({ id: "fr-1", locationId: "A5", stance: "normal" }),
    austria({ id: "at-1", locationId: "A5", stance: "allOut" }),
    force({ id: "fr-far", locationId: "F1" }),
  );
  const alone = resolveOne({
    state: aloneState,
    plan: callPlan,
    graph,
    intel: [
      spyReport("France", "at-1", 40000),
      spyReport("Austria", "fr-1", 60000),
    ],
  });
  assert.deepEqual(alone.battle.calledArmyIds, [], "a friendly army five regions away is not called");
  assert.equal(alone.battle.stanceActions.attacker.action, "holdAndCall");
  assert.deepEqual(alone.battle.sides.attacker.armyIds, ["fr-1"]);
});

test("France and Austria on ten regions fight one battle event, then the loser leaves a rearguard", () => {
  const graph = gridGraph();
  const start = stateOf(
    force({ locationId: "F5" }),
    austria({ locationId: "A1" }),
  );
  const frenchOrder = setArmyOrder(start, { armyId: "fr-1", targetId: "A1", graph });
  const bothOrdered = setArmyOrder(frenchOrder.state, { armyId: "at-1", targetId: "F5", graph }).state;
  const result = advanceBattleSystemDays(bothOrdered, {
    days: 10,
    startDate: "1740-05-01",
    graph,
    wars: [WAR],
    playerOwners: [],
  });
  assert.equal(result.battles.length, 1, "one battle is one event");
  const battle = result.battles[0];
  assert.equal(battle.id, "battle:1740-05-08:war-1:A3");
  assert.equal(battle.date, "1740-05-08");
  assert.equal(battle.regionId, "A3");
  assert.equal(battle.winnerOwner, "France");
  assert.equal(battle.winnerSide, "attacker");
  assert.equal(battle.ratio, 1.3147);
  assert.equal(battle.winnerLoss, 0.08);
  assert.equal(battle.loserLoss, 0.2);
  assert.equal(battle.pursuit, false, "Austria's fifteen percent cavalry covers its retreat");
  assert.equal(battle.winnerMorale, 5);
  assert.equal(battle.loserMorale, -20);
  assert.equal(battle.sides.attacker.men, 30000);
  assert.equal(battle.sides.defender.men, 30000);
  assert.equal(battle.sides.attacker.loss, 2400);
  assert.equal(battle.sides.defender.loss, 6000);
  assert.equal(battle.retreats.length, 1);
  assert.equal(battle.retreats[0].armyId, "at-1");
  assert.equal(battle.retreats[0].safe, false);
  assert.equal(battle.retreats[0].targetId, "A3");
  assert.equal(battle.retreats[0].rearguard.men.infantry, 3600);
  assert.equal(battle.retreats[0].rearguard.holdsUntilDate, "1740-05-09");

  const rearguardId = battle.rearguardArmyIds[0];
  assert.equal(Boolean(rearguardId), true);
  const french = result.armies.find((army) => army.id === "fr-1");
  const austrian = result.armies.find((army) => army.id === "at-1");
  const rearguard = result.armies.find((army) => army.id === rearguardId);
  assert.deepEqual(french.men, { infantry: 20700, cavalry: 4140, artillery: 2760 });
  assert.equal(french.morale, 85);
  assert.equal(french.locationId, "A2");
  assert.equal(french.targetId, "A1");
  assert.deepEqual(french.path, ["A1"]);
  assert.equal(french.status, "marching");
  assert.deepEqual(austrian.men, { infantry: 14400, cavalry: 3600, artillery: 2400 });
  assert.equal(austrian.morale, 60);
  assert.equal(austrian.locationId, "A3");
  assert.equal(austrian.status, "ready");
  assert.equal(rearguard.status, "destroyed");
  assert.deepEqual(rearguard.men, { infantry: 0, cavalry: 0, artillery: 0 });
  assert.equal(result.notices.filter((notice) => notice.type === "battle").length, 1);
  for (const type of ["rearguard", "retreat", "rearguardLost"]) {
    assert.equal(result.notices.filter((notice) => notice.type === type).length, 1, `${type} notice once`);
  }
});

test("a player about-to-engage pause survives reload, pauses once, and resumes after new orders", async () => {
  const graph = gridGraph();
  const start = stateOf(force({ locationId: "F5" }), austria({ locationId: "A1" }));
  const frenchOrder = setArmyOrder(start, { armyId: "fr-1", targetId: "A1", graph });
  const bothOrdered = setArmyOrder(frenchOrder.state, { armyId: "at-1", targetId: "F5", graph }).state;
  const paused = advanceBattleSystemDays(bothOrdered, {
    days: 10,
    startDate: "1740-05-01",
    graph,
    wars: [WAR],
    playerOwners: ["France"],
  });
  const pending = paused.pendingSkip;
  assert.equal(Boolean(pending), true);
  assert.equal(pending.stage, "done");
  assert.equal(pending.pausedDate, "1740-05-06");
  assert.equal(pending.daysDone, 5);
  assert.equal(pending.daysRemaining, 5);
  assert.equal(pending.reasons.length, 1);
  assert.equal(pending.reasons[0].type, "aboutToEngage");
  assert.equal(pending.reasons[0].key, "aboutToEngage:at-1:fr-1");
  assert.equal(pending.reasons[0].owner, "France");
  assert.equal(pending.reasons[0].armyId, "fr-1");
  assert.equal(pending.reasons[0].regionId, "A4");
  assert.equal(pending.context, null);
  assert.equal(paused.battles.length, 0);
  const atPause = (id) => paused.armies.find((army) => army.id === id);
  assert.equal(atPause("fr-1").locationId, "A4");
  assert.equal(atPause("at-1").locationId, "A3");
  assert.equal(atPause("fr-1").marchProgress, 0.5);
  assert.equal(atPause("at-1").marchProgress, 0.5);

  const reloaded = normalizeBattleSystemState(JSON.parse(JSON.stringify(paused)));
  assert.deepEqual(reloaded, paused, "the pending skip survives a reload");
  let mapLoads = 0;
  const applied = await applyTurnBattleSystem({
    baseWorld: { battleSystem: reloaded, wars: [WAR] },
    baseGame: { gameDate: "1740-05-20", country: "France" },
    nextGame: { gameDate: "1740-06-01" },
    requestedDays: 10,
    loadRegions: async () => {
      mapLoads += 1;
      return gridMap();
    },
  });
  assert.equal(mapLoads, 0, "a paused skip waits for orders and does not read the map");
  assert.deepEqual(applied, reloaded);

  let stopped = setArmyOrder(paused, { armyId: "fr-1", targetId: "", graph }).state;
  stopped = setArmyOrder(stopped, { armyId: "at-1", targetId: "", graph }).state;
  const afterOrders = resumeBattleSystemSkip(stopped, { graph, wars: [WAR], playerOwners: ["France"] });
  assert.equal(afterOrders.pendingSkip, null);
  assert.equal(afterOrders.battles.length, 0);
  assert.equal(afterOrders.armies.find((army) => army.id === "fr-1").locationId, "A4");
  assert.equal(afterOrders.armies.find((army) => army.id === "fr-1").status, "ready");
  assert.equal(afterOrders.armies.find((army) => army.id === "at-1").locationId, "A3");
  assert.equal(afterOrders.armies.find((army) => army.id === "at-1").status, "ready");

  // Resuming without new orders keeps the old handled threat, so the same
  // pair never pauses the skip twice; the armies meet and fight once.
  const resumed = resumeBattleSystemSkip(paused, { graph, wars: [WAR], playerOwners: ["France"] });
  assert.equal(resumed.pendingSkip, null, "the same threat does not pause the skip again");
  assert.equal(resumed.battles.length, 1);
  assert.equal(resumed.battles[0].date, "1740-05-08");
  assert.equal(resumed.notices.filter((notice) => notice.type === "battle").length, 1);
});

test("a paused skip changes orders and resumes through the panel op, and keeps the pause when only an order is sent", () => {
  const graph = gridGraph();
  const start = stateOf(force({ locationId: "F5" }), austria({ locationId: "A1" }));
  const frenchOrder = setArmyOrder(start, { armyId: "fr-1", targetId: "A1", graph });
  const bothOrdered = setArmyOrder(frenchOrder.state, { armyId: "at-1", targetId: "F5", graph }).state;
  const paused = advanceBattleSystemDays(bothOrdered, {
    days: 10,
    startDate: "1740-05-01",
    graph,
    wars: [WAR],
    playerOwners: ["France"],
  });
  assert.ok(paused.pendingSkip);
  const world = { wars: [WAR], battleSystem: paused };
  const game = { country: "France", gameDate: "1740-05-06" };

  const ordered = applyBattleSystemOp(world, game, { op: "armyOrder", armyId: "fr-1", targetId: "", graph }, { graph });
  assert.equal(ordered.error, "");
  assert.ok(ordered.world.battleSystem.pendingSkip, "sending new orders keeps the paused skip ready to resume");
  assert.equal(ordered.world.battleSystem.armies.find((army) => army.id === "fr-1").status, "ready");
  const stopped = applyBattleSystemOp(ordered.world, game, { op: "resumeSkip" }, { graph });
  assert.equal(stopped.error, "");
  assert.equal(stopped.world.battleSystem.pendingSkip, null);
  assert.equal(stopped.world.battleSystem.armies.find((army) => army.id === "fr-1").status, "ready");

  const fought = applyBattleSystemOp(world, game, { op: "resumeSkip" }, { graph });
  assert.equal(fought.error, "");
  assert.equal(fought.paused, false);
  assert.equal(fought.world.battleSystem.pendingSkip, null);
  assert.equal(fought.world.battleSystem.battles.length, 1, "resuming with the old orders fights the meeting");
  assert.equal(fought.world.battleSystem.battles[0].date, "1740-05-08");

  const noPause = applyBattleSystemOp(fought.world, game, { op: "resumeSkip" }, { graph });
  assert.equal(noPause.error, "noPause");
});

test("a surrounded pause resumes through the panel op with a chosen fight or surrender", () => {
  const graph = gridGraph({ owners: allAustria() });
  const start = stateOf(force({ men: mixOf(40000) }), austria({ men: mixOf(10000), stance: "allOut" }));
  const paused = advanceBattleSystemDays(start, {
    days: 1,
    startDate: "1740-05-01",
    graph,
    wars: [WAR],
    playerOwners: ["France"],
  });
  assert.ok(paused.pendingSkip);
  const key = paused.pendingSkip.reasons[0].key;
  const world = { wars: [WAR], battleSystem: paused };
  const game = { country: "France", gameDate: "1740-05-02" };
  const fight = applyBattleSystemOp(world, game, { op: "resumeSkip", choices: { [key]: "fight" } }, { graph });
  assert.equal(fight.error, "");
  assert.equal(fight.world.battleSystem.battles[0].kind, "battle");
  if (fight.paused) assert.ok(fight.world.battleSystem.pendingSkip.reasons.every((reason) => reason.type !== "surrounded"), "the surrounded pause is not raised again");
  const surrender = applyBattleSystemOp(world, game, { op: "resumeSkip", choices: { [key]: "surrender" } }, { graph });
  assert.equal(surrender.error, "");
  assert.equal(surrender.paused, false);
  assert.equal(surrender.world.battleSystem.battles[0].kind, "surrender");
});

test("same-day cut-off, new-war and ally-call threats make one pause, and each type can be switched off", () => {
  const graph = gridGraph({ owners: allAustria() });
  const state = stateOf(
    force({ locationId: "A3" }),
    austria({ locationId: "A1" }),
  );
  const declarations = [{ date: "1740-05-02", by: "Austria", target: "France" }];
  const allyCalls = [
    { date: "1740-05-02", from: "Spain", to: "France", kind: "help" },
    { date: "1740-05-02", from: "Spain", to: "France", kind: "peace" },
  ];
  const paused = advanceBattleSystemDays(state, {
    days: 3,
    startDate: "1740-05-01",
    graph,
    playerOwners: ["France"],
    warDeclarations: declarations,
    allyCalls,
  });
  const pending = paused.pendingSkip;
  assert.equal(Boolean(pending), true);
  assert.equal(pending.stage, "done");
  assert.equal(pending.pausedDate, "1740-05-02");
  assert.equal(pending.daysDone, 1);
  assert.equal(pending.daysRemaining, 2);
  assert.deepEqual(
    pending.reasons.map((reason) => `${reason.type}:${reason.key}`).sort(),
    [
      "allyCall:allyCall:Spain:help",
      "allyCall:allyCall:Spain:peace",
      "cutOff:cutOff:fr-1",
      "newWar:newWar:Austria:France",
    ],
  );
  assert.deepEqual(pending.handled.slice().sort(), [
    "allyCall:Spain:help",
    "allyCall:Spain:peace",
    "cutOff:fr-1",
    "newWar:Austria:France",
  ]);
  assert.equal(paused.notices.length, 0, "a paused threat stops before it becomes a notice");

  const resumed = resumeBattleSystemSkip(paused, {
    graph,
    playerOwners: ["France"],
    warDeclarations: declarations,
    allyCalls,
  });
  assert.equal(resumed.pendingSkip, null, "handled threats do not pause again");
  assert.equal(resumed.notices.filter((notice) => ["cutOff", "newWar", "allyCall"].includes(notice.type)).length, 0);

  const quiet = {
    pauseOn: { aboutToEngage: false, siege: false, cutOff: false, newWar: false, allyCall: false, surrounded: false },
  };
  const noticed = advanceBattleSystemDays(state, {
    days: 3,
    startDate: "1740-05-01",
    graph,
    playerOwners: ["France"],
    interrupts: quiet,
    warDeclarations: declarations,
    allyCalls,
  });
  assert.equal(noticed.pendingSkip, null);
  assert.equal(noticed.notices.filter((notice) => notice.type === "cutOff").length, 1);
  assert.equal(noticed.notices.filter((notice) => notice.type === "newWar").length, 1);
  assert.equal(noticed.notices.filter((notice) => notice.type === "allyCall").length, 2);

  const partial = advanceBattleSystemDays(state, {
    days: 3,
    startDate: "1740-05-01",
    graph,
    playerOwners: ["France"],
    interrupts: { pauseOn: { cutOff: false } },
    warDeclarations: declarations,
    allyCalls,
  });
  assert.equal(Boolean(partial.pendingSkip), true);
  assert.deepEqual(
    partial.pendingSkip.reasons.map((reason) => reason.type).sort(),
    ["allyCall", "allyCall", "newWar"],
    "only the switched-off cut-off becomes a notice",
  );
  assert.equal(partial.notices.filter((notice) => notice.type === "cutOff").length, 1);
});

test("a city or capital siege start pauses the skip once", () => {
  const graph = gridGraph();
  const base = stateOf(force({ locationId: "F5" }), austria({ locationId: "A5" }));
  const siegeState = normalizeBattleSystemState({
    ...base,
    occupations: [{
      regionId: "F1",
      legalOwner: "France",
      occupier: "Austria",
      kind: "openTown",
      sinceDate: "1740-05-02",
      progressDays: 0,
    }],
  });
  const paused = advanceBattleSystemDays(siegeState, {
    days: 2,
    startDate: "1740-05-01",
    graph,
    wars: [WAR],
    playerOwners: ["France"],
  });
  assert.equal(Boolean(paused.pendingSkip), true);
  assert.equal(paused.pendingSkip.stage, "done");
  assert.deepEqual(paused.pendingSkip.reasons.map((reason) => reason.type), ["siege"]);
  assert.equal(paused.pendingSkip.reasons[0].key, "siege:F1");
  assert.equal(paused.pendingSkip.reasons[0].regionId, "F1");
  assert.equal(paused.pendingSkip.pausedDate, "1740-05-02");

  const oldSiege = normalizeBattleSystemState({
    ...base,
    occupations: [{
      regionId: "F1",
      legalOwner: "France",
      occupier: "Austria",
      kind: "openTown",
      sinceDate: "1740-04-20",
      progressDays: 3,
    }],
  });
  const calm = advanceBattleSystemDays(oldSiege, {
    days: 1,
    startDate: "1740-05-01",
    graph,
    wars: [WAR],
    playerOwners: ["France"],
  });
  assert.equal(calm.pendingSkip, null, "only a siege start pauses, not a siege already under way");
});

test("a surrounded player chooses fight or surrender at a paused battle, and the choice survives reload", () => {
  const graph = gridGraph({ owners: allAustria() });
  const start = stateOf(
    force({ men: mixOf(40000) }),
    austria({ men: mixOf(10000), stance: "allOut" }),
  );
  const paused = advanceBattleSystemDays(start, {
    days: 1,
    startDate: "1740-05-01",
    graph,
    wars: [WAR],
    playerOwners: ["France"],
  });
  const pending = paused.pendingSkip;
  assert.equal(Boolean(pending), true);
  assert.equal(pending.stage, "battle");
  assert.equal(pending.pausedDate, "1740-05-02");
  assert.equal(pending.reasons.length, 1);
  assert.equal(pending.reasons[0].type, "surrounded");
  assert.equal(pending.reasons[0].key, "surrounded:A3:France");
  assert.deepEqual(pending.context, { previousLocations: { "fr-1": "A3", "at-1": "A3" } });
  assert.equal(paused.battles.length, 0, "no fighting happens before the player chooses");
  assert.equal(paused.armies.find((army) => army.id === "fr-1").status, "ready");
  assert.equal(paused.armies.find((army) => army.id === "fr-1").men.infantry, 30000);
  const key = pending.reasons[0].key;
  const reloaded = normalizeBattleSystemState(JSON.parse(JSON.stringify(paused)));
  assert.deepEqual(reloaded, paused, "the paused battle and its choice context survive reload");

  const quiet = {
    pauseOn: { aboutToEngage: false, siege: false, cutOff: false, newWar: false, allyCall: false, surrounded: false },
  };
  const fought = resumeBattleSystemSkip(reloaded, {
    graph,
    wars: [WAR],
    playerOwners: ["France"],
    interrupts: quiet,
    choices: { [key]: "fight" },
  });
  assert.equal(fought.pendingSkip, null);
  assert.equal(fought.battles.length, 1);
  assert.equal(fought.battles[0].kind, "battle");
  assert.equal(fought.battles[0].winnerOwner, "France");
  assert.notEqual(fought.armies.find((army) => army.id === "fr-1").status, "surrendered");
  assert.equal(fought.notices.filter((notice) => notice.type === "battle").length, 1);

  const surrendered = resumeBattleSystemSkip(reloaded, {
    graph,
    wars: [WAR],
    playerOwners: ["France"],
    interrupts: quiet,
    choices: { [key]: "surrender" },
  });
  assert.equal(surrendered.pendingSkip, null);
  assert.equal(surrendered.battles.length, 1);
  assert.equal(surrendered.battles[0].kind, "surrender");
  assert.equal(surrendered.battles[0].winnerOwner, "Austria");
  assert.deepEqual(surrendered.battles[0].surrenderedArmyIds, ["fr-1"]);
  assert.deepEqual(surrendered.battles[0].surrenderedOwners, ["France"]);
  assert.equal(surrendered.armies.find((army) => army.id === "fr-1").status, "surrendered");
  assert.equal(surrendered.armies.find((army) => army.id === "fr-1").men.infantry, 0);
  assert.equal(surrendered.notices.filter((notice) => notice.type === "surrendered").length, 1);
  assert.equal(surrendered.notices.filter((notice) => notice.type === "battle").length, 1);
});

test("a surrounded AI fights unless it is starving or below twenty morale", () => {
  const graph = gridGraph({ owners: allAustria() });
  const run = (french) => advanceBattleSystemDays(
    stateOf(french, austria({ men: mixOf(10000), stance: "allOut" })),
    { days: 1, startDate: "1740-05-01", graph, wars: [WAR], playerOwners: [] },
  );
  const low = run(force({ men: mixOf(40000), morale: 15 }));
  assert.equal(low.pendingSkip, null);
  assert.equal(low.battles[0].kind, "surrender");
  assert.deepEqual(low.battles[0].surrenderedArmyIds, ["fr-1"]);
  assert.equal(low.armies.find((army) => army.id === "fr-1").status, "surrendered");

  const starving = run(force({ men: mixOf(40000), supply: "starving" }));
  assert.equal(starving.battles[0].kind, "surrender");
  assert.deepEqual(starving.battles[0].surrenderedArmyIds, ["fr-1"]);

  const fighting = run(force({ men: mixOf(40000) }));
  assert.equal(fighting.battles[0].kind, "battle");
  assert.equal(fighting.armies.find((army) => army.id === "fr-1").status, "ready");

  const boundary = run(force({ men: mixOf(100000), morale: 20 }));
  assert.equal(boundary.battles[0].kind, "battle", "exactly twenty morale still fights");
  assert.notEqual(boundary.armies.find((army) => army.id === "fr-1").status, "surrendered");
});

test("the turn apply passes wars and the player country so battles and pauses run", async () => {
  const graph = gridGraph();
  const start = stateOf(
    force({ men: mixOf(40000), locationId: "A3" }),
    austria({ men: mixOf(10000), locationId: "A3", stance: "allOut" }),
  );
  let ordered = setArmyOrder(start, { armyId: "fr-1", targetId: "A4", graph }).state;
  ordered = setArmyOrder(ordered, { armyId: "at-1", targetId: "F3", graph }).state;
  let loads = 0;
  const read = async () => {
    loads += 1;
    return gridMap();
  };
  const withWar = await applyTurnBattleSystem({
    baseWorld: { battleSystem: ordered, wars: [WAR], spies: [], regionTypes: [] },
    baseGame: { gameDate: "1740-05-01", country: "France" },
    nextGame: { gameDate: "1740-05-02" },
    requestedDays: 1,
    loadRegions: read,
  });
  assert.equal(loads, 1);
  assert.equal(withWar.battles.length, 1);
  assert.equal(withWar.battles[0].warId, "war-1");
  assert.equal(withWar.pendingSkip, null);
  assert.equal(withWar.notices.filter((notice) => notice.type === "battle").length, 1);

  const withoutWar = await applyTurnBattleSystem({
    baseWorld: { battleSystem: ordered, wars: [], spies: [], regionTypes: [] },
    baseGame: { gameDate: "1740-05-01", country: "France" },
    nextGame: { gameDate: "1740-05-02" },
    requestedDays: 1,
    loadRegions: read,
  });
  assert.equal(withoutWar.battles.length, 0, "a world with no war has no battle");
});

// Keep the approved test values tied to the test file as a guard.
test("the battle tests use the approved test values, not hidden constants", () => {
  assert.equal(S.combat.rearguardShareOfInfantry, 0.2);
  assert.equal(S.combat.surrenderBelowMorale, 20);
  assert.equal(S.combat.groupClashesWithinRegions, 1);
  assert.equal(S.stance.callWithinRegions, 4);
  assert.equal(S.movement.joinBattleWithinMarchDays, 2);
});
