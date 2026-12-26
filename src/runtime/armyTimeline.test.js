/*! Open Historia — the named armies' turn timeline: frames, lookup and map overlay: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/armyTimeline.test.js
import test from "node:test";
import assert from "node:assert/strict";

import { applyArmyTimeline, frameArmy, normalizeArmyTimeline, timelineFrameAt } from "./armyTimeline.js";
import { armyMen } from "./armies.js";

const frame = (date, day, lng, extra = {}) => ({
  date,
  day,
  armies: [{ id: "p-1", name: "1st Prussia Army", owner: "Prussia", lng, lat: 50, men: 12000, status: "ready", ...extra }],
  sieges: [],
  occupations: [],
});

test("a saved timeline is cleaned, sorted oldest first and kept in bounds", () => {
  const kept = normalizeArmyTimeline({
    fromDate: "1900-01-01",
    toDate: "1900-01-05",
    frames: [
      { date: "1900-01-05", day: 5, armies: [], sieges: [], occupations: [] },
      { date: "1900-01-03", day: 3, armies: [frame("1900-01-03", 3, 7).armies[0]], sieges: [], occupations: [{ regionId: "R1", occupier: "Prussia", previousOwner: "France", regionName: "R1" }] },
      { date: "1900-01-01", day: 0, armies: [frame("1900-01-01", 0, 6).armies[0]], sieges: [], occupations: [] },
      { date: "", day: 1, armies: [] },
    ],
  });
  assert.ok(kept);
  assert.deepEqual(kept.frames.map((entry) => entry.date), ["1900-01-01", "1900-01-03", "1900-01-05"]);
  assert.equal(kept.fromDate, "1900-01-01");
  assert.equal(kept.toDate, "1900-01-05");
  assert.equal(normalizeArmyTimeline(null), null);
  assert.equal(normalizeArmyTimeline({ frames: [] }), null);
});

test("timelineFrameAt gives the newest frame on or before the date, and the first frame before them all", () => {
  const timeline = { fromDate: "1900-01-01", toDate: "1900-01-05", frames: [frame("1900-01-01", 1, 6), frame("1900-01-03", 3, 7), frame("1900-01-05", 5, 8)] };
  assert.equal(timelineFrameAt(timeline, "1900-01-01").armies[0].lng, 6);
  assert.equal(timelineFrameAt(timeline, "1900-01-02").armies[0].lng, 6, "between frames: the day before");
  assert.equal(timelineFrameAt(timeline, "1900-01-04").armies[0].lng, 7);
  assert.equal(timelineFrameAt(timeline, "1900-01-05").armies[0].lng, 8);
  assert.equal(timelineFrameAt(timeline, "1900-01-09").armies[0].lng, 8, "after the turn: the last frame");
  assert.equal(timelineFrameAt(timeline, "1899-12-01").armies[0].lng, 6, "before the turn: the first frame");
  assert.equal(timelineFrameAt(null, "1900-01-01"), null);
});

test("a frame's army keeps its real men and place for the map", () => {
  const army = frameArmy({ id: "p-1", name: "1st Prussia Army", owner: "Prussia", lng: 7, lat: 50, men: 12500, status: "routed", marchTo: { lng: 8, lat: 50 }, order: "", route: [] });
  assert.equal(armyMen(army), 12500);
  assert.equal(army.status, "routed");
  assert.deepEqual(army.marchTo, { lng: 8, lat: 50 });
  assert.equal(army.lng, 7);
});

test("applyArmyTimeline lays the day's armies, sieges and occupied provinces over the staged world", () => {
  const base = {
    armies: [{ id: "old", name: "Old", owner: "Prussia", lng: 1, lat: 1, divisions: [{ id: "d", type: "infantry", men: 100 }] }],
    regionOwnershipOverrides: { R1: "France" },
    regionSovereigntyOverrides: {},
    regionClaimants: {},
    units: [{ id: "u1" }],
  };
  const timeline = {
    fromDate: "1900-01-01",
    toDate: "1900-01-05",
    frames: [
      { ...frame("1900-01-01", 0, 6), occupations: [] },
      {
        ...frame("1900-01-03", 2, 8),
        occupations: [{ regionId: "R1", regionName: "R1", occupier: "Prussia", previousOwner: "France" }],
      },
    ],
  };
  const early = applyArmyTimeline(base, timeline, "1900-01-01");
  assert.equal(early.armies[0].id, "p-1");
  assert.equal(early.armies[0].lng, 6);
  assert.equal(early.regionOwnershipOverrides.R1, "France", "no occupation yet on the first day");
  const later = applyArmyTimeline({ ...base, regionClaimants: { R1: ["Prussia"] } }, timeline, "1900-01-04");
  assert.equal(later.armies[0].lng, 8);
  assert.equal(later.regionOwnershipOverrides.R1, "Prussia");
  assert.equal(later.regionSovereigntyOverrides.R1, "France");
  assert.ok(later.regionClaimants.R1.includes("France"), "the lawful owner keeps its stripe");
  assert.ok(!later.regionClaimants.R1.includes("Prussia"), "the occupier is not its own claimant");
  assert.equal(later.units[0].id, "u1", "other fields of the staged world stay");
  assert.equal(applyArmyTimeline(base, null, "1900-01-04"), base, "no timeline: the world is unchanged");
});
