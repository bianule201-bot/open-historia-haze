/*! Open Historia — Battle System: the battle replay © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Turns one stored battle into a steady, deterministic top-down replay:
// twenty-two seconds in five phases (deploy, fire and advance, clash and
// flank, line breaks, loser retreats). It reads only the battle the engine
// already worked out: winner, losses, retreat routes and the armies that were
// there. No rule is run again, no roll is made and no model is called. Every
// block is already drawn up on the field at the first frame, in pre-arranged
// bent lines with supports, reserves and refused wings; the opening only
// dresses the ranks a short step into line, then the fight begins.
//
// The tactical ground is drawn from the battle itself: a seeded land type
// (plains, river valley, hills, forest or marsh) with original roads, contours,
// water, hamlets and woods. Blocks scale with each side's men and use each
// nation's own map colour. Before 1500 the fight is swords and cavalry charges;
// 1500-1849 is Napoleonic gunpowder and cannon; 1850 and later is looser later
// gunpowder with longer-range rifle fire. Fronts bend and units shatter as
// losses are taken. Each side shows more infantry blocks than cavalry blocks,
// and more cavalry than guns. Called armies and reserves are drawn up behind
// the line from the first frame, not marched in from off the map.
//
// When the map's region points are supplied, the loser's retreat leaves the
// field along the true bearing from the battle region to its real retreat
// region. The component (GameUI/BattleReplay.jsx) draws the frame this module
// hands back; skipping is just asking for the frame at the full duration. Pure,
// and runs under bare Node.

import { gameDateYear } from "../gameDates.js";
import { BATTLE_SYSTEM_SETTINGS } from "./settings.js";

const R = BATTLE_SYSTEM_SETTINGS.replay;
const PHASE_IDS = Object.freeze(["deploy", "fireAndAdvance", "clashAndFlank", "lineBreaks", "loserRetreats"]);
const DEFAULT_COLORS = Object.freeze({ attacker: "#c62822", defender: "#2448c4" });
const ERA_BY_YEAR = Object.freeze([
  { below: 1500, id: "medieval" },
  { below: 1850, id: "gunpowder" },
  { below: null, id: "laterGunpowder" },
]);

const clean = (value, most = 160) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
const finite = (value, fallback = 0) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};
const whole = (value, fallback = 0) => Math.max(0, Math.round(finite(value, fallback)));
const list = (value) => (Array.isArray(value) ? value : []);
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const lerp = (one, other, share) => one + (other - one) * share;
const smooth = (share) => {
  const value = clamp(share, 0, 1);
  return value * value * (3 - 2 * value);
};
const easeOut = (share) => 1 - (1 - clamp(share, 0, 1)) ** 2;
const fract = (value) => value - Math.floor(value);
const round2 = (value) => Math.round(value * 100) / 100;
const round4 = (value) => Math.round(value * 10000) / 10000;
const pointText = (point) => `${round2(point[0])} ${round2(point[1])}`;
const sameName = (one, other) => clean(one).toLowerCase() === clean(other).toLowerCase();

const hashText = (text) => {
  let hash = 2166136261;
  const value = String(text ?? "");
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
};
const randomAt = (seed, salt = "") => hashText(`${seed}|${salt}`) / 4294967296;

const prngOf = (seed) => {
  let state = hashText(seed) || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
};

const otherSide = (side) => (side === "defender" ? "attacker" : "defender");
const menOf = (value) => ({
  infantry: whole(value?.infantry),
  cavalry: whole(value?.cavalry),
  artillery: whole(value?.artillery),
});
const menTotal = (men) => men.infantry + men.cavalry + men.artillery;
const addMen = (one, other) => ({
  infantry: one.infantry + other.infantry,
  cavalry: one.cavalry + other.cavalry,
  artillery: one.artillery + other.artillery,
});
const splitMen = (total) => {
  const count = Math.max(0, Math.round(finite(total)));
  const mix = BATTLE_SYSTEM_SETTINGS.mobilisation?.defaultMix ?? { infantry: 0.75, cavalry: 0.15, artillery: 0.1 };
  const infantry = Math.round(count * finite(mix.infantry, 0.75));
  const cavalry = Math.round(count * finite(mix.cavalry, 0.15));
  return { infantry, cavalry, artillery: Math.max(0, count - infantry - cavalry) };
};

const pointOf = (points, id) => {
  const key = clean(id);
  if (!key || !points) return null;
  let at = null;
  if (typeof points.get === "function") at = points.get(key);
  else if (typeof points === "object") at = points[key];
  if (!Array.isArray(at) || at.length < 2) return null;
  const lng = Number(at[0]);
  const lat = Number(at[1]);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  return [lng, lat];
};

const nameOf = (names, id) => {
  const key = clean(id);
  if (!key || !names) return "";
  if (typeof names.get === "function") return clean(names.get(key));
  return clean(names[key]);
};

const colorText = (value, fallback) => {
  if (Array.isArray(value) && value.length >= 3) {
    const rgb = value.slice(0, 3).map((channel) => clamp(Math.round(finite(channel)), 0, 255));
    return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
  }
  const text = clean(value, 40);
  if (/^#[0-9a-f]{3,8}$/i.test(text) || /^rgba?\(/i.test(text)) return text;
  return fallback;
};

// The battle's display era: swords before 1500, Napoleonic gunpowder from 1500
// to 1849, later gunpowder from 1850 on. A missing date reads as the first era.
export const replayEraOf = (date) => {
  const year = gameDateYear(date);
  if (!Number.isFinite(year)) return "gunpowder";
  const found = ERA_BY_YEAR.find((row) => row.below === null || year < row.below);
  return found?.id ?? "laterGunpowder";
};

const eraStyleOf = (era, settings) => {
  const styles = settings?.eraStyles ?? R.eraStyles ?? {};
  return { id: era, ...(styles[era] ?? R.eraStyles?.[era] ?? {}) };
};

// The phase clock for a replay: [{ id, start, end }] in seconds.
export const replayTimeline = (settings = R) => {
  const duration = Math.max(0.1, finite(settings?.durationSeconds, R.durationSeconds));
  const phases = list(settings?.phases).map((id) => clean(id)).filter(Boolean);
  const ids = phases.length > 0 ? phases : [...PHASE_IDS];
  const shares = settings?.phaseShares ?? R.phaseShares ?? {};
  const weights = ids.map((id) => {
    const share = Number(shares?.[id]);
    return Number.isFinite(share) && share > 0 ? share : 1;
  });
  const total = weights.reduce((sum, value) => sum + value, 0);
  let at = 0;
  return ids.map((id, index) => {
    const end = index === ids.length - 1 ? duration : at + (duration * weights[index]) / total;
    const row = { id, start: at, end };
    at = end;
    return row;
  });
};

// The loser's true retreat region, and the screen-space bearing to it.
// Longitude closes with latitude, and SVG's y runs down while latitude runs
// up. Without usable points the bearing falls back to the loser's rear.
const retreatInfoOf = (battle, loserKey, { points = null, names = null } = {}) => {
  const seed = clean(battle?.id) || `${clean(battle?.regionId)}:${clean(battle?.date)}`;
  const loserIds = new Set(list(battle?.sides?.[loserKey]?.armyIds).map((id) => clean(id)).filter(Boolean));
  const rows = list(battle?.retreats).filter((row) => row && (loserIds.size === 0 || loserIds.has(clean(row.armyId))));
  const able = rows.filter((row) => !row.surrendered && !row.destroyed
    && clean(row.targetId || (list(row.path).length > 0 ? row.path[row.path.length - 1] : "")));
  const region = clean(battle?.regionId);
  const chosen = able.find((row) => clean(row.targetId) && clean(row.targetId) !== region)
    ?? able.find((row) => clean(row.targetId))
    ?? able[0]
    ?? null;
  const targetId = clean(chosen?.targetId || (list(chosen?.path).length > 0 ? chosen.path[chosen.path.length - 1] : ""));
  const base = pointOf(points, region);
  const target = pointOf(points, targetId);
  let dx = 0;
  let dy = 0;
  let real = false;
  if (base && target) {
    const latitude = ((base[1] + target[1]) / 2) * (Math.PI / 180);
    dx = (target[0] - base[0]) * Math.cos(latitude);
    dy = -(target[1] - base[1]);
    const length = Math.hypot(dx, dy);
    if (length > 1e-9) {
      dx /= length;
      dy /= length;
      real = true;
    }
  }
  if (!real) {
    // The loser's rear: an attacker (at the top) falls back down, a defender up.
    dx = (randomAt(seed, "retreat-side") - 0.5) * 0.9;
    dy = loserKey === "attacker" ? 1 : -1;
    const length = Math.hypot(dx, dy) || 1;
    dx /= length;
    dy /= length;
  }
  return {
    hasRetreat: Boolean(chosen),
    targetId,
    targetName: nameOf(names, targetId) || targetId,
    real,
    dx,
    dy,
    angle: (Math.atan2(dy, dx) * 180) / Math.PI,
    path: list(chosen?.path).map((id) => clean(id)).filter(Boolean),
  };
};

const smoothPath = (points, closed = false) => {
  if (!Array.isArray(points) || points.length < 2) return "";
  let path = `M ${pointText(points[0])}`;
  for (let index = 1; index < points.length - 1; index += 1) {
    const current = points[index];
    const next = points[index + 1];
    const middle = [(current[0] + next[0]) / 2, (current[1] + next[1]) / 2];
    path += ` Q ${pointText(current)} ${pointText(middle)}`;
  }
  const last = points[points.length - 1];
  path += ` T ${pointText(last)}`;
  return closed ? `${path} Z` : path;
};

const townBlocks = (rand, center, spreadX = 34, spreadY = 14) => {
  const blocks = [];
  for (let row = -1; row <= 1; row += 1) {
    for (let col = -1; col <= 1; col += 1) {
      if (rand() < 0.24) continue;
      const width = 19 + rand() * 17;
      const height = 11 + rand() * 10;
      blocks.push({
        x: round2(center.x + col * 28 + (rand() - 0.5) * 8 - width / 2 + (row % 2 ? 6 : -4)),
        y: round2(center.y + row * 15 + (rand() - 0.5) * 5 - height / 2),
        w: round2(width),
        h: round2(height),
        tilt: round2((rand() - 0.5) * 9),
      });
    }
  }
  if (blocks.length === 0) blocks.push({ x: center.x - 14, y: center.y - 7, w: 28, h: 14, tilt: 0 });
  return { blocks, spreadX, spreadY };
};

const marshyChannel = (rand, width, height) => smoothPath([
  [width * 0.12 + rand() * 80, height * 0.72 + rand() * 20],
  [width * 0.3 + rand() * 50, height * 0.78 + rand() * 18],
  [width * 0.48 + rand() * 40, height * 0.72 + rand() * 16],
  [width * 0.66 + rand() * 50, height * 0.79 + rand() * 16],
  [width * 0.84 + rand() * 60, height * 0.74 + rand() * 18],
]);

// Original tactical ground for one battle: a seeded land type with its own
// roads, contours, river and pools, fields, marsh marks, woods, hamlets and
// labels. Everything is derived from the battle id, so a replay always redraws
// the same ground and two battles rarely share a landscape.
const buildTerrain = (battle, retreat, seed, width, height, settings = R) => {
  const rand = prngOf(`${seed}|terrain`);
  const kinds = list(settings?.terrainKinds).map((kind) => clean(kind)).filter(Boolean);
  const choices = kinds.length > 0 ? kinds : ["plains", "riverValley", "hills", "forest", "marsh"];
  const kind = choices[Math.floor(randomAt(`${seed}|terrain-kind`, "pick") * choices.length) % choices.length];
  const fields = [];
  const fieldCount = kind === "plains" ? 8 : kind === "hills" || kind === "marsh" ? 3 : kind === "forest" ? 2 : 4;
  const fieldAnchors = [];
  for (let index = 0; index < fieldCount; index += 1) {
    const band = index % 2;
    fieldAnchors.push([
      width * (0.08 + 0.84 * rand()),
      band === 0 ? 70 + rand() * 180 : height - 70 - rand() * 170,
    ]);
  }
  for (const [x, y] of fieldAnchors) {
    const left = clamp(x + (rand() - 0.5) * 60, 30, width - 150);
    const top = clamp(y + (rand() - 0.5) * 30, 30, height - 80);
    const wide = 92 + rand() * 110;
    const tall = 42 + rand() * 42;
    fields.push({ points: [
      [round2(left), round2(top)],
      [round2(left + wide), round2(top + (rand() - 0.5) * 18)],
      [round2(left + wide - 14 + (rand() - 0.5) * 20), round2(top + tall)],
      [round2(left + 10), round2(top + tall - 8)],
    ] });
  }

  const roads = [
    smoothPath([[-30, 240 + rand() * 90], [180, 215 + rand() * 80], [350, 300 + rand() * 50], [560, 365 + rand() * 20], [780, 350 + rand() * 40], [970, 395 + rand() * 30], [width + 30, 350 + rand() * 60]]),
    smoothPath([[70, -30], [190, 125 + rand() * 30], [320, 290 + rand() * 40], [520, 420 + rand() * 20], [760, 585 + rand() * 30], [930, 760 + rand() * 40], [1010, height + 30]]),
    smoothPath([[590, -30], [555 + rand() * 40, 150], [665 + rand() * 30, 315], [600 + rand() * 20, 455], [560 + rand() * 20, 650], [450 + rand() * 30, height + 30]]),
    smoothPath([[width + 30, 175 + rand() * 50], [1010, 235 + rand() * 30], [840, 300 + rand() * 30], [680, 425 + rand() * 20], [505, 555 + rand() * 20], [300, 625 + rand() * 30], [-30, 645 + rand() * 30]]),
  ];
  if (kind !== "forest" && kind !== "marsh") {
    roads.push(smoothPath([[30, 618 + rand() * 24], [245, 535 + rand() * 28], [435, 558 + rand() * 22], [650, 608 + rand() * 18], [865, 695 + rand() * 25], [width + 30, 716 + rand() * 24]]));
  }
  if (kind === "plains" || kind === "riverValley" || kind === "hills") {
    roads.push(smoothPath([[width * 0.17, -30], [width * 0.2, 170 + rand() * 40], [width * 0.32, 330 + rand() * 30], [width * 0.38, 520 + rand() * 24], [width * 0.33, height + 30]]));
    roads.push(smoothPath([[width * 0.8, -30], [width * 0.75, 180 + rand() * 30], [width * 0.83, 360 + rand() * 30], [width * 0.78, 570 + rand() * 24], [width * 0.87, height + 30]]));
  }

  const contours = [];
  const contourCount = kind === "hills" ? 9 : kind === "plains" ? 3 : 5;
  for (let line = 0; line < contourCount; line += 1) {
    const base = 64 + line * (height / Math.max(4, contourCount)) + (rand() - 0.5) * 22;
    const points = [];
    for (let x = -30; x <= width + 30; x += 84) {
      points.push([
        x,
        round2(clamp(base + Math.sin(x / 135 + line * 1.7 + rand() * 0.6) * 15 + (rand() - 0.5) * 20, 16, height - 16)),
      ]);
    }
    contours.push(smoothPath(points));
  }
  const blobs = kind === "hills" ? 5 : kind === "forest" || kind === "marsh" ? 2 : 1;
  for (let blob = 0; blob < blobs; blob += 1) {
    const cx = width * (0.16 + 0.68 * rand());
    const cy = height * (0.28 + 0.44 * rand());
    const rx = 46 + rand() * 58;
    const ry = 18 + rand() * 22;
    const ring = [];
    for (let step = 0; step < 12; step += 1) {
      const angle = (Math.PI * 2 * step) / 12;
      const wobble = 0.82 + rand() * 0.34;
      ring.push([round2(cx + Math.cos(angle) * rx * wobble), round2(cy + Math.sin(angle) * ry * wobble)]);
    }
    ring.push(ring[0]);
    contours.push(smoothPath(ring));
  }

  let river = "";
  if (kind === "riverValley") {
    const side = rand() > 0.5;
    river = side
      ? smoothPath([[width + 30, 120 + rand() * 60], [1035, 215 + rand() * 30], [965, 330], [1005, 455 + rand() * 20], [920, 580], [850, 690 + rand() * 20], [960, 790], [width + 30, 835]])
      : smoothPath([[-30, 590 + rand() * 40], [120, 650 + rand() * 15], [250, 720], [390, 760 + rand() * 12], [540, 735], [690, 785], [835, 750], [width + 30, 815]]);
  } else if (kind === "marsh") {
    river = marshyChannel(rand, width, height);
  } else if (kind === "forest") {
    river = smoothPath([[-30, height * 0.28], [170, height * 0.33 + rand() * 18], [350, height * 0.26], [530, height * 0.32], [700, height * 0.27], [900, height * 0.34], [width + 30, height * 0.29]]);
  } else if (kind === "hills" && rand() > 0.45) {
    river = smoothPath([[width * 0.55, -30], [width * 0.6, height * 0.24], [width * 0.54, height * 0.52], [width * 0.62, height * 0.76], [width * 0.56, height + 30]]);
  }

  const pools = [];
  if (kind === "marsh") {
    for (let pool = 0; pool < 5; pool += 1) {
      const cx = width * (0.12 + 0.76 * rand());
      const cy = height * (0.58 + 0.3 * rand());
      const rx = 22 + rand() * 34;
      const ry = 8 + rand() * 10;
      const ring = [];
      for (let step = 0; step < 9; step += 1) {
        const angle = (Math.PI * 2 * step) / 9;
        const wobble = 0.8 + rand() * 0.4;
        ring.push([round2(cx + Math.cos(angle) * rx * wobble), round2(cy + Math.sin(angle) * ry * wobble)]);
      }
      ring.push(ring[0]);
      pools.push({ d: smoothPath(ring, true), cx: round2(cx), cy: round2(cy), rx: round2(rx), ry: round2(ry) });
    }
  } else if (kind === "riverValley" || kind === "plains") {
    const cx = width * (0.14 + 0.2 * rand());
    const cy = height * (0.16 + 0.2 * rand());
    const rx = 20 + rand() * 20;
    const ry = 8 + rand() * 7;
    const ring = [];
    for (let step = 0; step < 10; step += 1) {
      const angle = (Math.PI * 2 * step) / 10;
      ring.push([round2(cx + Math.cos(angle) * rx), round2(cy + Math.sin(angle) * ry)]);
    }
    ring.push(ring[0]);
    pools.push({ d: smoothPath(ring, true), cx: round2(cx), cy: round2(cy), rx: round2(rx), ry: round2(ry) });
  }

  const marsh = [];
  if (kind === "marsh") {
    for (let cluster = 0; cluster < 9; cluster += 1) {
      const cx = clamp(width * (0.08 + 0.84 * rand()), 50, width - 50);
      const cy = clamp(height * (0.52 + 0.4 * rand()), 60, height - 60);
      const marks = [];
      const count = 3 + Math.floor(rand() * 5);
      for (let mark = 0; mark < count; mark += 1) {
        marks.push([round2(cx + (rand() - 0.5) * 34), round2(cy + (rand() - 0.5) * 18)]);
      }
      marsh.push({ x: round2(cx), y: round2(cy), marks });
    }
  }

  const woods = [];
  const woodCount = kind === "forest" ? 11 : kind === "plains" ? 5 : 4;
  for (let cluster = 0; cluster < woodCount; cluster += 1) {
    const cx = clamp(width * (0.06 + 0.88 * rand()), 45, width - 45);
    const cy = clamp(height * (0.08 + 0.84 * rand()), 45, height - 45);
    const marks = [];
    const count = (kind === "forest" ? 11 : 6) + Math.floor(rand() * 6);
    for (let mark = 0; mark < count; mark += 1) {
      marks.push([round2(cx + (rand() - 0.5) * 96), round2(cy + (rand() - 0.5) * 58)]);
    }
    woods.push({ x: round2(cx), y: round2(cy), marks });
  }

  const labels = [];
  const townSeeds = [];
  const center = { x: width / 2, y: height / 2 + 14 };
  townSeeds.push({ center, label: clean(battle?.regionName || battle?.regionId), labelY: center.y - 32, primary: true });
  if (retreat.hasRetreat) {
    const tx = clamp(center.x + retreat.dx * 270, 120, width - 120);
    const ty = clamp(center.y + retreat.dy * 225, 105, height - 105);
    townSeeds.push({ center: { x: tx, y: ty }, label: retreat.targetName, labelY: ty + 34, primary: false });
  }
  const oppositeX = clamp(center.x - retreat.dx * 290 + (rand() - 0.5) * 90, 115, width - 115);
  const oppositeY = clamp(center.y - retreat.dy * 235 + (rand() - 0.5) * 80, 100, height - 105);
  townSeeds.push({ center: { x: oppositeX, y: oppositeY }, label: "", labelY: 0, primary: false });

  const towns = townSeeds.map((entry) => {
    const made = townBlocks(rand, entry.center);
    if (entry.label) labels.push({ x: round2(entry.center.x), y: round2(entry.labelY), name: entry.label, primary: entry.primary });
    return { x: round2(entry.center.x), y: round2(entry.center.y), blocks: made.blocks };
  });

  return { kind, fields, roads, contours, river, pools, marsh, woods, towns, labels };
};

const armyRowsForSide = (battle, sideKey, seed, settings) => {
  const side = battle?.sides?.[sideKey] ?? {};
  const max = Math.max(1, whole(settings?.maxArmiesPerSide, R.maxArmiesPerSide));
  const called = new Set(list(battle?.calledArmyIds).map((id) => clean(id)).filter(Boolean));
  const rows = [];
  const seen = new Set();
  for (const raw of list(battle?.armies)) {
    if (!raw || raw.side !== sideKey) continue;
    const armyId = clean(raw.armyId);
    if (!armyId || seen.has(armyId)) continue;
    seen.add(armyId);
    const before = menOf(raw.menBefore);
    const after = menOf(raw.menAfter);
    const beforeTotal = menTotal(before);
    const afterTotal = menTotal(after);
    const noLossData = !raw.menBefore && !raw.menAfter;
    rows.push({
      armyId,
      owner: clean(raw.owner),
      men: beforeTotal > 0 ? before : null,
      total: beforeTotal > 0 ? beforeTotal : 0,
      lossShare: noLossData ? null : (beforeTotal > 0 ? clamp((beforeTotal - afterTotal) / beforeTotal, 0, 1) : null),
      called: called.has(armyId),
    });
  }
  if (rows.length === 0) {
    const ids = list(side.armyIds).map((id) => clean(id)).filter(Boolean);
    for (const armyId of ids.length > 0 ? ids : [`${sideKey}-army`]) {
      rows.push({ armyId, owner: clean(side.owners?.[0]), men: null, total: 0, lossShare: null, called: called.has(armyId) });
    }
  }
  rows.sort((one, other) => one.armyId.localeCompare(other.armyId));
  if (rows.length > max) {
    // Keep a called army in the list by moving it to the front before trimming.
    rows.sort((one, other) => Number(other.called) - Number(one.called) || one.armyId.localeCompare(other.armyId));
    const dropped = rows.splice(max);
    const base = rows[0];
    if (!base.men) base.men = { infantry: 0, cavalry: 0, artillery: 0 };
    for (const extra of dropped) {
      const extraMen = extra.men ?? splitMen(0);
      base.men = addMen(base.men, extraMen);
      base.total += extra.total || menTotal(extraMen);
      base.called = base.called || extra.called;
    }
  }
  let fallbackLoss = null;
  if (rows.every((row) => row.lossShare === null)) {
    const sideMen = Math.max(0, finite(side.men));
    fallbackLoss = sideMen > 0 ? clamp(finite(side.loss) / sideMen, 0, 1) : 0;
  }
  const totalMen = rows.reduce((sum, row) => sum + (row.total || 0), 0);
  for (const row of rows) {
    if (!row.men) {
      const share = Math.max(0, finite(side.men)) / Math.max(1, rows.length);
      row.men = splitMen(share);
      row.total = menTotal(row.men);
    }
    if (row.lossShare === null) row.lossShare = fallbackLoss ?? 0;
  }
  // Scale missing army sizes to the side's stored total when the battle gives
  // only the side figure.
  const targetMen = Math.max(0, finite(side.men));
  if (totalMen <= 0 && targetMen > 0 && rows.length > 0) {
    const each = splitMen(targetMen / rows.length);
    for (const row of rows) {
      row.men = { ...each };
      row.total = menTotal(each);
    }
  }
  return rows;
};

// Assign `total` blocks to armies by the men each brought, with at least one
// block for an army that has a recorded call-up when the room allows.
const allocateUnitCounts = (rows, total, seed) => {
  const counts = rows.map(() => 0);
  if (total <= 0 || rows.length === 0) return counts;
  if (total <= rows.length) {
    const ranked = rows.map((row, index) => ({ index, weight: row.called ? Number.MAX_SAFE_INTEGER : row.total }))
      .sort((one, other) => other.weight - one.weight || one.index - other.index);
    for (let at = 0; at < total; at += 1) counts[ranked[at].index] = 1;
    return counts;
  }
  for (let index = 0; index < rows.length; index += 1) counts[index] = 1;
  let remaining = total - rows.length;
  const weights = rows.map((row) => Math.max(1, row.total));
  const weightSum = weights.reduce((sum, value) => sum + value, 0);
  const shares = weights.map((weight) => (remaining * weight) / weightSum);
  let used = 0;
  shares.forEach((share, index) => {
    const wholeShare = Math.floor(share);
    counts[index] += wholeShare;
    used += wholeShare;
  });
  remaining -= used;
  const order = rows.map((_, index) => index).sort((one, other) => {
    const left = shares[one] - Math.floor(shares[one]);
    const right = shares[other] - Math.floor(shares[other]);
    return right - left || randomAt(seed, `alloc:${one}:${other}`) - 0.5;
  });
  for (let at = 0; at < remaining; at += 1) counts[order[at % order.length]] += 1;
  return counts;
};

const shuffleWith = (items, rand) => {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(rand() * (index + 1));
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }
  return copy;
};

// Blocks for one side, scaled by its men and split into its arms, then tied
// back to the armies that brought them so losses and called-up arrivals stay
// true to the stored battle. Every block is a formation of its own.
const buildUnitsForSide = (battle, sideKey, seed, { style, settings, revealAt }) => {
  const side = battle?.sides?.[sideKey] ?? {};
  const rows = armyRowsForSide(battle, sideKey, seed, settings);
  const sideMen = Math.max(0, finite(side.men)) || rows.reduce((sum, row) => sum + row.total, 0);
  const minUnits = Math.max(1, whole(settings?.minUnitsPerSide, R.minUnitsPerSide));
  const maxUnits = Math.max(minUnits, whole(settings?.maxUnitsPerSide, R.maxUnitsPerSide));
  const perUnit = Math.max(1, finite(settings?.menPerUnit, R.menPerUnit));
  const unitCount = clamp(Math.round(sideMen / perUnit), minUnits, maxUnits);

  const arms = rows.reduce((sum, row) => addMen(sum, row.men), { infantry: 0, cavalry: 0, artillery: 0 });
  const armsTotal = Math.max(1, menTotal(arms));
  const artMen = style.cannon ? arms.artillery : 0;
  const cavMen = arms.cavalry;
  const armCaps = settings?.armsMostShare ?? R.armsMostShare ?? {};
  const artCap = Math.min(
    Math.max(1, Math.floor(unitCount * finite(armCaps.artillery, 0.1))),
    whole(settings?.maxArtilleryUnits, R.maxArtilleryUnits),
  );
  let artillery = artMen > 0 ? clamp(Math.round((artMen / armsTotal) * unitCount * 2), 1, Math.max(1, artCap)) : 0;
  artillery = Math.min(artillery, Math.max(0, unitCount - 2));
  const cavCap = Math.max(artillery + 1, Math.floor(unitCount * finite(armCaps.cavalry, 0.2)));
  let cavalry = cavMen > 0 ? clamp(Math.round((cavMen / armsTotal) * unitCount), 1, Math.max(1, cavCap)) : 0;
  if (artillery > 0) cavalry = Math.max(cavalry, artillery + 1);
  // Infantry must outnumber cavalry, and cavalry must outnumber the guns.
  while (cavalry > 0 && unitCount - cavalry - artillery <= cavalry) cavalry -= 1;
  if (cavalry > 0 && artillery >= cavalry) artillery = Math.max(0, cavalry - 1);
  if (cavalry === 0 && artillery > 0) artillery = Math.min(artillery, Math.max(0, Math.floor((unitCount - 1) / 2)));
  const infantry = Math.max(0, unitCount - cavalry - artillery);
  const armSlots = shuffleWith([
    ...Array.from({ length: infantry }, () => "infantry"),
    ...Array.from({ length: cavalry }, () => "cavalry"),
    ...Array.from({ length: artillery }, () => "artillery"),
  ], prngOf(`${seed}|${sideKey}|arms`));

  const counts = allocateUnitCounts(rows, armSlots.length, seed);
  const assignment = [];
  rows.forEach((row, index) => {
    for (let at = 0; at < counts[index]; at += 1) assignment.push(row);
  });
  const rowUnitCounts = new Map();
  for (const row of assignment) rowUnitCounts.set(row.armyId, (rowUnitCounts.get(row.armyId) ?? 0) + 1);
  const rowUnitSeen = new Map();

  const makeUnit = (arm, row, sideIndex) => {
    const seen = rowUnitSeen.get(row.armyId) ?? 0;
    rowUnitSeen.set(row.armyId, seen + 1);
    const rowUnits = rowUnitCounts.get(row.armyId) ?? 1;
    const shatterCount = Math.min(rowUnits, Math.round((row.lossShare ?? 0) * rowUnits));
    const menForUnit = Math.round(row.total / Math.max(1, rowUnits));
    const formationPool = list(R.formations?.[arm]).length > 0 ? R.formations[arm] : ["line"];
    const formation = formationPool[Math.floor(randomAt(seed, `${sideKey}:${sideIndex}:${arm}:formation`) * formationPool.length) % formationPool.length];
    return {
      id: `${sideKey}:${sideIndex}:${arm}`,
      sideIndex,
      armyId: row.armyId,
      owner: row.owner || clean(side.owners?.[0]),
      side: sideKey,
      arm,
      formation,
      menTotal: menForUnit,
      lossShare: round4(row.lossShare ?? 0),
      shatters: seen < shatterCount,
      shatterAt: 0,
      reinforcement: "",
      revealAt: 0,
      blocks: [{ id: `${sideKey}:${sideIndex}:${arm}:0`, arm }],
    };
  };

  const units = [];
  assignment.forEach((row, index) => {
    const arm = armSlots[index] ?? "infantry";
    units.push(makeUnit(arm, row, index));
  });

  // Called armies and large-side reserves are marked as supports, drawn up
  // in the rear from the first frame, not marched in from off the map.
  const calledArmyIds = new Set(rows.filter((row) => row.called).map((row) => row.armyId));
  const calledMarked = [];
  const calledMax = Math.min(3, Math.max(1, whole(settings?.reserveMost, R.reserveMost) - 2));
  for (const armyId of calledArmyIds) {
    if (calledMarked.length >= calledMax) break;
    const pool = units.filter((unit) => unit.armyId === armyId && !unit.reinforcement);
    const chosen = pool.slice(-1)[0];
    if (!chosen) continue;
    chosen.reinforcement = "called";
    chosen.revealAt = revealAt.called;
    calledMarked.push(chosen);
  }
  for (const unit of units) {
    if (calledMarked.length >= calledMax || unit.reinforcement) continue;
    if (!calledArmyIds.has(unit.armyId)) continue;
    unit.reinforcement = "called";
    unit.revealAt = revealAt.called;
    calledMarked.push(unit);
  }

  // A large side holds its last blocks back as a reserve wave.
  const reserveFrom = Math.max(1, whole(settings?.reserveFromUnits, R.reserveFromUnits));
  if (units.length >= reserveFrom) {
    const room = Math.max(0, whole(settings?.reserveMost, R.reserveMost) - calledMarked.length);
    const reserveCount = Math.min(room, Math.max(1, Math.round(units.length * finite(settings?.reserveShare, R.reserveShare))));
    const candidates = units.filter((unit) => !unit.reinforcement).slice(-reserveCount);
    for (const unit of candidates) {
      unit.reinforcement = "reserve";
      unit.revealAt = revealAt.reserve;
    }
  }
  return units;
};

const fateFor = (battle, unit, loserKey, retreat) => {
  if (unit.side !== loserKey) return "holds";
  const row = list(battle?.retreats).find((entry) => clean(entry?.armyId) === unit.armyId);
  if (list(battle?.surrenderedArmyIds).map((id) => clean(id)).includes(unit.armyId) || row?.surrendered) return "surrendered";
  if (list(battle?.destroyedArmyIds).map((id) => clean(id)).includes(unit.armyId) || row?.destroyed) return "destroyed";
  if (clean(battle?.kind) === "surrender") return "surrendered";
  if (retreat.hasRetreat || row) return "retreats";
  return "surrendered";
};

// A bent front for one side: a seeded salient and refused wing across the map.
// Returns y and the tangent angle at x, so blocks follow the curve instead of
// standing in one straight row.
const frontLine = (sideKey, { seed, width, height, centerY, lineGapY, lineDepth, settings }) => {
  const bendMost = Math.max(18, finite(settings?.lineBendMost, R.lineBendMost));
  const baseY = centerY + (sideKey === "attacker" ? -1 : 1) * lineGapY / 2;
  const phase = randomAt(seed, `${sideKey}:line-phase`) * Math.PI * 2;
  const phase2 = randomAt(seed, `${sideKey}:line-phase2`) * Math.PI * 2;
  const bend = bendMost * (0.55 + randomAt(seed, `${sideKey}:line-bend`) * 0.45);
  const skew = (randomAt(seed, `${sideKey}:line-skew`) - 0.5) * bendMost * 1.5;
  const left = width * 0.11;
  const right = width * 0.89;
  const yAt = (x) => {
    const u = clamp((x - left) / (right - left), 0, 1);
    const y = baseY
      + bend * (0.58 * Math.sin(Math.PI * (u * 1.45 + 0.2) + phase) - 0.18)
      + bend * 0.28 * Math.sin(Math.PI * 2 * u + phase2)
      + skew * (u - 0.5);
    const safe = sideKey === "attacker" ? Math.min(y, centerY - 28) : Math.max(y, centerY + 28);
    return safe;
  };
  const angleAt = (x) => {
    const slope = (yAt(x + 3) - yAt(x - 3)) / 6;
    return round2((Math.atan2(slope, 1) * 180) / Math.PI);
  };
  const pushDirY = sideKey === "attacker" ? 1 : -1;
  return {
    baseY,
    left,
    right,
    pushDirY,
    depth: Math.max(20, finite(settings?.lineDepth, lineDepth)),
    yAt,
    angleAt,
  };
};

// Build the complete replay model from one stored battle record.
//   points  Map (or plain object) of region id -> [lng, lat], for the real
//           bearing from the battle region to the loser's retreat region
//   names   Map (or plain object) of region id -> name, for the retreat label
//   colorOf optional (owner) -> rgb array or CSS colour; each nation keeps its
//           own map colour
export const buildBattleReplay = (battle, { points = null, names = null, colorOf = null, settings = R } = {}) => {
  if (!battle || typeof battle !== "object") return null;
  const id = clean(battle.id);
  const sidesIn = battle.sides;
  if (!id || !sidesIn || typeof sidesIn !== "object") return null;

  const rawWinner = clean(battle.winnerSide);
  const winnerSide = rawWinner === "defender" ? "defender" : "attacker";
  const loserKey = otherSide(winnerSide);
  const regionId = clean(battle.regionId);
  const regionName = clean(battle.regionName) || clean(regionId) || id;
  const date = clean(battle.date, 40);
  const seed = `${id}|${regionId}|${date}`;
  const era = replayEraOf(date);
  const style = eraStyleOf(era, settings);
  const timeline = replayTimeline(settings);
  const durationSeconds = timeline.length > 0 ? timeline[timeline.length - 1].end : Math.max(0.1, finite(settings?.durationSeconds, R.durationSeconds));
  const width = Math.max(480, whole(settings?.mapWidth, R.mapWidth));
  const height = Math.max(340, whole(settings?.mapHeight, R.mapHeight));
  const resolveColor = (owner, fallback) => {
    if (typeof colorOf === "function") return colorText(colorOf(owner), fallback);
    return colorText(null, fallback);
  };

  const sides = {};
  for (const key of ["attacker", "defender"]) {
    const raw = sidesIn[key] ?? {};
    const owners = list(raw.owners).map((name) => clean(name)).filter(Boolean);
    const ownerCy = owners[0] ?? "";
    const color = resolveColor(ownerCy, DEFAULT_COLORS[key]);
    sides[key] = {
      key,
      tone: key === "attacker" ? "red" : "blue",
      color,
      ownerColors: owners.map((owner) => resolveColor(owner, color)),
      owners,
      owner: ownerCy,
      ownerLabel: owners.join(", "),
      armyIds: list(raw.armyIds).map((armyId) => clean(armyId)).filter(Boolean),
      men: whole(raw.men),
      loss: whole(raw.loss),
      rawStrength: finite(raw.rawStrength),
      strength: finite(raw.strength),
      roll: finite(raw.roll),
    };
  }
  const winnerOwner = clean(battle.winnerOwner) || sides[winnerSide].owner;
  const loserOwner = clean(battle.loserOwner) || sides[loserKey].owner;
  const retreat = retreatInfoOf(battle, loserKey, { points, names });

  const centerY = height / 2 + 14;
  const lineGapY = Math.max(24, finite(settings?.lineGapY, R.lineGapY));
  const advanceDistance = Math.max(0, finite(style.advanceDistance, finite(settings?.advanceDistance, R.advanceDistance)));
  const flankSwing = Math.max(20, finite(settings?.flankSwing, R.flankSwing));
  const retreatMargin = Math.max(20, finite(settings?.retreatMargin, R.retreatMargin));
  const clashPhase = timeline.find((row) => row.id === "clashAndFlank") ?? { start: 2, end: 5 };
  const lineBreakPhase = timeline.find((row) => row.id === "lineBreaks") ?? { start: 5, end: 7 };
  const revealAt = {
    called: clashPhase.start + 0.05,
    reserve: clashPhase.start + (clashPhase.end - clashPhase.start) * finite(settings?.reserveArriveShare, R.reserveArriveShare),
  };

  const units = [];
  for (const sideKey of ["attacker", "defender"]) {
    const sideUnits = buildUnitsForSide(battle, sideKey, seed, { style, settings, revealAt });
    sideUnits.forEach((unit) => {
      unit.color = resolveColor(unit.owner, sides[sideKey].color);
      unit.tone = sides[sideKey].tone;
      unit.fate = fateFor(battle, unit, loserKey, retreat);
    });
    units.push(...sideUnits);
  }

  // Place every side on its bent front, with a front rank, a supporting rank
  // and a flanker chosen from the winner's right wing.
  for (const sideKey of ["attacker", "defender"]) {
    const sideUnits = units.filter((unit) => unit.side === sideKey);
    if (sideUnits.length === 0) continue;
    const line = frontLine(sideKey, { seed, width, height, centerY, lineGapY, lineDepth: settings?.lineDepth, settings });
    const spread = clamp(finite(style.lineSpread, 0.78), 0.4, 0.96);
    const span = width * spread;
    const left = width / 2 - span / 2;
    const right = width / 2 + span / 2;
    const rankShare = clamp(finite(style.rankShare, 0.3), 0, 0.6);
    const ordered = [...sideUnits.filter((unit) => !unit.reinforcement), ...sideUnits.filter((unit) => unit.reinforcement)];
    const frontCount = Math.max(1, Math.round(ordered.length * (1 - rankShare)));
    const frontUnits = ordered.slice(0, frontCount);
    const rearUnits = ordered.slice(frontCount);
    const placeRank = (rankUnits, rear) => {
      const localLeft = rear ? lerp(left, right, 0.06) : left;
      const localRight = rear ? lerp(left, right, 0.94) : right;
      const spacing = rankUnits.length > 1 ? (localRight - localLeft) / (rankUnits.length - 1) : 0;
      rankUnits.forEach((unit, index) => {
        const hashX = randomAt(seed, `${unit.id}:x`);
        const hashY = randomAt(seed, `${unit.id}:y`);
        const hashDrift = randomAt(seed, `${unit.id}:drift`);
        const lineX = clamp(rankUnits.length > 1 ? localLeft + spacing * index : width / 2, 110, width - 110);
        const jitterY = (hashY - 0.5) * 10;
        const y = rear
          ? line.yAt(lineX) + line.pushDirY * -(line.depth + 10 + (index % 2) * 8) + jitterY
          : line.yAt(lineX) + jitterY;
        const lineAngle = line.angleAt(lineX);
        const blockWidth = clamp(Math.round((spacing || 34) * 0.66), 12, 26);
        const blockHeight = Math.max(5, Math.round(blockWidth * 0.5));
        const formation = clean(unit.formation) || "line";
        const formationSettings = R.formations ?? {};
        const jitterMost = finite(formationSettings.angleJitter, 8);
        unit.lineX = round2(lineX);
        unit.lineY = round2(y);
        unit.lineAngle = lineAngle;
        unit.lineSlotX = round2(lineX);
        unit.pushDirY = line.pushDirY;
        unit.rank = rear ? 1 : 0;
        unit.blockSize = { w: blockWidth, h: blockHeight };
        unit.blocks = formationBlocksFor(formation, unit, blockWidth, blockHeight);
        unit.advanceFactor = finite(formationSettings.advance?.[formation], 1);
        unit.advanceDelay = round2(randomAt(seed, `${unit.id}:advance-delay`) * finite(formationSettings.advanceDelayMost, 0.3));
        unit.angleOffset = round2((randomAt(seed, `${unit.id}:angle-offset`) - 0.5) * 2 * jitterMost * (formation === "echelon" || formation === "wedge" ? 1.8 : 0.55));
        unit.advanceDrift = round2((hashDrift - 0.5) * (formation === "column" || formation === "wedge" ? 30 : 16));
        unit.deployDelay = rankUnits.length > 1 ? (index / rankUnits.length) * 0.24 : 0;
        // Every block starts inside the map, pre-positioned just behind its
        // place in the line. Supports and reserves stand a little further
        // back in the rear; the opening only steps each block into line.
        const step = Math.max(4, finite(settings?.prePositionStep, R.prePositionStep));
        const extraBack = unit.reinforcement ? line.depth * 0.42 + step * 0.6 : 0;
        const deployX = clamp(lineX + (hashX - 0.5) * (unit.reinforcement ? 10 : step * 0.6), 42, width - 42);
        const deployY = clamp(y - line.pushDirY * (step + extraBack) + (hashY - 0.5) * 6, 34, height - 34);
        unit.deployFrom = { x: round2(deployX), y: round2(deployY) };
        unit.arriveFrom = null;
        unit.arriveControl = null;
        unit.revealAt = 0;
        if (unit.shatters) {
          const shatterStart = clashPhase.start + 0.35;
          const shatterEnd = Math.max(shatterStart + 0.3, lineBreakPhase.end - 0.35);
          unit.shatterAt = round2(shatterStart + randomAt(seed, `${unit.id}:shatter`) * (shatterEnd - shatterStart));
        }
      });
    };
    placeRank(frontUnits, false);
    placeRank(rearUnits, true);
  }

  const winnerUnits = units.filter((unit) => unit.side === winnerSide);
  const loserUnits = units.filter((unit) => unit.side === loserKey);
  if (winnerUnits.length > 0 && loserUnits.length > 0) {
    const candidates = winnerUnits.filter((unit) => !unit.reinforcement);
    const pool = candidates.length > 0 ? candidates : winnerUnits;
    const flanker = pool.reduce((best, unit) => (unit.lineX > best.lineX ? unit : best), pool[0]);
    const startY = flanker.lineY + flanker.pushDirY * advanceDistance * finite(flanker.advanceFactor, 1);
    flanker.advanceDelay = 0;
    const loserRight = Math.max(...loserUnits.map((unit) => unit.lineX));
    const loserRearY = loserUnits.find((unit) => unit.lineX === loserRight)?.lineY
      ?? winnerUnits[0].lineY + flanker.pushDirY * 120;
    flanker.isFlanker = true;
    flanker.flank = {
      startShare: 0.2,
      control: {
        x: round2(clamp(Math.max(flanker.lineX, loserRight) + flankSwing, 120, width - 40)),
        y: round2(clamp(startY + flanker.pushDirY * 26, 60, height - 60)),
      },
      to: {
        x: round2(clamp(loserRight + 46, 110, width - 80)),
        y: round2(clamp(loserRearY - flanker.pushDirY * 28, 70, height - 70)),
      },
    };
  }

  // Large advance arrows show where each side's line is pushing: from behind
  // its own front toward the enemy, like the arrows on a battle atlas map.
  const advances = [];
  for (const sideKey of ["attacker", "defender"]) {
    const sideUnits = units.filter((unit) => unit.side === sideKey && !unit.reinforcement);
    if (sideUnits.length === 0) continue;
    const line = frontLine(sideKey, { seed, width, height, centerY, lineGapY, lineDepth: settings?.lineDepth, settings });
    const count = 2 + Math.floor(randomAt(seed, `${sideKey}:arrow-count`) * 2.99);
    for (let index = 0; index < count; index += 1) {
      const slot = (index + 1) / (count + 1);
      const x = clamp(lerp(width * 0.2, width * 0.8, slot) + (randomAt(seed, `${sideKey}:arrow-x:${index}`) - 0.5) * 120, 70, width - 70);
      const lineY = line.yAt(x);
      const lean = (randomAt(seed, `${sideKey}:arrow-lean:${index}`) - 0.5) * 46;
      advances.push({
        side: sideKey,
        x1: round2(clamp(x - lean * 0.4, 60, width - 60)),
        y1: round2(lineY - line.pushDirY * 28),
        x2: round2(clamp(x + lean, 60, width - 60)),
        y2: round2(clamp(lineY + line.pushDirY * (advanceDistance + 104), 46, height - 46)),
        color: resolveColor(sides[sideKey].owner, sides[sideKey].color),
      });
    }
  }

  const terrain = buildTerrain(battle, retreat, seed, width, height, settings);
  const surrendered = clean(battle.kind) === "surrender"
    || list(battle.surrenderedArmyIds).length > 0
    || loserUnits.some((unit) => unit.fate === "surrendered" || unit.fate === "destroyed");

  const result = {
    kind: clean(battle.kind) || "battle",
    winnerSide,
    loserSide: loserKey,
    winnerOwner,
    loserOwner,
    ratio: round4(finite(battle.ratio)),
    attackerLoss: sides.attacker.loss,
    defenderLoss: sides.defender.loss,
    winnerLossShare: round4(finite(battle.winnerLoss)),
    loserLossShare: round4(finite(battle.loserLoss)),
    pursuit: Boolean(battle.pursuit),
    surrendered,
    retreatTargetId: retreat.targetId,
    retreatTargetName: retreat.targetName,
  };

  return {
    id,
    battleId: id,
    date,
    regionId,
    regionName,
    kind: result.kind,
    width,
    height,
    durationSeconds,
    centerY: round2(centerY),
    advanceDistance,
    flankSwing,
    retreatMargin,
    reinforcementTravelSeconds: Math.max(0.2, finite(settings?.reinforcementTravelSeconds, R.reinforcementTravelSeconds)),
    shatterSeconds: Math.max(0.1, finite(settings?.shatterSeconds, R.shatterSeconds)),
    era: { id: era, ...style },
    phases: timeline,
    sides,
    winnerSide,
    loserSide: loserKey,
    winnerOwner,
    loserOwner,
    result,
    retreat,
    terrain,
    units,
    advances,
  };
};

const rayExitDistance = (x, y, dx, dy, width, height, margin) => {
  const exit = (value, direction, low, high) => {
    if (direction > 1e-9) return (high - value) / direction;
    if (direction < -1e-9) return (low - value) / direction;
    return Infinity;
  };
  const best = Math.min(
    exit(x, dx, -margin, width + margin),
    exit(y, dy, -margin, height + margin),
  );
  return Number.isFinite(best) && best > 0 ? best : 0;
};

const isOffscreen = (x, y, width, height, margin = 26) => x < -margin || x > width + margin || y < -margin || y > height + margin;

const quadraticPoint = (from, control, to, share) => {
  const inverse = 1 - share;
  return {
    x: inverse * inverse * from.x + 2 * inverse * share * control.x + share * share * to.x,
    y: inverse * inverse * from.y + 2 * inverse * share * control.y + share * share * to.y,
  };
};
const quadraticTangent = (from, control, to, share) => {
  const x = 2 * (1 - share) * (control.x - from.x) + 2 * share * (to.x - control.x);
  const y = 2 * (1 - share) * (control.y - from.y) + 2 * share * (to.y - control.y);
  return { x, y };
};

// Each unit's blocks take the shape of its formation: a two-rank line, a
// deep column, a square, a staggered echelon, a cavalry wedge or a two-gun
// battery. Blocks sit in the unit's local frame, so they follow the bent front.
const formationBlocksFor = (formation, unit, w, h) => {
  const block = (index, dx, dy, bw, bh, extra = {}) => ({
    id: `${unit.id}:${index}`,
    arm: unit.arm,
    dx: Math.round(dx),
    dy: Math.round(dy),
    w: Math.max(4, Math.round(bw)),
    h: Math.max(4, Math.round(bh)),
    ...extra,
  });
  if (formation === "column") {
    const bw = w * 0.52;
    const bh = h * 1.15;
    const gap = h * 0.72;
    return [block(0, 0, -gap, bw, bh), block(1, 0, gap, bw, bh)];
  }
  if (formation === "square") {
    const dx = w * 0.27;
    const dy = h * 0.68;
    return [
      block(0, -dx, -dy, w * 0.46, h * 0.78),
      block(1, dx, -dy, w * 0.46, h * 0.78),
      block(2, -dx, dy, w * 0.46, h * 0.78),
      block(3, dx, dy, w * 0.46, h * 0.78),
    ];
  }
  if (formation === "echelon") {
    const dx = w * 0.3;
    const dy = h * 0.7;
    return [block(0, -dx, dy, w * 0.55, h * 0.92), block(1, dx, -dy, w * 0.55, h * 0.92)];
  }
  if (formation === "wedge") {
    return [block(0, 0, 0, w * 1.15, h * 1.5, { shape: "wedge" })];
  }
  if (formation === "battery") {
    const dx = w * 0.3;
    return [block(0, -dx, 0, w * 0.44, h * 0.92), block(1, dx, 0, w * 0.44, h * 0.92)];
  }
  return [block(0, 0, 0, w, h)];
};

const baseState = (unit) => ({
  x: unit.lineX,
  y: unit.lineY,
  angle: unit.lineAngle ?? 0,
  opacity: 1,
  routed: false,
  offscreen: false,
});

const stepPhase = (replay, unit, phaseId, share, time, previous) => {
  const p = clamp(share, 0, 1);
  const width = replay.width;
  const height = replay.height;
  const seed = `${replay.id}|${unit.id}`;
  const push = unit.pushDirY;
  const charge = unit.arm === "cavalry" ? finite(replay.era?.cavalryCharge, 1) : 1;
  const advance = replay.advanceDistance * charge * finite(unit.advanceFactor, 1);
  const advancedY = unit.lineY + push * advance;
  const advancedX = unit.lineX + unit.advanceDrift;

  if (phaseId === "deploy") {
    const total = Math.max(1e-6, 1 - unit.deployDelay);
    const local = smooth(clamp((p - unit.deployDelay) / total, 0, 1));
    return {
      x: round2(lerp(unit.deployFrom.x, unit.lineX, local)),
      y: round2(lerp(unit.deployFrom.y, unit.lineY, local)),
      angle: round2(unit.lineAngle ?? 0),
      opacity: 1,
      routed: false,
      offscreen: false,
    };
  }
  if (phaseId === "fireAndAdvance") {
    const delay = clamp(finite(unit.advanceDelay, 0), 0, 0.5);
    const local = smooth(clamp((p - delay) / Math.max(0.05, 1 - delay), 0, 1));
    const advanceShare = easeOut(local) * advance;
    return {
      x: round2(unit.lineX + unit.advanceDrift * local),
      y: round2(unit.lineY + push * advanceShare),
      angle: round2(unit.lineAngle ?? 0),
      opacity: 1,
      routed: false,
      offscreen: false,
    };
  }
  if (phaseId === "clashAndFlank") {
    const start = { x: advancedX, y: advancedY };
    if (unit.isFlanker && unit.flank) {
      const local = smooth(clamp((p - unit.flank.startShare) / (1 - unit.flank.startShare), 0, 1));
      const at = quadraticPoint(start, unit.flank.control, unit.flank.to, local);
      const tangent = quadraticTangent(start, unit.flank.control, unit.flank.to, local);
      return {
        x: round2(at.x),
        y: round2(at.y),
        angle: local > 0.03 ? round2((Math.atan2(tangent.y, tangent.x) * 180) / Math.PI) : round2(unit.lineAngle ?? 0),
        opacity: 1,
        routed: false,
        offscreen: false,
      };
    }
    const shove = (unit.side === replay.winnerSide ? 12 : 4) * smooth(p);
    const wobble = Math.sin(time * 5.2 + randomAt(seed, "wobble") * 6.28) * 2.2 * p;
    return {
      x: round2(start.x + wobble),
      y: round2(start.y + push * shove),
      angle: round2((unit.lineAngle ?? 0) + (randomAt(seed, "angle") - 0.5) * 3 * p),
      opacity: 1,
      routed: false,
      offscreen: false,
    };
  }
  if (phaseId === "lineBreaks") {
    const start = previous ?? baseState(unit);
    if (unit.side === replay.loserSide) {
      const broken = smooth(p);
      const outward = Math.sign(unit.lineX - width / 2) || (unit.sideIndex % 2 === 0 ? -1 : 1);
      const chaos = randomAt(seed, "break");
      return {
        x: round2(start.x + outward * (10 + chaos * 26) * broken + Math.sin(time * 6.5 + chaos * 7) * 3 * p),
        y: round2(start.y - push * (26 + chaos * 34) * broken),
        angle: round2((unit.lineAngle ?? 0) + (chaos - 0.5) * 28 * broken),
        opacity: round2(1 - 0.08 * broken),
        routed: broken > 0.32,
        offscreen: false,
      };
    }
    const pushOn = unit.isFlanker ? 0 : smooth(p);
    return {
      x: round2(start.x + (unit.isFlanker ? 0 : (randomAt(seed, "press") - 0.5) * 8 * pushOn)),
      y: round2(start.y + push * (unit.isFlanker ? 4 : 18) * pushOn),
      angle: round2((start.angle ?? 0) * (1 - p) + (unit.lineAngle ?? 0) * p),
      opacity: 1,
      routed: false,
      offscreen: false,
    };
  }
  if (phaseId === "loserRetreats") {
    const start = previous ?? baseState(unit);
    if (unit.side === replay.loserSide) {
      if (unit.fate === "retreats") {
        const retreat = replay.retreat;
        const going = smooth(p);
        const distance = rayExitDistance(start.x, start.y, retreat.dx, retreat.dy, width, height, replay.retreatMargin) + 36;
        const x = start.x + retreat.dx * distance * going;
        const y = start.y + retreat.dy * distance * going;
        const wobble = Math.sin(time * 7 + randomAt(seed, "retreat") * 6.28) * (1 - going) * 8;
        const angleTarget = retreat.angle;
        const angle = lerp(start.angle ?? 0, angleTarget, smooth(p)) + wobble * 0.5;
        return {
          x: round2(x + wobble * -retreat.dy),
          y: round2(y + wobble * retreat.dx),
          angle: round2(angle),
          opacity: 1,
          routed: true,
          offscreen: isOffscreen(x, y, width, height),
        };
      }
      const sunk = smooth(p);
      return {
        x: start.x,
        y: round2(start.y + 4 * sunk),
        angle: round2((start.angle ?? 0) * (1 - sunk * 0.5)),
        opacity: round2(lerp(1, 0.2, sunk)),
        routed: false,
        offscreen: false,
        surrendered: true,
      };
    }
    return {
      x: start.x,
      y: round2(start.y + push * (unit.isFlanker ? 2 : 8) * smooth(p)),
      angle: round2((start.angle ?? 0) * (1 - p) + (unit.lineAngle ?? 0) * p),
      opacity: 1,
      routed: false,
      offscreen: false,
    };
  }
  return previous ?? baseState(unit);
};

const unitStateAt = (replay, unit, phaseIndex, share, time) => {
  let state = baseState(unit);
  for (let index = 0; index <= phaseIndex; index += 1) {
    const phase = replay.phases[index];
    const phaseShare = index < phaseIndex ? 1 : share;
    state = stepPhase(replay, unit, phase.id, phaseShare, time, state);
  }
  return state;
};

const phaseAt = (replay, time) => {
  const seconds = clamp(time, 0, replay.durationSeconds);
  let index = 0;
  for (let at = 0; at < replay.phases.length; at += 1) {
    if (seconds + 1e-9 >= replay.phases[at].start) index = at;
  }
  const phase = replay.phases[index] ?? { id: PHASE_IDS[0], start: 0, end: replay.durationSeconds };
  const span = Math.max(1e-6, phase.end - phase.start);
  const share = clamp((seconds - phase.start) / span, 0, 1);
  return { index, id: phase.id, start: phase.start, end: phase.end, share, seconds };
};

// The calculated battle at one moment of the replay. `seconds` at or past
// durationSeconds is the finished frame (what Skip shows).
export const battleReplayFrame = (replay, seconds = 0) => {
  if (!replay || !Array.isArray(replay.units)) return null;
  const time = clamp(finite(seconds, 0), 0, replay.durationSeconds);
  const current = phaseAt(replay, time);
  const finished = time >= replay.durationSeconds - 1e-9;
  const seed = `${replay.id}|effects`;
  const style = replay.era ?? {};
  const shatterSeconds = Math.max(0.1, finite(replay.shatterSeconds, R.shatterSeconds));
  const units = replay.units.map((unit) => {
    const state = unitStateAt(replay, unit, current.index, current.share, time);
    let opacity = state.opacity;
    let shattered = false;
    let shattering = 0;
    if (unit.shatters && Number.isFinite(unit.shatterAt) && time >= unit.shatterAt) {
      shattering = clamp((time - unit.shatterAt) / shatterSeconds, 0, 1);
      shattered = true;
      opacity = Math.min(opacity, clamp(1 - shattering * 2.2, 0, 1));
    }
    return {
      ...unit,
      x: state.x,
      y: state.y,
      angle: state.angle,
      opacity: round2(opacity),
      routed: state.routed,
      offscreen: Boolean(state.offscreen),
      arriving: Boolean(state.arriving),
      shattered,
      shattering: round2(shattering),
    };
  });

  const effects = [];
  const unitAt = (unit) => units.find((row) => row.id === unit.id) ?? unit;
  const pushEffect = (effect) => effects.push(effect);
  const sideColor = (side) => replay.sides[side]?.color ?? DEFAULT_COLORS[side] ?? "#2a2723";

  if (current.id === "fireAndAdvance") {
    const volleyRange = finite(style.volleyRange, 0);
    replay.units.forEach((unit, index) => {
      const live = unitAt(unit);
      if (live.offscreen || live.shattered) return;
      if (style.cannon && unit.arm === "artillery") {
        const cycle = fract(time * 2.15 + index * 0.37 + randomAt(seed, `${unit.id}:fuse`));
        if (cycle > 0.52) return;
        const front = {
          x: live.x + (randomAt(seed, `${unit.id}:muzzle-x`) - 0.5) * 12 + Math.cos((live.angle * Math.PI) / 180) * (24 + volleyRange),
          y: live.y + live.pushDirY * (26 + volleyRange * 0.6),
        };
        pushEffect({
          kind: "smoke",
          x: round2(front.x),
          y: round2(front.y + live.pushDirY * cycle * 24),
          r: round2(8 + cycle * (style.id === "laterGunpowder" ? 38 : 30)),
          opacity: round2((1 - cycle / 0.52) * 0.8),
          color: unit.color,
        });
        if (cycle < 0.14) {
          pushEffect({
            kind: "flash",
            x: round2(front.x),
            y: round2(front.y),
            r: style.id === "laterGunpowder" ? 7 : 5,
            opacity: round2(1 - cycle / 0.14),
            color: unit.color,
          });
        }
      }
      if (style.musket && unit.arm === "infantry") {
        const rate = style.id === "laterGunpowder" ? 1.85 : 1.35;
        const cycle = fract(time * rate + index * 0.19 + randomAt(seed, `${unit.id}:musket`));
        if (cycle > 0.3) return;
        const range = style.id === "laterGunpowder" ? volleyRange : 14;
        const front = {
          x: live.x + (randomAt(seed, `${unit.id}:musket-x`) - 0.5) * 8,
          y: live.y + live.pushDirY * (8 + range),
        };
        pushEffect({
          kind: "smoke",
          x: round2(front.x),
          y: round2(front.y + live.pushDirY * cycle * 10),
          r: round2(4 + cycle * (style.id === "laterGunpowder" ? 18 : 13)),
          opacity: round2((1 - cycle / 0.3) * (style.id === "laterGunpowder" ? 0.56 : 0.44)),
          color: unit.color,
        });
        if (cycle < 0.1 && style.id === "laterGunpowder") {
          pushEffect({ kind: "flash", x: round2(front.x), y: round2(front.y), r: 2.4, opacity: round2(1 - cycle / 0.1), color: unit.color });
        }
      }
      if (style.id === "medieval" && unit.arm === "cavalry") {
        const cycle = fract(time * 3.1 + index * 0.23);
        if (cycle > 0.45) return;
        pushEffect({
          kind: "dust",
          x: round2(live.x - live.pushDirY * 0),
          y: round2(live.y - live.pushDirY * 16),
          r: round2(3 + cycle * 10),
          opacity: round2((1 - cycle / 0.45) * 0.35),
          color: "#bfae93",
        });
      }
    });
  }

  if (current.id === "clashAndFlank" || current.id === "lineBreaks") {
    const medieval = style.id === "medieval";
    const sparkCount = current.id === "lineBreaks" ? 8 : (medieval ? 11 : style.id === "laterGunpowder" ? 4 : 6);
    for (let index = 0; index < sparkCount; index += 1) {
      const cycle = fract(time * 6.1 + index * 0.27 + randomAt(seed, `spark-fuse-${index}`));
      if (cycle > 0.34) continue;
      const side = index % 2 === 0 ? replay.winnerSide : replay.loserSide;
      pushEffect({
        kind: medieval ? "clash" : "spark",
        x: round2(replay.width / 2 + (randomAt(seed, `spark-x-${index}`) - 0.5) * 260),
        y: round2(replay.centerY + (randomAt(seed, `spark-y-${index}`) - 0.5) * 86),
        r: round2(3 + cycle * 10),
        opacity: round2(1 - cycle / 0.34),
        color: sideColor(side),
      });
    }
    if (style.musket && current.id === "clashAndFlank") {
      const count = style.id === "laterGunpowder" ? 7 : 4;
      for (let index = 0; index < count; index += 1) {
        const cycle = fract(time * 3.3 + index * 0.31 + randomAt(seed, `clash-fuse-${index}`));
        if (cycle > 0.42) continue;
        const side = index % 2 === 0 ? replay.winnerSide : replay.loserSide;
        const x = replay.width / 2 + (randomAt(seed, `clash-x-${index}`) - 0.5) * 300;
        const y = replay.centerY + (randomAt(seed, `clash-y-${index}`) - 0.5) * 64;
        pushEffect({
          kind: "smoke",
          x: round2(x),
          y: round2(y),
          r: round2(6 + cycle * 24),
          opacity: round2((1 - cycle / 0.42) * 0.66),
          color: sideColor(side),
        });
        if (cycle < 0.11) {
          pushEffect({ kind: "flash", x: round2(x), y: round2(y), r: 4.5, opacity: round2(1 - cycle / 0.11), color: sideColor(side) });
        }
      }
    }
    if (current.id === "lineBreaks") {
      const broken = replay.units.filter((unit) => unit.side === replay.loserSide && !unit.reinforcement);
      broken.forEach((unit, index) => {
        const live = unitAt(unit);
        const cycle = fract(time * 4.7 + index * 0.31);
        if (cycle > 0.4) return;
        pushEffect({
          kind: medieval ? "clash" : "spark",
          x: round2(live.x + (randomAt(seed, `${unit.id}:break-x`) - 0.5) * 42),
          y: round2(live.y + live.pushDirY * (randomAt(seed, `${unit.id}:break-y`) - 0.5) * 18),
          r: round2(2.5 + cycle * 9),
          opacity: round2(1 - cycle / 0.4),
          color: unit.color,
        });
      });
    }
  }

  // Broken blocks: a shattering formation throws a short burst of pieces in
  // its own colour, then disappears from the line.
  for (const unit of replay.units) {
    if (!unit.shatters || !Number.isFinite(unit.shatterAt)) continue;
    if (time < unit.shatterAt || time > unit.shatterAt + shatterSeconds) continue;
    const local = clamp((time - unit.shatterAt) / shatterSeconds, 0, 1);
    const live = unitAt(unit);
    const pieces = Math.max(2, whole(R.shatterPieces, 7));
    for (let piece = 0; piece < pieces; piece += 1) {
      const angle = randomAt(seed, `${unit.id}:shard-angle:${piece}`) * Math.PI * 2;
      const fly = (14 + randomAt(seed, `${unit.id}:shard-fly:${piece}`) * 46) * easeOut(local);
      pushEffect({
        kind: "shard",
        x: round2(live.x + Math.cos(angle) * fly),
        y: round2(live.y + Math.sin(angle) * fly - 7 * local),
        r: round2(3 + randomAt(seed, `${unit.id}:shard-size:${piece}`) * 4),
        rot: round2((randomAt(seed, `${unit.id}:shard-rot:${piece}`) - 0.5) * 260 * local + angle * 18),
        opacity: round2(1 - local),
        color: unit.color ?? sideColor(unit.side),
      });
    }
  }

  if (current.id === "loserRetreats") {
    units.forEach((unit, index) => {
      if (unit.side !== replay.loserSide || unit.fate !== "retreats" || unit.offscreen || unit.shattered) return;
      const cycle = fract(time * 2.4 + index * 0.21);
      if (cycle > 0.55) return;
      pushEffect({
        kind: "dust",
        x: round2(unit.x - replay.retreat.dx * 22),
        y: round2(unit.y - replay.retreat.dy * 22),
        r: round2(3 + cycle * 12),
        opacity: round2((1 - cycle / 0.55) * 0.45),
        color: "#bfae93",
      });
    });
  }

  // Lingering battle smoke: a few slow, drifting clouds hang over the field
  // through the fighting and lift on the retreat, so the smoke stays visible
  // between the short muzzle puffs.
  const cloudCount = current.id === "deploy" ? 0 : whole(R.smokeClouds?.[style.id], 0);
  if (cloudCount > 0) {
    const cloudBoost = current.id === "loserRetreats" ? 0.65 : 1;
    const cloudSpeed = finite(R.smokeCloudSpeed, 0.15);
    for (let index = 0; index < cloudCount; index += 1) {
      const drift = fract(time * cloudSpeed + randomAt(seed, `cloud:${index}`));
      const x = lerp(replay.width * 0.14, replay.width * 0.86, randomAt(seed, `cloud-x:${index}`))
        + Math.sin(time * 0.4 + index * 1.7) * 24;
      const baseY = replay.centerY + (randomAt(seed, `cloud-y:${index}`) - 0.5) * replay.height * 0.38;
      const y = baseY + Math.sin(time * 0.32 + index) * 10 + (drift - 0.5) * 42;
      const side = randomAt(seed, `cloud-side:${index}`) < 0.5 ? "attacker" : "defender";
      pushEffect({
        kind: "smoke",
        cloud: true,
        x: round2(x),
        y: round2(clamp(y, 44, replay.height - 44)),
        r: round2(15 + drift * 42),
        opacity: round2(cloudBoost * (0.3 + drift * 0.18)),
        color: sideColor(side),
      });
    }
  }

  return {
    time: round2(time),
    seconds: round2(time),
    phaseIndex: current.index,
    phaseId: current.id,
    phaseShare: round2(current.share),
    progress: round2(time / Math.max(1e-6, replay.durationSeconds)),
    finished,
    units,
    effects,
  };
};

// What the map draws for battles already fought: one pin for the latest
// battle in each region, up to `most` pins, at the map's own region points.
export const battleReplayPins = (battles, points, { most = 24 } = {}) => {
  const limit = Math.max(1, whole(most, 24));
  const rows = list(battles);
  const seen = new Set();
  const pins = [];
  for (let index = rows.length - 1; index >= 0 && pins.length < limit; index -= 1) {
    const battle = rows[index];
    const id = clean(battle?.id);
    const regionId = clean(battle?.regionId);
    if (!id || !regionId || seen.has(regionId)) continue;
    const at = pointOf(points, regionId);
    if (!at) continue;
    seen.add(regionId);
    const winnerSide = clean(battle?.winnerSide) === "defender" ? "defender" : "attacker";
    const side = battle?.sides?.[winnerSide] ?? {};
    const owners = list(side.owners).map((name) => clean(name)).filter(Boolean);
    pins.push({
      id,
      regionId,
      regionName: clean(battle?.regionName) || regionId,
      date: clean(battle?.date, 40),
      winnerSide,
      winnerOwner: clean(battle?.winnerOwner) || owners[0] || "",
      loserOwner: clean(battle?.loserOwner) || "",
      at: [Number(at[0]), Number(at[1])],
    });
  }
  return pins.reverse();
};
