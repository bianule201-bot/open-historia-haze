/*! Open Historia — the marked regions army order: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/AI/armyObjectiveOrder.test.js
import test from "node:test";
import assert from "node:assert/strict";

import { runArmyTurn } from "./armyTurn.js";
import { normalizeArmyObjectives } from "../../runtime/armyObjectives.js";

const fixedRng = (value = 0.5) => () => value;

const places = [
  { id: "REG_PRUSSIA", name: "Brandenburg", country: "Prussia", lng: 13.4, lat: 52.5 },
  { id: "REG_FRANCE", name: "Île-de-France", country: "France", lng: 2.35, lat: 48.85 },
  { id: "REG_NORMANDY", name: "Normandy", country: "France", lng: 0.2, lat: 49.0 },
];
const small = {
  Prussia: { population: { total: 5e6 }, military: { quality: 70, technology: 60, spending: 55, land: 70 } },
  France: { population: { total: 5e6 }, military: { quality: 60, technology: 60, spending: 60, land: 80 } },
};
const warWorld = (extra = {}) => ({
  wars: [{ id: "war-1", status: "active", sideA: ["Prussia"], sideB: ["France"] }],
  warSettings: { warfare: "army" },
  armies: [],
  armyBattles: [],
  armyOccupations: [],
  armySieges: [],
  armyObjectives: [],
  regionOwnershipOverrides: { REG_PRUSSIA: "Prussia", REG_FRANCE: "France", REG_NORMANDY: "France" },
  countryStats: small,
  polityOverrides: {},
  units: [],
  markers: [],
  ...extra,
});
const prussian = (id, extra = {}) => ({
  id, name: `1st Prussia Army ${id}`, owner: "Prussia", lng: 12, lat: 51,
  divisions: [{ id: `${id}-inf`, type: "infantry", men: 12000 }], quality: 70, ...extra,
});
const french = (id, extra = {}) => ({
  id, name: `1st France Army ${id}`, owner: "France", lng: -3, lat: 44,
  divisions: [{ id: `${id}-inf`, type: "infantry", men: 9000 }], quality: 60, ...extra,
});

test("two armies with the marked regions order take two different marked regions, each the nearest", () => {
  const world = warWorld({
    armyObjectives: normalizeArmyObjectives([
      { regionId: "REG_FRANCE", regionName: "Île-de-France", lng: 2.35, lat: 48.85 },
      { regionId: "REG_NORMANDY", regionName: "Normandy", lng: 0.2, lat: 49.0 },
    ]),
    armies: [
      prussian("p-1", { lng: 12, lat: 51, order: "objective" }),
      prussian("p-2", { lng: 11, lat: 50, order: "objective" }),
      french("f-1", { order: "hold" }),
    ],
  });
  const after = runArmyTurn(world, { fromDate: "1900-01-01", toDate: "1900-01-02", places, rng: fixedRng() });
  const one = after.armies.find((army) => army.id === "p-1");
  const two = after.armies.find((army) => army.id === "p-2");
  assert.equal(one.order, "objective");
  assert.equal(two.order, "objective");
  assert.ok(one.marchTo && two.marchTo, "both armies march on a marked region");
  assert.notEqual(one.marchToName, two.marchToName, "no two armies march on the same region");
  assert.equal(two.marchToName, "Île-de-France", "the nearer army takes the nearer region");
  assert.equal(one.marchToName, "Normandy", "the other army takes the other region");
  assert.ok(one.lng < 12 && one.lng > 11.5, "the first army moved west toward its region");
  assert.ok(two.lng < 11 && two.lng > 10.5, "the second army moved west toward its region");
});

test("after a marked region is taken, the army moves on to the next free marked region", () => {
  const first = warWorld({
    armyObjectives: normalizeArmyObjectives([{ regionId: "REG_FRANCE", regionName: "Île-de-France", lng: 2.35, lat: 48.85 }]),
    armies: [prussian("p-1", { lng: 12, lat: 51, order: "objective" }), french("f-1", { order: "hold" })],
  });
  const taken = runArmyTurn(first, { fromDate: "1900-01-01", toDate: "1900-06-01", places, rng: fixedRng() });
  const at = taken.armies.find((army) => army.id === "p-1");
  assert.equal(taken.regionOwnershipOverrides.REG_FRANCE, "Prussia", "the marked region was taken");
  assert.equal(at.order, "objective", "the order is kept when the list has no free region left");
  assert.equal(at.marchTo, null, "it stands still once the marked region is taken");
  // A new marked region gives the same army its next march.
  const next = { ...taken, armyObjectives: normalizeArmyObjectives([
    { regionId: "REG_FRANCE", regionName: "Île-de-France", lng: 2.35, lat: 48.85 },
    { regionId: "REG_NORMANDY", regionName: "Normandy", lng: 0.2, lat: 49.0 },
  ]) };
  const one = runArmyTurn(next, { fromDate: "1900-06-01", toDate: "1900-06-02", places, rng: fixedRng() });
  const marching = one.armies.find((army) => army.id === "p-1");
  assert.equal(marching.order, "objective");
  assert.ok(marching.marchTo, "the army marches for the next marked region");
  assert.equal(marching.marchToName, "Normandy");
});

test("an army skips a marked region defended by a much stronger enemy", () => {
  const world = warWorld({
    armyObjectives: normalizeArmyObjectives([{ regionId: "REG_FRANCE", regionName: "Île-de-France", lng: 2.35, lat: 48.85 }]),
    armies: [
      prussian("p-1", { lng: 12, lat: 51, order: "objective" }),
      french("f-1", { lng: 2.1, lat: 48.7, order: "hold", divisions: [{ id: "f-1-inf", type: "infantry", men: 90000 }], quality: 80 }),
    ],
  });
  const after = runArmyTurn(world, { fromDate: "1900-01-01", toDate: "1900-01-02", places, rng: fixedRng() });
  const waiting = after.armies.find((army) => army.id === "p-1");
  assert.equal(waiting.order, "objective");
  assert.equal(waiting.marchTo, null, "the army holds instead of marching on the stronger enemy force");
  assert.ok(Math.abs(waiting.lng - 12) < 1e-6 && Math.abs(waiting.lat - 51) < 1e-6, "and it did not move");
});

test("an army with the marked regions order holds and keeps the order when nothing is marked", () => {
  const world = warWorld({
    armies: [prussian("p-1", { lng: 12, lat: 51, order: "objective" }), french("f-1", { order: "hold" })],
  });
  const after = runArmyTurn(world, { fromDate: "1900-01-01", toDate: "1900-01-02", places, rng: fixedRng() });
  const waiting = after.armies.find((army) => army.id === "p-1");
  assert.equal(waiting.order, "objective");
  assert.equal(waiting.marchTo, null);
  assert.ok(Math.abs(waiting.lng - 12) < 1e-6 && Math.abs(waiting.lat - 51) < 1e-6);
});
