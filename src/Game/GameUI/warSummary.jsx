/*! Open Historia — the war summary shown when a war ends © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// When a war the player is in ends, its record (runtime/warSummary.js,
// world.warSummaries) is put before the player once as the turn is over
// (WarSummariesAuto, mounted beside the war room: main.jsx): who fought, the
// men mobilised, the casualties, the battles won and lost, the places taken,
// the best generals of each side, and the short history of the war the AI
// writes for the record (AI/warStory.js). It shows the facts at once and fills
// in the history when it arrives; with no AI the facts stand on their own.
// It stays to be read again from the list in the country's Diplomacy pane
// (WarSummariesList, stats.jsx).

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useLibraryState, useActiveGameCountry } from "../../runtime/library.js";
import { formatGameDateReadable } from "../../runtime/gameDates.js";
import { SAFE_BOTTOM, SAFE_TOP } from "../../runtime/mobileUi.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { mutateWorldState } from "../../runtime/gameState.js";
import { normalizeWarSummaries, warSummariesForCountry, withWarStory } from "../../runtime/warSummary.js";
import { generateWarStory } from "../AI/warStory.js";
import { AMBER, BONE, BONE_FAINT, BONE_SOFT, RED, STEEL, keyStyle, linkStyle, plateStyle, rivetStyle, stencilStyle, trayStyle } from "./warRoomTheme.js";
import { useTurnRunning } from "./useTurnRunning.js";

// Asks for a summary to be opened, by its id (WarSummariesList).
export const OPEN_WAR_SUMMARY_EVENT = "oh:war-summary-open";
const SEEN_KEY = "oh:war-summary-seen";
const SEEN_MOST = 40;
const readSeen = () => {
  try {
    const kept = JSON.parse(globalThis.localStorage?.getItem(SEEN_KEY) ?? "[]");
    return Array.isArray(kept) ? kept : [];
  } catch {
    return [];
  }
};
const markSeen = (id) => {
  try {
    globalThis.localStorage?.setItem(SEEN_KEY, JSON.stringify([...readSeen().filter((entry) => entry !== id), id].slice(-SEEN_MOST)));
  } catch { /* not kept: it may be shown again */ }
};

// The history is asked for once per summary this session; a failed request is
// not asked again, so a missing AI or a refused request never loops.
const storyAsked = new Set();
const storyFailed = new Set();

const number = (value) => (Number(value) > 0 ? Math.round(Number(value)).toLocaleString("en-US") : "0");
const Who = ({ name }) => <span data-no-translate style={{ color: BONE, fontWeight: 700 }}>{name}</span>;
const SectionTitle = ({ children }) => (
  <div style={{ ...stencilStyle, color: BONE_SOFT, fontSize: "0.68rem", letterSpacing: "0.16em", marginBottom: "0.3rem" }}>{children}</div>
);

const termsLine = (territory) => {
  if (territory === "restored") return "The peace restored the old borders: every place went back to its owner.";
  if (territory === "as held") return "The peace kept the ground each side held.";
  return "The war ended with no land terms.";
};

// A number with its label, a cell in the war's facts.
const Fact = ({ label, children }) => (
  <div style={{ minWidth: 0 }}>
    <div style={{ color: BONE_FAINT, fontSize: "0.62rem", letterSpacing: "0.06em", textTransform: "uppercase" }}>{label}</div>
    <div style={{ color: BONE, fontSize: "0.76rem", lineHeight: 1.4, overflowWrap: "anywhere" }}>{children}</div>
  </div>
);

