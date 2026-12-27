/*! Open Historia — the battle event card on the timeline © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The card a named-army battle shows on the Events panel: not the plain
// paragraph card of other events. Its header names the battle, its place and
// its date, and carries the verdict stamp and line. The two sides stand side by
// side (stacked on a phone) with their armies, commanders, men before, lost and
// left, their loss bar, their divisions and any joined armies. Below them sit
// who held the ground, the story of how the battle took place on a warm
// dispatch panel, and the two ways on: the battle report and the battle view.
// A battle event still keeps its footer (Intervene, next event) at the bottom.
import React from "react";
import { formatGameDateReadable } from "../../runtime/gameDates.js";
import { openArmyBattle } from "../Selection/Armies.jsx";
import { watchBattleFx } from "../Map/battleFxStore.js";
import { getPlayerCode } from "../Map/unitsController.js";

const VERDICT_COLORS = Object.freeze({
  "Decisive victory": "#fcd34d",
  "Victory": "#e5e7eb",
  "Pyrrhic victory": "#d6b28a",
  "Stalemate": "#cbd5e1",
});

const DIVISION_LABEL = Object.freeze({
  infantry: "Infantry",
  cavalry: "Cavalry",
  artillery: "Artillery",
  armor: "Armour",
  engineer: "Engineers",
  support: "Support",
});
const divisionLabel = (type) => DIVISION_LABEL[type] || String(type || "");

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const num = (value) => Number(value || 0).toLocaleString("en-US");

// The battle's date in plain words: the game's readable form when it has one,
// else an ISO date ("2026-12-04") as "4 December 2026", else the text as given.
const MONTH_NAMES = Object.freeze([
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
]);
const readBattleDate = (raw) => {
  const value = clean(raw);
  if (!value) return "";
  const readable = formatGameDateReadable(value);
  if (readable) return readable;
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/.exec(value);
  if (match) {
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${day} ${MONTH_NAMES[month - 1]} ${match[1]}`;
    }
  }
  return value;
};

const CalendarIcon = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M8 2v4" />
    <path d="M16 2v4" />
    <rect x="3" y="4" width="18" height="18" rx="2" />
    <path d="M3 10h18" />
  </svg>
);

const pillStyle = {
  alignItems: "center",
  background: "var(--oh-ui-overlay-card, rgba(148,163,184,0.12))",
  border: "1px solid var(--oh-ui-line, rgba(148,163,184,0.18))",
  borderRadius: "999px",
  color: "rgba(232,232,234,0.84)",
  display: "inline-flex",
  fontSize: "0.66rem",
  fontWeight: 700,
  gap: "0.35rem",
  letterSpacing: "0.02em",
  padding: "0.28rem 0.6rem",
  whiteSpace: "nowrap",
};

const SidePanel = ({ side, battle }) => {
  if (!side) return null;
  const won = side.outcome === "victory";
  const lostPct = Number(side.menBefore) > 0 ? Math.min(100, Math.round((Number(side.menLost) / Number(side.menBefore)) * 100)) : 0;
  const divisions = Array.isArray(side.divisions) ? side.divisions : [];
  const joined = Array.isArray(side.reinforcements) ? side.reinforcements : [];
  const badge = won
    ? (battle?.verdict?.label || "Victory")
    : (battle?.verdict?.loserLabel || "Defeat");
  return (
    <div
      style={{
        background: "rgba(255,255,255,0.03)",
        border: "1px solid rgba(255,255,255,0.1)",
        borderTop: `3px solid ${won ? "#86efac" : "#f87171"}`,
        borderRadius: "12px",
        minWidth: 0,
        padding: "0.65rem 0.75rem",
      }}
    >
      <div style={{ alignItems: "baseline", display: "flex", gap: "0.5rem", justifyContent: "space-between" }}>
        <div data-no-translate style={{ fontSize: "0.84rem", fontWeight: 800, lineHeight: 1.25, minWidth: 0, overflowWrap: "anywhere" }}>
          {clean(side.armyName) || "Army"}
        </div>
        <span
          style={{
            border: `1px solid ${won ? "#86efac55" : "#f8717155"}`,
            borderRadius: "999px",
            color: won ? "#86efac" : "#fca5a5",
            flexShrink: 0,
            fontSize: "0.58rem",
            fontWeight: 800,
            letterSpacing: "0.04em",
            padding: "0.12rem 0.4rem",
            textTransform: "uppercase",
            whiteSpace: "nowrap",
          }}
        >
          {badge}
        </span>
      </div>
      <div data-no-translate style={{ color: "rgba(255,255,255,0.6)", fontSize: "0.7rem", marginTop: "0.15rem" }}>
        {[clean(side.country), clean(side.commander)].filter(Boolean).join(" · ")}
      </div>

      <div style={{ display: "flex", gap: "0.9rem", marginTop: "0.5rem", fontSize: "0.7rem" }}>
        <div>
          <div style={{ color: "rgba(255,255,255,0.5)" }}>Before</div>
          <div style={{ fontVariantNumeric: "tabular-nums", fontWeight: 700 }}>{num(side.menBefore)}</div>
        </div>
        <div>
          <div style={{ color: "rgba(255,255,255,0.5)" }}>Lost</div>
          <div style={{ color: "#fca5a5", fontVariantNumeric: "tabular-nums", fontWeight: 700 }}>{num(side.menLost)}</div>
        </div>
        <div>
          <div style={{ color: "rgba(255,255,255,0.5)" }}>Left</div>
          <div style={{ fontVariantNumeric: "tabular-nums", fontWeight: 700 }}>{num(side.menAfter)}</div>
        </div>
      </div>
      {Number(side.menBefore) > 0 ? (
        <div style={{ alignItems: "center", display: "flex", gap: "0.45rem", marginTop: "0.4rem" }}>
          <div aria-hidden="true" style={{ background: "rgba(255,255,255,0.08)", borderRadius: "2px", flex: 1, height: "4px", overflow: "hidden" }}>
            <span style={{ background: won ? "#fbbf24" : "#f87171", display: "block", height: "100%", width: `${lostPct}%` }} />
          </div>
          <span style={{ color: "rgba(255,255,255,0.55)", fontSize: "0.62rem", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{lostPct}%</span>
        </div>
      ) : null}

      {divisions.length > 0 ? (
        <div style={{ borderTop: "1px solid rgba(255,255,255,0.07)", display: "grid", gap: "0.18rem", marginTop: "0.55rem", paddingTop: "0.45rem" }}>
          {divisions.map((division) => (
            <div key={division.id || `${division.type}-${division.menBefore}`} style={{ alignItems: "baseline", display: "flex", fontSize: "0.68rem", gap: "0.5rem", justifyContent: "space-between" }}>
              <span style={{ color: "rgba(255,255,255,0.82)", minWidth: 0 }}>
                {division.name ? <span data-no-translate>{clean(division.name)} · </span> : null}{divisionLabel(division.type)}
              </span>
              <span style={{ color: "rgba(255,255,255,0.62)", flexShrink: 0, fontVariantNumeric: "tabular-nums" }}>
                {num(division.menBefore)} <span style={{ color: "#fca5a5" }}>−{num(division.menLost)}</span>
              </span>
            </div>
          ))}
        </div>
      ) : null}

      {joined.length > 0 ? (
        <div style={{ borderTop: "1px solid rgba(255,255,255,0.07)", marginTop: "0.5rem", paddingTop: "0.45rem" }}>
          <div style={{ color: "rgba(255,255,255,0.5)", fontSize: "0.6rem", fontWeight: 800, letterSpacing: "0.05em", textTransform: "uppercase" }}>Joined armies</div>
          {joined.map((row, index) => (
            <div key={row.armyId || `${row.armyName}-${index}`} style={{ display: "flex", fontSize: "0.68rem", gap: "0.5rem", justifyContent: "space-between", marginTop: "0.2rem" }}>
              <span data-no-translate style={{ color: "rgba(255,255,255,0.82)", minWidth: 0, overflowWrap: "anywhere" }}>
                {clean(row.armyName)}{clean(row.country) ? ` · ${clean(row.country)}` : ""}
              </span>
              <span style={{ color: "rgba(255,255,255,0.62)", flexShrink: 0, fontVariantNumeric: "tabular-nums" }}>
                {num(row.menBefore)} <span style={{ color: "#fca5a5" }}>−{num(row.menLost)}</span>
              </span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
};

export const ArmyBattleEventCard = ({ battle, event = null, lookups = null, footer = null } = {}) => {
  const attacker = battle?.sides?.attacker;
  const defender = battle?.sides?.defender;
  if (!battle || !attacker || !defender) return null;

  const dateValue = clean(battle.date) || clean(event?.date);
  const dateText = readBattleDate(dateValue);
  const placeName = clean(battle.location?.regionName);
  const groundOwner = clean(battle.location?.owner);
  const verdictLabel = clean(battle.verdict?.label);
  const verdictLine = clean(battle.verdict?.line);
  const summary = clean(battle.summary);
  // The stamp tells the player's own result when the player's country fought:
  // a defeat for the player's side is not shown under the winner's word.
  const playerCode = getPlayerCode();
  const playerSide = playerCode
    ? [attacker, defender].find((side) => clean(side?.country).toLowerCase() === clean(playerCode).toLowerCase()) ?? null
    : null;
  const playerLost = Boolean(playerSide && playerSide.outcome !== "victory");
  const stampLabel = playerSide
    ? (playerLost ? (clean(battle.verdict?.loserLabel) || "Defeat") : (verdictLabel || "Victory"))
    : verdictLabel;
  const stampColor = playerLost ? "#f87171" : (VERDICT_COLORS[stampLabel] || VERDICT_COLORS[verdictLabel] || "#e5e7eb");
  const joinedCount = [...(attacker.reinforcements ?? []), ...(defender.reinforcements ?? [])].length;
  const filed = event?.filed && typeof event.filed === "object" ? event.filed : null;

  const openReport = () => {
    if (!battle.id) return;
    openArmyBattle(battle.id);
  };
  const watch = () => {
    if (lookups && typeof lookups.watchArmyBattle === "function") lookups.watchArmyBattle(battle);
    else if (battle.id) watchBattleFx(battle.id, battle);
  };

  return (
    <div
      style={{
        background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.045))",
        border: filed ? "1px dashed rgba(255,255,255,0.14)" : "1px solid rgba(255,255,255,0.08)",
        borderRadius: "16px",
        boxShadow: "inset 0 1px 0 rgba(255,255,255,0.03)",
        opacity: filed ? 0.6 : 1,
        overflow: "hidden",
      }}
    >
      <div
        style={{
          alignItems: "center",
          background: "var(--oh-ui-overlay-header, rgba(255,255,255,0.02))",
          borderBottom: "1px solid var(--oh-ui-line, rgba(255,255,255,0.05))",
          display: "flex",
          flexWrap: "wrap",
          gap: "0.45rem",
          justifyContent: "space-between",
          padding: "0.8rem 1rem 0.65rem",
        }}
      >
        <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
          {dateText ? (
            <span style={pillStyle}>
              <CalendarIcon />
              <span data-no-translate>{dateText}</span>
            </span>
          ) : null}
          {event?.source === "fallback" ? <span style={{ ...pillStyle, color: "var(--oh-ui-text, #bfdbfe)" }}>Fallback</span> : null}
        </div>
        {stampLabel ? (
          <span
            aria-label={stampLabel}
            style={{
              border: `2px solid ${stampColor}`,
              borderRadius: "6px",
              color: stampColor,
              display: "inline-block",
              fontSize: "0.66rem",
              fontWeight: 900,
              letterSpacing: "0.07em",
              padding: "0.2rem 0.5rem",
              textTransform: "uppercase",
              transform: "rotate(-3deg)",
              whiteSpace: "nowrap",
            }}
          >
            {stampLabel}
          </span>
        ) : null}
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: "0.7rem", padding: "0.9rem 1rem 1rem" }}>
        <div style={{ minWidth: 0 }}>
          <div data-no-translate style={{ color: "rgba(255,255,255,0.95)", fontSize: "1.02rem", fontWeight: 800, letterSpacing: "0.02em", lineHeight: 1.25 }}>
            {clean(battle.name) || "Battle"}
          </div>
          <div style={{ color: "rgba(255,255,255,0.58)", fontSize: "0.7rem", marginTop: "0.2rem" }}>
            {[placeName, dateText].filter(Boolean).join(" · ") || "A battle"}
          </div>
          {verdictLine ? (
            <div data-no-translate style={{ color: "rgba(255,255,255,0.84)", fontSize: "0.78rem", lineHeight: 1.45, marginTop: "0.35rem" }}>
              {verdictLine}
            </div>
          ) : null}
        </div>

        <div style={{ color: "rgba(255,255,255,0.56)", display: "flex", flexWrap: "wrap", fontSize: "0.68rem", gap: "0.25rem 0.9rem" }}>
          <span>
            <span>Ground: </span>
            {groundOwner ? <span data-no-translate style={{ color: "rgba(255,255,255,0.82)", fontWeight: 700 }}>{groundOwner}</span> : <span>Not held</span>}
          </span>
          {joinedCount > 0 ? <span>{joinedCount} joined {joinedCount === 1 ? "army" : "armies"}</span> : null}
        </div>

        <div style={{ display: "grid", gap: "0.65rem", gridTemplateColumns: "repeat(auto-fit, minmax(13.5rem, 1fr))" }}>
          <SidePanel side={attacker} battle={battle} />
          <SidePanel side={defender} battle={battle} />
        </div>

        {summary ? (
          <div style={{ background: "#efe6d0", border: "1px solid #c9b79a", borderRadius: "10px", color: "#2b2118", padding: "0.65rem 0.8rem" }}>
            <div style={{ color: "#7c5f3d", fontSize: "0.6rem", fontWeight: 800, letterSpacing: "0.07em", marginBottom: "0.22rem", textTransform: "uppercase" }}>
              How the battle took place
            </div>
            <div data-no-translate style={{ fontFamily: "Georgia, 'Times New Roman', serif", fontSize: "0.8rem", lineHeight: 1.58 }}>
              {summary}
            </div>
          </div>
        ) : null}

        <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.45rem" }}>
          <button
            className="oh-tap-row"
            onClick={watch}
            title="See this battle"
            type="button"
            style={{
              alignItems: "center",
              background: "rgba(251,146,60,0.12)",
              border: "1px solid rgba(251,146,60,0.38)",
              borderRadius: "999px",
              color: "rgba(254,215,170,0.95)",
              cursor: "pointer",
              display: "inline-flex",
              font: "inherit",
              fontSize: "0.72rem",
              fontWeight: 700,
              gap: "0.3rem",
              padding: "0.4rem 0.8rem",
            }}
          >
            <span aria-hidden="true" style={{ opacity: 0.8 }}>⚔</span>
            Watch the battle
          </button>
          <button
            className="oh-tap-row"
            onClick={openReport}
            type="button"
            style={{
              alignItems: "center",
              background: "rgba(255,255,255,0.06)",
              border: "1px solid rgba(255,255,255,0.16)",
              borderRadius: "999px",
              color: "rgba(255,255,255,0.88)",
              cursor: "pointer",
              display: "inline-flex",
              font: "inherit",
              fontSize: "0.72rem",
              fontWeight: 700,
              gap: "0.3rem",
              padding: "0.4rem 0.8rem",
            }}
          >
            Open battle report
          </button>
        </div>
        {footer ? <div>{footer}</div> : null}
      </div>
    </div>
  );
};

export default ArmyBattleEventCard;
