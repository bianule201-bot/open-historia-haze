/*! Open Historia — the war summary shown when a war ends © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// When a war the player is in ends, its record (runtime/warSummary.js,
// world.warSummaries) is put before the player once the turn is over
// (WarSummariesAuto, mounted beside the war room: main.jsx): who fought, the
// men mobilised, the casualties, the battles won and lost, and the places
// taken on each side. It stays to be read again from the list in the country's
// Diplomacy pane (WarSummariesList, stats.jsx).

import React, { useEffect, useMemo, useState } from "react";
import { useLibraryState, useActiveGameCountry } from "../../runtime/library.js";
import { formatGameDateReadable } from "../../runtime/gameDates.js";
import { SAFE_BOTTOM, SAFE_TOP } from "../../runtime/mobileUi.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { warSummariesForCountry } from "../../runtime/warSummary.js";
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

const number = (value) => (Number(value) > 0 ? Math.round(Number(value)).toLocaleString("en-US") : "0");
const Who = ({ name }) => <span data-no-translate style={{ color: BONE, fontWeight: 700 }}>{name}</span>;

const termsLine = (territory) => {
  if (territory === "restored") return "The peace restored the old borders: every place went back to its owner.";
  if (territory === "as held") return "The peace kept the ground each side held.";
  return "The war ended with no land terms.";
};

// One war's record, on the war room's steel plate.
export const WarSummaryReport = ({ summary, onClose }) => {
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
            <div style={{ color: BONE_SOFT, fontSize: "0.74rem", marginTop: "0.2rem" }}>
              <span data-no-translate>{summary.sides[0].join(", ")}</span> against <span data-no-translate>{summary.sides[1].join(", ")}</span>
            </div>
            <div style={{ color: BONE_FAINT, fontSize: "0.7rem", marginTop: "0.12rem" }}>
              {started ? <>{started} to {ended}</> : <>{ended || summary.date}</>}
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
              <div style={{ ...stencilStyle, color: BONE, fontSize: "0.8rem" }}>
                <Who name={row.lead} />{row.members.length > 1 ? <span style={{ color: BONE_SOFT, fontWeight: 500 }}> and {row.members.slice(1).join(", ")}</span> : null}
              </div>
              <div style={{ color: BONE_SOFT, fontSize: "0.74rem", lineHeight: 1.5, marginTop: "0.25rem" }}>
                Mobilised: <span data-no-translate>{number(row.mobilised)}</span> men · Casualties: <span data-no-translate>{number(row.casualties)}</span> · Battles won: <span data-no-translate>{number(row.battlesWon)}</span>, lost: <span data-no-translate>{number(row.battlesLost)}</span>
              </div>
              <div style={{ color: BONE_SOFT, fontSize: "0.74rem", lineHeight: 1.5 }}>
                {row.captured.length > 0
                  ? <>Places taken: <span data-no-translate>{row.captured.join(", ")}</span></>
                  : <>Took no place.</>}
              </div>
            </div>
          ))}
          <div style={{ marginTop: "0.9rem" }}>
            <button type="button" className="oh-tap" onClick={onClose} style={keyStyle(false, false)}>Close</button>
          </div>
        </div>
      </div>
    </div>
  );
};

// Puts a war's summary before the player once, as the war ends, and opens one when asked (OPEN_WAR_SUMMARY_EVENT).
// Not while a turn is being worked out and shown.
export const WarSummariesAuto = () => {
  const world = useRuntimeState("world");
  const { activeGame } = useLibraryState();
  const mine = useActiveGameCountry();
  const turnRunning = useTurnRunning(true);
  const [asked, setAsked] = useState("");
  const [closed, setClosed] = useState(0);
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
  const summary = asked ? summaries.find((entry) => entry.id === asked) ?? null : due;
  if (!summary) return null;
  const close = () => {
    markSeen(summary.id);
    setAsked("");
    setClosed((count) => count + 1);
  };
  const key = `${activeGame?.id ?? ""}|${summary.id}`;
  // (A summary asked for by id is shown even if seen; one shown of itself is marked seen when closed.)
  return <WarSummaryReport key={key} summary={summary} onClose={close} />;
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