// One general's record: name, army, title if earned, and what he did.
const GeneralRow = ({ general, accent }) => (
  <div style={{ borderTop: `1px solid ${STEEL.seam}`, borderLeft: `3px solid ${accent}`, padding: "0.36rem 0 0.36rem 0.5rem", marginTop: "0.36rem" }}>
    <div style={{ alignItems: "baseline", display: "flex", flexWrap: "wrap", gap: "0.35rem 0.5rem", justifyContent: "space-between" }}>
      <span data-no-translate style={{ color: BONE, fontSize: "0.78rem", fontWeight: 750, minWidth: 0, overflowWrap: "anywhere" }}>{general.name}</span>
      {general.title ? (
        <span data-no-translate style={{ border: `1px solid ${AMBER}`, borderRadius: "3px", color: AMBER, fontSize: "0.6rem", fontWeight: 800, letterSpacing: "0.05em", padding: "0.06rem 0.34rem" }}>{general.title}</span>
      ) : null}
    </div>
    <div style={{ color: BONE_SOFT, fontSize: "0.68rem", lineHeight: 1.4, marginTop: "0.08rem", overflowWrap: "anywhere" }}>
      <span data-no-translate>{[general.country, general.armyName].filter(Boolean).join(" · ")}</span>
    </div>
    <div style={{ color: BONE_SOFT, fontSize: "0.7rem", lineHeight: 1.5 }}>
      Battles: <span data-no-translate>{number(general.battles)}</span> · Won: <span data-no-translate>{number(general.wins)}</span> · Lost: <span data-no-translate>{number(general.losses)}</span> · Men led: <span data-no-translate>{number(general.menCommanded)}</span> · Enemy losses: <span data-no-translate>{number(general.enemyLost)}</span>{Number(general.placesTaken) > 0 ? <> · Places taken: <span data-no-translate>{number(general.placesTaken)}</span></> : null}
    </div>
  </div>
);

