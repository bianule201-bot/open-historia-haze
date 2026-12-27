/*! Open Historia — the named armies' period told to the story before it is written: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/AI/armyForecast.test.js
import test from "node:test";
import assert from "node:assert/strict";

import { armyForecastBlock, forecastArmyPeriod } from "./armyForecast.js";

const places = [
  { id: "REG_PRUSSIA", name: "Brandenburg", country: "Prussia", lng: 13.4, lat: 52.5 },
  { id: "REG_FRANCE", name: "Île-de-France", country: "France", lng: 2.35, lat: 48.85 },
];
const world = {
  wars: [{ id: "war-1", status: "active", sideA: ["Prussia"], sideB: ["France"] }],
  warSettings: { warfare: "army" },
  armies: [
    { id: "p-1", name: "1st Prussia Army", owner: "Prussia", lng: 8, lat: 49.5, divisions: [{ id: "p", type: "infantry", men: 12000 }], quality: 70 },
    { id: "f-1", name: "1st France Army", owner: "France", lng: 8.6, lat: 49.5, divisions: [{ id: "f", type: "infantry", men: 9000 }], quality: 60 },
  ],
  armyBattles: [],
  armyOccupations: [],
  armySieges: [],
  regionOwnershipOverrides: { REG_PRUSSIA: "Prussia", REG_FRANCE: "France" },
  countryStats: {
    Prussia: { population: { total: 20e6 }, military: { quality: 70, technology: 60, spending: 55, land: 70 } },
    France: { population: { total: 35e6 }, military: { quality: 60, technology: 60, spending: 60, land: 80 } },
  },
  units: [],
  markers: [],
};

test("the period is fought before the story and the battle is told in the block", () => {
  const forecast = forecastArmyPeriod({
    world,
    game: { gameDate: "1900-01-01", gameId: "g", round: 3, country: "Prussia" },
    campaignId: "g",
    places,
    toDate: "1900-01-10",
  });
  assert.ok(forecast);
  assert.equal(forecast.fromDate, "1900-01-01");
  assert.equal(forecast.toDate, "1900-01-10");
  const battles = forecast.events.filter((event) => event.battleId);
  assert.equal(battles.length, 1, "the two armies meet and fight");
  assert.match(forecast.block, /^\[Armies — what the game's own armies did this period\]/);
  assert.ok(forecast.block.includes(battles[0].title), "the block names the battle the game fought");
  assert.ok(forecast.block.includes(battles[0].date));
  assert.match(forecast.block, /Do not write any other battle/);
});

test("nothing is foreseen in another war style, on a skip of no whole day, or with no event", () => {
  assert.equal(forecastArmyPeriod({ world: { ...world, warSettings: { warfare: "front" } }, game: { gameDate: "1900-01-01" }, toDate: "1900-01-10", places }), null);
  assert.equal(forecastArmyPeriod({ world, game: { gameDate: "1900-01-01" }, toDate: "1900-01-01", places }), null);
  assert.equal(armyForecastBlock(null), "");
  assert.equal(armyForecastBlock({ events: [] }), "");
});
