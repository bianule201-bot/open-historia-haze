// Run: node --test src/runtime/warOverview.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { buildWarOverview, isAtWar, warIsActive, warOverviewsFor } from "./warOverview.js";

const WAR = { id: "war-1", title: "The Great War", status: "active", startedDate: "1900-01-01", sideA: ["France", "Russia"], sideB: ["Germany"] };

const army = (id, owner, name, men, extra = {}) => ({
  id, owner, name, commander: `Gen ${owner}`, lng: 2, lat: 48, regionName: "Lorraine",
  divisions: [{ id: `${id}-i`, type: "infantry", men }], ...extra,
});

const world = {
  wars: [WAR, { id: "old", title: "Old War", status: "ended", sideA: ["France"], sideB: ["Spain"] }],
  armies: [
    army("fr-1", "France", "Army of the Rhine", 12000, { status: "marching", marchToName: "Mainz", authorizedMen: 15000 }),
    army("ru-1", "Russia", "Army of the East", 8000, { status: "ready" }),
    army("de-1", "Germany", "Army of the Saar", 9000, { status: "routed" }),
    army("es-1", "Spain", "Army of Spain", 5000),
  ],
  armySieges: [
    {
      id: "siege-mainz", city: "Mainz", lng: 8.27, lat: 50, regionName: "Rhineland", owner: "Germany", besieger: "France",
      armyId: "fr-1", armyName: "Army of the Rhine", progress: 62.4, since: "1900-01-05", lastDate: "1900-01-10",
      capital: false, armies: [{ armyId: "fr-1", armyName: "Army of the Rhine" }],
    },
    {
      id: "siege-old", city: "Paris", lng: 2.35, lat: 48.85, regionName: "Ile de France", owner: "France", besieger: "Spain",
      armyId: "es-1", armyName: "Army of Spain", progress: 100, captured: true, capturedDate: "1900-01-08",
      armies: [{ armyId: "es-1", armyName: "Army of Spain" }],
    },
  ],
  armyOccupations: [
    { regionId: "r1", regionName: "Lorraine", occupier: "France", previousOwner: "Germany", since: "1900-01-04", armyId: "fr-1", armyName: "Army of the Rhine" },
    { regionId: "r2", regionName: "Catalonia", occupier: "France", previousOwner: "Spain", since: "1900-01-03" },
  ],
  armyBattles: [
    {
      id: "b1", name: "Battle of Saarbrucken", date: "1900-01-06", winner: "attacker",
      verdict: { label: "Victory" }, location: { regionName: "Saarbrucken", regionId: "r3", lng: 7, lat: 49 },
      sides: {
        attacker: { country: "France", armyName: "Army of the Rhine", menBefore: 15000, menLost: 1200, outcome: "victory", reinforcements: [{ armyId: "ru-1", armyName: "Army of the East", country: "Russia", menBefore: 8000, menLost: 100 }] },
        defender: { country: "Germany", armyName: "Army of the Saar", menBefore: 10000, menLost: 3000, outcome: "defeat" },
      },
    },
    {
      id: "b2", name: "Battle of Metz", date: "1900-01-09", winner: "attacker",
      verdict: { label: "Pyrrhic victory" }, location: { regionName: "Metz", regionId: "r4" },
      sides: {
        attacker: { country: "Russia", armyName: "Army of the East", menBefore: 9000, menLost: 1500, outcome: "victory" },
        defender: { country: "Germany", armyName: "Army of the Saar", menBefore: 7000, menLost: 2000, outcome: "defeat" },
      },
    },
    {
      id: "b3", name: "Battle of Spain", date: "1900-01-07", winner: "attacker",
      verdict: { label: "Victory" }, location: { regionName: "Aragon" },
      sides: {
        attacker: { country: "France", armyName: "Army of Spain", menBefore: 5000, menLost: 900, outcome: "victory" },
        defender: { country: "Spain", armyName: "Army of Spain", menBefore: 4000, menLost: 800, outcome: "defeat" },
      },
    },
  ],
  warWeariness: [{ country: "France", value: 20 }, { country: "Russia", value: 10 }, { country: "Germany", value: 35 }],
};

