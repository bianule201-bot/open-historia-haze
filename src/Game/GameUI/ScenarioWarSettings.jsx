/*! Open Historia — the Scenario Editor's war settings © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */

// Wars and Fronts Pt.2: how a scenario's wars are fought (runtime/
// warSettings.js, world.warSettings), at the top of the Scenario Editor's
// Fronts tab: "an explicit era setting per scenario", the men a counter stands
// for, the share of people who can fight, "a scenario default mobilisation
// time" (a mustering curve through two points, drawn: Editor/MusterChart.jsx),
// which of the front engine's newer mechanics are on, and its warfare: whether
// a war's troops come along fronts or as swarms (runtime/fronts/swarms.js), "war
// fronts havent always existed" (the owner, 2026-10-16). Every one of them left
// alone is what the game did before, but for the warfare, read off the date.
//
// Part of the editor's form, as the Music tab is: the drawer's Save writes
// them with the rest (libraryBar.jsx handleSave). The form holds them compact
// (scenarioWarSettings.js). A country may say otherwise for itself: its
// Military figures in the map editor's Countries panel (Editor/MilitaryFields.jsx).

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { useTouchPrimary } from "../../runtime/mobileUi.js";
import { MEN_PER_FORMATION_BY_ERA } from "../../runtime/fronts/constants.js";
import { DEFAULT_MUSTER } from "../../runtime/mustering.js";
import { formatPopulationFigure } from "../../runtime/populationFigure.js";
import { eraOf } from "../../runtime/unitMotion.js";
import { ERA_LABELS, FRONTS_FROM_YEAR, TECHNOLOGY_WEIGHT_MODERN, WAR_MECHANICS, normalizeWarSettings, warfareOf } from "../../runtime/warSettings.js";
import MusterChart from "../../Editor/MusterChart.jsx";
import { warNumberText, withWarMechanic, withWarNumber, withWarOutcome, withWarSettings, withoutWarOutcome } from "./scenarioWarSettings.js";

const MECHANIC_LABELS = Object.freeze({
  fatigue: "Troop fatigue",
  weather: "Seasons and weather",
  terrain: "Terrain",
  walls: "Fortified lines",
  muster: "Mustering",
  military: "Countries' military figures",
  air: "Air in battles",
  supply: "Supplies",
  attrition: "Attrition",
  marching: "Marching to the front",
});
const MECHANIC_HINTS = Object.freeze({
  fatigue: "Troops tire as they march and fight, and recover at rest; a day after they hold their ground, they fight a little harder.",
  weather: "The season and the day's weather slow, blunt and wear troops, on land and at sea.",
  terrain: "Ground the map makes harder to cross slows an advance.",
  walls: "Fortified lines on the map must be broken through.",
  muster: "A war's levies come in over weeks, along the mustering curve, not all on its first morning.",
  military: "Each country's own quality, technology, arms, unit mix and men a counter, from the map editor's Countries panel.",
  air: "Air wings take part in the fighting below them.",
  supply: "Building fortified lines uses up a country's war resources, which its funding refills; an army low on them fights worse.",
  attrition: "Harsh weather and a hard winter wear down every army out in them, the more so tired, short of supply or cut off; what it costs weighs heavily on a country's will to fight.",
  marching: "New troops are raised inside their country, the deeper the thinner its people are spread, and march to the front; armies move half again as fast through their own side's territory as through the enemy's.",
});

