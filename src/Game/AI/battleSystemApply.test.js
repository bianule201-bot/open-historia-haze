/*! Open Historia — Battle System: step 2 turn and map wiring tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/AI/battleSystemApply.test.js

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n");

test("the turn apply advances the Battle System only while it is on, after both old land-war engines", () => {
  const gameplay = read("src/Game/AI/gameplay.js");
  assert.match(gameplay, /import \{ applyTurnBattleSystem \} from "\.\.\/\.\.\/runtime\/battleSystem\/apply\.js";/);
  assert.match(gameplay, /import \{ battleSystemOccupationWorldPatch \} from "\.\.\/\.\.\/runtime\/battleSystem\/occupation\.js";/);
  const fronts = gameplay.indexOf("const turnFronts = await applyTurnFronts({");
  const forces = gameplay.indexOf("const turnForces = await applyTurnForces({");
  const battle = gameplay.indexOf("const turnBattle = battleSystemOn()");
  assert.ok(fronts > 0 && forces > fronts && battle > forces, "the Battle System runs after the old engines");
  assert.match(gameplay, /const turnBattle = battleSystemOn\(\)\n\s+\? await applyTurnBattleSystem\(\{\n\s+baseWorld,\n\s+baseGame,\n\s+nextGame,\n\s+requestedDays: result\.requestedDays,\n\s+loadRegions: createRenderedRegionsReader\(\),/);
  assert.match(gameplay, /mapKey: JSON_URLS\.regionsGeojson,/);
  assert.match(gameplay, /const turnBattleWorld = turnBattle \? battleSystemOccupationWorldPatch\(baseWorld, turnBattle\) : null;/);
  assert.match(gameplay, /\.\.\.\(turnBattleWorld \?\? null\),\n\s+\.\.\.\(turnBattle \? \{ battleSystem: turnBattle \} : null\),/);
});

test("the map scene mounts the Battle System marker layer and the world store carries its record", () => {
  const scene = read("src/Game/Map/MapScene.jsx");
  assert.match(scene, /import BattleSystemLayers from "\.\/BattleSystemLayers\.jsx";/);
  assert.match(scene, /<Units \/>\n\s+<BattleSystemLayers \/>/);
  const world = read("src/Game/Map/useWorldState.js");
  assert.match(world, /battleSystem: state\?\.battleSystem \?\? null,/);
  assert.match(world, /prev\.battleSystem === next\.battleSystem/);
  assert.match(world, /battleSystem: areEqualStructured\(prev\.battleSystem, next\.battleSystem\)/);
});

test("markers are drawn in the map container with block, badge, owner colour, morale and state", () => {
  const layer = read("src/Game/Map/BattleSystemLayers.jsx");
  assert.match(layer, /import \{ battleSystemMapZooms, battleSystemMarkers \} from "\.\.\/\.\.\/runtime\/battleSystem\/markers\.js";/);
  assert.match(layer, /import \{ cachedBattleRegions, loadBattleRegions \} from "\.\/battleRegionLookup\.js";/);
  assert.match(layer, /import "\.\/battleSystemLayers\.css";/);
  assert.match(layer, /battleReplayPins\(battles, points, \{ most: 24 \}\)/);
  assert.match(layer, /openBattleReplay\(picked\.id\)/);
  assert.match(layer, /uiString\("See on map"\)/);
  assert.match(layer, /map\.getZoom\(\) >= battleSystemMapZooms\(\)\.zoomedInFromZoom/);
  assert.match(layer, /createPortal\(/);
  assert.match(layer, /ownerDisplayCss\(resolveOwnerRgb, marker\.owner, UNOWNED\)/);
  assert.match(layer, /marker\.arms\.infantry/);
  assert.match(layer, /marker\.arms\.cavalry/);
  assert.match(layer, /marker\.arms\.artillery/);
  assert.match(layer, /className="oh-bs-morale"/);
  assert.match(layer, /className="oh-bs-badge"/);
  assert.match(layer, /uiString\("Retreating"\)/);
  assert.match(layer, /uiString\("Marching"\)/);
  assert.match(layer, /battleSystemMarkers\(state, points, \{ zoomedIn, viewer: player, date, world: \{ warSettings, wars: worldWars \} \}\)/);
  assert.match(layer, /useRuntimeState\("world", \(value\) => value\?\.wars \?\? null\)/, "the markers read the world's wars so a peace clears the armies");
  assert.match(layer, /is-era-\$\{marker\.era\}/, "the marker carries its era model class");
  assert.match(layer, /data-era=\{marker\.era\}/);
  assert.match(layer, /useRuntimeState\("game", selectCountry\)/);
  assert.match(layer, /useRuntimeState\("game", selectDate\)/);
  assert.match(layer, /const SUPPLY_TEXT = \{ short: "Short", starving: "Starving", cutOff: "Cut off" \}/);
  assert.match(layer, /className="oh-bs-supply"/);
  assert.match(layer, /data-intel-source=\{marker\.intelSource\}/);
  assert.match(layer, /data-supply=\{marker\.own \? marker\.supply : "hidden"\}/);
  assert.match(layer, /data-oh-battle-system-army=\{marker\.id\}/);
  const css = read("src/Game/Map/battleSystemLayers.css");
  assert.match(css, /\.oh-bs-infantry/);
  assert.match(css, /\.oh-bs-cavalry::after/);
  assert.match(css, /\.oh-bs-gun svg/);
  assert.match(css, /\.oh-bs-morale i/);
  assert.match(css, /\.oh-bs-badge/);
  assert.match(css, /\.oh-bs-supply/);
  assert.match(css, /\.oh-bs-marker\.is-foreign/);
  assert.match(css, /\.oh-bs-marker\.is-era-medieval/);
  assert.match(css, /\.oh-bs-marker\.is-era-laterGunpowder/);
  assert.match(css, /\.oh-bs-marker\.is-era-modern/);
  assert.doesNotMatch(css, /gradient\(/i, "no gradients");
  assert.match(css, /prefers-reduced-motion:no-preference/);
  const catalog = JSON.parse(read("public/lang/catalog-en.json"));
  for (const text of ["Marching", "Retreating", "Short", "Starving", "Cut off"]) {
    assert.ok(catalog.includes(text), `catalog lists "${text}"`);
  }
  assert.deepEqual(catalog, [...catalog].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)), "catalog stays sorted");
});

test("with the Battle System on, the old battlefields and numbered unit markers are not drawn", () => {
  const fronts = read("src/Game/Map/FrontLayers.jsx");
  assert.match(fronts, /useBattleSystemOn\(\) \? null : <FrontLayersMap \/>/);
  assert.match(fronts, /const FrontLayersMap = \(\) =>/);
  const units = read("src/Game/Map/Units.jsx");
  assert.match(units, /useBattleSystemOn\(\) \? null : <UnitsMap \/>/);
  assert.match(units, /const UnitsMap = \(\) =>/);
});
