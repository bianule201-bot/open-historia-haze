/*! Open Historia — the "army" war style's turn: raise, march, meet and fight: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/AI/armyTurn.test.js
import test from "node:test";
import assert from "node:assert/strict";

import {
  ARMY_ERAS,
  ARMY_MEETING_KM,
  ARMY_REFORM_BOOST_MOST,
  armiesPromptBlock,
  armyTurnEvents,
  withoutArmyStoryDuplicates,
  armyLimitsFor,
  armyReformFactor,
  armyTurnRng,
  distanceKm,
  divisionsFor,
  fieldForceFor,
  homeOf,
  landSizeFactor,
  landSizeOf,
  confinedRetreatPoint,
  manpowerStateFor,
  moveToward,
  musterDailyShareFor,
  retreatCountriesOf,
  retreatPoint,
  runArmyTurn,
  warSidesOf,
} from "./armyTurn.js";
import { MUSTER_DAILY_SHARE, MUSTER_START_SHARE, armyMen, armyMuster, armyMusterReport, normalizeArmies } from "../../runtime/armies.js";
import { isLand, landGridFrom } from "../../runtime/armyLand.js";

const fixedRng = (value = 0.5) => () => value;

const places = [
  { id: "REG_PRUSSIA", name: "Brandenburg", country: "Prussia", lng: 13.4, lat: 52.5 },
  { id: "REG_FRANCE", name: "Île-de-France", country: "France", lng: 2.35, lat: 48.85 },
  { id: "REG_BOHEMIA", name: "Bohemia", country: "Austria", lng: 15.0, lat: 50.0 },
];

const warWorld = (extra = {}) => ({
  wars: [{ id: "war-1", status: "active", sideA: ["Prussia"], sideB: ["France"] }],
  warSettings: { warfare: "army" },
  armies: [],
  armyBattles: [],
  regionOwnershipOverrides: { REG_PRUSSIA: "Prussia", REG_FRANCE: "France" },
  countryStats: {
    Prussia: { population: { total: 20e6 }, military: { quality: 70, technology: 60, spending: 55, land: 70 } },
    France: { population: { total: 35e6 }, military: { quality: 60, technology: 60, spending: 60, land: 80 } },
  },
  polityOverrides: {},
  units: [],
  markers: [],
  ...extra,
});

test("a country's home is land it holds now, not stock land an enemy has taken", () => {
  const catalog = [
    { id: "REG_ALSACE", name: "Alsace", country: "France", countryCode: "FRA", lng: 7.5, lat: 48.5 },
    { id: "REG_SAAR", name: "Saarland", country: "Germany", countryCode: "DEU", lng: 7.0, lat: 49.3 },
  ];
  // Alsace is stock France but Prussia holds it now; Saarland is stock Germany
  // but France holds it now. Both countries form on the land they hold.
  const world = warWorld({
    regionOwnershipOverrides: { REG_ALSACE: "Prussia", REG_SAAR: "France" },
  });
  assert.equal(homeOf(world, "France", catalog).regionName, "Saarland");
  assert.equal(homeOf(world, "Prussia", catalog).regionName, "Alsace");
  // France still owns Alsace in law while Prussia occupies it, so Prussia's
  // army does not form there.
  const occupied = warWorld({
    regionOwnershipOverrides: { REG_ALSACE: "Prussia" },
    regionSovereigntyOverrides: { REG_ALSACE: "France" },
  });
  assert.equal(homeOf(occupied, "Prussia", catalog), null);
});

const occupiedCatalog = [
  { id: "REG_ALSACE", name: "Alsace", country: "France", countryCode: "FRA", lng: 7.5, lat: 48.5 },
  { id: "REG_NORMANDY", name: "Normandy", country: "France", countryCode: "FRA", lng: -0.1, lat: 49.2 },
  { id: "REG_BRANDENBURG", name: "Brandenburg", country: "Germany", countryCode: "DEU", lng: 13.4, lat: 52.5 },
];

test("a war raises each side's armies on its own land, never on land the enemy holds", () => {
  const world = warWorld({
    places: occupiedCatalog,
    regionOwnershipOverrides: { REG_ALSACE: "Prussia", REG_NORMANDY: "France", REG_BRANDENBURG: "Prussia" },
    regionSovereigntyOverrides: { REG_ALSACE: "France" },
  });
  const after = runArmyTurn(world, { fromDate: "1866-07-01", toDate: "1866-07-02", places: occupiedCatalog, rng: fixedRng(0.5) });
  const french = after.armies.filter((army) => army.owner === "France");
  const prussian = after.armies.filter((army) => army.owner === "Prussia");
  assert.ok(french.length >= 1 && prussian.length >= 1, "both sides raised armies");
  const near = (point) => {
    let best = null;
    let bestKm = Infinity;
    for (const entry of occupiedCatalog) {
      const km = distanceKm(point, { lng: entry.lng, lat: entry.lat });
      if (km < bestKm) { bestKm = km; best = entry; }
    }
    return best;
  };
  for (const army of french) assert.equal(near(army).name, "Normandy", `${army.name} formed on ${near(army).name}`);
  for (const army of prussian) assert.equal(near(army).name, "Brandenburg", `${army.name} formed on ${near(army).name}`);
});

test("distance and movement: a step along the way, never past the target", () => {
  const a = { lng: 0, lat: 0 };
  const b = { lng: 1, lat: 0 };
  const d = distanceKm(a, b);
  assert.ok(d > 100 && d < 120);
  const half = moveToward(a, b, d / 2);
  assert.ok(Math.abs(half.lng - 0.5) < 0.01 && Math.abs(half.lat) < 0.001);
  assert.deepEqual(moveToward(a, b, d * 2), b);
});

test("war sides list each country and its enemies", () => {
  const sides = warSidesOf(warWorld());
  assert.deepEqual([...sides.keys()].sort(), ["france", "prussia"]);
  assert.ok(sides.get("prussia").enemies.has("france"));
  assert.ok(sides.get("france").enemies.has("prussia"));
  assert.equal(sides.get("prussia").enemyNames.get("france"), "France");
  // A ceasefire or an ended war raises nobody.
  assert.equal(warSidesOf(warWorld({ wars: [{ status: "ceasefire", sideA: ["Prussia"], sideB: ["France"] }] })).size, 0);
});

test("a country's home is found from owned ground, else its own unit", () => {
  const world = warWorld();
  assert.equal(homeOf(world, "Prussia", places).regionName, "Brandenburg");
  assert.equal(homeOf(world, "Nowhere", places), null);
  // No catalog: its own unit gives the place.
  const unitOnly = warWorld({ units: [{ ownerCode: "Prussia", lng: 13, lat: 52 }], regionOwnershipOverrides: {} });
  assert.deepEqual(homeOf(unitOnly, "Prussia", []), { lng: 13, lat: 52, regionId: "", regionName: "" });
});

test("a country's home is its own land, not an overseas territory listed first", () => {
  const catalog = [
    { id: "NCL.1_1", name: "New Caledonia", country: "New Caledonia", countryCode: "NCL", lng: 165.5, lat: -21.3 },
    { id: "FRA.1_1", name: "Île-de-France", country: "France", lng: 2.35, lat: 48.85 },
  ];
  // New Caledonia is listed first in the overrides; France's home is still France.
  const world = warWorld({ regionOwnershipOverrides: { "NCL.1_1": "France", "FRA.1_1": "France" } });
  assert.equal(homeOf(world, "France", catalog).regionName, "Île-de-France");
});

test("a country's home is its main land, not an overseas region that sorts first", () => {
  const catalog = [
    { id: "MYT.1_1", name: "Acoua", country: "France", countryCode: "MYT", lng: 45.08, lat: -12.72 },
    { id: "FRA.1_1", name: "Auvergne-Rhône-Alpes", country: "France", countryCode: "FRA", lng: 4.5, lat: 45.5 },
    { id: "FRA.2_1", name: "Centre-Val de Loire", country: "France", countryCode: "FRA", lng: 1.7, lat: 47.5 },
    { id: "FRA.3_1", name: "Île-de-France", country: "France", countryCode: "FRA", lng: 2.35, lat: 48.85 },
  ];
  // Acoua (Mayotte) sorts first; France's armies still form in France, near its middle.
  assert.equal(homeOf(warWorld(), "France", catalog).regionName, "Centre-Val de Loire");
});

test("field force comes from the country's people, share who can fight and quality", () => {
  const world = warWorld();
  const prussia = fieldForceFor(world, "Prussia");
  const france = fieldForceFor(world, "France");
  assert.ok(prussia.men >= 4000 && prussia.men <= prussia.fitMen, "a country fields only part of its men fit to fight");
  assert.ok(prussia.potential > 0 && prussia.potential <= 100);
  assert.ok(france.men > prussia.men, "the country of more people fields more men");
  assert.equal(prussia.quality, 70);
  assert.equal(france.quality, 60);
  // A country nobody rated gets the fallback force, with the middle quality.
  const unknown = fieldForceFor(world, "Nowhere");
  assert.equal(unknown.men, 12000);
  assert.equal(unknown.quality, 50);
});

test("divisions are mostly foot with horse and guns; empty of any without men", () => {
  const [division] = [divisionsFor(10000)];
  assert.deepEqual(division.map((entry) => entry.type), ["infantry", "cavalry", "artillery"]);
  const total = divisionsFor(10000).reduce((sum, entry) => sum + entry.men, 0);
  assert.equal(total, 10000);
  assert.equal(divisionsFor(0).length, 0);
  // A tiny force keeps only divisions that have men, each at least one man.
  assert.ok(divisionsFor(2).every((entry) => entry.men > 0));
  assert.equal(divisionsFor(2).reduce((sum, entry) => sum + entry.men, 0), 2);
});

test("the army style does nothing to a world fought by fronts or swarms", () => {
  const world = warWorld({ warSettings: { warfare: "front" } });
  const after = runArmyTurn(world, { fromDate: "1866-07-01", toDate: "1866-07-08", places, rng: fixedRng() });
  assert.equal(after.armies.length, 0);
  assert.equal(after.armyBattles.length, 0);
  assert.equal(after, world);
});

test("a war raises armies for both sides, formed from each country's strength", () => {
  const world = warWorld();
  const after = runArmyTurn(world, { fromDate: "1866-07-01", toDate: "1866-07-08", places, rng: fixedRng(0.5) });
  const prussian = after.armies.filter((army) => army.owner === "Prussia");
  const french = after.armies.filter((army) => army.owner === "France");
  assert.ok(prussian.length >= 1, "Prussia raised an army");
  assert.ok(french.length >= 1, "France raised an army");
  assert.match(prussian[0].name, /^1st Prussia Army$/);
  assert.ok(prussian[0].commander.length > 0);
  assert.match(prussian[0].objective, /France/);
  assert.ok(prussian[0].divisions.length >= 2);
  assert.equal(prussian[0].quality, 70);
  assert.ok(armyMen(prussian[0]) >= 2000);
  assert.ok(prussian[0].lng >= -180 && prussian[0].lng <= 180);
  assert.ok(prussian[0].lat >= -90 && prussian[0].lat <= 90);
  // A later turn does not make a second 1st army of the same name.
  const later = runArmyTurn(after, { fromDate: "1866-07-08", toDate: "1866-07-15", places, rng: fixedRng(0.5) });
  const names = later.armies.map((army) => army.name);
  assert.equal(new Set(names).size, names.length);
});

test("two enemy armies that meet fight a battle, kept with its name and losses", () => {
  // Two armies already close, so one period's march brings them together.
  const world = warWorld({
    armies: [
      { id: "p-1", name: "1st Prussia Army", owner: "Prussia", commander: "General von Stein", objective: "Seek the enemy", lng: 7, lat: 50, divisions: [{ id: "p-inf", type: "infantry", men: 12000 }, { id: "p-cav", type: "cavalry", men: 3000 }], quality: 70 },
      { id: "f-1", name: "1st France Army", owner: "France", commander: "General Moreau", objective: "Seek the enemy", lng: 7.5, lat: 50, divisions: [{ id: "f-inf", type: "infantry", men: 9000 }, { id: "f-cav", type: "cavalry", men: 2000 }], quality: 60 },
    ],
  });
  const after = runArmyTurn(world, { fromDate: "1866-07-01", toDate: "1866-07-08", places, rng: fixedRng(0.5) });
  assert.ok(after.armyBattles.length >= 1, "a battle was fought");
  const battle = after.armyBattles[0];
  assert.match(battle.name, /^Battle of /);
  assert.equal(battle.date, "1866-07-02", "the battle is dated the day it was fought, not the skip's end");
  assert.ok(battle.sides.attacker.divisions.length >= 2);
  assert.equal(battle.sides.attacker.divisions.reduce((sum, entry) => sum + entry.menLost, 0), battle.sides.attacker.menLost);
  assert.equal(battle.sides.defender.divisions.reduce((sum, entry) => sum + entry.menLost, 0), battle.sides.defender.menLost);
  assert.ok(battle.totalMenLost > 0);
  // Losses were taken off the armies that survived; a routed or destroyed army
  // is reflected in what is left.
  for (const army of after.armies) {
    if (army.id === "p-1") assert.ok(armyMen(army) <= 15000);
    if (army.id === "f-1") assert.ok(armyMen(army) <= 11000);
  }
  // Each army keeps its own enemy in its objective after a battle (France's
  // army seeks Prussia, not France).
  const franceAfter = after.armies.find((army) => army.id === "f-1");
  if (franceAfter) assert.doesNotMatch(franceAfter.objective, /France/);
  // A battle keeps its id unique when the same day is run again.
  const again = runArmyTurn({ ...world, armyBattles: after.armyBattles }, { fromDate: "1866-07-01", toDate: "1866-07-08", places, rng: fixedRng(0.5) });
  assert.equal(new Set(again.armyBattles.map((entry) => entry.id)).size, again.armyBattles.length);
});

test("an army with no enemy army in reach marches toward the enemy's home", () => {
  const world = warWorld({
    armies: [
      { id: "p-1", name: "1st Prussia Army", owner: "Prussia", lng: 13.4, lat: 52.5, divisions: [{ id: "p-inf", type: "infantry", men: 12000 }], status: "ready" },
    ],
  });
  const before = world.armies[0];
  const after = runArmyTurn(world, { fromDate: "1866-07-01", toDate: "1866-07-08", places, rng: fixedRng(0.5) });
  const moved = after.armies.find((army) => army.id === "p-1");
  const home = { lng: 2.35, lat: 48.85 };
  assert.ok(distanceKm({ lng: moved.lng, lat: moved.lat }, home) < distanceKm({ lng: before.lng, lat: before.lat }, home), "the army moved toward France");
  assert.equal(after.armyBattles.length, 0, "no battle without an enemy army");
  // The army also reinforced to what Prussia's strength allows.
  assert.ok(after.armies.length >= 2);
});

test("a world with no war is left as it is", () => {
  const world = warWorld({ wars: [] });
  const after = runArmyTurn(world, { fromDate: "1866-07-01", toDate: "1866-07-08", places, rng: fixedRng(0.5) });
  assert.equal(after.armies.length, 0);
  const kept = normalizeArmies(after.armies);
  assert.deepEqual(kept, []);
});

test("a player's orders steer the army: hold stays, advance heads there, retreat falls back", () => {
  const own = (order, extra = {}) => ({
    id: "p-1", name: "1st Prussia Army", owner: "Prussia", lng: 7, lat: 50,
    divisions: [{ id: "p-inf", type: "infantry", men: 12000 }], quality: 70, order, ...extra,
  });
  const enemy = { id: "f-1", name: "1st France Army", owner: "France", lng: 2, lat: 48, divisions: [{ id: "f-inf", type: "infantry", men: 9000 }], quality: 60 };
  const run = (army) => runArmyTurn(warWorld({ armies: [army, enemy] }), { fromDate: "1866-07-01", toDate: "1866-07-02", places, rng: fixedRng(0.5) });

  const held = run(own("hold")).armies.find((army) => army.id === "p-1");
  assert.equal(held.lng, 7);
  assert.equal(held.lat, 50);
  assert.equal(held.order, "hold");

  const dug = run(own("dig")).armies.find((army) => army.id === "p-1");
  assert.equal(dug.lng, 7);
  assert.equal(dug.lat, 50);
  assert.equal(dug.order, "dig");

  const advanced = run(own("advance", { orderTarget: { lng: 8, lat: 50 } })).armies.find((army) => army.id === "p-1");
  assert.ok(advanced.lng > 7.05, "the army moved east toward the chosen spot");
  assert.ok(Math.abs(advanced.lat - 50) < 0.01);

  const retreated = run(own("retreat")).armies.find((army) => army.id === "p-1");
  assert.ok(retreated.lng > 7.05, "the army fell back away from the enemy in the west");
  assert.ok(retreated.marchTo && distanceKm(retreated, retreated.marchTo) > 0, "its arrow points where it falls back to");
});

test("a routed army falls back away from the enemy armies, even with a hold order, and its arrow shows where it goes", () => {
  const worldFor = (extra) => warWorld({
    armies: [
      { id: "p-1", name: "1st Prussia Army", owner: "Prussia", lng: 7, lat: 50, divisions: [{ id: "p-inf", type: "infantry", men: 12000 }], quality: 70, status: "routed", ...extra },
      { id: "f-1", name: "1st France Army", owner: "France", lng: 2, lat: 48, divisions: [{ id: "f-inf", type: "infantry", men: 9000 }], quality: 60, order: "hold" },
    ],
  });
  for (const extra of [{}, { order: "hold" }, { order: "dig" }]) {
    const after = runArmyTurn(worldFor(extra), { fromDate: "1866-07-01", toDate: "1866-07-02", places, rng: fixedRng(0.5) });
    const routed = after.armies.find((army) => army.id === "p-1");
    assert.equal(routed.status, "routed");
    assert.ok(routed.lng > 7.05, "the routed army fell back east, away from the enemy in the west");
    assert.ok(distanceKm(routed, { lng: 2, lat: 48 }) > distanceKm({ lng: 7, lat: 50 }, { lng: 2, lat: 48 }), "it moved farther from the enemy");
    assert.ok(routed.marchTo && distanceKm(routed, routed.marchTo) > 0, "its arrow is not stagnant");
    assert.ok(routed.marchTo.lng > routed.lng, "the arrow points the way the block moves");
  }
  // The fall-back point lies away from the enemy armies, on the far side of the army.
  const away = retreatPoint({ lng: 7, lat: 50 }, [{ lng: 2, lat: 48 }, { lng: 2, lat: 52 }], 100);
  assert.ok(distanceKm(away, { lng: 2, lat: 48 }) > distanceKm({ lng: 7, lat: 50 }, { lng: 2, lat: 48 }), "away from the first enemy in the west");
  assert.ok(distanceKm(away, { lng: 2, lat: 52 }) > distanceKm({ lng: 7, lat: 50 }, { lng: 2, lat: 52 }), "away from the second enemy in the west");
  assert.ok(Math.abs(distanceKm({ lng: 7, lat: 50 }, away) - 100) < 1);
});

test("a routed army falls back out of the fight instead of fighting again at once", () => {
  // Both sides of the fall-back are Prussia's ground here, so the way away from the enemy is open.
  const nearPlaces = [
    { id: "REG_PRUSSIA", name: "Brandenburg", country: "Prussia", lng: 7, lat: 50 },
    { id: "REG_FRANCE", name: "Île-de-France", country: "France", lng: 8.4, lat: 50 },
    { id: "REG_BOHEMIA", name: "Bohemia", country: "Austria", lng: 15, lat: 50 },
  ];
  const small = {
    Prussia: { population: { total: 5e6 }, military: { quality: 70, technology: 60, spending: 55, land: 70 } },
    France: { population: { total: 5e6 }, military: { quality: 60, technology: 60, spending: 60, land: 80 } },
  };
  const world = warWorld({
    countryStats: small,
    regionOwnershipOverrides: { REG_PRUSSIA: "Prussia", REG_FRANCE: "France" },
    armies: [
      { id: "p-1", name: "1st Prussia Army", owner: "Prussia", lng: 7, lat: 50, divisions: [{ id: "p-inf", type: "infantry", men: 12000 }], quality: 70, status: "routed" },
      { id: "f-1", name: "1st France Army", owner: "France", lng: 7.5, lat: 50, divisions: [{ id: "f-inf", type: "infantry", men: 9000 }], quality: 60, order: "hold" },
    ],
  });
  const after = runArmyTurn(world, { fromDate: "1866-07-01", toDate: "1866-07-02", places: nearPlaces, rng: fixedRng(0.5) });
  assert.equal(after.armyBattles.length, 0, "a routed army is not drawn into another battle while it falls back");
  const routed = after.armies.find((army) => army.id === "p-1");
  assert.ok(routed.lng < 7, "it fell back west, away from the French army in the east");
});

test("a routed army falls back only on its own land and its allies', never deeper into the enemy's", () => {
  const ownPlaces = [
    { id: "REG_PRUSSIA", name: "Brandenburg", country: "Prussia", lng: 13.4, lat: 52.5 },
    { id: "REG_FRANCE", name: "Île-de-France", country: "France", lng: 2.35, lat: 48.85 },
    { id: "REG_AUSTRIA", name: "Bohemia", country: "Austria", lng: 15, lat: 50 },
  ];
  const small = {
    Prussia: { population: { total: 5e6 }, military: { quality: 70, technology: 60, spending: 55, land: 70 } },
    France: { population: { total: 5e6 }, military: { quality: 60, technology: 60, spending: 60, land: 80 } },
  };
  const routedWorld = (extra = {}) => warWorld({
    countryStats: small,
    armies: [
      // Routed in France, with the French army to its east: straight away from the enemy runs deeper into France.
      { id: "p-1", name: "1st Prussia Army", owner: "Prussia", lng: 4, lat: 49, divisions: [{ id: "p-inf", type: "infantry", men: 12000 }], quality: 70, status: "routed" },
      { id: "f-1", name: "1st France Army", owner: "France", lng: 6.5, lat: 49, divisions: [{ id: "f-inf", type: "infantry", men: 9000 }], quality: 60, order: "hold" },
    ],
    ...extra,
  });
  const after = runArmyTurn(routedWorld(), { fromDate: "1866-07-01", toDate: "1866-07-02", places: ownPlaces, rng: fixedRng(0.5) });
  const routed = after.armies.find((army) => army.id === "p-1");
  assert.ok(routed.lng > 4, "it heads back toward Prussia, not deeper into France");
  const home = ownPlaces[0];
  assert.ok(routed.marchTo && distanceKm(routed.marchTo, home) < distanceKm({ lng: 4, lat: 49 }, home), "its arrow points to ground in Prussia, not deeper into France");
  const nearDestination = ownPlaces.reduce((best, entry) => (distanceKm(routed.marchTo, entry) < distanceKm(routed.marchTo, best) ? entry : best));
  assert.equal(nearDestination.country, "Prussia", "the arrow ends on Prussian land");
  // An ally's land is open to it: with an alliance, the way away from the enemy into Austria is taken.
  const allied = routedWorld({
    agreements: [{ id: "a1", type: "alliance", status: "active", parties: ["Prussia", "Austria"] }],
    armies: [
      { id: "p-1", name: "1st Prussia Army", owner: "Prussia", lng: 12.5, lat: 50, divisions: [{ id: "p-inf", type: "infantry", men: 12000 }], quality: 70, status: "routed" },
      { id: "f-1", name: "1st France Army", owner: "France", lng: 10.5, lat: 50, divisions: [{ id: "f-inf", type: "infantry", men: 9000 }], quality: 60, order: "hold" },
    ],
  });
  const allowed = runArmyTurn(allied, { fromDate: "1866-07-01", toDate: "1866-07-02", places: ownPlaces, rng: fixedRng(0.5) });
  const retreater = allowed.armies.find((army) => army.id === "p-1");
  assert.ok(retreater.marchTo && retreater.marchTo.lng > 14, "with an alliance it falls back east into Austria");
  assert.deepEqual([...retreatCountriesOf(allied, "Prussia")].sort(), ["austria", "prussia"]);
  assert.deepEqual([...retreatCountriesOf(routedWorld(), "Prussia")], ["prussia"], "no alliance, no ally's land");
});

test("a routed army cut off far from home heads for the nearest own or allied land, and the turn says so", () => {
  const farPlaces = [
    { id: "REG_SPAIN", name: "Cataluña", country: "Spain", lng: 1.8, lat: 41.6 },
    { id: "REG_ITALY", name: "Sardegna", country: "Italy", lng: 9.0, lat: 40.5 },
  ];
  const world = warWorld({
    wars: [{ id: "war-1", status: "active", sideA: ["Spain"], sideB: ["France"] }],
    regionOwnershipOverrides: { REG_SPAIN: "Spain", REG_ITALY: "Italy" },
    armies: [
      { id: "s-1", name: "1st Spain Army", owner: "Spain", lng: 9.0, lat: 41.0, divisions: [{ id: "s-inf", type: "infantry", men: 12000 }], quality: 60, status: "routed" },
      { id: "f-1", name: "5th France Army", owner: "France", lng: 2.35, lat: 48.85, divisions: [{ id: "f-inf", type: "infantry", men: 9000 }], quality: 60, order: "hold" },
    ],
  });
  const after = runArmyTurn(world, { fromDate: "2016-05-31", toDate: "2016-06-01", places: farPlaces, rng: fixedRng(0.5) });
  const routed = after.armies.find((army) => army.id === "s-1");
  assert.ok(routed.lng < 9, "it moves back toward Spain, not east into Italy");
  assert.equal(routed.marchToName, "Cataluña");
  assert.ok(routed.marchTo && distanceKm(routed.marchTo, farPlaces[0]) < distanceKm({ lng: 9.0, lat: 41.0 }, farPlaces[0]), "its arrow ends nearer Spain than where it stood");
  assert.match(armiesPromptBlock(after, { gameDate: "2016-06-01" }), /1st Spain Army \([^)]*routed \(falling back to regroup toward Cataluña, cannot fight or take ground\)\) at Sardegna/);
  const events = armyTurnEvents(world, after, { date: "2016-06-01" });
  assert.equal(events.some((event) => /1st Spain Army falls back/.test(event.title)), false, "no separate short event for a routed army falling back");
});

test("an advance order ends in hold when the army reaches the spot", () => {
  const army = {
    id: "p-1", name: "1st Prussia Army", owner: "Prussia", lng: 7, lat: 50,
    divisions: [{ id: "p-inf", type: "infantry", men: 12000 }], quality: 70,
    order: "advance", orderTarget: { lng: 7.01, lat: 50 },
  };
  const after = runArmyTurn(warWorld({ armies: [army, { id: "f-1", name: "1st France Army", owner: "France", lng: 2, lat: 48, divisions: [{ id: "f-inf", type: "infantry", men: 9000 }] }] }), { fromDate: "1866-07-01", toDate: "1866-07-02", places, rng: fixedRng(0.5) });
  const arrived = after.armies.find((entry) => entry.id === "p-1");
  assert.equal(arrived.lng, 7.01);
  assert.equal(arrived.order, "hold");
  assert.match(arrived.orderReply, /reached the ground/i);
});

test("digging in strengthens the defence in a battle", () => {
  const prussia = { id: "p-1", name: "1st Prussia Army", owner: "Prussia", commander: "General von Stein", lng: 7, lat: 50, divisions: [{ id: "p-inf", type: "infantry", men: 12000 }], quality: 70 };
  const france = (extra = {}) => ({ id: "f-1", name: "1st France Army", owner: "France", commander: "General Moreau", lng: 7.1, lat: 50, divisions: [{ id: "f-inf", type: "infantry", men: 11000 }], quality: 60, ...extra });
  const small = {
    Prussia: { population: { total: 5e6 }, military: { quality: 70, technology: 60, spending: 55, land: 70 } },
    France: { population: { total: 5e6 }, military: { quality: 60, technology: 60, spending: 60, land: 80 } },
  };
  const fight = (defender) => runArmyTurn(warWorld({ countryStats: small, armies: [prussia, defender] }), { fromDate: "1866-07-01", toDate: "1866-07-02", places, rng: fixedRng(0.5) }).armyBattles[0];
  const plain = fight(france());
  const dug = fight(france({ order: "dig" }));
  assert.equal(plain.winner, "attacker", "without digging in, the stronger attacker wins");
  assert.equal(dug.winner, "defender", "dug in, the defender holds");
});

test("a marching army records its heading for the map arrow; holding clears it", () => {
  const world = warWorld({
    armies: [
      { id: "p-1", name: "1st Prussia Army", owner: "Prussia", lng: 13.4, lat: 52.5, divisions: [{ id: "p-inf", type: "infantry", men: 12000 }], status: "ready" },
    ],
  });
  const after = runArmyTurn(world, { fromDate: "1866-07-01", toDate: "1866-07-02", places, rng: fixedRng(0.5) });
  const moved = after.armies.find((army) => army.id === "p-1");
  assert.ok(moved.marchTo && Number.isFinite(moved.marchTo.lng) && Number.isFinite(moved.marchTo.lat));
  assert.ok(distanceKm({ lng: moved.lng, lat: moved.lat }, moved.marchTo) > 0);
  const heldWorld = warWorld({ armies: [{ ...world.armies[0], order: "hold" }] });
  const held = runArmyTurn(heldWorld, { fromDate: "1866-07-01", toDate: "1866-07-02", places, rng: fixedRng(0.5) });
  assert.equal(held.armies.find((army) => army.id === "p-1").marchTo, null);
});

test("a won battle occupies the loser's province, and peace hands it to the occupier", () => {
  const world = warWorld({
    regionOwnershipOverrides: { REG_PRUSSIA: "Prussia", REG_FRANCE: "France", REG_BOHEMIA: "France" },
    armies: [
      { id: "p-1", name: "1st Prussia Army", owner: "Prussia", lng: 15.0, lat: 50.0, regionId: "REG_BOHEMIA", divisions: [{ id: "p-inf", type: "infantry", men: 12000 }], quality: 70 },
      { id: "f-1", name: "1st France Army", owner: "France", lng: 15.05, lat: 50.0, regionId: "REG_BOHEMIA", divisions: [{ id: "f-inf", type: "infantry", men: 8000 }], quality: 60 },
    ],
  });
  const after = runArmyTurn(world, { fromDate: "1866-07-01", toDate: "1866-07-02", places, rng: fixedRng(0.5) });
  assert.equal(after.armyBattles.length, 1);
  assert.equal(after.armyOccupations.length, 1);
  const occupation = after.armyOccupations[0];
  assert.equal(occupation.regionId, "REG_BOHEMIA");
  assert.equal(occupation.occupier, "Prussia");
  assert.equal(occupation.previousOwner, "France");
  assert.equal(after.regionOwnershipOverrides.REG_BOHEMIA, "Prussia");
  assert.equal(after.regionSovereigntyOverrides.REG_BOHEMIA, "France");
  // The occupied province is drawn in stripes of the occupier's colour and the
  // lawful owner's colour (the map's disputed-region fill reads regionClaimants).
  assert.deepEqual(after.regionClaimants.REG_BOHEMIA, ["France"]);
  assert.equal(after.armyBattles[0].verdict.by, "numbers");
  assert.match(after.armyBattles[0].summary, /Prussia Army of Prussia/);
  // Both armies remember the battle they fought, for the verdict on their blocks.
  for (const id of ["p-1", "f-1"]) {
    const army = after.armies.find((entry) => entry.id === id);
    if (army) assert.equal(army.lastBattleId, after.armyBattles[0].id);
  }
  // A later turn at war keeps the occupation.
  const kept = runArmyTurn(after, { fromDate: "1866-07-02", toDate: "1866-07-03", places, rng: fixedRng(0.5) });
  assert.equal(kept.armyOccupations.some((entry) => entry.regionId === "REG_BOHEMIA"), true);
  assert.deepEqual(kept.regionClaimants, after.regionClaimants);
  // With the war over, peace hands the province to the occupier for good and
  // takes the old owner's stripe off it.
  const contested = { ...after, regionClaimants: { ...after.regionClaimants, REG_FRANCE: ["Prussia"] } };
  const peace = runArmyTurn({ ...contested, wars: [{ id: "war-1", status: "ended", sideA: ["Prussia"], sideB: ["France"] }] }, { fromDate: "1866-07-02", toDate: "1866-07-07", places, rng: fixedRng(0.5) });
  assert.equal(peace.armyOccupations.length, 0);
  assert.equal(peace.regionOwnershipOverrides.REG_BOHEMIA, "Prussia");
  assert.equal(peace.regionSovereigntyOverrides.REG_BOHEMIA, "Prussia");
  assert.equal(peace.regionClaimants.REG_BOHEMIA, undefined);
  assert.equal(peace.regionClaimants.REG_FRANCE, undefined, "a claim of the ended war is cleared");
});

test("armies, their fan-out and their battlefield are kept on land when a land grid is given", () => {
  // Land only in the cells of a 9-degree grid around Brandenburg (col 20..22, row 15..16: lng 0..27, lat 45..63);
  // everything west of lng 0 is sea, where the fan-out and the march to France would go.
  const grid = landGridFrom(40, 20, 9, (col, row) => col >= 20 && col <= 22 && row >= 15 && row <= 16);
  const world = warWorld({
    armies: [
      { id: "p-1", name: "1st Prussia Army", owner: "Prussia", lng: 6, lat: 50, divisions: [{ id: "p-inf", type: "infantry", men: 12000 }], status: "ready" },
      { id: "f-1", name: "1st France Army", owner: "France", lng: 22, lat: 50, divisions: [{ id: "f-inf", type: "infantry", men: 9000 }], status: "ready" },
    ],
  });
  const after = runArmyTurn(world, { fromDate: "1866-07-01", toDate: "1866-07-02", places, rng: fixedRng(0.5), landGrid: grid });
  assert.ok(after.armies.length >= 2);
  for (const army of after.armies) {
    assert.equal(isLand(grid, army.lng, army.lat), true, `${army.name} at ${army.lng},${army.lat} is not on land`);
  }
  // An army placed in the sea before the turn is moved onto land.
  const saved = warWorld({ armies: [{ id: "p-1", name: "1st Prussia Army", owner: "Prussia", lng: -40, lat: 50, divisions: [{ id: "p-inf", type: "infantry", men: 12000 }], status: "hold" }] });
  const healed = runArmyTurn(saved, { fromDate: "1866-07-01", toDate: "1866-07-02", places, rng: fixedRng(0.5), landGrid: grid });
  assert.equal(isLand(grid, healed.armies[0].lng, healed.armies[0].lat), true);
});

test("the turn's armies report their battles, occupations and new armies as timeline events", () => {
  const world = warWorld({
    regionOwnershipOverrides: { REG_PRUSSIA: "Prussia", REG_FRANCE: "France", REG_BOHEMIA: "France" },
    armies: [
      { id: "p-1", name: "1st Prussia Army", owner: "Prussia", commander: "General von Stein", lng: 15.0, lat: 50.0, regionId: "REG_BOHEMIA", regionName: "Bohemia", divisions: [{ id: "p-inf", type: "infantry", men: 12000 }], quality: 70 },
      { id: "f-1", name: "1st France Army", owner: "France", commander: "General Moreau", lng: 15.05, lat: 50.0, regionId: "REG_BOHEMIA", regionName: "Bohemia", divisions: [{ id: "f-inf", type: "infantry", men: 8000 }], quality: 60 },
    ],
  });
  const after = runArmyTurn(world, { fromDate: "1866-07-01", toDate: "1866-07-02", places, rng: fixedRng(0.5) });
  const events = armyTurnEvents(world, after, { date: "1866-07-02", playerCountry: "France" });
  const battle = events.find((event) => event.source === "army" && /wins$/.test(event.title));
  assert.ok(battle, "the battle is on the turn's timeline");
  assert.equal(battle.kind, "military");
  assert.equal(battle.importance, "major");
  assert.equal(battle.playerRelated, true);
  assert.match(battle.description, /Prussia now occupies Bohemia|France now occupies/);
  // The event tells how the battle took place as a story, not just who won.
  assert.match(battle.description, /marched on|fell upon|brought .* to battle/);
  assert.match(battle.description, /won the day through/);
  assert.match(battle.description, /lost [\d,]+ men \(\d+%\)/);
  assert.equal(battle.places[0].kind, "region");
  assert.equal(battle.places[0].regionId, "REG_BOHEMIA");
  assert.deepEqual(battle.impacts, {}, "the world is already changed; the event carries no impacts");
  // New armies and other short army life-cycle happenings are not separate events.
  assert.equal(events.some((event) => /raises|falls back|rests at|is ready again|is destroyed|disbands/.test(event.title)), false, "no short army life-cycle events");
  // The battle event still tells a routed or destroyed army, and an occupation.
  assert.match(battle.description, /is routed: it falls back to regroup|is destroyed/);
});

test("a province taken in a battle is occupied on that day, not at the end of the turn", () => {
  const world = warWorld({
    regionOwnershipOverrides: { REG_PRUSSIA: "Prussia", REG_FRANCE: "France", REG_BOHEMIA: "France" },
    armies: [
      { id: "p-1", name: "1st Prussia Army", owner: "Prussia", commander: "General von Stein", lng: 15.0, lat: 50.0, regionId: "REG_BOHEMIA", regionName: "Bohemia", divisions: [{ id: "p-inf", type: "infantry", men: 12000 }], quality: 70 },
      { id: "f-1", name: "1st France Army", owner: "France", commander: "General Moreau", lng: 15.05, lat: 50.0, regionId: "REG_BOHEMIA", regionName: "Bohemia", divisions: [{ id: "f-inf", type: "infantry", men: 8000 }], quality: 60 },
    ],
  });
  const after = runArmyTurn(world, { fromDate: "1866-07-01", toDate: "1866-07-10", places, rng: fixedRng(0.5) });
  const battle = after.armyBattles.at(-1);
  const occupation = (after.armyOccupations ?? [])[0];
  assert.ok(battle && occupation, "a battle took the province");
  assert.equal(occupation.since, battle.date, "the occupation is dated the day of the battle");
  assert.notEqual(occupation.since, "1866-07-10", "not the end of the period");
});

test("the army turn's rng is the same for the same seed and differs for another", () => {
  const a = armyTurnRng("game-1|4|1866-07-01");
  const b = armyTurnRng("game-1|4|1866-07-01");
  const c = armyTurnRng("game-1|5|1866-07-01");
  assert.equal(a(), b());
  assert.notEqual(armyTurnRng("game-1|4|1866-07-01")(), c());
});

test("the skip's prompt lists the named armies only in the army war style", () => {
  const world = warWorld({
    armies: [
      { id: "p-1", name: "1st Prussia Army", owner: "Prussia", lng: 13, lat: 52.5, regionName: "Brandenburg", divisions: [{ id: "p-inf", type: "infantry", men: 12000 }], quality: 70 },
    ],
  });
  // warfareOf reads the style at the date the game is at.
  const block = armiesPromptBlock(world, { gameDate: "1866-07-01" });
  assert.ok(block.startsWith("[Armies]\n"));
  assert.match(block, /- Prussia: 1st Prussia Army \(12000 men, divisions: 12,000 infantry, Green\) at Brandenburg \(lng 13\.00, lat 52\.50\)/);
  assert.match(block, /Never write of armored divisions/);
  assert.match(block, /do not move them with unitOps/);
  assert.match(block, /Never write that a named army is stationed/);
  assert.match(block, /Do not write events that narrate battles, sieges, city captures, blockades/);
  assert.match(block, /The game writes those events itself, in its own set form/);
  assert.doesNotMatch(block, /Name these armies in your events when they march or fight/);
  // The AI is told the date's period and how large a field army it allows.
  assert.match(block, /1866-07-01, in the period 1836 to 1945/);
  assert.match(block, /about 9% of its fit men/);
  assert.match(block, /mobilisation potential about [\d,]+ men/);
  assert.match(armiesPromptBlock(warWorld({ wars: [], armies: [] }), { gameDate: "1200-05-01" }), /before 1500.*about 0\.35% of its fit men/s);
  assert.equal(armiesPromptBlock(warWorld({ warSettings: { warfare: "front" } }), { gameDate: "1866-07-01" }), "");
  assert.match(armiesPromptBlock(warWorld({ wars: [], armies: [] }), { gameDate: "1866-07-01" }), /No army stands yet/);
});

test("the armies prompt uses the same land and mobilisation potential as the armies the game raises", () => {
  const catalog = [];
  for (let index = 0; index < 40; index += 1) catalog.push({ id: `A${index}`, name: `Aland ${index}`, country: "Aland", lng: 10 + index * 0.01, lat: 50 });
  const world = warWorld({
    wars: [{ id: "war-1", status: "active", sideA: ["Aland"], sideB: ["Borduria"] }],
    regionOwnershipOverrides: {},
    countryStats: {
      Aland: { population: { total: 20e6 }, military: { quality: 70, technology: 60, spending: 55, land: 70, manpowerShare: 12 } },
    },
  });
  const force = fieldForceFor(world, "Aland", catalog, "2016-01-01");
  const potential = Math.round(force.potential * 10) / 10;
  const block = armiesPromptBlock(world, { gameDate: "2016-01-01" }, catalog);
  assert.ok(force.landFactor > 1, "Aland's forty regions give it more land");
  assert.ok(force.potential > force.basePotential, "its land raises the potential above the age base");
  assert.ok(force.men > fieldForceFor(world, "Aland", [], "2016-01-01").men, "the land in the catalog raises its field force");
  assert.ok(block.includes(`mobilisation potential about ${force.men} men (${potential}% of its fit men)`), block);
});

test("a country fields only a share of its people, set by its mobilisation potential", () => {
  const huge = warWorld({
    countryStats: {
      Huge: { population: { total: 2e9 }, military: { quality: 60, technology: 60, spending: 60, land: 60 } },
      Small: { population: { total: 4e6 }, military: { quality: 40, technology: 40, spending: 40, land: 40 } },
    },
  });
  const big = fieldForceFor(huge, "Huge");
  assert.ok(big.potential > 0 && big.potential <= 100, `Huge has a mobilisation potential of ${big.potential}% of its fit men`);
  assert.equal(big.men, Math.round((big.fitMen * big.potential) / 100), "the field force is its fit men times its potential");
  assert.ok(big.men < big.fitMen, `a huge country still cannot field all ${big.fitMen} of its fit men, got ${big.men}`);
  assert.ok(big.men < big.people / 10, "most of its people never reach the field");
  // A small country fields far fewer men than a huge one.
  const small = fieldForceFor(huge, "Small");
  assert.ok(small.men < big.men / 5, `small country fields ${small.men}, huge fields ${big.men}`);
  assert.ok(small.men >= 1000);
  assert.ok(Math.abs(small.men - (small.fitMen * small.potential) / 100) <= 1);
  // A country nobody rated or counted, with no known land, keeps the fallback force.
  assert.equal(fieldForceFor(warWorld(), "Nowhere").men, 12000);
  // A country nobody counted, with land on the map, fields men from that land instead.
  const placesOf = (count) => Array.from({ length: count }, (_, index) => ({
    id: `NOWHERE_${index}`, name: `Region ${index}`, country: "Nowhere", lng: 10 + index * 0.1, lat: 50,
  }));
  const landFallback = fieldForceFor(warWorld({ regionOwnershipOverrides: {} }), "Nowhere", placesOf(10));
  assert.ok(landFallback.men >= 1000);
  assert.ok(landFallback.men < 20000, `ten regions field ${landFallback.men} men`);
});

test("what a country mobilises grows with its people, its manpower share and its land on the map", () => {
  const statsWithShare = (share) => ({
    Prussia: { population: { total: 20e6 }, military: { quality: 70, technology: 60, spending: 55, land: 70, manpowerShare: share } },
  });
  const lowShare = fieldForceFor(warWorld({ countryStats: statsWithShare(4), regionOwnershipOverrides: {} }), "Prussia", []);
  const highShare = fieldForceFor(warWorld({ countryStats: statsWithShare(20), regionOwnershipOverrides: {} }), "Prussia", []);
  assert.ok(highShare.men > lowShare.men * 2, `20% manpower fields ${highShare.men}, 4% fields ${lowShare.men}`);
  // Same people and share, different land on the map: bigger holds more regions.
  const many = Array.from({ length: 40 }, (_, index) => ({
    id: `REGION_${index}`, name: `Region ${index}`, country: "Prussia", lng: 10 + index * 0.1, lat: 50,
  }));
  const world = warWorld({ countryStats: statsWithShare(12), regionOwnershipOverrides: {} });
  assert.equal(landSizeOf(world, "Prussia", many), 40);
  const small = fieldForceFor(world, "Prussia", many.slice(0, 4));
  const big = fieldForceFor(world, "Prussia", many);
  assert.ok(big.men > small.men * 2, `40 regions field ${big.men}, 4 field ${small.men}`);
  assert.ok(landSizeFactor(4) < landSizeFactor(12) && landSizeFactor(12) < landSizeFactor(40));
  assert.ok(landSizeFactor(200) <= 3, "the land bonus is capped");
});

test("an army's divisions follow the country's own military figures", () => {
  const men = (list, type) => list.find((division) => division.type === type)?.men ?? 0;
  const horde = divisionsFor(10000, { cavalryShare: 0.3, siegeShare: 0.1 });
  assert.equal(men(horde, "cavalry"), 3000);
  assert.equal(men(horde, "artillery"), 1000);
  assert.equal(men(horde, "infantry"), 6000);
  // No figures given: the default mix of mostly foot, with horse and guns.
  const plain = divisionsFor(10000);
  assert.equal(men(plain, "cavalry"), 1200);
  assert.equal(men(plain, "artillery"), 2300);
  assert.equal(men(plain, "infantry"), 6500);
  // Extremes keep a fifth of the army on foot.
  const allHorse = divisionsFor(10000, { cavalryShare: 1, siegeShare: 1 });
  assert.equal(men(allHorse, "infantry"), 2000);
  assert.equal(allHorse.reduce((sum, division) => sum + division.men, 0), 10000);
});

test("two great powers at war raise armies of different size and make-up", () => {
  const catalog = [];
  for (let index = 0; index < 60; index += 1) catalog.push({ id: `A${index}`, name: `Aland ${index}`, country: "Aland", lng: 10 + index * 0.01, lat: 50 });
  for (let index = 0; index < 20; index += 1) catalog.push({ id: `B${index}`, name: `Borduria ${index}`, country: "Borduria", lng: 20 + index * 0.01, lat: 50 });
  const world = warWorld({
    wars: [{ id: "war-1", status: "active", sideA: ["Aland"], sideB: ["Borduria"] }],
    regionOwnershipOverrides: {},
    countryStats: {
      Aland: { population: { total: 60e6 }, military: { quality: 65, technology: 60, spending: 60, land: 65, manpowerShare: 8, cavalryShare: 0.25, siegeShare: 0.15 } },
      Borduria: { population: { total: 25e6 }, military: { quality: 55, technology: 50, spending: 50, land: 55, manpowerShare: 8, cavalryShare: 0.05, siegeShare: 0.3 } },
    },
  });
  const after = runArmyTurn(world, { fromDate: "1866-07-01", toDate: "1866-07-02", places: catalog, rng: fixedRng(0.5) });
  const aland = after.armies.filter((army) => army.owner === "Aland");
  const borduria = after.armies.filter((army) => army.owner === "Borduria");
  assert.ok(aland.length && borduria.length, "both powers raised armies");
  const totalA = aland.reduce((sum, army) => sum + army.authorizedMen, 0);
  const totalB = borduria.reduce((sum, army) => sum + army.authorizedMen, 0);
  assert.ok(totalA > totalB, `Aland fields ${totalA}, Borduria ${totalB}`);
  const part = (army, type) => army.divisions.find((division) => division.type === type)?.men ?? 0;
  const share = (army, type) => part(army, type) / army.authorizedMen;
  assert.ok(share(aland[0], "cavalry") > share(borduria[0], "cavalry"), "the country of horsemen gives its armies a larger cavalry share");
  assert.ok(share(borduria[0], "artillery") > share(aland[0], "artillery"), "the country with more guns gives its armies a larger artillery share");
});

test("a country's mobilisation potential starts from its age: small armies before 1500, millions from 1836", () => {
  const many = (country, count) => Array.from({ length: count }, (_, index) => ({
    id: `${country}_${index}`, name: `${country} ${index}`, country, lng: 10 + index * 0.01, lat: 50,
  }));
  const realm = warWorld({
    regionOwnershipOverrides: {},
    countryStats: {
      Mercia: { population: { total: 100e6 }, military: { quality: 50, technology: 30, spending: 40, land: 50, manpowerShare: 12 } },
      Luxembourg: { population: { total: 300000 }, military: { quality: 50, technology: 50, spending: 50, land: 50, manpowerShare: 12 } },
    },
  });
  const mercianLand = many("Mercia", 30);
  // Even a great medieval realm with 50 million people cannot raise a million men.
  const medieval = fieldForceFor(realm, "Mercia", mercianLand, "0800-01-01");
  assert.equal(medieval.era, "before-1500");
  assert.ok(medieval.men >= 20000 && medieval.men <= 80000, `a medieval great power fields ${medieval.men}`);
  // Sixteen hundred: more, but still a modest field army.
  const sixteenHundred = fieldForceFor(realm, "Mercia", mercianLand, "1600-01-01");
  assert.ok(sixteenHundred.men > medieval.men && sixteenHundred.men <= 150000, `1600 fields ${sixteenHundred.men}`);
  // Eighteen hundred and the age of the great powers: far more.
  const eighteenHundred = fieldForceFor(realm, "Mercia", mercianLand, "1800-01-01");
  assert.ok(eighteenHundred.men > 500000, `1800 fields ${eighteenHundred.men}`);
  // From 1836 a great power may put over a million in the field.
  const nineteenth = fieldForceFor(realm, "Mercia", mercianLand, "1866-01-01");
  assert.ok(nineteenth.men > 1000000 && nineteenth.men < 3000000, `1866 fields ${nineteenth.men}`);
  // But a small state in the same age still cannot raise even 10,000 men.
  const smallState = fieldForceFor(realm, "Luxembourg", many("Luxembourg", 3), "1866-01-01");
  assert.ok(smallState.men < 10000, `Luxembourg fields ${smallState.men}`);
  // The age base potentials rise with the periods, each band different, and
  // there is no flat cap on men by age any more.
  const potentials = ARMY_ERAS.map((band) => band.potential);
  assert.equal(new Set(potentials).size, potentials.length, "every age has its own base potential");
  assert.ok(["0800-01-01", "1600-01-01", "1800-01-01", "1866-01-01"].every((date, index) => armyLimitsFor(realm, date).potential === potentials[index]));
  assert.ok(potentials.every((value) => value > 0 && value < 100));
  assert.equal(medieval.fieldMost, undefined);
  assert.ok(medieval.men < medieval.fitMen, "even a medieval realm with 100 million people fields a small share of its fit men");
  // A date with no readable year goes by the scenario's era: era 0 is before 1500.
  const customCalendar = warWorld({ warSettings: { warfare: "army", era: 0 } });
  assert.equal(armyLimitsFor(customCalendar, "Year 12").id, "before-1500");
  assert.equal(armyLimitsFor(warWorld({ warSettings: { warfare: "army" } }), "Year 12").id, "from-1946");
});

test("a country's military reforms lift its mobilisation potential, up to half again", () => {
  const many = Array.from({ length: 30 }, (_, index) => ({ id: `M${index}`, name: `Mercia ${index}`, country: "Mercia", lng: 10 + index * 0.01, lat: 50 }));
  const worldFor = (military) => warWorld({
    regionOwnershipOverrides: {},
    countryStats: { Mercia: { population: { total: 100e6 }, military } },
  });
  const plain = worldFor({ quality: 40, technology: 40, spending: 40, land: 40, manpowerShare: 12 });
  const reformed = worldFor({ quality: 85, technology: 85, spending: 85, land: 85, manpowerShare: 30 });
  const plainForce = fieldForceFor(plain, "Mercia", many, "1200-01-01");
  const reformedForce = fieldForceFor(reformed, "Mercia", many, "1200-01-01");
  const medievalBase = armyLimitsFor(plain, "1200-01-01").potential;
  assert.equal(plainForce.reform, 1, "no reform above the middle: the age's own base potential");
  assert.ok(Math.abs(plainForce.potential - medievalBase * plainForce.landFactor) < 1e-6);
  assert.ok(reformedForce.reform > 1.4 && reformedForce.reform <= ARMY_REFORM_BOOST_MOST, `reformed boost ${reformedForce.reform}`);
  assert.ok(reformedForce.potential > plainForce.potential && reformedForce.potential <= medievalBase * reformedForce.landFactor * ARMY_REFORM_BOOST_MOST);
  assert.ok(reformedForce.men > plainForce.men, `reformed Mercia fields ${reformedForce.men}, plain ${plainForce.men}`);
  // A radical reformer reaches at most half again, never more.
  const radical = worldFor({ quality: 100, technology: 100, spending: 100, land: 100, manpowerShare: 100 });
  assert.equal(armyReformFactor(radical, "Mercia"), ARMY_REFORM_BOOST_MOST);
  const radicalForce = fieldForceFor(radical, "Mercia", many, "1200-01-01");
  assert.ok(Math.abs(radicalForce.potential - medievalBase * radicalForce.landFactor * ARMY_REFORM_BOOST_MOST) < 1e-6);
  // In 1866 the same reforms give a far larger share of its fit men.
  const nineteenth = fieldForceFor(radical, "Mercia", many, "1866-01-01");
  assert.ok(nineteenth.potential > radicalForce.potential);
  assert.ok(Math.abs(nineteenth.potential - armyLimitsFor(radical, "1866-01-01").potential * nineteenth.landFactor * ARMY_REFORM_BOOST_MOST) < 1e-6);
  assert.ok(nineteenth.men > radicalForce.men);
  // A small state's own people and land still keep it small, reformed or not.
  const tiny = warWorld({
    regionOwnershipOverrides: {},
    countryStats: { Mercia: { population: { total: 300000 }, military: { quality: 100, technology: 100, spending: 100, land: 100, manpowerShare: 12 } } },
  });
  const tinyForce = fieldForceFor(tiny, "Mercia", many.slice(0, 3), "1866-01-01");
  assert.ok(tinyForce.men < 10000, `a reformed small state fields ${tinyForce.men}`);
});

test("a war in an early age raises smaller armies than the same powers in 1866", () => {
  const power = (year) => {
    const catalog = [];
    for (let index = 0; index < 30; index += 1) catalog.push({ id: `A${index}`, name: `Aland ${index}`, country: "Aland", lng: 10 + index * 0.01, lat: 50 });
    for (let index = 0; index < 12; index += 1) catalog.push({ id: `B${index}`, name: `Borduria ${index}`, country: "Borduria", lng: 20 + index * 0.01, lat: 50 });
    const world = warWorld({
      wars: [{ id: "war-1", status: "active", sideA: ["Aland"], sideB: ["Borduria"] }],
      regionOwnershipOverrides: {},
      countryStats: {
        Aland: { population: { total: 50e6 }, military: { quality: 60, technology: 40, spending: 50, land: 60, manpowerShare: 15, cavalryShare: 0.2, siegeShare: 0.1 } },
        Borduria: { population: { total: 25e6 }, military: { quality: 55, technology: 40, spending: 50, land: 55, manpowerShare: 15, cavalryShare: 0.1, siegeShare: 0.2 } },
      },
    });
    const after = runArmyTurn(world, { fromDate: `${year}-01-01`, toDate: `${year}-01-02`, places: catalog, rng: fixedRng(0.5) });
    const total = (owner) => after.armies.filter((army) => army.owner === owner).reduce((sum, army) => sum + army.authorizedMen, 0);
    return { aland: total("Aland"), borduria: total("Borduria"), armies: after.armies.filter((army) => army.owner === "Aland") };
  };
  const medieval = power("1200");
  const nineteenth = power("1866");
  assert.ok(medieval.aland > medieval.borduria, "the bigger power still raises more in the early age");
  assert.ok(medieval.aland <= 80000 * ARMY_REFORM_BOOST_MOST, `Aland in 1200 fields ${medieval.aland}`);
  assert.ok(nineteenth.aland > medieval.aland * 10, `Aland in 1866 fields ${nineteenth.aland}, in 1200 ${medieval.aland}`);
  for (const army of medieval.armies) assert.ok(army.authorizedMen <= 30000, `a medieval army of ${army.authorizedMen} men`);
});

test("a newly raised army musters: it starts under strength and fills up over the days that follow", () => {
  const first = runArmyTurn(warWorld(), { fromDate: "1866-07-01", toDate: "1866-07-02", places, rng: fixedRng(0.5) });
  assert.ok(first.armies.length >= 2);
  const prussian = first.armies.find((army) => army.owner === "Prussia");
  const full = prussian.authorizedMen;
  assert.ok(full > armyMen(prussian), "a new army is under its full strength");
  assert.ok(Math.abs(armyMen(prussian) / full - MUSTER_START_SHARE) < 0.05, "it starts at the muster start share");
  assert.equal(armyMuster(prussian).complete, false);
  // One day later it has gained the age's daily share of its full strength
  // (1866 is in the industrial band, 0.18 a day).
  const next = runArmyTurn(first, { fromDate: "1866-07-02", toDate: "1866-07-03", places, rng: fixedRng(0.5) });
  const grown = next.armies.find((army) => army.id === prussian.id);
  assert.equal(grown.authorizedMen, full);
  const rate = musterDailyShareFor(warWorld(), "Prussia", "1866-07-03");
  assert.ok(rate > MUSTER_DAILY_SHARE, `the 1866 muster pace is faster than the flat default (${rate})`);
  const expected = Math.min(full, armyMen(prussian) + Math.round(full * rate));
  assert.equal(armyMen(grown), expected);
  assert.ok(armyMen(grown) > armyMen(prussian));
  // After a long enough time it reaches its full strength and stops growing.
  let later = first;
  let days = 0;
  while (days < 30) {
    days += 1;
    later = runArmyTurn(later, { fromDate: `1866-08-${String(Math.min(28, days)).padStart(2, "0")}`, toDate: `1866-09-${String(Math.min(28, days)).padStart(2, "0")}`, places, rng: fixedRng(0.5) });
    const now = later.armies.find((army) => army.id === prussian.id);
    if (now && armyMen(now) >= now.authorizedMen) break;
  }
  const done = later.armies.find((army) => army.id === prussian.id);
  if (done) {
    assert.ok(armyMen(done) <= done.authorizedMen, "an army never grows past its full strength");
    assert.equal(armyMuster(done).complete, true);
  }
  // A raised army is not a separate short timeline event.
  const events = armyTurnEvents(warWorld(), first, { date: "1866-07-02" });
  assert.equal(events.some((event) => /raises/.test(event.title)), false);
});

test("armies are disbanded after their country is no longer at war", () => {
  const atPeace = warWorld({
    wars: [{ id: "war-1", status: "ended", sideA: ["Prussia"], sideB: ["France"] }],
    armies: [
      { id: "p-1", name: "1st Prussia Army", owner: "Prussia", lng: 13, lat: 52.5, order: "hold", divisions: [{ id: "p-inf", type: "infantry", men: 12000 }] },
      { id: "f-1", name: "1st France Army", owner: "France", lng: 2.35, lat: 48.85, order: "hold", divisions: [{ id: "f-inf", type: "infantry", men: 9000 }] },
    ],
  });
  const after = runArmyTurn(atPeace, { fromDate: "1866-07-07", toDate: "1866-07-08", places, rng: fixedRng(0.5) });
  assert.equal(after.armies.length, 0, "no army stays in the field after peace");
  const events = armyTurnEvents(atPeace, after, { date: "1866-07-08" });
  assert.equal(events.some((event) => /disbands its armies/.test(event.title)), false, "no separate short event for demobilisation");
  // A country still at war keeps its armies.
  const atWar = warWorld({
    armies: [{ id: "p-1", name: "1st Prussia Army", owner: "Prussia", lng: 13, lat: 52.5, order: "hold", divisions: [{ id: "p-inf", type: "infantry", men: 12000 }] }],
  });
  const kept = runArmyTurn(atWar, { fromDate: "1866-07-07", toDate: "1866-07-08", places, rng: fixedRng(0.5) });
  assert.ok(kept.armies.some((army) => army.id === "p-1"));
});

test("an attack order strikes the chosen enemy army, not a nearer one", () => {
  const world = warWorld({
    armies: [
      // The small Spanish army stands nearest; France was ordered to attack the bigger one.
      { id: "s-1", name: "1st Spain Army", owner: "France", lng: -0.254, lat: 40.551, divisions: [{ id: "s-inf", type: "infantry", men: 6000 }], quality: 50 },
      { id: "s-2", name: "2nd Spain Army", owner: "France", lng: -0.26, lat: 40.552, divisions: [{ id: "s2-inf", type: "infantry", men: 40000 }], quality: 60 },
      { id: "f-1", name: "5th France Army", owner: "Prussia", lng: -0.3, lat: 40.53, divisions: [{ id: "f-inf", type: "infantry", men: 60000 }], quality: 70, order: "attack", orderTargetArmyId: "s-2", orderTargetName: "2nd Spain Army" },
    ],
    wars: [{ id: "war-1", status: "active", sideA: ["Prussia"], sideB: ["France"] }],
  });
  const after = runArmyTurn(world, { fromDate: "2016-02-17", toDate: "2016-03-18", places, rng: fixedRng(0.5) });
  assert.ok(after.armyBattles.length >= 1, "a battle was fought");
  assert.ok(after.armyBattles.length <= 3, "a month fights at most three battles");
  const battle = after.armyBattles[0];
  assert.equal(battle.sides.attacker.armyId, "f-1", "the ordered army was the attacker");
  assert.equal(battle.sides.defender.armyId, "s-2", "it fought the army it was sent against");
});

test("a battle on a country's own ground is named after that place, never after a unit", () => {
  const catalog = [
    { id: "ESP.4_1", name: "Castilla-La Mancha", country: "Spain", lng: -3.0, lat: 39.5 },
  ];
  const world = warWorld({
    wars: [{ id: "war-1", status: "active", sideA: ["Prussia"], sideB: ["France"] }],
    // Small countries: no new army is raised this turn, only the two in the field fight.
    countryStats: {
      Prussia: { population: { total: 5e6 }, military: { quality: 70, technology: 60, spending: 55, land: 70 } },
      France: { population: { total: 5e6 }, military: { quality: 60, technology: 60, spending: 60, land: 80 } },
    },
    units: [{ name: "Spain Field Army", ownerCode: "France", lng: -3.0, lat: 39.5, regionId: "ESP.4_1" }],
    // A saved army carries a unit's name in its region fields.
    armies: [
      { id: "p-1", name: "1st Prussia Army", owner: "Prussia", lng: -2.99, lat: 39.5, regionId: "ESP.4_1", regionName: "Spain Field Army", divisions: [{ id: "p-inf", type: "infantry", men: 12000 }], quality: 70 },
      { id: "f-1", name: "1st France Army", owner: "France", lng: -3.01, lat: 39.5, regionId: "ESP.4_1", regionName: "Spain Field Army", divisions: [{ id: "f-inf", type: "infantry", men: 8000 }], quality: 60 },
    ],
  });
  const after = runArmyTurn(world, { fromDate: "2016-02-17", toDate: "2016-03-18", places: catalog, rng: fixedRng(0.5) });
  assert.ok(after.armyBattles.length >= 1 && after.armyBattles.length <= 3, "the armies fought within the month's cap");
  const battle = after.armyBattles[0];
  assert.equal(battle.name, "Battle of Castilla-La Mancha", "the battle is named after its place, not a unit");
  assert.equal(battle.location.regionName, "Castilla-La Mancha");
  assert.equal(battle.location.owner, "Spain", "the ground is recorded");
  for (const army of after.armies) {
    assert.equal(army.regionName, "Castilla-La Mancha", "the card says the region the army stands in");
  }
});

test("an army that marches into an undefended enemy province occupies it without a battle", () => {
  const catalog = [
    { id: "REG_PRUSSIA", name: "Brandenburg", country: "Prussia", lng: 13.4, lat: 52.5 },
    { id: "REG_FRANCE", name: "Île-de-France", country: "France", lng: 2.35, lat: 48.85 },
  ];
  const small = {
    Prussia: { population: { total: 5e6 }, military: { quality: 70, technology: 60, spending: 55, land: 70 } },
    France: { population: { total: 5e6 }, military: { quality: 60, technology: 60, spending: 60, land: 80 } },
  };
  const world = warWorld({
    countryStats: small,
    regionOwnershipOverrides: { REG_PRUSSIA: "Prussia", REG_FRANCE: "France" },
    armies: [
      { id: "p-1", name: "1st Prussia Army", owner: "Prussia", lng: 4.0, lat: 49.2, divisions: [{ id: "p-inf", type: "infantry", men: 30000 }], quality: 70, order: "advance", orderTarget: { lng: 2.35, lat: 48.85 }, marchTo: { lng: 2.35, lat: 48.85 } },
      // The French army is far away and holding, so it cannot defend the province.
      { id: "f-1", name: "1st France Army", owner: "France", lng: -5.0, lat: 43.0, divisions: [{ id: "f-inf", type: "infantry", men: 30000 }], quality: 60, order: "hold" },
    ],
  });
  const after = runArmyTurn(world, { fromDate: "2020-01-01", toDate: "2020-01-20", places: catalog, rng: fixedRng(0.5) });
  assert.equal(after.armyBattles.length, 0, "no battle was fought");
  assert.equal(after.armyOccupations.length, 1, "the province was occupied");
  assert.equal(after.armyOccupations[0].regionId, "REG_FRANCE");
  assert.equal(after.armyOccupations[0].occupier, "Prussia");
  assert.equal(after.armyOccupations[0].previousOwner, "France");
  assert.equal(after.armyOccupations[0].armyName, "1st Prussia Army");
  assert.equal(after.regionOwnershipOverrides.REG_FRANCE, "Prussia");
  assert.equal(after.regionSovereigntyOverrides.REG_FRANCE, "France");
  assert.deepEqual(after.regionClaimants.REG_FRANCE, ["France"], "the lawful owner keeps a claim stripe");
  const events = armyTurnEvents(world, after, { date: "2020-01-20" });
  assert.ok(events.some((event) => String(event.id).startsWith("army-occupied-REG_FRANCE")), "the timeline notes the occupation");
});

test("an enemy army strong enough near the province keeps it from being occupied", () => {
  const catalog = [
    { id: "REG_PRUSSIA", name: "Brandenburg", country: "Prussia", lng: 13.4, lat: 52.5 },
    { id: "REG_FRANCE", name: "Île-de-France", country: "France", lng: 2.35, lat: 48.85 },
  ];
  const small = {
    Prussia: { population: { total: 5e6 }, military: { quality: 70, technology: 60, spending: 55, land: 70 } },
    France: { population: { total: 5e6 }, military: { quality: 60, technology: 60, spending: 60, land: 80 } },
  };
  const world = warWorld({
    countryStats: small,
    regionOwnershipOverrides: { REG_PRUSSIA: "Prussia", REG_FRANCE: "France" },
    armies: [
      { id: "p-1", name: "1st Prussia Army", owner: "Prussia", lng: 4.0, lat: 49.2, divisions: [{ id: "p-inf", type: "infantry", men: 20000 }], quality: 70, order: "advance", orderTarget: { lng: 2.35, lat: 48.85 }, marchTo: { lng: 2.35, lat: 48.85 } },
      // A strong French army almost 300 km from Paris and off the Prussian line of
      // march: out of battle reach, but near enough to defend the province.
      { id: "f-1", name: "1st France Army", owner: "France", lng: 5.0, lat: 47.0, divisions: [{ id: "f-inf", type: "infantry", men: 25000 }], quality: 60, order: "hold" },
    ],
  });
  const after = runArmyTurn(world, { fromDate: "2020-01-01", toDate: "2020-01-20", places: catalog, rng: fixedRng(0.5) });
  assert.equal(after.armyBattles.length, 0, "no battle was fought");
  assert.equal((after.armyOccupations || []).length, 0, "the strong army near by defended the province");
  assert.equal(after.regionOwnershipOverrides.REG_FRANCE, "France");
});

test("the battle is fought once per pair, not twice in the same period", () => {
  const world = warWorld({
    armies: [
      { id: "p-1", name: "1st Prussia Army", owner: "Prussia", lng: 7, lat: 50, divisions: [{ id: "p-inf", type: "infantry", men: 30000 }], quality: 70 },
      { id: "f-1", name: "1st France Army", owner: "France", lng: 7.05, lat: 50, divisions: [{ id: "f-inf", type: "infantry", men: 8000 }], quality: 60 },
    ],
  });
  const after = runArmyTurn(world, { fromDate: "1866-07-01", toDate: "1866-07-08", places, rng: fixedRng(0.5) });
  assert.equal(after.armyBattles.length, 1);
  assert.ok(ARMY_MEETING_KM > 0);
});

test("a war raises named armies from a catalog that gives bounds but no lng/lat", () => {
  // runtime/assets.js loadRegionCatalog gives stock regions their bounding box
  // only; the turn must still find each country's home and raise its armies.
  const boxed = [
    { id: "REG_FRANCE", name: "Ile-de-France", country: "France", bakedOwner: "France", countryCode: "FRA", bounds: [[1.5, 48.1], [3.2, 49.2]] },
    { id: "REG_SPAIN", name: "Castilla", country: "Spain", bakedOwner: "Spain", countryCode: "ESP", bounds: [[-4.5, 39.5], [-2.5, 41.2]] },
  ];
  const world = warWorld({
    wars: [{ id: "war-1", status: "active", sideA: ["France"], sideB: ["Spain"] }],
    regionOwnershipOverrides: { REG_FRANCE: "France", REG_SPAIN: "Spain" },
    countryStats: {
      France: { population: { total: 60e6 }, military: { quality: 70, technology: 60, spending: 55, land: 70 } },
      Spain: { population: { total: 45e6 }, military: { quality: 60, technology: 60, spending: 60, land: 80 } },
    },
  });
  assert.equal(homeOf(world, "France", boxed).regionName, "Ile-de-France");
  const after = runArmyTurn(world, { fromDate: "2016-01-31", toDate: "2016-02-07", places: boxed, rng: fixedRng(0.5) });
  assert.ok(after.armies.some((army) => army.owner === "France"), "France raised an army");
  assert.ok(after.armies.some((army) => army.owner === "Spain"), "Spain raised an army");
});

test("an army's objective retargets to a current enemy after peace with an old one", () => {
  const world = warWorld({
    wars: [
      { id: "war-1", status: "active", sideA: ["France"], sideB: ["Italy"] },
      { id: "war-2", status: "ended", sideA: ["France"], sideB: ["Spain"] },
    ],
    armies: [{ id: "f-1", name: "2nd France Army", owner: "France", objective: "Seek the enemy (Spain)", lng: 2.35, lat: 48.85, order: "hold", divisions: [{ id: "f-inf", type: "infantry", men: 12000 }] }],
  });
  const after = runArmyTurn(world, { fromDate: "2016-03-01", toDate: "2016-03-08", places, rng: fixedRng(0.5) });
  const army = after.armies.find((entry) => entry.id === "f-1");
  assert.ok(army, "France is still at war with Italy, so its army stays");
  assert.match(army.objective, /Italy/);
  assert.equal(army.objective.includes("Spain"), false, "the old enemy is gone from the objective");
});

test("a raised army records what its size was based on and how long it still musters", () => {
  const first = runArmyTurn(warWorld(), { fromDate: "1866-07-01", toDate: "1866-07-02", places, rng: fixedRng(0.5) });
  const army = first.armies.find((entry) => entry.owner === "Prussia");
  const basis = army.sizeBasis;
  assert.ok(basis, "the size basis is kept on the army");
  assert.ok(basis.people > 0 && basis.manpowerShare > 0 && basis.fitMen > 0 && basis.landFactor > 0 && basis.basePotential > 0 && basis.potential > 0 && basis.fieldForce > 0);
  assert.equal(basis.basePotential, 9);
  assert.ok(Math.abs(basis.potential - basis.basePotential * basis.landFactor * basis.reform) < 0.01, "its land and reform scale the age's base potential");
  const report = armyMusterReport(army, basis.musterDailyShare);
  assert.equal(report.mustering, true);
  assert.ok(report.percent < 100 && report.days >= 1);
  const block = armiesPromptBlock(first, { gameDate: "1866-07-02" });
  assert.match(block, /mustering \d+% → 100% in \d+ days? to \d+ men/);
  assert.match(block, /divisions: [\d,]+ infantry/);
});

test("a story event that retells a battle the game wrote is dropped", () => {
  const armyEvents = [{ id: "army-b1", source: "army", title: "Battle of Bohemia: Prussia wins", description: "The 1st Prussia Army of Prussia beat the 1st France Army of France at Bohemia.", places: [{ kind: "region", name: "Bohemia" }], combatants: ["Prussia", "France"] }];
  const story = [
    { id: "s1", title: "Prussian Forces Secure a Decisive Victory at the Battle of Bohemia", description: "The 1st Prussia Army defeated the French at Bohemia." },
    { id: "s2", title: "Prussia raises taxes", description: "The chamber approves a new budget." },
    { id: "s3", source: "army", title: "Battle of Bohemia: Prussia wins" },
  ];
  assert.deepEqual(withoutArmyStoryDuplicates(story, armyEvents).map((event) => event.id), ["s2", "s3"]);
  // A siege: the story names the city, not the map region the engine recorded.
  const sieges = [{ id: "army-s1", source: "army", title: "France besieges Biarritz", description: "3rd France Army has laid siege to Biarritz held by Spain.", places: [{ kind: "region", name: "Comunidad Foral de Navarra" }], combatants: ["France", "Spain"] }];
  const storySiege = [
    { id: "a1", title: "3rd France Army Lays Siege to Biarritz as Northern Offensive Deepens", description: "The 3rd France Army closed in on Biarritz." },
    { id: "a2", title: "Spain answers the French advance", description: "The cabinet meets in Madrid." },
  ];
  assert.deepEqual(withoutArmyStoryDuplicates(storySiege, sieges).map((event) => event.id), ["a2"]);
});