const inputStyle = {
  background: "rgba(255,255,255,0.04)",
  border: "1px solid rgba(255,255,255,0.1)",
  borderRadius: "10px",
  boxSizing: "border-box",
  color: "#f8fafc",
  fontFamily: "inherit",
  fontSize: "0.78rem",
  outline: "none",
  padding: "0.6rem 0.66rem",
  width: "100%",
};
const labelStyle = {
  color: "rgba(255,255,255,0.58)",
  display: "block",
  fontSize: "0.63rem",
  fontWeight: 700,
  letterSpacing: "0.05em",
  marginBottom: "0.3rem",
  textTransform: "uppercase",
};
const hintStyle = { color: "rgba(255,255,255,0.5)", fontSize: "0.7rem", lineHeight: 1.5 };
const switchStyle = (on) => ({
  alignItems: "center",
  background: on ? "rgba(0,0,0,0.42)" : "rgba(255,255,255,0.04)",
  border: `1px solid ${on ? "rgba(255,255,255,0.28)" : "rgba(255,255,255,0.08)"}`,
  borderRadius: "999px",
  color: on ? "#f4f4f5" : "rgba(255,255,255,0.55)",
  cursor: "pointer",
  display: "inline-flex",
  fontSize: "0.7rem",
  fontWeight: 700,
  gap: "0.35rem",
  minHeight: "1.8rem",
  padding: "0 0.65rem",
});
// On a touch screen .oh-tap (styles.css) makes a control a finger's 44 px,
// which an inline minHeight would beat.
const touchFit = (style, touch) => (touch ? { ...style, minHeight: undefined } : style);

