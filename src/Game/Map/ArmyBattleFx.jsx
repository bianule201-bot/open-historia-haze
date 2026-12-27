/*! Open Historia — the full-screen battle view (See battle) © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Press "See battle" on a battle report or on a battle's event in the Events
// panel and this full-screen view opens. It does not touch the map or its
// camera, so the Events panel never flickers and the camera never moves.
//
// The battle is drawn from the plan in runtime/armyFxScene.js: the scenery,
// every marker, piece, shot, puff, flash, burst, banner and runner are painted
// on ONE <canvas> (devicePixelRatio aware), with the title block and the
// controls as a little DOM on top. The pictures of the soldiers and the age's
// guns are made once from the data-URL helpers in ./armyTokens.js and drawn
// with drawImage.
//
//   before 1500   both lines charge head on, clash with steel glints and dust,
//                 while catapults and ballistae behind them lob stones;
//   1500 to 1849  both lines face each other and fire volleys of white smoke,
//                 while cannons and forward falconets bombard;
//   1850 to 1944  as above, with rifled field guns and chattering machine-gun
//                 nests throwing up flame and dirt;
//   from 1945     as above, with low howitzers, mortars and parked trucks, and
//                 shells that throw a fountain of dirt. Banners fly in each
//                 side's colour and runners cross between the line and the guns.
//
// The show runs on a fixed simulation clock: real time is accumulated and the
// battle advances in fixed steps. A slow device plays slower and stays smooth
// instead of skipping a charge, a unit leaving or a reinforcement marching in.
// Every battle gets its own generated place, chosen from its id, name, place
// and date: a meadow, fields, a wood, steppe, snow, coast or desert; dawn,
// midday, dusk or night; clear, cloud, rain, fog or snow. Colours are flat
// (no gradients), and it moves gently: clouds drift, trees sway and rain or
// snow falls. With Reduce motion, the scenery stays still, but the battle
// still plays its full length. When the fight ends the view holds the last
// frame with the verdict tag; "Play again" repeats it and "Close" (or Escape)
// goes back.
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useWorldState } from "./useWorldState.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { getNationColors } from "../../runtime/assets.js";
import { battleFxFrame, battleFxGunStyle, planBattleFx } from "../../runtime/armyFxScene.js";
import { battleForRequest, getBattleFxRequest, subscribeBattleFxRequests } from "./battleFxStore.js";
import { eraOf } from "../../runtime/unitMotion.js";
import { eraSettingOf } from "../../runtime/warSettings.js";
import { createOwnerRgbResolver, ownerDisplayCss } from "./ownerColors.js";
import { ARMY_FALLBACK_COLOR, armyPieceDataUrl, armyTokenDataUrl } from "./armyTokens.js";
import { formatGameDateReadable } from "../../runtime/gameDates.js";

// The plan's own times are the times on screen: the whole show lasts about ten
// seconds and nothing is rushed.
const BURST_POINTS = [[42, 4], [50, 30], [78, 24], [58, 42], [78, 60], [50, 54], [42, 80], [34, 54], [6, 60], [26, 42], [6, 24], [34, 30]];
const MUZZLE_POINTS = [[0, 9], [12, 7], [31, 12], [12, 17], [0, 15], [8, 12]];
const CANNON_POINTS = [[0, 12], [14, 8], [38, 15], [14, 22], [0, 18], [9, 15]];

// The fixed simulation step (ms) and the most steps one frame may take: a
// frame that arrives very late advances only this far, so the show runs a
// little slower rather than jumping past its moves.
const STEP_MS = 1000 / 60;
const MOST_STEPS_PER_FRAME = 4;

const selectDate = (game) => String(game?.gameDate || game?.startDate || "");
const selectEraSetting = (world) => eraSettingOf(world);

const stillMotion = () => {
  try {
    return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  } catch {
    return false;
  }
};

// ---- the generated scenery -------------------------------------------------------------

const hashText = (text) => {
  let hash = 2166136261;
  const value = String(text ?? "");
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
};

const seededRandom = (seedText) => {
  let state = hashText(seedText) || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const TIMES = [
  { key: "day", label: "Midday", sky: "#8fc1dc", band: "#cfe4ec", cloud: "#f4f7f8", cloudShade: "#dbe4e8", sun: "#fff3c4", stars: 0, shade: 0 },
  { key: "dawn", label: "Dawn", sky: "#d3a78f", band: "#f0d2b6", cloud: "#f7e6d6", cloudShade: "#e3c6b1", sun: "#ffe4a8", stars: 0, shade: 0.04 },
  { key: "dusk", label: "Dusk", sky: "#a8736e", band: "#dfa987", cloud: "#efcdb4", cloudShade: "#d3a68d", sun: "#ffd08a", stars: 1, shade: 0.1 },
  { key: "night", label: "Night", sky: "#1c2740", band: "#2b3a58", cloud: "#3d4b68", cloudShade: "#2f3b55", sun: "#e7ecf5", stars: 3, shade: 0.28 },
];

const BIOMES = {
  meadow: { label: "Meadow", ground: "#8ea55a", groundAlt: "#7d9650", patch: "#9db368", hillFar: "#7f9a76", hillNear: "#6b865f", tree: "#4f7040", treeAlt: "#5e7f4a", trunk: "#5a4632", rock: "#9a9a8c" },
  farmland: { label: "Farmland", ground: "#b3a05e", groundAlt: "#9e8c4c", patch: "#c9b46a", hillFar: "#9a9a6a", hillNear: "#7e8152", tree: "#57703f", treeAlt: "#687f48", trunk: "#5c4835", rock: "#a39b82" },
  wood: { label: "Wood", ground: "#6f8a4c", groundAlt: "#5f7a42", patch: "#7d9756", hillFar: "#5d7a5f", hillNear: "#4c674e", tree: "#39573a", treeAlt: "#44633f", trunk: "#4c3b2c", rock: "#83897b" },
  steppe: { label: "Steppe", ground: "#c2a66b", groundAlt: "#b29358", patch: "#cdb27a", hillFar: "#b3a07a", hillNear: "#95815c", tree: "#7a8448", treeAlt: "#8a9350", trunk: "#6a5438", rock: "#a89877" },
  snow: { label: "Snowfield", ground: "#dfe7ec", groundAlt: "#cfdbe3", patch: "#edf2f5", hillFar: "#b9c8d4", hillNear: "#9fb3c4", tree: "#4d6657", treeAlt: "#5b7565", trunk: "#5a4a3c", rock: "#b6c2cb" },
  coast: { label: "Coast", ground: "#93a86a", groundAlt: "#839a5c", patch: "#a2b678", hillFar: "#8aa5a8", hillNear: "#6f8b8f", tree: "#4c6d4a", treeAlt: "#5b7c55", trunk: "#574632", rock: "#9aa19a", water: "#4f86a6", foam: "#dbe9ef" },
  desert: { label: "Desert", ground: "#d8b97a", groundAlt: "#c9a665", patch: "#e2c68d", hillFar: "#c9ae86", hillNear: "#b0916a", tree: "#8a8a4f", treeAlt: "#98985a", trunk: "#7a6444", rock: "#bda076" },
};

const WEATHERS = [
  { key: "clear", label: "Clear" },
  { key: "cloudy", label: "Cloudy" },
  { key: "rain", label: "Rain" },
  { key: "fog", label: "Fog" },
  { key: "snow", label: "Snow" },
];

// The place, time and weather of one battle, and the flat shapes of its field.
export const battleScenery = (battle, size) => {
  const seed = [battle?.id, battle?.name, battle?.location?.regionName, battle?.date].filter(Boolean).join("|") || "battle";
  const random = seededRandom(seed);
  const lat = Math.abs(Number(battle?.location?.lat) || 0);
  const width = Math.max(320, Math.round(Number(size?.width) || 1280));
  const height = Math.max(320, Math.round(Number(size?.height) || 720));
  const horizon = Math.round(height * 0.4);

  const biomeKeys = ["meadow", "farmland", "wood", "steppe", "coast"];
  let biomeKey = biomeKeys[Math.floor(random() * biomeKeys.length)];
  if (lat > 52 && random() < 0.62) biomeKey = "snow";
  else if (lat > 12 && lat < 34 && random() < 0.5) biomeKey = random() < 0.5 ? "desert" : "coast";
  const biome = BIOMES[biomeKey];
  const time = TIMES[Math.floor(random() * TIMES.length)];
  let weather = WEATHERS[0];
  const weatherRoll = random();
  if (weatherRoll < 0.34) weather = WEATHERS[0];
  else if (weatherRoll < 0.56) weather = WEATHERS[1];
  else if (weatherRoll < 0.7) weather = WEATHERS[2];
  else if (weatherRoll < 0.84) weather = WEATHERS[3];
  else weather = WEATHERS[4];
  if (weather.key === "snow" && biomeKey !== "snow" && lat < 35) weather = WEATHERS[1];

  const cloudCount = 4 + Math.floor(random() * 4);
  const clouds = Array.from({ length: cloudCount }, () => ({
    top: Math.round(height * (0.05 + random() * 0.3)),
    width: Math.round(110 + random() * 170),
    height: Math.round(22 + random() * 22),
    duration: Math.round(90 + random() * 110),
    delay: -Math.round(random() * 200),
    shade: random() < 0.4,
  }));

  const hillLayer = (count, minW, maxW, minH, maxH) => Array.from({ length: count }, () => {
    const w = Math.round(width * (minW + random() * (maxW - minW)));
    const h = Math.round(height * (minH + random() * (maxH - minH)));
    return {
      left: Math.round(-width * 0.05 + random() * width * 1.05),
      width: w,
      height: h,
      top: horizon - Math.round(h * 0.62),
    };
  });
  const hillsFar = hillLayer(6, 0.18, 0.4, 0.07, 0.15);
  const hillsNear = hillLayer(5, 0.22, 0.46, 0.05, 0.11);

  const trees = [];
  const treeCount = biomeKey === "wood" ? 18 : biomeKey === "desert" ? 5 : 12;
  for (let index = 0; index < treeCount; index += 1) {
    const edge = random() < 0.5 ? -1 : 1;
    const spread = random();
    const x = edge < 0
      ? Math.round(width * (0.01 + spread * 0.15))
      : Math.round(width * (0.99 - spread * 0.15));
    const onHorizon = random() < 0.55;
    const y = onHorizon
      ? Math.round(horizon + (random() - 0.3) * height * 0.08)
      : Math.round(horizon + height * (0.12 + random() * 0.28));
    const scale = onHorizon ? 0.75 + random() * 0.5 : 1 + random() * 0.6;
    trees.push({ x, y, scale, sway: Math.round(4 + random() * 4), delay: -Math.round(random() * 6) });
  }

  const patches = Array.from({ length: 9 }, () => ({
    left: Math.round(random() * width * 0.95),
    top: Math.round(horizon + height * (0.05 + random() * 0.36)),
    width: Math.round(width * (0.08 + random() * 0.16)),
    height: Math.round(height * (0.02 + random() * 0.04)),
  }));

  const rocks = Array.from({ length: biomeKey === "desert" ? 8 : 6 }, () => ({
    left: Math.round(width * (random() < 0.5 ? 0.02 + random() * 0.16 : 0.82 + random() * 0.16)),
    top: Math.round(horizon + height * (0.1 + random() * 0.32)),
    size: Math.round(6 + random() * 14),
  }));

  const stars = time.stars
    ? Array.from({ length: 26 + time.stars * 8 }, () => ({
      left: Math.round(random() * width),
      top: Math.round(random() * horizon * 0.72),
      size: random() < 0.25 ? 3 : 2,
    }))
    : [];
  const birds = weather.key === "clear" || weather.key === "cloudy"
    ? Array.from({ length: 3 + Math.floor(random() * 3) }, () => ({
      top: Math.round(height * (0.12 + random() * 0.22)),
      size: Math.round(10 + random() * 8),
      duration: Math.round(28 + random() * 24),
      delay: -Math.round(random() * 30),
    }))
    : [];
  const drops = weather.key === "rain" || weather.key === "snow"
    ? Array.from({ length: weather.key === "rain" ? 46 : 40 }, () => ({
      left: Math.round(random() * width),
      delay: -Math.round(random() * 6),
      duration: Math.round(weather.key === "rain" ? 1 + random() * 0.8 : 5 + random() * 4),
      size: Math.round(1 + random() * 2),
    }))
    : [];
  const fogBands = weather.key === "fog"
    ? Array.from({ length: 4 }, () => ({
      top: Math.round(horizon - height * (0.04 + random() * 0.16)),
      height: Math.round(height * (0.06 + random() * 0.07)),
      duration: Math.round(40 + random() * 40),
      delay: -Math.round(random() * 60),
    }))
    : [];

  return {
    seed,
    width,
    height,
    horizon,
    biome,
    time,
    weather,
    clouds,
    hillsFar,
    hillsNear,
    trees,
    patches,
    rocks,
    stars,
    birds,
    drops,
    fogBands,
  };
};

// Darken or lighten a flat hex colour by `amount` (-1 to 1).
const shadeHex = (hex, amount) => {
  if (!amount) return hex;
  const value = String(hex || "").replace("#", "");
  const full = value.length === 3 ? value.split("").map((ch) => ch + ch).join("") : value;
  const number = Number.parseInt(full, 16);
  if (!Number.isFinite(number)) return hex;
  const r = Math.max(0, Math.min(255, Math.round(((number >> 16) & 255) * (1 + amount))));
  const g = Math.max(0, Math.min(255, Math.round(((number >> 8) & 255) * (1 + amount))));
  const b = Math.max(0, Math.min(255, Math.round((number & 255) * (1 + amount))));
  return `rgb(${r}, ${g}, ${b})`;
};

// ---- canvas painting -------------------------------------------------------------------

const fillPolygon = (ctx, points, fill, stroke = null, strokeWidth = 1) => {
  ctx.beginPath();
  points.forEach(([x, y], index) => {
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineJoin = "round";
    ctx.lineWidth = strokeWidth;
    ctx.stroke();
  }
};

const drawEllipse = (ctx, cx, cy, rx, ry, fill, alpha = 1) => {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.ellipse(cx, cy, Math.max(0.1, rx), Math.max(0.1, ry), 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
};

// The static part of the field: sky, stars, sun, hills, ground, water, stones,
// road and the shade, painted once into an offscreen canvas and blitted each
// frame.
const buildBackground = (scene, dpr) => {
  const { width, height, horizon, biome, time, weather } = scene;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * dpr));
  canvas.height = Math.max(1, Math.round(height * dpr));
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const ground = (hex, amount) => shadeHex(hex, amount);
  const shade = time.shade || 0;
  const skyDim = weather.key === "rain" ? 0.14 : weather.key === "fog" ? 0.08 : 0;

  // Sky and its lower band.
  ctx.fillStyle = ground(time.sky, -skyDim);
  ctx.fillRect(0, 0, width, horizon);
  ctx.fillStyle = ground(time.band, -skyDim);
  ctx.fillRect(0, horizon - Math.round(height * 0.16), width, Math.round(height * 0.16));

  // Stars.
  ctx.fillStyle = "rgba(247,246,240,0.82)";
  for (const star of scene.stars) {
    ctx.beginPath();
    ctx.arc(star.left, star.top, star.size / 2, 0, Math.PI * 2);
    ctx.fill();
  }

  // Sun or moon, with a flat ring of light.
  const sunX = width * (0.12 + ((hashText(scene.seed) % 70) / 100));
  const sunY = height * (time.key === "day" ? 0.14 : 0.22);
  const sunR = time.key === "night" ? 23 : 29;
  drawEllipse(ctx, sunX, sunY, sunR + 14, sunR + 14, ground(time.sun, -skyDim), 0.22);
  drawEllipse(ctx, sunX, sunY, sunR, sunR, time.sun, 1);

  // Far and near hills: flat half-ellipses sitting on the horizon. The ground
  // painted next covers whatever of them dips below the horizon.
  for (const hill of scene.hillsFar) {
    drawEllipse(ctx, hill.left + hill.width / 2, hill.top + hill.height, hill.width / 2, hill.height, ground(biome.hillFar, -skyDim), 1);
  }
  for (const hill of scene.hillsNear) {
    drawEllipse(ctx, hill.left + hill.width / 2, hill.top + hill.height, hill.width / 2, hill.height, biome.hillNear, 1);
  }

  // Ground.
  const groundTop = horizon - 4;
  ctx.fillStyle = biome.ground;
  ctx.fillRect(0, groundTop, width, height - groundTop);
  ctx.fillStyle = biome.groundAlt;
  ctx.fillRect(0, groundTop, width, Math.round(height * 0.06));

  // Field patches.
  for (const patch of scene.patches) {
    drawEllipse(ctx, patch.left + patch.width / 2, patch.top - 4 + patch.height / 2, patch.width / 2, patch.height / 2, biome.patch, 0.55);
  }
  // Coast water at the far edge of the ground, with flat foam lines.
  if (biome.water) {
    ctx.fillStyle = biome.water;
    ctx.fillRect(0, groundTop, width, Math.round(height * 0.1));
    ctx.fillStyle = biome.foam;
    for (const pct of [16, 44, 72]) {
      const fx = (pct / 100) * width;
      const fy = groundTop + Math.round(height * 0.035);
      const fw = Math.round(width * 0.1);
      ctx.save();
      ctx.globalAlpha = 0.7;
      ctx.beginPath();
      if (typeof ctx.roundRect === "function") ctx.roundRect(fx, fy, fw, 3, 1.5);
      else ctx.rect(fx, fy, fw, 3);
      ctx.fill();
      ctx.restore();
    }
  }
  // Stones.
  for (const rock of scene.rocks) {
    drawEllipse(ctx, rock.left + rock.size / 2, rock.top - 4 + rock.size * 0.31, rock.size / 2, rock.size * 0.31, biome.rock, 1);
  }
  // A worn road across the field, flat and wide.
  ctx.save();
  ctx.translate(width / 2, groundTop + Math.round(height * 0.2) + Math.round(height * 0.025));
  ctx.rotate((-2 * Math.PI) / 180);
  ctx.globalAlpha = 0.7;
  ctx.fillStyle = biome.groundAlt;
  ctx.fillRect(-width * 0.4 + width * 0.05, -Math.round(height * 0.025), Math.round(width * 0.9), Math.round(height * 0.05));
  ctx.restore();

  // Dusk or night shade over the ground only.
  if (shade > 0) {
    ctx.fillStyle = `rgba(10,14,24,${shade})`;
    ctx.fillRect(0, groundTop, width, height - groundTop);
  }
  return canvas;
};

const phaseOf = (t, duration, delay) => {
  const length = Math.max(0.001, Number(duration) || 1);
  const p = ((t / 1000 + Number(delay || 0)) / length) % 1;
  return p < 0 ? p + 1 : p;
};

// The moving parts of the field: clouds, birds, trees, fog and rain or snow.
const drawSceneryMotion = (ctx, scene, tMs, still) => {
  const { width, height, biome, time, weather } = scene;
  const ground = (hex, amount) => shadeHex(hex, amount);
  const skyDim = weather.key === "rain" ? 0.14 : weather.key === "fog" ? 0.08 : 0;
  const t = still ? 0 : tMs;

  // Clouds drifting across the sky.
  const cloudColor = time.key === "night" || time.key === "dusk" || time.key === "dawn" ? time.cloud : (weather.key === "rain" || weather.key === "fog" ? time.cloudShade : time.cloud);
  for (const cloud of scene.clouds) {
    const p = still ? phaseOf(0, cloud.duration, cloud.delay) : phaseOf(t, cloud.duration, cloud.delay);
    const x = -width * 0.32 + p * width * 1.5;
    const y = cloud.top;
    const w = cloud.width;
    const h = cloud.height;
    const color = ground(cloud.shade ? time.cloudShade : cloudColor, -skyDim);
    ctx.save();
    ctx.globalAlpha = 0.92;
    ctx.fillStyle = color;
    ctx.beginPath();
    if (typeof ctx.roundRect === "function") ctx.roundRect(x, y, w, h, h / 2);
    else ctx.rect(x, y, w, h);
    ctx.fill();
    // Two rounded bumps on top, as the old cloud shape had.
    ctx.beginPath();
    ctx.ellipse(x + w * 0.18 + w * 0.21, y - h * 0.42 + h * 0.55, w * 0.21, h * 0.55, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(x + w * 0.48 + w * 0.17, y - h * 0.58 + h * 0.62, w * 0.17, h * 0.62, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Birds: small dark chevrons crossing the sky.
  const birdColor = time.key === "night" ? "#c7d2e0" : "#2c2c30";
  for (const bird of scene.birds) {
    const p = still ? phaseOf(0, bird.duration, bird.delay) : phaseOf(t, bird.duration, bird.delay);
    const x = -width * 0.08 + p * width * 1.16;
    const y = bird.top + (p - 0.5) * -height * 0.05;
    const s = bird.size / 12;
    ctx.save();
    ctx.globalAlpha = 0.75;
    ctx.translate(x, y);
    ctx.scale(s, s);
    fillPolygon(ctx, [[2, 1], [11, 6], [2, 11], [4, 6]], birdColor);
    ctx.restore();
  }

  // Trees sway at the edges of the field.
  for (let index = 0; index < scene.trees.length; index += 1) {
    const tree = scene.trees[index];
    const dims = {
      trunkW: Math.round(5 * tree.scale) + 1,
      trunkH: Math.round(16 * tree.scale) + 4,
      crown: Math.round(20 * tree.scale) + 8,
    };
    const color = index % 2 === 0 ? biome.tree : biome.treeAlt;
    const pivotX = tree.x + dims.crown / 2;
    const pivotY = tree.y + dims.crown + dims.trunkH;
    const angle = still ? 0 : Math.sin((t / 1000) * (Math.PI / Math.max(1, tree.sway)) + tree.delay) * (1.7 * Math.PI / 180);
    ctx.save();
    ctx.translate(pivotX, pivotY);
    ctx.rotate(angle);
    // Local origin is the foot of the trunk, at the middle of the crown.
    // Trunk.
    ctx.fillStyle = biome.trunk;
    ctx.fillRect(-dims.trunkW / 2, -dims.trunkH, dims.trunkW, dims.trunkH);
    // Lower crown: a wide flat ellipse resting on the trunk.
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(0, -(dims.trunkH - 2) - dims.crown * 0.39, dims.crown / 2, dims.crown * 0.39, 0, 0, Math.PI * 2);
    ctx.fill();
    // Upper crown: a smaller lobe on top.
    ctx.beginPath();
    ctx.ellipse(0, -(dims.trunkH + dims.crown * 0.36) - dims.crown * 0.3, dims.crown * 0.3, dims.crown * 0.3, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Fog bands.
  for (const band of scene.fogBands) {
    const p = still ? phaseOf(0, band.duration, band.delay) : phaseOf(t, band.duration, band.delay);
    const x = -width * 0.24 + p * width * 1.48;
    drawEllipse(ctx, x + width * 0.31, band.top + band.height / 2, width * 0.31, band.height / 2, "rgba(236,240,242,0.34)", 1);
  }

  // Rain or snow falling.
  if (weather.key === "rain" || weather.key === "snow") {
    for (const drop of scene.drops) {
      const p = still ? phaseOf(0, drop.duration, drop.delay) : phaseOf(t, drop.duration, drop.delay);
      const y = -height * 0.14 + p * height * 1.28;
      ctx.save();
      if (weather.key === "rain") {
        ctx.fillStyle = "rgba(214,230,240,0.62)";
        ctx.fillRect(drop.left, y, 2, 16);
      } else {
        ctx.fillStyle = "rgba(247,250,252,0.9)";
        ctx.beginPath();
        ctx.arc(drop.left, y, (drop.size + 2) / 2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }
};

const drawPuff = (ctx, puff) => {
  // The old SVG's viewBox was 24 by 20, drawn at size * 1.25 by size * 1.05.
  const w = puff.size * 1.25;
  const h = puff.size * 1.05;
  const left = puff.x - w / 2;
  const top = puff.y - h / 2;
  const circle = (cx, cy, r, fill) => drawEllipse(
    ctx,
    left + (cx / 24) * w,
    top + (cy / 20) * h,
    (r / 24) * w,
    (r / 20) * h,
    fill,
    puff.opacity,
  );
  circle(7, 11.5, 5.6, puff.dark);
  circle(17, 12, 5.2, puff.color);
  circle(12, 8, 6.4, puff.color);
  circle(10, 6.4, 4.6, puff.light);
};

const drawFlash = (ctx, flash) => {
  const cannonFlash = flash.kind === "cannon";
  const viewW = cannonFlash ? 40 : 32;
  const viewH = cannonFlash ? 30 : 24;
  const w = flash.size * (cannonFlash ? 2.6 : 2.2);
  const h = w * (viewH / viewW);
  ctx.save();
  ctx.globalAlpha = flash.opacity;
  ctx.translate(flash.x, flash.y);
  ctx.rotate(flash.angle);
  ctx.scale(w / viewW, h / viewH);
  ctx.translate(-viewW / 2, -viewH / 2);
  fillPolygon(ctx, cannonFlash ? CANNON_POINTS : MUZZLE_POINTS, cannonFlash ? "#fb923c" : "#fde68a", "#fff7ed", cannonFlash ? 1.4 : 1.1);
  fillPolygon(ctx, cannonFlash ? [[12, 14], [30, 15], [12, 17]] : [[9, 11], [27, 12], [9, 13.5]], cannonFlash ? "#fde68a" : "#fffbeb");
  ctx.restore();
};

const drawBurst = (ctx, burst) => {
  const clash = burst.kind === "clash";
  const w = burst.size * 2;
  ctx.save();
  ctx.globalAlpha = burst.opacity;
  ctx.translate(burst.x, burst.y);
  ctx.rotate((burst.rotation * Math.PI) / 180);
  if (clash) {
    ctx.save();
    ctx.scale(w / 40, w / 40);
    ctx.translate(-20, -20);
    ctx.lineCap = "round";
    const line = (width, color) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(8, 9);
      ctx.lineTo(32, 31);
      ctx.moveTo(32, 9);
      ctx.lineTo(8, 31);
      ctx.stroke();
    };
    line(4.6, "#05080c");
    line(2, "#e5e7eb");
    fillPolygon(ctx, [[20, 5], [22.5, 17.5], [35, 20], [22.5, 22.5], [20, 35], [17.5, 22.5], [5, 20], [17.5, 17.5]], "#fde68a", "#fff7ed", 1.1);
    drawEllipse(ctx, 20, 20, 3, 3, "#fffbeb", 1);
    ctx.restore();
  } else if (burst.kind === "shell") {
    // A modern shell: a dark dirt fountain thrown up under a flash of flame
    // and a brown cloud, all flat colours.
    ctx.save();
    ctx.scale(w / 84, w / 84);
    ctx.translate(-42, -42);
    // Dirt thrown out in spikes: brown triangles round the flash.
    ctx.fillStyle = "#6b4a2e";
    for (let index = 0; index < 9; index += 1) {
      const angle = (index / 9) * Math.PI * 2 + 0.3;
      const inner = 12;
      const outer = 38 + (index % 3) * 5;
      const spread = 0.24;
      fillPolygon(ctx, [
        [42 + Math.cos(angle - spread) * inner, 42 + Math.sin(angle - spread) * inner],
        [42 + Math.cos(angle) * outer, 42 + Math.sin(angle) * outer],
        [42 + Math.cos(angle + spread) * inner, 42 + Math.sin(angle + spread) * inner],
      ], "#7a5533");
    }
    drawEllipse(ctx, 42, 44, 22, 14, "#8a6a44", 1);
    fillPolygon(ctx, BURST_POINTS.slice(0, 8), "#fde68a", "#fff7ed", 2);
    drawEllipse(ctx, 42, 40, 11, 11, "#fb923c", 1);
    drawEllipse(ctx, 42, 40, 5, 5, "#fffbeb", 1);
    ctx.restore();
  } else {
    ctx.save();
    ctx.scale(w / 84, w / 84);
    ctx.translate(-42, -42);
    fillPolygon(ctx, BURST_POINTS, "#fde68a", "#fff7ed", 2);
    drawEllipse(ctx, 42, 42, 12, 12, "#fb923c", 1);
    drawEllipse(ctx, 42, 42, 5.5, 5.5, "#fffbeb", 1);
    ctx.restore();
  }
  ctx.restore();
};

const drawTag = (ctx, tag) => {
  if (!tag) return;
  ctx.save();
  ctx.globalAlpha = tag.opacity;
  ctx.translate(tag.x, tag.y);
  ctx.scale(tag.scale, tag.scale);
  ctx.font = "800 11px sans-serif";
  const text = String(tag.label || "");
  const metrics = ctx.measureText ? ctx.measureText(text) : { width: text.length * 6.5 };
  const width = Math.max(40, metrics.width + 22);
  ctx.fillStyle = "rgba(5, 8, 12, 0.92)";
  ctx.strokeStyle = tag.color;
  ctx.lineWidth = 1;
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") ctx.roundRect(-width / 2, 0, width, 22, 11);
  else ctx.rect(-width / 2, 0, width, 22);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = tag.color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 0, 11.5);
  ctx.restore();
};

const drawBattle = (ctx, scene, plan, shown, images) => {
  // Engines first, then the lines, then the air and the ground effects.
  const drawCannon = (cannon, side) => {
    const image = images.pieces?.[side]?.[cannon.piece] ?? null;
    if (!image?.complete || !image.naturalWidth) return;
    const w = cannon.size;
    const h = cannon.size * 0.75;
    ctx.save();
    ctx.globalAlpha = cannon.opacity ?? 1;
    ctx.translate(cannon.x, cannon.y);
    ctx.rotate(cannon.angle);
    ctx.scale(cannon.face * (cannon.flip ?? 1), 1);
    ctx.drawImage(image, -w / 2, -h / 2, w, h);
    ctx.restore();
  };
  shown.cannonsA.forEach((cannon) => drawCannon(cannon, "a"));
  shown.cannonsD.forEach((cannon) => drawCannon(cannon, "d"));

  const drawBlock = (block, image) => {
    if (!image?.complete || !image.naturalWidth) return;
    const size = block.size;
    ctx.save();
    ctx.globalAlpha = block.opacity ?? 1;
    ctx.translate(block.x, block.y);
    ctx.rotate((block.rotation * Math.PI) / 180);
    ctx.scale(block.flip ?? 1, 1);
    ctx.drawImage(image, -size / 2, -size / 2, size, size);
    ctx.restore();
  };
  shown.blocksA.forEach((block) => drawBlock(block, images.tokenA));
  shown.blocksD.forEach((block) => drawBlock(block, images.tokenD));

  // The banners behind each line, in its country's colour, waving with the
  // frame's wave phase.
  const drawBanner = (banner, colour) => {
    const h = banner.unit * 2.5;
    const w = banner.unit * 1.25;
    ctx.save();
    ctx.globalAlpha = banner.opacity ?? 1;
    ctx.translate(banner.x, banner.y);
    // The pole, planted in the ground behind the line.
    ctx.strokeStyle = "#05080c";
    ctx.lineWidth = Math.max(2, banner.unit * 0.16);
    ctx.beginPath();
    ctx.moveTo(0, banner.unit * 0.25);
    ctx.lineTo(0, -h);
    ctx.stroke();
    ctx.strokeStyle = "#d6c6a4";
    ctx.lineWidth = Math.max(1, banner.unit * 0.07);
    ctx.beginPath();
    ctx.moveTo(0, banner.unit * 0.25);
    ctx.lineTo(0, -h);
    ctx.stroke();
    // The cloth: a flat block that ripples with the wave, in two bands.
    const top = -h + 2;
    const flagH = h * 0.48;
    const ripple = (x) => Math.sin((banner.wave || 0) * 3.2 + x * 0.055) * banner.unit * 0.2 * (x / w);
    const steps = 6;
    for (let index = 0; index <= steps; index += 1) {
      const x = (index / steps) * w;
      const y = ripple(x);
      ctx.fillStyle = index === 0 ? colour : (index <= 3 ? colour : "rgba(5, 8, 12, 0.18)");
      ctx.fillRect(x, top + y, w / steps + 0.6, flagH);
    }
    // A pale band across the cloth so it reads on any ground.
    ctx.fillStyle = "rgba(247, 246, 240, 0.72)";
    for (let index = 0; index <= steps; index += 1) {
      const x = (index / steps) * w;
      ctx.fillRect(x, top + flagH * 0.42 + ripple(x), w / steps + 0.6, Math.max(1.4, flagH * 0.13));
    }
    ctx.restore();
  };
  shown.bannersA.forEach((banner) => drawBanner(banner, images.colourA));
  shown.bannersD.forEach((banner) => drawBanner(banner, images.colourD));

  // Runners carrying orders between the line and the guns: small figures of
  // the side's own soldiers, half the size of the rank.
  const drawRunner = (runner, image) => {
    if (!image?.complete || !image.naturalWidth) return;
    const size = runner.size;
    ctx.save();
    ctx.globalAlpha = runner.opacity ?? 1;
    ctx.translate(runner.x, runner.y);
    ctx.scale(runner.flip ?? 1, 1);
    ctx.drawImage(image, -size / 2, -size / 2, size, size);
    ctx.restore();
  };
  shown.runnersA.forEach((runner) => drawRunner(runner, images.tokenA));
  shown.runnersD.forEach((runner) => drawRunner(runner, images.tokenD));

  // Shot in the air: a stone, an iron ball, or a shell with a smoky tail.
  for (const ball of shown.balls) {
    ctx.save();
    ctx.globalAlpha = ball.opacity ?? 1;
    ctx.fillStyle = ball.kind === "stone" ? "#6b7280" : ball.kind === "shell" ? "#3f2a1c" : "#1f2937";
    ctx.strokeStyle = "rgba(247, 246, 240, 0.75)";
    ctx.lineWidth = 1;
    if (ball.kind === "shell") {
      // A short trail of smoke behind a shell, flat and thin.
      ctx.strokeStyle = "rgba(230, 229, 224, 0.5)";
      ctx.lineWidth = Math.max(1, ball.size * 0.32);
      ctx.beginPath();
      ctx.moveTo(ball.x, ball.y);
      ctx.lineTo(ball.x - (ball.dirX ?? 0) * ball.size * 2.2, ball.y - (ball.dirY ?? 0) * ball.size * 2.2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(ball.x, ball.y, ball.size / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
  for (const puff of shown.puffs) drawPuff(ctx, puff);
  for (const flash of shown.flashes) drawFlash(ctx, flash);
  for (const burst of shown.bursts) drawBurst(ctx, burst);
  drawTag(ctx, shown.tag);
};

const loadImage = (src) => new Promise((resolve) => {
  if (!src || typeof Image === "undefined") {
    resolve(null);
    return;
  }
  const image = new Image();
  image.decoding = "async";
  image.onload = () => resolve(image);
  image.onerror = () => resolve(null);
  image.src = src;
});

// One side's name plate in the battle view: the army's name and its country
// over a dark plate with a stripe in the nation's colour, so both sides are
// named while the fight plays. Long names cut with an ellipsis, never wrap.
const SideNamePlate = ({ side, colour, align = "left", compact = false }) => {
  if (!side) return null;
  const right = align === "right";
  return (
    <div
      data-no-translate
      style={{
        alignItems: right ? "flex-end" : "flex-start",
        background: "rgba(8, 10, 14, 0.78)",
        border: "1px solid rgba(255,255,255,0.14)",
        borderLeft: right ? "1px solid rgba(255,255,255,0.14)" : `4px solid ${colour}`,
        borderRight: right ? `4px solid ${colour}` : "1px solid rgba(255,255,255,0.14)",
        borderRadius: 10,
        display: "flex",
        flexDirection: "column",
        gap: 1,
        maxWidth: "calc(50% - 6px)",
        minWidth: 0,
        padding: compact ? "4px 7px" : "6px 10px",
        textAlign: right ? "right" : "left",
      }}
    >
      <span style={{ color: "#f7f6f0", fontSize: compact ? "0.7rem" : "0.84rem", fontWeight: 800, lineHeight: 1.2, maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {String(side.armyName || "Army").trim() || "Army"}
      </span>
      <span style={{ color: "rgba(255,255,255,0.68)", fontSize: compact ? "0.6rem" : "0.68rem", fontWeight: 600, lineHeight: 1.2, maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {String(side.country || "").trim()}
      </span>
    </div>
  );
};

const BattleWatch = () => {
  const { armyBattles = [], polityOverrides } = useWorldState();
  const date = useRuntimeState("game", selectDate);
  const eraSetting = useRuntimeState("world", selectEraSetting);
  const era = eraOf(date, eraSetting);
  const [openId, setOpenId] = useState(null);
  const [run, setRun] = useState(0);
  const [size, setSize] = useState(() => ({
    width: typeof window !== "undefined" ? window.innerWidth : 1280,
    height: typeof window !== "undefined" ? window.innerHeight : 720,
  }));
  const [still, setStill] = useState(false);
  const [colorMap, setColorMap] = useState({});
  const [assetsReady, setAssetsReady] = useState(false);
  const [bgVersion, setBgVersion] = useState(0);
  const battlesRef = useRef(armyBattles);
  battlesRef.current = armyBattles;
  // A battle the request itself carried (the map's staged world while a turn's
  // events are read may not hold it yet): kept as the fallback record.
  const requestedRef = useRef(null);
  const canvasRef = useRef(null);
  const imagesRef = useRef({ tokenA: null, tokenD: null, pieces: { a: {}, d: {} }, colourA: ARMY_FALLBACK_COLOR, colourD: ARMY_FALLBACK_COLOR });
  const backgroundRef = useRef(null);

  // The two sides' nation colours, read the same way the map reads them.
  useEffect(() => {
    let cancelled = false;
    let generation = 0;
    const refreshColors = () => {
      const current = ++generation;
      getNationColors()
        .then((next) => {
          if (!cancelled && current === generation) setColorMap(next);
        })
        .catch(() => {});
    };
    refreshColors();
    window.addEventListener("oh:colors-updated", refreshColors);
    window.addEventListener("oh:active-game-changed", refreshColors);
    return () => {
      cancelled = true;
      window.removeEventListener("oh:colors-updated", refreshColors);
      window.removeEventListener("oh:active-game-changed", refreshColors);
    };
  }, []);

  // A report or a timeline event asks for a battle.
  useEffect(() => subscribeBattleFxRequests(() => {
    const request = getBattleFxRequest();
    if (!request?.battleId) return;
    const list = Array.isArray(battlesRef.current) ? battlesRef.current : [];
    const found = battleForRequest(request, list);
    if (!found) return;
    requestedRef.current = request.battle ?? null;
    setSize({
      width: typeof window !== "undefined" ? window.innerWidth : 1280,
      height: typeof window !== "undefined" ? window.innerHeight : 720,
    });
    setOpenId(request.battleId);
    setRun((value) => value + 1);
  }), []);

  // Keep the scene the size of the window while it is open.
  useEffect(() => {
    if (!openId) return undefined;
    const onResize = () => setSize({
      width: typeof window !== "undefined" ? window.innerWidth : 1280,
      height: typeof window !== "undefined" ? window.innerHeight : 720,
    });
    const onKey = (event) => { if (event.key === "Escape") setOpenId(null); };
    setStill(stillMotion());
    window.addEventListener("resize", onResize);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("keydown", onKey);
    };
  }, [openId]);

  const listed = openId ? (Array.isArray(armyBattles) ? armyBattles : []).find((entry) => entry?.id === openId) ?? null : null;
  const carried = openId && requestedRef.current?.id === openId ? requestedRef.current : null;
  const battle = listed ?? carried;
  // The record can be gone (a game switched under it): close the view. A battle
  // the request itself carried stays open until the map's world holds it.
  useEffect(() => {
    if (openId && !battle) setOpenId(null);
  }, [openId, battle]);

  const resolveOwnerRgb = useMemo(
    () => createOwnerRgbResolver(colorMap, polityOverrides),
    [colorMap, polityOverrides],
  );

  const scene = useMemo(
    () => (battle ? battleScenery(battle, size) : null),
    [battle, size],
  );

  // The pictures of the two sides' soldiers and the pieces of this age, made
  // once per battle: every gun, forward piece and truck the age fields.
  const sources = useMemo(() => {
    if (!battle) return null;
    const colourFor = (side) => ownerDisplayCss(resolveOwnerRgb, side?.country, ARMY_FALLBACK_COLOR);
    const tokenFor = (side, routed) => armyTokenDataUrl({ rgb: colourFor(side), routed, era });
    const style = battleFxGunStyle(era);
    const kinds = [style.main, style.forward, style.truck].filter(Boolean);
    const piecesFor = (side) => {
      const rgb = colourFor(side);
      const out = {};
      for (const kind of kinds) out[kind] = armyPieceDataUrl(kind, { rgb, era });
      return out;
    };
    // The beaten side is shown routed from the start of the ending only; the
    // tokens in the line are the same pictures as before.
    return {
      tokenA: tokenFor(battle.sides?.attacker, false),
      tokenD: tokenFor(battle.sides?.defender, false),
      piecesA: piecesFor(battle.sides?.attacker),
      piecesD: piecesFor(battle.sides?.defender),
      colourA: colourFor(battle.sides?.attacker),
      colourD: colourFor(battle.sides?.defender),
    };
  }, [battle, resolveOwnerRgb, era]);

  useEffect(() => {
    if (!sources) return undefined;
    let cancelled = false;
    setAssetsReady(false);
    const pieceJobs = [];
    for (const side of ["A", "D"]) {
      for (const [kind, url] of Object.entries(sources[`pieces${side}`])) {
        pieceJobs.push(loadImage(url).then((image) => ({ side: side.toLowerCase(), kind, image })));
      }
    }
    Promise.all([
      loadImage(sources.tokenA),
      loadImage(sources.tokenD),
      ...pieceJobs,
    ]).then(([tokenA, tokenD, ...loaded]) => {
      if (cancelled) return;
      const pieces = { a: {}, d: {} };
      for (const entry of loaded) pieces[entry.side][entry.kind] = entry.image;
      imagesRef.current = { tokenA, tokenD, pieces, colourA: sources.colourA, colourD: sources.colourD };
      setAssetsReady(true);
    });
    return () => { cancelled = true; };
  }, [sources]);

  // The show: the fighting lines and the generated field around them.
  const show = useMemo(() => {
    if (!battle || !scene) return null;
    const width = scene.width;
    const height = scene.height;
    // The title block and the controls are HTML over the canvas; the plan
    // keeps both lines clear of them.
    const topInset = Math.min(Math.max(84, height * 0.14), 150);
    const bottomInset = 78;
    const plan = planBattleFx({
      // The anchors are fitted by the plan itself; these are ignored.
      a: { x: width * 0.27, y: height * 0.65 },
      d: { x: width * 0.73, y: height * 0.63 },
      era,
      verdict: battle?.verdict?.label || "Victory",
      winner: battle.winner === "defender" ? "defender" : "attacker",
      menA: battle.sides?.attacker?.menBefore,
      menD: battle.sides?.defender?.menBefore,
      men: battle.totalMenBefore,
      full: true,
      still,
      seed: String(battle.id || battle.name || ""),
      diagonal: Math.hypot(width, height),
      width,
      height,
      groundTop: scene.horizon,
      groundBottom: height * 0.9,
      topInset,
      bottomInset,
      reinforceA: Array.isArray(battle.sides?.attacker?.reinforcements) ? battle.sides.attacker.reinforcements.length : 0,
      reinforceD: Array.isArray(battle.sides?.defender?.reinforcements) ? battle.sides.defender.reinforcements.length : 0,
    });
    return { plan };
  }, [battle, scene, era, still]);

  // The static field, painted once per size and scene.
  useEffect(() => {
    if (!scene || !openId) return;
    const dpr = Math.min(2, (typeof window !== "undefined" && window.devicePixelRatio) || 1);
    backgroundRef.current = buildBackground(scene, dpr);
    setBgVersion((value) => value + 1);
  }, [scene, openId]);

  // The canvas size and the fixed-clock animation loop. Nothing here calls
  // React state each frame: the frame is painted straight to the canvas.
  useEffect(() => {
    if (!openId || !battle || !scene || !show || !assetsReady || !bgVersion) return undefined;
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext("2d");
    if (!ctx) return undefined;
    const dpr = Math.min(2, (typeof window !== "undefined" && window.devicePixelRatio) || 1);
    const { width, height } = scene;
    const pixelWidth = Math.max(1, Math.round(width * dpr));
    const pixelHeight = Math.max(1, Math.round(height * dpr));
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;

    const { plan } = show;
    const end = plan.duration + 80;
    const paint = (sim) => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      const background = backgroundRef.current;
      if (background) ctx.drawImage(background, 0, 0, width, height);
      else {
        ctx.fillStyle = scene.time.sky;
        ctx.fillRect(0, 0, width, height);
      }
      drawSceneryMotion(ctx, scene, sim, still);
      const shown = battleFxFrame(plan, sim);
      drawBattle(ctx, scene, plan, shown, imagesRef.current);
    };

    let raf = 0;
    let sim = 0;
    let last = typeof performance !== "undefined" ? performance.now() : Date.now();
    let acc = 0;
    paint(0);
    const step = (now) => {
      const real = Math.max(0, now - last);
      last = now;
      acc += real;
      let steps = 0;
      while (acc >= STEP_MS && steps < MOST_STEPS_PER_FRAME && sim < end) {
        sim = Math.min(end, sim + STEP_MS);
        acc -= STEP_MS;
        steps += 1;
      }
      // A very late frame drops its backlog instead of jumping ahead: the
      // show runs slower on a slow device and never skips a movement.
      if (steps >= MOST_STEPS_PER_FRAME || sim >= end) acc = 0;
      paint(sim);
      if (sim >= end) return;
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [openId, battle, scene, show, run, assetsReady, bgVersion, still]);

  if (!battle || !scene || !show) return null;

  const { biome, time, weather } = scene;
  const dateText = battle.date ? (formatGameDateReadable(battle.date) || battle.date) : "";
  const close = () => setOpenId(null);
  const replay = () => setRun((value) => value + 1);
  const compact = Number(scene.width) <= 480;
  const attackerPlate = battle.sides?.attacker ?? null;
  const defenderPlate = battle.sides?.defender ?? null;
  const attackerColour = attackerPlate ? ownerDisplayCss(resolveOwnerRgb, attackerPlate.country, ARMY_FALLBACK_COLOR) : ARMY_FALLBACK_COLOR;
  const defenderColour = defenderPlate ? ownerDisplayCss(resolveOwnerRgb, defenderPlate.country, ARMY_FALLBACK_COLOR) : ARMY_FALLBACK_COLOR;

  const buttonStyle = {
    alignItems: "center",
    background: "rgba(255,255,255,0.1)",
    border: "1px solid rgba(255,255,255,0.22)",
    borderRadius: "999px",
    color: "#f7f6f0",
    cursor: "pointer",
    display: "inline-flex",
    font: "inherit",
    fontSize: "0.8rem",
    fontWeight: 700,
    gap: "0.35rem",
    padding: "0.5rem 1rem",
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${battle.name} — battle`}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 10030,
        background: "#0b0f14",
        color: "#f7f6f0",
        fontFamily: "sans-serif",
        overflow: "hidden",
      }}
    >
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: "100%",
          height: "100%",
          display: "block",
          pointerEvents: "none",
        }}
      />

      {/* ---- title ---- */}
      <div style={{ position: "absolute", left: 14, top: 14, right: 14, display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, pointerEvents: "none" }}>
        <div style={{ background: "rgba(8, 10, 14, 0.78)", border: "1px solid rgba(255,255,255,0.14)", borderRadius: 14, padding: "10px 14px", maxWidth: "min(560px, 72vw)" }}>
          <div style={{ fontSize: "1.05rem", fontWeight: 800, lineHeight: 1.25 }}>{battle.name}</div>
          <div style={{ fontSize: "0.72rem", color: "rgba(255,255,255,0.72)", marginTop: 3 }}>
            {[dateText, battle.location?.regionName].filter(Boolean).join(" · ")}
          </div>
          <div style={{ fontSize: "0.68rem", color: "rgba(255,255,255,0.55)", marginTop: 2 }}>
            {[biome.label, `${time.label}`, weather.label].join(" · ")}
          </div>
        </div>
        {battle.verdict?.label ? (
          <div style={{
            background: "rgba(8, 10, 14, 0.78)",
            border: "1px solid rgba(255,255,255,0.14)",
            borderRadius: 999,
            padding: "6px 12px",
            fontSize: "0.68rem",
            fontWeight: 800,
            letterSpacing: "0.06em",
            textTransform: "uppercase",
            whiteSpace: "nowrap",
          }}>
            {battle.verdict.label}
          </div>
        ) : null}
      </div>

      {/* ---- both sides' names ---- */}
      <div
        aria-hidden="true"
        style={{
          position: "absolute",
          left: 14,
          right: 14,
          top: compact ? 116 : 88,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          gap: 8,
          pointerEvents: "none",
        }}
      >
        <SideNamePlate side={attackerPlate} colour={attackerColour} align="left" compact={compact} />
        <SideNamePlate side={defenderPlate} colour={defenderColour} align="right" compact={compact} />
      </div>

      {/* ---- controls ---- */}
      <div style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        padding: "12px 16px calc(12px + env(safe-area-inset-bottom, 0px))",
        background: "rgba(8, 10, 14, 0.82)",
        borderTop: "1px solid rgba(255,255,255,0.1)",
        display: "flex",
        justifyContent: "center",
        alignItems: "center",
        gap: 10,
        flexWrap: "wrap",
      }}>
        <button className="oh-tap-row" onClick={replay} style={buttonStyle} type="button">▶ Play again</button>
        <button className="oh-tap-row" onClick={close} style={{ ...buttonStyle, background: "rgba(251,146,60,0.16)", border: "1px solid rgba(251,146,60,0.45)", color: "#fed7aa" }} type="button">Close</button>
        <span style={{ fontSize: "0.68rem", color: "rgba(255,255,255,0.48)" }}>Esc closes this view</span>
      </div>
    </div>,
    document.body,
  );
};

export default BattleWatch;
