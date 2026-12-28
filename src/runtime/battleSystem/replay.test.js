/*! Open Historia — Battle System: the battle replay tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/battleSystem/replay.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { BATTLE_SYSTEM_SETTINGS as S } from "./settings.js";
import {
  battleReplayFrame,
  battleReplayPins,
  buildBattleReplay,
  replayEraOf,
  replayTimeline,
} from "./replay.js";

const MIX = { infantry: 12000, cavalry: 2400, artillery: 1600 };
const POINTS = new Map([
  ["A3", [10.5, 50.5]],
  ["A2", [9.5, 50.5]],
  ["A4", [11.5, 50.5]],
]);
const NAMES = new Map([["A3", "Lombardy"], ["A2", "Piedmont"]]);
const COLORS = { France: "#1f4fb0", Austria: "#c9a227", Spain: "#c63b2d" };
const colorOf = (owner) => COLORS[owner] ?? null;

const army = (armyId, side, owner, extra = {}) => ({
  armyId,
  side,
  owner,
  menBefore: MIX,
  menAfter: { infantry: 11000, cavalry: 2200, artillery: 1500 },
  statusAfter: side === "attacker" ? "ready" : "retreating",
  ...extra,
});

const battleOf = (extra = {}) => ({
  id: "battle:1740-05-08:war-1:A3",
  kind: "battle",
  date: "1740-05-08",
  regionId: "A3",
  regionName: "Lombardy",
  warId: "war-1",
  goodGround: false,
  sides: {
    attacker: { owners: ["France"], armyIds: ["fr-1", "fr-2"], men: 48000, loss: 4800, rawStrength: 50000, strength: 52000, roll: 1.04 },
    defender: { owners: ["Austria"], armyIds: ["at-1", "at-2"], men: 44000, loss: 8800, rawStrength: 45000, strength: 40000, roll: 0.96 },
  },
  winnerSide: "attacker",
  winnerOwner: "France",
  loserOwner: "Austria",
  ratio: 1.3,
  winnerLoss: 0.08,
  loserLoss: 0.2,
  pursuit: false,
  surprisedArmies: [],
  calledArmyIds: [],
  armies: [
    army("fr-1", "attacker", "France"),
    army("fr-2", "attacker", "France", { menAfter: MIX }),
    army("at-1", "defender", "Austria", { menAfter: { infantry: 9000, cavalry: 1700, artillery: 1000 } }),
    army("at-2", "defender", "Austria", { menAfter: MIX }),
  ],
  retreats: [
    { armyId: "at-1", owner: "Austria", ok: true, safe: true, surrendered: false, destroyed: false, targetId: "A2", path: ["A2"], days: 2, enemyDays: 4, rearguard: null, reason: "" },
    { armyId: "at-2", owner: "Austria", ok: true, safe: true, surrendered: false, destroyed: false, targetId: "A2", path: ["A2"], days: 2, enemyDays: 4, rearguard: null, reason: "" },
  ],
  surrenderedArmyIds: [],
  destroyedArmyIds: [],
  rearguardArmyIds: [],
  ...extra,
});

const options = { points: POINTS, names: NAMES, colorOf };
const phaseMid = (replay, id) => {
  const phase = replay.phases.find((row) => row.id === id);
  return (phase.start + phase.end) / 2;
};
const phaseStart = (replay, id) => replay.phases.find((row) => row.id === id).start;
const phaseEnd = (replay, id) => replay.phases.find((row) => row.id === id).end;
const sidesOf = (replay, side) => replay.units.filter((unit) => unit.side === side);

test("the replay clock follows the five settings phases for a steady twenty-two seconds", () => {
  const timeline = replayTimeline();
  assert.deepEqual(timeline.map((row) => row.id), S.replay.phases);
  assert.equal(timeline[0].start, 0);
  assert.ok(Math.abs(timeline[timeline.length - 1].end - S.replay.durationSeconds) < 1e-9);
  assert.ok(S.replay.durationSeconds >= 20, "the replay is steady, not rushed");
  for (let index = 0; index < timeline.length; index += 1) {
    assert.ok(timeline[index].end > timeline[index].start);
    if (index > 0) assert.ok(Math.abs(timeline[index].start - timeline[index - 1].end) < 1e-9);
  }
});

test("the replay reads the stored battle, its blocks, its result and its own ground", () => {
  const replay = buildBattleReplay(battleOf(), options);
  assert.equal(replay.durationSeconds, S.replay.durationSeconds);
  assert.equal(replay.regionName, "Lombardy");
  assert.equal(replay.winnerSide, "attacker");
  assert.equal(replay.loserSide, "defender");
  assert.equal(replay.era.id, "gunpowder");
  assert.equal(replay.sides.attacker.color, "#1f4fb0");
  assert.equal(replay.sides.defender.color, "#c9a227");
  assert.equal(replay.result.winnerOwner, "France");
  assert.equal(replay.result.loserOwner, "Austria");
  assert.equal(replay.result.attackerLoss, 4800);
  assert.equal(replay.result.defenderLoss, 8800);
  assert.equal(replay.result.ratio, 1.3);
  assert.ok(sidesOf(replay, "attacker").length >= S.replay.minUnitsPerSide);
  assert.ok(sidesOf(replay, "defender").length >= S.replay.minUnitsPerSide);
  assert.ok(sidesOf(replay, "attacker").length > sidesOf(replay, "defender").length, "the larger side has more blocks");
  for (const unit of replay.units) {
    assert.ok(["infantry", "cavalry", "artillery"].includes(unit.arm));
    assert.ok(unit.blocks.length >= 1);
    assert.equal(unit.blocks[0].arm, unit.arm);
    assert.equal(unit.color, unit.side === "attacker" ? "#1f4fb0" : "#c9a227");
    assert.equal(unit.fate, unit.side === "defender" ? "retreats" : "holds");
  }
  assert.ok(replay.terrain.roads.length >= 4);
  assert.ok(replay.terrain.contours.length >= 3);
  assert.ok(replay.terrain.towns.length >= 2);
  assert.ok(replay.terrain.woods.length >= 4);
  assert.ok(Array.isArray(replay.terrain.pools));
  assert.ok(Array.isArray(replay.terrain.marsh));
  assert.ok(S.replay.terrainKinds.includes(replay.terrain.kind));
  assert.ok(replay.terrain.labels.some((label) => label.name === "Lombardy"));
  assert.ok(replay.terrain.labels.some((label) => label.name === "Piedmont"));
  assert.equal(replay.retreat.targetId, "A2");
  assert.equal(replay.retreat.targetName, "Piedmont");
  assert.equal(replay.retreat.real, true);
  assert.ok(replay.retreat.dx < -0.99, "the retreat bearing points west to the real region");
  assert.ok(Math.abs(replay.retreat.dy) < 1e-6);
  assert.deepEqual(buildBattleReplay(battleOf(), options), replay, "the replay is deterministic");
});

test("the frame advances through deploy, fire and advance, clash and flank, line breaks and retreat", () => {
  const replay = buildBattleReplay(battleOf(), options);
  assert.equal(battleReplayFrame(replay, 0).phaseId, "deploy");
  assert.equal(battleReplayFrame(replay, phaseMid(replay, "deploy")).phaseId, "deploy");
  assert.equal(battleReplayFrame(replay, phaseMid(replay, "fireAndAdvance")).phaseId, "fireAndAdvance");
  assert.equal(battleReplayFrame(replay, phaseMid(replay, "clashAndFlank")).phaseId, "clashAndFlank");
  assert.equal(battleReplayFrame(replay, phaseMid(replay, "lineBreaks")).phaseId, "lineBreaks");
  assert.equal(battleReplayFrame(replay, phaseMid(replay, "loserRetreats")).phaseId, "loserRetreats");

  const fire = battleReplayFrame(replay, phaseMid(replay, "fireAndAdvance"));
  assert.ok(fire.effects.length > 0, "artillery and muskets fire during the advance");
  assert.ok(fire.effects.some((effect) => effect.kind === "smoke" || effect.kind === "flash"));
  const clash = battleReplayFrame(replay, phaseMid(replay, "clashAndFlank"));
  assert.ok(clash.effects.some((effect) => effect.kind === "spark" || effect.kind === "smoke"));

  const flanker = replay.units.find((unit) => unit.isFlanker);
  assert.ok(flanker, "one winner unit goes round the flank");
  const before = battleReplayFrame(replay, phaseStart(replay, "clashAndFlank"));
  const after = battleReplayFrame(replay, phaseEnd(replay, "clashAndFlank") - 0.001);
  const flankBefore = before.units.find((unit) => unit.id === flanker.id);
  const flankAfter = after.units.find((unit) => unit.id === flanker.id);
  assert.ok(flankAfter.x > flankBefore.x + 20, "the flanker swings wide");
  assert.ok(flankAfter.y > flankBefore.y + 20, "the flanker comes in behind the enemy line");

  const lineBreak = battleReplayFrame(replay, phaseEnd(replay, "lineBreaks") - 0.001);
  assert.ok(lineBreak.units.filter((unit) => unit.side === "defender").every((unit) => unit.routed), "the loser's line breaks");
});

test("at the end the loser is off screen in the true retreat direction, and skip is that frame", () => {
  const replay = buildBattleReplay(battleOf(), options);
  const lastPhase = replay.phases.find((row) => row.id === "loserRetreats");
  const start = battleReplayFrame(replay, lastPhase.start);
  const finish = battleReplayFrame(replay, replay.durationSeconds);
  assert.equal(finish.finished, true);
  const losers = finish.units.filter((unit) => unit.side === "defender");
  assert.ok(losers.length > 1);
  for (const unit of losers) {
    assert.equal(unit.offscreen, true, "the loser leaves the paper");
    assert.ok(unit.x < -26, "the loser retired off the west edge, toward A2");
    assert.ok(unit.x < start.units.find((row) => row.id === unit.id).x - 200);
  }
  const skipped = battleReplayFrame(replay, replay.durationSeconds + 100);
  assert.deepEqual(skipped, finish, "skip shows the same finished frame");
  const beforeDeploy = battleReplayFrame(replay, 0);
  assert.notDeepEqual(beforeDeploy.units, finish.units, "replaying starts from the deployment");
});

test("blocks scale with each side's men and the front bends instead of standing in one row", () => {
  const small = buildBattleReplay(battleOf({
    sides: {
      attacker: { owners: ["France"], armyIds: ["fr-1"], men: 3000, loss: 300 },
      defender: { owners: ["Austria"], armyIds: ["at-1"], men: 18000, loss: 1800 },
    },
    armies: [
      army("fr-1", "attacker", "France", { menBefore: { infantry: 2500, cavalry: 300, artillery: 200 }, menAfter: { infantry: 2400, cavalry: 280, artillery: 180 } }),
      army("at-1", "defender", "Austria", { menBefore: { infantry: 13500, cavalry: 2700, artillery: 1800 }, menAfter: { infantry: 12000, cavalry: 2400, artillery: 1600 } }),
    ],
    retreats: [{ armyId: "at-1", owner: "Austria", ok: true, targetId: "A2", path: ["A2"], surrendered: false, destroyed: false }],
  }), options);
  assert.equal(sidesOf(small, "attacker").length, S.replay.minUnitsPerSide);
  assert.ok(sidesOf(small, "defender").length > sidesOf(small, "attacker").length, "more men means more blocks");

  const replay = buildBattleReplay(battleOf(), options);
  for (const side of ["attacker", "defender"]) {
    const units = sidesOf(replay, side);
    const ys = units.map((unit) => unit.lineY);
    const xs = units.map((unit) => unit.lineX);
    assert.ok(Math.max(...ys) - Math.min(...ys) > 20, `${side} line bends in depth`);
    assert.ok(Math.max(...xs) - Math.min(...xs) > replay.width * 0.45, `${side} line spans the field`);
    assert.ok(units.some((unit) => Math.abs(unit.lineAngle) > 1), `${side} blocks follow the bent tangent`);
    assert.ok(units.some((unit) => unit.rank === 1), `${side} has a supporting rank`);
    assert.ok(units.some((unit) => unit.rank === 0), `${side} has a front rank`);
  }
});

test("nation colours come from each owner, and the era changes the fight", () => {
  const medieval = buildBattleReplay(battleOf({ id: "battle:1400-05-08:war-1:A3", date: "1400-05-08" }), options);
  const early = buildBattleReplay(battleOf({ id: "battle:1849-05-08:war-1:A3", date: "1849-05-08" }), options);
  const late = buildBattleReplay(battleOf({ id: "battle:1900-05-08:war-1:A3", date: "1900-05-08" }), options);
  assert.equal(replayEraOf("1400-05-08"), "medieval");
  assert.equal(replayEraOf("1500-01-01"), "gunpowder");
  assert.equal(replayEraOf("1849-12-31"), "gunpowder");
  assert.equal(replayEraOf("1850-01-01"), "laterGunpowder");
  assert.equal(replayEraOf("1955-12-31"), "laterGunpowder");
  assert.equal(medieval.era.id, "medieval");
  assert.equal(early.era.id, "gunpowder");
  assert.equal(late.era.id, "laterGunpowder");
  assert.equal(sidesOf(medieval, "attacker").some((unit) => unit.arm === "artillery"), false, "medieval blocks are swords and horse");
  assert.ok(sidesOf(early, "attacker").some((unit) => unit.arm === "artillery"), "gunpowder armies have cannon");
  assert.ok(late.era.lineSpread > early.era.lineSpread, "later gunpowder lines are looser");

  const medievalFire = battleReplayFrame(medieval, phaseMid(medieval, "fireAndAdvance"));
  assert.equal(medievalFire.effects.some((effect) => effect.kind === "smoke" || effect.kind === "flash"), false, "no gunpowder smoke before 1500");
  assert.ok(battleReplayFrame(medieval, phaseMid(medieval, "clashAndFlank")).effects.some((effect) => effect.kind === "clash"), "medieval clash is sword and lance");
  const earlyFire = battleReplayFrame(early, phaseMid(early, "fireAndAdvance"));
  assert.ok(earlyFire.effects.some((effect) => effect.kind === "smoke"), "gunpowder battle fires");
  const lateFire = battleReplayFrame(late, phaseMid(late, "fireAndAdvance"));
  assert.ok(lateFire.effects.filter((effect) => effect.kind === "smoke").length > earlyFire.effects.filter((effect) => effect.kind === "smoke").length, "later gunpowder puts more smoke in the air");

  const allies = buildBattleReplay(battleOf({
    sides: {
      attacker: { owners: ["France", "Spain"], armyIds: ["fr-1", "es-1"], men: 30000, loss: 3000 },
      defender: { owners: ["Austria"], armyIds: ["at-1"], men: 12000, loss: 1200 },
    },
    armies: [
      army("fr-1", "attacker", "France"),
      army("es-1", "attacker", "Spain"),
      army("at-1", "defender", "Austria"),
    ],
    retreats: [{ armyId: "at-1", owner: "Austria", ok: true, targetId: "A2", path: ["A2"], surrendered: false, destroyed: false }],
  }), options);
  assert.ok(sidesOf(allies, "attacker").some((unit) => unit.owner === "France" && unit.color === "#1f4fb0"));
  assert.ok(sidesOf(allies, "attacker").some((unit) => unit.owner === "Spain" && unit.color === "#c63b2d"), "each nation keeps its own colour");
  assert.equal(allies.sides.attacker.ownerColors.includes("#c63b2d"), true);
});

test("broken blocks shatter with the stored losses", () => {
  const replay = buildBattleReplay(battleOf(), options);
  const broken = replay.units.filter((unit) => unit.shatters);
  assert.ok(broken.length > 0, "units that took losses shatter");
  for (const unit of broken) {
    assert.ok(unit.shatterAt > phaseStart(replay, "clashAndFlank") && unit.shatterAt < phaseEnd(replay, "lineBreaks"));
  }
  const unit = broken[0];
  const during = battleReplayFrame(replay, unit.shatterAt + 0.25);
  const shards = during.effects.filter((effect) => effect.kind === "shard");
  assert.ok(shards.length > 0, "pieces fly from the broken block");
  assert.ok(shards.some((effect) => effect.color === unit.color));
  const after = battleReplayFrame(replay, unit.shatterAt + replay.shatterSeconds + 0.05);
  const gone = after.units.find((row) => row.id === unit.id);
  assert.equal(gone.shattered, true);
  assert.equal(gone.opacity, 0);
});

test("every block is pre-positioned on the map at the first frame, supports and reserves included", () => {
  const replay = buildBattleReplay(battleOf({ calledArmyIds: ["fr-2"] }), options);
  const attacker = sidesOf(replay, "attacker");
  const defender = sidesOf(replay, "defender");
  assert.ok(attacker.some((unit) => unit.reinforcement === "called"), "a called army is marked as a support");
  assert.ok(defender.some((unit) => unit.reinforcement === "reserve"), "a large side with no call-up marks reserves");
  const start = battleReplayFrame(replay, 0);
  const deploy = battleReplayFrame(replay, phaseMid(replay, "deploy"));
  for (const unit of replay.units) {
    assert.ok(unit.deployFrom, `${unit.id} has a pre-position`);
    assert.ok(unit.deployFrom.x >= 0 && unit.deployFrom.x <= replay.width, `${unit.id} starts on the map in x`);
    assert.ok(unit.deployFrom.y >= 0 && unit.deployFrom.y <= replay.height, `${unit.id} starts on the map in y`);
    for (const frame of [start, deploy]) {
      const live = frame.units.find((row) => row.id === unit.id);
      assert.equal(live.offscreen, false, `${unit.id} is drawn on the field from the start`);
      assert.equal(live.opacity, 1, `${unit.id} is visible before the fight begins`);
    }
  }
  const incoming = replay.units.filter((unit) => unit.reinforcement);
  for (const unit of incoming) {
    const live = start.units.find((row) => row.id === unit.id);
    assert.ok(live.x >= 0 && live.x <= replay.width && live.y >= 0 && live.y <= replay.height, `${unit.id} waits in the rear, not off the map`);
  }
  const called = attacker.find((unit) => unit.reinforcement === "called");
  assert.equal(called.rank, 1, "called supports are drawn up in the rear rank");
  assert.ok(called.deployFrom.y < called.lineY, "an attacker support starts behind its place in the rear line");
  assert.ok(called.deployFrom.y > 0, "the rear line is still on the map");
});

test("each side shows more infantry blocks than cavalry, and more cavalry than artillery", () => {
  for (const sample of [battleOf(), battleOf({
    sides: {
      attacker: { owners: ["France"], armyIds: ["fr-1"], men: 6000, loss: 600 },
      defender: { owners: ["Austria"], armyIds: ["at-1"], men: 6000, loss: 600 },
    },
    armies: [
      army("fr-1", "attacker", "France", { menBefore: { infantry: 1200, cavalry: 3600, artillery: 1200 }, menAfter: { infantry: 1100, cavalry: 3300, artillery: 1100 } }),
      army("at-1", "defender", "Austria"),
    ],
    retreats: [{ armyId: "at-1", owner: "Austria", ok: true, targetId: "A2", path: ["A2"], surrendered: false, destroyed: false }],
  })]) {
    const replay = buildBattleReplay(sample, options);
    for (const side of ["attacker", "defender"]) {
      const arms = { infantry: 0, cavalry: 0, artillery: 0 };
      for (const unit of sidesOf(replay, side)) arms[unit.arm] += 1;
      assert.ok(arms.infantry > arms.cavalry, `${side} has more infantry (${arms.infantry}) than cavalry (${arms.cavalry})`);
      assert.ok(arms.cavalry > arms.artillery, `${side} has more cavalry (${arms.cavalry}) than artillery (${arms.artillery})`);
      assert.ok(arms.artillery > 0, `${side} still has guns in the gunpowder era`);
    }
  }
});

test("the generated land background varies by battle and stays the same for one battle", () => {
  const kinds = new Set();
  for (let index = 0; index < 12; index += 1) {
    const replay = buildBattleReplay(battleOf({ id: `battle:1740-05-08:war-1:land-${index}`, regionId: "A3" }), options);
    kinds.add(replay.terrain.kind);
    assert.ok(replay.terrain.roads.length >= 4);
    assert.ok(replay.terrain.woods.length >= 4);
    if (replay.terrain.kind === "marsh") assert.ok(replay.terrain.marsh.length > 0, "marsh ground has marsh marks");
  }
  assert.ok(kinds.size >= 3, "generated ground varies between battles");
  const first = buildBattleReplay(battleOf({ id: "battle:same:terrain" }), options).terrain;
  const second = buildBattleReplay(battleOf({ id: "battle:same:terrain" }), options).terrain;
  assert.deepEqual(first, second);
});

test("the stored winner decides the replay, not the raw strengths", () => {
  const upset = buildBattleReplay(battleOf({
    winnerSide: "defender",
    winnerOwner: "Austria",
    loserOwner: "France",
    sides: {
      attacker: { owners: ["France"], armyIds: ["fr-1", "fr-2"], men: 48000, loss: 9600 },
      defender: { owners: ["Austria"], armyIds: ["at-1", "at-2"], men: 44000, loss: 3500 },
    },
    armies: [
      army("fr-1", "attacker", "France", { statusAfter: "retreating" }),
      army("fr-2", "attacker", "France", { statusAfter: "retreating" }),
      army("at-1", "defender", "Austria", { statusAfter: "ready" }),
      army("at-2", "defender", "Austria", { statusAfter: "ready" }),
    ],
    retreats: [
      { armyId: "fr-1", owner: "France", ok: true, targetId: "A2", path: ["A2"], surrendered: false, destroyed: false },
      { armyId: "fr-2", owner: "France", ok: true, targetId: "A2", path: ["A2"], surrendered: false, destroyed: false },
    ],
  }), options);
  assert.equal(upset.winnerSide, "defender");
  assert.equal(upset.result.winnerOwner, "Austria");
  assert.equal(upset.result.attackerLoss, 9600);
  assert.equal(upset.result.defenderLoss, 3500);
  const finish = battleReplayFrame(upset, upset.durationSeconds);
  const attackers = finish.units.filter((unit) => unit.side === "attacker");
  assert.ok(attackers.every((unit) => unit.offscreen), "the stored loser (attacker) retreats off screen");
  assert.ok(finish.units.filter((unit) => unit.side === "defender").every((unit) => !unit.offscreen && unit.fate === "holds"));
});

test("a surrender shows the loser laying down arms instead of retreating", () => {
  const surrendered = buildBattleReplay(battleOf({
    id: "battle:1740-05-09:war-1:A3",
    kind: "surrender",
    winnerSide: "attacker",
    retreats: [
      { armyId: "at-1", owner: "Austria", ok: true, surrendered: true, destroyed: false, targetId: "", path: [], days: null, enemyDays: null, rearguard: null, reason: "noPath" },
      { armyId: "at-2", owner: "Austria", ok: true, surrendered: true, destroyed: false, targetId: "", path: [], days: null, enemyDays: null, rearguard: null, reason: "noPath" },
    ],
    surrenderedArmyIds: ["at-1", "at-2"],
    armies: [
      army("fr-1", "attacker", "France", { statusAfter: "ready" }),
      army("fr-2", "attacker", "France", { statusAfter: "ready" }),
      army("at-1", "defender", "Austria", { statusAfter: "surrendered" }),
      army("at-2", "defender", "Austria", { statusAfter: "surrendered" }),
    ],
  }), options);
  assert.equal(surrendered.retreat.hasRetreat, false);
  assert.equal(surrendered.result.surrendered, true);
  const finish = battleReplayFrame(surrendered, surrendered.durationSeconds);
  const losers = finish.units.filter((unit) => unit.side === "defender");
  assert.ok(losers.length > 0);
  assert.ok(losers.every((unit) => unit.fate === "surrendered"));
  assert.ok(losers.every((unit) => !unit.offscreen && unit.opacity < 0.3));
});

test("battle pins show the latest battle in each mapped region", () => {
  const points = new Map([["A3", [10.5, 50.5]], ["B1", [20, 40]], ["C1", [30, 30]]]);
  const first = battleOf({ id: "battle:1", regionId: "A3", regionName: "Lombardy" });
  const second = battleOf({ id: "battle:2", regionId: "A3", regionName: "Lombardy", winnerSide: "defender", winnerOwner: "Austria" });
  const third = battleOf({ id: "battle:3", regionId: "B1", regionName: "Tirol" });
  const unmapped = battleOf({ id: "battle:4", regionId: "Z9", regionName: "Nowhere" });
  const pins = battleReplayPins([first, second, third, unmapped], points);
  assert.deepEqual(pins.map((pin) => pin.id), ["battle:2", "battle:3"]);
  assert.equal(pins.find((pin) => pin.id === "battle:2").winnerOwner, "Austria");
  assert.deepEqual(pins.find((pin) => pin.id === "battle:2").at, [10.5, 50.5]);
  assert.equal(battleReplayPins([first, second, third], points, { most: 1 }).length, 1);
});

test("replay fills the field with varied formations, advance arrows and lingering smoke", () => {
  const replay = buildBattleReplay(battleOf(), options);
  assert.ok(sidesOf(replay, "attacker").length >= 50, "large armies show many blocks");
  assert.ok(sidesOf(replay, "defender").length >= 45, "large armies show many blocks on both sides");
  const formations = new Set(replay.units.map((unit) => unit.formation));
  assert.ok(formations.size >= 3, "several formations appear on one field");
  const blockCount = { line: 1, column: 2, square: 4, echelon: 2, wedge: 1, battery: 2 };
  for (const unit of replay.units) {
    assert.ok(S.replay.formations[unit.arm].includes(unit.formation), `${unit.arm} keeps to its formation list`);
    assert.equal(unit.blocks.length, blockCount[unit.formation], `${unit.formation} block shape`);
    if (unit.formation === "wedge") assert.equal(unit.blocks[0].shape, "wedge");
  }
  assert.ok(replay.advances.length >= 4, "both sides show advance arrows");
  assert.ok(replay.advances.some((arrow) => arrow.side === "attacker" && arrow.y2 > arrow.y1));
  assert.ok(replay.advances.some((arrow) => arrow.side === "defender" && arrow.y2 < arrow.y1));
  const frame = battleReplayFrame(replay, phaseMid(replay, "fireAndAdvance"));
  const clouds = frame.effects.filter((effect) => effect.kind === "smoke" && effect.cloud);
  assert.ok(clouds.length >= S.replay.smokeClouds.gunpowder, "lingering smoke clouds hang over the field");
  assert.ok(clouds.every((cloud) => cloud.opacity >= 0.3 && cloud.r >= 15), "clouds stay visible");
  assert.ok(frame.effects.some((effect) => effect.kind === "smoke" && effect.r > 14), "puffs grow into larger smoke");
  const late = buildBattleReplay(battleOf({ id: "battle:1880-05-08:war-1:A3", date: "1880-05-08" }), options);
  const lateClouds = battleReplayFrame(late, phaseMid(late, "fireAndAdvance")).effects
    .filter((effect) => effect.kind === "smoke" && effect.cloud);
  assert.ok(lateClouds.length > clouds.length, "later gunpowder battles show more smoke");
});
