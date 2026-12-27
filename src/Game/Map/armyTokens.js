/*! Open Historia — drawing the army counters, arrows, pins and marks on the map © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Every picture the "army" war style draws on the map is made here with flat
// canvas shapes and opacity only (no gradients):
//
//   the army token   a stack of three flat counters, the two back ones darker
//                    and shifted up and left behind the front counter, which
//                    is in the nation's colour with a white frame and a simple
//                    foot mark. A soft shadow lies under the stack, and a small
//                    flag on a pole rises behind it at the right. No 3D models
//                    and no gradients: flat canvas shapes and opacity only.
//                    A routed army's stack is tilted with a dashed ring round it.
//   its arrowhead    for the advance arrow;
//   its name plate   a dark rounded label under the token;
//   the marks        brackets round the selected army, and a target cross on
//                    an enemy army in its reach.
//
// Drawn at 2x (the map adds them with pixelRatio 2). Map/ArmyLayer.jsx adds
// them to the map's image atlas; Map/ArmyBattleFx.jsx draws the same token as
// an image for the clash animation.

import { parseColorToRgb } from "./ownerColors.js";

export const ARMY_FALLBACK_COLOR = "#c0392b";
// The artwork is drawn in a 128-unit space and rendered at 256 px (x2), so the
// edges are crisp. The map adds the token with pixelRatio 4 (256 / 4 = 64 CSS
// px at icon-size 1, the same size as before), and the battle view draws the
// image at its own fixed size.
const TOKEN_ART = 128;
const TOKEN_SCALE = 2;
const TOKEN_CANVAS = TOKEN_ART * TOKEN_SCALE;
const CENTER = TOKEN_ART / 2;
const ARMS = Object.freeze(["infantry", "cavalry", "artillery"]);

export const ARMY_SELECTED_ICON_ID = "army-selected";
export const ARMY_TARGET_ICON_ID = "army-target-mark";

const slug = (value) => String(value ?? "").replace(/[^0-9a-z]+/gi, "-").replace(/^-+|-+$/g, "").toLowerCase();

// A small hash for image ids made from text (army names).
const hashOf = (text) => {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
};

const roundRectPath = (ctx, x, y, w, h, r) => {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.arcTo(x + w, y, x + w, y + radius, radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.arcTo(x + w, y + h, x + w - radius, y + h, radius);
  ctx.lineTo(x + radius, y + h);
  ctx.arcTo(x, y + h, x, y + h - radius, radius);
  ctx.lineTo(x, y + radius);
  ctx.arcTo(x, y, x + radius, y, radius);
  ctx.closePath();
};

// The army's main arm: foot if it has any, else horse, else guns.
export const armyArmOf = (divisions) => {
  const types = new Set((Array.isArray(divisions) ? divisions : [])
    .filter((division) => Number(division?.men ?? division?.menBefore) > 0)
    .map((division) => String(division?.type ?? "").toLowerCase()));
  for (const arm of ARMS) if (types.has(arm)) return arm;
  return "infantry";
};

const eraIndex = (value) => {
  const number = Number(value);
  return Number.isInteger(number) && number >= 0 && number <= 3 ? number : 1;
};

export const armyTokenIconId = ({ rgb, routed = false, era = 1 } = {}) => (
  `army-token-${slug(rgb)}-${routed ? "r" : "s"}-e${eraIndex(era)}`
);

// The rank: four soldiers across, three rows deep, drawn back to front so the
// front rank stands in front. baseY is where the feet stand, height the
// soldier's height in canvas pixels, step the space between two neighbours.
const SOLDIER_COLUMNS = Object.freeze([-1.5, -0.5, 0.5, 1.5]);
const SOLDIER_ROWS = Object.freeze([
  { baseY: 54, height: 27, step: 21 },
  { baseY: 78, height: 31, step: 23 },
  { baseY: 104, height: 35, step: 25 },
]);

// A two-pass stroke (light edge under a dark line) so a weapon or belt reads
// on dark ground as well as light.
const dualStroke = (ctx, draw, darkWidth, lightWidth) => {
  ctx.lineCap = "round";
  ctx.strokeStyle = "rgba(247, 246, 240, 0.62)";
  ctx.lineWidth = lightWidth;
  ctx.beginPath();
  draw();
  ctx.stroke();
  ctx.strokeStyle = "#05080c";
  ctx.lineWidth = darkWidth;
  ctx.beginPath();
  draw();
  ctx.stroke();
};

// A pale steel edge with a dark outline, for a bayonet or a spear point.
const steelStroke = (ctx, draw, width) => {
  ctx.lineCap = "round";
  ctx.strokeStyle = "#05080c";
  ctx.lineWidth = width * 2;
  ctx.beginPath();
  draw();
  ctx.stroke();
  ctx.strokeStyle = "#e9eef2";
  ctx.lineWidth = Math.max(1, width);
  ctx.beginPath();
  draw();
  ctx.stroke();
};

// A wooden stock: dark outline, then brown.
const stockStroke = (ctx, draw, width) => {
  ctx.lineCap = "round";
  ctx.strokeStyle = "#05080c";
  ctx.lineWidth = width * 1.8;
  ctx.beginPath();
  draw();
  ctx.stroke();
  ctx.strokeStyle = "#4a3423";
  ctx.lineWidth = width;
  ctx.beginPath();
  draw();
  ctx.stroke();
};

// The weapon of the age, on the soldier's right.
const drawWeapon = (ctx, x, baseY, height, era, bodyW, rgb) => {
  const h = height;
  if (era === 0) {
    // A spear standing upright: shaft, small pennon, steel point.
    const shaftX = x + bodyW * 0.62;
    dualStroke(ctx, () => {
      ctx.moveTo(shaftX, baseY - h * 0.06);
      ctx.lineTo(shaftX, baseY - h * 1.02);
    }, Math.max(1.4, h * 0.07), Math.max(2.4, h * 0.12));
    // A little pennon under the point in the nation's colour.
    ctx.fillStyle = rgb;
    ctx.strokeStyle = "#05080c";
    ctx.lineWidth = Math.max(1, h * 0.04);
    ctx.beginPath();
    ctx.moveTo(shaftX, baseY - h * 1.0);
    ctx.lineTo(shaftX + h * 0.22, baseY - h * 0.92);
    ctx.lineTo(shaftX, baseY - h * 0.84);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // The steel point.
    ctx.fillStyle = "#e9eef2";
    ctx.beginPath();
    ctx.moveTo(shaftX, baseY - h * 1.3);
    ctx.lineTo(shaftX - h * 0.085, baseY - h * 1.02);
    ctx.lineTo(shaftX, baseY - h * 0.96);
    ctx.lineTo(shaftX + h * 0.085, baseY - h * 1.02);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    return;
  }
  if (era === 1) {
    // A musket held upright: wooden stock below, steel barrel and bayonet above.
    const gripX = x + bodyW * 0.57;
    stockStroke(ctx, () => {
      ctx.moveTo(gripX, baseY - h * 0.1);
      ctx.lineTo(gripX + bodyW * 0.1, baseY - h * 0.52);
    }, Math.max(2.4, h * 0.1));
    dualStroke(ctx, () => {
      ctx.moveTo(gripX + bodyW * 0.1, baseY - h * 0.52);
      ctx.lineTo(gripX + bodyW * 0.14, baseY - h * 0.96);
    }, Math.max(1.4, h * 0.07), Math.max(2.4, h * 0.11));
    steelStroke(ctx, () => {
      ctx.moveTo(gripX + bodyW * 0.14, baseY - h * 0.96);
      ctx.lineTo(gripX + bodyW * 0.17, baseY - h * 1.2);
    }, Math.max(1.3, h * 0.055));
    return;
  }
  // A rifle carried across the chest, from the left hip to the right shoulder.
  const from = { x: x - bodyW * 0.52, y: baseY - h * 0.3 };
  const to = { x: x + bodyW * 0.66, y: baseY - h * 0.96 };
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy) || 1;
  const stockEnd = { x: from.x + dx * 0.42, y: from.y + dy * 0.42 };
  stockStroke(ctx, () => {
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(stockEnd.x, stockEnd.y);
  }, Math.max(2.4, h * 0.1));
  dualStroke(ctx, () => {
    ctx.moveTo(stockEnd.x, stockEnd.y);
    ctx.lineTo(to.x, to.y);
  }, Math.max(1.4, h * 0.065), Math.max(2.4, h * 0.11));
  if (era === 2) {
    steelStroke(ctx, () => {
      ctx.moveTo(to.x, to.y);
      ctx.lineTo(to.x + (dx / length) * h * 0.26, to.y + (dy / length) * h * 0.26);
    }, Math.max(1.2, h * 0.05));
  } else {
    // A short dark muzzle on the modern rifle.
    ctx.strokeStyle = "#05080c";
    ctx.lineWidth = Math.max(2, h * 0.075);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(to.x, to.y);
    ctx.lineTo(to.x + (dx / length) * h * 0.12, to.y + (dy / length) * h * 0.12);
    ctx.stroke();
  }
};

// The headgear of the age: conical helm and shield (ancient), tricorn
// (black powder), tall shako with a plume (industrial), steel helmet (modern).
const drawHeadgear = (ctx, x, bodyBase, height, rgb, era) => {
  const h = height;
  const outline = "#05080c";
  const headY = bodyBase - h * 0.86;
  const headR = h * 0.21;
  // Head: dark outline, pale face.
  ctx.fillStyle = outline;
  ctx.beginPath();
  ctx.arc(x, headY, headR, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#f2dfc4";
  ctx.beginPath();
  ctx.arc(x, headY + h * 0.035, headR * 0.66, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = outline;
  if (era === 0) {
    // A conical helm: a dark cap with a point on top and a nasal bar.
    ctx.beginPath();
    ctx.arc(x, headY - h * 0.01, headR * 1.02, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x, headY - headR * 2.15);
    ctx.lineTo(x - headR * 1.02, headY - headR * 0.35);
    ctx.lineTo(x + headR * 1.02, headY - headR * 0.35);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = outline;
    ctx.lineWidth = Math.max(1.2, h * 0.07);
    ctx.beginPath();
    ctx.moveTo(x, headY - headR * 0.9);
    ctx.lineTo(x, headY + headR * 0.85);
    ctx.stroke();
    // A light rim line across the helm.
    ctx.strokeStyle = "rgba(247, 246, 240, 0.5)";
    ctx.lineWidth = Math.max(1, h * 0.045);
    ctx.beginPath();
    ctx.moveTo(x - headR * 0.9, headY - headR * 0.38);
    ctx.lineTo(x + headR * 0.9, headY - headR * 0.38);
    ctx.stroke();
    // A round shield on the left arm in the nation's colour: dark rim, pale
    // ring, boss and a light boss centre.
    const shieldX = x - h * 0.26;
    const shieldY = bodyBase - h * 0.36;
    const shieldR = h * 0.2;
    ctx.fillStyle = outline;
    ctx.beginPath();
    ctx.arc(shieldX, shieldY, shieldR + h * 0.045, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = rgb;
    ctx.beginPath();
    ctx.arc(shieldX, shieldY, shieldR, 0, Math.PI * 2);
    ctx.fill();
    // A darker lower half for depth.
    ctx.save();
    ctx.beginPath();
    ctx.arc(shieldX, shieldY, shieldR, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = "rgba(5, 8, 12, 0.2)";
    ctx.fillRect(shieldX - shieldR, shieldY, shieldR * 2, shieldR);
    ctx.restore();
    ctx.strokeStyle = "rgba(247, 246, 240, 0.78)";
    ctx.lineWidth = Math.max(1.1, h * 0.05);
    ctx.beginPath();
    ctx.arc(shieldX, shieldY, shieldR * 0.76, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#e9eef2";
    ctx.strokeStyle = outline;
    ctx.lineWidth = Math.max(0.9, h * 0.04);
    ctx.beginPath();
    ctx.arc(shieldX, shieldY, shieldR * 0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    return;
  }
  if (era === 1) {
    // A tricorn: a wide dark brim, a low crown, pale piping and a cockade.
    ctx.beginPath();
    ctx.ellipse(x, headY - headR * 0.5, headR * 1.78, headR * 0.46, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, headY - headR * 0.55, headR * 0.98, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(247, 246, 240, 0.62)";
    ctx.lineWidth = Math.max(1, h * 0.045);
    ctx.beginPath();
    ctx.moveTo(x - headR * 1.3, headY - headR * 0.62);
    ctx.lineTo(x + headR * 1.3, headY - headR * 0.62);
    ctx.stroke();
    ctx.fillStyle = "rgba(247, 246, 240, 0.9)";
    ctx.beginPath();
    ctx.arc(x - headR * 0.82, headY - headR * 0.64, headR * 0.25, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = rgb;
    ctx.beginPath();
    ctx.arc(x - headR * 0.82, headY - headR * 0.64, headR * 0.11, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  if (era === 2) {
    // A tall shako: dark body, pale band and plate, a plume in the nation's
    // colour and a chin strap.
    ctx.fillStyle = outline;
    roundRectPath(ctx, x - headR * 0.98, headY - headR * 2.3, headR * 1.96, headR * 1.9, headR * 0.3);
    ctx.fill();
    ctx.fillStyle = "rgba(247, 246, 240, 0.68)";
    ctx.fillRect(x - headR * 0.88, headY - headR * 1.08, headR * 1.76, Math.max(1.3, h * 0.055));
    // The front plate.
    ctx.fillStyle = "rgba(247, 246, 240, 0.85)";
    ctx.beginPath();
    ctx.arc(x, headY - headR * 1.4, headR * 0.24, 0, Math.PI * 2);
    ctx.fill();
    // A plume on top, in the nation's colour.
    ctx.fillStyle = rgb;
    ctx.strokeStyle = outline;
    ctx.lineWidth = Math.max(1, h * 0.05);
    ctx.beginPath();
    ctx.arc(x, headY - headR * 2.42, headR * 0.38, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // The chin strap.
    ctx.strokeStyle = "rgba(5, 8, 12, 0.85)";
    ctx.lineWidth = Math.max(1, h * 0.05);
    ctx.beginPath();
    ctx.moveTo(x - headR * 0.9, headY - headR * 0.35);
    ctx.quadraticCurveTo(x, headY + headR * 1.1, x + headR * 0.9, headY - headR * 0.35);
    ctx.stroke();
    return;
  }
  // Steel helmet: a rounded dome wider than the head, a rim, a highlight and
  // a chin strap.
  ctx.fillStyle = "#39413d";
  ctx.strokeStyle = outline;
  ctx.lineWidth = Math.max(1.2, h * 0.07);
  ctx.beginPath();
  ctx.ellipse(x, headY - headR * 0.25, headR * 1.44, headR * 1.08, 0, Math.PI, Math.PI * 2);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "#2a302d";
  ctx.beginPath();
  ctx.ellipse(x, headY - headR * 0.16, headR * 1.48, headR * 0.3, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(247, 246, 240, 0.48)";
  ctx.lineWidth = Math.max(1, h * 0.05);
  ctx.beginPath();
  ctx.ellipse(x - headR * 0.32, headY - headR * 0.72, headR * 0.68, headR * 0.34, -0.35, Math.PI * 0.9, Math.PI * 1.75);
  ctx.stroke();
  ctx.strokeStyle = "rgba(5, 8, 12, 0.85)";
  ctx.lineWidth = Math.max(1, h * 0.05);
  ctx.beginPath();
  ctx.moveTo(x - headR * 1.1, headY - headR * 0.12);
  ctx.quadraticCurveTo(x, headY + headR * 1.15, x + headR * 1.1, headY - headR * 0.12);
  ctx.stroke();
};

// The standard behind the rank: a tall pole and a big flag in the nation's
// colour flying high above the soldiers' heads, with a shape that fits the age
// (a forked banner before 1500, a large waving colour from 1500 on).
const drawStandard = (ctx, rgb, era) => {
  const outline = "#05080c";
  const poleX = 116;
  // Pole, a light edge under a dark line, standing taller than the rank.
  dualStroke(ctx, () => {
    ctx.moveTo(poleX, 2.4);
    ctx.lineTo(poleX, 56);
  }, 2.2, 4);
  // A small finial on top of the pole.
  ctx.fillStyle = "#e9eef2";
  ctx.strokeStyle = outline;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(poleX, 2.4, 2.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  // The flag, flying high to the left of the pole above the back rank.
  const flag = () => {
    ctx.beginPath();
    if (era === 0) {
      // A wide forked banner.
      ctx.moveTo(poleX - 1, 3);
      ctx.lineTo(78, 3.6);
      ctx.lineTo(86, 8.8);
      ctx.lineTo(78, 14);
      ctx.lineTo(poleX - 1, 14.6);
    } else {
      // A large colour with a gentle wave.
      ctx.moveTo(poleX - 1, 2.6);
      ctx.quadraticCurveTo(100, 0.4, 80, 3.6);
      ctx.lineTo(77.5, 13.4);
      ctx.quadraticCurveTo(92, 15.4, 99, 11.6);
      ctx.quadraticCurveTo(107, 8.2, poleX - 1, 14.2);
    }
    ctx.closePath();
  };
  ctx.fillStyle = rgb;
  flag();
  ctx.fill();
  ctx.lineJoin = "round";
  ctx.strokeStyle = outline;
  ctx.lineWidth = 2.8;
  flag();
  ctx.stroke();
  // A pale inner rim so the flag reads on a dark map too.
  ctx.strokeStyle = "rgba(247, 246, 240, 0.82)";
  ctx.lineWidth = 1.2;
  flag();
  ctx.stroke();
  // Two soft folds in the cloth: flat translucent curves, no gradient.
  if (era !== 0) {
    ctx.save();
    flag();
    ctx.clip();
    ctx.strokeStyle = "rgba(5, 8, 12, 0.18)";
    ctx.lineWidth = 2.2;
    for (const foldX of [90, 101]) {
      ctx.beginPath();
      ctx.moveTo(foldX, 0);
      ctx.quadraticCurveTo(foldX + 2.4, 8, foldX - 1.4, 17);
      ctx.stroke();
    }
    ctx.restore();
  }
  // A pale emblem so the flag reads at a glance.
  ctx.fillStyle = "rgba(247, 246, 240, 0.9)";
  if (era === 0) {
    ctx.fillRect(poleX - 28, 7.6, 24, 2.8);
  } else {
    ctx.beginPath();
    ctx.arc(poleX - 19, 8.4, 4.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(5, 8, 12, 0.4)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(poleX - 19, 8.4, 2.2, 0, Math.PI * 2);
    ctx.stroke();
  }
};

// One soldier: dark outline, coat in the nation's colour with simple flat
// shading, pale face, two legs and boots, belt and pouch, the weapon and
// headgear of its age, so the rank reads on dark ground too.
const drawSoldier = (ctx, x, baseY, height, rgb, era) => {
  const h = height;
  const outline = "#05080c";
  // A soft shadow under the feet on the ground.
  ctx.fillStyle = "rgba(5, 8, 12, 0.24)";
  ctx.beginPath();
  ctx.ellipse(x, baseY + 1, h * 0.34, h * 0.095, 0, 0, Math.PI * 2);
  ctx.fill();
  // Legs and boots.
  ctx.strokeStyle = outline;
  ctx.lineWidth = Math.max(1.8, h * 0.11);
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x - h * 0.1, baseY - h * 0.34);
  ctx.lineTo(x - h * 0.13, baseY - h * 0.05);
  ctx.moveTo(x + h * 0.1, baseY - h * 0.34);
  ctx.lineTo(x + h * 0.13, baseY - h * 0.05);
  ctx.stroke();
  ctx.lineWidth = Math.max(2, h * 0.095);
  ctx.beginPath();
  ctx.moveTo(x - h * 0.13, baseY - h * 0.035);
  ctx.lineTo(x - h * 0.02, baseY - h * 0.035);
  ctx.moveTo(x + h * 0.13, baseY - h * 0.035);
  ctx.lineTo(x + h * 0.02, baseY - h * 0.035);
  ctx.stroke();
  // Coat: a dark outline, then the nation's colour with a little flat shading,
  // a pale collar and two buttons.
  const bodyW = h * 0.48;
  const top = baseY - h * 0.72;
  const bottom = baseY - h * 0.28;
  ctx.fillStyle = outline;
  roundRectPath(ctx, x - bodyW / 2 - h * 0.045, top - h * 0.03, bodyW + h * 0.09, bottom - top + h * 0.09, h * 0.16);
  ctx.fill();
  ctx.fillStyle = rgb;
  roundRectPath(ctx, x - bodyW / 2, top, bodyW, bottom - top + h * 0.03, h * 0.12);
  ctx.fill();
  ctx.save();
  roundRectPath(ctx, x - bodyW / 2, top, bodyW, bottom - top + h * 0.03, h * 0.12);
  ctx.clip();
  ctx.fillStyle = "rgba(5, 8, 12, 0.2)";
  ctx.fillRect(x - bodyW / 2, bottom - h * 0.11, bodyW, h * 0.3);
  ctx.fillStyle = "rgba(255, 255, 255, 0.17)";
  ctx.fillRect(x - bodyW / 2, top, bodyW * 0.28, bottom - top);
  ctx.restore();
  // Collar and buttons.
  ctx.fillStyle = "rgba(247, 246, 240, 0.52)";
  roundRectPath(ctx, x - bodyW * 0.28, top - h * 0.02, bodyW * 0.56, h * 0.075, h * 0.04);
  ctx.fill();
  ctx.fillStyle = "rgba(247, 246, 240, 0.68)";
  for (const at of [0.2, 0.42]) {
    ctx.beginPath();
    ctx.arc(x, top + h * at, Math.max(1, h * 0.035), 0, Math.PI * 2);
    ctx.fill();
  }
  // Belt of the age, and a small pouch on the left hip.
  if (era === 0) {
    ctx.strokeStyle = "rgba(5, 8, 12, 0.55)";
    ctx.lineWidth = Math.max(1.2, h * 0.06);
    ctx.beginPath();
    ctx.moveTo(x - bodyW * 0.46, bottom - h * 0.1);
    ctx.lineTo(x + bodyW * 0.46, bottom - h * 0.1);
    ctx.stroke();
  } else {
    if (era === 1) {
      ctx.strokeStyle = "rgba(247, 246, 240, 0.58)";
      ctx.lineWidth = Math.max(1.2, h * 0.058);
      ctx.beginPath();
      ctx.moveTo(x - bodyW * 0.38, top + h * 0.07);
      ctx.lineTo(x + bodyW * 0.38, bottom - h * 0.08);
      ctx.stroke();
    }
    ctx.strokeStyle = "rgba(5, 8, 12, 0.5)";
    ctx.lineWidth = Math.max(1.1, h * 0.05);
    ctx.beginPath();
    ctx.moveTo(x - bodyW * 0.46, bottom - h * 0.09);
    ctx.lineTo(x + bodyW * 0.46, bottom - h * 0.09);
    ctx.stroke();
    // Pouch with a pale buckle.
    const pouchX = x - bodyW * 0.66;
    const pouchY = bottom - h * 0.4;
    ctx.fillStyle = outline;
    roundRectPath(ctx, pouchX - h * 0.11, pouchY, h * 0.22, h * 0.26, h * 0.05);
    ctx.fill();
    ctx.fillStyle = era === 3 ? "#3f4a3b" : "#5a4630";
    roundRectPath(ctx, pouchX - h * 0.085, pouchY + h * 0.025, h * 0.17, h * 0.21, h * 0.035);
    ctx.fill();
    ctx.fillStyle = "rgba(247, 246, 240, 0.75)";
    ctx.beginPath();
    ctx.arc(pouchX, pouchY + h * 0.32, Math.max(1, h * 0.04), 0, Math.PI * 2);
    ctx.fill();
  }
  drawWeapon(ctx, x, baseY, h, era, bodyW, rgb);
  // The hand on the weapon.
  const handX = era === 0 ? x + bodyW * 0.62 : era === 1 ? x + bodyW * 0.61 : x - bodyW * 0.44;
  const handY = era === 0 ? baseY - h * 0.46 : era === 1 ? baseY - h * 0.46 : baseY - h * 0.36;
  ctx.fillStyle = "#f2dfc4";
  ctx.strokeStyle = outline;
  ctx.lineWidth = Math.max(1, h * 0.045);
  ctx.beginPath();
  ctx.arc(handX, handY, Math.max(1.6, h * 0.075), 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  drawHeadgear(ctx, x, baseY - h * 0.02, h, rgb, era);
};

export const drawArmyTokenCanvas = ({
  rgb = ARMY_FALLBACK_COLOR,
  routed = false,
  era = 1,
} = {}) => {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = TOKEN_CANVAS;
  canvas.height = TOKEN_CANVAS;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.clearRect(0, 0, TOKEN_CANVAS, TOKEN_CANVAS);

  // Everything below is authored in the 128-unit art space; the scale makes
  // the same shapes render at 256 px with finer edges.
  ctx.save();
  ctx.scale(TOKEN_SCALE, TOKEN_SCALE);
  ctx.lineJoin = "round";
  ctx.save();
  // A routed stack is tilted, as if falling back out of line.
  if (routed) {
    ctx.translate(CENTER, 72);
    ctx.rotate(-0.12);
    ctx.translate(-CENTER, -72);
  }
  const parsed = parseColorToRgb(rgb);
  const [red, green, blue] = parsed || [192, 57, 43];
  const shade = (factor) => `rgb(${Math.round(red * factor)}, ${Math.round(green * factor)}, ${Math.round(blue * factor)})`;
  // Counter geometry in the 128-unit art space: three flat counters stacked
  // up and to the left, the front counter in the nation's colour.
  const w = 62;
  const h = 56;
  const frontX = CENTER - w / 2 + 7;
  const frontY = 54;
  // A soft shadow on the ground under the whole stack.
  ctx.fillStyle = "rgba(5, 8, 12, 0.28)";
  ctx.beginPath();
  ctx.ellipse(CENTER + 2, 113, 44, 9, 0, 0, Math.PI * 2);
  ctx.fill();
  // A small flag on a pole behind the stack, at the right.
  const poleX = 100;
  ctx.lineCap = "round";
  ctx.strokeStyle = "#05080c";
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.moveTo(poleX, 20);
  ctx.lineTo(poleX, 74);
  ctx.stroke();
  ctx.strokeStyle = "#f2dfc4";
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(poleX, 21);
  ctx.lineTo(poleX, 73);
  ctx.stroke();
  ctx.fillStyle = shade(0.82);
  ctx.strokeStyle = "#05080c";
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(poleX, 21);
  ctx.lineTo(poleX + 19, 25);
  ctx.lineTo(poleX, 35);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "rgba(247, 246, 240, 0.9)";
  ctx.beginPath();
  ctx.arc(poleX + 7, 27, 2.2, 0, Math.PI * 2);
  ctx.fill();
  // Two back counters, darker for depth, then the front one.
  const layers = [
    { dx: -10, dy: -10, fill: shade(0.62) },
    { dx: -5, dy: -5, fill: shade(0.8) },
    { dx: 0, dy: 0, fill: `rgb(${red}, ${green}, ${blue})` },
  ];
  for (const layer of layers) {
    const x = frontX + layer.dx;
    const y = frontY + layer.dy;
    // The shadow each counter casts on the one below it.
    if (layer.dx || layer.dy) {
      ctx.fillStyle = "rgba(5, 8, 12, 0.22)";
      roundRectPath(ctx, x + 2, y + 3, w, h, 9);
      ctx.fill();
    }
    ctx.fillStyle = layer.fill;
    roundRectPath(ctx, x, y, w, h, 9);
    ctx.fill();
    ctx.strokeStyle = "#05080c";
    ctx.lineWidth = 2.4;
    ctx.stroke();
    // A thin pale top edge on each counter lifts the stack off dark ground.
    ctx.strokeStyle = "rgba(247, 246, 240, 0.35)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x + 7, y + 2.6);
    ctx.lineTo(x + w - 7, y + 2.6);
    ctx.stroke();
  }
  // The front counter's face: a pale frame and a simple foot mark (a bar over
  // a chevron) so the counter reads as a unit.
  ctx.strokeStyle = "rgba(247, 246, 240, 0.85)";
  ctx.lineWidth = 1.6;
  roundRectPath(ctx, frontX + 5, frontY + 5, w - 10, h - 10, 6);
  ctx.stroke();
  ctx.fillStyle = "rgba(247, 246, 240, 0.92)";
  ctx.fillRect(frontX + w / 2 - 11, frontY + 20, 22, 4);
  ctx.strokeStyle = "rgba(247, 246, 240, 0.92)";
  ctx.lineWidth = 3.2;
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(frontX + w / 2 - 9, frontY + 31);
  ctx.lineTo(frontX + w / 2, frontY + 39);
  ctx.lineTo(frontX + w / 2 + 9, frontY + 31);
  ctx.stroke();
  // A pale rivet in the corner, like a real counter.
  ctx.fillStyle = "rgba(247, 246, 240, 0.8)";
  ctx.beginPath();
  ctx.arc(frontX + w - 12, frontY + h - 12, 2.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // A routed army's dashed ring: a light dash over a dark stroke so it shows
  // on any ground.
  if (routed) {
    const ring = (color, width) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.setLineDash([7, 5]);
      ctx.beginPath();
      ctx.ellipse(CENTER, 72, 55, 48, 0, 0, Math.PI * 2);
      ctx.stroke();
    };
    ring("rgba(5, 8, 12, 0.9)", 5.6);
    ring("#f7f6f0", 2.6);
    ctx.setLineDash([]);
  }
  ctx.restore();
  return canvas;
};

// The token as ImageData, which is what map.addImage takes here.
export const drawArmyToken = (options = {}) => {
  const canvas = drawArmyTokenCanvas(options);
  const ctx = canvas?.getContext?.("2d");
  return ctx ? ctx.getImageData(0, 0, canvas.width, canvas.height) : null;
};

// The token as a PNG data URL, for the clash animation's own <img>.
export const armyTokenDataUrl = (options = {}) => drawArmyTokenCanvas(options)?.toDataURL?.("image/png") ?? "";

// The colours of a name plate for an owner colour: the fill itself and the ink
// that reads on it (dark on a light fill, pale on a dark one), or null for a
// colour that cannot be read. Accepts #rgb, #rrggbb, rgb() and rgba(), which
// is what ownerDisplayCss and the palette return.
export const armyPlateColors = (rgb = "") => {
  const parsed = parseColorToRgb(rgb);
  if (!parsed) return null;
  const [r, g, b] = parsed;
  const light = 0.299 * r + 0.587 * g + 0.114 * b > 150;
  return {
    fill: `rgb(${r}, ${g}, ${b})`,
    ink: light ? "#0b0f14" : "#f7f6f0",
    light,
  };
};

// A name plate: the army's name on a rounded pill in the colour of the
// country that owns the army. The text is dark on a light colour and light on
// a dark one, so it always reads. The image is as wide as the name needs;
// drawn at 2x, so 34 canvas px is a 17 CSS px plate.
export const ARMY_NAME_FONT_PX = 20;
export const drawArmyNamePlate = (name, rgb = "") => {
  if (typeof document === "undefined") return null;
  const label = String(name ?? "Army").replace(/\s+/g, " ").trim().slice(0, 60) || "Army";
  const font = `600 ${ARMY_NAME_FONT_PX}px 'Open Sans', Arial, sans-serif`;
  const canvas = document.createElement("canvas");
  let ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.font = font;
  const width = Math.max(44, Math.ceil(ctx.measureText(label).width) + 28);
  const height = 34;
  canvas.width = width;
  canvas.height = height;
  ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.font = font;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const plate = armyPlateColors(rgb);
  const fill = plate?.fill ?? "rgba(5, 8, 12, 0.88)";
  const ink = plate?.ink ?? "#f7f6f0";
  // A dark outer edge so the plate reads on light ground, then the owner's
  // colour, then a thin contrasting inner rim (pale on a dark colour, dark on
  // a light one) so the plate reads on dark ground too. Flat colours only.
  roundRectPath(ctx, 1.5, 1.5, width - 3, height - 3, 11);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = "rgba(5, 8, 12, 0.85)";
  ctx.stroke();
  roundRectPath(ctx, 2.6, 2.6, width - 5.2, height - 5.2, 9.6);
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = plate ? (plate.light ? "rgba(5, 8, 12, 0.5)" : "rgba(247, 246, 240, 0.62)") : "rgba(255, 255, 255, 0.42)";
  ctx.stroke();
  ctx.fillStyle = ink;
  ctx.fillText(label, width / 2, height / 2 + 1);
  return ctx.getImageData(0, 0, width, height);
};

export const armyNameIconId = (name, rgb = "") => `army-name-${hashOf(String(name ?? "Army")).slice(0, 6)}-${String(name ?? "Army").length}${rgb ? `-${hashOf(String(rgb)).slice(0, 4)}` : ""}`;

// A small Napoleonic field gun for the battle animation: a long slender brass
// barrel on a wooden trail, a carriage cheek in the nation's colour and one
// big spoked wheel. It sits behind the army line and fires at the enemy. The
// barrel points to the right in the picture; the animation turns the picture
// to face the enemy. Flat shapes, no gradients.
export const drawCannonCanvas = ({ rgb = ARMY_FALLBACK_COLOR } = {}) => {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = 96;
  canvas.height = 72;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.clearRect(0, 0, 96, 72);
  const outline = "#05080c";
  const brass = "#b08d57";
  const brassLight = "#d9bd85";

  // A soft shadow under the piece.
  ctx.fillStyle = "rgba(5, 8, 12, 0.2)";
  ctx.beginPath();
  ctx.ellipse(46, 65, 33, 4.6, 0, 0, Math.PI * 2);
  ctx.fill();

  // The trail beam, sloping from the wheel down to an iron shoe on the ground.
  ctx.lineCap = "round";
  ctx.strokeStyle = outline;
  ctx.lineWidth = 8.6;
  ctx.beginPath();
  ctx.moveTo(39, 49);
  ctx.lineTo(12, 62);
  ctx.stroke();
  ctx.strokeStyle = "#6b4a2e";
  ctx.lineWidth = 4.8;
  ctx.beginPath();
  ctx.moveTo(39, 49);
  ctx.lineTo(13, 61.6);
  ctx.stroke();
  // The iron shoe at the trail end.
  ctx.strokeStyle = outline;
  ctx.lineWidth = 5.6;
  ctx.beginPath();
  ctx.moveTo(12.4, 62);
  ctx.lineTo(8.6, 63.4);
  ctx.stroke();
  ctx.strokeStyle = "#9aa3ad";
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(12.4, 62);
  ctx.lineTo(9.4, 63.2);
  ctx.stroke();

  // The carriage cheek in the nation's colour: a low wedge on the trail.
  ctx.fillStyle = outline;
  ctx.beginPath();
  ctx.moveTo(27, 53);
  ctx.lineTo(44, 32);
  ctx.lineTo(58, 36);
  ctx.lineTo(54, 51);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = rgb;
  ctx.beginPath();
  ctx.moveTo(30.5, 51);
  ctx.lineTo(44.5, 35);
  ctx.lineTo(55, 38);
  ctx.lineTo(52, 49.5);
  ctx.closePath();
  ctx.fill();

  // The barrel: long, slender and brass, tipped a little up at the muzzle.
  ctx.strokeStyle = outline;
  ctx.lineWidth = 9.6;
  ctx.beginPath();
  ctx.moveTo(44, 37);
  ctx.lineTo(82, 27);
  ctx.stroke();
  ctx.strokeStyle = brass;
  ctx.lineWidth = 5.4;
  ctx.beginPath();
  ctx.moveTo(44, 37);
  ctx.lineTo(82, 27);
  ctx.stroke();
  ctx.strokeStyle = brassLight;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(47.5, 33.4);
  ctx.lineTo(78.5, 24.9);
  ctx.stroke();
  // The muzzle swell and the dark bore.
  ctx.fillStyle = outline;
  ctx.beginPath();
  ctx.arc(84, 26.4, 5.7, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = brass;
  ctx.beginPath();
  ctx.arc(84, 26.4, 3.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#1f2937";
  ctx.beginPath();
  ctx.arc(85, 26.2, 2, 0, Math.PI * 2);
  ctx.fill();
  // The breech ring at the other end of the barrel.
  ctx.fillStyle = outline;
  ctx.beginPath();
  ctx.arc(44, 37, 5.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = brass;
  ctx.beginPath();
  ctx.arc(44, 37, 3.2, 0, Math.PI * 2);
  ctx.fill();

  // One big spoked wheel in front: iron tyre, wooden felloes, pale spokes,
  // a thin band in the nation's colour and a brass hub.
  const wx = 43;
  const wy = 52;
  const wr = 16;
  ctx.fillStyle = outline;
  ctx.beginPath();
  ctx.arc(wx, wy, wr + 2.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#4b5563";
  ctx.beginPath();
  ctx.arc(wx, wy, wr, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#6b4a2e";
  ctx.beginPath();
  ctx.arc(wx, wy, wr - 3.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = rgb;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(wx, wy, wr - 1.4, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = "rgba(247, 246, 240, 0.75)";
  ctx.lineWidth = 1.4;
  for (let index = 0; index < 10; index += 1) {
    const angle = (index / 10) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(wx + Math.cos(angle) * 3.4, wy + Math.sin(angle) * 3.4);
    ctx.lineTo(wx + Math.cos(angle) * (wr - 4), wy + Math.sin(angle) * (wr - 4));
    ctx.stroke();
  }
  ctx.fillStyle = outline;
  ctx.beginPath();
  ctx.arc(wx, wy, 4.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = brassLight;
  ctx.beginPath();
  ctx.arc(wx, wy, 2.2, 0, Math.PI * 2);
  ctx.fill();
  return canvas;
};

export const armyCannonDataUrl = (options = {}) => drawCannonCanvas(options)?.toDataURL?.("image/png") ?? "";

// A catapult for battles before 1500: it sits behind the line and lobs stones
// at the enemy. The arm points to the right in the picture; the animation
// mirrors and turns it to face the enemy. Flat shapes, no gradients.
export const drawCatapultCanvas = ({ rgb = ARMY_FALLBACK_COLOR } = {}) => {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = 96;
  canvas.height = 72;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.clearRect(0, 0, 96, 72);
  const outline = "#05080c";
  // The wooden base beam.
  ctx.fillStyle = outline;
  ctx.beginPath();
  ctx.moveTo(10, 62);
  ctx.lineTo(20, 48);
  ctx.lineTo(68, 48);
  ctx.lineTo(64, 62);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "#5a4630";
  ctx.beginPath();
  ctx.moveTo(16, 59);
  ctx.lineTo(23, 51);
  ctx.lineTo(64, 51);
  ctx.lineTo(61, 59);
  ctx.closePath();
  ctx.fill();
  // A painted band in the nation's colour along the beam.
  ctx.fillStyle = rgb;
  ctx.fillRect(27, 53, 29, 4);
  // The upright frame.
  ctx.lineCap = "round";
  ctx.strokeStyle = outline;
  ctx.lineWidth = 9;
  ctx.beginPath();
  ctx.moveTo(40, 54);
  ctx.lineTo(38, 24);
  ctx.stroke();
  ctx.strokeStyle = "#6b4a2e";
  ctx.lineWidth = 5.5;
  ctx.beginPath();
  ctx.moveTo(40, 54);
  ctx.lineTo(38, 24);
  ctx.stroke();
  // A cross-brace to the rear.
  ctx.strokeStyle = outline;
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(38, 42);
  ctx.lineTo(24, 52);
  ctx.stroke();
  ctx.strokeStyle = "#6b4a2e";
  ctx.lineWidth = 3.6;
  ctx.beginPath();
  ctx.moveTo(38, 42);
  ctx.lineTo(24, 52);
  ctx.stroke();
  // The throwing arm, cocked up toward the enemy with a stone in its cup.
  ctx.strokeStyle = outline;
  ctx.lineWidth = 11;
  ctx.beginPath();
  ctx.moveTo(40, 42);
  ctx.lineTo(76, 20);
  ctx.stroke();
  ctx.strokeStyle = "#7a5533";
  ctx.lineWidth = 6.5;
  ctx.beginPath();
  ctx.moveTo(40, 42);
  ctx.lineTo(76, 20);
  ctx.stroke();
  // The cup and the stone.
  ctx.fillStyle = outline;
  ctx.beginPath();
  ctx.arc(80, 18, 10.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#6b4a2e";
  ctx.beginPath();
  ctx.arc(80, 18, 7.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#9ca3af";
  ctx.strokeStyle = outline;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(80, 18, 5.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  // The rope from the arm to the frame.
  ctx.strokeStyle = "rgba(247, 246, 240, 0.55)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(56, 32);
  ctx.lineTo(42, 52);
  ctx.stroke();
  // The rope bundle at the pivot, banded in the nation's colour.
  ctx.fillStyle = outline;
  ctx.beginPath();
  ctx.arc(40, 42, 8.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = rgb;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(40, 42, 5.2, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = "#e9eef2";
  ctx.beginPath();
  ctx.arc(40, 42, 2.6, 0, Math.PI * 2);
  ctx.fill();
  // Two small wheels.
  for (const cx of [24, 56]) {
    ctx.fillStyle = outline;
    ctx.beginPath();
    ctx.arc(cx, 57, 9.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#6b4a2e";
    ctx.beginPath();
    ctx.arc(cx, 57, 6.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#e9eef2";
    ctx.beginPath();
    ctx.arc(cx, 57, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }
  return canvas;
};

export const armyCatapultDataUrl = (options = {}) => drawCatapultCanvas(options)?.toDataURL?.("image/png") ?? "";

// ---- the other battlefield pieces each age puts on the field ---------------------
// Every picture is 96 by 72 and points right, as the cannon and catapult do:
// the battle view turns and mirrors it to face the enemy. Flat shapes, no
// gradients, with a band or cheek in the nation's colour so a side's pieces
// read as its own. See runtime/armyFxScene.js for where each age uses them.

const pieceCanvas = (draw) => {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = 96;
  canvas.height = 72;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.clearRect(0, 0, 96, 72);
  draw(ctx);
  return canvas;
};
const pieceUrl = (canvas) => canvas?.toDataURL?.("image/png") ?? "";
const PIECE_OUTLINE = "#05080c";
const PIECE_WOOD = "#6b4a2e";
const PIECE_STEEL = "#4b5563";
const PIECE_LIGHT_STEEL = "#9aa3ad";

// A ballista before 1500: a low wooden frame on small wheels, bow arms drawn
// back with a bolt lying along the stock, its tip toward the enemy.
export const drawBallistaCanvas = ({ rgb = ARMY_FALLBACK_COLOR } = {}) => pieceCanvas((ctx) => {
  const outline = PIECE_OUTLINE;
  // Ground shadow.
  ctx.fillStyle = "rgba(5, 8, 12, 0.2)";
  ctx.beginPath();
  ctx.ellipse(46, 65, 30, 4, 0, 0, Math.PI * 2);
  ctx.fill();
  // The base beam.
  ctx.strokeStyle = outline;
  ctx.lineWidth = 9;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(16, 58);
  ctx.lineTo(74, 58);
  ctx.stroke();
  ctx.strokeStyle = PIECE_WOOD;
  ctx.lineWidth = 5.4;
  ctx.beginPath();
  ctx.moveTo(16, 58);
  ctx.lineTo(74, 58);
  ctx.stroke();
  // Painted band in the nation's colour.
  ctx.fillStyle = rgb;
  ctx.fillRect(34, 55.6, 20, 4.8);
  // The stock rising toward the muzzle and the bolt on it.
  ctx.strokeStyle = outline;
  ctx.lineWidth = 7.4;
  ctx.beginPath();
  ctx.moveTo(30, 46);
  ctx.lineTo(82, 36);
  ctx.stroke();
  ctx.strokeStyle = "#5a4630";
  ctx.lineWidth = 4.2;
  ctx.beginPath();
  ctx.moveTo(30, 46);
  ctx.lineTo(82, 36);
  ctx.stroke();
  ctx.strokeStyle = "#e9eef2";
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(44, 43);
  ctx.lineTo(88, 34.6);
  ctx.stroke();
  // The bow arms and their string, swept back.
  ctx.strokeStyle = outline;
  ctx.lineWidth = 7;
  for (const sign of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(62, 36);
    ctx.quadraticCurveTo(56, 36 + sign * 14, 44, 36 + sign * 20);
    ctx.stroke();
  }
  ctx.strokeStyle = "#7a5533";
  ctx.lineWidth = 3.6;
  for (const sign of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(62, 36);
    ctx.quadraticCurveTo(56, 36 + sign * 14, 44, 36 + sign * 20);
    ctx.stroke();
  }
  ctx.strokeStyle = "rgba(247, 246, 240, 0.7)";
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(45, 18);
  ctx.lineTo(46, 52);
  ctx.stroke();
  // Two small wheels.
  for (const cx of [24, 62]) {
    ctx.fillStyle = outline;
    ctx.beginPath();
    ctx.arc(cx, 58, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = PIECE_WOOD;
    ctx.beginPath();
    ctx.arc(cx, 58, 5.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#e9eef2";
    ctx.beginPath();
    ctx.arc(cx, 58, 1.9, 0, Math.PI * 2);
    ctx.fill();
  }
});
export const armyBallistaDataUrl = (options = {}) => pieceUrl(drawBallistaCanvas(options));

// A falconet from 1500 to 1849: a light muzzle-loading gun, smaller and lower
// than the cannon, on a short trail with one small wheel.
export const drawFalconetCanvas = ({ rgb = ARMY_FALLBACK_COLOR } = {}) => pieceCanvas((ctx) => {
  const outline = PIECE_OUTLINE;
  ctx.fillStyle = "rgba(5, 8, 12, 0.2)";
  ctx.beginPath();
  ctx.ellipse(46, 64, 27, 3.8, 0, 0, Math.PI * 2);
  ctx.fill();
  // The short trail.
  ctx.lineCap = "round";
  ctx.strokeStyle = outline;
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(42, 52);
  ctx.lineTo(18, 62);
  ctx.stroke();
  ctx.strokeStyle = PIECE_WOOD;
  ctx.lineWidth = 3.8;
  ctx.beginPath();
  ctx.moveTo(42, 52);
  ctx.lineTo(19, 61.6);
  ctx.stroke();
  // The carriage cheek in the nation's colour.
  ctx.fillStyle = outline;
  ctx.beginPath();
  ctx.moveTo(32, 52);
  ctx.lineTo(46, 38);
  ctx.lineTo(58, 41);
  ctx.lineTo(55, 52);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = rgb;
  ctx.beginPath();
  ctx.moveTo(35, 50);
  ctx.lineTo(46.5, 40.5);
  ctx.lineTo(55.5, 42.6);
  ctx.lineTo(53, 50.2);
  ctx.closePath();
  ctx.fill();
  // The slender barrel, tipped up a little.
  ctx.strokeStyle = outline;
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.moveTo(46, 41);
  ctx.lineTo(80, 33);
  ctx.stroke();
  ctx.strokeStyle = "#b08d57";
  ctx.lineWidth = 4.4;
  ctx.beginPath();
  ctx.moveTo(46, 41);
  ctx.lineTo(80, 33);
  ctx.stroke();
  ctx.fillStyle = outline;
  ctx.beginPath();
  ctx.arc(83, 32.4, 4.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#1f2937";
  ctx.beginPath();
  ctx.arc(83.6, 32.2, 2, 0, Math.PI * 2);
  ctx.fill();
  // One small spoked wheel.
  const wx = 44;
  const wy = 53;
  const wr = 11.5;
  ctx.fillStyle = outline;
  ctx.beginPath();
  ctx.arc(wx, wy, wr + 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = PIECE_WOOD;
  ctx.beginPath();
  ctx.arc(wx, wy, wr, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(247, 246, 240, 0.75)";
  ctx.lineWidth = 1.3;
  for (let index = 0; index < 8; index += 1) {
    const angle = (index / 8) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(wx + Math.cos(angle) * 2.6, wy + Math.sin(angle) * 2.6);
    ctx.lineTo(wx + Math.cos(angle) * (wr - 2.4), wy + Math.sin(angle) * (wr - 2.4));
    ctx.stroke();
  }
  ctx.fillStyle = outline;
  ctx.beginPath();
  ctx.arc(wx, wy, 3.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#d9bd85";
  ctx.beginPath();
  ctx.arc(wx, wy, 1.7, 0, Math.PI * 2);
  ctx.fill();
});
export const armyFalconetDataUrl = (options = {}) => pieceUrl(drawFalconetCanvas(options));

// A rifled field gun from 1850 to 1944: a long steel barrel on a carriage
// with two tall spoked wheels, a low gun shield in the nation's colour.
export const drawRifleGunCanvas = ({ rgb = ARMY_FALLBACK_COLOR } = {}) => pieceCanvas((ctx) => {
  const outline = PIECE_OUTLINE;
  ctx.fillStyle = "rgba(5, 8, 12, 0.2)";
  ctx.beginPath();
  ctx.ellipse(48, 65, 31, 4, 0, 0, Math.PI * 2);
  ctx.fill();
  // The split trail behind.
  ctx.lineCap = "round";
  ctx.strokeStyle = outline;
  ctx.lineWidth = 7.4;
  ctx.beginPath();
  ctx.moveTo(38, 50);
  ctx.lineTo(10, 62);
  ctx.stroke();
  ctx.strokeStyle = "#4f3a26";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(38, 50);
  ctx.lineTo(11, 61.6);
  ctx.stroke();
  // The low shield plate in the nation's colour.
  ctx.fillStyle = outline;
  ctx.beginPath();
  ctx.moveTo(46, 22);
  ctx.lineTo(64, 24);
  ctx.lineTo(58, 50);
  ctx.lineTo(42, 50);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = rgb;
  ctx.beginPath();
  ctx.moveTo(48.5, 25);
  ctx.lineTo(61.5, 26.6);
  ctx.lineTo(56.6, 47.6);
  ctx.lineTo(44.6, 47.6);
  ctx.closePath();
  ctx.fill();
  // The long steel barrel.
  ctx.strokeStyle = outline;
  ctx.lineWidth = 7.6;
  ctx.beginPath();
  ctx.moveTo(38, 38);
  ctx.lineTo(86, 24);
  ctx.stroke();
  ctx.strokeStyle = PIECE_STEEL;
  ctx.lineWidth = 4.2;
  ctx.beginPath();
  ctx.moveTo(38, 38);
  ctx.lineTo(86, 24);
  ctx.stroke();
  ctx.strokeStyle = PIECE_LIGHT_STEEL;
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(42, 35.2);
  ctx.lineTo(83, 22);
  ctx.stroke();
  // Recoil cylinder under the barrel.
  ctx.strokeStyle = outline;
  ctx.lineWidth = 4.4;
  ctx.beginPath();
  ctx.moveTo(46, 43);
  ctx.lineTo(64, 38);
  ctx.stroke();
  ctx.fillStyle = outline;
  ctx.beginPath();
  ctx.arc(88, 23.4, 4.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#1f2937";
  ctx.beginPath();
  ctx.arc(88.4, 23.2, 1.9, 0, Math.PI * 2);
  ctx.fill();
  // Two tall spoked wheels.
  for (const wx of [36, 56]) {
    const wy = 52;
    const wr = 12.5;
    ctx.fillStyle = outline;
    ctx.beginPath();
    ctx.arc(wx, wy, wr + 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#3f3a33";
    ctx.beginPath();
    ctx.arc(wx, wy, wr, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = PIECE_WOOD;
    ctx.beginPath();
    ctx.arc(wx, wy, wr - 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(247, 246, 240, 0.78)";
    ctx.lineWidth = 1.3;
    for (let index = 0; index < 10; index += 1) {
      const angle = (index / 10) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(wx + Math.cos(angle) * 2.6, wy + Math.sin(angle) * 2.6);
      ctx.lineTo(wx + Math.cos(angle) * (wr - 3.2), wy + Math.sin(angle) * (wr - 3.2));
      ctx.stroke();
    }
    ctx.fillStyle = outline;
    ctx.beginPath();
    ctx.arc(wx, wy, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = PIECE_LIGHT_STEEL;
    ctx.beginPath();
    ctx.arc(wx, wy, 1.6, 0, Math.PI * 2);
    ctx.fill();
  }
});
export const armyRifleGunDataUrl = (options = {}) => pieceUrl(drawRifleGunCanvas(options));

// A machine-gun nest from 1850 to 1944: a water-cooled gun on a low tripod
// behind a sandbag, with an ammunition box in the nation's colour.
export const drawMachineGunCanvas = ({ rgb = ARMY_FALLBACK_COLOR } = {}) => pieceCanvas((ctx) => {
  const outline = PIECE_OUTLINE;
  // Sandbags along the ground.
  for (const [x, y, w] of [[16, 58, 26], [38, 61, 30], [62, 58, 22]]) {
    ctx.fillStyle = outline;
    ctx.beginPath();
    if (typeof ctx.roundRect === "function") ctx.roundRect(x - 2, y - 8, w + 4, 14, 6);
    else ctx.rect(x - 2, y - 8, w + 4, 14);
    ctx.fill();
    ctx.fillStyle = "#b09a78";
    ctx.beginPath();
    if (typeof ctx.roundRect === "function") ctx.roundRect(x, y - 6, w, 10, 5);
    else ctx.rect(x, y - 6, w, 10);
    ctx.fill();
  }
  // The tripod.
  ctx.lineCap = "round";
  ctx.strokeStyle = outline;
  ctx.lineWidth = 5.4;
  for (const [x2, y2] of [[24, 57], [52, 57], [40, 58]]) {
    ctx.beginPath();
    ctx.moveTo(44, 38);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  ctx.strokeStyle = PIECE_STEEL;
  ctx.lineWidth = 2.6;
  for (const [x2, y2] of [[24, 57], [52, 57], [40, 58]]) {
    ctx.beginPath();
    ctx.moveTo(44, 38);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  // The thick cooling jacket and the barrel.
  ctx.strokeStyle = outline;
  ctx.lineWidth = 9.6;
  ctx.beginPath();
  ctx.moveTo(44, 31);
  ctx.lineTo(66, 29);
  ctx.stroke();
  ctx.strokeStyle = PIECE_STEEL;
  ctx.lineWidth = 5.6;
  ctx.beginPath();
  ctx.moveTo(44, 31);
  ctx.lineTo(66, 29);
  ctx.stroke();
  ctx.strokeStyle = outline;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(66, 29);
  ctx.lineTo(84, 30);
  ctx.stroke();
  ctx.strokeStyle = PIECE_LIGHT_STEEL;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(66, 29);
  ctx.lineTo(84, 30);
  ctx.stroke();
  // The ammunition box beside the breech.
  ctx.fillStyle = outline;
  ctx.fillRect(20, 41, 15, 12);
  ctx.fillStyle = rgb;
  ctx.fillRect(22, 43, 11, 8);
  ctx.fillStyle = "rgba(5, 8, 12, 0.35)";
  ctx.fillRect(22, 46.4, 11, 1.4);
});
export const armyMachineGunDataUrl = (options = {}) => pieceUrl(drawMachineGunCanvas(options));

// A howitzer from 1945: a short, thick, low gun on small wheels with a split
// trail, its shield in the nation's colour. Smaller and lower than the cannon.
export const drawHowitzerCanvas = ({ rgb = ARMY_FALLBACK_COLOR } = {}) => pieceCanvas((ctx) => {
  const outline = PIECE_OUTLINE;
  ctx.fillStyle = "rgba(5, 8, 12, 0.22)";
  ctx.beginPath();
  ctx.ellipse(46, 64, 31, 4.2, 0, 0, Math.PI * 2);
  ctx.fill();
  // The split trail legs.
  ctx.lineCap = "round";
  ctx.strokeStyle = outline;
  ctx.lineWidth = 7.8;
  for (const [x2, y2] of [[10, 63], [17, 58]]) {
    ctx.beginPath();
    ctx.moveTo(40, 51);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  ctx.strokeStyle = "#4f5d3a";
  ctx.lineWidth = 4.2;
  for (const [x2, y2] of [[11, 62.6], [18, 57.8]]) {
    ctx.beginPath();
    ctx.moveTo(40, 51);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  // The low shield plate.
  ctx.fillStyle = outline;
  ctx.beginPath();
  ctx.moveTo(48, 31);
  ctx.lineTo(64, 33);
  ctx.lineTo(60, 52);
  ctx.lineTo(44, 52);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = rgb;
  ctx.beginPath();
  ctx.moveTo(50.4, 33.6);
  ctx.lineTo(61.6, 35);
  ctx.lineTo(58.4, 49.8);
  ctx.lineTo(46.4, 49.8);
  ctx.closePath();
  ctx.fill();
  // The thick short barrel.
  ctx.strokeStyle = outline;
  ctx.lineWidth = 11;
  ctx.beginPath();
  ctx.moveTo(42, 41);
  ctx.lineTo(78, 34);
  ctx.stroke();
  ctx.strokeStyle = "#56633f";
  ctx.lineWidth = 6.6;
  ctx.beginPath();
  ctx.moveTo(42, 41);
  ctx.lineTo(78, 34);
  ctx.stroke();
  ctx.strokeStyle = "rgba(247, 246, 240, 0.35)";
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(46, 38);
  ctx.lineTo(75, 32.2);
  ctx.stroke();
  // The muzzle brake.
  ctx.fillStyle = outline;
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") ctx.roundRect(76, 26, 12, 14, 3);
  else ctx.rect(76, 26, 12, 14);
  ctx.fill();
  ctx.fillStyle = "#1f2937";
  ctx.fillRect(80.5, 29, 4, 8);
  // Two low wheels.
  for (const [wx, wy, wr] of [[34, 53, 11], [54, 54, 11]]) {
    ctx.fillStyle = outline;
    ctx.beginPath();
    ctx.arc(wx, wy, wr + 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#2f2f2a";
    ctx.beginPath();
    ctx.arc(wx, wy, wr, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = PIECE_STEEL;
    ctx.beginPath();
    ctx.arc(wx, wy, wr - 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = outline;
    ctx.beginPath();
    ctx.arc(wx, wy, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = PIECE_LIGHT_STEEL;
    ctx.beginPath();
    ctx.arc(wx, wy, 1.5, 0, Math.PI * 2);
    ctx.fill();
  }
});
export const armyHowitzerDataUrl = (options = {}) => pieceUrl(drawHowitzerCanvas(options));

// A mortar from 1945: a short tube on a baseplate, pointing high toward the
// enemy, braced by a bipod with a sight in the nation's colour.
export const drawMortarCanvas = ({ rgb = ARMY_FALLBACK_COLOR } = {}) => pieceCanvas((ctx) => {
  const outline = PIECE_OUTLINE;
  // The baseplate on the ground.
  ctx.fillStyle = outline;
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") ctx.roundRect(24, 56, 40, 10, 4);
  else ctx.rect(24, 56, 40, 10);
  ctx.fill();
  ctx.fillStyle = PIECE_STEEL;
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") ctx.roundRect(26, 58, 36, 6, 3);
  else ctx.rect(26, 58, 36, 6);
  ctx.fill();
  // The bipod legs.
  ctx.lineCap = "round";
  ctx.strokeStyle = outline;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(54, 44);
  ctx.lineTo(38, 59);
  ctx.moveTo(55, 44);
  ctx.lineTo(56, 58);
  ctx.stroke();
  ctx.strokeStyle = PIECE_STEEL;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(54, 44);
  ctx.lineTo(38, 59);
  ctx.moveTo(55, 44);
  ctx.lineTo(56, 58);
  ctx.stroke();
  // The tube, leaning up toward the enemy.
  ctx.strokeStyle = outline;
  ctx.lineWidth = 12;
  ctx.beginPath();
  ctx.moveTo(44, 56);
  ctx.lineTo(70, 27);
  ctx.stroke();
  ctx.strokeStyle = "#3c4a3a";
  ctx.lineWidth = 7.4;
  ctx.beginPath();
  ctx.moveTo(44, 56);
  ctx.lineTo(70, 27);
  ctx.stroke();
  ctx.strokeStyle = "rgba(247, 246, 240, 0.3)";
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(46.4, 51);
  ctx.lineTo(68.6, 25.6);
  ctx.stroke();
  // The dark bore at the muzzle.
  ctx.fillStyle = "#1f2937";
  ctx.beginPath();
  ctx.ellipse(72.4, 24.6, 5.6, 3.4, -0.85, 0, Math.PI * 2);
  ctx.fill();
  // A band in the nation's colour on the tube.
  ctx.strokeStyle = rgb;
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(51.5, 47.6);
  ctx.lineTo(58.5, 39.6);
  ctx.stroke();
  // The sight on the bipod.
  ctx.fillStyle = outline;
  ctx.fillRect(44, 36, 7, 9);
  ctx.fillStyle = "#e9eef2";
  ctx.fillRect(45.6, 37.6, 3.8, 4);
});
export const armyMortarDataUrl = (options = {}) => pieceUrl(drawMortarCanvas(options));

// A truck from 1945: a canvas-backed lorry with a cab, parked behind the guns,
// a stripe in the nation's colour along its side.
export const drawTruckCanvas = ({ rgb = ARMY_FALLBACK_COLOR } = {}) => pieceCanvas((ctx) => {
  const outline = PIECE_OUTLINE;
  ctx.fillStyle = "rgba(5, 8, 12, 0.2)";
  ctx.beginPath();
  ctx.ellipse(48, 65, 34, 4, 0, 0, Math.PI * 2);
  ctx.fill();
  // The load bed and its canvas cover.
  ctx.fillStyle = outline;
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") ctx.roundRect(12, 24, 52, 32, 5);
  else ctx.rect(12, 24, 52, 32);
  ctx.fill();
  ctx.fillStyle = "#5c6640";
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") ctx.roundRect(14.5, 26.5, 47, 27, 3.4);
  else ctx.rect(14.5, 26.5, 47, 27);
  ctx.fill();
  // Frame ribs of the canvas cover.
  ctx.strokeStyle = "rgba(5, 8, 12, 0.35)";
  ctx.lineWidth = 1.6;
  for (const x of [24, 36, 48]) {
    ctx.beginPath();
    ctx.moveTo(x, 27.5);
    ctx.lineTo(x, 52.5);
    ctx.stroke();
  }
  // The stripe in the nation's colour.
  ctx.fillStyle = rgb;
  ctx.fillRect(15, 43.5, 46, 4.6);
  // The cab at the front.
  ctx.fillStyle = outline;
  ctx.beginPath();
  ctx.moveTo(62, 32);
  ctx.lineTo(80, 34);
  ctx.lineTo(84, 46);
  ctx.lineTo(84, 56);
  ctx.lineTo(62, 56);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "#5c6640";
  ctx.beginPath();
  ctx.moveTo(64, 34.5);
  ctx.lineTo(78.5, 36.2);
  ctx.lineTo(81.5, 46);
  ctx.lineTo(81.5, 53.6);
  ctx.lineTo(64, 53.6);
  ctx.closePath();
  ctx.fill();
  // The windscreen.
  ctx.fillStyle = "#b9c8d4";
  ctx.beginPath();
  ctx.moveTo(68, 37.5);
  ctx.lineTo(77, 38.6);
  ctx.lineTo(79, 44.5);
  ctx.lineTo(68, 44.5);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "rgba(5, 8, 12, 0.25)";
  ctx.fillRect(73.6, 38, 1.6, 6.4);
  // Two wheels.
  for (const [wx, wy, wr] of [[26, 55, 8.6], [70, 55, 8.6]]) {
    ctx.fillStyle = outline;
    ctx.beginPath();
    ctx.arc(wx, wy, wr + 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#2f2f2a";
    ctx.beginPath();
    ctx.arc(wx, wy, wr, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = PIECE_STEEL;
    ctx.beginPath();
    ctx.arc(wx, wy, wr - 3.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = PIECE_LIGHT_STEEL;
    ctx.beginPath();
    ctx.arc(wx, wy, 1.8, 0, Math.PI * 2);
    ctx.fill();
  }
});
export const armyTruckDataUrl = (options = {}) => pieceUrl(drawTruckCanvas(options));

// One picture for any piece the battle view asks for, by the name the scene
// plan gives it (runtime/armyFxScene.js BATTLE_FX_GUN_STYLES).
export const armyPieceDataUrl = (piece, options = {}) => {
  if (piece === "catapult") return armyCatapultDataUrl(options);
  if (piece === "cannon") return armyCannonDataUrl(options);
  if (piece === "ballista") return armyBallistaDataUrl(options);
  if (piece === "falconet") return armyFalconetDataUrl(options);
  if (piece === "rifle") return armyRifleGunDataUrl(options);
  if (piece === "machinegun") return armyMachineGunDataUrl(options);
  if (piece === "howitzer") return armyHowitzerDataUrl(options);
  if (piece === "mortar") return armyMortarDataUrl(options);
  if (piece === "truck") return armyTruckDataUrl(options);
  return "";
};

// The barbed head of an army's movement arrow, pointing north: a broad filled
// head with swept-back barbs and a hollow notch, inked like a stroke drawn on a
// commander's campaign map. It is wider than the old plain pointer so it reads
// at every zoom.
export const armyArrowIconId = (rgb) => `army-arrow-${slug(rgb)}`;

export const drawArrowHead = (rgb = "#ffffff") => {
  if (typeof document === "undefined") return null;
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.clearRect(0, 0, size, size);
  // The head, tip at the top and two swept barbs with a concave notch behind.
  const shape = () => {
    ctx.beginPath();
    ctx.moveTo(64, 4);
    ctx.quadraticCurveTo(73, 44, 118, 106);
    ctx.quadraticCurveTo(88, 94, 64, 82);
    ctx.quadraticCurveTo(40, 94, 10, 106);
    ctx.quadraticCurveTo(55, 44, 64, 4);
    ctx.closePath();
  };
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  // Dark ink edge under the fill, so the head reads on any ground.
  shape();
  ctx.strokeStyle = "rgba(5, 8, 12, 0.94)";
  ctx.lineWidth = 16;
  ctx.stroke();
  ctx.fillStyle = rgb;
  shape();
  ctx.fill();
  // A pale pen rim inside the ink edge, as a hand-drawn map stroke has.
  shape();
  ctx.strokeStyle = "rgba(247, 246, 240, 0.86)";
  ctx.lineWidth = 4;
  ctx.stroke();
  // A small darker wedge on the trailing notch for depth (flat fill, no gradient).
  ctx.fillStyle = "rgba(5, 8, 12, 0.2)";
  ctx.beginPath();
  ctx.moveTo(64, 82);
  ctx.quadraticCurveTo(76, 76, 100, 92);
  ctx.quadraticCurveTo(80, 80, 64, 72);
  ctx.closePath();
  ctx.fill();
  return ctx.getImageData(0, 0, size, size);
};

// Corner brackets round the selected army's counter.
export const drawArmySelected = () => {
  if (typeof document === "undefined") return null;
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.clearRect(0, 0, size, size);
  const half = 56;
  const arm = 18;
  const corner = (x, y, dx, dy) => {
    ctx.moveTo(x + dx * arm, y);
    ctx.lineTo(x, y);
    ctx.lineTo(x, y + dy * arm);
  };
  const c = size / 2;
  const drawAll = () => {
    ctx.beginPath();
    for (const [dx, dy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) corner(c + dx * half, c + dy * half, -dx, -dy);
    ctx.stroke();
  };
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = "rgba(5, 8, 12, 0.85)";
  ctx.lineWidth = 9;
  ctx.save();
  drawAll();
  ctx.restore();
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 3.6;
  drawAll();
  return ctx.getImageData(0, 0, size, size);
};

// The target cross over an enemy army within the selected army's reach.
export const drawArmyTarget = () => {
  if (typeof document === "undefined") return null;
  const size = 48;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.clearRect(0, 0, size, size);
  ctx.lineCap = "round";
  const cross = () => {
    ctx.beginPath();
    ctx.moveTo(15, 15);
    ctx.lineTo(33, 33);
    ctx.moveTo(33, 15);
    ctx.lineTo(15, 33);
    ctx.stroke();
  };
  ctx.strokeStyle = "rgba(5, 8, 12, 0.9)";
  ctx.lineWidth = 9.5;
  cross();
  ctx.strokeStyle = "#ef4444";
  ctx.lineWidth = 4.8;
  cross();
  return ctx.getImageData(0, 0, size, size);
};
