/*! Open Historia — drawing the army counters, arrows, pins and marks on the map © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Every picture the "army" war style draws on the map is made here with flat
// canvas shapes and opacity only (no gradients):
//
//   the army token   one clean rounded counter (dark frame, white rim, nation
//                    colour) with an arm mark on its face (a crossed X for
//                    foot, one slash for horse, a dot for guns); a routed
//                    army's rim is dashed. No cards, ring or pennant.
//   its arrowhead    for the advance arrow;
//   its name plate   a dark rounded label under the token;
//   the marks        brackets round the selected army, and a target cross on
//                    an enemy army in its reach.
//
// Drawn at 2x (the map adds them with pixelRatio 2). Map/ArmyLayer.jsx adds
// them to the map's image atlas; Map/ArmyBattleFx.jsx draws the same token as
// an image for the clash animation.

export const ARMY_FALLBACK_COLOR = "#c0392b";
const TOKEN_CANVAS = 96; // 48 CSS px at icon-size 1 (the counter is centred on the place)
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

export const armyTokenIconId = ({ rgb, routed = false, arm = "infantry" } = {}) => (
  `army-token-${slug(rgb)}-${routed ? "r" : "s"}-${String(arm)[0] || "i"}`
);

// The token drawn on a fresh canvas (for the clash animation to show as an
// image). null without a canvas.
export const drawArmyTokenCanvas = ({
  rgb = ARMY_FALLBACK_COLOR,
  routed = false,
  arm = "infantry",
} = {}) => {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = TOKEN_CANVAS;
  canvas.height = TOKEN_CANVAS;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.clearRect(0, 0, TOKEN_CANVAS, TOKEN_CANVAS);

  // The counter body, drawn with 64-unit geometry moved to (16, 16), so the
  // body sits on the centre of the image and the place it marks.
  ctx.save();
  ctx.translate(16, 16);

  // Dark frame, white rim, nation face.
  ctx.fillStyle = "#05080c";
  roundRectPath(ctx, 1, 1, 62, 62, 13);
  ctx.fill();
  ctx.fillStyle = routed ? "#f7f6f0" : "#ffffff";
  roundRectPath(ctx, 4, 4, 56, 56, 10.5);
  ctx.fill();
  ctx.fillStyle = rgb;
  roundRectPath(ctx, 7.5, 7.5, 49, 49, 8);
  ctx.fill();
  ctx.strokeStyle = "rgba(255, 255, 255, 0.3)";
  ctx.lineWidth = 1.6;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(13, 10.5);
  ctx.lineTo(51, 10.5);
  ctx.stroke();

  // The arm mark: a dark under-stroke, then white.
  const underAndWhite = (draw) => {
    draw("rgba(5, 8, 12, 0.55)", 6.2);
    draw("#ffffff", 3.1);
  };
  const line = (x1, y1, x2, y2) => (color, width) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  };
  if (arm === "cavalry") underAndWhite(line(16, 48, 48, 16));
  else if (arm === "artillery") underAndWhite((color) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(32, 32, 5.2, 0, Math.PI * 2);
    ctx.fill();
  });
  else {
    // Foot: a crossed X, as on the old block.
    underAndWhite((color, width) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(19, 19);
      ctx.lineTo(45, 45);
      ctx.moveTo(45, 19);
      ctx.lineTo(19, 45);
      ctx.stroke();
    });
  }

  // A routed army's rim is dashed.
  if (routed) {
    ctx.strokeStyle = "#05080c";
    ctx.lineWidth = 2.4;
    ctx.setLineDash([7, 5]);
    roundRectPath(ctx, 5.2, 5.2, 53.6, 53.6, 9.6);
    ctx.stroke();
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

// A name plate: the army's name on a dark rounded pill. The image is as wide
// as the name needs; drawn at 2x, so 34 canvas px is a 17 CSS px plate.
export const ARMY_NAME_FONT_PX = 20;
export const drawArmyNamePlate = (name) => {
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
  roundRectPath(ctx, 1, 1, width - 2, height - 2, 11);
  ctx.fillStyle = "rgba(5, 8, 12, 0.88)";
  ctx.fill();
  ctx.strokeStyle = "rgba(255, 255, 255, 0.24)";
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.fillStyle = "#f7f6f0";
  ctx.fillText(label, width / 2, height / 2 + 1);
  return ctx.getImageData(0, 0, width, height);
};

export const armyNameIconId = (name) => `army-name-${hashOf(String(name ?? "Army")).slice(0, 6)}-${String(name ?? "Army").length}`;

// The arrowhead of an army's advance arrow, pointing north.
export const armyArrowIconId = (rgb) => `army-arrow-${slug(rgb)}`;

export const drawArrowHead = (rgb = "#ffffff") => {
  if (typeof document === "undefined") return null;
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.clearRect(0, 0, size, size);
  const shape = () => {
    ctx.beginPath();
    ctx.moveTo(32, 3);
    ctx.lineTo(52, 60);
    ctx.quadraticCurveTo(32, 50, 12, 60);
    ctx.closePath();
  };
  ctx.lineJoin = "round";
  shape();
  ctx.strokeStyle = "rgba(5, 8, 12, 0.92)";
  ctx.lineWidth = 9;
  ctx.stroke();
  ctx.fillStyle = rgb;
  ctx.fill();
  shape();
  ctx.strokeStyle = "rgba(255, 255, 255, 0.92)";
  ctx.lineWidth = 3;
  ctx.stroke();
  return ctx.getImageData(0, 0, size, size);
};

// Corner brackets round the selected army's counter.
export const drawArmySelected = () => {
  if (typeof document === "undefined") return null;
  const size = 96;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.clearRect(0, 0, size, size);
  const half = 31;
  const arm = 13;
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
  ctx.lineWidth = 7.5;
  ctx.save();
  drawAll();
  ctx.restore();
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 3.2;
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