// The wars meant to end one way (runtime/warOutcomes.js): each as a line with its Remove, and two fields and an
// Add for another.
const WarOutcomes = ({ value, onChange, touch }) => {
  const outcomes = normalizeWarSettings(value)?.outcomes ?? [];
  const [winner, setWinner] = useState("");
  const [loser, setLoser] = useState("");
  const ready = winner.trim() !== "" && loser.trim() !== "" && winner.trim().toLowerCase() !== loser.trim().toLowerCase();
  const add = () => {
    if (!ready) return;
    onChange(withWarOutcome(value, winner.trim(), loser.trim()));
    setWinner("");
    setLoser("");
  };
  return (
    <>
      <label style={{ ...labelStyle, marginTop: "0.9rem" }}>Scripted outcomes</label>
      <div style={{ ...hintStyle, marginBottom: "0.45rem" }}>
        A war meant to end one way: in any war between the two, a side nobody plays that is meant to lose is led by a plainer commander. Nothing is decided: a player who fights well can still win a war meant to be lost, and lose one meant to be won.
      </div>
      {outcomes.map((rule, index) => (
        <div key={`${rule.winner}|${rule.loser}`} style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.4rem", marginBottom: "0.3rem" }}>
          <span data-no-translate style={{ color: "#f8fafc", fontSize: "0.78rem", fontWeight: 700 }}>{rule.winner}</span>
          <span style={hintStyle}>is meant to beat</span>
          <span data-no-translate style={{ color: "#f8fafc", fontSize: "0.78rem", fontWeight: 700 }}>{rule.loser}</span>
          <button className="oh-tap" onClick={() => onChange(withoutWarOutcome(value, index))} style={touchFit(switchStyle(false), touch)} type="button">Remove</button>
        </div>
      ))}
      <div style={{ alignItems: "center", display: "grid", gap: "0.4rem", gridTemplateColumns: "minmax(0, 1fr) auto minmax(0, 1fr) auto" }}>
        <input aria-label="Country meant to win" onChange={(event) => setWinner(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") add(); }} placeholder="Meant to win" style={inputStyle} value={winner} />
        <span style={hintStyle}>is meant to beat</span>
        <input aria-label="Country meant to lose" onChange={(event) => setLoser(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") add(); }} placeholder="Meant to lose" style={inputStyle} value={loser} />
        <button className="oh-tap" disabled={!ready} onClick={add} style={touchFit(switchStyle(ready), touch)} type="button">Add</button>
      </div>
      <div style={{ ...hintStyle, marginTop: "0.3rem" }}>Countries by their exact names. Every other war is fought by the best commander there is.</div>
    </>
  );
};

// A figure field: kept a keystroke at a time while it reads as a figure, and
// shown what was kept when the author leaves it.
const NumberField = ({ text, placeholder, label, onText }) => {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current && document.activeElement !== ref.current) ref.current.value = text;
  }, [text]);
  return (
    <input
      ref={ref}
      aria-label={label}
      defaultValue={text}
      inputMode="decimal"
      placeholder={placeholder}
      onChange={(event) => onText(event.target.value, null)}
      onBlur={(event) => onText(event.target.value, event.target)}
      onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
      style={inputStyle}
    />
  );
};

// A choice from a short list, drawn by the page itself: a button that opens a
// list over the editor. Not a native <select>, whose list is drawn by the
// browser and does not open in every embedded preview (a player: the era and
// warfare lists "not dropping down when I click").
const LIST_MOST_PX = 280;
const SelectField = ({ label, value, options, onChange }) => {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [box, setBox] = useState(null);
  const buttonRef = useRef(null);
  const listRef = useRef(null);
  const picked = options.findIndex((option) => option.value === value);
  const selected = picked >= 0 ? options[picked] : options[0];

  const place = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const below = window.innerHeight - rect.bottom;
    const above = rect.top;
    const most = Math.max(120, Math.min(LIST_MOST_PX, (Math.max(below, above) - 16)));
    const up = below < Math.min(LIST_MOST_PX, options.length * 38 + 12) + 12 && above > below;
    setBox({
      left: Math.max(8, Math.min(rect.left, window.innerWidth - rect.width - 8)),
      width: rect.width,
      ...(up ? { bottom: window.innerHeight - rect.top + 6 } : { top: rect.bottom + 6 }),
      maxHeight: most,
    });
  };
  const show = () => {
    place();
    setActive(picked >= 0 ? picked : 0);
    setOpen(true);
  };
  const close = () => setOpen(false);
  const pick = (index) => {
    const option = options[index];
    setOpen(false);
    if (option && option.value !== value) onChange(option.value);
    buttonRef.current?.focus();
  };

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (event) => {
      if (buttonRef.current?.contains(event.target) || listRef.current?.contains(event.target)) return;
      setOpen(false);
    };
    const onScroll = (event) => {
      if (listRef.current?.contains(event.target)) return;
      place();
    };
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, value, options.length]);

  const onKeyDown = (event) => {
    const key = event.key;
    if (!open) {
      if (key === "Enter" || key === " " || key === "ArrowDown" || key === "ArrowUp") {
        event.preventDefault();
        show();
      }
      return;
    }
    if (key === "ArrowDown" || key === "ArrowUp") {
      event.preventDefault();
      const step = key === "ArrowDown" ? 1 : -1;
      setActive((at) => Math.min(options.length - 1, Math.max(0, at + step)));
    } else if (key === "Home" || key === "End") {
      event.preventDefault();
      setActive(key === "Home" ? 0 : options.length - 1);
    } else if (key === "Enter" || key === " ") {
      event.preventDefault();
      pick(active);
    } else if (key === "Escape" || key === "Tab") {
      event.preventDefault();
      close();
    }
  };

  return (
    <div>
      <label style={labelStyle}>{label}</label>
      <button
        ref={buttonRef}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label={label}
        className="oh-tap"
        onClick={() => (open ? close() : show())}
        onKeyDown={onKeyDown}
        style={{ ...inputStyle, alignItems: "center", appearance: "none", cursor: "pointer", display: "flex", gap: "0.5rem", justifyContent: "space-between", textAlign: "left" }}
        type="button"
      >
        <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{selected.label}</span>
        <span aria-hidden="true" style={{ color: "rgba(255,255,255,0.6)", fontSize: "0.68rem", transform: open ? "rotate(180deg)" : undefined, transition: "transform 140ms ease" }}>▾</span>
      </button>
      {open && box && createPortal(
        <div
          ref={listRef}
          role="listbox"
          aria-label={label}
          style={{ background: "#1f1f23", border: "1px solid rgba(255,255,255,0.16)", borderRadius: "10px", boxShadow: "0 12px 30px rgba(0,0,0,0.5)", boxSizing: "border-box", left: box.left, maxHeight: box.maxHeight, overflowY: "auto", padding: "0.25rem", position: "fixed", top: box.top, bottom: box.bottom, width: box.width, zIndex: 10070 }}
        >
          {options.map((option, index) => {
            const on = option.value === value;
            const hot = index === active;
            return (
              <button
                key={option.value}
                aria-selected={on}
                className="oh-tap-row"
                onClick={() => pick(index)}
                onMouseEnter={() => setActive(index)}
                role="option"
                style={{ alignItems: "center", background: hot ? "rgba(255,255,255,0.10)" : "transparent", border: "none", borderRadius: "7px", color: on ? "#e0f6fe" : "rgba(248,250,252,0.9)", cursor: "pointer", display: "flex", fontFamily: "inherit", fontSize: "0.78rem", fontWeight: on ? 700 : 500, gap: "0.4rem", padding: "0.55rem 0.6rem", textAlign: "left", width: "100%" }}
                type="button"
              >
                <span aria-hidden="true" style={{ color: "#2bc1f3", flexShrink: 0, width: "0.8rem" }}>{on ? "✓" : ""}</span>
                <span>{option.label}</span>
              </button>
            );
          })}
        </div>,
        document.body,
      )}
    </div>
  );
};

