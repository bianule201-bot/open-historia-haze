/*! Open Historia — the named armies' battle clash animation plan: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/armyFx.test.js
import test from "node:test";
import assert from "node:assert/strict";

import { ARMY_FX_FULL, ARMY_FX_MOST, ARMY_FX_SMALL, battleFxMode, clashPuffs, isBattlePlayerRelated, newBattleFxQueue } from "./armyFx.js";

const battle = (id, attacker, defender) => ({
  id,
  location: { lng: 2, lat: 48 },
  sides: {
    attacker: { country: attacker, armyName: "1st Army" },
    defender: { country: defender, armyName: "2nd Army" },
  },
});

test("the player's own battle gets the full show, another country's on screen gets the small one, off screen none", () => {
  const player = battle("b1", "France", "Spain");
  assert.equal(isBattlePlayerRelated(player, "France"), true);
  assert.equal(isBattlePlayerRelated(player, "France"), isBattlePlayerRelated(player, "FRANCE "));
  assert.equal(isBattlePlayerRelated(player, "Prussia"), false);
  assert.equal(battleFxMode(player, { player: "France" }), ARMY_FX_FULL);
  const other = battle("b2", "Prussia", "Austria");
  const onScreen = () => true;
  const offScreen = () => false;
  assert.equal(battleFxMode(other, { player: "France", onScreen }), ARMY_FX_SMALL);
  assert.equal(battleFxMode(other, { player: "France", onScreen: offScreen }), "");
  assert.equal(battleFxMode(other, { player: "" }), "");
  assert.equal(battleFxMode(null, { player: "France" }), "");
});

test("battles already seen do not play again, and the first look plays nothing", () => {
  const oldBattle = battle("old", "France", "Spain");
  const first = newBattleFxQueue([oldBattle], null, { player: "France" });
  assert.deepEqual(first.queue, []);
  assert.equal(first.known.has("old"), true);

  const newBattle = battle("new", "France", "Spain");
  const next = newBattleFxQueue([oldBattle, newBattle], first.known, { player: "France" });
  assert.deepEqual(next.queue.map((entry) => entry.battle.id), ["new"]);
  assert.equal(next.queue[0].mode, ARMY_FX_FULL);
  assert.equal(next.known.has("new"), true);
  // The same list again plays nothing.
  assert.deepEqual(newBattleFxQueue([oldBattle, newBattle], next.known, { player: "France" }).queue, []);
});

test("a whole new list of battles is another game loaded, not a turn's battles", () => {
  const seen = new Set(["a1", "a2"]);
  const otherGame = [battle("g1", "France", "Spain"), battle("g2", "France", "Spain")];
  const result = newBattleFxQueue(otherGame, seen, { player: "France" });
  assert.deepEqual(result.queue, []);
  assert.equal(result.known.has("g1"), true);
  assert.equal(result.known.has("g2"), true);
});

test("at most the cap is queued, player battles first, off-screen battles skipped", () => {
  const battles = [
    battle("o1", "Prussia", "Austria"),
    battle("p1", "France", "Spain"),
    battle("p2", "France", "Prussia"),
    battle("o2", "Prussia", "Austria"),
    battle("p3", "France", "Austria"),
  ];
  const all = newBattleFxQueue(battles, new Set(), { player: "France", onScreen: () => true });
  assert.equal(all.queue.length, ARMY_FX_MOST);
  assert.deepEqual(all.queue.map((entry) => entry.battle.id), ["o1", "p1", "p2"]);
  // With every battle off screen, only the player's own play.
  const noneOnScreen = newBattleFxQueue(battles, new Set(), { player: "France", onScreen: () => false });
  assert.deepEqual(noneOnScreen.queue.map((entry) => entry.battle.id), ["p1", "p2", "p3"]);
  assert.ok(noneOnScreen.queue.every((entry) => entry.mode === ARMY_FX_FULL));
});

test("a clash's puffs are fixed for the battle and grow with the men engaged", () => {
  const small = clashPuffs("battle-1", 20000);
  const big = clashPuffs("battle-1", 300000);
  assert.deepEqual(clashPuffs("battle-1", 20000), small);
  assert.ok(big.length > small.length);
  assert.ok(big.length <= 12);
  assert.ok(small.some((puff) => puff.tone === "dust") && small.some((puff) => puff.tone === "smoke"));
  for (const puff of big) {
    assert.ok(Number.isFinite(puff.dx) && Number.isFinite(puff.dy));
    assert.ok(puff.size > 0 && puff.rise > 0 && puff.delay >= 0);
  }
});
