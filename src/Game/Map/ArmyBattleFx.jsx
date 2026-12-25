/*! Open Historia — the clash animation of a battle on the map © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// When a turn brings new battles, the two army counters charge at each other
// over the map: a short lunge, dust, a clash burst, rising smoke, the loser
// driven back, and a verdict tag. Everything is drawn in a screen overlay with
// flat shapes (no gradients) and the counters as small images (armyTokens.js).
// It does not touch the map's own layers or camera.
//
// Which battles play, and how big, is runtime/armyFx.js: the player's own
// battles get the whole show with the verdict tag; other battles that are on
// screen get the burst and smoke only; battles off screen get nothing (their
// pin stays on the map). Any click ends the show at once. With Reduce motion
// the counters do not move: the smoke and the verdict tag fade in and out.
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useMap } from "react-map-gl/maplibre";
import { useWorldState } from "./useWorldState.js";
import { getPlayerCode } from "./unitsController.js";
import { getNationColors } from "../../runtime/assets.js";
import { ARMY_FX_FULL, clashPuffs, newBattleFxQueue } from "../../runtime/armyFx.js";
import { createOwnerRgbResolver, ownerDisplayCss } from "./ownerColors.js";
import { ARMY_FALLBACK_COLOR, armyArmOf, armyTokenDataUrl } from "./armyTokens.js";

const FULL_MS = 2300;
const SMALL_MS = 1250;
const STILL_MS = 1500;
const TOKEN_PX = 62; // screen size of the counter image in the overlay

const clamp01 = (value) => Math.min(1, Math.max(0, value));
const lerp = (a, b, p) => a + (b - a) * p;
const lerpPoint = (a, b, p) => ({ x: lerp(a.x, b.x, p), y: lerp(a.y, b.y, p) });
const easeIn = (p) => p * p;
const easeOut = (p) => 1 - (1 - p) * (1 - p);

const VERDICT_COLOR = Object.freeze({
  "Decisive victory": "#fcd34d",
  Victory: "#e5e7eb",
  "Pyrrhic victory": "#d6b28a",
  Stalemate: "#cbd5e1",
});

const stillMotion = () => {
  try {
    return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  } catch {
    return false;
  }
};

const ArmyBattleFx = () => {
  const { current: mapRef } = useMap();
  const map = mapRef?.getMap?.() ?? mapRef ?? null;
  const { armyBattles = [], polityOverrides } = useWorldState();
  const [colorMap, setColorMap] = useState({});
  const [played, setPlayed] = useState(null);
  const [frame, setFrame] = useState(0);
  const [tick, setTick] = useState(0);
  const knownRef = useRef(null);
  const queueRef = useRef([]);
  const mapRefLocal = useRef(map);
  mapRefLocal.current = map;
  const resolveRef = useRef(null);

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

  const resolveOwnerRgb = useMemo(
    () => createOwnerRgbResolver(colorMap, polityOverrides),
    [colorMap, polityOverrides],
  );
  resolveRef.current = resolveOwnerRgb;

  // The counter images and screen places for one battle, read once when its
  // turn to play comes.
  const buildShow = (battle, mode) => {
    const instance = mapRefLocal.current;
    const container = instance?.getContainer?.();
    const rect = container?.getBoundingClientRect?.() ?? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
    const project = (lng, lat) => {
      const point = instance?.project?.({ lng, lat });
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
      return { x: rect.left + point.x, y: rect.top + point.y };
    };
    const location = battle.location || {};
    const midLng = Number(location.lng);
    const midLat = Number(location.lat);
    const hasMid = Number.isFinite(midLng) && Number.isFinite(midLat);
    const started = battle.started || {};
    const pointLL = (value, fallbackLng, fallbackLat) => (
      Number.isFinite(Number(value?.lng)) && Number.isFinite(Number(value?.lat))
        ? { lng: Number(value.lng), lat: Number(value.lat) }
        : { lng: fallbackLng, lat: fallbackLat }
    );
    const baseLng = hasMid ? midLng : 0;
    const baseLat = hasMid ? midLat : 0;
    const aLL = pointLL(started.attacker, baseLng - 1.1, baseLat + 0.4);
    const dLL = pointLL(started.defender, baseLng + 1.1, baseLat - 0.4);
    const center = project(baseLng, baseLat);
    const a = project(aLL.lng, aLL.lat) || { x: rect.left + rect.width / 2 - 90, y: rect.top + rect.height / 2 };
    const d = project(dLL.lng, dLL.lat) || { x: rect.left + rect.width / 2 + 90, y: rect.top + rect.height / 2 };
    const mid = center || { x: (a.x + d.x) / 2, y: (a.y + d.y) / 2 };

    const tokenFor = (side) => {
      const rgb = ownerDisplayCss(resolveRef.current, side?.country, ARMY_FALLBACK_COLOR);
      return armyTokenDataUrl({
        rgb,
        routed: side?.outcome !== "victory",
        arm: armyArmOf(side?.divisions),
      });
    };
    const still = stillMotion();
    const isFull = mode === ARMY_FX_FULL;
    const label = String(battle?.verdict?.label || "Victory");
    const puffs = clashPuffs(battle.id, battle.totalMenBefore);
    return {
      a,
      d,
      mid,
      still,
      mode,
      full: isFull,
      duration: still ? (isFull ? STILL_MS : 1000) : (isFull ? FULL_MS : SMALL_MS),
      tokenA: tokenFor(battle.sides?.attacker),
      tokenD: tokenFor(battle.sides?.defender),
      puffs: isFull ? puffs : puffs.slice(0, 5),
      winner: battle.winner === "defender" ? "defender" : "attacker",
      verdict: { label, color: VERDICT_COLOR[label] || "#fcd34d" },
    };
  };

  // New battles since the last look join the queue (runtime/armyFx.js).
  useEffect(() => {
    if (knownRef.current === null) {
      knownRef.current = new Set((Array.isArray(armyBattles) ? armyBattles : []).map((battle) => battle?.id).filter(Boolean));
      return;
    }
    let bounds = null;
    try {
      bounds = mapRefLocal.current?.getBounds?.() ?? null;
    } catch {
      bounds = null;
    }
    const onScreen = (battle) => {
      const lng = Number(battle?.location?.lng);
      const lat = Number(battle?.location?.lat);
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
      if (!bounds?.contains) return true;
      return bounds.contains([lng, lat]);
    };
    const { known, queue } = newBattleFxQueue(armyBattles, knownRef.current, { player: getPlayerCode() || "", onScreen });
    knownRef.current = known;
    if (queue.length) {
      queueRef.current.push(...queue);
      setTick((value) => value + 1);
    }
  }, [armyBattles]);

  // Start the next queued battle when nothing is playing.
  useEffect(() => {
    if (played || !queueRef.current.length) return;
    const next = queueRef.current.shift();
    let show;
    try {
      show = buildShow(next.battle, next.mode);
    } catch (error) {
      console.warn("[armies] the battle animation could not start.", error);
      return;
    }
    setFrame(0);
    setPlayed({ ...show, startedAt: typeof performance !== "undefined" ? performance.now() : Date.now() });
  }, [tick, played]);

  // Run the clock; when the show is over, clear it so the next can start.
  useEffect(() => {
    if (!played) return undefined;
    let raf = 0;
    const step = () => {
      const now = typeof performance !== "undefined" ? performance.now() : Date.now();
      const t = now - played.startedAt;
      if (t >= played.duration + 120) {
        setPlayed(null);
        setTick((value) => value + 1);
        return;
      }
      setFrame(t);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [played]);

  if (!played) return null;

  const { a, d, mid, tokenA, tokenD, puffs, still, full, duration, winner, verdict } = played;
  const t = Math.min(frame, duration);
  const dx = mid.x - a.x;
  const dy = mid.y - a.y;
  const dist = Math.hypot(dx, dy) || 1;
  const ux = dx / dist;
  const uy = dy / dist;
  const gapHalf = 15;
  const stopA = { x: mid.x - ux * gapHalf, y: mid.y - uy * gapHalf };
  const stopD = { x: mid.x + ux * gapHalf, y: mid.y + uy * gapHalf };
  const loserIsAttacker = winner === "defender";
  let aPos = a;
  let dPos = d;
  let tiltA = 0;
  let tiltD = 0;
  let shakeX = 0;
  let shakeY = 0;
  let opacity = 1;
  let burst = 0;
  let tagP = 0;

  if (still) {
    opacity = 1 - clamp01(t / Math.max(1, duration - 200));
  } else {
    const lungeEnd = full ? 450 : 380;
    if (t <= lungeEnd) {
      const p = easeIn(clamp01(t / lungeEnd));
      aPos = lerpPoint(a, stopA, p);
      dPos = lerpPoint(d, stopD, p);
    } else {
      aPos = stopA;
      dPos = stopD;
    }
    if (t > lungeEnd && t < lungeEnd + 220) {
      const q = (t - lungeEnd) / 220;
      const amp = (1 - q) * 2.4;
      shakeX = Math.sin(t * 0.16) * amp;
      shakeY = Math.cos(t * 0.11) * amp;
    }
    const recoilStart = full ? 650 : 520;
    const recoilEnd = recoilStart + 520;
    if (t > recoilStart) {
      const p = easeOut(clamp01((t - recoilStart) / (recoilEnd - recoilStart))) * 0.85;
      if (loserIsAttacker) {
        aPos = lerpPoint(stopA, a, p);
        tiltA = -7 * p;
      } else {
        dPos = lerpPoint(stopD, d, p);
        tiltD = 7 * p;
      }
    }
    const fadeStart = duration - 140;
    if (t > fadeStart) opacity = 1 - clamp01((t - fadeStart) / 140);
    if (t >= 430 && t <= 690) burst = Math.sin(clamp01((t - 430) / 260) * Math.PI);
    if (full && t >= 1550) tagP = clamp01((t - 1550) / 260);
  }

  const skip = () => {
    setPlayed(null);
    setTick((value) => value + 1);
  };

  return (
    <div
      onClick={full ? skip : undefined}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 9000,
        pointerEvents: full ? "auto" : "none",
        cursor: full ? "pointer" : undefined,
      }}
    >
      {puffs.map((puff, index) => {
        const delay = full ? puff.delay : puff.delay * 0.6;
        const life = puff.tone === "dust" ? 620 : 900;
        const age = t - delay;
        if (age < 0 || age > life) return null;
        const p = age / life;
        const size = puff.size * (0.7 + p * 0.9);
        const rise = puff.rise * (puff.tone === "smoke" ? p : p * 0.6);
        const puffOpacity = (puff.tone === "smoke" ? 0.4 : 0.5) * (1 - p) * (still ? 0.7 : 1);
        return (
          <div
            key={`puff-${index}`}
            style={{
              position: "fixed",
              left: mid.x + puff.dx - size / 2 + p * puff.dx * 0.3,
              top: mid.y + puff.dy - size / 2 - rise,
              width: size,
              height: size,
              borderRadius: "50%",
              background: puff.tone === "dust" ? "rgb(176, 146, 112)" : "rgb(150, 150, 150)",
              opacity: puffOpacity,
              pointerEvents: "none",
            }}
          />
        );
      })}

      {burst > 0 ? (
        <svg
          height="84"
          style={{ position: "fixed", left: mid.x - 42, top: mid.y - 42, opacity: burst, pointerEvents: "none" }}
          viewBox="0 0 84 84"
          width="84"
        >
          <polygon
            fill="#fde68a"
            points="42,4 50,30 78,24 58,42 78,60 50,54 42,80 34,54 6,60 26,42 6,24 34,30"
            stroke="#f7f6f0"
            strokeLinejoin="round"
            strokeWidth="2"
          />
        </svg>
      ) : null}

      <img
        alt=""
        draggable={false}
        src={tokenA}
        style={{
          position: "fixed",
          left: aPos.x - TOKEN_PX / 2,
          top: aPos.y - TOKEN_PX / 2,
          width: TOKEN_PX,
          height: TOKEN_PX,
          opacity,
          transform: `translate(${shakeX}px, ${shakeY}px) rotate(${tiltA}deg)`,
          pointerEvents: "none",
          userSelect: "none",
        }}
      />
      <img
        alt=""
        draggable={false}
        src={tokenD}
        style={{
          position: "fixed",
          left: dPos.x - TOKEN_PX / 2,
          top: dPos.y - TOKEN_PX / 2,
          width: TOKEN_PX,
          height: TOKEN_PX,
          opacity,
          transform: `translate(${shakeX}px, ${shakeY}px) rotate(${tiltD}deg)`,
          pointerEvents: "none",
          userSelect: "none",
        }}
      />

      {full && tagP > 0 ? (
        <div
          style={{
            position: "fixed",
            left: mid.x,
            top: mid.y - 78,
            transform: `translate(-50%, 0) scale(${0.7 + 0.3 * tagP})`,
            opacity: tagP,
            background: "rgba(5, 8, 12, 0.92)",
            border: `1px solid ${verdict.color}`,
            borderRadius: "999px",
            padding: "3px 11px",
            color: verdict.color,
            fontSize: "11px",
            fontWeight: 800,
            letterSpacing: "0.04em",
            whiteSpace: "nowrap",
            pointerEvents: "none",
            boxShadow: "0 2px 10px rgba(0, 0, 0, 0.45)",
          }}
        >
          {verdict.label}
        </div>
      ) : null}
    </div>
  );
};

export default ArmyBattleFx;
