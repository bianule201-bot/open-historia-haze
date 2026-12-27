/*! Open Historia — the named armies' battle clash animation plan: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/armyFx.test.js
import test from "node:test";
import assert from "node:assert/strict";

import { ARMY_FX_FULL, ARMY_FX_MOST, ARMY_FX_SMALL, battleFxMode, clashPuffs, isBattlePlayerRelated, newBattleFxQueue } from "./armyFx.js";
import { battleFxFrame, battleFxGunStyle, battleFxSize, planBattleFx } from "./armyFxScene.js";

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

const planFor = (era, extra = {}) => planBattleFx({
  era, verdict: "Victory", winner: "attacker", menA: 120000, menD: 90000, men: 210000, full: true,
  seed: "guns", diagonal: 900, width: 1280, height: 720,
  groundTop: 280, groundBottom: 648, topInset: 100, bottomInset: 78,
  ...extra,
});

test("each age fields its own main guns and smaller forward pieces, and a truck from 1945", () => {
  assert.deepEqual([battleFxGunStyle(0).main, battleFxGunStyle(0).forward], ["catapult", "ballista"]);
  assert.deepEqual([battleFxGunStyle(1).main, battleFxGunStyle(1).forward], ["cannon", "falconet"]);
  assert.deepEqual([battleFxGunStyle(2).main, battleFxGunStyle(2).forward], ["rifle", "machinegun"]);
  assert.deepEqual([battleFxGunStyle(3).main, battleFxGunStyle(3).forward, battleFxGunStyle(3).truck], ["howitzer", "mortar", "truck"]);
  assert.equal(battleFxGunStyle(1).truck, "");
  assert.equal(battleFxGunStyle(9).main, "howitzer", "an unknown era counts as the present");
  for (const era of [0, 1, 2, 3]) {
    const plan = planFor(era);
    const style = battleFxGunStyle(era);
    for (const side of [plan.sideA, plan.sideD]) {
      const main = side.cannons.filter((piece) => piece.role === "main");
      const forward = side.cannons.filter((piece) => piece.role === "forward");
      assert.ok(main.length >= 2, `era ${era}: a side has more than one main gun`);
      assert.ok(main.every((piece) => piece.piece === style.main && piece.fires));
      assert.ok(forward.length >= 2 && forward.every((piece) => piece.piece === style.forward && piece.fires));
      assert.ok(forward.every((piece) => piece.size < main[0].size), `era ${era}: the forward pieces are smaller`);
      assert.equal(side.cannons.some((piece) => piece.piece === "truck"), era === 3);
      assert.ok(side.cannons.every((piece) => Number.isFinite(piece.muzzle.x) && Number.isFinite(piece.muzzle.y)));
      assert.ok(side.banners.length === 2, "each side carries two banners");
      assert.ok(side.runners.length === 2, "each side has runners");
    }
  }
});

test("the field is busy in every age: shot, smoke, flashes, bursts, banners and runners moving", () => {
  for (const era of [0, 1, 2, 3]) {
    const plan = planFor(era);
    assert.equal(plan.duration, era === 0 ? 10600 : 10400, "the show stays about ten seconds");
    const seen = { puffs: 0, flashes: 0, bursts: 0, balls: 0, kinds: new Set(), shells: 0, impacts: 0, recoil: false, banners: 0, runners: 0 };
    let runnerStart = null;
    let runnerMoved = false;
    const bannerWaves = new Set();
    for (let t = 0; t <= plan.duration; t += 250) {
      const frame = battleFxFrame(plan, t);
      seen.puffs += frame.puffs.length;
      seen.flashes += frame.flashes.length;
      seen.bursts += frame.bursts.length;
      seen.balls += frame.balls.length;
      for (const puff of frame.puffs) seen.kinds.add(puff.kind);
      for (const burst of frame.bursts) {
        if (burst.kind === "shell") seen.shells += 1;
        if (burst.kind === "impact") seen.impacts += 1;
      }
      if ([...frame.cannonsA, ...frame.cannonsD].some((piece) => piece.recoil > 0)) seen.recoil = true;
      seen.banners = Math.max(seen.banners, frame.bannersA.length + frame.bannersD.length);
      seen.runners = Math.max(seen.runners, frame.runnersA.length + frame.runnersD.length);
      for (const banner of [...frame.bannersA, ...frame.bannersD]) bannerWaves.add(Math.round(banner.wave * 10));
      const runner = frame.runnersA[0];
      if (!runnerStart) runnerStart = { x: runner.x, y: runner.y };
      else if (Math.hypot(runner.x - runnerStart.x, runner.y - runnerStart.y) > 1) runnerMoved = true;
    }
    assert.ok(seen.puffs > 20 && seen.bursts > 0 && seen.balls > 0, `era ${era}: busy field`);
    if (era > 0) assert.ok(seen.flashes > 0, `era ${era}: guns flash`);
    if (era === 0) assert.ok(seen.kinds.has("dust") && seen.kinds.has("smoke"), "era 0: engines throw dust and smoke");
    assert.ok(seen.recoil, `era ${era}: guns recoil`);
    if (era === 3) assert.ok(seen.shells > 0, "from 1945 a shell throws up a burst of dirt");
    else assert.ok(seen.impacts > 0, `era ${era}: each shot comes down in a burst`);
    assert.equal(seen.banners, 4);
    assert.equal(seen.runners, 4);
    assert.ok(bannerWaves.size > 3, "banners wave");
    assert.ok(runnerMoved, "runners move");
    if (era === 2) assert.ok(seen.kinds.has("gunsmoke"), "machine guns make smoke");
  }
});

test("a bigger army brings more pieces and more markers, and the plan is not random", () => {
  const small = planFor(1, { menA: 8000, menD: 8000, men: 16000 });
  const big = planFor(1, { menA: 240000, menD: 240000, men: 480000 });
  assert.ok(big.sideA.cannons.length > small.sideA.cannons.length);
  assert.ok(big.sideA.blocks.length > small.sideA.blocks.length);
  assert.ok(battleFxSize(240000).guns > battleFxSize(8000).guns);
  const again = planFor(1);
  assert.deepEqual(again.flashes, planFor(1).flashes);
  assert.deepEqual(again.balls, planFor(1).balls);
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
