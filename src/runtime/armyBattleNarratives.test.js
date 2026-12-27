/*! Open Historia — tests for one card per named-army battle © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/armyBattleNarratives.test.js
import assert from "node:assert/strict";
import test from "node:test";
import { dropNarratedBattleEvents, isNarratedBattleOf } from "./armyBattleNarratives.js";

const battle = {
  id: "army-battle-20160222-army-2-army-1",
  name: "Battle of Nord",
  date: "2016-02-22",
  location: { regionName: "Nord" },
  sides: {
    attacker: { country: "Nigeria", armyName: "2nd Nigeria Army" },
    defender: { country: "Cameroon", armyName: "1st Cameroon Army" },
  },
};
const ownEvent = {
  id: "army-army-battle-20160222-army-2-army-1",
  battleId: battle.id,
  date: "2016-02-22",
  source: "army",
  title: "Battle of Nord: Nigeria wins",
  description: "The 2nd Nigeria Army of Nigeria beat the 1st Cameroon Army of Cameroon at Nord.",
};
const storyEvent = {
  id: "ev-47",
  date: "2016-02-22",
  source: "ai",
  title: "BATTLE OF NORD: NIGERIAN FORCES OVERWHELM CAMEROONIAN DEFENSES",
  description: "In a rapid offensive across the northern plains, the 2nd Nigeria Army engaged the remaining elements of Cameroon's 1st Army in Nord.",
};

test("a plain event that tells the same battle is recognised by the battle's name or by its place and both sides", () => {
  assert.equal(isNarratedBattleOf(storyEvent, battle), true);
  const byPlace = { ...storyEvent, title: "Nigerian advance", description: "Nigeria beat Cameroon at Nord on 22 February." };
  assert.equal(isNarratedBattleOf(byPlace, battle), true);
  assert.equal(isNarratedBattleOf({ ...storyEvent, date: "2016-02-23" }, battle), true, "the story often tells the battle on another day");
  assert.equal(isNarratedBattleOf({ ...storyEvent, title: "Border incident", description: "Talks continue in Geneva." }, battle), false);
  assert.equal(isNarratedBattleOf(ownEvent, battle), false, "the battle's own event is never a copy");
});

test("the plain copy is dropped while the battle's own event stays, whatever its date", () => {
  const peace = { id: "ev-48", date: "2016-02-22", source: "ai", title: "Fuel prices rise", description: "Prices at the pump rose again." };
  const lateStory = { ...storyEvent, id: "ev-49", date: "2016-02-17" };
  const kept = dropNarratedBattleEvents([storyEvent, lateStory, ownEvent, peace], [battle]);
  assert.deepEqual(kept.map((event) => event.id), [ownEvent.id, peace.id]);
});

test("without the battle's own event on the list the plain event stays", () => {
  const kept = dropNarratedBattleEvents([storyEvent], [battle]);
  assert.deepEqual(kept.map((event) => event.id), [storyEvent.id]);
  const noRecord = dropNarratedBattleEvents([storyEvent, ownEvent], []);
  assert.deepEqual(noRecord.map((event) => event.id), [storyEvent.id, ownEvent.id]);
});
