/*! Open Historia — what the advisor knows of the named armies: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/AI/advisorArmies.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { ADVISOR_ARMIES_HEADING, describeArmiesForAdvisor } from "./advisorArmies.js";

const world = {
  warSettings: { warfare: "army" },
  armies: [
    {
      id: "army-1", name: "1st France Army", owner: "France", commander: "General Moreau",
      objective: "Seek the enemy (Spain)", lng: 2, lat: 48, regionName: "Cataluña",
      quarters: 0, status: "routed", order: "attack", orderTargetName: "1st Spain Army",
      divisions: [{ id: "d1", type: "infantry", men: 12000 }, { id: "d2", type: "cavalry", men: 2000 }],
      xp: 0, quality: 60,
    },
    {
      id: "army-2", name: "1st Spain Army", owner: "Spain", commander: "General al-Karim",
      objective: "Seek the enemy (France)", lng: 1, lat: 41, regionName: "Cataluña",
      quarters: 0, status: "ready", order: "", divisions: [{ id: "d3", type: "infantry", men: 9000 }],
      xp: 30, quality: 55,
    },
  ],
  armyBattles: [
    {
      id: "army-battle-20160109-army-1-army-2", name: "Battle of Cataluña", date: "2016-01-09",
      location: { regionName: "Cataluña" }, winner: "defender",
      sides: {
        attacker: { country: "France", armyName: "1st France Army", menLost: 3000, outcome: "defeat" },
        defender: { country: "Spain", armyName: "1st Spain Army", menLost: 1200, outcome: "victory" },
      },
      verdict: { label: "Victory", line: "The field is ours.", by: "numbers" },
    },
  ],
  armyOccupations: [
    { regionId: "REG_CAT", regionName: "Cataluña", occupier: "Spain", previousOwner: "France", armyName: "1st Spain Army", since: "2016-01-09" },
  ],
};

test("the advisor is told the armies, the system, the occupations and the battles", () => {
  const block = describeArmiesForAdvisor({ world, player: "France", date: "2016-01-10" });
  assert.ok(block.startsWith(`${ADVISOR_ARMIES_HEADING} — France (as of 2016-01-10)\n`));
  assert.match(block, /named armies/);
  assert.match(block, /France's armies:/);
  assert.match(block, /- 1st France Army: 14000 men, Green, routed \(falling back to regroup, cannot fight or take ground\), at Cataluña, commander General Moreau, order: Attack; divisions: 12,000 infantry · 2,000 cavalry; goal: Seek the enemy \(Spain\)/);
  assert.match(block, /Other armies in the field:/);
  assert.match(block, /- 1st Spain Army \(Spain\): 9000 men, Seasoned, at Cataluña/);
  assert.match(block, /Occupied provinces \(held by the winner until peace\):/);
  assert.match(block, /Cataluña: occupied by Spain \(taken from France\) by the 1st Spain Army, since 2016-01-09/);
  assert.match(block, /Recent battles:/);
  assert.match(block, /Battle of Cataluña \(Cataluña\), 2016-01-09: the 1st Spain Army of Spain beat the 1st France Army of France\. Spain lost 1200 men, France lost 3000\. Verdict: Victory\./);
});

test("the advisor block is empty in other war styles and when there are no armies yet", () => {
  assert.equal(describeArmiesForAdvisor({ world: { warSettings: { warfare: "front" } }, player: "France", date: "1900-01-01" }), "");
  assert.equal(describeArmiesForAdvisor({ world: { ...world, warSettings: { warfare: "swarm" } }, player: "France", date: "1700-01-01" }), "");
  const empty = describeArmiesForAdvisor({ world: { warSettings: { warfare: "army" }, armies: [] }, player: "France", date: "2016-01-10" });
  assert.match(empty, /France has no army in the field yet\./);
  // The block stays within its size cap.
  const many = { ...world, armies: Array.from({ length: 300 }, (_, index) => ({ ...world.armies[1], id: `x-${index}`, name: `Army ${index}` })) };
  assert.ok(describeArmiesForAdvisor({ world: many, player: "France", date: "2016-01-10" }).length <= 7000);
});

test("the advisor's prompt carries the armies block beside the wars block", () => {
  const main = readFileSync(new URL("./main.jsx", import.meta.url), "utf8");
  assert.match(main, /import \{ describeArmiesForAdvisor \} from "\.\/advisorArmies\.js";/);
  assert.match(main, /describeWarsForAdvisor\(\{ world: worldData, player: gameData\?\.country \|\| "", date: gameData\?\.gameDate \|\| "" \}\),\s*\n\s*\/\/[^\n]*\n\s*\/\/[^\n]*\n\s*describeArmiesForAdvisor\(\{ world: worldData, player: gameData\?\.country \|\| "", date: gameData\?\.gameDate \|\| "" \}\),/);
});
