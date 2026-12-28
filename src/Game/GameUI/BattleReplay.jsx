/*! Open Historia — Battle System: the battle replay © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "See on map" on a battle opens this top-down replay, about thirteen seconds
// long (settings.replay.durationSeconds), drawn as an original tactical paper
// map: black roads, orange contours, olive town blocks, marsh and wood marks,
// water, and blocks in each nation's own map colour. Blocks depend on each
// side's size and shatter when they take losses; fronts bend; called armies and
// reserves arrive as waves. The fight changes with the era (swords before 1500,
// Napoleonic gunpowder to 1849, later gunpowder after 1850) and the ground is
// drawn from a seeded land type. It plays the five phases from the replay model
// (runtime/battleSystem/replay.js): deploy, fire and advance, clash and flank,
// line breaks, loser retreats. Skip asks for the finished frame; Replay starts
// it again. With Reduce motion on ("Troops marching") it opens on the finished
// frame, so nothing moves.
//
// The replay reads only the battle the engine already stored. It never runs
// the battle rules again and never calls the model. Only the calculated result
// is shown, once the replay reaches its end.

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { formatGameDateReadable } from "../../runtime/gameDates.js";
import { getNationColors } from "../../runtime/assets.js";
import { useMotionReduced } from "../../runtime/motion.js";
import { uiString } from "../../runtime/translator.js";
import { normalizeBattleSystemState } from "../../runtime/battleSystem/state.js";
import { battleReplayFrame, buildBattleReplay } from "../../runtime/battleSystem/replay.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { createOwnerRgbResolver, normalizePoliticalRgb } from "../Map/ownerColors.js";
import { cachedBattleRegions, loadBattleRegions } from "../Map/battleRegionLookup.js";
import { useWorldState } from "../Map/useWorldState.js";
import { OPEN_BATTLE_REPLAY_EVENT } from "./battleReplayStore.js";
import "./battleReplay.css";

const PHASE_TEXT = {
  deploy: "Deploy",
  fireAndAdvance: "Fire and advance",
  clashAndFlank: "Clash and flank",
  lineBreaks: "Line breaks",
  loserRetreats: "Loser retreats",
};
const PAPER = "#f7f5ec";
const NO_BATTLES = Object.freeze([]);

const grouped = (value) => String(Math.max(0, Math.round(Number(value) || 0))).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

const splitTitle = (text, most = 26) => {
  const words = String(text ?? "").split(/\s+/).filter(Boolean);
  if (words.length === 0) return [""];
  const lines = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (line && next.length > most) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines.slice(0, 3);
};

const arrowEndFor = (replay) => {
  const { dx, dy } = replay.retreat;
  const x = replay.width / 2;
  const y = replay.centerY;
  const exit = (value, direction, low, high) => {
    if (direction > 1e-9) return (high - value) / direction;
    if (direction < -1e-9) return (low - value) / direction;
    return Infinity;
  };
  const limit = Math.max(0, Math.min(
    exit(x, dx, 52, replay.width - 52),
    exit(y, dy, 54, replay.height - 54),
  ));
  return { dx, dy, x: x + dx * limit, y: y + dy * limit };
};

const UnitBlock = ({ unit, block }) => {
  const color = unit.color ?? "#2a2723";
  const arm = block.arm ?? unit.arm;
  const w = block.w ?? 28;
  const h = block.h ?? 15;
  const dx = block.dx ?? 0;
  const dy = block.dy ?? 0;
  const x = dx - w / 2;
  const y = dy - h / 2;
  if (block.shape === "wedge") {
    return (
      <g data-oh-br-block={arm} data-oh-br-shape="wedge">
        <polygon points={`${dx},${dy - h / 2} ${dx + w / 2},${dy + h / 2} ${dx - w / 2},${dy + h / 2}`} fill={color} stroke="#30231d" strokeWidth="1.2" />
        <line x1={dx - w * 0.24} y1={dy + h * 0.22} x2={dx + w * 0.24} y2={dy - h * 0.08} stroke="#f9f7ef" strokeWidth="1.9" />
      </g>
    );
  }
  if (arm === "cavalry") {
    return (
      <g data-oh-br-block={arm}>
        <rect x={x} y={y} width={w} height={h} fill={color} stroke="#30231d" strokeWidth="1.1" />
        <polygon points={`${x + w * 0.46},${y} ${x + w},${y} ${x + w},${y + h}`} fill="#f9f7ef" stroke="#30231d" strokeWidth="0.8" />
        <line x1={x + w * 0.24} y1={y + h - 2} x2={x + w * 0.72} y2={y + 2} stroke="#f9f7ef" strokeWidth="1.9" />
      </g>
    );
  }
  if (arm === "artillery") {
    return (
      <g data-oh-br-block={arm} transform={`translate(${dx} ${dy})`}>
        <rect x={-w / 2} y={-h / 2} width={w} height={h} fill="#faf8f0" stroke={color} strokeWidth="2.2" />
        <path d={`M ${-w * 0.25} ${h * 0.22} L ${-w * 0.25} ${-h * 0.22} L ${w * 0.2} ${-h * 0.15} L ${w * 0.2} ${h * 0.15} Z`} fill={color} />
        <circle cx={-w * 0.25} cy="0" r={Math.max(1.8, h * 0.18)} fill="#faf8f0" stroke={color} strokeWidth="1.2" />
      </g>
    );
  }
  return (
    <g data-oh-br-block="infantry">
      <rect x={x} y={y} width={w} height={h} fill={color} stroke="#30231d" strokeWidth="1.1" />
      <line x1={dx} y1={dy - h * 0.28} x2={dx} y2={dy + h * 0.28} stroke="#fbf9f2" strokeWidth="1.3" />
    </g>
  );
};

const Effects = ({ effects }) => (
  <g data-oh-br-effects="" aria-hidden="true">
    {effects.map((effect, index) => {
      const color = effect.color ?? "#cf5c2e";
      if (effect.kind === "smoke") {
        const r = effect.r;
        return (
          <g key={`${effect.kind}:${index}`} data-oh-br-smoke={effect.cloud ? "cloud" : "puff"}>
            <circle cx={effect.x - r * 0.5} cy={effect.y - r * 0.16} r={r * 0.68} fill="#d2ccbd" opacity={effect.opacity * 0.72} />
            <circle cx={effect.x + r * 0.42} cy={effect.y + r * 0.14} r={r * 0.58} fill="#bdb7a8" opacity={effect.opacity * 0.82} />
            <circle cx={effect.x} cy={effect.y} r={r * 0.62} fill="#8f8a80" opacity={effect.opacity} />
          </g>
        );
      }
      if (effect.kind === "dust") {
        return <circle key={`${effect.kind}:${index}`} cx={effect.x} cy={effect.y} r={effect.r} fill={color} opacity={effect.opacity} />;
      }
      if (effect.kind === "flash") {
        return <circle key={`${effect.kind}:${index}`} cx={effect.x} cy={effect.y} r={effect.r} fill="#ffc94d" opacity={effect.opacity} />;
      }
      if (effect.kind === "shard") {
        return (
          <rect
            key={`${effect.kind}:${index}`}
            x={-effect.r}
            y={-effect.r * 0.55}
            width={effect.r * 2}
            height={effect.r * 1.1}
            fill={color}
            stroke="#30231d"
            strokeWidth="0.7"
            opacity={effect.opacity}
            transform={`translate(${effect.x} ${effect.y}) rotate(${effect.rot ?? 0})`}
          />
        );
      }
      if (effect.kind === "clash") {
        return (
          <g key={`${effect.kind}:${index}`} opacity={effect.opacity} transform={`translate(${effect.x} ${effect.y})`}>
            <line x1={-effect.r} y1={-effect.r} x2={effect.r} y2={effect.r} stroke={color} strokeWidth="2" strokeLinecap="round" />
            <line x1={-effect.r} y1={effect.r} x2={effect.r} y2={-effect.r} stroke={color} strokeWidth="2" strokeLinecap="round" />
            <circle cx="0" cy="0" r={Math.max(1.4, effect.r * 0.28)} fill="#fbf9f2" stroke={color} strokeWidth="1" />
          </g>
        );
      }
      return (
        <g key={`${effect.kind}:${index}`} opacity={effect.opacity} transform={`translate(${effect.x} ${effect.y})`}>
          <line x1={-effect.r} y1="0" x2={effect.r} y2="0" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
          <line x1="0" y1={-effect.r} x2="0" y2={effect.r} stroke={color} strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="0" cy="0" r={effect.r * 0.38} fill={color} />
        </g>
      );
    })}
  </g>
);

export const BattleReplayView = ({ replay, still, onClose, onReplay }) => {
  const [elapsed, setElapsed] = useState(still ? replay.durationSeconds : 0);
  const cancelRef = useRef(() => {});
  const closeRef = useRef(null);

  useEffect(() => {
    if (still) return undefined;
    let active = true;
    let frameId = 0;
    let began = null;
    const tick = (now) => {
      if (!active) return;
      if (began === null) began = now;
      const next = Math.min(replay.durationSeconds, (now - began) / 1000);
      setElapsed(next);
      if (next < replay.durationSeconds - 1e-4) frameId = requestAnimationFrame(tick);
    };
    frameId = requestAnimationFrame(tick);
    cancelRef.current = () => {
      active = false;
      cancelAnimationFrame(frameId);
    };
    return () => {
      active = false;
      cancelAnimationFrame(frameId);
    };
  }, [replay, still]);

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  const frame = useMemo(
    () => battleReplayFrame(replay, elapsed),
    [replay, elapsed],
  );
  if (!frame) return null;

  const titleText = uiString("Battle of {{region}}", { region: replay.regionName });
  const titleLines = splitTitle(titleText);
  const longest = Math.max(1, ...titleLines.map((line) => line.length));
  const titleSize = longest > 28 ? 13 : longest > 22 ? 15 : longest > 17 ? 17 : 20;
  const titleYs = titleLines.length === 1 ? [52] : titleLines.length === 2 ? [43, 65] : [35, 55, 75];
  const dateY = titleLines.length === 1 ? 82 : titleLines.length === 2 ? 91 : 98;
  const dateText = formatGameDateReadable(replay.date, "D MMMM YYYY") || replay.date;
  const phaseLabel = PHASE_TEXT[frame.phaseId] ? uiString(PHASE_TEXT[frame.phaseId]) : "";
  const winnerName = replay.winnerOwner || (replay.winnerSide === "attacker" ? uiString("Attacker") : uiString("Defender"));
  const loserSurrenders = replay.result.surrendered && !replay.retreat.hasRetreat;
  const loserColor = replay.sides[replay.loserSide]?.color ?? "#c62822";
  const arrow = replay.retreat.hasRetreat ? arrowEndFor(replay) : null;
  const arrowStart = arrow ? {
    x: replay.width / 2 + arrow.dx * 130,
    y: replay.centerY + arrow.dy * 110,
  } : null;
  const arrowOpacity = frame.phaseId === "loserRetreats"
    ? 0.4 + frame.phaseShare * 0.45
    : frame.phaseId === "lineBreaks" ? 0.35 : 0.22;
  const advanceOpacity = frame.phaseId === "deploy" ? 0.16
    : frame.phaseId === "fireAndAdvance" ? 0.58
      : frame.phaseId === "clashAndFlank" ? 0.68
        : frame.phaseId === "lineBreaks" ? 0.42 : 0.14;
  const skip = () => {
    cancelRef.current?.();
    setElapsed(replay.durationSeconds);
  };

  return (
    <div
      className="oh-br-backdrop"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div className="oh-br-dialog" role="dialog" aria-modal="true" aria-label={uiString("Battle replay")}>
        <div className="oh-br-sheet">
          <div className="oh-br-sides" aria-label={uiString("Battle sides")}>
            {["attacker", "defender"].map((key) => {
              const side = replay.sides[key];
              const role = uiString(key === "attacker" ? "Attacker" : "Defender");
              const swatches = side.ownerColors?.length > 0 ? side.ownerColors : [side.color];
              return (
                <div key={key} className="oh-br-side" data-oh-br-side={key}>
                  <span className="oh-br-swatches" aria-hidden="true">
                    {swatches.map((color, index) => (
                      <i key={`${key}:${index}`} className="oh-br-swatch" style={{ background: color }} />
                    ))}
                  </span>
                  <span className="oh-br-side-role">{role}</span>
                  <strong data-no-translate>{side.ownerLabel || "—"}</strong>
                  <span className="oh-br-side-count">{grouped(side.men)}</span>
                </div>
              );
            })}
          </div>

          <svg
            className="oh-br-map"
            viewBox={`0 0 ${replay.width} ${replay.height}`}
            preserveAspectRatio="xMidYMid meet"
            role="img"
            aria-label={uiString("Battle map")}
            data-oh-br-era={replay.era?.id ?? "gunpowder"}
            data-oh-br-terrain={replay.terrain?.kind ?? "plains"}
          >
            <rect width={replay.width} height={replay.height} fill={PAPER} />

            {replay.terrain.fields.map((field, index) => (
              <polygon
                key={`field:${index}`}
                points={field.points.map((point) => point.join(",")).join(" ")}
                fill="#edf0dc"
                stroke="#d7dabf"
                strokeWidth="1"
              />
            ))}
            {replay.terrain.contours.map((path, index) => (
              <path key={`contour:${index}`} d={path} fill="none" stroke="#c87b52" strokeWidth="1.25" opacity="0.8" />
            ))}
            {replay.terrain.pools?.map((pool, index) => (
              <path key={`pool:${index}`} d={pool.d} fill="#c9d6e4" stroke="#5c6db6" strokeWidth="1.2" opacity="0.8" />
            ))}
            {replay.terrain.river && (
              <path d={replay.terrain.river} fill="none" stroke="#5c6db6" strokeWidth="2.7" strokeLinejoin="round" strokeLinecap="round" />
            )}
            {replay.terrain.roads.map((path, index) => (
              <path key={`road:${index}`} d={path} fill="none" stroke="#201e1a" strokeWidth="2.8" strokeLinejoin="round" strokeLinecap="round" />
            ))}
            {replay.terrain.marsh?.flatMap((cluster, at) => cluster.marks.map((mark, index) => (
              <g key={`marsh:${at}:${index}`} opacity="0.75">
                <line x1={mark[0]} y1={mark[1] + 4} x2={mark[0] - 2} y2={mark[1] - 4} stroke="#6f7e73" strokeWidth="1.2" />
                <line x1={mark[0]} y1={mark[1] + 4} x2={mark[0] + 2} y2={mark[1] - 4} stroke="#6f7e73" strokeWidth="1.2" />
              </g>
            )))}
            {replay.terrain.woods.flatMap((wood, cluster) => wood.marks.map((mark, at) => (
              <path
                key={`wood:${cluster}:${at}`}
                d={`M ${mark[0] - 3.2} ${mark[1] + 3.2} L ${mark[0]} ${mark[1] - 3.4} L ${mark[0] + 3.2} ${mark[1] + 3.2}`}
                fill="none"
                stroke="#7c7f6e"
                strokeWidth="1.2"
                strokeLinejoin="round"
              />
            )))}
            {replay.terrain.towns.map((town, townIndex) => town.blocks.map((block, blockIndex) => (
              <rect
                key={`town:${townIndex}:${blockIndex}`}
                x={block.x}
                y={block.y}
                width={block.w}
                height={block.h}
                transform={`rotate(${block.tilt} ${block.x + block.w / 2} ${block.y + block.h / 2})`}
                fill="#a9ad6b"
                stroke="#55562e"
                strokeWidth="1"
              />
            )))}
            {replay.terrain.labels.map((label, index) => (
              <text
                key={`label:${index}`}
                x={label.x}
                y={label.y}
                textAnchor="middle"
                className={label.primary ? "oh-br-town-label-primary" : "oh-br-town-label"}
                data-no-translate
              >
                {label.name}
              </text>
            ))}

            {(replay.advances ?? []).length > 0 && (
              <g opacity={advanceOpacity} data-oh-br-advances="">
                {replay.advances.map((advance, index) => {
                  const dx = advance.x2 - advance.x1;
                  const dy = advance.y2 - advance.y1;
                  const length = Math.hypot(dx, dy) || 1;
                  const ux = dx / length;
                  const uy = dy / length;
                  const head = Math.max(10, Math.min(20, length * 0.22));
                  const backX = advance.x2 - ux * head;
                  const backY = advance.y2 - uy * head;
                  const wing = head * 0.55;
                  return (
                    <g key={`advance:${index}`} data-oh-br-advance={advance.side}>
                      <line x1={advance.x1} y1={advance.y1} x2={backX} y2={backY} stroke={advance.color} strokeWidth="11" strokeLinecap="round" opacity="0.72" />
                      <polygon points={`${advance.x2},${advance.y2} ${backX - uy * wing},${backY + ux * wing} ${backX + uy * wing},${backY - ux * wing}`} fill={advance.color} stroke="none" opacity="0.86" />
                    </g>
                  );
                })}
              </g>
            )}

            {arrow && (
              <g opacity={arrowOpacity} data-oh-br-retreat-arrow="">
                <line
                  x1={arrowStart.x}
                  y1={arrowStart.y}
                  x2={arrow.x}
                  y2={arrow.y}
                  stroke={loserColor}
                  strokeWidth="2.5"
                  strokeDasharray="7 6"
                  strokeLinecap="round"
                />
                <path
                  d={(() => {
                    const back = { x: arrow.x - arrow.dx * 15, y: arrow.y - arrow.dy * 15 };
                    const wing = 7;
                    return `M ${arrow.x} ${arrow.y} L ${back.x - arrow.dy * wing} ${back.y + arrow.dx * wing} M ${arrow.x} ${arrow.y} L ${back.x + arrow.dy * wing} ${back.y - arrow.dx * wing}`;
                  })()}
                  fill="none"
                  stroke={loserColor}
                  strokeWidth="2.5"
                  strokeLinecap="round"
                />
              </g>
            )}

            {frame.units.filter((unit) => !unit.offscreen && unit.opacity > 0.01).map((unit) => (
              <g
                key={unit.id}
                transform={`translate(${unit.x} ${unit.y}) rotate(${unit.angle + (unit.angleOffset ?? 0)})`}
                opacity={unit.opacity}
                data-oh-br-unit={unit.id}
                data-oh-br-side={unit.side}
                data-oh-br-arm={unit.arm}
                data-oh-br-formation={unit.formation || "line"}
                data-oh-br-fate={unit.fate}
                data-oh-br-reinforcement={unit.reinforcement || "line"}
                data-oh-br-shattered={unit.shattered ? "true" : "false"}
              >
                {unit.blocks.map((block) => <UnitBlock key={block.id} block={block} unit={unit} />)}
              </g>
            ))}
            <Effects effects={frame.effects} />

            <g transform="translate(928 22)">
              <rect width="244" height="106" fill="#fbfaf5" stroke="#c9231d" strokeWidth="2.2" />
              {titleLines.map((line, index) => (
                <text
                  key={`title:${index}`}
                  x="122"
                  y={titleYs[index] ?? 52}
                  textAnchor="middle"
                  className="oh-br-title"
                  style={{ fontSize: `${titleSize}px` }}
                >
                  {line}
                </text>
              ))}
              {dateText && <text x="122" y={dateY} textAnchor="middle" className="oh-br-date">{dateText}</text>}
            </g>
          </svg>
        </div>

        <div className="oh-br-bottom">
          <div className="oh-br-status">
            <div className="oh-br-phase-row" aria-live="polite">
              {replay.phases.map((phase, index) => {
                const done = frame.finished || index < frame.phaseIndex;
                const current = !frame.finished && index === frame.phaseIndex;
                return (
                  <span
                    key={phase.id}
                    className={`oh-br-step${done ? " is-done" : ""}${current ? " is-current" : ""}`}
                  >
                    {uiString(PHASE_TEXT[phase.id] ?? phase.id)}
                  </span>
                );
              })}
            </div>
            {frame.finished ? (
              <div className="oh-br-result" data-oh-br-result="">
                <strong>{uiString("{{winner}} wins", { winner: winnerName })}</strong>
                {replay.retreat.hasRetreat && (
                  <span>{uiString("Retreats to {{region}}", { region: replay.retreat.targetName || replay.retreat.targetId })}</span>
                )}
                {loserSurrenders && <span>{uiString("The loser surrenders.")}</span>}
                <span>{uiString("Attacker losses")}: {grouped(replay.result.attackerLoss)}</span>
                <span>{uiString("Defender losses")}: {grouped(replay.result.defenderLoss)}</span>
              </div>
            ) : (
              <div className="oh-br-caption" aria-live="polite">{phaseLabel}</div>
            )}
          </div>
          <div className="oh-br-actions">
            {!still && !frame.finished && (
              <button type="button" className="oh-br-button" onClick={skip}>{uiString("Skip")}</button>
            )}
            {!still && frame.finished && (
              <button type="button" className="oh-br-button" onClick={onReplay}>
                {uiString("Replay")}
              </button>
            )}
            <button ref={closeRef} type="button" className="oh-br-button is-primary" onClick={onClose}>
              {uiString("Close")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

const BattleReplay = () => {
  const rawBattles = useRuntimeState("world", (world) => world?.battleSystem?.battles ?? null);
  const { polityOverrides } = useWorldState();
  const battles = useMemo(
    () => (Array.isArray(rawBattles) && rawBattles.length > 0
      ? normalizeBattleSystemState({ battles: rawBattles })?.battles ?? NO_BATTLES
      : NO_BATTLES),
    [rawBattles],
  );
  const [request, setRequest] = useState(null);
  const [regions, setRegions] = useState(cachedBattleRegions);
  const [playNonce, setPlayNonce] = useState(0);
  const [colors, setColors] = useState({});
  const still = useMotionReduced("troops");

  useEffect(() => {
    let cancelled = false;
    let generation = 0;
    const refresh = () => {
      const current = ++generation;
      getNationColors()
        .then((next) => {
          if (!cancelled && current === generation) setColors(next && typeof next === "object" ? next : {});
        })
        .catch(() => {});
    };
    refresh();
    const onRefresh = () => refresh();
    window.addEventListener("oh:colors-updated", onRefresh);
    window.addEventListener("oh:active-game-changed", onRefresh);
    return () => {
      cancelled = true;
      window.removeEventListener("oh:colors-updated", onRefresh);
      window.removeEventListener("oh:active-game-changed", onRefresh);
    };
  }, []);

  const resolveOwnerRgb = useMemo(
    () => createOwnerRgbResolver(colors, polityOverrides),
    [colors, polityOverrides],
  );
  const colorOf = useCallback((owner) => {
    const rgb = normalizePoliticalRgb(resolveOwnerRgb(owner));
    return rgb ? `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})` : null;
  }, [resolveOwnerRgb]);

  useEffect(() => {
    const onOpen = (event) => {
      const battleId = String(event?.detail?.battleId ?? "").trim();
      if (!battleId) return;
      setRegions(cachedBattleRegions());
      setRequest({ battleId });
    };
    window.addEventListener(OPEN_BATTLE_REPLAY_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_BATTLE_REPLAY_EVENT, onOpen);
  }, []);

  useEffect(() => {
    if (!request || cachedBattleRegions().points.size > 0) return undefined;
    let live = true;
    loadBattleRegions().then((next) => {
      if (live && next && next.points.size > 0) setRegions(next);
    });
    return () => { live = false; };
  }, [request]);

  const battle = useMemo(
    () => (request ? battles.find((row) => row.id === request.battleId) ?? null : null),
    [battles, request],
  );
  const replay = useMemo(
    () => (battle ? buildBattleReplay(battle, { points: regions.points, names: regions.names, colorOf }) : null),
    [battle, regions, colorOf],
  );
  const close = useCallback(() => setRequest(null), []);

  useEffect(() => {
    if (!request) return undefined;
    const onKey = (event) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [request, close]);

  if (!request || !battle || !replay || typeof document === "undefined") return null;

  return createPortal(
    <BattleReplayView
      key={`${battle.id}:${regions.points.size}:${still ? "still" : playNonce}`}
      replay={replay}
      still={still}
      onClose={close}
      onReplay={() => setPlayNonce((value) => value + 1)}
    />,
    document.body,
  );
};

export default BattleReplay;
