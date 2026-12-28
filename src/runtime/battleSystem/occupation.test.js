/*! Open Historia — Battle System: occupation timers, control and shares tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/battleSystem/occupation.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { BATTLE_SYSTEM_SETTINGS as S } from "./settings.js";
import { normalizeBattleSystemState } from "./state.js";
import { buildRegionGraph } from "./graph.js";
import { advanceBattleSystemDays, setArmyOrder } from "./movement.js";
import {
  battleSystemOccupationWorldPatch,
  occupationDaysFor,
  occupationIsCompleted,
  occupationKindForRegion,
  occupationSharesFor,
} from "./occupation.js";

const square = (id, col, lat, owner, extra = {}) => ({
  type: "Feature",
  properties: { id, name: id, owner, typeId: "land", ...extra },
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

const gridMap = ({ extra = {} } = {}) => ({
  type: "FeatureCollection",
  features: [
    ...Array.from({ length: 5 }, (_, col) => square(`F${col + 1}`, col, 50, "France", extra[`F${col + 1}`] ?? {})),
    ...Array.from({ length: 5 }, (_, col) => square(`A${col + 1}`, col, 49, "Austria", extra[`A${col + 1}`] ?? {})),
  ],
});

const WAR = { id: "war-1", status: "active", sideA: ["France"], sideB: ["Austria"] };
const INFANTRY = { infantry: 10000, cavalry: 0, artillery: 0 };
const FULL = { infantry: 22500, cavalry: 4500, artillery: 3000 };

const army = (extra = {}) => ({
  id: "fr-1",
  owner: "France",
  name: "Army of France",
  men: { ...INFANTRY },
  morale: 80,
  supply: "fed",
  locationId: "A5",
  targetId: "",
  path: [],
  formation: "spread",
  stance: "normal",
  status: "ready",
  ...extra,
});

const stateWith = (...armies) => normalizeBattleSystemState({
  version: 1,
  startedDate: "1740-05-01",
  armies,
  occupations: [],
});

const skip = (state, { days = 1, startDate = "1740-05-01", graph, wars = [WAR], playerOwners = [] } = {}) => advanceBattleSystemDays(state, {
  days,
  startDate,
  graph,
  wars,
  playerOwners,
});

test("an open town takes three days of standing still, then is occupied and striped", () => {
  const graph = buildRegionGraph(gridMap());
  const start = stateWith(army({ locationId: "A5" }));
  const dayOne = skip(start, { days: 1, graph });
  assert.equal(dayOne.battles.length, 0);
  assert.equal(dayOne.occupations.length, 1);
  const row = dayOne.occupations[0];
  assert.equal(row.regionId, "A5");
  assert.equal(row.legalOwner, "Austria");
  assert.equal(row.occupier, "France");
  assert.equal(row.kind, "openTown");
  assert.equal(row.sinceDate, "1740-05-02");
  assert.equal(row.progressDays, 1);
  assert.equal(row.armyId, "fr-1");
  assert.equal(row.completed, undefined);
  assert.equal(occupationIsCompleted(row), false);
  assert.equal(dayOne.armies[0].supply, "fed", "the occupier draws supplies from the region it holds");

  const finished = skip(dayOne, { days: 2, startDate: "1740-05-02", graph });
  assert.equal(finished.occupations.length, 1);
  const done = finished.occupations[0];
  assert.equal(done.completed, true);
  assert.equal(done.completedDate, "1740-05-04");
  assert.equal(done.progressDays, S.occupation.days.openTown);
  assert.equal(occupationIsCompleted(done), true);
  assert.equal(finished.notices.filter((notice) => notice.type === "occupied").length, 1);
  assert.equal(finished.notices.find((notice) => notice.type === "occupied").data.occupier, "France");

  // The ledger keeps the occupier in control and the legal owner striped.
  const baseWorld = { battleSystem: finished, regionOwnershipOverrides: {}, regionSovereigntyOverrides: {}, regionClaimants: {} };
  const patch = battleSystemOccupationWorldPatch(baseWorld, finished);
  assert.equal(patch.regionOwnershipOverrides.A5, "France");
  assert.equal(patch.regionSovereigntyOverrides.A5, "Austria");
  assert.deepEqual(patch.regionClaimants.A5, ["Austria"]);
  assert.deepEqual(baseWorld.regionOwnershipOverrides, {}, "the patch never mutates the old world");
  assert.equal(battleSystemOccupationWorldPatch({ ...baseWorld, ...patch }, finished), null, "the same occupation writes no patch again");
});

test("an unfinished occupation gives the owner its full income and recruits; a finished one splits them", () => {
  const graph = buildRegionGraph(gridMap());
  const dayOne = skip(stateWith(army()), { days: 1, graph });
  const partial = occupationSharesFor(dayOne.occupations, "A5", "Austria");
  assert.deepEqual(partial, { incomeShare: 1, recruitShare: 1, occupied: false });
  const done = skip(dayOne, { days: 2, startDate: "1740-05-02", graph });
  assert.deepEqual(occupationSharesFor(done.occupations, "A5", "Austria"), {
    incomeShare: S.supply.ownerIncomeShare, recruitShare: 0, occupied: true, role: "legalOwner",
  });
  assert.deepEqual(occupationSharesFor(done.occupations, "A5", "France"), {
    incomeShare: S.supply.occupierIncomeShare, recruitShare: 0, occupied: true, role: "occupier",
  });
  assert.equal(occupationSharesFor(done.occupations, "A5", "Prussia").incomeShare, 0);
  assert.deepEqual(occupationSharesFor(done.occupations, "F1", "France"), { incomeShare: 1, recruitShare: 1, occupied: false });
});

test("a battle in the region pauses the occupation timer and a departed army resets it", () => {
  const graph = buildRegionGraph(gridMap());
  const start = stateWith(
    army({ id: "fr-1", owner: "France", men: { ...FULL }, stance: "allOut", locationId: "A5" }),
    army({ id: "at-1", owner: "Austria", men: { infantry: 4000, cavalry: 0, artillery: 0 }, stance: "allOut", locationId: "A5" }),
  );
  const battleState = normalizeBattleSystemState({
    ...start,
    occupations: [{
      regionId: "A5", legalOwner: "Austria", occupier: "France", kind: "openTown",
      sinceDate: "1740-04-20", progressDays: 1, armyId: "fr-1",
    }],
  });
  const fought = skip(battleState, { days: 1, graph });
  assert.equal(fought.battles.length, 1, "the two armies fight at A5");
  assert.equal(fought.battles[0].regionId, "A5");
  const winner = fought.armies.find((row) => row.id === "fr-1");
  assert.equal(winner.locationId, "A5", "the winner stays in the region");
  const paused = fought.occupations.find((row) => row.regionId === "A5");
  assert.ok(paused);
  assert.equal(paused.progressDays, 1, "the battle pauses progress");
  assert.equal(paused.completed, undefined);

  const dayOne = skip(stateWith(army()), { days: 1, graph });
  assert.equal(dayOne.occupations[0].progressDays, 1);
  const leaving = setArmyOrder(dayOne, { armyId: "fr-1", targetId: "F5", graph });
  assert.equal(leaving.ok, true);
  const away = skip(leaving.state, { days: 2, startDate: "1740-05-02", graph });
  assert.equal(away.armies[0].locationId, "F5");
  assert.equal(away.occupations.length, 0, "leaving resets the occupation");
  const back = setArmyOrder(away, { armyId: "fr-1", targetId: "A5", graph });
  const returned = skip(back.state, { days: 2, startDate: "1740-05-04", graph });
  assert.equal(returned.armies[0].locationId, "A5");
  assert.equal(returned.occupations.length, 1);
  assert.equal(returned.occupations[0].progressDays, 1, "the timer starts again from the beginning");
});

test("a new siege of the player's land pauses the skip and keeps its progress", () => {
  const graph = buildRegionGraph(gridMap());
  const paused = skip(stateWith(army({ locationId: "A5" })), { days: 2, graph, playerOwners: ["Austria"] });
  assert.equal(Boolean(paused.pendingSkip), true);
  assert.equal(paused.pendingSkip.pausedDate, "1740-05-02");
  assert.deepEqual(paused.pendingSkip.reasons.map((reason) => reason.type), ["siege"]);
  assert.equal(paused.pendingSkip.reasons[0].key, "siege:A5");
  assert.equal(paused.occupations[0].progressDays, 1);
  assert.equal(paused.occupations[0].sinceDate, "1740-05-02");
});

test("open towns, garrisoned places and fortresses have their own days, and artillery helps", () => {
  assert.equal(occupationKindForRegion({ population: 1000 }), "openTown");
  assert.equal(occupationKindForRegion({ capital: true }), "garrisoned");
  assert.equal(occupationKindForRegion({ tags: ["garrison"] }), "garrisoned");
  assert.equal(occupationKindForRegion({ population: S.occupation.garrisonedFromPopulation }), "garrisoned");
  assert.equal(occupationKindForRegion({ tags: ["fortress"] }), "fortress");
  assert.equal(occupationKindForRegion({ kind: "fortress" }), "fortress");
  assert.equal(occupationKindForRegion({ population: S.occupation.fortressFromPopulation }), "fortress");

  assert.equal(occupationDaysFor("openTown", 0), 3);
  assert.equal(occupationDaysFor("garrisoned", 0), 10);
  assert.equal(occupationDaysFor("fortress", 0), 30);
  assert.ok(occupationDaysFor("fortress", 0.1) < 30, "artillery shortens the work");
  assert.equal(occupationDaysFor("fortress", 0.5), occupationDaysFor("fortress", 1), "the bonus is capped");
  assert.ok(occupationDaysFor("fortress", 0.5) >= 30 / (1 + S.combat.artilleryOccupationBonusMost) - 1e-3);

  const graph = buildRegionGraph(gridMap({ extra: { A5: { tags: ["fortress"] }, A4: { capital: "primary" } } }));
  assert.equal(graph.regionOf("A5").tags[0], "fortress");
  assert.equal(occupationKindForRegion(graph.regionOf("A5")), "fortress");
  assert.equal(occupationKindForRegion(graph.regionOf("A4")), "garrisoned");
  const fortressDay = skip(stateWith(army({ locationId: "A5" })), { days: 1, graph });
  assert.equal(fortressDay.occupations[0].kind, "fortress");
  assert.equal(fortressDay.occupations[0].progressDays, 1);
  assert.equal(fortressDay.occupations[0].completed, undefined);
});

test("the legal owner retakes a finished occupation by standing in it again", () => {
  const graph = buildRegionGraph(gridMap());
  const occupied = {
    regionId: "A5", legalOwner: "Austria", occupier: "France", kind: "openTown",
    sinceDate: "1740-05-01", progressDays: 3, completed: true, completedDate: "1740-05-03",
  };
  const baseWorld = {
    regionOwnershipOverrides: { A5: "France" },
    regionSovereigntyOverrides: { A5: "Austria" },
    regionClaimants: { A5: ["Austria"] },
    battleSystem: normalizeBattleSystemState({ occupations: [occupied] }),
  };
  const austrian = stateWith(army({ id: "at-1", owner: "Austria", men: { ...INFANTRY }, locationId: "A5" }));
  const retaken = normalizeBattleSystemState({ ...austrian, occupations: [occupied] });
  const after = skip(retaken, { days: 1, graph });
  assert.equal(after.occupations.length, 0);
  assert.equal(after.notices.filter((notice) => notice.type === "occupiedEnded").length, 1);
  const patch = battleSystemOccupationWorldPatch(baseWorld, after);
  assert.equal(patch.regionOwnershipOverrides.A5, "Austria");
  assert.equal("A5" in patch.regionSovereigntyOverrides, false);
  assert.deepEqual(patch.regionClaimants.A5, []);
  assert.deepEqual(patch.settledRegionClaims, ["A5"], "baked map claimants stay cleared after release");
});

test("the saved record keeps the occupation army, completion and date", () => {
  const row = {
    regionId: "A5", legalOwner: "Austria", occupier: "France", kind: "garrisoned",
    sinceDate: "1740-05-02", progressDays: 4, armyId: "fr-1", completed: true, completedDate: "1740-05-06",
  };
  const state = normalizeBattleSystemState({ occupations: [row] });
  assert.deepEqual(state.occupations[0], row);
  assert.equal(normalizeBattleSystemState(JSON.parse(JSON.stringify(state))).occupations[0].completed, true);
});
