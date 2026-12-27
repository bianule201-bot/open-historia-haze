/*! Open Historia — the named armies' newer rules: nation-sized armies, battle pacing, sea crossings, supply: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/AI/armyRules.test.js
import test from "node:test";
import assert from "node:assert/strict";

import { battleCapForDays } from "./armyField.js";
import { runArmyTurn } from "./armyTurn.js";
import { armyMen } from "../../runtime/armies.js";
import { armyManpowerLost } from "../../runtime/armyManpower.js";
import { landGridFrom } from "../../runtime/armyLand.js";

const fixedRng = (value = 0.5) => () => value;

const bigPlaces = [
  { id: "REG_BIG", name: "Bigland", country: "Bigland", lng: 13.4, lat: 52.5 },
  { id: "REG_SMALL", name: "Smallland", country: "Smallland", lng: 2.35, lat: 48.85 },
];
const bigWorld = (extra = {}) => ({
  wars: [{ id: "war-1", status: "active", sideA: ["Bigland"], sideB: ["Smallland"] }],
  warSettings: { warfare: "army" },
  armies: [],
  armyBattles: [],
  armyOccupations: [],
  armySieges: [],
  regionOwnershipOverrides: { REG_BIG: "Bigland", REG_SMALL: "Smallland" },
  countryStats: {
    Bigland: { population: { total: 50e6 }, military: { quality: 70, technology: 70, spending: 70, land: 70 } },
    Smallland: { population: { total: 0.8e6 }, military: { quality: 50, technology: 50, spending: 50, land: 50 } },
  },
  units: [],
  markers: [],
  ...extra,
});

test("a great power and a small state call men up at depots and raise different numbers of armies", () => {
  // No army appears on the first day: men gather at depots for days first.
  const start = runArmyTurn(bigWorld(), { fromDate: "1866-07-01", toDate: "1866-07-02", places: bigPlaces, rng: fixedRng(0.5) });
  assert.equal(start.armies.length, 0, "no army on the first day");
  assert.ok((start.armyDepots ?? []).length >= 2, "both sides call men up at depots");
  const after = runArmyTurn(start, { fromDate: "1866-07-02", toDate: "1866-07-31", places: bigPlaces, rng: fixedRng(0.5) });
  const big = after.armies.filter((army) => army.owner === "Bigland");
  const small = after.armies.filter((army) => army.owner === "Smallland");
  assert.ok(big.length >= 2, `the great power raised ${big.length} armies`);
  assert.ok(small.length >= 1, "the small state raised its first army");
  assert.ok(big.length > small.length, `great power ${big.length}, small state ${small.length}`);
});

test("the battle cap is a ceiling that grows with the number of armies", () => {
  assert.equal(battleCapForDays(30), 3);
  assert.equal(battleCapForDays(30, 8), 4);
  assert.equal(battleCapForDays(30, 16), 5);
  assert.equal(battleCapForDays(7, 0), 1);
  assert.equal(battleCapForDays(365, 40), 15);
});

test("battles of a long skip are spread through it, not spent on its first days", () => {
  const places = [
    { id: "REG_P", name: "Brandenburg", country: "Prussia", lng: 13.4, lat: 52.5 },
    { id: "REG_F", name: "Île-de-France", country: "France", lng: 2.35, lat: 48.85 },
  ];
  const small = {
    Prussia: { population: { total: 5e6 }, military: { quality: 70, technology: 60, spending: 55, land: 70 } },
    France: { population: { total: 5e6 }, military: { quality: 60, technology: 60, spending: 60, land: 80 } },
  };
  const army = (id, owner, lng) => ({
    id, name: `${id} army`, owner, lng, lat: 50, quality: 65,
    divisions: [{ id: `${id}-inf`, type: "infantry", men: 12000 }],
  });
  const world = {
    wars: [{ id: "war-1", status: "active", sideA: ["Prussia"], sideB: ["France"] }],
    warSettings: { warfare: "army" },
    armies: [army("p-1", "Prussia", 7), army("f-1", "France", 7.6), army("p-2", "Prussia", 10), army("f-2", "France", 12)],
    armyBattles: [], armyOccupations: [], armySieges: [],
    regionOwnershipOverrides: { REG_P: "Prussia", REG_F: "France" },
    countryStats: small, units: [], markers: [],
  };
  const after = runArmyTurn(world, { fromDate: "1900-01-01", toDate: "1900-01-31", places, rng: fixedRng(0.5) });
  const dates = after.armyBattles.map((battle) => battle.date).sort();
  assert.ok(dates.length >= 1, "battles were fought");
  const days = dates.map((date) => Math.round((Date.parse(date) - Date.parse("1900-01-01")) / 86400000));
  for (let index = 1; index < days.length; index += 1) {
    assert.ok(days[index] - days[index - 1] >= 10, `battles ${dates.join(", ")} are at least 10 days apart`);
  }
  assert.ok(dates.length <= battleCapForDays(30, 4), "never more than the cap");
});

test("an army far from any friendly land is out of supply and loses men each day", () => {
  const places = [
    { id: "REG_P", name: "Brandenburg", country: "Prussia", lng: 13.4, lat: 52.5 },
    { id: "REG_F", name: "Île-de-France", country: "France", lng: 2.35, lat: 48.85 },
  ];
  const world = {
    wars: [{ id: "war-1", status: "active", sideA: ["Prussia"], sideB: ["France"] }],
    warSettings: { warfare: "army" },
    armies: [
      { id: "p-1", name: "1st Prussia Army", owner: "Prussia", lng: 45, lat: 30, order: "hold", divisions: [{ id: "p", type: "infantry", men: 12000 }], quality: 65 },
      { id: "f-1", name: "1st France Army", owner: "France", lng: -40, lat: 20, order: "hold", divisions: [{ id: "f", type: "infantry", men: 9000 }], quality: 60 },
    ],
    armyBattles: [], armyOccupations: [], armySieges: [],
    regionOwnershipOverrides: { REG_P: "Prussia", REG_F: "France" },
    countryStats: { Prussia: { population: { total: 5e6 } }, France: { population: { total: 5e6 } } },
    units: [], markers: [],
  };
  const after = runArmyTurn(world, { fromDate: "1900-01-01", toDate: "1900-01-06", places, rng: fixedRng(0.5) });
  const army = after.armies.find((entry) => entry.id === "p-1");
  assert.equal(army.supply, "out");
  assert.ok(armyMen(army) < 12000, "it lost men");
  assert.ok(armyManpowerLost(after, "Prussia") >= 550, "the losses are permanent and in the ledger");
  assert.equal(after.armies.find((entry) => entry.id === "f-1").supply, "out");
});

test("an army crosses open water only by transport, over days, and lands on the far coast", () => {
  // Land everywhere except a wide sea from column 700 to 740 (about 1100 km at the equator).
  const grid = landGridFrom(1440, 360, 0.25, (col) => col < 700 || col > 740);
  const row = 180;
  const lat = -90 + (row + 0.5) * 0.25;
  const lngOfCol = (col) => -180 + (col + 0.5) * 0.25;
  const home = { id: "REG_P", name: "Westland", country: "Prussia", lng: lngOfCol(696), lat };
  const far = { id: "REG_F", name: "Eastland", country: "France", lng: lngOfCol(744), lat };
  const world = {
    wars: [{ id: "war-1", status: "active", sideA: ["Prussia"], sideB: ["France"] }],
    warSettings: { warfare: "army" },
    armies: [
      { id: "p-1", name: "1st Prussia Army", owner: "Prussia", lng: home.lng, lat, order: "advance", route: [{ lng: far.lng, lat }], orderTarget: { lng: far.lng, lat }, divisions: [{ id: "p", type: "infantry", men: 12000 }], quality: 65 },
      { id: "f-1", name: "1st France Army", owner: "France", lng: far.lng, lat, order: "hold", divisions: [{ id: "f", type: "infantry", men: 9000 }], quality: 60 },
    ],
    armyBattles: [], armyOccupations: [], armySieges: [],
    regionOwnershipOverrides: { REG_P: "Prussia", REG_F: "France" },
    countryStats: { Prussia: { population: { total: 5e6 } }, France: { population: { total: 5e6 } } },
    units: [], markers: [],
  };
  const oneDay = runArmyTurn(world, { fromDate: "1900-01-01", toDate: "1900-01-02", places: [home, far], landGrid: grid, rng: fixedRng(0.5) });
  const atSea = oneDay.armies.find((entry) => entry.id === "p-1");
  assert.ok(atSea.seaVoyage, "it set out by sea");
  assert.equal(atSea.lng, home.lng, "it did not walk across the water");
  assert.ok(atSea.seaVoyage.days >= 4, "a wide crossing takes days");
  const landed = runArmyTurn(world, { fromDate: "1900-01-01", toDate: "1900-01-12", places: [home, far], landGrid: grid, rng: fixedRng(0.5) });
  const ashore = landed.armies.find((entry) => entry.id === "p-1");
  assert.ok(!ashore.seaVoyage || ashore.lng > far.lng - 1, "it lands on the far coast");
});