test("a war is active unless its status ended it", () => {
  assert.equal(warIsActive(WAR), true);
  assert.equal(warIsActive({ id: "w", status: "active", sideA: ["A"], sideB: ["B"] }), true);
  assert.equal(warIsActive({ id: "w", status: "ended" }), false);
  assert.equal(warIsActive(null), false);
});

test("the overview groups armies, losses, battles, ground, sieges and weariness by side", () => {
  const view = buildWarOverview(world, WAR, { player: "France", date: "1900-01-11" });
  assert.equal(view.title, "The Great War");
  assert.equal(view.daysAtWar, 10);
  assert.equal(view.playerSide, 0);
  const [a, b] = view.rows;
  assert.deepEqual(a.countries, ["France", "Russia"]);
  assert.equal(a.armyCount, 2);
  assert.equal(a.men, 20000);
  assert.equal(a.losses, 1200 + 100 + 1500);
  assert.equal(a.battlesWon, 2);
  assert.equal(a.battlesLost, 0);
  assert.equal(a.weariness, 15);
  assert.equal(b.armyCount, 1);
  assert.equal(b.men, 9000);
  assert.equal(b.losses, 3000 + 2000);
  assert.equal(b.battlesWon, 0);
  assert.equal(b.battlesLost, 2);
  assert.equal(b.weariness, 35);
  // Occupations of other wars are left out; captured places include battle sites.
  assert.deepEqual(view.occupations.map((row) => row.regionName), ["Lorraine"]);
  assert.ok(a.captured.includes("Metz"));
  assert.ok(a.captured.includes("Saarbrucken"));
  assert.ok(a.captured.includes("Lorraine"));
  assert.ok(!a.captured.includes("Catalonia"));
  // Sieges: only those of this war, running first, progress rounded.
  assert.deepEqual(view.sieges.map((row) => row.city), ["Mainz"]);
  assert.equal(view.sieges[0].progress, 62);
  assert.equal(view.sieges[0].armies[0].armyId, "fr-1");
  // Battles newest first, and only this war's.
  assert.deepEqual(view.battles.map((row) => row.id), ["b2", "b1"]);
  assert.equal(view.battles[0].winnerSide, 0);
  assert.equal(view.battles[0].loserSide, 1);
  assert.equal(view.battles[0].loserLabel, "Defeat");
  // Armies carry the fields the panel shows, with the siege a target.
  const fr = view.armies[0].find((row) => row.id === "fr-1");
  assert.equal(fr.mustering, true);
  assert.equal(fr.siegeCity, "Mainz");
  assert.equal(fr.men, 12000);
  assert.equal(view.armies[1][0].status, "routed");
});

test("only the active wars of a country are listed, and at peace there are none", () => {
  assert.deepEqual(warOverviewsFor(world, "France").map((row) => row.id), ["war-1"]);
  assert.deepEqual(warOverviewsFor(world, "Spain").map((row) => row.id), []);
  assert.equal(isAtWar(world, "France"), true);
  assert.equal(isAtWar(world, "Spain"), false);
  assert.equal(isAtWar(world, ""), false);
});

test("missing data gives an empty but usable overview", () => {
  const view = buildWarOverview({}, { id: "w", status: "active", sideA: ["A"], sideB: ["B"] }, { player: "A" });
  assert.equal(view.armies[0].length, 0);
  assert.equal(view.sieges.length, 0);
  assert.equal(view.battles.length, 0);
  assert.equal(view.rows[0].weariness, 0);
  assert.equal(view.daysAtWar, 0);
  assert.equal(buildWarOverview(world, { id: "x", sideA: [], sideB: [] }), null);
});
