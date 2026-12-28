/*! Open Historia — Battle System: the battle replay wiring tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/GameUI/battleReplayUi.test.js

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n");

test("the replay opens from a battle card on the map and is mounted by the HUD", () => {
  const main = read("src/Game/GameUI/main.jsx");
  assert.match(main, /import\("\.\/BattleReplay\.jsx"\)\.then\(\(module\) => \(\{ default: module\.default \}\)\)/);
  assert.match(main, /<LazyAfterActionReports \/>\s*<\/Suspense>\s*<Suspense fallback=\{null\}>\s*<LazyBattleReplay \/>/);
  const layer = read("src/Game/Map/BattleSystemLayers.jsx");
  assert.match(layer, /battleReplayPins\(battles, points, \{ most: 24 \}\)/);
  assert.match(layer, /data-oh-battle-system-battle=\{pin\.id\}/);
  assert.match(layer, /data-oh-battle-system-battle-card=\{picked\.id\}/);
  assert.match(layer, /openBattleReplay\(picked\.id\)/);
  assert.match(layer, /uiString\("Battle of \{\{region\}\}", \{ region: pin\.regionName \}\)/);
  assert.match(layer, /uiString\("See on map"\)/);
  const request = read("src/Game/GameUI/battleReplayStore.js");
  assert.match(request, /OPEN_BATTLE_REPLAY_EVENT = "oh:bs-battle-replay-open"/);
  assert.match(request, /CustomEvent\(OPEN_BATTLE_REPLAY_EVENT/);
});

test("the replay plays the stored battle only, with skip, replay, reduce motion and original tactical art", () => {
  const replay = read("src/Game/GameUI/BattleReplay.jsx");
  assert.match(replay, /import \{ useMotionReduced \} from "\.\.\/\.\.\/runtime\/motion\.js";/);
  assert.match(replay, /useMotionReduced\("troops"\)/);
  assert.match(replay, /import \{ battleReplayFrame, buildBattleReplay \} from "\.\.\/\.\.\/runtime\/battleSystem\/replay\.js";/);
  assert.match(replay, /buildBattleReplay\(battle, \{ points: regions\.points, names: regions\.names, colorOf \}\)/);
  assert.match(replay, /getNationColors\(\)/);
  assert.match(replay, /createOwnerRgbResolver\(colors, polityOverrides\)/);
  assert.match(replay, /normalizePoliticalRgb\(resolveOwnerRgb\(owner\)\)/);
  assert.match(replay, /replay\.terrain\.pools/);
  assert.match(replay, /replay\.terrain\.marsh/);
  assert.match(replay, /effect\.kind === "shard"/);
  assert.match(replay, /effect\.kind === "clash"/);
  assert.match(replay, /data-oh-br-reinforcement=\{unit\.reinforcement \|\| "line"\}/);
  assert.match(replay, /data-oh-br-era=\{replay\.era\?\.id \?\? "gunpowder"\}/);
  assert.match(replay, /data-oh-br-terrain=\{replay\.terrain\?\.kind \?\? "plains"\}/);
  assert.match(replay, /style=\{\{ background: color \}\}/);
  assert.doesNotMatch(replay, /TONE_COLOR|is-\$\{side\.tone\}/, "blocks use nation colours, not fixed red and blue");
  assert.match(replay, /battleReplayFrame\(replay, elapsed\)/);
  assert.match(replay, /useState\(still \? replay\.durationSeconds : 0\)/);
  assert.match(replay, /const skip = \(\) => \{\s+cancelRef\.current\?\.\(\);\s+setElapsed\(replay\.durationSeconds\);/);
  assert.match(replay, /uiString\("Skip"\)/);
  assert.match(replay, /uiString\("Replay"\)/);
  assert.match(replay, /uiString\("\{\{winner\}\} wins", \{ winner: winnerName \}\)/);
  assert.match(replay, /data-oh-br-result=""/);
  assert.match(replay, /aria-modal="true"/);
  assert.match(replay, /className="oh-br-map"/);
  assert.match(replay, /replay\.terrain\.roads/);
  assert.match(replay, /replay\.terrain\.contours/);
  assert.match(replay, /replay\.terrain\.river/);
  assert.match(replay, /replay\.terrain\.towns/);
  assert.match(replay, /replay\.terrain\.woods/);
  assert.match(replay, /data-oh-br-retreat-arrow=""/);
  assert.match(replay, /event\.key === "Escape"/);
  assert.doesNotMatch(replay, /fetch\(|generateContent|callModel|provider|analyze/i, "the replay never asks a model");
  const model = read("src/runtime/battleSystem/replay.js");
  assert.doesNotMatch(model, /(?:from\s+["'][^"']*(?:GameUI|gameplay)|fetch\()/, "the replay model is pure and calls no model");
  const lookup = read("src/Game/Map/battleRegionLookup.js");
  assert.match(lookup, /import \{ regionPoints \} from "\.\.\/\.\.\/runtime\/battleSystem\/graph\.js";/);
  assert.match(lookup, /JSON_URLS\.regionsGeojson/);
});

test("the replay styles are flat original art, and the new strings stay in the sorted catalog", () => {
  const css = read("src/Game/GameUI/battleReplay.css");
  assert.match(css, /\.oh-br-backdrop/);
  assert.match(css, /\.oh-br-map/);
  assert.match(css, /\.oh-br-button/);
  assert.doesNotMatch(css, /gradient\(/i, "no gradients");
  const layerCss = read("src/Game/Map/battleSystemLayers.css");
  assert.match(layerCss, /\.oh-bs-battle-pin/);
  assert.match(layerCss, /\.oh-bs-battle-card/);
  assert.match(layerCss, /\.oh-bs-battle-see/);
  const catalog = JSON.parse(read("public/lang/catalog-en.json"));
  for (const text of [
    "Battle map", "Battle of {{region}}", "Battle replay", "Battle sides",
    "Clash and flank", "Deploy", "Defender", "Defender losses", "Attacker losses",
    "Fire and advance", "Line breaks", "Loser retreats", "Replay", "Retreats to {{region}}",
    "See on map", "Skip", "The loser surrenders.", "{{winner}} wins",
  ]) {
    assert.ok(catalog.includes(text), `catalog lists "${text}"`);
  }
  assert.deepEqual(catalog, [...catalog].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)), "catalog stays sorted");
});