// One war's record, on the war room's steel plate.
export const WarSummaryReport = ({ summary, onClose, writing = false }) => {
  useEffect(() => {
    const onKey = (event) => {
      if (event.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const [first, second] = summary.rows;
  const sides = [first, second];
  const started = formatGameDateReadable(summary.startedDate) || summary.startedDate;
  const ended = formatGameDateReadable(summary.date) || summary.date;
  const duration = Number(summary.durationDays) > 0 ? `${number(summary.durationDays)} days` : "";
  const turns = Number(summary.round) > 0 ? `${number(summary.round)} turns` : "";
  const length = [duration, turns].filter(Boolean).join(" · ");
  const storyParagraphs = summary.story?.text
    ? String(summary.story.text).split(/\n+/).map((line) => line.trim()).filter(Boolean)
    : [];
  const hasRecords = Boolean(summary.biggestBattle || summary.bloodiestDay || summary.longestSiege);
  return (
    <div role="presentation" onClick={onClose} style={{ alignItems: "center", background: "rgba(3,5,8,0.62)", display: "flex", inset: 0, justifyContent: "center", padding: `calc(0.5rem + ${SAFE_TOP}) 0.5rem calc(0.5rem + ${SAFE_BOTTOM})`, position: "fixed", zIndex: 10060 }}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="War summary"
        data-oh-war-summary=""
        onClick={(event) => event.stopPropagation()}
        style={{ ...plateStyle(), border: `2px solid ${STEEL.seam}`, borderRadius: "5px", borderTop: `4px solid ${RED}`, boxShadow: `inset 0 1px 0 ${STEEL.lip}, 0 12px 40px rgba(0,0,0,0.6)`, boxSizing: "border-box", color: BONE, display: "flex", flexDirection: "column", fontFamily: "sans-serif", maxHeight: "100%", maxWidth: "36rem", overflow: "hidden", position: "relative", width: "100%" }}
      >
        <span aria-hidden="true" style={rivetStyle({ left: "0.4rem", top: "0.4rem" }, "0.5rem")} />
        <span aria-hidden="true" style={rivetStyle({ right: "0.4rem", top: "0.4rem" }, "0.5rem")} />
        <div style={{ alignItems: "flex-start", borderBottom: `2px solid ${STEEL.seam}`, display: "flex", gap: "0.6rem", padding: "0.75rem 1.1rem 0.6rem" }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ ...stencilStyle, color: BONE_SOFT, fontSize: "0.68rem", letterSpacing: "0.2em" }}>War summary</div>
            <div data-no-translate style={{ ...stencilStyle, color: BONE, fontSize: "1.15rem", letterSpacing: "0.12em", marginTop: "0.15rem", overflowWrap: "anywhere" }}>{summary.title}</div>
            <div style={{ color: BONE_SOFT, fontSize: "0.74rem", marginTop: "0.2rem", overflowWrap: "anywhere" }}>
              <span data-no-translate>{summary.sides[0].join(", ")}</span> against <span data-no-translate>{summary.sides[1].join(", ")}</span>
            </div>
            <div style={{ color: BONE_FAINT, fontSize: "0.7rem", marginTop: "0.12rem" }}>
              {started ? <>{started} to {ended}</> : <>{ended || summary.date}</>}{length ? <> · {length}</> : null}
            </div>
          </div>
          <button type="button" className="oh-tap" onClick={onClose} aria-label="Close the war summary" title="Close the war summary" style={{ ...keyStyle(false, false), padding: "0.42rem 0.55rem" }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19" /></svg>
          </button>
        </div>
        <div style={{ overflowY: "auto", padding: "0.7rem 1.1rem 1rem" }}>
          <div style={{ color: BONE_SOFT, fontSize: "0.76rem", lineHeight: 1.45 }}>{termsLine(summary.territory)}</div>
          {sides.map((row, at) => (
            <div key={at} style={{ ...trayStyle(false), borderLeft: `3px solid ${at === 0 ? AMBER : "#e0454d"}`, marginTop: at === 0 ? "0.7rem" : "0.5rem", padding: "0.5rem 0.6rem" }}>
              <div style={{ ...stencilStyle, color: BONE, fontSize: "0.8rem", overflowWrap: "anywhere" }}>
                <Who name={row.lead} />{row.members.length > 1 ? <span style={{ color: BONE_SOFT, fontWeight: 500 }}> and {row.members.slice(1).join(", ")}</span> : null}
              </div>
              <div style={{ color: BONE_SOFT, fontSize: "0.74rem", lineHeight: 1.5, marginTop: "0.25rem" }}>
                Mobilised: <span data-no-translate>{number(row.mobilised)}</span> men · Casualties: <span data-no-translate>{number(row.casualties)}</span> · Battles won: <span data-no-translate>{number(row.battlesWon)}</span>, lost: <span data-no-translate>{number(row.battlesLost)}</span>
              </div>
              <div style={{ color: BONE_SOFT, fontSize: "0.74rem", lineHeight: 1.5 }}>
                Still under arms at the end: <span data-no-translate>{number(row.menLeft)}</span> men
                {Number(row.peakMen) > 0 ? <> · Most in the field at once: <span data-no-translate>{number(row.peakMen)}</span></> : null}
                {Number(row.weariness) > 0 ? <> · War weariness: <span data-no-translate>{number(row.weariness)}</span> of 100</> : null}
              </div>
              {row.capitalsTaken?.length ? (
                <div style={{ color: BONE_SOFT, fontSize: "0.74rem", lineHeight: 1.5 }}>
                  Capitals taken: <span data-no-translate>{row.capitalsTaken.join(", ")}</span>
                </div>
              ) : null}
              <div style={{ color: BONE_SOFT, fontSize: "0.74rem", lineHeight: 1.5 }}>
                {row.captured.length > 0
                  ? <>Places taken: <span data-no-translate>{row.captured.join(", ")}</span></>
                  : <>Took no place.</>}
              </div>
            </div>
          ))}
          {hasRecords ? (
            <div style={{ ...trayStyle(false), marginTop: "0.7rem", padding: "0.5rem 0.6rem" }}>
              <SectionTitle>Records of the war</SectionTitle>
              <div style={{ display: "grid", gap: "0.4rem 0.7rem", gridTemplateColumns: "repeat(auto-fit, minmax(7.4rem, 1fr))" }}>
                {summary.biggestBattle ? (
                  <Fact label="Biggest battle">
                    <span data-no-translate>{summary.biggestBattle.name}</span>
                    <div style={{ color: BONE_SOFT, fontSize: "0.68rem" }}>
                      {[formatGameDateReadable(summary.biggestBattle.date) || summary.biggestBattle.date, summary.biggestBattle.place].filter(Boolean).join(" · ")}
                      {Number(summary.biggestBattle.men) > 0 ? <><br /><span data-no-translate>{number(summary.biggestBattle.men)}</span> men engaged</> : null}
                    </div>
                  </Fact>
                ) : null}
                {summary.bloodiestDay ? (
                  <Fact label="Bloodiest day">
                    <span>{formatGameDateReadable(summary.bloodiestDay.date) || summary.bloodiestDay.date}</span>
                    <div style={{ color: BONE_SOFT, fontSize: "0.68rem" }}><span data-no-translate>{number(summary.bloodiestDay.men)}</span> men lost</div>
                  </Fact>
                ) : null}
                {summary.longestSiege ? (
                  <Fact label="Longest siege">
                    <span data-no-translate>{summary.longestSiege.city}</span>
                    <div style={{ color: BONE_SOFT, fontSize: "0.68rem" }}><span data-no-translate>{number(summary.longestSiege.days)}</span> days</div>
                  </Fact>
                ) : null}
              </div>
            </div>
          ) : null}
          {summary.generals?.length ? (
            <div style={{ ...trayStyle(false), marginTop: "0.7rem", padding: "0.5rem 0.6rem" }}>
              <SectionTitle>Best generals</SectionTitle>
              {sides.map((row, at) => {
                const mine = summary.generals.filter((general) => general.side === at);
                if (!mine.length) return null;
                return (
                  <div key={at} style={{ marginTop: at === 0 ? 0 : "0.4rem" }}>
                    <div style={{ color: BONE_SOFT, fontSize: "0.68rem", fontWeight: 700, overflowWrap: "anywhere" }}>
                      <Who name={row.lead} />
                    </div>
                    {mine.map((general) => <GeneralRow key={general.key} general={general} accent={at === 0 ? AMBER : "#e0454d"} />)}
                  </div>
                );
              })}
            </div>
          ) : null}
          {storyParagraphs.length || writing ? (
            <div style={{ ...trayStyle(false), marginTop: "0.7rem", padding: "0.5rem 0.6rem" }}>
              <SectionTitle>The history of the war</SectionTitle>
              {storyParagraphs.length ? (
                <div data-no-translate style={{ color: BONE, display: "grid", gap: "0.5rem", fontSize: "0.78rem", lineHeight: 1.55 }}>
                  {storyParagraphs.map((paragraph, index) => <p key={index} style={{ margin: 0 }}>{paragraph}</p>)}
                </div>
              ) : (
                <div className="oh-writing-history" style={{ color: BONE_SOFT, fontSize: "0.74rem", fontStyle: "italic" }}>Writing the history…</div>
              )}
            </div>
          ) : null}
          <div style={{ marginTop: "0.9rem" }}>
            <button type="button" className="oh-tap" onClick={onClose} style={keyStyle(false, false)}>Close</button>
          </div>
        </div>
      </div>
    </div>
  );
};

// Puts a war's summary before the player once, as the war ends, and opens one when asked (OPEN_WAR_SUMMARY_EVENT).
// Not while a turn is being worked out and shown. Writes the war's history once for a new summary.
export const WarSummariesAuto = () => {
  const world = useRuntimeState("world");
  const gameDate = useRuntimeState("game", (game) => String(game?.gameDate || game?.startDate || ""));
  const language = useRuntimeState("game", (game) => String(game?.language || ""));
  const { activeGame } = useLibraryState();
  const mine = useActiveGameCountry();
  const turnRunning = useTurnRunning(true);
  const [asked, setAsked] = useState("");
  const [closed, setClosed] = useState(0);
  const [writingId, setWritingId] = useState("");
  const mountedRef = useRef(true);
  useEffect(() => () => { mountedRef.current = false; }, []);
  const summaries = useMemo(() => warSummariesForCountry(world, mine), [world, mine]);
  const due = useMemo(() => {
    if (turnRunning) return null;
    const seen = new Set(readSeen());
    return summaries.find((entry) => !seen.has(entry.id)) ?? null;
    // (`closed` reads what was seen again.)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summaries, turnRunning, closed]);
  useEffect(() => {
    const open = (event) => setAsked(String(event?.detail?.id ?? ""));
    window.addEventListener(OPEN_WAR_SUMMARY_EVENT, open);
    return () => window.removeEventListener(OPEN_WAR_SUMMARY_EVENT, open);
  }, []);
  // The history is written once for a war that has just ended (or whose
  // summary is still unseen), in the game's language. Facts show meanwhile;
  // no AI, or a failed request, leaves the record without a history.
  useEffect(() => {
    if (turnRunning) return;
    const latest = summaries[0] ?? null;
    const fresh = latest && gameDate && latest.date === gameDate ? latest : null;
    const target = [due, fresh].find((entry) => entry && !entry.story && !storyAsked.has(entry.id) && !storyFailed.has(entry.id));
    if (!target) return;
    storyAsked.add(target.id);
    setWritingId(target.id);
    generateWarStory(target, { language: language || String(world?.language || "") })
      .then((result) => {
        if (!result?.text) {
          storyFailed.add(target.id);
          return null;
        }
        return mutateWorldState((current) => {
          const list = normalizeWarSummaries(current?.warSummaries);
          const entry = list.find((item) => item.id === target.id);
          if (!entry) return null;
          const filled = withWarStory(entry, { text: result.text, titles: result.titles, date: entry.date || gameDate });
          return { ...current, warSummaries: list.map((item) => (item.id === entry.id ? filled : item)) };
        });
      })
      .catch(() => {
        storyFailed.add(target.id);
      })
      .finally(() => {
        if (mountedRef.current) setWritingId((id) => (id === target.id ? "" : id));
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summaries, due, turnRunning, gameDate, language, activeGame?.id]);
  const summary = asked ? summaries.find((entry) => entry.id === asked) ?? null : due;
  if (!summary) return null;
  const close = () => {
    markSeen(summary.id);
    setAsked("");
    setClosed((count) => count + 1);
  };
  const key = `${activeGame?.id ?? ""}|${summary.id}`;
  // (A summary asked for by id is shown even if seen; one shown of itself is marked seen when closed.)
  return <WarSummaryReport key={key} summary={summary} onClose={close} writing={writingId === summary.id && !summary.story} />;
};

// The summaries there are for the country shown, to read again (the Diplomacy pane: stats.jsx).
export const WarSummariesList = ({ world, country, style = null }) => {
  const summaries = useMemo(() => warSummariesForCountry(world, country), [world, country]);
  if (summaries.length === 0) return null;
  return (
    <div data-oh-war-summaries="" style={style}>
      <div style={{ color: "rgba(255,255,255,0.7)", fontSize: "0.72rem", fontWeight: 800, padding: "0.55rem 0.65rem" }}>War summaries</div>
      {summaries.map((summary) => (
        <div key={summary.id} style={{ alignItems: "center", borderTop: "1px solid rgba(255,255,255,0.07)", display: "grid", gap: "0.12rem 0.5rem", gridTemplateColumns: "1fr auto", padding: "0.45rem 0.65rem" }}>
          <div style={{ minWidth: 0 }}>
            <div data-no-translate style={{ color: "rgba(255,255,255,0.86)", fontSize: "0.72rem", fontWeight: 750 }}>{summary.title}</div>
            <div style={{ color: "rgba(255,255,255,0.38)", fontSize: "0.61rem", marginTop: "0.14rem" }}>Ended {formatGameDateReadable(summary.date) || summary.date}</div>
          </div>
          <button
            type="button"
            className="oh-tap-row"
            onClick={() => window.dispatchEvent(new CustomEvent(OPEN_WAR_SUMMARY_EVENT, { detail: { id: summary.id } }))}
            style={{ ...linkStyle, color: "#2bc1f3", fontSize: "0.66rem" }}
          >Read the summary</button>
        </div>
      ))}
    </div>
  );
};
