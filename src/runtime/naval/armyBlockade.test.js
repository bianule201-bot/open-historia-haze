/*! Open Historia — blockade in the "army" war style: fleets, pressure, economy and land war: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/naval/armyBlockade.test.js
import test from "node:test";
import assert from "node:assert/strict";

import { blockadeCoastOf, commissionFleets, homeWaterFor, runArmyBlockade } from "./armyBlockade.js";
import { landGridFrom } from "../armyLand.js";
import { armyTurnEvents, runArmyTurn } from "../../Game/AI/armyTurn.js";
import { armyMen } from "../armies.js";

// A small world at 5 degrees: Albion in the west (cols 5..20), Teutonia in
// the east (cols 30..45), sea between them (cols 21..29) and round them.
const grid = landGridFrom(60, 30, 5, (col, row) => ((col >= 5 && col <= 20) || (col >= 30 && col <= 45)) && row >= 4 && row <= 24);
const at = (col, row = 14) => ({ lng: -180 + (col + 0.5) * 5, lat: -90 + (row + 0.5) * 5 });
const places = [
  { id: "REG_A", name: "Albion", country: "Albion", ...at(20) },
  { id: "REG_T", name: "Teutonia", country: "Teutonia", ...at(30) },
];
const WAR = { id: "war-1", title: "The Great War", status: "active", sideA: ["Albion"], sideB: ["Teutonia"], startedDate: "1900-01-01" };
const worldOn = (extra = {}) => ({
  wars: [WAR],
  warSettings: { warfare: "army" },
  armies: [],
  armyBattles: [],
  armyOccupations: [],
  armySieges: [],
  regionOwnershipOverrides: { REG_A: "Albion", REG_T: "Teutonia" },
  countryStats: {
    Albion: { population: { total: 4e7 }, economy: { gdp: 2.4e11, gdpPerCapita: 6000, budgetBalance: -2 }, military: { quality: 60, technology: 60, sea: 60 } },
    Teutonia: { population: { total: 4e7 }, economy: { gdp: 2e11, gdpPerCapita: 5000, budgetBalance: -5 }, military: { quality: 50, technology: 50, sea: 40 } },
  },
  units: [],
  markers: [],
  ...extra,
});
const fleet = (extra = {}) => ({ id: "fleet-a", name: "Grand Fleet", type: "naval", ownerCode: "Albion", strength: 90, posture: "blockade", status: "idle", ...at(29), ...extra });
const NO_TEUTONIA_NAVY = [{ country: "Teutonia", date: "1900-01-01" }];

test("a coastal country at war with a navy and no fleet is given a Home Fleet in the water off its coast", () => {
  const offshore = homeWaterFor("Albion", { places, ownership: { REG_A: "Albion" }, grid });
  assert.ok(offshore, "there is water off the coast");
  assert.equal(Math.round(offshore.lat), Math.round(at(20).lat));
  const hired = commissionFleets(worldOn(), { places, landGrid: grid, fromDate: "1900-01-02", ownership: { REG_A: "Albion", REG_T: "Teutonia" } });
  assert.deepEqual(hired.added.map((unit) => [unit.name, unit.type, unit.ownerCode, unit.posture]), [
    ["Albion Home Fleet", "naval", "Albion", "patrol"],
    ["Teutonia Home Fleet", "naval", "Teutonia", "patrol"],
  ]);
  assert.ok(hired.added.every((unit) => unit.strength >= 30 && unit.strength <= 100 && unit.lng !== undefined));
  // A country given a navy waits out the years before another, and a landlocked set of places has no home water.
  const again = commissionFleets(worldOn(), { places, landGrid: grid, fromDate: "1900-06-01", ownership: { REG_A: "Albion", REG_T: "Teutonia" } });
  assert.equal(again.added.length, 2, "the world it was given had no units, so it commissions again only for that world");
  const coast = blockadeCoastOf("Teutonia", { places, ownership: { REG_T: "Teutonia" }, grid });
  assert.equal(coast.stations.length, 1);
  assert.equal(blockadeCoastOf("Teutonia", { places, ownership: {}, grid: null }).stations.length, 0);
});

test("overseas territories do not count as the homeland coast", () => {
  const mixed = [
    { id: "FRA.1_1", countryCode: "FRA", name: "Mainland", country: "Gaul", ...at(44) },
    { id: "FRA.2_1", countryCode: "FRA", name: "Inland", country: "Gaul", ...at(38) },
    { id: "SPM.1_1", countryCode: "SPM", name: "Far Island", country: "Gaul", ...at(30) },
  ];
  const coast = blockadeCoastOf("Gaul", { places: mixed, ownership: { "FRA.1_1": "Gaul", "FRA.2_1": "Gaul", "SPM.1_1": "Gaul" }, grid });
  assert.equal(coast.stations.length, 1, "only the mainland coast station counts");
  const water = homeWaterFor("Gaul", { places: mixed, ownership: { "FRA.1_1": "Gaul", "FRA.2_1": "Gaul", "SPM.1_1": "Gaul" }, grid });
  assert.ok(water && Math.round(water.lat) === Math.round(at(44).lat) && water.lng > at(44).lng, `home water is off the mainland, not the island (${water?.lng},${water?.lat})`);
});

test("a fleet blockading off the enemy coast closes its trade, and its economy pays for it", () => {
  const world = worldOn({ units: [fleet()], naviesRaised: NO_TEUTONIA_NAVY });
  const run = runArmyBlockade(world, { fromDate: "1900-01-01", toDate: "1900-01-11", days: 10, places, landGrid: grid, playerCountry: "Albion" });
  assert.equal(run.periodBlockades.length, 1);
  const [blockade] = run.periodBlockades;
  assert.deepEqual([blockade.country, blockade.by, blockade.days, blockade.covered], ["Teutonia", ["Albion"], 10, 1]);
  assert.ok(blockade.pressure > 0.9, `pressure ${blockade.pressure}`);
  assert.deepEqual(run.blockades.map((entry) => [entry.country, entry.by, entry.days, entry.since]), [["Teutonia", ["Albion"], 10, "1900-01-01"]]);
  // The economy: Teutonia's GDP and budget balance fall, Albion's do not change.
  assert.ok(run.countryStats.Teutonia.economy.gdp < world.countryStats.Teutonia.economy.gdp, "GDP fell");
  assert.ok(run.countryStats.Teutonia.economy.budgetBalance < -5, "the budget balance fell");
  assert.equal(run.countryStats.Albion.economy.gdp, world.countryStats.Albion.economy.gdp, "the blockader's economy is untouched");
  assert.equal(run.countryStats.Albion.economy.budgetBalance, -2);
  assert.ok(run.shortageOf("Teutonia") > 0, "after 10 days it is beginning to go short");
  // A fleet that stays home blockades nobody.
  const home = worldOn({ units: [fleet({ ...at(15), posture: "blockade" })], naviesRaised: NO_TEUTONIA_NAVY });
  const quiet = runArmyBlockade(home, { fromDate: "1900-01-01", toDate: "1900-01-11", days: 10, places, landGrid: grid, playerCountry: "Albion" });
  assert.deepEqual(quiet.periodBlockades, []);
  assert.equal(quiet.countryStats, undefined);
  assert.equal(quiet.blockades, undefined, "nothing changed, so no blockades are written");
  const lifted = runArmyBlockade({ ...home, blockades: [{ country: "Teutonia", by: ["Albion"], pressure: 0.8, covered: 1, days: 5, since: "1900-01-01" }] }, { fromDate: "1900-01-01", toDate: "1900-01-11", days: 10, places, landGrid: grid, playerCountry: "Albion" });
  assert.deepEqual(lifted.blockades, [], "a blockade lifted is dropped");
});

test("a country nobody plays with the stronger navy sends its fleet to blockade", () => {
  const world = worldOn({ units: [], naviesRaised: [] });
  const run = runArmyBlockade(world, { fromDate: "1900-01-01", toDate: "1900-01-21", days: 20, places, landGrid: grid, playerCountry: "" });
  const albionFleet = run.units.find((unit) => unit.ownerCode === "Albion");
  assert.equal(albionFleet.posture, "blockade", "the stronger navy blockades");
  assert.ok(run.blockades.some((entry) => entry.country === "Teutonia" && entry.by.includes("Albion")), "Teutonia is blockaded");
  const teutoniaFleet = run.units.find((unit) => unit.ownerCode === "Teutonia");
  assert.notEqual(teutoniaFleet.posture, "blockade", "the weaker navy does not try to blockade");
});

test("in an army turn a blockade takes GDP from the enemy and wears its armies down", () => {
  const base = {
    wars: [WAR],
    warSettings: { warfare: "army" },
    regionOwnershipOverrides: { REG_A: "Albion", REG_T: "Teutonia" },
    countryStats: worldOn().countryStats,
    naviesRaised: NO_TEUTONIA_NAVY,
    armyBattles: [], armyOccupations: [], armySieges: [],
    units: [{ id: "fleet-a", name: "Grand Fleet", type: "naval", ownerCode: "Albion", strength: 90, posture: "blockade", status: "idle", ...at(29) }],
    armies: [
      { id: "a-1", name: "1st Albion Army", owner: "Albion", order: "hold", quality: 65, divisions: [{ id: "a", type: "infantry", men: 12000 }], ...at(20) },
      { id: "t-1", name: "1st Teutonia Army", owner: "Teutonia", order: "hold", quality: 60, divisions: [{ id: "t", type: "infantry", men: 12000 }], ...at(35) },
    ],
    markers: [], unitsExtra: null,
  };
  const before = { ...base, armies: base.armies.map((army) => ({ ...army })) };
  const after = runArmyTurn(base, { fromDate: "1900-01-01", toDate: "1900-01-16", places, landGrid: grid, rng: () => 0.5, playerCountry: "Albion" });
  assert.equal(after.blockades.length, 1);
  assert.equal(after.blockades[0].country, "Teutonia");
  assert.ok(after.blockades[0].days === 15, `days ${after.blockades[0].days}`);
  assert.ok(after.countryStats.Teutonia.economy.gdp < before.countryStats.Teutonia.economy.gdp, "Teutonia's GDP fell");
  assert.ok(after.countryStats.Teutonia.economy.budgetBalance < -5, "Teutonia's budget balance fell");
  assert.equal(after.countryStats.Albion.economy.gdp, before.countryStats.Albion.economy.gdp, "Albion's GDP is unchanged");
  const teutoniaArmy = after.armies.find((army) => army.id === "t-1");
  assert.ok(armyMen(teutoniaArmy) < 12000, `the blockaded army lost men (${armyMen(teutoniaArmy)})`);
  assert.ok((after.warWeariness ?? []).some((entry) => entry.country === "Teutonia" && entry.value > 0), "Teutonia's weariness rose");
  const albionArmy = after.armies.find((army) => army.id === "a-1");
  assert.equal(armyMen(albionArmy), 12000, "the blockader's army is unaffected");
  const events = armyTurnEvents(before, after, { date: "1900-01-16", playerCountry: "Albion" });
  const laid = events.find((event) => String(event.id).startsWith("army-blockade-"));
  assert.ok(laid, "a blockade event joins the turn's events");
  assert.equal(laid.title, "Albion blockades Teutonia");
  assert.equal(laid.playerRelated, true);
  assert.ok(laid.description.includes("blockaded by Albion"));
});
