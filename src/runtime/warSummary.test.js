/*! Open Historia — the record of a war when it ends: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/warSummary.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { buildWarSummary, normalizeWarSummaries, normalizeWarSummary, warSummariesForCountry, withWarStory, withWarSummary } from "./warSummary.js";

const WAR = { id: "war-1", title: "The Border War", sideA: ["Aland"], sideB: ["Borduria"], startedDate: "1914-03-01", status: "ended" };
const world = (extra = {}) => ({
  wars: [WAR],
  armies: [
    { id: "a-1", name: "1st Aland Army", owner: "Aland", lng: 1, lat: 1, divisions: [{ id: "d1", type: "infantry", men: 12000 }], authorizedMen: 15000 },
    { id: "b-1", name: "1st Borduria Army", owner: "Borduria", lng: 2, lat: 2, divisions: [{ id: "d2", type: "infantry", men: 8000 }], authorizedMen: 12000 },
  ],
  armyBattles: [
    {
      id: "battle-1",
      name: "Battle of Klow",
      date: "1914-06-02",
      winner: "attacker",
      location: { regionName: "Klow", regionId: "b1" },
      sides: {
        attacker: { country: "Aland", armyId: "a-1", armyName: "1st Aland Army", commander: "General von Stein", menBefore: 15000, menLost: 2000, menAfter: 13000, outcome: "victory" },
        defender: { country: "Borduria", armyId: "b-1", armyName: "1st Borduria Army", commander: "General Moreau", menBefore: 12000, menLost: 4000, menAfter: 8000, outcome: "defeat" },
      },
    },
  ],
  armyOccupations: [{ regionId: "b2", regionName: "Szohod", occupier: "Aland", previousOwner: "Borduria", armyId: "a-1", armyName: "1st Aland Army" }],
  ...extra,
});

test("a war summary counts the men mobilised, the losses, the battles and the places taken on each side", () => {
  const summary = buildWarSummary(world(), WAR, { date: "1915-01-10", round: 9, territory: "restored" });
  assert.equal(summary.title, "The Border War");
  assert.deepEqual(summary.sides, [["Aland"], ["Borduria"]]);
  const [aland, borduria] = summary.rows;
  // Mobilised: the men under arms at the end plus the dead.
  assert.equal(aland.mobilised, 14000);
  assert.equal(aland.casualties, 2000);
  assert.equal(aland.battlesWon, 1);
  assert.equal(aland.battlesLost, 0);
  assert.deepEqual(aland.captured, ["Klow", "Szohod"]);
  assert.equal(borduria.mobilised, 12000);
  assert.equal(borduria.casualties, 4000);
  assert.equal(borduria.battlesWon, 0);
  assert.equal(borduria.battlesLost, 1);
  assert.deepEqual(borduria.captured, []);
  assert.equal(summary.territory, "restored");
  // A region the peace ceded by name goes to the side that took it, once.
  const ceded = buildWarSummary(world(), WAR, { date: "1915-01-10", round: 9, territory: "as held", ceded: ["Szohod", "Klow", "Wesk"], cededTo: "Aland" });
  assert.deepEqual(ceded.rows[0].captured, ["Klow", "Szohod", "Wesk"]);
  // A war of other countries makes no record for them.
  assert.equal(buildWarSummary(world(), { id: "w2", sideA: ["Aland"], sideB: [] }), null);
});

test("the records are kept on the world, newest last, without duplicates, and read back for a country", () => {
  const first = buildWarSummary(world(), WAR, { date: "1915-01-10", round: 9 });
  let state = withWarSummary(world(), first);
  state = withWarSummary(state, first);
  assert.equal(state.warSummaries.length, 1, "the same record once");
  const other = { ...first, id: "war-summary:war-2:1916-02-01", warId: "war-2", title: "The Second War", date: "1916-02-01", sides: [["Cisland"], ["Dorland"]], rows: first.rows.map((row) => ({ ...row, lead: row.side === 0 ? "Cisland" : "Dorland", members: row.side === 0 ? ["Cisland"] : ["Dorland"] })) };
  state = withWarSummary(state, other);
  assert.equal(normalizeWarSummaries(state.warSummaries).length, 2);
  assert.deepEqual(warSummariesForCountry(state, "Aland").map((entry) => entry.title), ["The Border War"]);
  assert.deepEqual(warSummariesForCountry(state, "Cisland").map((entry) => entry.title), ["The Second War"]);
  assert.deepEqual(warSummariesForCountry(state, "Nobody"), []);
  assert.deepEqual(normalizeWarSummaries("junk"), []);
});

test("without a ledger the summary counts the war's length, men left, biggest battle, bloodiest day and generals from the battles kept", () => {
  const summary = buildWarSummary(world(), WAR, { date: "1915-01-10", round: 9 });
  assert.equal(summary.durationDays, 315);
  assert.deepEqual(summary.rows.map((row) => [row.menLeft, row.weariness]), [[12000, 0], [8000, 0]]);
  assert.deepEqual(summary.biggestBattle, { name: "Battle of Klow", date: "1914-06-02", men: 27000, place: "Klow" });
  assert.deepEqual(summary.bloodiestDay, { date: "1914-06-02", men: 6000 });
  assert.equal(summary.longestSiege, null);
  assert.equal(summary.story, null);
  const [best, second] = summary.generals;
  assert.deepEqual([best.name, best.country, best.side, best.battles, best.wins, best.losses], ["General von Stein", "Aland", 0, 1, 1, 0]);
  assert.equal(best.menCommanded, 15000);
  assert.equal(best.ownLost, 2000);
  assert.equal(best.enemyLost, 4000);
  assert.equal(best.placesTaken, 1, "Szohod is credited to the army that holds it");
  assert.equal(best.title, "Finest commander of the war");
  assert.deepEqual([second.name, second.country, second.side, second.wins, second.losses, second.enemyLost, second.title], ["General Moreau", "Borduria", 1, 0, 1, 2000, ""]);
});

test("a ledger gives the whole war's totals, capitals, sieges and best generals, top three a side, without counting a place twice", () => {
  const ledger = {
    warId: "war-1",
    title: "The Border War",
    startedDate: "1914-03-01",
    updatedDate: "1915-01-10",
    battles: 7,
    casualties: [{ country: "Aland", men: 9000 }, { country: "Borduria", men: 15000 }],
    captures: [
      { country: "Aland", place: "Klow", date: "1914-06-02", capital: false, armyId: "a-1" },
      { country: "Aland", place: "Szohod", date: "1914-08-01", capital: true, armyId: "a-2" },
    ],
    siegesWon: [{ country: "Aland", city: "Szohod", date: "1914-08-01", days: 44 }, { country: "Aland", city: "Klow", date: "1914-06-02", days: 12 }],
    generals: [
      { key: "aland|stein", name: "General von Stein", commander: "General von Stein", country: "Aland", armyName: "1st Aland Army", armyId: "a-1", battles: 4, wins: 3, losses: 1, menCommanded: 40000, ownLost: 5000, enemyLost: 9000, placesTaken: 3, xp: 70 },
      { key: "aland|moreau", name: "General Moreau", commander: "General Moreau", country: "Aland", armyName: "2nd Aland Army", armyId: "a-2", battles: 3, wins: 2, losses: 1, menCommanded: 30000, ownLost: 3000, enemyLost: 5000, placesTaken: 1, xp: 40 },
      { key: "aland|third", name: "General Third", commander: "General Third", country: "Aland", armyName: "3rd Aland Army", armyId: "a-3", battles: 2, wins: 0, losses: 2, menCommanded: 20000, ownLost: 1000, enemyLost: 2000, placesTaken: 0, xp: 5 },
      { key: "aland|fourth", name: "General Fourth", commander: "General Fourth", country: "Aland", armyName: "4th Aland Army", armyId: "a-4", battles: 1, wins: 0, losses: 1, menCommanded: 10000, ownLost: 0, enemyLost: 1000, placesTaken: 0, xp: 0 },
      { key: "borduria|moreau", name: "General Moreau", commander: "General Moreau", country: "Borduria", armyName: "1st Borduria Army", armyId: "b-1", battles: 5, wins: 2, losses: 3, menCommanded: 50000, ownLost: 12000, enemyLost: 7000, placesTaken: 0, xp: 60 },
    ],
    peakMen: [{ country: "Aland", men: 30000 }, { country: "Borduria", men: 26000 }],
  };
  const summary = buildWarSummary(world({ warLedgers: [ledger] }), WAR, { date: "1915-01-10", round: 9, territory: "as held" });
  const [aland, borduria] = summary.rows;
  assert.equal(aland.casualties, 9000);
  assert.equal(aland.mobilised, 21000, "men left plus the dead");
  assert.equal(aland.menLeft, 12000);
  assert.equal(aland.battlesWon, 5);
  assert.equal(borduria.battlesWon, 2);
  assert.equal(borduria.battlesLost, 3);
  assert.equal(aland.battlesLost, 5);
  assert.deepEqual(borduria.casualties, 15000);
  assert.deepEqual(aland.capitalsTaken, ["Szohod"]);
  assert.equal(aland.peakMen, 30000);
  assert.deepEqual(aland.captured, ["Klow", "Szohod"], "each place once, even though the occupation is also on the world");
  assert.deepEqual(summary.longestSiege, { city: "Szohod", days: 44, country: "Aland", date: "1914-08-01" });
  assert.equal(summary.generals.filter((general) => general.side === 0).length, 3, "top three a side");
  assert.equal(summary.generals.some((general) => general.name === "General Fourth"), false);
  const alandGenerals = summary.generals.filter((general) => general.side === 0);
  assert.deepEqual(alandGenerals.map((general) => general.name), ["General von Stein", "General Moreau", "General Third"]);
  assert.equal(alandGenerals[0].title, "Finest commander of the war", "the best of the war is titled");
  assert.equal(alandGenerals[0].placesTaken, 3, "the ledger's own count, not counted twice");
  assert.equal(alandGenerals[0].xp, 70);
  assert.equal(summary.generals.find((general) => general.side === 1).title, "");
});

test("the AI-written account and its titles are kept in the record, and the record stays normal after a save and load", () => {
  const summary = buildWarSummary(world(), WAR, { date: "1915-01-10", round: 9 });
  const told = withWarStory(summary, {
    text: "The Border War lasted ten months. Aland won at Klow, and the old borders came back.",
    titles: [{ name: "General von Stein", title: "Hero of the Rhine" }, { name: "Nobody", title: "Ghost" }],
    date: "1915-01-10",
  });
  assert.equal(told.story.text, "The Border War lasted ten months. Aland won at Klow, and the old borders came back.");
  assert.equal(told.story.by, "ai");
  assert.equal(told.generals[0].title, "Hero of the Rhine");
  assert.equal(told.generals.some((general) => general.title === "Ghost"), false, "no title for a general not in the record");
  const saved = normalizeWarSummary(JSON.parse(JSON.stringify(told)));
  assert.deepEqual(saved.story, told.story);
  assert.equal(saved.generals[0].title, "Hero of the Rhine");
  assert.equal(saved.durationDays, 315);
  // No text leaves the record as it was, with no story section.
  assert.equal(withWarStory(summary, { text: "  ", titles: [] }).story, null);
  assert.equal(normalizeWarSummary({ ...summary, story: { text: "" } }).story, null);
});
