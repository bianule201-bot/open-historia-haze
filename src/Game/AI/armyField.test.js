/*! Open Historia — the named armies' war rules: routes, rest, destruction, reinforcements, sieges: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/AI/armyField.test.js
import test from "node:test";
import assert from "node:assert/strict";

import {
  ARMY_REST_DAYS,
  applySharedLossToArmy,
  armyMen,
  battleDestroysArmy,
  normalizeArmies,
  normalizeArmyBattles,
  recoverArmy,
  resolveBattle,
  setArmyOrder,
} from "../../runtime/armies.js";
import { siegeProgressPerDay } from "./armyField.js";
import { armiesPostureText, armiesPromptBlock, armyTurnEvents, runArmyTurn } from "./armyTurn.js";
import { wearinessOf } from "../../runtime/warWeariness.js";

const fixedRng = (value = 0.5) => () => value;

const places = [
  { id: "REG_PRUSSIA", name: "Brandenburg", country: "Prussia", lng: 13.4, lat: 52.5 },
  { id: "REG_FRANCE", name: "Île-de-France", country: "France", lng: 2.35, lat: 48.85 },
  { id: "REG_BOHEMIA", name: "Bohemia", country: "Austria", lng: 15.0, lat: 50.0 },
  { id: "REG_SPAIN", name: "Madrid", country: "Spain", lng: -3.7, lat: 40.4 },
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
  regionOwnershipOverrides: { REG_PRUSSIA: "Prussia", REG_FRANCE: "France" },
  countryStats: small,
  polityOverrides: {},
  units: [],
  markers: [],
  ...extra,
});
const prussian = (id, extra = {}) => ({
  id, name: `1st Prussia Army ${id}`, owner: "Prussia", lng: 7, lat: 50,
  divisions: [{ id: `${id}-inf`, type: "infantry", men: 12000 }], quality: 70, ...extra,
});
const french = (id, extra = {}) => ({
  id, name: `1st France Army ${id}`, owner: "France", lng: 2, lat: 48,
  divisions: [{ id: `${id}-inf`, type: "infantry", men: 9000 }], quality: 60, ...extra,
});

// ---- routes and waypoints ----------------------------------------------------------------

test("an advance order follows its waypoints in turn, then ends in hold", () => {
  const army = prussian("p-1", {
    order: "advance",
    route: [{ lng: 7.5, lat: 50 }, { lng: 8.0, lat: 50 }],
    orderTarget: { lng: 8.0, lat: 50 },
    marchTo: { lng: 7.5, lat: 50 },
  });
  const world = warWorld({ armies: [army, french("f-1", { order: "hold" })] });
  const one = runArmyTurn(world, { fromDate: "1900-01-01", toDate: "1900-01-02", places, rng: fixedRng() });
  const marching = one.armies.find((entry) => entry.id === "p-1");
  assert.equal(marching.order, "advance");
  assert.deepEqual(marching.route.map((point) => point.lng), [7.5, 8.0], "it has not reached the first waypoint yet");
  assert.ok(marching.lng > 7.3 && marching.lng < 7.5);
  const four = runArmyTurn(world, { fromDate: "1900-01-01", toDate: "1900-01-05", places, rng: fixedRng() });
  const arrived = four.armies.find((entry) => entry.id === "p-1");
  assert.equal(arrived.lng, 8.0, "it reached the last waypoint");
  assert.equal(arrived.lat, 50);
  assert.equal(arrived.order, "hold");
  assert.deepEqual(arrived.route, []);
  assert.equal(arrived.orderTarget, null);
});

test("a second advance click adds a waypoint; another order clears the road; an order rouses a routed army", () => {
  const base = normalizeArmies([prussian("p-1", { status: "routed" })])[0];
  const first = setArmyOrder(base, "advance", { lng: 8, lat: 50, date: "1900-01-01" });
  assert.equal(first.status, "ready", "the player's order rouses a routed army");
  assert.deepEqual(first.route, [{ lng: 8, lat: 50 }]);
  assert.deepEqual(first.orderTarget, { lng: 8, lat: 50 });
  const second = setArmyOrder(first, "advance", { lng: 9.5, lat: 51, date: "1900-01-02" });
  assert.equal(second.route.length, 2);
  assert.deepEqual(second.route[1], { lng: 9.5, lat: 51 });
  assert.deepEqual(second.orderTarget, { lng: 9.5, lat: 51 }, "the destination is the last waypoint");
  assert.deepEqual(second.marchTo, { lng: 8, lat: 50 }, "the arrow points to the next waypoint");
  const held = setArmyOrder(second, "hold", { date: "1900-01-03" });
  assert.deepEqual(held.route, []);
  assert.equal(held.orderTarget, null);
  assert.equal(held.marchTo, null);
});

// ---- rest and recovery -------------------------------------------------------------------

test("a routed army rests and recovers its men, and is ready again after 14 days", () => {
  const world = warWorld({
    places: [places[0]],
    armies: [prussian("p-1", {
      status: "routed",
      divisions: [{ id: "p-1-inf", type: "infantry", men: 6000 }],
      authorizedMen: 12000,
    })],
  });
  const five = runArmyTurn(world, { fromDate: "1900-01-01", toDate: "1900-01-06", places: [places[0]], rng: fixedRng() });
  const resting = five.armies.find((entry) => entry.id === "p-1");
  assert.equal(resting.status, "routed");
  assert.equal(resting.restDays, 5);
  assert.equal(armyMen(resting), 6000 + 5 * 360, "3% of its full strength in men back each day");
  const events = armyTurnEvents(world, five, { date: "1900-01-06" });
  assert.ok(events.some((event) => /rests at/.test(event.title)), "the timeline says the army rests");
  const done = runArmyTurn(five, { fromDate: "1900-01-06", toDate: "1900-01-15", places: [places[0]], rng: fixedRng() });
  const ready = done.armies.find((entry) => entry.id === "p-1");
  assert.equal(ready.status, "ready", "after 14 days of rest the army is ready again");
  assert.equal(ready.restDays, 0);
  assert.equal(armyMen(ready), 6000 + ARMY_REST_DAYS * 360);
  const readyEvents = armyTurnEvents(five, done, { date: "1900-01-15" });
  assert.ok(readyEvents.some((event) => /is ready again/.test(event.title)), "the timeline says the army is ready again");
  // recoverArmy never goes past its full strength.
  let grown = normalizeArmies([prussian("q-1", { divisions: [{ id: "q", type: "infantry", men: 11000 }], authorizedMen: 12000 })])[0];
  for (let day = 0; day < 10; day += 1) grown = recoverArmy(grown, 1);
  assert.equal(armyMen(grown), 12000);
});

// ---- destruction rules -------------------------------------------------------------------

test("the destruction rules: wiped out, a decisive defeat, too few men left, or caught while routed", () => {
  const army = (status = "ready") => normalizeArmies([prussian("p-1", { status })])[0];
  const rule = (before, after, side, extra = {}) => battleDestroysArmy({
    before, after, side, key: "attacker", winnerKey: "defender", verdictLabel: "Victory", ...extra,
  });
  assert.equal(battleDestroysArmy({ before: army(), after: null, side: { menBefore: 12000, menLost: 12000 }, key: "attacker", winnerKey: "defender" }), true, "no man left");
  assert.equal(rule(army(), army(), { menBefore: 12000, menLost: 7200 }, { verdictLabel: "Decisive victory" }), true, "a decisive defeat that lost 60% of the men");
  assert.equal(rule(army(), army(), { menBefore: 12000, menLost: 7200 }, { verdictLabel: "Victory" }), false, "a plain victory does not destroy the beaten army");
  const tiny = normalizeArmies([prussian("t-1", { divisions: [{ id: "t", type: "infantry", men: 400 }] })])[0];
  const thin = normalizeArmies([prussian("t-2", { divisions: [{ id: "t", type: "infantry", men: 1500 }] })])[0];
  assert.equal(rule(army(), tiny, { menBefore: 3000, menLost: 2600 }), true, "fewer than 500 men left");
  assert.equal(rule(army(), thin, { menBefore: 20000, menLost: 18500 }), true, "fewer than a tenth left");
  assert.equal(rule(army(), army(), { menBefore: 12000, menLost: 7000 }), false, "5000 men left of 12000 is not destroyed");
  assert.equal(rule(army(), army(), { menBefore: 12000, menLost: 6000 }, { verdictLabel: "Decisive victory", key: "defender", winnerKey: "defender" }), false, "the winner is never destroyed by the rule");
  assert.equal(rule(army("routed"), army("routed"), { menBefore: 10000, menLost: 2900 }), false, "caught while routed, under 30% lost");
  assert.equal(rule(army("routed"), army("routed"), { menBefore: 10000, menLost: 3000 }), true, "caught while routed, 30% lost");
  // Reinforcements lose their own share of the men.
  const helper = normalizeArmies([prussian("h-1", { divisions: [{ id: "h", type: "infantry", men: 5000 }] })])[0];
  const kept = applySharedLossToArmy(helper, 0.2, { routed: true });
  assert.equal(armyMen(kept), 4000);
  assert.equal(kept.status, "routed");
  assert.equal(applySharedLossToArmy(helper, 1), null, "a reinforcement with every man lost is gone");
});

// ---- reinforcements ----------------------------------------------------------------------

test("nearby friendly armies join a battle and take the same share of loss, at most three a side", () => {
  const force = (id, owner, men, extra = {}) => normalizeArmies([{
    id, name: id, owner, lng: 7, lat: 50, divisions: [{ id: `${id}-inf`, type: "infantry", men }], quality: 60, ...extra,
  }])[0];
  const helpers = [1, 2, 3, 4, 5].map((n) => force(`h${n}`, "Prussia", 3000));
  const battle = resolveBattle({
    attacker: force("a-1", "Prussia", 10000, { quality: 70 }),
    defender: force("d-1", "France", 10000),
    reinforcements: { attacker: helpers, defender: [] },
    date: "1900-01-01",
    rng: () => 0.5,
  });
  const joined = battle.sides.attacker.reinforcements ?? [];
  assert.equal(joined.length, 3, "at most three reinforcements a side");
  for (const row of joined) {
    assert.equal(row.menBefore, 3000);
    assert.ok(row.menLost > 0);
    assert.equal(row.menAfter, row.menBefore - row.menLost);
  }
  const own = battle.sides.attacker;
  assert.equal(own.divisions.reduce((sum, entry) => sum + entry.menLost, 0), own.menLost, "the side's own loss still adds up");
  assert.equal(battle.totalMenBefore, 10000 + 10000 + 3 * 3000, "the totals count the joined armies");
  assert.equal(battle.totalMenLost, battle.sides.attacker.menLost + battle.sides.defender.menLost + joined.reduce((sum, row) => sum + row.menLost, 0));
});

test("a friendly army within reach joins a battle in the turn and takes losses", () => {
  const world = warWorld({
    armies: [
      prussian("p-1", { lng: 7, lat: 50 }),
      french("f-1", { lng: 7.2, lat: 50, order: "hold" }),
      french("f-2", { lng: 9, lat: 50, order: "hold", divisions: [{ id: "f2-inf", type: "infantry", men: 8000 }] }),
    ],
  });
  const after = runArmyTurn(world, { fromDate: "1900-01-01", toDate: "1900-01-02", places, rng: fixedRng() });
  assert.equal(after.armyBattles.length, 1, "one battle, not two");
  const battle = after.armyBattles[0];
  assert.equal(battle.sides.defender.armyId, "f-1");
  const joined = battle.sides.defender.reinforcements ?? [];
  assert.equal(joined.length, 1);
  assert.equal(joined[0].armyId, "f-2");
  const f2 = after.armies.find((army) => army.id === "f-2");
  assert.ok(!f2 || armyMen(f2) < 8000, "the joined army took its share of the loss");
  // The saved battle keeps the joined army, and the totals count its men.
  const [kept] = normalizeArmyBattles([battle]);
  assert.equal(kept.sides.defender.reinforcements?.length, 1, "the joined army survives the world's normalizer");
  assert.equal(kept.sides.defender.reinforcements[0].armyId, "f-2");
  assert.equal(kept.totalMenBefore, battle.sides.attacker.menBefore + battle.sides.defender.menBefore + joined[0].menBefore);
  assert.equal(kept.totalMenLost, battle.sides.attacker.menLost + battle.sides.defender.menLost + joined[0].menLost);
  // The battle event names the army that joined.
  const events = armyTurnEvents(world, after, { date: "1900-01-02" });
  assert.ok(events.some((event) => /Reinforcements joined the battle: .*f-2/.test(event.description)), "the event names the joined army");
});

// ---- catching a routed army --------------------------------------------------------------

test("an enemy army on the march catches a routed army and fights it again; a holding army lets it go", () => {
  const catchWorld = (order) => warWorld({
    armies: [
      prussian("p-1", { lng: 8, lat: 50, status: "routed" }),
      french("f-1", { lng: 8.3, lat: 50, order, divisions: [{ id: "f-1-inf", type: "infantry", men: 14000 }], quality: 85 }),
    ],
  });
  const caught = runArmyTurn(catchWorld(""), { fromDate: "1900-01-01", toDate: "1900-01-02", places, rng: fixedRng() });
  assert.equal(caught.armyBattles.length, 1, "the marching army caught the routed army");
  assert.equal(caught.armyBattles[0].sides.attacker.armyId, "f-1");
  assert.equal(caught.armyBattles[0].sides.defender.armyId, "p-1");
  const looser = runArmyTurn(catchWorld("hold"), { fromDate: "1900-01-01", toDate: "1900-01-02", places, rng: fixedRng() });
  assert.equal(looser.armyBattles.length, 0, "a holding army does not chase a routed army");
  assert.ok(looser.armies.some((army) => army.id === "p-1" && army.status === "routed"));
});

// ---- sieges ------------------------------------------------------------------------------

const paris = { name: "Paris", lng: 2.35, lat: 48.85, population: 1200000, capital: true };
const siegeWorld = (extra = {}) => warWorld({
  cities: [paris],
  regionOwnershipOverrides: { REG_PRUSSIA: "Prussia", REG_FRANCE: "France" },
  armies: [
    prussian("p-1", {
      lng: 2.6, lat: 48.85, order: "hold",
      divisions: [{ id: "p-inf", type: "infantry", men: 16000 }, { id: "p-art", type: "artillery", men: 4000 }],
    }),
    french("f-1", { lng: -3, lat: 44, order: "hold" }),
  ],
  ...extra,
});

test("guns of the age speed a siege: none, catapults before 1500, cannons from 1500", () => {
  const plain = { divisions: [{ id: "a", type: "infantry", men: 12000 }] };
  const guns = { divisions: [{ id: "b", type: "infantry", men: 8000 }, { id: "c", type: "artillery", men: 4000 }] };
  const noGuns = siegeProgressPerDay(plain, { gunpowder: true });
  const catapults = siegeProgressPerDay(guns, { gunpowder: false });
  const cannons = siegeProgressPerDay(guns, { gunpowder: true });
  assert.equal(noGuns, 100 / 40, "a plain siege takes 40 days");
  assert.ok(catapults > noGuns && catapults < cannons, "catapults help a little, cannons help more");
  assert.equal(cannons, (100 / 40) * 1.75);
});

test("an army before an enemy capital besieges it; at 100% the city falls, its province is occupied and its country is pushed hard toward peace", () => {
  const world = siegeWorld();
  const one = runArmyTurn(world, { fromDate: "1900-01-01", toDate: "1900-01-02", places, cities: [paris], rng: fixedRng() });
  const siege = one.armySieges?.[0];
  assert.ok(siege, "a siege was laid");
  assert.equal(siege.city, "Paris");
  assert.equal(siege.besieger, "Prussia");
  assert.equal(siege.owner, "France");
  assert.equal(siege.capital, true);
  assert.equal(siege.captured, undefined);
  assert.ok(Math.abs(siege.progress - 4.4) < 0.05, `progress after one day with cannons: ${siege.progress}`);
  assert.equal(siege.captured, undefined, "the city has not fallen yet");
  const begun = armyTurnEvents(world, one, { date: "1900-01-02" });
  const begunEvent = begun.find((event) => /besieges Paris/.test(event.title));
  assert.ok(begunEvent, "the timeline says the siege began");
  assert.match(begunEvent.description, /at 4%/);
  const ten = runArmyTurn(world, { fromDate: "1900-01-01", toDate: "1900-01-11", places, cities: [paris], rng: fixedRng() });
  assert.ok(ten.armySieges[0].progress > 40 && ten.armySieges[0].progress < 48);
  assert.equal((ten.armySieges ?? []).filter((entry) => entry.captured).length, 0, "Paris still holds after ten days");
  assert.equal(wearinessOf(ten.warWeariness, "France"), 0, "no weariness yet");
  const later = runArmyTurn(world, { fromDate: "1900-01-01", toDate: "1900-01-26", places, cities: [paris], rng: fixedRng() });
  const fallen = later.armySieges.find((entry) => entry.city === "Paris" && entry.captured);
  assert.ok(fallen, "the captured city stays in the record");
  assert.equal(fallen.progress, 100);
  assert.equal(fallen.capital, true);
  assert.equal(later.regionOwnershipOverrides.REG_FRANCE, "Prussia", "the city's province passes to the besieger");
  assert.equal(later.regionSovereigntyOverrides.REG_FRANCE, "France", "with a claim stripe for the lawful owner");
  assert.equal(wearinessOf(later.warWeariness, "France"), 25, "the fall of its capital pushes France hard toward peace");
  const events = armyTurnEvents(world, later, { date: "1900-01-26" });
  const fall = events.find((event) => /Paris has fallen to Prussia/.test(event.title));
  assert.ok(fall, "the timeline tells the city fell");
  assert.match(fall.description, /pushes France hard toward peace/);
  assert.ok(events.some((event) => /Prussia occupies Île-de-France/.test(event.title)), "the province is occupied");
  assert.match(armiesPostureText(later, "France"), /Paris, the capital of France, has fallen to Prussia; France is pushed hard toward peace/);
  assert.match(armiesPromptBlock(later), /Paris, the capital of France, has fallen to Prussia: France is pushed hard toward peace/);
  assert.ok(events.some((event) => event.id === `army-occupied-REG_FRANCE-19000126`));
});

test("an occupied province does not stop the siege of its city, and a siege won in one period tells both its start and its fall", () => {
  const world = warWorld({
    cities: [paris],
    regionOwnershipOverrides: { REG_PRUSSIA: "Prussia", REG_FRANCE: "Prussia" },
    regionSovereigntyOverrides: { REG_FRANCE: "France" },
    armies: [
      prussian("p-1", {
        lng: 2.6, lat: 48.85, order: "hold",
        divisions: [{ id: "p-inf", type: "infantry", men: 16000 }, { id: "p-art", type: "artillery", men: 4000 }],
      }),
      french("f-1", { lng: -3, lat: 44, order: "hold" }),
    ],
  });
  const after = runArmyTurn(world, { fromDate: "1900-01-01", toDate: "1900-01-30", places, cities: [paris], rng: fixedRng() });
  const fallen = (after.armySieges ?? []).find((entry) => entry.city === "Paris" && entry.captured);
  assert.ok(fallen, "the city still fell after a siege, though its province was already held");
  assert.equal(wearinessOf(after.warWeariness, "France"), 25, "the captured capital pushes France toward peace");
  const events = armyTurnEvents(world, after, { date: "1900-01-30" });
  assert.ok(events.some((event) => /Prussia besieges Paris/.test(event.title)), "the timeline says the siege began");
  assert.ok(events.some((event) => /Paris has fallen to Prussia/.test(event.title)), "the timeline says the city fell");
});

test("a relieving army near the city breaks a siege, and keeps a new one from starting", () => {
  const world = siegeWorld({
    armies: [
      prussian("p-1", {
        lng: 2.0, lat: 48.85, order: "hold",
        divisions: [{ id: "p-inf", type: "infantry", men: 16000 }, { id: "p-art", type: "artillery", men: 4000 }],
      }),
      french("f-2", { lng: 4.0, lat: 47.7, order: "hold", divisions: [{ id: "f2-inf", type: "infantry", men: 12000 }] }),
    ],
    armySieges: [{
      city: "Paris", lng: 2.35, lat: 48.85, regionId: "REG_FRANCE", regionName: "Île-de-France",
      owner: "France", besieger: "Prussia", armyId: "p-1", armyName: "1st Prussia Army p-1",
      capital: true, progress: 50, since: "1900-01-01", lastDate: "1900-01-10",
    }],
  });
  const after = runArmyTurn(world, { fromDate: "1900-01-11", toDate: "1900-01-12", places, cities: [paris], rng: fixedRng() });
  assert.equal(after.armyBattles.length, 0, "the relieving army and the besieger are out of battle reach");
  assert.equal((after.armySieges ?? []).filter((entry) => !entry.captured).length, 0, "the siege is broken and no new one starts");
  const events = armyTurnEvents(world, after, { date: "1900-01-12" });
  assert.ok(events.some((event) => /The siege of Paris is broken/.test(event.title)), "the timeline says the siege broke");
});

test("the general staff spreads a side across the front: different provinces, one army on the capital, and attacks only when strong enough", () => {
  const frontPlaces = [
    { id: "P_HOME", name: "Brandenburg", country: "Prussia", lng: 13, lat: 52 },
    { id: "F_1", name: "Nord", country: "France", lng: 2, lat: 50 },
    { id: "F_2", name: "Est", country: "France", lng: 6, lat: 48 },
    { id: "F_3", name: "Ouest", country: "France", lng: -2, lat: 47 },
    { id: "F_CAP", name: "Île-de-France", country: "France", lng: 2.35, lat: 48.85 },
  ];
  const berlin = { name: "Berlin", lng: 13, lat: 52, population: 2000000, capital: true };
  const paris = { name: "Paris", lng: 2.35, lat: 48.85, population: 2000000, capital: true };
  // Four Prussian staff armies at home; one huge French army far off in the south
  // that no Prussian army is strong enough to attack.
  const world = warWorld({
    places: frontPlaces,
    cities: [berlin, paris],
    regionOwnershipOverrides: { P_HOME: "Prussia", F_1: "France", F_2: "France", F_3: "France", F_CAP: "France" },
    armies: [
      prussian("p-1", { lng: 13, lat: 52 }),
      prussian("p-2", { lng: 13, lat: 52, divisions: [{ id: "p2-inf", type: "infantry", men: 12000 }] }),
      prussian("p-3", { lng: 13, lat: 52, divisions: [{ id: "p3-inf", type: "infantry", men: 12000 }] }),
      prussian("p-4", { lng: 13, lat: 52, divisions: [{ id: "p4-inf", type: "infantry", men: 12000 }] }),
      french("f-1", { lng: -3, lat: 42, order: "hold", divisions: [{ id: "f1-inf", type: "infantry", men: 90000 }], quality: 80 }),
    ],
  });
  const after = runArmyTurn(world, { fromDate: "1900-01-01", toDate: "1900-01-02", places: frontPlaces, cities: [berlin, paris], rng: fixedRng() });
  const targets = ["p-1", "p-2", "p-3", "p-4"].map((id) => {
    const army = after.armies.find((entry) => entry.id === id);
    return army?.marchTo ? `${Number(army.marchTo.lng).toFixed(2)},${Number(army.marchTo.lat).toFixed(2)}` : null;
  });
  assert.equal(targets.filter(Boolean).length, 4, "all four armies march with a target");
  assert.equal(new Set(targets).size, 4, `no two armies march on the same place: ${targets.join(" | ")}`);
  const capital = "2.35,48.85";
  assert.equal(targets.filter((target) => target === capital).length, 1, "only one army marches on the enemy capital");
  assert.ok(!targets.some((target) => target === "-3.00,42.00"), "no army attacks the far stronger enemy army");
  // Three of the four seek provinces.
  const provinceTargets = targets.filter((target) => ["2.00,50.00", "6.00,48.00", "-2.00,47.00"].includes(target));
  assert.equal(provinceTargets.length, 3, `three armies seek three different provinces: ${targets.join(" | ")}`);
  // A province already held is no longer available: the armies move on to the next ones.
  const movedWorld = {
    ...world,
    armies: world.armies.slice(0, 4),
    regionOwnershipOverrides: { ...world.regionOwnershipOverrides, F_1: "Prussia" },
  };
  const moved = runArmyTurn(movedWorld, { fromDate: "1900-01-01", toDate: "1900-01-02", places: frontPlaces, cities: [berlin, paris], rng: fixedRng() });
  assert.ok(!moved.armies.some((army) => army.marchTo && Number(army.marchTo.lng).toFixed(2) === "2.00" && Number(army.marchTo.lat).toFixed(2) === "50.00"), "no army marches on the province already taken");
});

test("the general staff sends an army to relieve its besieged capital", () => {
  const berlin = { name: "Berlin", lng: 13.4, lat: 52.5, population: 2000000, capital: true };
  const world = warWorld({
    cities: [berlin],
    armies: [
      prussian("p-1", { lng: 9, lat: 50, divisions: [{ id: "p-1-inf", type: "infantry", men: 20000 }] }),
      french("f-1", { lng: 13.5, lat: 52.5, order: "hold", divisions: [{ id: "f-1-inf", type: "infantry", men: 12000 }] }),
    ],
    armySieges: [{
      city: "Berlin", lng: 13.4, lat: 52.5, regionId: "REG_PRUSSIA", regionName: "Brandenburg",
      owner: "Prussia", besieger: "France", armyId: "f-1", armyName: "1st France Army f-1",
      capital: true, progress: 20, since: "1900-01-01", lastDate: "1900-01-10",
    }],
  });
  const after = runArmyTurn(world, { fromDate: "1900-01-11", toDate: "1900-01-12", places, cities: [berlin], rng: fixedRng() });
  const army = after.armies.find((entry) => entry.id === "p-1");
  assert.ok(army.lng > 9.2, "the army marched east toward Berlin, not west toward Paris");
  const siege = after.armySieges.find((entry) => entry.city === "Berlin" && !entry.captured);
  assert.ok(siege.progress > 20, "the siege went on while the relief army is still far");
});
