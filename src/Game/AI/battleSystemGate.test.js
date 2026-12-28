/*! Open Historia — Battle System: the turn wiring keeps the old war engines and story war changes shut © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/AI/battleSystemGate.test.js

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (name) => fs.readFileSync(path.join(here, name), "utf8").replace(/\r\n/g, "\n");

test("the turn prompt tells the story the Battle System owns the war", () => {
  const gameplay = read("gameplay.js");
  assert.match(gameplay, /import \{ BATTLE_SYSTEM_PROMPT_BLOCK, stripBattleSystemEventWarOps \} from "\.\.\/\.\.\/runtime\/battleSystem\/instructions\.js";/);
  assert.match(gameplay, /battleSystemOn\(\) \? BATTLE_SYSTEM_PROMPT_BLOCK : forcesOn\(world\) \? TAKING_GROUND_FORCES_BLOCK : TAKING_GROUND_BLOCK/);
  assert.match(gameplay, /if \(!battleSystemOn\(\)\) blocks\.push\(unitsOnTheMapBlock\(/);
});

test("the story's old war operations are stripped before the turn is applied and the directors stand down", () => {
  const gameplay = read("gameplay.js");
  assert.match(gameplay, /const guarded = stripBattleSystemEventWarOps\(freshEvents\);\n\s+if \(guarded\.changed\) \{\n\s+freshEvents\.splice\(0, freshEvents\.length, \.\.\.guarded\.events\);/);
  assert.equal(gameplay.split("warDirectors: !battleSystemOn(),").length - 1, 2, "both a Scene and a skip pass the switch to map consequences");
  assert.match(gameplay, /const warDirectors = !battleSystemOn\(\);\n\s+const unitInput = mapChanged && warDirectors \? buildUnitDirectorInput/);
  assert.match(gameplay, /if \(battleSystemOn\(\)\) return \{ forces: false, battlefields: false \};/);
  assert.match(gameplay, /if \(battleSystemOn\(\)\) return withoutBattleSystemWarOps\(directed\);/);
  assert.match(read("frontsGate.js"), /if \(battleSystemOn\(\)\) return "";/);
});

test("map consequences skip the old unit and territory Directors but keep Structures when asked", () => {
  const consequences = read("mapConsequences.js");
  assert.match(consequences, /warDirectors = true,/);
  assert.match(consequences, /if \(warDirectors && typeof analyze\.units === "function"\)/);
  assert.match(consequences, /if \(warDirectors && typeof analyze\.territory === "function"\)/);
  assert.match(consequences, /if \(typeof analyze\.structures === "function"\)/);
});
