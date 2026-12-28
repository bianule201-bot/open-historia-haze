/*! Open Historia — Battle System: graph, orders, corps and day marches tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/battleSystem/movement.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { BATTLE_SYSTEM_SETTINGS as S } from "./settings.js";
import { normalizeBattleSystemState } from "./state.js";
import {
  artilleryExtraDays,
  artilleryShareOfMen,
  buildRegionGraph,
  findMarchPath,
  marchDaysForRegion,
  marchDistanceDays,
  regionPoints,
  regionsWithinMarchDays,
} from "./graph.js";
import {
  advanceBattleSystemDays,
  armyArtilleryShare,
  placeCorps,
  setArmyOrder,
} from "./movement.js";
import { applyTurnBattleSystem, battleSystemDaysForTurn } from "./apply.js";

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

const gridMap = ({ types = {} } = {}) => ({
  type: "FeatureCollection",
  features: [
    ...Array.from({ length: 5 }, (_, col) => {
      const feature = square(`F${col + 1}`, col, 50, "France");
      if (types[`F${col + 1}`]) feature.properties.typeId = types[`F${col + 1}`];
      return feature;
    }),
    ...Array.from({ length: 5 }, (_, col) => {
      const feature = square(`A${col + 1}`, col, 49, "Austria");
      if (types[`A${col + 1}`]) feature.properties.typeId = types[`A${col + 1}`];
      return feature;
    }),
  ],
});

const fullMix = { infantry: 22500, cavalry: 4500, artillery: 3000 };
const infantryOnly = { infantry: 10000, cavalry: 0, artillery: 0 };

const army = (extra = {}) => ({
  id: "fr-1",
  owner: "France",
  name: "Army of France",
  men: fullMix,
  morale: 80,
  supply: "fed",
  locationId: "F5",
  targetId: "",
  formation: "spread",
  stance: "normal",
  status: "ready",
  createdDate: "1740-05-01",
  ...extra,
});

const stateWith = (...armies) => normalizeBattleSystemState({
  version: 1,
  startedDate: "1740-05-01",
  ground: {},
  armies,
});

const maxCorpsDays = (placed, graph) => {
  let most = 0;
  for (const one of placed) {
    for (const other of placed) {
      most = Math.max(most, marchDistanceDays(graph, one.regionId, other.regionId));
    }
  }
  return most;
};

test("the map's land borders become a graph with road as the safe default", () => {
  const graph = buildRegionGraph(gridMap());
  assert.equal(graph.size, 10);
  assert.equal(graph.groundOf("F5"), "road");
  assert.equal(graph.baseDaysOf("F5"), S.movement.roadDaysPerRegion);
  assert.deepEqual(graph.neighboursOf("F5"), ["A5", "F4"]);
  assert.deepEqual(graph.neighboursOf("A1"), ["A2", "F1"]);
  assert.equal(artilleryShareOfMen(fullMix), 0.1);
  assert.equal(artilleryShareOfMen(infantryOnly), 0);
  assert.equal(marchDaysForRegion(graph, "F5"), 2);
  assert.equal(marchDaysForRegion(graph, "F5", 0.1), 2.25);
});

test("existing region terrain rules and saved ground overrides set rough, very rough and impassable ground", () => {
  const regionTypes = [
    { id: "land" },
    { id: "hills", pathfindingSpeed: 0.75 },
    { id: "mountains", pathfindingSpeed: 0.4 },
    { id: "wastes", passable: false },
    { id: "sea", water: true },
  ];
  const typed = buildRegionGraph(
    gridMap({ types: { A3: "hills", A4: "mountains", F4: "wastes", F3: "sea" } }),
    { regionTypes },
  );
  assert.equal(typed.has("F3"), false, "a water type is no land region at all");
  assert.equal(typed.groundOf("A3"), "rough");
  assert.equal(typed.baseDaysOf("A3"), S.movement.roughDaysPerRegion);
  assert.equal(typed.groundOf("A4"), "veryRough");
  assert.equal(typed.baseDaysOf("A4"), S.movement.veryRoughDaysPerRegion);
  assert.equal(typed.groundOf("F4"), "impassable", "an impassable type blocks entry");
  assert.equal(marchDaysForRegion(typed, "F4"), Infinity);

  const overridden = buildRegionGraph(
    gridMap({ types: { A3: "hills" } }),
    { regionTypes, ground: { A3: "road", A2: "rough", A1: "impassable" } },
  );
  assert.equal(overridden.groundOf("A3"), "road", "a saved override wins over the region type");
  assert.equal(overridden.groundOf("A2"), "rough");
  assert.equal(overridden.groundOf("A1"), "impassable");
});

test("artillery adds days at the default share, scales with its share and is capped", () => {
  assert.equal(artilleryExtraDays(0), 0);
  assert.equal(artilleryExtraDays(0.1), S.movement.artilleryExtraDaysPerRegionAtDefault);
  assert.equal(artilleryExtraDays(0.05), S.movement.artilleryExtraDaysPerRegionAtDefault / 2);
  assert.equal(artilleryExtraDays(0.2), S.movement.artilleryExtraDaysMost);
  assert.equal(artilleryExtraDays(1), S.movement.artilleryExtraDaysMost);
});

test("a route uses road, rough and artillery costs and goes around impassable ground", () => {
  const regionTypes = [{ id: "land" }, { id: "hills", pathfindingSpeed: 0.75 }];
  const graph = buildRegionGraph(gridMap({ types: { A3: "hills" } }), { regionTypes });
  const direct = findMarchPath(graph, "A1", "A5");
  assert.equal(direct.ok, true);
  assert.deepEqual(direct.path, ["A2", "A3", "A4", "A5"]);
  assert.equal(direct.days, 2 + 3 + 2 + 2, "rough A3 costs 3 days; the rest cost 2");
  const withGuns = findMarchPath(graph, "A1", "A5", { artilleryShare: artilleryShareOfMen(fullMix) });
  assert.equal(withGuns.ok, true);
  assert.equal(withGuns.days, 9 + 4 * 0.25);

  const blocked = buildRegionGraph(
    gridMap({ types: { A3: "hills" } }),
    { regionTypes, ground: { A3: "impassable" } },
  );
  const around = findMarchPath(blocked, "A1", "A5");
  assert.equal(around.ok, true);
  assert.ok(!around.path.includes("A3"), "the impassable region is left out");
  assert.deepEqual(around.path, ["A2", "F2", "F3", "F4", "A4", "A5"], "equal-cost routes are ordered by region id");
  assert.equal(around.days, 6 * 2);
  assert.equal(findMarchPath(blocked, "A1", "A3").reason, "impassable");
  assert.equal(findMarchPath(blocked, "A1", "nowhere").reason, "unknownRegion");
});

test("an isolated region and a broken map are reported, never guessed", () => {
  const map = gridMap();
  map.features.push({
    type: "Feature",
    properties: { id: "Z1", name: "Far Island", typeId: "land" },
    geometry: { type: "Polygon", coordinates: [[[30, 10], [31, 10], [31, 11], [30, 11], [30, 10]]] },
  });
  const graph = buildRegionGraph(map);
  assert.equal(findMarchPath(graph, "F5", "Z1").reason, "unreachable");
  assert.equal(marchDistanceDays(graph, "F5", "Z1"), Infinity);
  assert.equal(findMarchPath(graph, "F5", "F5").days, 0);
  assert.deepEqual(findMarchPath(graph, "F5", "F5").path, []);
  assert.deepEqual(regionsWithinMarchDays(graph, "F5", 2), [
    { id: "F5", days: 0 },
    { id: "A5", days: 2 },
    { id: "F4", days: 2 },
  ]);
});

test("orders store a route and state; a bad or unknown order is refused unchanged", () => {
  const graph = buildRegionGraph(gridMap());
  const start = stateWith(army({ men: infantryOnly }));
  const placed = setArmyOrder(start, {
    armyId: "fr-1", targetId: "A1", stance: "cautious", formation: "massed", graph,
  });
  assert.equal(placed.ok, true);
  assert.equal(placed.days, 5 * 2, "F5 to A1 crosses five road regions");
  assert.deepEqual(placed.path, ["A5", "A4", "A3", "A2", "A1"], "equal-cost routes are ordered by region id");
  const moved = placed.state.armies[0];
  assert.equal(moved.targetId, "A1");
  assert.deepEqual(moved.path, ["A5", "A4", "A3", "A2", "A1"]);
  assert.equal(moved.status, "marching");
  assert.equal(moved.stance, "cautious");
  assert.equal(moved.formation, "massed");
  assert.equal(moved.marchProgress, 0);

  assert.equal(setArmyOrder(start, { armyId: "missing", targetId: "A1", graph }).reason, "armyMissing");
  assert.equal(setArmyOrder(start, { armyId: "fr-1", targetId: "A1", stance: "reckless", graph }).reason, "badStance");
  assert.equal(setArmyOrder(start, { armyId: "fr-1", targetId: "A1", formation: "wedge", graph }).reason, "badFormation");
  assert.equal(setArmyOrder(start, { armyId: "fr-1", targetId: "A1" }).reason, "noMap");
  assert.equal(setArmyOrder(start, { armyId: "fr-1", targetId: "nowhere", graph }).reason, "unknownRegion");

  const stopped = setArmyOrder(placed.state, { armyId: "fr-1", targetId: "", graph });
  assert.equal(stopped.ok, true);
  assert.equal(stopped.state.armies[0].targetId, "");
  assert.deepEqual(stopped.state.armies[0].path, []);
  assert.equal(stopped.state.armies[0].status, "ready");

  const alreadyThere = setArmyOrder(start, { armyId: "fr-1", targetId: "F5", graph });
  assert.equal(alreadyThere.ok, true);
  assert.equal(alreadyThere.state.armies[0].status, "ready");
  assert.equal(alreadyThere.state.armies[0].targetId, "");
});

test("a road takes two days, and progress carries across legs with artillery", () => {
  const graph = buildRegionGraph(gridMap());
  const infantry = stateWith(army({ men: infantryOnly, targetId: "A5", path: ["A5"], status: "marching" }));
  const dayOne = advanceBattleSystemDays(infantry, { days: 1, startDate: "1740-05-01", graph });
  assert.equal(dayOne.armies[0].locationId, "F5");
  assert.equal(dayOne.armies[0].marchProgress, 1);
  assert.equal(dayOne.armies[0].status, "marching");
  assert.equal(dayOne.armies[0].lastMoveDate, "", "a day on the road without entering a region is not a move date");
  const dayTwo = advanceBattleSystemDays(dayOne, { days: 1, startDate: "1740-05-02", graph });
  assert.equal(dayTwo.armies[0].locationId, "A5", "after two days a road region is crossed");
  assert.equal(dayTwo.armies[0].status, "ready");
  assert.equal(dayTwo.armies[0].targetId, "");
  assert.deepEqual(dayTwo.armies[0].path, []);
  assert.equal(dayTwo.armies[0].marchProgress, 0);
  assert.equal(dayTwo.armies[0].lastMoveDate, "1740-05-03", "the army entered A5 on the day the skip reached");

  const ordered = setArmyOrder(stateWith(army()), { armyId: "fr-1", targetId: "F3", graph });
  assert.equal(ordered.days, 2 * 2.25);
  const fourDays = advanceBattleSystemDays(ordered.state, { days: 4, startDate: "1740-05-01", graph });
  assert.equal(fourDays.armies[0].locationId, "F4");
  assert.equal(Number(fourDays.armies[0].marchProgress.toFixed(2)), 1.75);
  const fiveDays = advanceBattleSystemDays(fourDays, { days: 1, startDate: "1740-05-05", graph });
  assert.equal(fiveDays.armies[0].locationId, "F3", "2.25 days per road region: two regions take 5 whole days");
  assert.equal(fiveDays.armies[0].status, "ready");
});

test("rough ground slows a real march: ten days from A1 to A5 across hills", () => {
  const regionTypes = [{ id: "land" }, { id: "hills", pathfindingSpeed: 0.75 }];
  const graph = buildRegionGraph(gridMap({ types: { A3: "hills" } }), { regionTypes });
  const start = stateWith(army({ id: "at-1", owner: "Austria", locationId: "A1" }));
  const ordered = setArmyOrder(start, { armyId: "at-1", targetId: "A5", graph });
  assert.equal(ordered.ok, true);
  assert.equal(Math.round(ordered.days * 100) / 100, 10, "9 ground days plus 4 x 0.25 artillery days");
  const nine = advanceBattleSystemDays(ordered.state, { days: 9, startDate: "1740-05-01", graph });
  assert.equal(nine.armies[0].locationId, "A4");
  assert.equal(nine.armies[0].status, "marching");
  const ten = advanceBattleSystemDays(nine, { days: 1, startDate: "1740-05-10", graph });
  assert.equal(ten.armies[0].locationId, "A5");
  assert.equal(ten.armies[0].status, "ready");
});

test("a stored target without a path is worked out again; an unreachable one is dropped", () => {
  const graph = buildRegionGraph(gridMap());
  const legacy = stateWith(army({ men: infantryOnly, locationId: "F5", targetId: "A5", path: [], status: "marching" }));
  const advanced = advanceBattleSystemDays(legacy, { days: 2, startDate: "1740-05-01", graph });
  assert.equal(advanced.armies[0].locationId, "A5");

  const brokenMap = gridMap();
  brokenMap.features.push({
    type: "Feature",
    properties: { id: "Z1", name: "Far Island", typeId: "land" },
    geometry: { type: "Polygon", coordinates: [[[30, 10], [31, 10], [31, 11], [30, 11], [30, 10]]] },
  });
  const islandGraph = buildRegionGraph(brokenMap);
  const lost = stateWith(army({ targetId: "Z1", path: ["Z1"], status: "marching" }));
  const stayed = advanceBattleSystemDays(lost, { days: 3, startDate: "1740-05-01", graph: islandGraph });
  assert.equal(stayed.armies[0].locationId, "F5");
  assert.equal(stayed.armies[0].targetId, "");
  assert.equal(stayed.armies[0].status, "ready");
});

test("corps are placed automatically per arm, and spread corps stay within two march days of each other", () => {
  const graph = buildRegionGraph(gridMap());
  const spread = army({ formation: "spread" });
  const placed = placeCorps(spread, graph);
  assert.deepEqual(placed.map((corps) => corps.kind), ["infantry", "cavalry", "artillery"]);
  assert.equal(placed.reduce((sum, corps) => sum + corps.men.infantry + corps.men.cavalry + corps.men.artillery, 0), 30000);
  for (const corps of placed) {
    assert.equal(corps.men[corps.kind], spread.men[corps.kind]);
    assert.equal(corps.id, `fr-1:${corps.kind}`);
  }
  assert.ok(maxCorpsDays(placed, graph) <= S.movement.spreadCorpsWithinMarchDays, "every pair of corps is within 2 ground march days");
  assert.ok(new Set(placed.map((corps) => corps.regionId)).size > 1, "a spread army actually spreads a corps");
  assert.deepEqual(placeCorps({ ...spread, corps: placed }, graph), placed, "placing again keeps the same corps and places");

  const massed = placeCorps(army({ formation: "massed" }), graph);
  assert.equal(new Set(massed.map((corps) => corps.regionId)).size, 1, "a massed army keeps its corps together");
  assert.equal(massed[0].regionId, "F5");

  const noMap = placeCorps(army({ formation: "spread" }), null);
  assert.equal(noMap.length, 3);
  assert.ok(noMap.every((corps) => corps.regionId === "F5"));

  const afterMarch = advanceBattleSystemDays(
    setArmyOrder(stateWith(army()), { armyId: "fr-1", targetId: "F5", graph }).state,
    { days: 1, startDate: "1740-05-01", graph },
  );
  assert.equal(afterMarch.armies[0].corps.length, 3);
  assert.ok(maxCorpsDays(afterMarch.armies[0].corps, graph) <= S.movement.spreadCorpsWithinMarchDays);
});

test("a turn's days come from requested days or the calendar, and apply runs on a saved army only", async () => {
  assert.equal(battleSystemDaysForTurn({ fromDate: "1740-05-01", toDate: "1740-05-11" }), 10);
  assert.equal(battleSystemDaysForTurn({ fromDate: "1740-05-01", toDate: "1740-05-11", requestedDays: 4 }), 4);
  assert.equal(battleSystemDaysForTurn({ fromDate: "bad", toDate: "1740-05-11" }), 0);

  const graph = buildRegionGraph(gridMap());
  const base = stateWith(army({ men: infantryOnly, targetId: "A5", path: ["A5"], status: "marching" }));
  const applied = await applyTurnBattleSystem({
    baseWorld: { battleSystem: base, regionTypes: [] },
    baseGame: { gameDate: "1740-05-01" },
    nextGame: { gameDate: "1740-05-03" },
    loadRegions: async () => gridMap(),
  });
  assert.equal(applied.armies[0].locationId, "A5");
  assert.equal(applied.startedDate, "1740-05-01");

  assert.equal(await applyTurnBattleSystem({ baseWorld: {}, baseGame: {}, nextGame: {}, loadRegions: async () => gridMap() }), null);
  const empty = normalizeBattleSystemState({ armies: [] });
  assert.deepEqual(await applyTurnBattleSystem({ baseWorld: { battleSystem: empty }, baseGame: { gameDate: "1740-05-01" }, nextGame: { gameDate: "1740-05-03" }, loadRegions: async () => gridMap() }), empty);

  const before = stateWith(army({ locationId: "F5" }));
  const noMap = await applyTurnBattleSystem({
    baseWorld: { battleSystem: before },
    baseGame: { gameDate: "1740-05-01" },
    nextGame: { gameDate: "1740-05-03" },
    loadRegions: async () => null,
  });
  assert.equal(noMap.armies[0].locationId, "F5");
});

test("a stationary army does not read the map, and its last move date is the day it arrived", async () => {
  let reads = 0;
  const stationary = stateWith(army({ locationId: "F5" }));
  const applied = await applyTurnBattleSystem({
    baseWorld: { battleSystem: stationary, regionTypes: [] },
    baseGame: { gameDate: "1740-05-01", country: "France" },
    nextGame: { gameDate: "1740-05-05" },
    loadRegions: async () => {
      reads += 1;
      return gridMap();
    },
  });
  assert.equal(reads, 0, "no marching army means no map read");
  assert.equal(applied.armies[0].locationId, "F5");
  assert.equal(applied.armies[0].lastMoveDate, "");
  assert.equal(applied.armies[0].supply, "fed", "food capacity still updates without a map");

  const graph = buildRegionGraph(gridMap());
  const ordered = setArmyOrder(stateWith(army({ men: infantryOnly })), {
    armyId: "fr-1", targetId: "A5", graph,
  });
  const rested = advanceBattleSystemDays(ordered.state, { days: 5, startDate: "1740-05-01", graph });
  assert.equal(rested.armies[0].locationId, "A5");
  assert.equal(rested.armies[0].lastMoveDate, "1740-05-03", "arrival was on day two, not the last day of the skip");
});

test("France and Austria each march one army across the ten-region map day by day", () => {
  const graph = buildRegionGraph(gridMap());
  const france = army({ id: "fr-1", owner: "France", name: "Army of France", locationId: "F5", men: infantryOnly });
  const austria = army({ id: "at-1", owner: "Austria", name: "Army of Austria", locationId: "A1", men: infantryOnly });
  let state = stateWith(france, austria);
  const franceOrder = setArmyOrder(state, { armyId: "fr-1", targetId: "A1", formation: "spread", graph });
  assert.equal(franceOrder.ok, true);
  state = franceOrder.state;
  const austriaOrder = setArmyOrder(state, { armyId: "at-1", targetId: "F5", formation: "massed", graph });
  assert.equal(austriaOrder.ok, true);
  state = austriaOrder.state;
  const twoDays = advanceBattleSystemDays(state, { days: 2, startDate: "1740-05-01", graph });
  assert.equal(twoDays.armies.find((row) => row.id === "fr-1").locationId, "A5");
  assert.equal(twoDays.armies.find((row) => row.id === "at-1").locationId, "A2");
  const tenDays = advanceBattleSystemDays(twoDays, { days: 8, startDate: "1740-05-03", graph });
  const franceEnd = tenDays.armies.find((row) => row.id === "fr-1");
  const austriaEnd = tenDays.armies.find((row) => row.id === "at-1");
  assert.equal(franceEnd.locationId, "A1");
  assert.equal(franceEnd.status, "ready");
  assert.equal(austriaEnd.locationId, "F5");
  assert.equal(austriaEnd.status, "ready");
  assert.equal(franceEnd.lastMoveDate, "1740-05-11", "both armies arrived on the last day of the eight-day march");
  assert.equal(austriaEnd.lastMoveDate, "1740-05-11");
});

test("marker points are the middle of each region's shape", () => {
  const points = regionPoints(gridMap());
  assert.equal(points.size, 10);
  assert.deepEqual(points.get("F1"), [10.5, 50.5]);
  assert.deepEqual(points.get("A5"), [14.5, 49.5]);
});
