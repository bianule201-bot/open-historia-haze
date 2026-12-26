/*! Open Historia — the full-screen battle view (See battle) © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Press "See battle" on a battle report or on a battle's event in the Events
// panel and this full-screen view opens. It does not touch the map or its
// camera, so the Events panel never flickers and the camera never moves.
//
// The battle is drawn from the same plan as before (runtime/armyFxScene.js):
//
//   before 1500   both lines charge head on, clash with steel glints and dust,
//                 while catapults behind them lob stones;
//   1500 onward   both lines face each other and fire volleys of white smoke,
//                 while cannons behind them bombard.
//
// Both lines are dense with markers, sized by the real men of each army. The
// fight stands on the ground below the horizon. A battle runs for about ten
// seconds and nothing is rushed: the advance is slow, and the units that leave
// or arrive take their time. Units never fade out: some break and leave
// mid-fight (more on the losing side), and a side with reinforcement armies
// gets new units marching in to take their place. At the end the beaten army
// turns round and leaves the screen, and the winner stays on the field. Every battle gets its own
// generated place, chosen from its id, name, place and date: a meadow, fields,
// a wood, steppe, snow, coast or desert; dawn, midday, dusk or night; clear,
// cloud, rain, fog or snow. The scenery uses flat colours only (no gradients),
// and it moves gently: clouds drift, trees sway and rain or snow falls. With
// Reduce motion, nothing moves. When the fight ends the view holds the last
// frame with the verdict tag; "Play again" repeats it and "Close" (or Escape)
// goes back.
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useWorldState } from "./useWorldState.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { getNationColors } from "../../runtime/assets.js";
import { BATTLE_FX_STALEMATE, battleFxFrame, planBattleFx } from "../../runtime/armyFxScene.js";
import { getBattleFxRequest, subscribeBattleFxRequests } from "./battleFxStore.js";
import { eraOf } from "../../runtime/unitMotion.js";
import { eraSettingOf } from "../../runtime/warSettings.js";
import { createOwnerRgbResolver, ownerDisplayCss } from "./ownerColors.js";
import { ARMY_FALLBACK_COLOR, armyCannonDataUrl, armyCatapultDataUrl, armyTokenDataUrl } from "./armyTokens.js";
import { formatGameDateReadable } from "../../runtime/gameDates.js";

// The plan's own times are the times on screen: the whole show lasts six to
// eight seconds.
const BURST_POINTS = "42,4 50,30 78,24 58,42 78,60 50,54 42,80 34,54 6,60 26,42 6,24 34,30";
const MUZZLE_POINTS = "0,9 12,7 31,12 12,17 0,15 8,12";
const CANNON_POINTS = "0,12 14,8 38,15 14,22 0,18 9,15";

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

const Arrow = ({ angle = 0, color = "#e5e7eb", size = 10, style }) => (
  <svg width={size} height={size} viewBox="0 0 12 12" style={{ ...style, transform: `rotate(${angle}deg)`, transformOrigin: "center" }}>
    <polygon fill={color} points="2,1 11,6 2,11 4,6" />
  </svg>
);

const BattleWatch = () => {
  const { armyBattles = [], polityOverrides } = useWorldState();
  const date = useRuntimeState("game", selectDate);
  const eraSetting = useRuntimeState("world", selectEraSetting);
  const era = eraOf(date, eraSetting);
  const [openId, setOpenId] = useState(null);
  const [run, setRun] = useState(0);
  const [frame, setFrame] = useState(0);
  const [size, setSize] = useState(() => ({
    width: typeof window !== "undefined" ? window.innerWidth : 1280,
    height: typeof window !== "undefined" ? window.innerHeight : 720,
  }));
  const [still, setStill] = useState(false);
  const [colorMap, setColorMap] = useState({});
  const battlesRef = useRef(armyBattles);
  battlesRef.current = armyBattles;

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
    if (!list.some((battle) => battle?.id === request.battleId)) return;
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

  const battle = openId ? (Array.isArray(armyBattles) ? armyBattles : []).find((entry) => entry?.id === openId) ?? null : null;
  // The record can be gone (a game switched under it): close the view.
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

  // The show: the fighting lines and the generated field around them.
  const show = useMemo(() => {
    if (!battle || !scene) return null;
    const width = scene.width;
    const height = scene.height;
    // Both lines stand on the ground below the horizon, clear of the controls.
    const a = { x: width * 0.27, y: height * 0.65 };
    const d = { x: width * 0.73, y: height * 0.63 };
    const colourFor = (side) => ownerDisplayCss(resolveOwnerRgb, side?.country, ARMY_FALLBACK_COLOR);
    const tokenFor = (side, routed) => armyTokenDataUrl({ rgb: colourFor(side), routed, era });
    const cannonFor = (side) => (era <= 0
      ? armyCatapultDataUrl({ rgb: colourFor(side) })
      : armyCannonDataUrl({ rgb: colourFor(side), era }));
    const plan = planBattleFx({
      a,
      d,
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
      groundBottom: height * 0.88,
      reinforceA: Array.isArray(battle.sides?.attacker?.reinforcements) ? battle.sides.attacker.reinforcements.length : 0,
      reinforceD: Array.isArray(battle.sides?.defender?.reinforcements) ? battle.sides.defender.reinforcements.length : 0,
    });
    // The beaten side turns and runs off the screen in any win.
    const beatenRuns = plan.outcome !== BATTLE_FX_STALEMATE;
    const attackerRouted = beatenRuns && plan.loserIsAttacker;
    const defenderRouted = beatenRuns && !plan.loserIsAttacker;
    return {
      plan,
      tokenA: tokenFor(battle.sides?.attacker, attackerRouted),
      tokenD: tokenFor(battle.sides?.defender, defenderRouted),
      cannonA: cannonFor(battle.sides?.attacker),
      cannonD: cannonFor(battle.sides?.defender),
    };
  }, [battle, scene, resolveOwnerRgb, era, still]);

  // Run the clock; when the fight ends, hold its last frame with the verdict.
  useEffect(() => {
    if (!show) return undefined;
    let raf = 0;
    const end = show.plan.duration + 80;
    const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
    setFrame(0);
    const step = () => {
      const now = typeof performance !== "undefined" ? performance.now() : Date.now();
      const t = now - startedAt;
      if (t >= end) {
        setFrame(end);
        return;
      }
      setFrame(t);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [show, run]);

  if (!battle || !scene || !show) return null;

  const { plan, tokenA, tokenD, cannonA, cannonD } = show;
  const shown = battleFxFrame(plan, frame);
  const { biome, time, weather, width, height, horizon } = scene;
  const shade = time.shade;
  const ground = (hex, amount) => shadeHex(hex, amount);
  const dateText = battle.date ? (formatGameDateReadable(battle.date) || battle.date) : "";
  const close = () => setOpenId(null);
  const replay = () => setRun((value) => value + 1);

  const cloudColor = time.key === "night" || time.key === "dusk" || time.key === "dawn" ? time.cloud : (weather.key === "rain" || weather.key === "fog" ? time.cloudShade : time.cloud);
  const skyDim = weather.key === "rain" ? 0.14 : weather.key === "fog" ? 0.08 : 0;

  const renderCannon = (cannon, index, src) => (
    <img
      key={`cannon-${index}`}
      alt=""
      draggable={false}
      src={src}
      style={{
        position: "absolute",
        left: cannon.x - cannon.size / 2,
        top: cannon.y - (cannon.size * 0.75) / 2,
        width: cannon.size,
        height: cannon.size * 0.75,
        opacity: cannon.opacity,
        transform: `rotate(${cannon.angle}rad) scaleX(${cannon.face * (cannon.flip ?? 1)})`,
        transformOrigin: "center",
        pointerEvents: "none",
        userSelect: "none",
      }}
    />
  );

  const renderBlock = (block, index, src) => (
    <img
      key={`block-${index}`}
      alt=""
      draggable={false}
      src={src}
      style={{
        position: "absolute",
        left: block.x - block.size / 2,
        top: block.y - block.size / 2,
        width: block.size,
        height: block.size,
        opacity: block.opacity,
        transform: `rotate(${block.rotation}deg) scaleX(${block.flip ?? 1})`,
        pointerEvents: "none",
        userSelect: "none",
      }}
    />
  );

  const treeSize = (entry) => ({
    trunkW: Math.round(5 * entry.scale) + 1,
    trunkH: Math.round(16 * entry.scale) + 4,
    crown: Math.round(20 * entry.scale) + 8,
  });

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
      <style>{`
        @keyframes ohBattleCloud { from { transform: translateX(-32vw); } to { transform: translateX(118vw); } }
        @keyframes ohBattleSway { from { transform: rotate(-1.6deg); } to { transform: rotate(1.8deg); } }
        @keyframes ohBattleFall { from { transform: translateY(-14vh); } to { transform: translateY(114vh); } }
        @keyframes ohBattleFog { from { transform: translateX(-24vw); } to { transform: translateX(124vw); } }
        @keyframes ohBattleBird { from { transform: translateX(-8vw) translateY(1vh); } to { transform: translateX(108vw) translateY(-4vh); } }
        @media (prefers-reduced-motion: reduce) {
          .oh-battle-anim { animation: none !important; }
        }
      `}</style>

      {/* ---- sky ---- */}
      <div style={{ position: "absolute", left: 0, top: 0, width, height: horizon, background: ground(time.sky, -skyDim), overflow: "hidden" }}>
        <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: Math.round(height * 0.16), background: ground(time.band, -skyDim) }} />
        {scene.stars.map((star, index) => (
          <div key={`star-${index}`} style={{ position: "absolute", left: star.left, top: star.top, width: star.size, height: star.size, borderRadius: "50%", background: "rgba(247,246,240,0.82)" }} />
        ))}
        <div style={{
          position: "absolute",
          left: `${Math.round(12 + (hashText(scene.seed) % 70))}%`,
          top: `${time.key === "day" ? 14 : 22}%`,
          width: time.key === "night" ? 46 : 58,
          height: time.key === "night" ? 46 : 58,
          borderRadius: "50%",
          background: time.sun,
          boxShadow: `0 0 0 14px ${ground(time.sun, -skyDim)}38`,
        }} />
        {scene.clouds.map((cloud, index) => (
          <div
            key={`cloud-${index}`}
            className="oh-battle-anim"
            style={{
              position: "absolute",
              left: 0,
              top: cloud.top,
              width: cloud.width,
              height: cloud.height,
              borderRadius: "999px",
              background: ground(cloud.shade ? time.cloudShade : cloudColor, -skyDim),
              animation: `ohBattleCloud ${cloud.duration}s linear infinite`,
              animationDelay: `${cloud.delay}s`,
              opacity: 0.92,
            }}
          >
            <span style={{ position: "absolute", left: "18%", top: "-42%", width: "42%", height: "110%", borderRadius: "50%", background: ground(cloud.shade ? time.cloudShade : cloudColor, -skyDim) }} />
            <span style={{ position: "absolute", left: "48%", top: "-58%", width: "34%", height: "124%", borderRadius: "50%", background: ground(cloud.shade ? time.cloudShade : cloudColor, -skyDim) }} />
          </div>
        ))}
        {scene.birds.map((bird, index) => (
          <div
            key={`bird-${index}`}
            className="oh-battle-anim"
            style={{
              position: "absolute",
              left: 0,
              top: bird.top,
              animation: `ohBattleBird ${bird.duration}s linear infinite`,
              animationDelay: `${bird.delay}s`,
              opacity: 0.75,
            }}
          >
            <Arrow angle={0} color={time.key === "night" ? "#c7d2e0" : "#2c2c30"} size={bird.size} />
          </div>
        ))}
      </div>

      {/* ---- far hills ---- */}
      {scene.hillsFar.map((hill, index) => (
        <div key={`hillf-${index}`} style={{ position: "absolute", left: hill.left, top: hill.top, width: hill.width, height: hill.height, borderRadius: "50% 50% 0 0", background: ground(biome.hillFar, -skyDim) }} />
      ))}
      {scene.hillsNear.map((hill, index) => (
        <div key={`hilln-${index}`} style={{ position: "absolute", left: hill.left, top: hill.top, width: hill.width, height: hill.height, borderRadius: "50% 50% 0 0", background: biome.hillNear }} />
      ))}

      {/* ---- ground ---- */}
      <div style={{ position: "absolute", left: 0, top: horizon - 4, width, height: height - horizon + 4, background: biome.ground, overflow: "hidden" }}>
        <div style={{ position: "absolute", left: 0, top: 0, width, height: Math.round(height * 0.06), background: biome.groundAlt }} />
        {scene.patches.map((patch, index) => (
          <div key={`patch-${index}`} style={{ position: "absolute", left: patch.left, top: patch.top - horizon, width: patch.width, height: patch.height, borderRadius: "50%", background: biome.patch, opacity: 0.55 }} />
        ))}
        {biome.water ? (
          <>
            <div style={{ position: "absolute", left: 0, top: 0, width, height: Math.round(height * 0.1), background: biome.water }} />
            {[16, 44, 72].map((pct) => (
              <div key={`foam-${pct}`} style={{ position: "absolute", left: `${pct}%`, top: Math.round(height * 0.035), width: Math.round(width * 0.1), height: 3, borderRadius: 999, background: biome.foam, opacity: 0.7 }} />
            ))}
          </>
        ) : null}
        {scene.rocks.map((rock, index) => (
          <div key={`rock-${index}`} style={{ position: "absolute", left: rock.left, top: rock.top - horizon, width: rock.size, height: Math.round(rock.size * 0.62), borderRadius: "50%", background: biome.rock }} />
        ))}
        {/* A worn road across the field, flat and wide. */}
        <div style={{
          position: "absolute",
          left: Math.round(width * 0.1),
          top: Math.round(height * 0.2),
          width: Math.round(width * 0.9),
          height: Math.round(height * 0.05),
          background: biome.groundAlt,
          transform: "rotate(-2deg)",
          opacity: 0.7,
        }} />
        {shade > 0 ? <div style={{ position: "absolute", inset: 0, background: `rgba(10,14,24,${shade})` }} /> : null}
      </div>

      {/* ---- trees on the edges ---- */}
      {scene.trees.map((tree, index) => {
        const dims = treeSize(tree);
        const color = index % 2 === 0 ? biome.tree : biome.treeAlt;
        return (
          <div
            key={`tree-${index}`}
            className="oh-battle-anim"
            style={{
              position: "absolute",
              left: tree.x,
              top: tree.y,
              width: dims.crown,
              height: dims.crown + dims.trunkH,
              transformOrigin: "50% 100%",
              animation: `ohBattleSway ${tree.sway}s ease-in-out ${tree.delay}s infinite alternate`,
            }}
          >
            <div style={{ position: "absolute", left: "50%", bottom: 0, width: dims.trunkW, height: dims.trunkH, marginLeft: -dims.trunkW / 2, background: biome.trunk }} />
            <div style={{ position: "absolute", left: 0, bottom: dims.trunkH - 2, width: dims.crown, height: Math.round(dims.crown * 0.78), borderRadius: "50%", background: color }} />
            <div style={{ position: "absolute", left: "20%", bottom: dims.trunkH + Math.round(dims.crown * 0.36), width: "60%", height: Math.round(dims.crown * 0.6), borderRadius: "50%", background: color }} />
          </div>
        );
      })}

      {/* ---- fog bands ---- */}
      {scene.fogBands.map((band, index) => (
        <div
          key={`fog-${index}`}
          className="oh-battle-anim"
          style={{
            position: "absolute",
            left: 0,
            top: band.top,
            width: Math.round(width * 0.62),
            height: band.height,
            borderRadius: "50%",
            background: "rgba(236,240,242,0.34)",
            animation: `ohBattleFog ${band.duration}s linear infinite`,
            animationDelay: `${band.delay}s`,
          }}
        />
      ))}

      {/* ---- rain or snow ---- */}
      {scene.drops.map((drop, index) => (
        <div
          key={`drop-${index}`}
          className="oh-battle-anim"
          style={{
            position: "absolute",
            left: drop.left,
            top: 0,
            width: weather.key === "rain" ? 2 : drop.size + 2,
            height: weather.key === "rain" ? 16 : drop.size + 2,
            borderRadius: weather.key === "rain" ? 1 : "50%",
            background: weather.key === "rain" ? "rgba(214,230,240,0.62)" : "rgba(247,250,252,0.9)",
            animation: `ohBattleFall ${drop.duration}s linear infinite`,
            animationDelay: `${drop.delay}s`,
          }}
        />
      ))}

      {/* ---- the battle itself ---- */}
      {shown.cannonsA.map((cannon, index) => renderCannon(cannon, index, cannonA))}
      {shown.cannonsD.map((cannon, index) => renderCannon(cannon, index + 20, cannonD))}
      {shown.blocksA.map((block, index) => renderBlock(block, index, tokenA))}
      {shown.blocksD.map((block, index) => renderBlock(block, index + 60, tokenD))}

      {shown.balls.map((ball, index) => (
        <div
          key={`ball-${index}`}
          style={{
            position: "absolute",
            left: ball.x - ball.size / 2,
            top: ball.y - ball.size / 2,
            width: ball.size,
            height: ball.size,
            borderRadius: "50%",
            background: ball.kind === "stone" ? "#6b7280" : "#1f2937",
            border: "1px solid rgba(247, 246, 240, 0.75)",
            opacity: ball.opacity,
            pointerEvents: "none",
          }}
        />
      ))}

      {shown.puffs.map((puff, index) => {
        const w = puff.size * 1.25;
        const h = puff.size * 1.05;
        return (
          <svg
            key={`puff-${index}`}
            height={h}
            width={w}
            viewBox="0 0 24 20"
            style={{
              position: "absolute",
              left: puff.x - w / 2,
              top: puff.y - h / 2,
              opacity: puff.opacity,
              pointerEvents: "none",
            }}
          >
            <circle cx="7" cy="11.5" fill={puff.dark} r="5.6" />
            <circle cx="17" cy="12" fill={puff.color} r="5.2" />
            <circle cx="12" cy="8" fill={puff.color} r="6.4" />
            <circle cx="10" cy="6.4" fill={puff.light} r="4.6" />
          </svg>
        );
      })}

      {shown.flashes.map((flash, index) => {
        const cannonFlash = flash.kind === "cannon";
        const viewW = cannonFlash ? 40 : 32;
        const viewH = cannonFlash ? 30 : 24;
        const w = flash.size * (cannonFlash ? 2.6 : 2.2);
        const h = w * (viewH / viewW);
        return (
          <svg
            key={`flash-${index}`}
            height={h}
            width={w}
            viewBox={`0 0 ${viewW} ${viewH}`}
            style={{
              position: "absolute",
              left: flash.x - w / 2,
              top: flash.y - h / 2,
              opacity: flash.opacity,
              transform: `rotate(${flash.angle}rad)`,
              pointerEvents: "none",
            }}
          >
            <polygon
              fill={cannonFlash ? "#fb923c" : "#fde68a"}
              points={cannonFlash ? CANNON_POINTS : MUZZLE_POINTS}
              stroke="#fff7ed"
              strokeLinejoin="round"
              strokeWidth={cannonFlash ? 1.4 : 1.1}
            />
            <polygon
              fill={cannonFlash ? "#fde68a" : "#fffbeb"}
              points={cannonFlash ? "12,14 30,15 12,17" : "9,11 27,12 9,13.5"}
            />
          </svg>
        );
      })}

      {shown.bursts.map((burst, index) => {
        const clash = burst.kind === "clash";
        const w = burst.size * 2;
        return (
          <svg
            key={`burst-${index}`}
            height={w}
            width={w}
            viewBox={clash ? "0 0 40 40" : "0 0 84 84"}
            style={{
              position: "absolute",
              left: burst.x - w / 2,
              top: burst.y - w / 2,
              opacity: burst.opacity,
              transform: `rotate(${burst.rotation}deg)`,
              pointerEvents: "none",
            }}
          >
            {clash ? (
              <g strokeLinecap="round">
                <line stroke="#05080c" strokeWidth="4.6" x1="8" x2="32" y1="9" y2="31" />
                <line stroke="#05080c" strokeWidth="4.6" x1="32" x2="8" y1="9" y2="31" />
                <line stroke="#e5e7eb" strokeWidth="2" x1="8" x2="32" y1="9" y2="31" />
                <line stroke="#e5e7eb" strokeWidth="2" x1="32" x2="8" y1="9" y2="31" />
                <polygon fill="#fde68a" points="20,5 22.5,17.5 35,20 22.5,22.5 20,35 17.5,22.5 5,20 17.5,17.5" stroke="#fff7ed" strokeLinejoin="round" strokeWidth="1.1" />
                <circle cx="20" cy="20" fill="#fffbeb" r="3" />
              </g>
            ) : (
              <g>
                <polygon fill="#fde68a" points={BURST_POINTS} stroke="#fff7ed" strokeLinejoin="round" strokeWidth="2" />
                <circle cx="42" cy="42" fill="#fb923c" r="12" />
                <circle cx="42" cy="42" fill="#fffbeb" r="5.5" />
              </g>
            )}
          </svg>
        );
      })}

      {shown.tag ? (
        <div
          style={{
            position: "absolute",
            left: shown.tag.x,
            top: shown.tag.y,
            transform: `translate(-50%, 0) scale(${shown.tag.scale})`,
            opacity: shown.tag.opacity,
            background: "rgba(5, 8, 12, 0.92)",
            border: `1px solid ${shown.tag.color}`,
            borderRadius: "999px",
            padding: "3px 11px",
            color: shown.tag.color,
            fontSize: "11px",
            fontWeight: 800,
            letterSpacing: "0.04em",
            whiteSpace: "nowrap",
            pointerEvents: "none",
            boxShadow: "0 2px 10px rgba(0, 0, 0, 0.45)",
          }}
        >
          {shown.tag.label}
        </div>
      ) : null}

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

export default BattleWatch;
