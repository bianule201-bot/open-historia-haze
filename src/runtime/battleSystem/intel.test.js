/*! Open Historia — Battle System: scouting reports and fog of war tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/battleSystem/intel.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { BATTLE_SYSTEM_SETTINGS as S } from "./settings.js";
import { normalizeBattleSystemState } from "./state.js";
import { buildRegionGraph } from "./graph.js";
import {
  battleSystemIntelFor,
  cavalrySees,
  estimateSeenMen,
  intelAge,
  intelRange,
  refreshBattleSystemIntel,
} from "./intel.js";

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

const gridMap = () => ({
  type: "FeatureCollection",
  features: [
    ...Array.from({ length: 5 }, (_, col) => square(`F${col + 1}`, col, 50, "France")),
    ...Array.from({ length: 5 }, (_, col) => square(`A${col + 1}`, col, 49, "Austria")),
  ],
});

const lineMap = () => ({
  type: "FeatureCollection",
  features: ["R1", "R2", "R3", "R4", "R5"].map((id, col) =>
    square(id, col, 50, id === "R1" ? "France" : "Austria")),
});

const fullMix = { infantry: 22500, cavalry: 4500, artillery: 3000 };
const infantryOnly = { infantry: 30000, cavalry: 0, artillery: 0 };

const army = (extra = {}) => ({
  id: "fr-1",
  owner: "France",
  name: "Army of France",
  men: fullMix,
  morale: 80,
  supply: "fed",
  locationId: "F3",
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
  intel: [],
});

const twoArmies = (france = {}, austria = {}) => stateWith(
  army(france),
  army({
    id: "at-1",
    owner: "Austria",
    name: "Army of Austria",
    men: infantryOnly,
    locationId: "A3",
    ...austria,
  }),
);

const reportOf = (state, viewer, armyId) => state.intel.find((row) => row.viewer === viewer && row.armyId === armyId);

test("cavalry sees two road regions away, or only one across rough ground", () => {
  const road = buildRegionGraph(lineMap());
  assert.equal(cavalrySees(road, "R1", "R1"), true, "the same region is always in sight");
  assert.equal(cavalrySees(road, "R1", "R2"), true);
  assert.equal(cavalrySees(road, "R1", "R3"), true, "two road regions away");
  assert.equal(cavalrySees(road, "R1", "R4"), false, "three regions away");

  const roughMiddle = buildRegionGraph(lineMap(), { ground: { R2: "rough" } });
  assert.equal(cavalrySees(roughMiddle, "R1", "R2"), true, "one region across rough ground");
  assert.equal(cavalrySees(roughMiddle, "R1", "R3"), false, "two regions across rough ground");

  const roughTarget = buildRegionGraph(lineMap(), { ground: { R3: "rough" } });
  assert.equal(cavalrySees(roughTarget, "R1", "R3"), false, "a rough target two regions away");
  assert.equal(cavalrySees(roughTarget, "R1", "R2"), true);
  assert.equal(cavalrySees(road, "R1", "nowhere"), false);
});

test("cavalry gives a narrow report, spies give the narrowest, and no scout gives the widest", () => {
  const graph = buildRegionGraph(gridMap());
  const base = twoArmies();

  const withCavalry = refreshBattleSystemIntel(base, {
    date: "1740-05-01",
    graph,
    viewers: ["France", "Austria"],
  });
  assert.equal(reportOf(withCavalry, "France", "at-1").source, "cavalry");
  assert.equal(reportOf(withCavalry, "Austria", "fr-1").source, "unscouted", "Austria has no cavalry");

  const cavalry = battleSystemIntelFor(withCavalry, {
    viewer: "France", armyId: "at-1", date: "1740-05-01",
  });
  const unscouted = battleSystemIntelFor(withCavalry, {
    viewer: "Austria", armyId: "fr-1", date: "1740-05-01",
  });
  assert.equal(cavalry.source, "cavalry");
  assert.equal(cavalry.error, S.intel.error.cavalry);
  assert.equal(unscouted.source, "unscouted");
  assert.equal(unscouted.error, S.intel.error.unscouted);
  for (const view of [cavalry, unscouted]) {
    assert.equal(view.known, true);
    assert.equal(view.own, false);
    assert.ok(view.low <= 30000 && view.high >= 30000, "the true strength lies inside the band");
    assert.equal(view.low % S.intel.roundMenTo, 0);
    assert.equal(view.high % S.intel.roundMenTo, 0);
    assert.equal("men" in view, false);
    assert.equal("seenMen" in view, false);
    assert.equal("total" in view, false);
  }
  assert.ok(cavalry.high - cavalry.low < unscouted.high - unscouted.low, "cavalry narrows the band");

  const noRiders = twoArmies({ men: infantryOnly });
  const noScoutState = refreshBattleSystemIntel(noRiders, {
    date: "1740-05-01", graph, viewers: ["France"],
  });
  assert.equal(reportOf(noScoutState, "France", "at-1").source, "unscouted");

  const spies = [{ owner: "France", target: "Austria", status: "active" }];
  const withSpy = refreshBattleSystemIntel(noRiders, {
    date: "1740-05-01", graph, spies, viewers: ["France"],
  });
  assert.equal(reportOf(withSpy, "France", "at-1").source, "spy");
  const spy = battleSystemIntelFor(withSpy, { viewer: "France", armyId: "at-1", date: "1740-05-01" });
  assert.equal(spy.source, "spy");
  assert.equal(spy.error, S.intel.error.spy);
  assert.ok(spy.high - spy.low < cavalry.high - cavalry.low, "a spy narrows the band below cavalry");
  assert.ok(spy.low <= 30000 && spy.high >= 30000);

  const deadSpy = refreshBattleSystemIntel(noRiders, {
    date: "1740-05-01",
    graph,
    spies: [{ owner: "France", target: "Austria", status: "discovered" }],
    viewers: ["France"],
  });
  assert.equal(reportOf(deadSpy, "France", "at-1").source, "unscouted", "only an existing spy counts");
});

test("report error stays fresh for three days, then widens by 10 points a day up to 40%", () => {
  assert.equal(intelAge({ source: "cavalry", atDate: "1740-05-01", date: "1740-05-04" }).error, 0.15);
  assert.equal(intelAge({ source: "cavalry", atDate: "1740-05-01", date: "1740-05-04" }).fresh, true);
  assert.equal(intelAge({ source: "cavalry", atDate: "1740-05-01", date: "1740-05-05" }).error, 0.25);
  assert.equal(intelAge({ source: "cavalry", atDate: "1740-05-01", date: "1740-05-05" }).fresh, false);
  assert.equal(intelAge({ source: "cavalry", atDate: "1740-05-01", date: "1740-05-07" }).error, 0.4);
  assert.equal(intelAge({ source: "cavalry", atDate: "1740-05-01", date: "1740-05-20" }).error, 0.4);
  assert.equal(intelAge({ source: "spy", atDate: "1740-05-01", date: "1740-05-05" }).error, 0.15);
  assert.equal(intelAge({ source: "unscouted", atDate: "1740-05-01", date: "1740-05-20" }).error, 0.4);

  const graph = buildRegionGraph(gridMap());
  const riders = twoArmies({ men: infantryOnly });
  const spies = [{ owner: "France", target: "Austria", status: "active" }];
  const fresh = refreshBattleSystemIntel(riders, { date: "1740-05-01", graph, spies, viewers: ["France"] });
  const day4 = refreshBattleSystemIntel({ ...fresh, armies: fresh.armies.map((row) => row.owner === "France" ? { ...row, men: infantryOnly } : row) }, {
    date: "1740-05-05", graph, spies: [], viewers: ["France"],
  });
  const old = battleSystemIntelFor(day4, { viewer: "France", armyId: "at-1", date: "1740-05-05" });
  const freshView = battleSystemIntelFor(fresh, { viewer: "France", armyId: "at-1", date: "1740-05-01" });
  assert.equal(reportOf(day4, "France", "at-1").source, "spy", "the old spy report stays and ages");
  assert.equal(old.fresh, false);
  assert.equal(old.error, 0.15);
  assert.ok(old.high - old.low > freshView.high - freshView.low, "an aging report gives a wider band");
  assert.ok(old.low <= 30000 && old.high >= 30000);
});

test("a report is kept when the scout leaves, and reports on a gone army are dropped", () => {
  const graph = buildRegionGraph(gridMap());
  const first = twoArmies();
  const dayOne = refreshBattleSystemIntel(first, {
    date: "1740-05-01", graph, viewers: ["France", "Austria"],
  });
  assert.equal(reportOf(dayOne, "France", "at-1").source, "cavalry");

  const withoutRiders = {
    ...dayOne,
    armies: dayOne.armies.map((row) => row.id === "fr-1" ? { ...row, men: infantryOnly } : row),
  };
  const dayTwo = refreshBattleSystemIntel(withoutRiders, {
    date: "1740-05-02", graph, viewers: ["France", "Austria"],
  });
  const kept = reportOf(dayTwo, "France", "at-1");
  assert.equal(kept.source, "cavalry");
  assert.equal(kept.atDate, "1740-05-01", "the report keeps its old date and ages");
  assert.equal(battleSystemIntelFor(dayTwo, {
    viewer: "France", armyId: "at-1", date: "1740-05-02",
  }).error, S.intel.error.cavalry);

  const gone = {
    ...dayTwo,
    armies: dayTwo.armies.filter((row) => row.id !== "at-1"),
  };
  const afterGone = refreshBattleSystemIntel(gone, {
    date: "1740-05-03", graph, viewers: ["France", "Austria"],
  });
  assert.equal(reportOf(afterGone, "France", "at-1"), undefined);
});

test("AI and player read the same band; each stance reads it differently and none reads true men", () => {
  const graph = buildRegionGraph(gridMap());
  const refreshed = refreshBattleSystemIntel(twoArmies(), {
    date: "1740-05-01", graph, viewers: ["France", "Austria"],
  });
  const cautious = battleSystemIntelFor(refreshed, { viewer: "France", armyId: "at-1", date: "1740-05-01", stance: "cautious" });
  const normal = battleSystemIntelFor(refreshed, { viewer: "France", armyId: "at-1", date: "1740-05-01", stance: "normal" });
  const allOut = battleSystemIntelFor(refreshed, { viewer: "France", armyId: "at-1", date: "1740-05-01", stance: "allOut" });
  assert.equal(cautious.read, cautious.high);
  assert.equal(allOut.read, allOut.low);
  assert.equal(normal.read, normal.reads.normal);
  assert.ok(cautious.read >= normal.read && normal.read >= allOut.read);
  assert.ok(cautious.read > allOut.read, "the stance changes the number read from one band");
  assert.equal(cautious.low, allOut.low);
  assert.equal(cautious.high, allOut.high);

  const own = battleSystemIntelFor(refreshed, { viewer: "France", armyId: "fr-1", date: "1740-05-01" });
  assert.equal(own.own, true);
  assert.equal(own.read, 30000, "a country knows its own army exactly");
  const noReport = battleSystemIntelFor(refreshed, { viewer: "Prussia", armyId: "at-1", date: "1740-05-01" });
  assert.equal(noReport.known, false);
  assert.equal(noReport.low, null);
});

test("the estimate is stable and its band is built from the rounded estimate", () => {
  const one = estimateSeenMen(30000, {
    viewer: "France", armyId: "at-1", atDate: "1740-05-01", error: S.intel.error.cavalry,
  });
  const again = estimateSeenMen(30000, {
    viewer: "France", armyId: "at-1", atDate: "1740-05-01", error: S.intel.error.cavalry,
  });
  assert.equal(one, again);
  assert.equal(one % S.intel.roundMenTo, 0);
  const band = intelRange({
    source: "cavalry", seenMen: one, atDate: "1740-05-01",
  }, { date: "1740-05-01" });
  assert.equal(band.low % S.intel.roundMenTo, 0);
  assert.equal(band.high % S.intel.roundMenTo, 0);
  assert.ok(band.low <= one && band.high >= one);
  assert.equal(intelRange({ source: "cavalry", seenMen: 30000, atDate: "1740-05-01" }, { date: "1740-05-01" }).error, 0.15);
});
