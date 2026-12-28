/*! Open Historia — Battle System: occupation economy tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/battleSystem/economy.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { BATTLE_SYSTEM_SETTINGS as S } from "./settings.js";
import { buildRegionGraph } from "./graph.js";
import { economyForOwner, upkeepSummary } from "./economy.js";

const square = (id, col, lat, owner, extra = {}) => ({
  type: "Feature",
  properties: { id, name: id, owner, typeId: "land", ...extra },
  geometry: {
    type: "Polygon",
    coordinates: [[[10 + col, lat], [11 + col, lat], [11 + col, lat + 1], [10 + col, lat + 1], [10 + col, lat]]],
  },
});

const map = (extra = {}) => ({
  type: "FeatureCollection",
  features: [
    ...Array.from({ length: 4 }, (_, col) => square(`F${col + 1}`, col, 50, "France", extra[`F${col + 1}`] ?? {})),
    ...Array.from({ length: 5 }, (_, col) => square(`A${col + 1}`, col, 49, "Austria", extra[`A${col + 1}`] ?? {})),
  ],
});

const world = {
  countryStats: {
    France: { population: { total: 4000000 }, economy: { gdp: 6000000000 } },
    Austria: { population: { total: 4000000 }, economy: { gdp: 12000000000 } },
  },
};

const occupied = (extra = {}) => ({
  occupations: [{
    regionId: "A5", legalOwner: "Austria", occupier: "France", kind: "openTown",
    sinceDate: "1740-05-01", progressDays: 3, completed: true, completedDate: "1740-05-03",
    ...extra,
  }],
});

test("a completed occupation moves the region's income and recruits by the configured shares", () => {
  const state = occupied();
  const graph = buildRegionGraph(map());
  const austria = economyForOwner(world, state, "Austria", { graph });
  assert.equal(austria.baseMonthlyIncome, 1000000000);
  assert.equal(austria.basePopulation, 4000000);
  assert.equal(austria.monthlyIncome, 800000000, "the owner loses the whole region with the configured zero income share");
  assert.equal(austria.population, 3200000, "the owner gets no recruits from the occupied region");
  assert.equal(austria.lostIncome, 200000000);
  assert.equal(austria.lostRecruits, 800000);
  assert.equal(austria.incomeShare, 0.8);
  assert.equal(austria.recruitShare, 0.8);

  const france = economyForOwner(world, state, "France", { graph });
  assert.equal(france.baseMonthlyIncome, 500000000);
  assert.equal(france.gainedIncome, 100000000, "the occupier gets its half of the region's income");
  assert.equal(france.monthlyIncome, 600000000);
  assert.equal(france.gainedRecruits, 0, "the occupier gets no soldiers from the occupied region");
  assert.equal(france.population, 4000000, "the occupier's own recruits are unchanged");
  assert.deepEqual(france.occupiedRegions, ["A5"]);
});

test("a configured owner income share and region population weights are honoured", () => {
  const graph = buildRegionGraph(map({ A1: { population: 600 }, A2: { population: 100 }, A3: { population: 100 }, A4: { population: 100 }, A5: { population: 100 } }));
  const state = occupied();
  const austria = economyForOwner(world, state, "Austria", {
    graph,
    settings: { supply: { ownerIncomeShare: 0.25, occupierIncomeShare: 0.5 } },
  });
  const regionIncome = 1000000000 * 0.1;
  assert.equal(austria.monthlyIncome, 1000000000 - regionIncome + regionIncome * 0.25);
  assert.equal(austria.population, 3600000, "still no recruits from the occupied region");
  assert.equal(austria.lostRecruits, 400000);

  // The big region takes the larger share of the country's economy.
  const weighted = occupied({ regionId: "A1" });
  const big = economyForOwner(world, weighted, "Austria", { graph });
  assert.equal(big.monthlyIncome, 400000000, "A1 carries six tenths of the income");
  assert.equal(big.population, 1600000);
  const france = economyForOwner(world, weighted, "France", { graph });
  assert.equal(france.gainedIncome, 300000000, "the occupier's share follows the same region weight");
});

test("an unfinished occupation leaves income and recruits with the legal owner", () => {
  const state = occupied({ completed: false, completedDate: "", progressDays: 1 });
  const austria = economyForOwner(world, state, "Austria", { graph: buildRegionGraph(map()) });
  assert.equal(austria.monthlyIncome, 1000000000);
  assert.equal(austria.population, 4000000);
  assert.equal(austria.lostIncome, 0);
  assert.equal(austria.lostRecruits, 0);
  const france = economyForOwner(world, state, "France", { graph: buildRegionGraph(map()) });
  assert.equal(france.monthlyIncome, 500000000);
  assert.equal(france.gainedIncome, 0);
});

test("upkeep and the money limit read monthly income and live armies", () => {
  const state = {
    ...occupied(),
    armies: [{
      id: "fr-1", owner: "France", locationId: "F1", status: "ready", supply: "fed",
      men: { infantry: 100000, cavalry: 0, artillery: 0 },
    }],
  };
  const summary = upkeepSummary(world, state, "France", { graph: buildRegionGraph(map()) });
  assert.equal(summary.economy.monthlyIncome, 600000000);
  assert.equal(summary.existingMen, 100000);
  assert.equal(summary.dailyUpkeepShare, 100 * S.money.dailyUpkeepPerThousand.infantry);
  assert.equal(summary.dailyUpkeep, Math.round(100 * S.money.dailyUpkeepPerThousand.infantry * 600000000 * 100) / 100);
  assert.ok(summary.moneyLimit > summary.existingMen);
  const noIncome = upkeepSummary({ ...world, countryStats: {} }, state, "France");
  assert.equal(noIncome.economy.monthlyIncome, 0);
  assert.equal(noIncome.moneyLimit, noIncome.existingMen, "with no known income no new men can be paid for");
});

test("a built-in game with no country sheet gets people from the map and income from its era", () => {
  const cityMap = buildRegionGraph(map(), {
    cities: {
      type: "FeatureCollection",
      features: [{ type: "Feature", properties: { city: "Paris", population: 4000000, capital: "primary" }, geometry: { type: "Point", coordinates: [10.5, 50.5] } }],
    },
  });
  const state = { occupations: [] };
  const gunpowder = economyForOwner({}, state, "France", { graph: cityMap, date: "1740-05-01" });
  assert.equal(gunpowder.basePopulation, 4000000, "map city populations give the country its people");
  assert.equal(gunpowder.monthlyIncome, Math.round((4000000 * S.era.eras[1].gdpPerCapita / 12) * 100) / 100);
  const modern = economyForOwner({}, state, "France", { graph: cityMap, date: "2000-05-01" });
  assert.ok(modern.monthlyIncome > gunpowder.monthlyIncome, "a later era pays more per head");

  const distant = { polityOverrides: { Belgium: { population: 5000000 } }, warSettings: { era: 2 } };
  const chosenEra = economyForOwner(distant, state, "Belgium", { date: "1740-01-01" });
  assert.equal(chosenEra.basePopulation, 5000000);
  assert.equal(chosenEra.monthlyIncome, Math.round((5000000 * S.era.eras[2].gdpPerCapita / 12) * 100) / 100, "the scenario Era setting overrides the date");
});
