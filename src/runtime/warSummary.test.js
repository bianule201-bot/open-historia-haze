/*! Open Historia — the record of a war when it ends: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/warSummary.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { buildWarSummary, normalizeWarSummaries, warSummariesForCountry, withWarSummary } from "./warSummary.js";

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
      winner: "attacker",
      location: { regionName: "Klow", regionId: "b1" },
      sides: {
        attacker: { country: "Aland", armyName: "1st Aland Army", menBefore: 15000, menLost: 2000, menAfter: 13000, outcome: "victory" },
        defender: { country: "Borduria", armyName: "1st Borduria Army", menBefore: 12000, menLost: 4000, menAfter: 8000, outcome: "defeat" },
      },
    },
  ],
  armyOccupations: [{ regionId: "b2", regionName: "Szohod", occupier: "Aland", previousOwner: "Borduria" }],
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
