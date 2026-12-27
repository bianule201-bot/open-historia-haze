/*! Open Historia — drawing the army counters, arrows, pins and marks on the map © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Every picture the "army" war style draws on the map is made here with flat
// canvas shapes and opacity only (no gradients):
//
//   the army token   a 4 by 3 rank of 12 tiny soldiers, four across in three
//                    rows under a tall standard in the nation's colour; back
//                    rows are a little smaller for depth. It replaces the old
//                    square counter: no rounded block, no frame and no arm
//                    mark. The figures follow the game's era (eraOf):
//                      before 1500   spear with a pennon, round shield and
//                                    conical helm
//                      1500 to 1849  musket with a bayonet and a tricorn hat
//                      1850 to 1945  rifle and a tall shako with a plume
//                      from 1945     rifle and a steel helmet
//                    A routed army's rank is tilted with a dashed ring round it.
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
  const age = eraIndex(era);

  // Everything below is authored in the 128-unit art space; the scale makes
  // the same shapes render at 256 px with finer edges.
  ctx.save();
  ctx.scale(TOKEN_SCALE, TOKEN_SCALE);
  ctx.lineJoin = "round";
  ctx.save();
  // A routed rank is tilted, as if falling back out of line.
  if (routed) {
    ctx.translate(CENTER, 72);
    ctx.rotate(-0.12);
    ctx.translate(-CENTER, -72);
  }
  // A single soft shadow under the whole rank and its standard.
  ctx.fillStyle = "rgba(5, 8, 12, 0.2)";
  ctx.beginPath();
  ctx.ellipse(CENTER, 107, 44, 9.5, 0, 0, Math.PI * 2);
  ctx.fill();
  drawStandard(ctx, rgb, age);
  for (const row of SOLDIER_ROWS) {
    for (const column of SOLDIER_COLUMNS) {
      drawSoldier(ctx, CENTER + column * row.step, row.baseY, row.height, rgb, age);
    }
  }
  // A fine pale sheen along the front rank's shoulders, only readable at the
  // larger canvas: it lifts the rank off dark ground without adding a mark.
  ctx.save();
  ctx.strokeStyle = "rgba(247, 246, 240, 0.3)";
  ctx.lineWidth = 0.7;
  ctx.lineCap = "round";
  const front = SOLDIER_ROWS[2];
  for (const column of SOLDIER_COLUMNS) {
    const x = CENTER + column * front.step;
    const top = front.baseY - front.height * 0.72;
    const half = front.height * 0.24;
    ctx.beginPath();
    ctx.moveTo(x - half, top + 0.5);
    ctx.lineTo(x + half * 0.3, top - 0.2);
    ctx.stroke();
  }
  ctx.restore();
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
