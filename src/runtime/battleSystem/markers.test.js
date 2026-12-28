/*! Open Historia — Battle System: map marker data tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/battleSystem/markers.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { armyCountText, armyMarkerModel, armyRangeText, battleSystemMarkers } from "./markers.js";

const army = (extra = {}) => ({
  id: "fr-1",
  owner: "France",
  name: "Army of France",
  men: { infantry: 22500, cavalry: 4500, artillery: 3000 },
  morale: 64,
  supply: "fed",
  locationId: "F5",
  targetId: "",
  path: [],
  formation: "spread",
  stance: "normal",
  status: "ready",
  ...extra,
});

test("zoomed in, a marker shows the three arms of the block formation and the full count", () => {
  const model = armyMarkerModel(army(), { zoomedIn: true });
  assert.equal(model.zoomedIn, true);
  assert.equal(model.count, "30,000");
  assert.deepEqual(model.arms, { infantry: true, cavalry: true, artillery: true });
  assert.equal(model.morale, 64);
  const onlyHorse = armyMarkerModel(army({ men: { infantry: 0, cavalry: 2000, artillery: 0 } }), { zoomedIn: true });
  assert.deepEqual(onlyHorse.arms, { infantry: false, cavalry: true, artillery: false });
  const onlyGuns = armyMarkerModel(army({ men: { infantry: 0, cavalry: 0, artillery: 500 } }), { zoomedIn: true });
  assert.deepEqual(onlyGuns.arms, { infantry: false, cavalry: false, artillery: true });
});

test("the era picks the army marker model from the date or the scenario Era setting", () => {
  const state = { armies: [army()] };
  const points = { F5: [10, 50] };
  assert.equal(battleSystemMarkers(state, points, { date: "1400-01-01" })[0].era, "medieval");
  assert.equal(battleSystemMarkers(state, points, { date: "1740-01-01" })[0].era, "gunpowder");
  assert.equal(battleSystemMarkers(state, points, { date: "1900-01-01" })[0].era, "laterGunpowder");
  assert.equal(battleSystemMarkers(state, points, { date: "2000-01-01" })[0].era, "modern");
  assert.equal(battleSystemMarkers(state, points, { date: "1400-01-01", world: { warSettings: { era: 3 } } })[0].era, "modern", "the Era setting wins over the date");
  assert.equal(battleSystemMarkers(state, points, { date: "2000-01-01", era: 0 })[0].era, "medieval", "an explicit era wins too");
});

test("zoomed out, a marker is a compact badge with a rounded count", () => {
  const model = armyMarkerModel(army({ men: { infantry: 8000, cavalry: 1000, artillery: 500 } }), { zoomedIn: false });
  assert.equal(model.zoomedIn, false);
  assert.equal(model.count, "10k");
  assert.equal(armyCountText(950, { compact: true }), "950");
  assert.equal(armyCountText(1250000, { compact: true }), "1.3m");
});

test("marching and retreating states are carried for the map", () => {
  const marching = armyMarkerModel(army({ status: "marching", targetId: "A5", path: ["A5"] }), { zoomedIn: true });
  assert.equal(marching.marching, true);
  assert.equal(marching.retreating, false);
  const orderedButNotYetStatus = armyMarkerModel(army({ status: "ready", targetId: "A5", path: ["A5"] }), { zoomedIn: true });
  assert.equal(orderedButNotYetStatus.marching, true);
  const retreating = armyMarkerModel(army({ status: "retreating" }), { zoomedIn: true });
  assert.equal(retreating.retreating, true);
  assert.equal(retreating.marching, false);
});

test("only live armies with a place are drawn", () => {
  const points = new Map([["F5", [14.5, 49.5]], ["A1", [10.5, 49.5]]]);
  const state = {
    armies: [
      army(),
      army({ id: "gone", status: "destroyed" }),
      army({ id: "lost", locationId: "" }),
      army({ id: "at-1", owner: "Austria", men: { infantry: 5000, cavalry: 0, artillery: 0 }, locationId: "A1", status: "marching", targetId: "A5", path: ["A5"] }),
    ],
  };
  const markers = battleSystemMarkers(state, points, { zoomedIn: true });
  assert.deepEqual(markers.map((marker) => marker.id), ["fr-1", "at-1"]);
  assert.deepEqual(markers[0].at, [14.5, 49.5]);
  assert.equal(markers[1].status, "marching");
  assert.equal(markers[1].count, "5,000");
  assert.equal(battleSystemMarkers({ armies: [] }, points).length, 0);
});

test("the viewer's own army is exact; a foreign army shows its scouting band, never its true men", () => {
  const points = new Map([["F5", [14.5, 49.5]], ["A1", [10.5, 49.5]]]);
  const state = {
    armies: [
      army({ supply: "short" }),
      army({ id: "at-1", owner: "Austria", men: { infantry: 22500, cavalry: 4500, artillery: 3000 }, locationId: "A1" }),
    ],
    intel: [
      { id: "France::at-1", viewer: "France", armyId: "at-1", subjectOwner: "Austria", source: "cavalry", seenMen: 30000, atDate: "1740-05-01" },
    ],
  };
  const markers = battleSystemMarkers(state, points, { zoomedIn: true, viewer: "France", date: "1740-05-01" });
  const own = markers.find((marker) => marker.id === "fr-1");
  const foreign = markers.find((marker) => marker.id === "at-1");
  assert.equal(own.own, true);
  assert.equal(own.count, "30,000");
  assert.equal(own.supply, "short");
  assert.equal(foreign.own, false);
  assert.equal(foreign.total, null, "the marker carries no true total for a foreign army");
  assert.equal(foreign.intelSource, "cavalry");
  assert.match(foreign.count, /^\d[\d,]*–\d[\d,]*$/);
  assert.notEqual(foreign.count, "30,000");
  assert.ok(foreign.low <= 30000 && foreign.high >= 30000);
  assert.equal(foreign.low % 500, 0);
  assert.equal(foreign.high % 500, 0);

  const badge = battleSystemMarkers(state, points, { zoomedIn: false, viewer: "France", date: "1740-05-01" });
  assert.match(badge.find((marker) => marker.id === "at-1").count, /^\d+(?:\.\d)?k?–\d+(?:\.\d)?k$/);
  assert.equal(armyRangeText(18000, 42000), "18,000–42,000");
  assert.equal(armyRangeText(18000, 42000, { compact: true }), "18k–42k");
  assert.equal(armyMarkerModel(army(), { zoomedIn: true, own: false, intel: { known: false } }).count, "?");
});

test("a foreign army with no report shows an unknown count", () => {
  const points = new Map([["F5", [14.5, 49.5]], ["A1", [10.5, 49.5]]]);
  const state = {
    armies: [
      army(),
      army({ id: "at-1", owner: "Austria", locationId: "A1" }),
    ],
    intel: [],
  };
  const foreign = battleSystemMarkers(state, points, { zoomedIn: true, viewer: "France", date: "1740-05-01" })
    .find((marker) => marker.id === "at-1");
  assert.equal(foreign.count, "?");
  assert.equal(foreign.intelSource, "none");
});

test("armies leave the map when their war has ended in the world ledger", () => {
  const state = {
    armies: [
      army({ id: "fr-1", owner: "France", locationId: "F5" }),
      army({ id: "at-1", owner: "Austria", locationId: "F4" }),
    ],
  };
  const points = { F5: [10, 50], F4: [11, 50] };
  const active = [{ id: "w1", status: "active", sideA: ["France"], sideB: ["Austria"] }];
  assert.equal(battleSystemMarkers(state, points, { date: "1740-01-01", world: { wars: active } }).length, 2);
  assert.equal(battleSystemMarkers(state, points, { date: "1740-01-01", world: { wars: [{ id: "w1", status: "ended", sideA: ["France"], sideB: ["Austria"] }] } }).length, 0, "a peace takes both sides' armies off the map");
  const otherWar = [{ ...active[0], status: "ended" }, { id: "w2", status: "active", sideA: ["France"], sideB: ["Spain"] }];
  const markers = battleSystemMarkers(state, points, { date: "1740-01-01", world: { wars: otherWar } });
  assert.deepEqual(markers.map((row) => row.owner), ["France"], "only a country still at war keeps its army drawn");
});
