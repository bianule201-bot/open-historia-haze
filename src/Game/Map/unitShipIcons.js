/*! Open Historia — ship icons for naval units on the map © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Fleets are world units of type "naval" (runtime/naval). In the named-armies
// war style the old unit counters stay hidden, so a fleet had no mark on the
// map. Each fleet now gets a ship in its country's colour, in the look of its
// age: a galley before 1500, a sailing ship to 1849, a steam warship to 1944
// and a modern warship from 1945.
//
// MapLibre draws icons only from the style's image atlas, so each owner's ship
// is drawn on a small canvas and handed to map.addImage(). map.setStyle()
// throws the atlas away, so syncUnitShipIcons checks the map itself and puts a
// dropped ship back.

import { parseGameDate } from "../../runtime/gameDates.js";

// The four ship ages, the same bands as the war at sea (runtime/naval/armyBlockade.js).
export const SHIP_ERA_IDS = Object.freeze(["galley", "sail", "steam", "modern"]);

export const shipEraOf = (date = "") => {
  const year = parseGameDate(String(date ?? ""))?.year;
  if (!Number.isFinite(year)) return 2;
  if (year < 1500) return 0;
  if (year < 1850) return 1;
  if (year < 1945) return 2;
  return 3;
};

export const shipIconId = (ownerCode, era = 3) => {
  const band = SHIP_ERA_IDS[Number.isInteger(era) && era >= 0 && era < SHIP_ERA_IDS.length ? era : 3];
  return `unit-ship:${band}:${String(ownerCode ?? "")}`;
};

// Draw a side view of a ship on a 64 by 64 canvas, facing right. The hull and
// sails take the owner's colour; a pale rim and a dark outline keep it clear
// over the blue sea.
const SHIP_SHAPES = [
  // 0 — galley: a low hull with a curled prow and stern, one square sail, oars.
  (ctx) => {
    ctx.beginPath();
    ctx.moveTo(8, 41);
    ctx.quadraticCurveTo(11, 50, 16, 51);
    ctx.lineTo(51, 51);
    ctx.quadraticCurveTo(58, 49, 60, 36);
    ctx.lineTo(53, 43);
    ctx.lineTo(19, 43);
    ctx.lineTo(8, 41);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Mast and yard.
    ctx.beginPath();
    ctx.moveTo(33, 43);
    ctx.lineTo(33, 12);
    ctx.moveTo(22, 18);
    ctx.lineTo(44, 18);
    ctx.stroke();
    // One square sail.
    ctx.beginPath();
    ctx.rect(23, 20, 20, 16);
    ctx.fill();
    ctx.stroke();
    // Oars.
    ctx.lineWidth = 2;
    for (let x = 20; x <= 50; x += 6) {
      ctx.beginPath();
      ctx.moveTo(x, 51);
      ctx.lineTo(x - 3, 58);
      ctx.stroke();
    }
  },
  // 1 — sailing ship: high hull, two masts and three tiers of square sails.
  (ctx) => {
    ctx.beginPath();
    ctx.moveTo(8, 44);
    ctx.lineTo(15, 53);
    ctx.lineTo(50, 53);
    ctx.lineTo(58, 42);
    ctx.lineTo(49, 47);
    ctx.lineTo(17, 47);
    ctx.lineTo(8, 44);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(28, 47);
    ctx.lineTo(28, 6);
    ctx.moveTo(46, 47);
    ctx.lineTo(46, 12);
    ctx.stroke();
    // Sails: three on the main mast, two on the mizzen.
    const sails = [[18, 9, 20, 8], [16, 19, 24, 9], [17, 30, 22, 10], [38, 15, 16, 8], [37, 25, 18, 9]];
    for (const [x, y, w, h] of sails) {
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.fill();
      ctx.stroke();
    }
  },
  // 2 — steam warship: a longer hull, two funnels, a turret and two masts.
  (ctx) => {
    ctx.beginPath();
    ctx.moveTo(7, 44);
    ctx.lineTo(12, 54);
    ctx.lineTo(52, 54);
    ctx.lineTo(59, 42);
    ctx.lineTo(50, 47);
    ctx.lineTo(16, 47);
    ctx.lineTo(7, 44);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Deckhouse.
    ctx.beginPath();
    ctx.rect(21, 36, 22, 11);
    ctx.fill();
    ctx.stroke();
    // Two funnels.
    for (const x of [25, 34]) {
      ctx.beginPath();
      ctx.rect(x, 24, 5, 12);
      ctx.fill();
      ctx.stroke();
    }
    // Masts.
    ctx.beginPath();
    ctx.moveTo(15, 47);
    ctx.lineTo(15, 22);
    ctx.moveTo(51, 47);
    ctx.lineTo(51, 26);
    ctx.stroke();
    // Forward turret.
    ctx.beginPath();
    ctx.rect(44, 40, 9, 7);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(53, 43);
    ctx.lineTo(61, 40);
    ctx.lineWidth = 2;
    ctx.stroke();
  },
  // 3 — modern warship: a sleek hull, an angled superstructure and a radar mast.
  (ctx) => {
    ctx.beginPath();
    ctx.moveTo(6, 45);
    ctx.lineTo(13, 55);
    ctx.quadraticCurveTo(34, 57, 56, 51);
    ctx.lineTo(62, 42);
    ctx.lineTo(49, 47);
    ctx.lineTo(17, 47);
    ctx.lineTo(6, 45);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Superstructure.
    ctx.beginPath();
    ctx.moveTo(24, 47);
    ctx.lineTo(29, 37);
    ctx.lineTo(41, 37);
    ctx.lineTo(45, 47);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Mast and radar.
    ctx.beginPath();
    ctx.moveTo(35, 37);
    ctx.lineTo(35, 20);
    ctx.moveTo(29, 25);
    ctx.lineTo(41, 25);
    ctx.stroke();
    // Bow gun.
    ctx.beginPath();
    ctx.moveTo(49, 45);
    ctx.lineTo(58, 42);
    ctx.lineWidth = 2;
    ctx.stroke();
  },
];

const drawShip = (ctx, era, rgb) => {
  ctx.clearRect(0, 0, 64, 64);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  // The pale rim first, then the hull and its dark outline on top.
  const shape = SHIP_SHAPES[era] ?? SHIP_SHAPES[3];
  ctx.strokeStyle = "rgba(255,255,255,0.9)";
  ctx.fillStyle = "rgba(255,255,255,0.9)";
  ctx.lineWidth = 7;
  shape(ctx);
  ctx.strokeStyle = "rgba(8,14,24,0.9)";
  ctx.fillStyle = rgb || "rgb(120,120,120)";
  ctx.lineWidth = 3;
  shape(ctx);
};

const makeShipCanvas = (rgb, era) => {
  if (typeof document === "undefined") return null;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    drawShip(ctx, era, rgb);
    return canvas;
  } catch {
    return null;
  }
};

// What is installed on each map, by icon id: the era and colour last drawn.
const installedByMap = new WeakMap();
const installedFor = (map) => {
  let installed = installedByMap.get(map);
  if (!installed) {
    installed = new Map();
    installedByMap.set(map, installed);
  }
  return installed;
};

// entries: [{ ownerCode, era, rgb }]. Returns ownerCode -> icon id, for the
// features that name the ship icon. Missing images fail quietly: the counter
// layers then draw the fleet as they did before.
export const syncUnitShipIcons = (map, entries = []) => {
  const out = {};
  const installed = map?.addImage ? installedFor(map) : null;
  for (const entry of entries) {
    const ownerCode = String(entry?.ownerCode ?? "");
    if (!ownerCode) continue;
    const era = Number.isInteger(entry?.era) ? entry.era : 3;
    const id = shipIconId(ownerCode, era);
    out[ownerCode] = id;
    if (!map?.addImage) continue;
    const rgb = String(entry?.rgb ?? "");
    const key = `${era}|${rgb}`;
    let has = false;
    try {
      has = Boolean(map.hasImage?.(id));
    } catch {
      has = false;
    }
    if (has && installed.get(id) === key) continue;
    const canvas = makeShipCanvas(rgb, era);
    if (!canvas) continue;
    try {
      if (has) map.removeImage?.(id);
      map.addImage(id, canvas, { pixelRatio: 2 });
      installed.set(id, key);
    } catch {
      /* style may be mid-reload; the next sync tries again */
    }
  }
  return out;
};