//   value      the form's warSettings (compact: scenarioWarSettings.js), null for none
//   gameDate   the form's game date, which an era left automatic is read off
//   onChange   (next): the form's warSettings
const ScenarioWarSettings = ({ value, gameDate = "", onChange }) => {
  const touch = useTouchPrimary();
  const settings = normalizeWarSettings(value) ?? { mechanics: {}, era: null, menPerCounter: null, manpowerShare: null, technologyWeight: null, muster: null };
  const dateEra = eraOf(gameDate, null);
  const era = settings.era ?? dateEra;
  // How its wars' troops come when nobody deploys them otherwise, as the date (and era) would have it.
  const dateWarfare = warfareOf({ warSettings: { ...settings, warfare: null } }, gameDate);
  const typed = (key) => (text, input) => {
    const { settings: next, ok } = withWarNumber(value, key, text);
    if (input) input.value = warNumberText(ok ? next : value, key);
    if (ok && JSON.stringify(next) !== JSON.stringify(value ?? null)) onChange(next);
  };

  return (
    <div style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "18px", marginBottom: "0.95rem", padding: "0.9rem" }}>
      <div style={{ color: "rgba(255,255,255,0.94)", fontSize: "0.95rem", fontWeight: 800 }}>How its wars are fought</div>
      <div style={{ ...hintStyle, marginTop: "0.2rem" }}>
        For every war in a game of this scenario. A country may say otherwise for itself: its Military figures in the map editor&apos;s Countries panel. The Save button below saves these with the scenario.
      </div>

      <div style={{ display: "grid", gap: "0.8rem", gridTemplateColumns: "repeat(auto-fit, minmax(12rem, 1fr))", marginTop: "0.8rem" }}>
        <div>
          <SelectField
            label="Era"
            onChange={(next) => onChange(withWarSettings(value, { era: next === "" ? null : Number(next) }))}
            options={[{ value: "", label: "Automatic (read off the date)" }, ...ERA_LABELS.map((label, index) => ({ value: String(index), label }))]}
            value={settings.era === null ? "" : String(settings.era)}
          />
          <div style={{ ...hintStyle, marginTop: "0.3rem" }}>
            Read off the game date: <span>{ERA_LABELS[dateEra]}</span>
          </div>
        </div>
        <div>
          <SelectField
            label="Warfare"
            onChange={(next) => onChange(withWarSettings(value, { warfare: next === "" ? null : next }))}
            options={[
              { value: "", label: "Automatic (read off the date)" },
              { value: "front", label: "Fronts" },
              { value: "swarm", label: "Swarms" },
              { value: "army", label: "Armies" },
            ]}
            value={settings.warfare ?? ""}
          />
          <div style={{ ...hintStyle, marginTop: "0.3rem" }}>
            Read off the game date: <span>{dateWarfare === "swarm" ? <>Swarms</> : <>Fronts</>}</span>
          </div>
          <div style={{ ...hintStyle, marginTop: "0.3rem" }}>
            Before {FRONTS_FROM_YEAR} a war&apos;s troops come as swarms: groups, each under a general of its own, not a line where the two sides meet. Each troop still moves and fights as it would on a front, and players can deploy either way in the war room.
          </div>
          <div style={{ ...hintStyle, marginTop: "0.3rem" }}>
            Armies: a war is fought by named armies — the 1st Prussian Army, the 4th Prussian Army — each one block on the map with its divisions, commander and objective. When two enemy armies meet, a battle is fought between them.
          </div>
        </div>
        <div>
          <label style={labelStyle}>Men per counter</label>
          <NumberField
            label="Men per counter"
            onText={typed("menPerCounter")}
            placeholder={formatPopulationFigure(MEN_PER_FORMATION_BY_ERA[era])}
            text={warNumberText(value, "menPerCounter")}
          />
          <div style={{ ...hintStyle, marginTop: "0.3rem" }}>{`Empty: the era's own, ${formatPopulationFigure(MEN_PER_FORMATION_BY_ERA[era])} men.`}</div>
        </div>
        <div>
          <label style={labelStyle}>Manpower (% of people)</label>
          <NumberField
            label="The share of a country's people who can fight, in percent"
            onText={typed("manpowerShare")}
            placeholder="12"
            text={warNumberText(value, "manpowerShare")}
          />
          <div style={{ ...hintStyle, marginTop: "0.3rem" }}>Empty: 12, as every country had.</div>
        </div>
        <div>
          <label style={labelStyle}>Importance of technology</label>
          <NumberField
            label="Importance of technology"
            onText={typed("technologyWeight")}
            placeholder={String(TECHNOLOGY_WEIGHT_MODERN)}
            text={warNumberText(value, "technologyWeight")}
          />
          <div style={{ ...hintStyle, marginTop: "0.3rem" }}>Empty: 4.5, configured for the modern world.</div>
          <div style={{ ...hintStyle, marginTop: "0.3rem" }}>
            How far better armed, trained and funded soldiers outweigh more of them in a country&apos;s military power. At 1 the men and their arms count alike; at 0 only the men count.
          </div>
        </div>
      </div>

      <label style={{ ...labelStyle, marginTop: "0.9rem" }}>Mustering</label>
      <div style={{ ...hintStyle, marginBottom: "0.45rem" }}>
        How long calling up an army takes, for every country without a curve of its own: from nothing on the first day through the two points. Left alone, half the army is in after 21 days and all of it after 90.
      </div>
      <MusterChart
        points={settings.muster}
        fallback={DEFAULT_MUSTER}
        ownLabel="The scenario's curve"
        fallbackLabel="The game's default"
        onChange={(points) => onChange(withWarSettings(value, { muster: points }))}
        fieldStyle={{ ...inputStyle, padding: "0.4rem 0.5rem", textAlign: "right" }}
      />

      <WarOutcomes value={value} onChange={onChange} touch={touch} />

      <label style={{ ...labelStyle, marginTop: "0.9rem" }}>Mechanics</label>
      <div style={{ ...hintStyle, marginBottom: "0.45rem" }}>Each is on unless you turn it off here.</div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
        {WAR_MECHANICS.map((key) => {
          const on = settings.mechanics[key] !== false;
          return (
            <button
              aria-pressed={on}
              className="oh-tap"
              key={key}
              onClick={() => onChange(withWarMechanic(value, key, !on))}
              style={touchFit(switchStyle(on), touch)}
              title={MECHANIC_HINTS[key]}
              type="button"
            >
              <span aria-hidden="true">{on ? "✓" : "○"}</span>
              {MECHANIC_LABELS[key]}
            </button>
          );
        })}
      </div>
    </div>
  );
};

export default ScenarioWarSettings;
