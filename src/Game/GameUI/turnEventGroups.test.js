/*! Open Historia — same-day short army events as one card: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/GameUI/turnEventGroups.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { groupTurnEvents, isShortArmyEvent, nextRevealCount, visibleThrough } from "./turnEventGroups.js";

const army = (id, date, title = id) => ({ id, date, title, source: "army" });
const ai = (id, date, title = id) => ({ id, date, title, source: "ai" });

test("only the short army happenings count: occupation, raised, ready, resting, routed, destroyed, disbanded", () => {
  assert.equal(isShortArmyEvent(army("army-occupied-adamaoua-20160131", "2016-01-31")), true);
  assert.equal(isShortArmyEvent(army("army-raised-united-kingdom-20160131", "2016-01-31")), true);
  assert.equal(isShortArmyEvent(army("army-ready-army-2-20160201", "2016-02-01")), true);
  assert.equal(isShortArmyEvent(army("army-resting-army-2-20160301", "2016-03-01")), true);
  assert.equal(isShortArmyEvent(army("army-routed-army-2-20160131", "2016-01-31")), true);
  assert.equal(isShortArmyEvent(army("army-destroyed-army-1-20160301", "2016-03-01")), true);
  assert.equal(isShortArmyEvent(army("army-disbanded-army-2-20160301", "2016-03-01")), true);
  // Battles, sieges and blockades keep their own cards.
  assert.equal(isShortArmyEvent(army("army-army-battle-20160116-army-2-army-4", "2016-01-16")), false);
  assert.equal(isShortArmyEvent(army("army-siege-bamenda-nigeria-20160111", "2016-01-11")), false);
  assert.equal(isShortArmyEvent(army("army-siege-fallen-bamenda-nigeria-20160112", "2016-01-12")), false);
  assert.equal(isShortArmyEvent(army("army-blockade-france-20160301", "2016-03-01")), false);
  // Events of the story are never grouped by this rule.
  assert.equal(isShortArmyEvent(ai("ev-1", "2016-01-31")), false);
  // A battle event carries its battleId even if its id looks short.
  assert.equal(isShortArmyEvent({ ...army("army-occupied-x-20160131", "2016-01-31"), battleId: "b1" }), false);
});

test("same-day short army happenings become one card; one alone on its date stays a card of its own", () => {
  const events = [
    ai("story-1", "2016-01-31", "Story"),
    army("army-occupied-adamaoua-20160131", "2016-01-31", "Nigeria occupies Adamaoua"),
    army("army-occupied-sud-20160131", "2016-01-31", "Nigeria occupies Sud"),
    army("army-occupied-est-20160131", "2016-01-31", "Nigeria occupies Est"),
    army("army-routed-army-2-20160131", "2016-01-31", "2nd Nigeria Army falls back"),
    army("army-routed-army-3-20160130", "2016-01-30", "3rd Nigeria Army falls back"),
    army("army-army-battle-20160131-army-1-army-2", "2016-01-31", "Battle"),
    army("army-occupied-north-20160131", "2016-01-31", "Nigeria occupies North"),
  ];
  const groups = groupTurnEvents(events);
  // story, the Jan 31 group (5), the lone Jan 30 routed event, the battle.
  assert.deepEqual(groups.map((group) => [group.merged, group.events.length]), [[false, 1], [true, 5], [false, 1], [false, 1]]);
  assert.equal(groups[1].date, "2016-01-31");
  assert.deepEqual(groups[1].events.map((event) => event.id), [
    "army-occupied-adamaoua-20160131",
    "army-occupied-sud-20160131",
    "army-occupied-est-20160131",
    "army-routed-army-2-20160131",
    "army-occupied-north-20160131",
  ]);
  assert.equal(groups[1].events.some((event) => event.id.includes("battle")), false, "a battle is never pulled into the day card");
  assert.deepEqual(groups.map((group) => group.start), [0, 1, 5, 6]);
  assert.equal(groups[1].end, 8, "the day card spans the battle that stood between its happenings");
  assert.equal(groups[2].events[0].id, "army-routed-army-3-20160130");
  assert.equal(groups[3].events[0].id, "army-army-battle-20160131-army-1-army-2");
});

test("the reveal moves a whole merged day at once and stops on any other event", () => {
  const events = [
    ai("story-1", "2016-01-30"),
    army("army-occupied-a-20160131", "2016-01-31"),
    army("army-occupied-b-20160131", "2016-01-31"),
    army("army-occupied-c-20160131", "2016-01-31"),
    ai("story-2", "2016-02-01"),
    army("army-raised-x-20160202", "2016-02-02"),
    army("army-ready-x-20160202", "2016-02-02"),
  ];
  assert.equal(visibleThrough(events, 1), 1);
  assert.equal(visibleThrough(events, 2), 4, "a count inside the Jan 31 day shows the whole day");
  assert.equal(visibleThrough(events, 4), 4);
  assert.equal(nextRevealCount(events, 1), 4, "Next event shows the whole Jan 31 card");
  assert.equal(nextRevealCount(events, 4), 5);
  assert.equal(nextRevealCount(events, 5), 7, "the Feb 2 pair is shown together");
  assert.equal(nextRevealCount(events, 7), 7, "at the end the count stays");
  assert.equal(visibleThrough([], 3), 3);
  assert.equal(nextRevealCount([], 1), 1);
});
