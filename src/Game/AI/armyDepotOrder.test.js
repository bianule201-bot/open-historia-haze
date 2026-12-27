/*! Open Historia — the player's depot call-up and stop orders: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/AI/armyDepotOrder.test.js
import test from "node:test";
import assert from "node:assert/strict";

import { armyDepotPointsFor, cancelArmyDepot, orderArmyDepot, runArmyTurn } from "./armyTurn.js";
import { normalizeArmyDepots, depotProgress, depotDaysLeft } from "../../runtime/armyDepots.js";

const fixedRng = (value = 0.5) => () => value;
const places = [
  { id: "REG_PRUSSIA", name: "Brandenburg", country: "Prussia", lng: 13.4, lat: 52.5 },
  { id: "REG_RHINE", name: "Rhineland", country: "Prussia", lng: 7, lat: 50 },
  { id: "REG_FRANCE", name: "Île-de-France", country: "France", lng: 2.35, lat: 48.85 },
];
const world = (extra = {}) => ({
  wars: [{ id: "war-1", status: "active", sideA: ["Prussia"], sideB: ["France"] }],
  warSettings: { warfare: "army" },
  armies: [],
  armyDepots: [],
  armyBattles: [],
  armyOccupations: [],
  armySieges: [],
  regionOwnershipOverrides: { REG_PRUSSIA: "Prussia", REG_RHINE: "Prussia", REG_FRANCE: "France" },
  countryStats: {
    Prussia: { population: { total: 5e6 }, military: { quality: 70, technology: 60, spending: 55, land: 70 } },
    France: { population: { total: 5e6 }, military: { quality: 60, technology: 60, spending: 60, land: 80 } },
  },
  units: [],
  markers: [],
  ...extra,
});

test("depot places start at the country's home and are spread over its own land", () => {
  const points = armyDepotPointsFor(world(), "Prussia", places, 4);
  assert.ok(points.length >= 1);
  assert.equal(points[0].regionName, "Brandenburg");
  for (const point of points) {
    assert.ok(["Brandenburg", "Rhineland"].includes(point.regionName), `a depot on ${point.regionName}`);
  }
});

test("the player can call men up at a depot on own land, and stop it before it fills", () => {
  const start = world();
  const ordered = orderArmyDepot(start, { country: "Prussia", mode: "half", lng: 13.4, lat: 52.5, regionId: "REG_PRUSSIA", places, date: "1866-07-01" });
  assert.equal(ordered.ok, true, ordered.error);
  assert.ok(ordered.depot.men >= 2000);
  assert.equal(ordered.depot.pool, 0);
  assert.equal(start.armyDepots.length, 0, "the old world is not changed");
  assert.equal(depotProgress(ordered.depot), 0);
  assert.ok(depotDaysLeft(ordered.depot, 0.03) > 0);
  // Enemy land is refused.
  const enemy = orderArmyDepot(start, { country: "Prussia", mode: "half", lng: 2.35, lat: 48.85, regionId: "REG_FRANCE", places, date: "1866-07-01" });
  assert.equal(enemy.ok, false);
  assert.match(enemy.error, /own land/);
  // Calling up a full corps asks for more men than the quick reserve call-up.
  const full = orderArmyDepot(start, { country: "Prussia", mode: "full", lng: 13.4, lat: 52.5, regionId: "REG_PRUSSIA", places, date: "1866-07-01" });
  const reserves = orderArmyDepot(start, { country: "Prussia", mode: "reserves", lng: 13.4, lat: 52.5, regionId: "REG_PRUSSIA", places, date: "1866-07-01" });
  assert.ok(full.depot.men > reserves.depot.men, "a full corps is bigger than a reserve call-up");
  // Stopping the depot gives the men back to the reserve.
  const stopped = cancelArmyDepot(ordered.world, { country: "Prussia", depotId: ordered.depot.id });
  assert.equal(normalizeArmyDepots(stopped.armyDepots).length, 0);
  const again = orderArmyDepot(stopped, { country: "Prussia", mode: "half", lng: 13.4, lat: 52.5, regionId: "REG_PRUSSIA", places, date: "1866-07-01" });
  assert.equal(again.ok, true);
  assert.equal(again.depot.men, ordered.depot.men, "the reserve is whole again after a stop");
});

test("a player's depot gathers over turns and forms a corps at the depot's place", () => {
  // Only Prussian places here, so no French corps forms and no battle cuts the
  // new corps' numbers before the check.
  const prussianPlaces = places.filter((entry) => entry.country === "Prussia");
  const ordered = orderArmyDepot(world(), { country: "Prussia", mode: "half", lng: 13.4, lat: 52.5, regionId: "REG_PRUSSIA", places: prussianPlaces, date: "1866-07-01" });
  assert.equal(ordered.ok, true);
  const base = world({ armyDepots: [ordered.depot] });
  const early = runArmyTurn(base, { fromDate: "1866-07-01", toDate: "1866-07-03", places: prussianPlaces, rng: fixedRng(0.5) });
  const growing = (early.armyDepots ?? []).find((entry) => entry.id === ordered.depot.id);
  assert.ok(growing, "the depot is still filling");
  assert.ok(growing.pool > 0 && growing.pool < growing.men);
  assert.equal(early.armies.some((army) => army.owner === "Prussia"), false, "no Prussian corps yet");
  const later = runArmyTurn(early, { fromDate: "1866-07-03", toDate: "1866-07-25", places: prussianPlaces, rng: fixedRng(0.5) });
  const prussian = later.armies.find((army) => army.owner === "Prussia");
  assert.ok(prussian, "the depot formed a corps");
  assert.equal(prussian.authorizedMen, ordered.depot.men);
  // The corps began at its depot on the day the depot filled, then marched.
  assert.match(prussian.created, /^1866-07-/);
  assert.ok(prussian.created >= "1866-07-08" && prussian.created <= "1866-07-20", `formed on ${prussian.created}`);
});
