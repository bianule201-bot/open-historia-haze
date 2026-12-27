/*! Open Historia — the AI-written account of a war: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/AI/warStory.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { buildWarStorySystemPrompt, readWarStoryAnswer, warStoryBrief } from "./warStory.js";

const SUMMARY = {
  title: "The Border War",
  startedDate: "1914-03-01",
  date: "1915-01-10",
  durationDays: 315,
  territory: "as held",
  sides: [["Aland"], ["Borduria"]],
  rows: [
    { side: 0, members: ["Aland"], mobilised: 21000, casualties: 9000, menLeft: 12000, battlesWon: 2, battlesLost: 1, captured: ["Klow", "Szohod"], capitalsTaken: ["Szohod"], weariness: 22 },
    { side: 1, members: ["Borduria"], mobilised: 27000, casualties: 15000, menLeft: 12000, battlesWon: 1, battlesLost: 2, captured: [], capitalsTaken: [], weariness: 40 },
  ],
  biggestBattle: { name: "Battle of Klow", date: "1914-06-02", men: 27000, place: "Klow" },
  bloodiestDay: { date: "1914-06-02", men: 6000 },
  longestSiege: { city: "Szohod", days: 44 },
  generals: [
    { name: "General von Stein", country: "Aland", armyName: "1st Aland Army", battles: 4, wins: 3, losses: 1, menCommanded: 40000, enemyLost: 9000, ownLost: 5000, placesTaken: 3, title: "Finest commander of the war" },
    { name: "General Moreau", country: "Borduria", armyName: "1st Borduria Army", battles: 5, wins: 2, losses: 3, menCommanded: 50000, enemyLost: 7000, ownLost: 12000, placesTaken: 0, title: "" },
  ],
};

test("the brief gives the model the war's facts, numbers, places and generals", () => {
  const brief = warStoryBrief(SUMMARY);
  assert.match(brief, /^War: The Border War \(1914-03-01 to 1915-01-10\), lasting about 315 days$/m);
  assert.match(brief, /Sides: Aland against Borduria/);
  assert.match(brief, /Side A \(Aland\): mobilised 21,000 men lost 9,000 men still under arms at the end 12,000 battles won 2, lost 1 places taken: Klow, Szohod capitals taken: Szohod war weariness at the end 22 of 100/);
  assert.match(brief, /Biggest battle: Battle of Klow \(1914-06-02\) at Klow, about 27,000 men engaged/);
  assert.match(brief, /Bloodiest day: 1914-06-02, 6,000 men lost/);
  assert.match(brief, /Longest siege: Szohod, 44 days/);
  assert.match(brief, /Peace terms: the peace kept the ground each side held\./);
  assert.match(brief, /- General von Stein of Aland \(1st Aland Army\): 4 battles, 3 won, 1 lost, 40,000 men commanded, caused 9,000 enemy losses, its own losses 5,000, took 3 places/);
  assert.equal(warStoryBrief(null), "");
});

test("the prompt asks for a short history from the facts only, in the game's language, with optional titles", () => {
  const plain = buildWarStorySystemPrompt();
  assert.match(plain, /two to four short paragraphs/);
  assert.match(plain, /Do not invent battles, places, causes/);
  assert.doesNotMatch(plain, /Write the account and the titles in this language/);
  const told = buildWarStorySystemPrompt({ language: "French" });
  assert.match(told, /Write the account and the titles in this language: French\./);
});

test("the answer keeps the story and only the titles of generals in the record, at most three", () => {
  const read = readWarStoryAnswer({
    story: "  The war began in March.  ",
    titles: [
      { name: "general von stein", title: "Hero of the Rhine" },
      { name: "Nobody", title: "Ghost" },
      { name: "General von Stein", title: "Twice" },
      { name: "General Moreau", title: "The Old Lion" },
    ],
  }, SUMMARY);
  assert.equal(read.text, "The war began in March.");
  assert.deepEqual(read.titles, [{ name: "General von Stein", title: "Hero of the Rhine" }, { name: "General Moreau", title: "The Old Lion" }]);
  assert.deepEqual(readWarStoryAnswer(null, SUMMARY), { text: "", titles: [] });
  assert.deepEqual(readWarStoryAnswer({ story: "" }, SUMMARY), { text: "", titles: [] });
});
