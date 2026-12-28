/*! Open Historia — Battle System: the Features editor switch guards its own use © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/GameUI/battleSystemFeature.test.js

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { battleSystemToggleBlock } from "../../runtime/battleSystem/gate.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.join(here, "FeaturesSectionEditor.jsx"), "utf8").replace(/\r\n/g, "\n");
const simulation = fs.readFileSync(path.join(here, "DesignerSimulationWorkspace.jsx"), "utf8").replace(/\r\n/g, "\n");
const designer = fs.readFileSync(path.join(here, "AdvancedScenarioDesigner.jsx"), "utf8").replace(/\r\n/g, "\n");

test("the Features editor asks the shared rule before changing the Battle System switch", () => {
  assert.match(source, /import \{ battleSystemToggleBlock \} from "\.\.\/\.\.\/runtime\/battleSystem\/gate\.js";/);
  assert.match(source, /battleSystemToggleBlock\(\{ world, date: currentDate, target, current: effective\[definition\.key\]\.enabled \}\)/);
  assert.match(source, /const defaultBlock = switchBlock\(definition, base\[definition\.key\]\.enabled\);/);
  assert.match(source, /const onBlock = switchBlock\(definition, true\);/);
  assert.match(source, /const offBlock = switchBlock\(definition, false\);/);
  assert.match(source, /disabled=\{Boolean\(onBlock\)\}/);
  assert.match(source, /disabled=\{Boolean\(offBlock\)\}/);
  assert.match(source, /definition\.key === "battleSystem" && shownBlock/);
});

test("the new Scenario Designer card uses the same lock rule and gets the world and date", () => {
  assert.match(simulation, /import \{battleSystemToggleBlock\} from "\.\.\/\.\.\/runtime\/battleSystem\/gate\.js";/);
  assert.match(simulation, /definition\.key==="battleSystem"\?battleSystemToggleBlock\(\{world,date:currentDate,target:!value\.enabled,current:value\.enabled\}\):""/);
  assert.match(simulation, /<Toggle label=\{definition\.label\} value=\{value\.enabled\} busy=\{busy\} disabled=\{Boolean\(switchBlock\)\} title=\{switchBlock\}/);
  assert.match(simulation, /switchBlock&&<p className="oh-sim-note oh-sim-block" role="note">\{switchBlock\}<\/p>/);
  assert.match(simulation, /world=\{world\} currentDate=\{currentDate\}/);
  assert.match(designer, /<DesignerSimulationWorkspace form=\{form\} onChange=\{recordField\}[^>]*world=\{details\?\.data\?\.world\?\?\{\}\} currentDate=\{form\.gameDate\?\?""\}/);
});

test("the block shown to the player matches the pure rule", () => {
  const activeWar = { wars: [{ id: "w1", status: "active" }] };
  assert.match(battleSystemToggleBlock({ world: activeWar, currentDate: "1740-05-01", target: true, current: false }), /war is still active/);
  assert.equal(battleSystemToggleBlock({ world: { wars: [] }, currentDate: "1740-05-01", target: true, current: false }), "");
});
