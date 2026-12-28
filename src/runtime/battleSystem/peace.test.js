/*! Open Historia — Battle System: war support, war points and peace terms tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/battleSystem/peace.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { normalizeBattleSystemState } from "./state.js";
import { buildRegionGraph } from "./graph.js";
import {
  availablePeaceDemands,
  battleWarSupport,
  dailyWarSupport,
  legalOwnerOf,
  makePeaceOffer,
  occupationWarSupport,
  peaceAcceptance,
  peaceDemandCost,
  pricePeaceOffer,
  seekPeaceNotices,
  warPointsFor,
} from "./peace.js";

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

const map = (extra = {}) => ({
  type: "FeatureCollection",
  features: [
    ...Array.from({ length: 5 }, (_, col) => square(`F${col + 1}`, col, 50, "France", extra[`F${col + 1}`] ?? {})),
    ...Array.from({ length: 5 }, (_, col) => square(`A${col + 1}`, col, 49, "Austria", extra[`A${col + 1}`] ?? {})),
  ],
});
const graphFor = (extra = {}, owners = null) => buildRegionGraph(map(extra), { owners });

const WAR = { id: "war-1", title: "Austrian War", status: "active", sideA: ["France"], sideB: ["Austria"] };
const DATE = "1740-06-01";

const warState = ({ support = { France: 55, Austria: 65 }, points = { France: 0, Austria: 0 }, goals = { France: ["A5"], Austria: ["F5"] }, occupations = [], armies = [] } = {}) => normalizeBattleSystemState({
  version: 1,
  startedDate: "1740-05-01",
  armies,
  occupations,
  wars: [{ warId: "war-1", startedDate: "1740-05-01", goals, support, points }],
});

const occupiedRow = (regionId, extra = {}) => ({
  regionId,
  legalOwner: "Austria",
  occupier: "France",
  kind: extra.kind ?? "openTown",
  sinceDate: "1740-05-20",
  progressDays: 10,
  completed: true,
  completedDate: "1740-05-30",
  armyId: "fr-1",
  ...extra,
});

test("a battle moves war support and gives the winner big-victory points", () => {
  const state = warState();
  const big = battleWarSupport(state.wars, {
    warId: "war-1",
    winnerSide: "attacker",
    ratio: 1.4,
    sides: { attacker: { owners: ["France"] }, defender: { owners: ["Austria"] } },
  });
  assert.equal(big.wars[0].support.France, 59);
  assert.equal(big.wars[0].support.Austria, 59);
  assert.equal(big.wars[0].points.France, 1);
  assert.equal(big.changes.length, 2);

  const narrow = battleWarSupport(state.wars, {
    warId: "war-1",
    winnerSide: "defender",
    ratio: 1.05,
    sides: { attacker: { owners: ["France"] }, defender: { owners: ["Austria"] } },
  });
  assert.equal(narrow.wars[0].support.France, 52);
  assert.equal(narrow.wars[0].support.Austria, 67);
  assert.equal(narrow.wars[0].points.Austria, 0);
});

test("losing a capital hurts more than losing an open town, and hard days wear support down", () => {
  const state = warState();
  const capital = occupationWarSupport(state.wars, occupiedRow("A5"), { graph: graphFor({ A5: { capital: true } }), warId: "war-1" });
  assert.equal(capital.wars[0].support.Austria, 55);
  const town = occupationWarSupport(state.wars, occupiedRow("A1"), { graph: graphFor(), warId: "war-1" });
  assert.equal(town.wars[0].support.Austria, 63);

  const hungry = dailyWarSupport(state.wars, [
    { id: "at-1", owner: "Austria", supply: "cutOff", status: "ready", men: { infantry: 1000, cavalry: 0, artillery: 0 } },
    { id: "at-2", owner: "Austria", supply: "fed", status: "ready", men: { infantry: 1000, cavalry: 0, artillery: 0 } },
  ]);
  assert.equal(hungry.wars[0].support.Austria, 64);
});

test("a country under 30 support asks for terms once, and at 0 it is forced", () => {
  const low = warState({ support: { France: 55, Austria: 25 } });
  const first = seekPeaceNotices(low.wars, [WAR], { date: DATE });
  assert.equal(first.notices.length, 1);
  assert.equal(first.notices[0].type, "allyCall");
  assert.equal(first.notices[0].data.kind, "peace");
  assert.equal(first.notices[0].data.from, "Austria");
  assert.equal(first.notices[0].data.forced, false);
  assert.ok(first.wars[0].sought.includes("Austria"));
  const again = seekPeaceNotices(first.wars, [WAR], { date: "1740-06-02" });
  assert.equal(again.notices.length, 0, "the same country is not asked twice");

  const zero = warState({ support: { France: 55, Austria: 0 } });
  const forced = seekPeaceNotices(zero.wars, [WAR], { date: DATE });
  assert.equal(forced.notices[0].data.forced, true);
});

test("occupied land costs far less than unoccupied land, and a capital costs more", () => {
  const occupied = warState({ occupations: [occupiedRow("A1"), occupiedRow("A5", { kind: "garrisoned" })] });
  const world = {
    wars: [WAR],
    battleSystem: occupied,
    regionSovereigntyOverrides: { A1: "Austria", A5: "Austria" },
  };
  const graph = graphFor({ A5: { capital: true } });
  const costOf = (regionId, kind = "annex", giveBack = []) => peaceDemandCost(world, occupied, {
    warId: "war-1", from: "France", regionId, kind, giveBack, graph,
  });
  assert.equal(costOf("A1").cost, 1);
  assert.equal(costOf("A5").cost, 3);
  assert.equal(costOf("A2", "annex", []).claimed, false, "unclaimed land");
  assert.equal(costOf("A2").cost, 8, "unoccupied unclaimed land costs far more");
  const claimedState = warState({ goals: { France: ["A2"], Austria: ["F5"] } });
  const claimed = peaceDemandCost({ ...world, battleSystem: claimedState }, claimedState, {
    warId: "war-1", from: "France", regionId: "A2", kind: "annex", graph,
  });
  assert.equal(claimed.claimed, true);
  assert.equal(claimed.cost, 4);
  assert.equal(costOf("A5", "trade", ["A2"]).cost, 2, "trading an occupied region back earns a rebate");
  assert.equal(costOf("A1", "return").cost, 0, "returning land is free");
  assert.equal(costOf("F1").invalid, true, "only enemy land is demanded");
  assert.equal(legalOwnerOf(world, occupied, graph, "A1"), "Austria");
});

test("peace acceptance follows support, earned points and force at zero", () => {
  assert.deepEqual(peaceAcceptance({ support: 90, earnedPoints: 0, cost: 0 }).accepted, true);
  assert.equal(peaceAcceptance({ support: 90, earnedPoints: 0, cost: 0 }).reason, "whitePeace");
  const forced = peaceAcceptance({ support: 0, earnedPoints: 0, cost: 20 });
  assert.equal(forced.accepted, true);
  assert.equal(forced.forced, true);
  assert.equal(peaceAcceptance({ support: 65, earnedPoints: 3, cost: 1 }).accepted, false);
  assert.equal(peaceAcceptance({ support: 45, earnedPoints: 2, cost: 1 }).accepted, true);
  assert.equal(peaceAcceptance({ support: 45, earnedPoints: 2, cost: 2 }).accepted, false);
  assert.equal(peaceAcceptance({ support: 20, earnedPoints: 2, cost: 2 }).accepted, true);
  assert.equal(peaceAcceptance({ support: 20, earnedPoints: 2, cost: 3 }).accepted, false);
});

test("war points count finished occupations and big victories", () => {
  const state = warState({
    points: { France: 1, Austria: 0 },
    occupations: [occupiedRow("A1"), occupiedRow("A5"), occupiedRow("F1", { legalOwner: "France", occupier: "Austria" })],
  });
  assert.equal(warPointsFor({ wars: [WAR] }, state, { warId: "war-1", owner: "France", graph: graphFor({ A5: { capital: true } }) }), 5);
  assert.equal(warPointsFor({ wars: [WAR] }, state, { warId: "war-1", owner: "Austria", graph: graphFor() }), 1);
});

test("a peace annexes named occupied land, returns the rest, ends the war and writes a treaty", () => {
  const state = warState({ support: { France: 55, Austria: 20 }, occupations: [occupiedRow("A1"), occupiedRow("A2")] });
  const world = {
    wars: [{ ...WAR }],
    battleSystem: state,
    regionOwnershipOverrides: { A1: "France", A2: "France" },
    regionSovereigntyOverrides: { A1: "Austria", A2: "Austria" },
    claimants: {},
  };
  const result = makePeaceOffer(world, state, {
    warId: "war-1",
    from: "France",
    date: DATE,
    graph: graphFor(),
    names: new Map([["A1", "A1"], ["A2", "A2"]]),
    demands: [{ regionId: "A1", kind: "annex" }],
  });
  assert.equal(result.ok, true);
  assert.equal(result.accepted, true);
  assert.equal(result.forced, false);
  assert.equal(result.reason, "allPoints");
  assert.equal(result.cost, 1);
  assert.equal(result.earned, 2);
  assert.equal(result.state.occupations.length, 0);
  assert.equal(result.state.wars[0].endedDate, DATE);
  assert.equal(result.world.wars[0].status, "ended");
  assert.equal(result.world.wars[0].endedDate, DATE);
  assert.equal(result.world.regionOwnershipOverrides.A1, "France", "the named region is annexed");
  assert.equal(result.world.regionOwnershipOverrides.A2, "Austria", "unnamed occupied land goes back");
  assert.equal(result.world.regionSovereigntyOverrides.A1, undefined);
  assert.equal(result.world.regionSovereigntyOverrides.A2, undefined);
  assert.equal(result.world.peaceTreaties.length, 1);
  const treaty = result.world.peaceTreaties[0];
  assert.equal(treaty.terms.territory, "as held", "a peace with a cession is not recorded as restored");
  assert.equal(treaty.warId, "war-1");
  assert.equal(treaty.from, "France");
  assert.equal(treaty.to, "Austria");
  assert.equal(treaty.terms.cessions[0].region, "A1");
  assert.equal(treaty.terms.cessions[0].to, "France");
});

test("a greedy unoccupied demand angers third countries, and a forced peace at 0 accepts it", () => {
  const state = warState({ support: { France: 55, Austria: 0 } });
  const world = {
    wars: [{ ...WAR }],
    battleSystem: state,
    relations: [
      { a: "France", b: "Spain", score: 50, lastUpdatedDate: "1740-05-01" },
      { a: "Austria", b: "Spain", score: 20, lastUpdatedDate: "1740-05-01" },
    ],
    regionOwnershipOverrides: {},
  };
  const result = makePeaceOffer(world, state, {
    warId: "war-1",
    from: "France",
    date: DATE,
    graph: graphFor(),
    demands: [{ regionId: "A3", kind: "annex" }],
  });
  assert.equal(result.accepted, true);
  assert.equal(result.forced, true);
  assert.equal(result.cost, 8);
  assert.equal(result.earned, 0);
  assert.ok(result.anger.Spain > 0, "Spain is angered by greed");
  const spain = result.world.relations.find((row) => row.b === "Spain");
  assert.ok(spain.score < 50);
  assert.equal(result.world.relations.find((row) => row.a === "Austria").score, 20, "enemies of the peace are not angered");
  assert.equal(result.world.regionOwnershipOverrides.A3, "France", "a forced peace gives the demanded land");
});

test("white peace is always accepted, refused demands change nothing, and a trade returns a region", () => {
  const state = warState({ support: { France: 55, Austria: 90 }, occupations: [occupiedRow("A1"), occupiedRow("A2")] });
  const world = {
    wars: [{ ...WAR }],
    battleSystem: state,
    regionOwnershipOverrides: { A1: "France", A2: "France" },
    regionSovereigntyOverrides: { A1: "Austria", A2: "Austria" },
  };
  const refused = makePeaceOffer(world, state, {
    warId: "war-1",
    from: "France",
    date: DATE,
    graph: graphFor(),
    demands: [{ regionId: "A1", kind: "annex" }],
  });
  assert.equal(refused.ok, true);
  assert.equal(refused.accepted, false);
  assert.equal(refused.reason, "peaceRefused");
  assert.equal(refused.state, state);
  assert.equal(refused.world, world);

  const white = makePeaceOffer(world, state, { warId: "war-1", from: "France", date: DATE, graph: graphFor(), demands: [] });
  assert.equal(white.accepted, true);
  assert.equal(white.reason, "whitePeace");
  assert.equal(white.state.occupations.length, 0);
  assert.equal(white.world.regionOwnershipOverrides.A1, "Austria");
  assert.equal(white.world.regionOwnershipOverrides.A2, "Austria");
  assert.equal(white.world.wars[0].status, "ended");

  const trade = makePeaceOffer(world, state, {
    warId: "war-1",
    from: "France",
    date: DATE,
    graph: graphFor(),
    demands: [{ regionId: "A1", kind: "trade", giveBack: ["A2"] }],
  });
  assert.equal(trade.accepted, true);
  assert.equal(trade.cost, 0);
  assert.equal(trade.world.regionOwnershipOverrides.A1, "France");
  assert.equal(trade.world.regionOwnershipOverrides.A2, "Austria", "the traded-back region is returned");
});

test("pricePeaceOffer previews cost, trade rebate and acceptance without changing anything", () => {
  const state = warState({ support: { France: 55, Austria: 20 }, occupations: [occupiedRow("A1"), occupiedRow("A2")] });
  const world = {
    wars: [{ ...WAR }],
    battleSystem: state,
    regionOwnershipOverrides: { A1: "France", A2: "France" },
    regionSovereigntyOverrides: { A1: "Austria", A2: "Austria" },
  };
  const graph = graphFor();
  const quote = pricePeaceOffer(world, state, {
    warId: "war-1",
    from: "France",
    graph,
    demands: [
      { regionId: "A1", kind: "trade", giveBack: ["A2"] },
      { regionId: "A2", kind: "return" },
    ],
  });
  assert.equal(quote.ok, true);
  assert.equal(quote.demands.find((row) => row.regionId === "A2").cost, 0);
  assert.equal(quote.cost, 0, "the trade rebate lowers the occupied region's cost to nothing");
  assert.equal(quote.acceptance.accepted, true);
  assert.equal(quote.acceptance.reason, "whitePeace");
  assert.equal(world.regionOwnershipOverrides.A1, "France", "the preview changes no world");
  const selfGiveBack = peaceDemandCost(world, state, {
    warId: "war-1", from: "France", regionId: "A1", kind: "trade", giveBack: ["A1"], graph,
  });
  assert.equal(selfGiveBack.cost, 1, "a region cannot be traded back against itself");
});

test("a trade give-back lowers the price once for the whole offer", () => {
  const state = warState({
    support: { France: 55, Austria: 20 },
    occupations: [occupiedRow("A1"), occupiedRow("A2"), occupiedRow("A3")],
  });
  const world = {
    wars: [{ ...WAR }],
    battleSystem: state,
    regionOwnershipOverrides: { A1: "France", A2: "France", A3: "France" },
    regionSovereigntyOverrides: { A1: "Austria", A2: "Austria", A3: "Austria" },
  };
  const graph = graphFor();
  const once = pricePeaceOffer(world, state, {
    warId: "war-1", from: "France", graph,
    demands: [
      { regionId: "A1", kind: "trade", giveBack: ["A2"] },
      { regionId: "A3", kind: "trade", giveBack: ["A2"] },
    ],
  });
  assert.equal(once.ok, true);
  assert.equal(once.demands[0].cost, 1, "the per-demand cost does not carry the rebate");
  assert.equal(once.cost, 1, "two occupied regions cost two, less one rebate for the one region given back");

  const demanded = pricePeaceOffer(world, state, {
    warId: "war-1", from: "France", graph,
    demands: [
      { regionId: "A1", kind: "trade", giveBack: ["A1"] },
      { regionId: "A2", kind: "return" },
    ],
  });
  assert.equal(demanded.ok, true);
  assert.equal(demanded.cost, 1, "a region taken in the same offer earns no give-back rebate");
});

test("city marks give a built-in map its capitals and region populations", () => {
  const graph = buildRegionGraph(map(), {
    cities: {
      type: "FeatureCollection",
      features: [
        { type: "Feature", properties: { city: "Wien", population: 900000, capital: "primary" }, geometry: { type: "Point", coordinates: [10.5, 49.5] } },
        { type: "Feature", properties: { city: "Graz", population: 120000, capital: "primary" }, geometry: { type: "Point", coordinates: [11.5, 49.5] } },
        { type: "Feature", properties: { city: "Linz", population: 50000 }, geometry: { type: "Point", coordinates: [10.2, 49.2] } },
      ],
    },
  });
  assert.equal(graph.regionOf("A1").capital, true, "the largest capital town marks the country's capital region");
  assert.equal(graph.regionOf("A2").capital, undefined, "a smaller capital town does not mark a second capital");
  assert.equal(graph.regionOf("A1").population, 950000, "a region's people are its towns' people");
  assert.equal(graph.regionOf("A2").population, 120000);
  const explicit = buildRegionGraph(map({ A2: { capital: true } }), {
    cities: [{ lng: 10.5, lat: 49.5, capital: true, population: 900000 }],
  });
  assert.equal(explicit.regionOf("A2").capital, true, "a map naming its own capital keeps it");
  assert.equal(explicit.regionOf("A1").capital, undefined);
});

test("the available demands list puts occupied enemy land first with its cost", () => {
  const state = warState({ occupations: [occupiedRow("A1")] });
  const world = {
    wars: [WAR],
    battleSystem: state,
    regionOwnershipOverrides: { A1: "France" },
    regionSovereigntyOverrides: { A1: "Austria" },
  };
  const demands = availablePeaceDemands(world, state, {
    warId: "war-1", from: "France", graph: graphFor(), names: new Map([["A1", "A1"], ["A2", "A2"]]), most: 12,
  });
  assert.equal(demands[0].regionId, "A1");
  assert.equal(demands[0].occupied, true);
  assert.equal(demands[0].cost, 1);
  assert.ok(demands.some((row) => row.regionId === "A2" && row.occupied === false && row.cost === 8));
  assert.equal(demands.some((row) => row.regionId === "F1"), false, "own land is not a demand");
});

