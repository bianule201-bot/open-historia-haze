/*! Open Historia — the running record of each war, kept turn by turn: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/warLedgers.test.js
import test from "node:test";
import assert from "node:assert/strict";

import { normalizeWarLedgers, warForCountries, withWarLedgersTurn } from "./warLedgers.js";

const wars = [{ id: "war-1", title: "The Great War", status: "active", sideA: ["Prussia"], sideB: ["France"], startedDate: "1866-06-01" }];
const battle = {
  id: "army-battle-19000702-p1-f1",
  name: "Battle of the Saar",
  date: "1900-07-02",
  winner: "attacker",
  sides: {
    attacker: { country: "Prussia", armyName: "1st Prussia Army", armyId: "p-1", commander: "General von Stein", menBefore: 12000, menLost: 1200, reinforcements: [{ country: "Prussia", menLost: 100 }] },
    defender: { country: "France", armyName: "1st France Army", armyId: "f-1", commander: "Maréchal Foch", menBefore: 9000, menLost: 4000, reinforcements: [] },
  },
};

test("a war's ledger folds in battles, general records, captures and peak men", () => {
  const before = { wars, armyBattles: [], armyOccupations: [], armySieges: [], armies: [] };
  const after = {
    wars,
    armyBattles: [battle],
    armyOccupations: [{ regionId: "REG_SAAR", regionName: "Saarland", occupier: "Prussia", previousOwner: "France", armyId: "p-1", armyName: "1st Prussia Army", since: "1900-07-02" }],
    armySieges: [{ city: "Metz", owner: "France", besieger: "Prussia", armyId: "p-1", armyName: "1st Prussia Army", since: "1900-06-20", captured: true, capturedDate: "1900-07-02", capital: false }],
    armies: [{ id: "p-1", owner: "Prussia", commander: "General von Stein", divisions: [{ men: 10700 }] }, { id: "f-1", owner: "France", commander: "Maréchal Foch", divisions: [{ men: 5000 }] }],
  };
  const world = withWarLedgersTurn({ ...before, warLedgers: [] }, before, after, { date: "1900-07-05" });
  const [ledger] = normalizeWarLedgers(world.warLedgers);
  assert.equal(ledger.warId, "war-1");
  assert.equal(ledger.battles, 1);
  assert.equal(ledger.updatedDate, "1900-07-05");
  assert.deepEqual(ledger.casualties.sort((a, b) => a.country.localeCompare(b.country)), [
    { country: "France", men: 4000 },
    { country: "Prussia", men: 1300 },
  ]);
  const stein = ledger.generals.find((entry) => entry.commander === "General von Stein");
  const foch = ledger.generals.find((entry) => entry.commander === "Maréchal Foch");
  assert.equal(stein.wins, 1);
  assert.equal(stein.battles, 1);
  assert.equal(stein.enemyLost, 4000);
  assert.equal(stein.placesTaken, 2, "the province it occupied and the city it took");
  assert.equal(foch.losses, 1);
  assert.equal(foch.enemyLost, 1200);
  const prussia = ledger.peakMen.find((entry) => entry.country === "Prussia");
  assert.equal(prussia.men, 10700);
});

test("the same battle is never counted twice, and later turns add to the same record", () => {
  const before = { wars, armyBattles: [battle], armyOccupations: [], armySieges: [], armies: [] };
  const after = { ...before };
  assert.equal(withWarLedgersTurn({ ...before, warLedgers: [] }, before, after, { date: "1900-07-06" }), after, "nothing new: the world is left as it was");
  const second = { ...battle, id: "army-battle-19000712-p1-f1", date: "1900-07-12" };
  const world = withWarLedgersTurn(
    { ...before },
    before,
    { ...after, armyBattles: [battle, second] },
    { date: "1900-07-12" },
  );
  assert.equal(world.warLedgers[0].battles, 1, "the battle already in before is not counted again");
});

test("the first active war between two countries is found, and none for friends", () => {
  assert.equal(warForCountries({ wars }, "Prussia", "France")?.id, "war-1");
  assert.equal(warForCountries({ wars }, "France", "Prussia")?.id, "war-1");
  assert.equal(warForCountries({ wars }, "Prussia", "Austria"), null);
  assert.equal(warForCountries({ wars: [{ ...wars[0], status: "ended" }] }, "Prussia", "France"), null);
});
