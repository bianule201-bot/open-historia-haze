/*! Open Historia — the named armies' battle animation plan and frame states © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The pure half of the clash animation (Map/ArmyBattleFx.jsx): what happens
// when two armies meet, how big each army looks, how each age fights, and how
// the battle ends.
//
// Each army opens into a dense line of markers: ranks across the field and
// rows behind the front, split into left flank, centre and right flank. The
// number of markers and rows grows with the army's real men, so a great army
// fills the field with more markers and a small one stays small; the soldier
// models themselves are the same size on both sides. Small Napoleonic-style
// cannons from 1500 (catapults before 1500) stand behind the line and fire
// over it.
//
// A full battle lasts about ten seconds and nothing is rushed.
//
//   before 1500   melee. Both lines charge head on and meet in a clash of
//                 steel glints and dust along the front.
//   1500 onward   firefight. Both lines face each other with open ground
//                 between them and fire volleys of musket or rifle shot:
//                 light smoke along every marker and dust kicked from the
//                 ground.
//
// During the fight some markers break and rush off the screen, most of all on
// the losing side. A side that had reinforcement armies gets new markers
// marching in from off screen to take the empty places in the line.
//
// The ending follows the battle's verdict:
//   any winner   the beaten army turns round and runs off the screen, and
//                the winner stays on the field.
//   Stalemate    both armies pull back behind where they started.
// Markers never fade out: every unit stays visible while it is on the field.
// Reduce motion (`still`) calms the field effects and drops the screen shake,
// but the battle still plays its full length with the same moves, so the
// units that leave and arrive are never rushed.
//
// Everything here is flat arithmetic so node can test it and a preview page
// can play it without the map. planBattleFx picks the show; battleFxFrame
// gives every moving part at a moment `t` (ms). Map/ArmyBattleFx.jsx draws it.

export const BATTLE_FX_MELEE = "melee";
export const BATTLE_FX_FIREFIGHT = "firefight";

export const BATTLE_FX_ROUT = "rout";
export const BATTLE_FX_DEFEAT = "defeat";
export const BATTLE_FX_STALEMATE = "stalemate";

export const VERDICT_COLORS = Object.freeze({
  "Decisive victory": "#fcd34d",
  Victory: "#e5e7eb",
  "Pyrrhic victory": "#d6b28a",
  Stalemate: "#cbd5e1",
});

const SMOKE_COLORS = Object.freeze(["rgb(172, 170, 165)", "rgb(156, 154, 149)", "rgb(140, 138, 133)"]);
const GUNSMOKE_COLORS = Object.freeze(["rgb(242, 241, 237)", "rgb(230, 229, 224)", "rgb(216, 215, 210)"]);
const DUST_COLORS = Object.freeze(["rgb(188, 162, 126)", "rgb(176, 150, 114)"]);

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const clamp01 = (value) => clamp(value, 0, 1);
const lerp = (a, b, p) => a + (b - a) * p;
const easeIn = (p) => p * p;
const easeOut = (p) => 1 - (1 - p) * (1 - p);
const smooth = (p) => p * p * (3 - 2 * p);

const seededRandom = (seedText) => {
  const text = String(seedText ?? "");
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  let state = hash >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

// The age's way of fighting: melee before 1500, firefight from 1500 on.
export const battleFxEraMode = (era) => (Number(era) <= 0 ? BATTLE_FX_MELEE : BATTLE_FX_FIREFIGHT);

// What the verdict does on the field.
export const battleFxOutcome = (verdictLabel) => {
  const label = String(verdictLabel ?? "");
  if (label === "Stalemate") return BATTLE_FX_STALEMATE;
  if (label === "Decisive victory") return BATTLE_FX_ROUT;
  return BATTLE_FX_DEFEAT;
};

// How many markers across, rows deep and engines a side has, from its real
// men. A small army still shows a compact line; a great army fills the field.
export const battleFxSize = (men) => {
  const n = Math.max(1, Number(men) || 0);
  const cols = n < 5000 ? 4 : n < 15000 ? 5 : n < 30000 ? 6 : n < 60000 ? 7 : n < 100000 ? 8 : n < 180000 ? 10 : 12;
  const rows = n < 10000 ? 2 : n < 45000 ? 3 : 4;
  const guns = n < 20000 ? 1 : n < 60000 ? 2 : n < 150000 ? 3 : 4;
  return { cols, rows, guns };
};

// Flank, centre and flank groups as counts of markers across.
const GROUP_PATTERN = Object.freeze({
  1: [1],
  2: [1, 1],
  3: [1, 1, 1],
  4: [1, 2, 1],
  5: [2, 1, 2],
  6: [2, 2, 2],
  7: [2, 3, 2],
  8: [3, 2, 3],
  9: [3, 3, 3],
  10: [3, 4, 3],
  11: [4, 3, 4],
  12: [4, 4, 4],
});

// The places of each marker across the line, centred on nought, with a
// wider gap between the flank, centre and flank groups.
const alongPositions = (cols, unit) => {
  const groups = GROUP_PATTERN[cols] || [cols];
  const gap = unit * 1.0;
  const groupGap = unit * 0.65;
  const raw = [];
  let cursor = 0;
  let first = true;
  for (const count of groups) {
    for (let index = 0; index < count; index += 1) {
      if (first) first = false;
      else cursor += gap + (index === 0 ? groupGap : 0);
      raw.push(cursor);
    }
  }
  const middle = (raw[0] + raw[raw.length - 1]) / 2;
  return raw.map((value) => value - middle);
};

// The full width of a line across the field, in units, for a number of markers.
const acrossSpanUnits = (cols) => (cols - 1) + ((GROUP_PATTERN[cols] || [cols]).length - 1) * 0.65;

// Build one army's formation about its front-centre anchor at a stop.
// Returns world places for the start and the fight, for markers and engines.
const buildSide = ({ anchorStart, anchorStop, cols, rows, guns, unit, ux, uy, px, py, away, angle, side, engine }) => {
  const rowDepth = unit * 0.68;
  const face = side === "a" ? 1 : -1;
  const catapult = engine === "catapult";
  const along = alongPositions(cols, unit);
  const at = (anchor, across, back) => ({
    x: anchor.x + px * across + ux * away * back,
    y: anchor.y + py * across + uy * away * back,
  });
  const blocks = [];
  for (let row = rows - 1; row >= 0; row -= 1) {
    for (let col = 0; col < cols; col += 1) {
      const across = along[col];
      const back = row * rowDepth;
      blocks.push({
        side,
        col,
        row,
        along: across,
        back,
        start: at(anchorStart, across, back),
        stop: at(anchorStop, across, back),
        delay: 20 + row * 26 + Math.round(Math.abs(col - (cols - 1) / 2) * 14),
      });
    }
  }
  const span = along[along.length - 1] - along[0];
  const gunAlong = guns <= 0
    ? []
    : guns === 1
      ? [0]
      : guns === 2
        ? [-span * 0.28, span * 0.28]
        : guns === 3
          ? [-span * 0.36, 0, span * 0.36]
          : [-span * 0.42, -span * 0.14, span * 0.14, span * 0.42];
  const backGun = (rows - 1) * rowDepth + unit * 1.0;
  // A small field piece: a Napoleonic gun sits lower and smaller than a
  // marker's rank. A catapult stays a little larger than the gun.
  const cannonSize = unit * (catapult ? 1.3 : 1.22);
  const cannons = gunAlong.map((across) => {
    const start = at(anchorStart, across, backGun);
    const stop = at(anchorStop, across, backGun);
    // Where the shot leaves: a cannon's muzzle, or a catapult's cup. A sprite
    // faces right; the defender's is mirrored left.
    const localX = face * ((catapult ? 32 : 36) / 96) * cannonSize;
    const localY = (-(catapult ? 18 : 10) / 72) * cannonSize * 0.75;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const muzzle = {
      x: stop.x + cos * localX - sin * localY,
      y: stop.y + sin * localX + cos * localY,
    };
    return { side, start, stop, angle, face, aimAngle: angle + (face === 1 ? 0 : Math.PI), size: cannonSize, muzzle };
  });
  return { side, unit, cols, rows, engine, blocks, cannons, replacements: [], frontWidth: span + unit };
};

// A plan for one battle's show.
//   a, d        screen places of attacker and defender at the start
//   era         the game's era (0 before 1500, 1 to 3 after)
//   verdict     the battle's verdict label (Decisive victory, Victory, ...)
//   winner      "attacker" or "defender"
//   menA, menD  the men each side had before the battle (sets the size of each line)
//   full        true for the player's own battle, false for a small show
//   still       Reduce motion: no movement, smoke and tag fade only
//   diagonal    the screen's diagonal, enough room for a beaten army to run off
export const planBattleFx = ({
  a = { x: 0, y: 0 },
  d = { x: 0, y: 0 },
  era = 1,
  verdict = "Victory",
  winner = "attacker",
  menA = 0,
  menD = 0,
  men = 0,
  full = true,
  still = false,
  seed = "",
  diagonal = 900,
  width = 1280,
  height = 720,
  groundTop = null,
  groundBottom = null,
  topInset = 0,
  bottomInset = 0,
  reinforceA = 0,
  reinforceD = 0,
} = {}) => {
  const mode = battleFxEraMode(era);
  const outcome = battleFxOutcome(verdict);
  const loserIsAttacker = winner !== "attacker";
  const random = seededRandom(`${seed}|${mode}|${outcome}`);
  const melee = mode === BATTLE_FX_MELEE;
  const fallbackMen = Number(men) > 0 ? Number(men) / 2 : 90000;
  const menAValue = Number(menA) > 0 ? Number(menA) : fallbackMen;
  const menDValue = Number(menD) > 0 ? Number(menD) : fallbackMen;
  const sizeA = battleFxSize(menAValue);
  const sizeD = battleFxSize(menDValue);

  const engine = melee ? "catapult" : "cannon";
  // A smaller army is shown by fewer markers and rows, never by smaller
  // soldier models: both sides use the same marker size on screen.
  // Fit both lines fully on the field: the markers across must fit the ground
  // between the overlays (title above, controls below), and the rows and
  // engines behind each front plus the gap between the lines must fit the
  // window's width, with room for the advance and the melee heave. A line
  // never runs off the screen at any window size, phones included.
  const spanUnits = Math.max(acrossSpanUnits(sizeA.cols), acrossSpanUnits(sizeD.cols));
  // The room a side needs behind its front: its rows, its small engine and a
  // little lean of the line.
  const backUnits = (size) => (size.rows - 1) * 0.68 + 1.0 + 0.65 + 0.4;
  const heaveUnits = melee ? 1.1 : 0.4;
  const fieldWidth = Number(width) > 0 ? Number(width) : 1280;
  const fieldHeight = Number(height) > 0 ? Number(height) : 720;
  const rawHorizon = Number(groundTop) >= 0 ? Number(groundTop) : fieldHeight * 0.4;
  const rawBottom = Number(groundBottom) > 0 ? Number(groundBottom) : fieldHeight * 0.88;
  const bandTop = Math.max(rawHorizon, Math.max(0, Number(topInset) || 0) + 6);
  const bandBottom = Math.min(rawBottom, fieldHeight - Math.max(0, Number(bottomInset) || 0) - 6);
  const groundBand = Math.max(40, bandBottom - bandTop);
  const gapFactor = melee ? 0.58 : 2.15;
  const fitUnit = Math.min(
    (Math.max(20, groundBand - 16) * 0.96) / (spanUnits + 0.9 + 2 * heaveUnits),
    (fieldWidth * 0.94) / (backUnits(sizeA) + backUnits(sizeD) + gapFactor * 2 + 2 * heaveUnits + 2 * 0.9),
  );
  const baseUnit = clamp(fitUnit, 8, 52);
  const unit = full ? baseUnit : baseUnit * 0.84;
  const unitA = unit;
  const unitD = unit;

  // Safe anchors: each line's front stands far enough in from its edge for
  // the rows and engines behind it, and both are centred in the ground band
  // so neither the start nor the fight is cut off by the screen edge. The
  // caller's anchors are replaced by these fitted ones.
  const margin = Math.max(4, Math.min(fieldWidth, fieldHeight) * 0.015);
  const backA = backUnits(sizeA) * unit;
  const backD = backUnits(sizeD) * unit;
  const edgeIn = unit * (0.9 + heaveUnits);
  const cy = bandTop + groundBand / 2;
  a = { x: margin + backA + edgeIn, y: cy };
  d = { x: fieldWidth - margin - backD - edgeIn, y: cy };
  const dx = Number(d.x) - Number(a.x);
  const dy = Number(d.y) - Number(a.y);
  const dist = Math.hypot(dx, dy) || 1;
  const ux = dx / dist;
  const uy = dy / dist;
  const px = -uy;
  const py = ux;
  const mid = { x: (a.x + d.x) / 2, y: (a.y + d.y) / 2 };

  // Where the front-centre of each line stops for the fight.
  const gapHalf = unit * gapFactor;
  const aStop = { x: mid.x - ux * gapHalf, y: mid.y - uy * gapHalf };
  const dStop = { x: mid.x + ux * gapHalf, y: mid.y + uy * gapHalf };

  const baseAngle = Math.atan2(uy, ux);
  const sideA = buildSide({
    anchorStart: a, anchorStop: aStop, ...sizeA, unit: unitA, ux, uy, px, py, away: -1, angle: baseAngle, side: "a", engine,
  });
  const sideD = buildSide({
    anchorStart: d, anchorStop: dStop, ...sizeD, unit: unitD, ux, uy, px, py, away: 1, angle: baseAngle, side: "d", engine,
  });
  const sides = { a: sideA, d: sideD };
  const flee = Math.max(420, Number(diagonal) || 900) * 1.15 + 220;

  // Timing: a full battle lasts about ten seconds and nothing is rushed: the
  // lines take their time to advance, and the beaten army has nearly three
  // seconds to turn and leave the screen. The show is never shortened, even
  // when Reduce motion is on.
  const duration = melee ? (full ? 10600 : 7200) : (full ? 10400 : 7000);
  const chargeEnd = melee ? (full ? 1800 : 1400) : (full ? 1500 : 1200);
  const resultStart = melee ? (full ? 7650 : 5200) : (full ? 7550 : 5050);
  const tagStart = resultStart + 140;

  const puffs = [];
  const flashes = [];
  const bursts = [];
  const balls = [];

  // The front marker of each side, left to right, for volleys and targets.
  const frontBlocks = (side) => sides[side].blocks.filter((block) => block.row === 0);

  // Some markers break and run during the fight, most of all on the losing
  // side. A side with rejoining armies gets new markers marching in from off
  // screen to take the empty places.
  const planBreaks = (side, isLoser, reinforceCount) => {
    const formation = sides[side];
    const sideBlocks = formation.blocks;
    if (!sideBlocks.length) return;
    const count = Math.max(1, Math.round(sideBlocks.length * (isLoser ? 0.18 : 0.06)));
    const pool = [...sideBlocks];
    for (let index = pool.length - 1; index > 0; index -= 1) {
      const swap = Math.floor(random() * (index + 1));
      [pool[index], pool[swap]] = [pool[swap], pool[index]];
    }
    const chosen = pool.slice(0, Math.min(count, pool.length))
      .map((block) => ({ block, order: random() }))
      .sort((one, two) => one.order - two.order)
      .map((entry) => entry.block);
    const fightStart = chargeEnd + 500;
    const fightEnd = Math.max(fightStart, resultStart - 3600);
    const away = side === "a" ? -1 : 1;
    const capacity = Number(reinforceCount) > 0 ? Math.min(chosen.length, 2 + Number(reinforceCount) * 2) : 0;
    let replaced = 0;
    chosen.forEach((block, index) => {
      const at = Math.round(lerp(fightStart, fightEnd, (index + random() * 0.7) / chosen.length));
      const sideJitter = (random() - 0.5) * 0.9;
      const dx = ux * away + px * sideJitter;
      const dy = uy * away + py * sideJitter;
      const length = Math.hypot(dx, dy) || 1;
      // The marker breaks mid-fight and rushes off in a slightly scattered line.
      block.breakAt = clamp(at, fightStart, fightEnd);
      block.breakX = dx / length;
      block.breakY = dy / length;
      block.runTime = 2800;
      block.breakTurn = away * -1;
      if (replaced < capacity) {
        replaced += 1;
        const enterAt = block.breakAt + 700;
        const back = flee * 0.7;
        formation.replacements.push({
          side,
          col: block.col,
          row: block.row,
          stop: { ...block.stop },
          start: { x: block.stop.x + ux * away * back, y: block.stop.y + uy * away * back },
          delay: block.delay,
          enterAt,
          arriveAt: enterAt + 2800,
        });
      }
    });
  };
  planBreaks("a", loserIsAttacker, reinforceA);
  planBreaks("d", !loserIsAttacker, reinforceD);

  // Engine fire: the catapults or cannons behind each line lob shot over at
  // the enemy front and raise smoke and dust where the shot lands.
  const shotTimes = melee
    ? (full ? [1700, 2600, 3500, 4400, 5300, 6200, 7000] : [1200, 1900, 2600, 3300, 4000])
    : (full ? [1600, 2450, 3300, 4150, 5000, 5850, 6600] : [1100, 1750, 2400, 3050, 3700]);
  shotTimes.forEach((t, index) => {
    const side = index % 2 === 0 ? "a" : "d";
    const enemy = side === "a" ? "d" : "a";
    const guns = sides[side].cannons;
    if (!guns.length) return;
    const cannon = guns[index % guns.length];
    const enemies = frontBlocks(enemy);
    const targetBlock = enemies[Math.floor(random() * enemies.length)];
    const jitter = unit * 0.28;
    const from = { x: cannon.muzzle.x, y: cannon.muzzle.y };
    const to = {
      x: targetBlock.stop.x + px * (random() - 0.5) * jitter * 2 + (enemy === "a" ? ux : -ux) * unit * 0.2,
      y: targetBlock.stop.y + py * (random() - 0.5) * jitter * 2 + (enemy === "a" ? uy : -uy) * unit * 0.2,
    };
    const flight = full ? 560 : 480;
    const arc = unit * (2.1 + random() * 0.8);
    const toward = side === "a" ? 1 : -1;
    const catapult = sides[side].engine === "catapult";
    if (catapult) {
      // The throwing arm looses its stone amid a little dust off the frame.
      for (let n = 0; n < 2; n += 1) {
        puffs.push({
          kind: "dust",
          tone: n % DUST_COLORS.length,
          x: from.x + (random() - 0.5) * unit * 0.3,
          y: from.y + (random() - 0.5) * unit * 0.2,
          size: unit * (0.35 + random() * 0.2),
          delay: t + Math.round(random() * 30),
          life: 620 + Math.round(random() * 200),
          rise: unit * 0.3,
          driftX: ux * toward * unit * 0.4,
          driftY: -unit * 0.15,
        });
      }
    } else {
      // A cannon's muzzle flash and a rolling cloud of powder smoke.
      flashes.push({ kind: "cannon", t, life: 240, x: from.x, y: from.y, size: clamp(unit * 1.0, 16, 28), angle: cannon.aimAngle });
      for (let n = 0; n < 3; n += 1) {
        puffs.push({
          kind: "smoke",
          tone: n % SMOKE_COLORS.length,
          x: from.x + (random() - 0.5) * unit * 0.3 - ux * toward * (4 + random() * 8),
          y: from.y + (random() - 0.5) * unit * 0.2,
          size: unit * (0.9 + random() * 0.45),
          delay: t + 25 + Math.round(random() * 70),
          life: 1500 + Math.round(random() * 400),
          rise: unit * (1.7 + random() * 0.9),
          driftX: ux * toward * unit * (0.45 + random() * 0.35),
          driftY: -unit * (0.4 + random() * 0.3) + uy * toward * unit * 0.3,
        });
      }
    }
    // The shot in the air: an iron ball, or a stone from a catapult.
    balls.push({
      t,
      kind: catapult ? "stone" : "ball",
      x1: from.x,
      y1: from.y,
      x2: to.x,
      y2: to.y,
      flight,
      arc,
      size: catapult ? clamp(unit * 0.3, 6, 10) : clamp(unit * 0.22, 4, 7),
    });
    // Where it comes down: flash of the hit, smoke and dirt.
    const hit = t + flight;
    bursts.push({ kind: "impact", t: hit, life: 340, x: to.x, y: to.y, size: clamp(unit * (0.55 + random() * 0.15), 14, 26), rotation: Math.round(random() * 90) });
    for (let n = 0; n < 3; n += 1) {
      puffs.push({
        kind: "smoke",
        tone: (n + 1) % SMOKE_COLORS.length,
        x: to.x + (random() - 0.5) * unit * 0.5,
        y: to.y + (random() - 0.5) * unit * 0.35,
        size: unit * (0.8 + random() * 0.4),
        delay: hit + 5 + Math.round(random() * 40),
        life: 1250 + Math.round(random() * 350),
        rise: unit * (1.4 + random() * 0.8),
        driftX: (random() - 0.5) * unit * 0.8,
        driftY: -unit * 0.3,
      });
    }
    for (let n = 0; n < 2; n += 1) {
      puffs.push({
        kind: "dust",
        tone: n % DUST_COLORS.length,
        x: to.x + (random() - 0.5) * unit * 0.7,
        y: to.y + unit * 0.2 + (random() - 0.5) * unit * 0.2,
        size: unit * (0.45 + random() * 0.25),
        delay: hit + Math.round(random() * 30),
        life: 650 + Math.round(random() * 200),
        rise: unit * (0.3 + random() * 0.3),
        driftX: (random() - 0.5) * unit * 0.9,
        driftY: -unit * 0.15,
      });
    }
  });

  // The fight itself.
  if (melee) {
    // No hit marks: the lines heave against each other in the frame's own
    // push and pull. Dust rises round the feet of both lines as they struggle.
    const dustCount = full ? 28 : 10;
    for (let index = 0; index < dustCount; index += 1) {
      const side = index % 2 === 0 ? "a" : "d";
      const blocks = frontBlocks(side);
      const block = blocks[Math.floor(random() * blocks.length)];
      const across = block.along + (random() - 0.5) * unit * 0.6;
      const near = side === "a" ? -0.22 : 0.22;
      puffs.push({
        kind: "dust",
        tone: index % DUST_COLORS.length,
        x: mid.x + px * across + ux * near * unit * 2 + (random() - 0.5) * unit * 0.5,
        y: mid.y + py * across + uy * near * unit * 2 + (random() - 0.5) * unit * 0.5 + unit * 0.3,
        size: unit * (0.5 + random() * 0.35),
        delay: Math.round(lerp(chargeEnd * 0.55, resultStart - 280, random())),
        life: 780 + Math.round(random() * 320),
        rise: unit * (0.45 + random() * 0.4),
        driftX: (side === "a" ? -1 : 1) * ux * unit * 0.5 + (random() - 0.5) * unit * 0.4,
        driftY: (side === "a" ? -1 : 1) * uy * unit * 0.5 + (random() - 0.5) * unit * 0.3,
      });
    }
  } else {
    // Volleys: one side fires, then the other, each marker on the front row
    // flashing in turn along the line.
    const volleyTimes = full ? [1500, 2250, 3000, 3750, 4500, 5250, 6000, 6750] : [1100, 1800, 2500, 3200, 3900, 4600];
    volleyTimes.forEach((t, index) => {
      const side = index % 2 === 0 ? "a" : "d";
      const toward = side === "a" ? 1 : -1;
      const blocks = frontBlocks(side);
      blocks.forEach((block, col) => {
        const at = t + col * 30 + Math.round(random() * 35);
        const mz = {
          x: block.stop.x + ux * toward * unit * 0.5 + px * (random() - 0.5) * unit * 0.08,
          y: block.stop.y + uy * toward * unit * 0.5 - unit * 0.04 + py * (random() - 0.5) * unit * 0.08,
        };
        // White line-infantry smoke blooms from the muzzle in place of a flash,
        // and drifts out toward the enemy.
        puffs.push({
          kind: "gunsmoke",
          tone: (index + col) % GUNSMOKE_COLORS.length,
          x: mz.x + ux * toward * unit * 0.1 + (random() - 0.5) * unit * 0.12,
          y: mz.y + uy * toward * unit * 0.1 + (random() - 0.5) * unit * 0.12,
          size: unit * (0.78 + random() * 0.3),
          delay: at + Math.round(random() * 20),
          life: 1500 + Math.round(random() * 450),
          rise: unit * (1.1 + random() * 0.55),
          driftX: ux * toward * unit * (0.75 + random() * 0.55) + (random() - 0.5) * unit * 0.2,
          driftY: uy * toward * unit * (0.75 + random() * 0.55) - unit * 0.35 + (random() - 0.5) * unit * 0.2,
        });
        // A second billow just behind it widens the cloud along the line.
        puffs.push({
          kind: "gunsmoke",
          tone: (index + col + 1) % GUNSMOKE_COLORS.length,
          x: mz.x + ux * toward * unit * 0.28 + px * (random() - 0.5) * unit * 0.25,
          y: mz.y + uy * toward * unit * 0.28 + py * (random() - 0.5) * unit * 0.25,
          size: unit * (0.58 + random() * 0.25),
          delay: at + 55 + Math.round(random() * 70),
          life: 1300 + Math.round(random() * 400),
          rise: unit * (0.95 + random() * 0.5),
          driftX: ux * toward * unit * (0.85 + random() * 0.4),
          driftY: uy * toward * unit * (0.85 + random() * 0.4) - unit * 0.3,
        });
      });
    });
    // Dust near the feet during the firefight.
    const dustCount = full ? 20 : 8;
    for (let index = 0; index < dustCount; index += 1) {
      const side = index % 2 === 0 ? "a" : "d";
      const blocks = frontBlocks(side);
      const block = blocks[Math.floor(random() * blocks.length)];
      const across = block.along + (random() - 0.5) * unit * 0.5;
      const near = side === "a" ? -0.35 : 0.35;
      puffs.push({
        kind: "dust",
        tone: index % DUST_COLORS.length,
        x: mid.x + px * across + ux * near * unit * 2.15 + (random() - 0.5) * unit * 0.4,
        y: mid.y + py * across + uy * near * unit * 2.15 + (random() - 0.5) * unit * 0.4 + unit * 0.3,
        size: unit * (0.48 + random() * 0.32),
        delay: Math.round(lerp(chargeEnd, resultStart - 360, random())),
        life: 780 + Math.round(random() * 320),
        rise: unit * (0.4 + random() * 0.35),
        driftX: (random() - 0.5) * unit * 0.6,
        driftY: -unit * 0.2,
      });
    }
  }

  return {
    a: { x: Number(a.x), y: Number(a.y) },
    d: { x: Number(d.x), y: Number(d.y) },
    mid,
    ux,
    uy,
    px,
    py,
    unit,
    gapHalf,
    sideA,
    sideD,
    mode,
    melee,
    outcome,
    loserIsAttacker,
    verdict: String(verdict || "Victory"),
    tagColor: VERDICT_COLORS[verdict] || "#fcd34d",
    full: Boolean(full),
    still: Boolean(still),
    duration,
    chargeEnd,
    resultStart,
    tagStart,
    balls,
    flashes,
    bursts,
    puffs,
    flee,
    men: Number(men) || 0,
  };
};

// The show at moment t (ms): where every marker and cannon is, the shot in
// the air, and the field's flashes, bursts, smoke, dust and verdict tag.
export const battleFxFrame = (plan, tMs) => {
  const t = Math.max(0, Math.min(plan.duration, Number(tMs) || 0));
  // The frame's own clock is the show's clock: nothing is sped up.
  const effT = t;
  const awayOf = (side) => (side === "a" ? -1 : 1);
  const towardOf = (side) => (side === "a" ? 1 : -1);
  let shakeX = 0;
  let shakeY = 0;

  // 1. Where each side's front-centre is.
  const anchors = {};
  for (const side of ["a", "d"]) {
    const formation = side === "a" ? plan.sideA : plan.sideD;
    const startAnchor = side === "a" ? plan.a : plan.d;
    const stopAnchor = side === "a"
      ? { x: plan.mid.x - plan.ux * plan.gapHalf, y: plan.mid.y - plan.uy * plan.gapHalf }
      : { x: plan.mid.x + plan.ux * plan.gapHalf, y: plan.mid.y + plan.uy * plan.gapHalf };
    anchors[side] = { formation, startAnchor, stopAnchor };
  }

  // 2. The fight's motion. In melee the two lines lock together and heave
  // back and forth across the field, one giving ground then taking it back.
  // In a firefight the lines still sway forward and back a little between
  // volleys. Reduce motion keeps the sway and drops only the screen shake.
  let struggle = 0;
  const inFightSway = effT > plan.chargeEnd && effT < plan.resultStart;
  if (inFightSway) {
    const phase = (effT - plan.chargeEnd) / Math.max(1, plan.resultStart - plan.chargeEnd);
    const swell = Math.sin(Math.min(1, phase * 1.06) * Math.PI);
    struggle = plan.melee
      ? Math.sin(phase * Math.PI * 2 * 3) * plan.unit * (0.35 + 0.62 * swell)
      : Math.sin(phase * Math.PI * 2 * 2) * plan.unit * 0.24 * swell;
    if (!plan.still) {
      const amp = Math.sin(phase * Math.PI) * 1.9;
      shakeX = Math.sin(effT * 0.06) * amp;
      shakeY = Math.cos(effT * 0.045) * amp;
    }
  }
  const inMeleeStruggle = inFightSway;

  // 3. The ending, from the verdict.
  const resultRaw = clamp01((effT - plan.resultStart) / Math.max(1, plan.duration - plan.resultStart - 120));
  const runDuration = Math.max(1, plan.duration - plan.resultStart - 140);
  const placeSide = (side) => {
    const { formation } = anchors[side];
    const away = awayOf(side);
    const toward = towardOf(side);
    const isLoser = (side === "a") === plan.loserIsAttacker;
    const heaveX = inMeleeStruggle ? plan.ux * struggle : 0;
    const heaveY = inMeleeStruggle ? plan.uy * struggle : 0;

    // Where a unit that is still in the line goes after the verdict.
    const settle = (stop, fromStart, delay) => {
      const local = clamp01((effT - plan.resultStart - (isLoser ? delay : 0)) / runDuration);
      if (plan.outcome === BATTLE_FX_STALEMATE) {
        // Stalemate: both lines pull back.
        const p = easeOut(clamp01((effT - plan.resultStart) / runDuration));
        const target = {
          x: fromStart.x + plan.ux * away * plan.unit * 1.3,
          y: fromStart.y + plan.uy * away * plan.unit * 1.3,
        };
        return { x: lerp(stop.x, target.x, p), y: lerp(stop.y, target.y, p), rotation: 0, flip: 1 };
      }
      if (isLoser) {
        // Beaten: the unit turns round and runs off the screen.
        const run = plan.flee * easeIn(local);
        return {
          x: stop.x + plan.ux * away * run,
          y: stop.y + plan.uy * away * run,
          rotation: 14 * Math.min(1, local * 3) * away * -1,
          // The token wheels about fast, as a body turns round to run.
          flip: 1 - 2 * clamp01(local / 0.14),
        };
      }
      // The winner holds the field and steps forward a little.
      const step = easeOut(resultRaw) * plan.unit * 0.4;
      return { x: stop.x + plan.ux * toward * step, y: stop.y + plan.uy * toward * step, rotation: 0, flip: 1 };
    };

    const blocksOut = [];
    for (const block of formation.blocks) {
      // Advance from the start to the stop.
      const adv = easeOut(clamp01(effT / Math.max(1, plan.chargeEnd)));
      let result = {
        x: lerp(block.start.x, block.stop.x, adv) + heaveX,
        y: lerp(block.start.y, block.stop.y, adv) + heaveY,
        rotation: 0,
        flip: 1,
      };
      if (block.breakAt != null && effT >= block.breakAt) {
        // Broken in the fight: the marker wheels round and walks off screen.
        const local = clamp01((effT - block.breakAt) / block.runTime);
        const rush = smooth(local) * plan.flee;
        result = {
          x: block.stop.x + block.breakX * rush,
          y: block.stop.y + block.breakY * rush,
          rotation: 14 * Math.min(1, local * 3) * block.breakTurn,
          flip: 1 - 2 * clamp01(local / 0.14),
        };
      } else if (effT > plan.resultStart) {
        result = settle(block.stop, block.start, block.delay);
      }
      blocksOut.push({
        x: result.x + shakeX,
        y: result.y + shakeY,
        size: formation.unit * 0.9,
        rotation: result.rotation,
        flip: result.flip,
        opacity: 1,
        row: block.row,
        col: block.col,
        side,
      });
    }

    // Reinforcements march in from off screen and take the place of a marker
    // that broke, then hold the line with the rest.
    for (const rep of formation.replacements) {
      if (effT < rep.enterAt) continue;
      const travel = Math.max(1, rep.arriveAt - rep.enterAt);
      const arrive = smooth(clamp01((effT - rep.enterAt) / travel));
      let result = {
        x: lerp(rep.start.x, rep.stop.x, arrive),
        y: lerp(rep.start.y, rep.stop.y, arrive),
        rotation: 0,
        flip: 1,
      };
      if (effT >= rep.arriveAt) {
        if (effT > plan.resultStart) {
          result = settle(rep.stop, rep.stop, rep.delay);
        } else {
          result = { x: rep.stop.x + heaveX, y: rep.stop.y + heaveY, rotation: 0, flip: 1 };
        }
      }
      blocksOut.push({
        x: result.x + shakeX,
        y: result.y + shakeY,
        size: formation.unit * 0.9,
        rotation: result.rotation,
        flip: result.flip,
        opacity: 1,
        row: rep.row,
        col: rep.col,
        side,
      });
    }

    const cannonsOut = [];
    for (const cannon of formation.cannons) {
      let flip = 1;
      const adv = easeOut(clamp01(effT / Math.max(1, plan.chargeEnd)));
      let pos = {
        x: lerp(cannon.start.x, cannon.stop.x, adv) + heaveX,
        y: lerp(cannon.start.y, cannon.stop.y, adv) + heaveY,
      };
      if (effT > plan.resultStart) {
        const local = clamp01((effT - plan.resultStart - (isLoser ? 70 : 0)) / runDuration);
        if (plan.outcome === BATTLE_FX_STALEMATE) {
          const p = easeOut(local);
          const target = {
            x: cannon.start.x + plan.ux * away * plan.unit * 1.3,
            y: cannon.start.y + plan.uy * away * plan.unit * 1.3,
          };
          pos = { x: lerp(cannon.stop.x, target.x, p), y: lerp(cannon.stop.y, target.y, p) };
        } else if (isLoser) {
          const run = plan.flee * easeIn(local);
          pos = { x: cannon.stop.x + plan.ux * away * run, y: cannon.stop.y + plan.uy * away * run };
          flip = 1 - 2 * clamp01(local / 0.14);
        } else {
          const step = easeOut(resultRaw) * plan.unit * 0.3;
          pos = { x: cannon.stop.x + plan.ux * toward * step, y: cannon.stop.y + plan.uy * toward * step };
        }
      }
      cannonsOut.push({
        x: pos.x + shakeX,
        y: pos.y + shakeY,
        size: cannon.size,
        angle: cannon.angle,
        face: cannon.face,
        flip,
        opacity: 1,
        side,
      });
    }
    return { blocks: blocksOut, cannons: cannonsOut };
  };
  const sideOut = {
    a: placeSide("a"),
    d: placeSide("d"),
  };

  // 4. Field effects at the effective time.
  const puffs = [];
  for (const puff of plan.puffs) {
    const age = effT - puff.delay;
    if (age < 0 || age > puff.life) continue;
    const p = age / puff.life;
    const gunsmoke = puff.kind === "gunsmoke";
    const base = gunsmoke ? 0.84 : puff.kind === "smoke" ? 0.54 : 0.56;
    const bloom = gunsmoke ? 5.5 : 3.2;
    const opacity = base * Math.sin(Math.min(1, p * bloom) * Math.PI * 0.5) * (1 - p) * (plan.still ? 0.78 : 1);
    if (opacity <= 0.01) continue;
    const palette = gunsmoke ? GUNSMOKE_COLORS : puff.kind === "smoke" ? SMOKE_COLORS : DUST_COLORS;
    const tone = (puff.tone ?? 0) % palette.length;
    puffs.push({
      kind: puff.kind,
      x: puff.x + puff.driftX * p,
      y: puff.y + puff.driftY * p - puff.rise * p,
      size: puff.size * (0.72 + p * 0.95),
      opacity,
      color: palette[tone],
      light: gunsmoke ? "rgb(253, 253, 251)" : puff.kind === "smoke" ? "rgb(190, 188, 182)" : "rgb(206, 182, 148)",
      dark: gunsmoke ? "rgb(198, 197, 192)" : puff.kind === "smoke" ? "rgb(132, 131, 126)" : "rgb(160, 134, 102)",
    });
  }

  const flashes = [];
  for (const flash of plan.flashes) {
    const age = effT - flash.t;
    if (age < 0 || age > flash.life) continue;
    const p = age / flash.life;
    flashes.push({
      kind: flash.kind,
      x: flash.x,
      y: flash.y,
      size: flash.size * (0.72 + p * 0.55),
      opacity: (1 - p) * (plan.still ? 0.65 : 1),
      angle: flash.angle,
    });
  }

  const bursts = [];
  for (const burst of plan.bursts) {
    const age = effT - burst.t;
    if (age < 0 || age > burst.life) continue;
    const p = age / burst.life;
    bursts.push({
      kind: burst.kind,
      x: burst.x,
      y: burst.y,
      size: burst.size * (0.68 + p * 0.62),
      opacity: Math.sin(p * Math.PI) * (plan.still ? 0.7 : 1) * (burst.kind === "clash" ? 0.86 : 1),
      rotation: burst.rotation + p * 18,
    });
  }

  const balls = [];
  for (const shot of plan.balls) {
    const age = effT - shot.t;
    if (age < 0 || age > shot.flight) continue;
    const p = age / shot.flight;
    balls.push({
      kind: shot.kind,
      x: lerp(shot.x1, shot.x2, p),
      y: lerp(shot.y1, shot.y2, p) - Math.sin(p * Math.PI) * shot.arc,
      size: shot.size,
      opacity: 1,
    });
  }

  let tag = null;
  if (plan.full && t >= plan.tagStart) {
    const p = clamp01((t - plan.tagStart) / 260);
    tag = {
      x: plan.mid.x,
      y: plan.mid.y - plan.unit * 2 - 30,
      opacity: p,
      scale: 0.7 + 0.3 * p,
      label: plan.verdict,
      color: plan.tagColor,
    };
  }

  return {
    blocksA: sideOut.a.blocks,
    blocksD: sideOut.d.blocks,
    cannonsA: sideOut.a.cannons,
    cannonsD: sideOut.d.cannons,
    a: anchors.a.stopAnchor,
    d: anchors.d.stopAnchor,
    shake: { x: shakeX, y: shakeY },
    puffs,
    flashes,
    bursts,
    balls,
    tag,
  };
};
