/*! Open Historia — Battle System: war panel and replay UI wiring tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/GameUI/battleSystemWarPanel.test.js

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), "utf8");

test("the war panel is feature-gated, opens at a new war, and carries every section", () => {
  const panel = read("./BattleSystemWarPanel.jsx");
  assert.match(panel, /active\?\.battleSystem\?\.enabled === true/, "panel stays off without the feature switch");
  assert.match(panel, /oh:bs-war-seen:/, "a war opens the panel once for this save");
  assert.match(panel, /window\.localStorage\?\.setItem/, "closing remembers the war was seen");
  assert.match(panel, /createPortal\(/, "panel renders over the map");
  assert.match(panel, /role="dialog"/);
  assert.match(panel, /data-oh-bw-panel=/);
  assert.match(panel, /warPanelModel\(/);
  assert.match(panel, /sendBattleSystemOp\(/);
  assert.match(panel, /isSimulationBusy\b/, "a running turn locks the panel's orders");
  for (const label of [
    "Goal", "War support", "Allies", "Armies", "Manpower", "Limit", "Mobilised", "Arriving", "Available",
    "Recruit rate", "City", "Number of men", "Mix", "Cost", "Arrival", "Order call-up", "Call-up orders",
    "Trust", "Shared target", "Call allies", "Allies called", "Peace", "War points", "Enemy war support", "Offer peace", "White peace",
    "Skip paused", "Resume skip", "Fight", "Surrender",
    "Peace term", "Annex", "Return", "Trade", "Capital", "Invite ally", "Invite another country", "Choose a country",
    "Peace settled", "Peace settled with {{country}}.", "Demand cost: {{cost}} of {{earned}} war points.",
    "Give back to lower the cost:", "The enemy refused your terms.",
  ]) {
    assert.match(panel, new RegExp(`uiString\\("${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`), `panel shows ${label}`);
  }
  for (const op of ["armyOrder", "resumeSkip", "mobilise", "cancelMobilisation", "disbandArmy", "callAlly", "inviteAlly", "offerPeace"]) {
    assert.match(panel, new RegExp(`op: "${op}"`), `panel can send ${op}`);
  }
  assert.match(panel, /ARMY_STATUS_TEXT\[army\.status\]/, "army rows read the army status labels");
  assert.match(panel, /marching: "Marching"/, "a marching army is shown as marching, not ready");
  assert.match(panel, /data-oh-bw-pause=/, "the panel shows why a skip paused");
  assert.match(panel, /allCalled \? uiString\("Allies called"\) : uiString\("Call allies"\)/, "repeat ally calls are blocked once every ally answered");
  assert.match(panel, /pauseId/, "a new pause opens the panel");
  assert.match(panel, /repeated/, "ally answers are shown and repeated calls are skipped");
  assert.match(panel, /pricePeaceOffer\(/, "the panel previews a peace offer before sending it");
  assert.match(panel, /data-oh-bw-quote/, "the panel shows the demand cost and acceptance preview");
  assert.match(panel, /data-oh-bw-giveback/, "a trade lets the player pick regions to give back");
  assert.match(panel, /data-oh-bw-peace-result/, "an accepted peace shows a confirmation with its terms");
  assert.match(panel, /loadBattleSystemCities/, "the panel reads city marks for the map capitals");
});

test("main.jsx lazy-loads and renders the war panel beside the battle replay", () => {
  const main = read("./main.jsx");
  assert.match(main, /import\("\.\/BattleSystemWarPanel\.jsx"\)/);
  assert.match(main, /<LazyBattleSystemWarPanel \/>/);
});

test("panel writes go through the world store and the player's own ops", () => {
  const writes = read("./battleSystemWrites.js");
  assert.match(writes, /export const sendBattleSystemOp/);
  assert.match(writes, /mutateWorldState\(/);
  assert.match(writes, /readGameData\(/);
  assert.match(writes, /applyBattleSystemOp\(/);
  assert.match(writes, /buildRegionGraph\(/);
  assert.match(writes, /export const loadBattleSystemMap/);
  assert.match(writes, /turnRunning/);
  const ops = read("../../runtime/battleSystem/ops.js");
  assert.match(ops, /export const applyBattleSystemOp/);
  assert.doesNotMatch(writes, /battleSystemPanelRegionIds/);
});

test("staged reveal keeps the landed Battle System slice so map markers do not lag", () => {
  const time = read("./time.jsx");
  assert.match(time, /withLiveBattleSlice\(livePreview, worldState\)/, "a live preview carries the live battle slice");
  assert.match(time, /withLiveBattleSlice\(stagedWorld, worldState\)/, "a staged reveal carries the landed battle slice");
  assert.match(time, /battleSystem: live\.battleSystem/);
  assert.match(time, /regionOwnershipOverrides: live\.regionOwnershipOverrides/);
  assert.match(time, /worldState\?\.battleSystem\?\.pendingSkip/, "the skip runner refuses to start while a Battle System pause waits");
  assert.match(time, /Your skip is paused in the War panel\./, "a blocked skip says where to resume");
});

test("the replay draws formations, advance arrows and layered smoke", () => {
  const ui = read("./BattleReplay.jsx");
  assert.match(ui, /data-oh-br-formation=/);
  assert.match(ui, /data-oh-br-advance=/);
  assert.match(ui, /data-oh-br-smoke=/);
  assert.match(ui, /shape === "wedge"/);
  assert.match(ui, /replay\.advances/);
  assert.match(ui, /#d2ccbd/, "smoke has a light outer layer");
  assert.match(ui, /#8f8a80/, "smoke has a darker core");
  const css = read("./battleSystemWarPanel.css");
  assert.match(css, /\.oh-bw-dialog/);
  assert.match(css, /\.oh-bw-toggle/);
  assert.match(css, /\.oh-bw-ally/);
  assert.match(css, /\.oh-bw-demand/);
  assert.match(css, /\.oh-bw-pause/);
  assert.match(css, /\.oh-bw-notice/);
  assert.match(css, /\.oh-bw-giveback/);
  assert.match(css, /\.oh-bw-peace-result/);
});
