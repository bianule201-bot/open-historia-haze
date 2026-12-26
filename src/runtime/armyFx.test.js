/*! Open Historia — the named armies' battle clash animation plan: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/armyFx.test.js
import test from "node:test";
import assert from "node:assert/strict";

import { ARMY_FX_FULL, ARMY_FX_MOST, ARMY_FX_SMALL, battleFxMode, clashPuffs, isBattlePlayerRelated, newBattleFxQueue } from "./armyFx.js";
import { battleFxFrame, planBattleFx } from "./armyFxScene.js";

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

test("both armies are fully on screen at the start and at the clash, on phones and desktops", () => {
  const sizes = [[320, 568], [390, 780], [844, 390], [1280, 720]];
  for (const [width, height] of sizes) {
    for (const era of [0, 1]) {
      const topInset = Math.min(Math.max(84, height * 0.14), 150);
      const bottomInset = 78;
      const plan = planBattleFx({
        era, verdict: "Victory", winner: "attacker", menA: 120000, menD: 90000, men: 210000, full: true,
        seed: "fit", diagonal: Math.hypot(width, height), width, height,
        groundTop: Math.round(height * 0.4), groundBottom: height * 0.9, topInset, bottomInset,
      });
      const bandTop = Math.max(Math.round(height * 0.4), topInset + 6);
      const bandBottom = Math.min(Math.round(height * 0.9), height - bottomInset - 6);
      const broken = new Map();
      for (const side of [plan.sideA, plan.sideD]) {
        for (const block of side.blocks) if (block.breakAt != null) broken.set(`${block.side}:${block.row}:${block.col}`, block.breakAt);
      }
      for (const t of [0, plan.chargeEnd, (plan.chargeEnd + plan.resultStart) / 2]) {
        const frame = battleFxFrame(plan, Math.max(0, t));
        for (const block of [...frame.blocksA, ...frame.blocksD]) {
          const breakAt = broken.get(`${block.side}:${block.row}:${block.col}`);
          if (breakAt != null && t >= breakAt) continue; // broken units run off screen on purpose
          assert.ok(block.x - block.size / 2 >= 0 && block.x + block.size / 2 <= width, `${width}x${height} era ${era} at ${t}: a unit is cut off at the side (${block.x})`);
          assert.ok(block.y - block.size / 2 >= bandTop && block.y + block.size / 2 <= bandBottom, `${width}x${height} era ${era} at ${t}: a unit is cut off by the overlays (${block.y})`);
        }
      }
      assert.ok(plan.unit >= 8, "the fitted markers never shrink past the readable floor");
    }
  }
});
