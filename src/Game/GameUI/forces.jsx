/*! Open Historia — Forces panel © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import React, { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  subscribeUnits,
  getUnits,
  getPlayerCode,
  getAllowedUnitTypes,
  getInteractionMode,
  setInteractionMode,
  clearInteractionMode,
  getUnitTypeOf,
  getUnitTypes,
  updateUnitAdmin,
  UNIT_NOT_SAVED,
} from "../Map/unitsController.js";
import { UNIT_STATUSES, UNIT_TYPES } from "../../runtime/gameState.js";
import { mayFieldUnitType } from "../../runtime/unitTypes.js";
import { uiString } from "../../runtime/translator.js";
import { ensurePolityNames, polityDisplayName, subscribePolityNames } from "../../runtime/polityNames.js";
import { SAFE_TOP, useTouchPrimary } from "../../runtime/mobileUi.js";
import { useIsMobile } from "../../runtime/useIsMobile.js";
import { useBackToClose } from "../../runtime/backToClose.js";
import { TURN_RUNNING_NOTE } from "../AI/simulationStatus.js";
import { useTurnRunning } from "./useTurnRunning.js";
import { fieldForceFor, manpowerStateFor } from "../AI/armyTurn.js";
import { loadRegionCatalog } from "../../runtime/assets.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { mutateWorldState } from "../../runtime/gameState.js";
import { ARMY_ROLE_LABELS, ORDER_LABELS, armyEtaDays, armyMen, armyOwnerKey, formArmyGroup, normalizeArmies } from "../../runtime/armies.js";
import { onArmySelected } from "../Selection/Armies.jsx";

const TYPE_LABEL = {
  infantry: "Infantry",
  armor: "Armor",
  air: "Air",
  naval: "Naval",
  artillery: "Artillery",
  garrison: "Garrison",
};
const TYPE_GLYPH = {
  infantry: "🛡",
  armor: "⚙",
  air: "✈",
  naval: "⚓",
  artillery: "💥",
  garrison: "🏰",
};

// Strength is a percentage of the formation's established strength, so the bands
// are readable: near full, worn down, or a shell of itself.
export const strengthColor = (strength) =>
  strength > 60 ? "#4ade80" : strength > 25 ? "#fbbf24" : "#f87171";

// Intent, in the player's language rather than the schema's. Shared with the unit
// popup (Selection/Units.jsx), which imports it from here — the two must not
// disagree about what "massing" is called.
export const POSTURE_LABEL = {
  holding: "Holding position",
  massing: "Massing",
  patrol: "Patrolling",
  transit: "In transit",
  exercise: "On exercise",
  blockade: "Blockading",
  withdrawing: "Withdrawing",
  assaulting: "Assaulting",
};

const MODE_HINT = {
  deploy: "Click the map to place your unit",
  "army-place": "Click the map to muster your army there",
  "army-order-place": "Click the map to send this army there",
  "admin-place": "Click the map to move this unit",
  "structure-place": "Click the map where this structure really is",
};
// The same instruction where there is no mouse to click with.
const TOUCH_MODE_HINT = {
  deploy: "Tap the map to place your unit",
  "army-place": "Tap the map to muster your army there",
  "army-order-place": "Tap the map to send this army there",
  "admin-place": "Tap the map to move this unit",
  "structure-place": "Tap the map where this structure really is",
};

const STATUS_LABEL = {
  idle: "Idle",
  moving: "Moving",
  engaged: "Engaged",
  defeated: "Defeated",
  pending: "Pending",
};

const surface = {
  backgroundColor: "rgba(24, 24, 27, 0.92)",
  backdropFilter: "blur(6px)",
  WebkitBackdropFilter: "blur(6px)",
  border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.12))",
  borderRadius: "12px",
  color: "var(--oh-ui-text, white)",
  fontFamily: "sans-serif",
  boxShadow: "0 8px 32px rgba(0,0,0,0.4)",
};

// What the row says a formation is doing: its posture — the AI's statement of
// intent, which the engine acts on — falling back to the lifecycle status.
//
// The label is the player's word for it, not the schema's token — "Holding
// position", not "holding" — matching the unit popup, which reads POSTURE_LABEL
// from here.
const unitActivity = (unit) => POSTURE_LABEL[unit.posture] || unit.posture || unit.status;

// What the row and the unit card call a unit's kind, and the mark they show it with: one of the scenario's own unit
// types by its name and icon (runtime/unitTypes.js), every other unit by its kind. Shared with the unit popup
// (Selection/Units.jsx), so the two never call one formation two things.
export const unitKindLabel = (unit) => getUnitTypeOf(unit)?.name || (TYPE_LABEL[unit?.type] ?? unit?.type);
export const unitKindGlyph = (unit) => getUnitTypeOf(unit)?.icon || (TYPE_GLYPH[unit?.type] ?? "🛡");

const UnitRow = ({ unit, dimmed, onClick }) => (
  <button data-oh-part="forces.unit"
    className="oh-tap-row"
    onClick={onClick}
    style={{
      display: "flex",
      alignItems: "center",
      gap: "8px",
      flex: 1,
      minWidth: 0,
      background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.04))",
      border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.08))",
      borderRadius: "8px",
      padding: "6px 8px",
      cursor: "pointer",
      color: "var(--oh-ui-text, white)",
      textAlign: "left",
      opacity: dimmed ? 0.65 : 1,
    }}
  >
    <span style={{ fontSize: "1.1rem", lineHeight: 1 }}>{unitKindGlyph(unit)}</span>
    <div style={{ minWidth: 0, flex: 1 }}>
      <div style={{ fontSize: "12px", fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
        {unit.name}
      </div>
      <div style={{ fontSize: "10px", color: "var(--oh-ui-muted, rgba(255,255,255,0.55))" }}>
        {unitKindLabel(unit)} · {polityDisplayName(unit.ownerCode)} · {unitActivity(unit)}
      </div>
    </div>
    <span style={{ fontSize: "12px", fontWeight: 700, color: strengthColor(unit.strength) }}>
      {unit.strength}%
    </span>
  </button>
);

const fieldStyle = {
  width: "100%",
  boxSizing: "border-box",
  background: "var(--oh-ui-overlay-strong, rgba(0,0,0,0.3))",
  color: "var(--oh-ui-text, white)",
  border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.15))",
  borderRadius: "6px",
  padding: "4px",
  fontSize: "12px",
};
const smallButtonStyle = {
  background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.08))",
  border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.15))",
  borderRadius: "6px",
  color: "var(--oh-ui-text, white)",
  cursor: "pointer",
  fontSize: "11px",
  padding: "4px 8px",
};
const rosterRowStyle = {
  display: "flex",
  alignItems: "center",
  gap: "6px",
  background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.04))",
  border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.08))",
  borderRadius: "8px",
  padding: "5px 6px",
  marginBottom: "4px",
};
const rosterNoteStyle = { fontSize: "10px", color: "var(--oh-ui-muted, rgba(255,255,255,0.55))" };

// The player's named armies: the roster and the group form.
const ArmyRoster = ({ playerCode, onOpenArmy }) => {
  const raw = useRuntimeState("world", (world) => world?.armies);
  const allArmies = normalizeArmies(raw);
  const myArmies = playerCode
    ? allArmies.filter((army) => armyOwnerKey(army.owner) === armyOwnerKey(playerCode))
    : [];
  const [selectedArmyIds, setSelectedArmyIds] = useState([]);
  const selectableIds = new Set(myArmies.map((army) => army.id));
  const selectedIds = selectedArmyIds.filter((id) => selectableIds.has(id));
  const toggleSelected = (id) => setSelectedArmyIds((current) => (
    current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]
  ));
  const formGroup = () => {
    if (selectedIds.length < 2) return;
    void mutateWorldState((world) => {
      const list = normalizeArmies(world?.armies);
      const next = formArmyGroup(list, selectedIds, playerCode);
      return next === list ? world : { ...world, armies: next };
    }).catch((error) => console.error("Failed to form army group:", error));
    setSelectedArmyIds([]);
  };
  const none = selectedIds.length < 2;
  return (
    <div data-oh-part="forces.armyRoster" style={{ marginBottom: "10px" }}>
      <div style={{ fontSize: "11px", color: "var(--oh-ui-muted, rgba(255,255,255,0.6))", margin: "0 0 5px" }}>
        Your armies ({myArmies.length})
      </div>
      {myArmies.length === 0 ? <div style={{ ...rosterNoteStyle, marginBottom: "5px" }}>No named army stands yet. Muster one above.</div> : null}
      {myArmies.map((army) => {
        const eta = armyEtaDays(army);
        const doing = army.role ? ARMY_ROLE_LABELS[army.role] : ORDER_LABELS[army.order] || "No order";
        return (
          <div key={army.id} data-oh-part="forces.armyRow" style={rosterRowStyle}>
            <input
              type="checkbox"
              className="oh-tap"
              aria-label={`Select ${army.name}`}
              checked={selectedIds.includes(army.id)}
              onChange={() => toggleSelected(army.id)}
            />
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontSize: "12px", fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{army.name}</div>
              <div style={rosterNoteStyle}>
                {armyMen(army).toLocaleString()} men · {doing}{army.groupId ? ` · ${army.groupName || army.groupId}` : ""}{eta !== null && eta > 0 ? ` · ETA ${eta} d` : ""}
              </div>
            </div>
            <button data-oh-part="forces.armyOpen" className="oh-tap" onClick={() => onOpenArmy(army)} style={smallButtonStyle}>Open card</button>
          </div>
        );
      })}
      {myArmies.length ? (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "5px", marginTop: "5px" }}>
          <button
            data-oh-part="forces.formArmyGroup"
            className="oh-tap"
            disabled={none}
            onClick={formGroup}
            style={{ ...smallButtonStyle, opacity: none ? 0.5 : 1 }}
          >
            Form army group ({selectedIds.length})
          </button>
          <button className="oh-tap" onClick={() => setSelectedArmyIds([])} style={smallButtonStyle}>Clear selection</button>
        </div>
      ) : null}
      <div style={{ ...rosterNoteStyle, marginTop: "4px", color: "var(--oh-ui-muted, rgba(255,255,255,0.45))" }}>
        Select two or more armies to form a group. Then give group orders on any member's card.
      </div>
    </div>
  );
};

// The Force Manager's repair form (Cheats → Force Manager opens this panel):
// what a unit is called, what it is, how strong, its status and its note,
// written straight to the unit (updateUnitAdmin) — no order, no AI step — and
// a hand placement anywhere on the map (the admin-place mode Nations.jsx
// handles with placeUnitAdmin).
// (A unit's kind may be one of the scenario's own unit types: OWN_TYPE before its id, apart from the kinds.)
// i18n-ignore
const OWN_TYPE = "own:";
const UNIT_TYPES_GROUP_LABEL = "Unit types";
const UnitEditor = ({ unit, onPlace, onClose }) => {
  const [name, setName] = useState(unit.name);
  const [type, setType] = useState(() => (getUnitTypeOf(unit) ? `${OWN_TYPE}${unit.unitType}` : unit.type));
  // The scenario's own unit types the unit may be: those its owner may field, and the one it is.
  const ownTypes = getUnitTypes().filter((entry) => entry.id === unit.unitType || mayFieldUnitType(entry, unit.ownerCode));
  const [strength, setStrength] = useState(unit.strength);
  const [status, setStatus] = useState(unit.status);
  const [note, setNote] = useState(unit.note || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [savedNotice, setSavedNotice] = useState(false);

  const save = async () => {
    if (saving) return;
    setSaving(true);
    setError("");
    setSavedNotice(false);
    let saved = null;
    const own = type.startsWith(OWN_TYPE) ? ownTypes.find((entry) => `${OWN_TYPE}${entry.id}` === type) : null;
    try {
      saved = await updateUnitAdmin(unit.id, {
        name: name.trim() || unit.name,
        ...(own ? { type: own.base, unitType: own.id } : { type: type.startsWith(OWN_TYPE) ? unit.type : type, unitType: "" }),
        strength: Math.max(1, Math.min(100, Number(strength) || unit.strength)),
        status,
        note: note.trim(),
      });
    } catch (failure) {
      console.error("Failed to edit unit:", failure);
    }
    setSaving(false);
    if (saved) {
      setName(saved.name);
      setType(getUnitTypeOf(saved) ? `${OWN_TYPE}${saved.unitType}` : saved.type);
      setStrength(saved.strength);
      setStatus(saved.status);
      setNote(saved.note || "");
      setSavedNotice(true);
    } else setError(UNIT_NOT_SAVED);
  };

  return (
    <div data-oh-part="forces.editor" style={{ background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.05))", borderRadius: "8px", padding: "8px", margin: "-2px 0 7px", display: "flex", flexDirection: "column", gap: "5px" }}>
      <input data-oh-part="forces.editField" className="oh-tap-row" type="text" value={name} aria-label="Unit name" onChange={(e) => setName(e.target.value)} style={fieldStyle} />
      <div style={{ display: "flex", gap: "5px" }}>
        <select data-oh-part="forces.editField" className="oh-tap-row" value={type} aria-label="Unit type" onChange={(e) => setType(e.target.value)} style={{ ...fieldStyle, flex: 1 }}>
          {UNIT_TYPES.map((entry) => (
            <option key={entry} value={entry} style={{ color: "black" }}>{TYPE_LABEL[entry] ?? entry}</option>
          ))}
          {ownTypes.length > 0 && (
            <optgroup label={uiString(UNIT_TYPES_GROUP_LABEL)} style={{ color: "black" }}>
              {ownTypes.map((entry) => (
                <option key={entry.id} value={`${OWN_TYPE}${entry.id}`} data-no-translate="" style={{ color: "black" }}>{entry.icon ? `${entry.icon} ${entry.name}` : entry.name}</option>
              ))}
            </optgroup>
          )}
        </select>
        <input data-oh-part="forces.editField"
          className="oh-tap-row"
          type="number"
          min={1}
          max={100}
          value={strength}
          aria-label="Strength"
          title="Strength, as a percentage of the formation's established strength"
          onChange={(e) => setStrength(e.target.value)}
          style={{ ...fieldStyle, width: "4rem" }}
        />
      </div>
      <select data-oh-part="forces.editField" className="oh-tap-row" value={status} aria-label="Unit status" onChange={(e) => setStatus(e.target.value)} style={fieldStyle}>
        {UNIT_STATUSES.map((entry) => (
          <option key={entry} value={entry} style={{ color: "black" }}>{STATUS_LABEL[entry] ?? entry}</option>
        ))}
      </select>
      <input data-oh-part="forces.editField" className="oh-tap-row" type="text" value={note} placeholder="Note (optional)" aria-label="Note" onChange={(e) => setNote(e.target.value)} style={fieldStyle} />
      {error && <div role="alert" style={{ color: "#fca5a5", fontSize: "11px" }}>{error}</div>}
      {savedNotice && !error && <div role="status" style={{ color: "var(--oh-ui-muted)", fontSize: "0.75rem" }}>Saved ✓</div>}
      <div style={{ display: "flex", gap: "5px" }}>
        <button data-oh-part="forces.editSave" className="oh-tap-row" onClick={save} disabled={saving} style={{ ...smallButtonStyle, flex: 1, background: "var(--oh-ui-active, rgba(59,130,246,0.35))", fontWeight: 600 }}>
          {saving ? "Saving…" : "Save"}
        </button>
        <button data-oh-part="forces.editMove" className="oh-tap-row" onClick={onPlace} style={{ ...smallButtonStyle, flex: 1 }}>Move on map</button>
        <button data-oh-part="forces.editCancel" className="oh-tap-row" onClick={onClose} style={smallButtonStyle}>Cancel</button>
      </div>
    </div>
  );
};

// Controlled panel: the launcher button lives in the bottom toolbar (chat.jsx
// Toolbar) alongside Chat and Actions; main.jsx owns the open state.
export const ForcesPanel = ({ mapRef, open = false, embeddedHost = null }) => {
  const [units, setUnits] = useState(getUnits());
  const [mode, setMode] = useState(getInteractionMode());
  const [allowedTypes, setAllowedTypes] = useState(getAllowedUnitTypes());
  const [deployType, setDeployType] = useState("infantry");
  const [deployStrength, setDeployStrength] = useState(100);
  const [deployComposition, setDeployComposition] = useState("");
  const [deployName, setDeployName] = useState("");
  // Mustering a named army (runtime/armies.js): its shape, its commander, what
  // it is meant to do, and its first divisions. The place is clicked on the map.
  const [armyName, setArmyName] = useState("");
  const [armyCommander, setArmyCommander] = useState("");
  const [armyObjective, setArmyObjective] = useState("");
  const [armyInfantry, setArmyInfantry] = useState(12000);
  const [armyCavalry, setArmyCavalry] = useState(2000);
  const [armyArtillery, setArmyArtillery] = useState(1000);
  const isMobile = useIsMobile();
  const isTouch = useTouchPrimary();
  // The workspace hosts both the deploy form and the scrollable unit list.
  // A unit placed while a turn runs would be gone when it lands
  // (unitsController.js), so placing waits for it.
  const turnRunning = useTurnRunning(open);

  useEffect(() => {
    const unsubscribe = subscribeUnits(() => {
      setUnits(getUnits());
      setMode(getInteractionMode());
      setAllowedTypes(getAllowedUnitTypes());
    });
    return unsubscribe;
  }, []);

  // A placement waiting for its tap on the map is the thing on top: on a phone,
  // Back cancels it, as the banner's Cancel does.
  useBackToClose(mode.kind !== "idle", clearInteractionMode);

  // Owner codes render as full names; re-render once the lookup is warm and
  // whenever a world write changes them.
  const [, setNamesEpoch] = useState(0);
  useEffect(() => {
    const bump = () => setNamesEpoch((epoch) => epoch + 1);
    const unsubscribe = subscribePolityNames(bump);
    ensurePolityNames().then(bump).catch(() => {});
    return unsubscribe;
  }, []);

  // The scenario may restrict deployable troop types (e.g. no air in 1200).
  const availableTypes =
    Array.isArray(allowedTypes) && allowedTypes.length
      ? UNIT_TYPES.filter((t) => allowedTypes.includes(t))
      : UNIT_TYPES;

  useEffect(() => {
    if (availableTypes.length && !availableTypes.includes(deployType)) {
      setDeployType(availableTypes[0]);
    }
  }, [availableTypes, deployType]);

  const playerCode = getPlayerCode();
  const myUnits = units.filter((u) => u.ownerCode && u.ownerCode === playerCode);
  const otherUnits = units.filter((u) => !playerCode || u.ownerCode !== playerCode);
  const openArmyCard = (army) => {
    onArmySelected({ id: army.id, lng: army.lng, lat: army.lat });
    flyTo(army);
    const close = typeof document !== "undefined" ? document.querySelector('[data-oh-part="cheats.close"]') : null;
    if (close instanceof HTMLElement) close.click();
  };

  // The player's manpower, for the muster form: men fit to fight, in armies, in
  // reserve and lost, and how many more the country may still put in the field.
  const worldForManpower = useRuntimeState("world");
  const gameDate = useRuntimeState("game", (game) => String(game?.gameDate || game?.startDate || ""));
  const [regionPlaces, setRegionPlaces] = useState(null);
  useEffect(() => {
    let cancelled = false;
    loadRegionCatalog()
      .then((catalog) => { if (!cancelled && Array.isArray(catalog)) setRegionPlaces(catalog); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);
  let manpower = null;
  if (worldForManpower && playerCode) {
    try {
      manpower = manpowerStateFor(worldForManpower, playerCode, regionPlaces || [], gameDate);
    } catch {
      manpower = null;
    }
  }
  const forceBasis = worldForManpower && playerCode
    ? fieldForceFor(worldForManpower, playerCode, regionPlaces || [], gameDate)
    : null;
  const raiseAvailable = manpower ? Math.max(0, Math.round(Number(manpower.canRaise) || 0)) : null;
  const armyRequested = [armyInfantry, armyCavalry, armyArtillery]
    .reduce((sum, value) => sum + Math.max(0, Math.floor(Number(value) || 0)), 0);
  const armyOverBudget = raiseAvailable !== null && armyRequested > raiseAvailable;

  const flyTo = useCallback(
    (unit) => {
      const map = mapRef?.current?.getMap?.() ?? mapRef?.current;
      map?.flyTo?.({ center: [unit.lng, unit.lat], zoom: Math.max(map.getZoom?.() ?? 4, 4.5) });
    },
    [mapRef],
  );

  const startDeploy = () => {
    if (turnRunning) return;
    const name = deployName.trim() || `${TYPE_LABEL[deployType]} ${myUnits.length + 1}`;
    setInteractionMode({
      kind: "deploy",
      params: {
        type: deployType,
        // Percent of established strength, not an abstract score.
        strength: Math.max(1, Math.min(100, Number(deployStrength) || 100)),
        name,
        composition: deployComposition.trim(),
      },
    });
  };

  const startArmyDeploy = () => {
    if (turnRunning || !playerCode) return;
    if (armyOverBudget || armyRequested <= 0) return;
    const divisions = [
      { type: "infantry", men: Number(armyInfantry) },
      { type: "cavalry", men: Number(armyCavalry) },
      { type: "artillery", men: Number(armyArtillery) },
    ].filter((division) => Number.isFinite(division.men) && division.men > 0);
    if (!divisions.length) return;
    setInteractionMode({
      kind: "army-place",
      params: {
        owner: playerCode,
        countryName: polityDisplayName(playerCode),
        name: armyName.trim(),
        commander: armyCommander.trim(),
        objective: armyObjective.trim(),
        divisions,
      },
    });
  };

  // Each row flies to its unit; the pencil opens the Force Manager's repair
  // form under it (UnitEditor).
  const [editingId, setEditingId] = useState("");
  const renderUnit = (u, dimmed) => (
    <div key={u.id}>
      <div style={{ display: "flex", gap: "5px", marginBottom: "5px" }}>
        <UnitRow unit={u} dimmed={dimmed} onClick={() => flyTo(u)} />
        <button data-oh-part="forces.unitEdit"
          className="oh-tap"
          aria-label="Edit this unit"
          title="Edit this unit"
          aria-expanded={editingId === u.id}
          onClick={() => setEditingId((current) => (current === u.id ? "" : u.id))}
          style={{ ...smallButtonStyle, flexShrink: 0, width: "2rem", padding: 0 }}
        >
          ✎
        </button>
      </div>
      {editingId === u.id && (
        <UnitEditor
          unit={u}
          onClose={() => setEditingId("")}
          onPlace={() => {
            setInteractionMode({ kind: "admin-place", unitId: u.id });
          }}
        />
      )}
    </div>
  );

  return (
    <>
      {/* Mode banner — global instruction while deploying / moving / attacking. */}
      {mode.kind !== "idle" && (
        <div data-oh-part="forces.modeBanner"
          style={{
            ...surface,
            position: "fixed",
            top: `calc(4.5rem + ${SAFE_TOP})`,
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 10000,
            display: "flex",
            alignItems: "center",
            gap: "12px",
            padding: "8px 14px",
            fontSize: "13px",
            // Centred from left: 50%, the banner may only be half the screen
            // wide, which squeezed the hint into a column on a phone. There it
            // is as wide as its words, up to the screen, and wraps past that.
            ...(isMobile
              ? { flexWrap: "wrap", justifyContent: "center", maxWidth: "calc(100vw - 1rem)", width: "max-content" }
              : null),
          }}
        >
          {/* A placement that could not be saved stays armed and says why. */}
          <span role={mode.error ? "alert" : undefined} style={mode.error ? { color: "#fca5a5" } : undefined}>
            {mode.error || ((isTouch ? TOUCH_MODE_HINT : MODE_HINT)[mode.kind] ?? "Select a target")}
          </span>
          <button data-oh-part="forces.modeCancel"
            className="oh-tap-row"
            onClick={() => clearInteractionMode()}
            style={{
              background: "rgba(220,70,70,0.25)",
              border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.15))",
              borderRadius: "6px",
              color: "var(--oh-ui-text, white)",
              cursor: "pointer",
              fontSize: "11px",
              padding: "3px 9px",
            }}
          >
            Cancel
          </button>
        </div>
      )}

      {open && embeddedHost && createPortal(
        <div data-oh-part="forces.window" className="oh-cheats-forces" data-oh-force-manager="">
          {/* Deploy controls */}
          <div data-oh-part="forces.deployForm" style={{ background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.05))", borderRadius: "8px", padding: "8px", marginBottom: "10px" }}>
            <div style={{ fontSize: "11px", color: "var(--oh-ui-muted, rgba(255,255,255,0.6))", marginBottom: "6px" }}>Deploy a unit</div>
            <div style={{ display: "flex", gap: "5px", marginBottom: "6px" }}>
              <select data-oh-part="forces.deployField"
                className="oh-tap-row"
                value={deployType}
                onChange={(e) => setDeployType(e.target.value)}
                style={{ flex: 1, background: "var(--oh-ui-overlay-strong, rgba(0,0,0,0.3))", color: "var(--oh-ui-text, white)", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.15))", borderRadius: "6px", padding: "4px", fontSize: "12px" }}
              >
                {availableTypes.map((t) => (
                  <option key={t} value={t} style={{ color: "black" }}>
                    {TYPE_LABEL[t] ?? t}
                  </option>
                ))}
              </select>
              <input data-oh-part="forces.deployField"
                type="number"
                className="oh-tap-row"
                min={1}
                max={100}
                value={deployStrength}
                onChange={(e) => setDeployStrength(e.target.value)}
                title="Strength, as a percentage of the formation's established strength"
                style={{ width: "4rem", background: "var(--oh-ui-overlay-strong, rgba(0,0,0,0.3))", color: "var(--oh-ui-text, white)", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.15))", borderRadius: "6px", padding: "4px", fontSize: "12px" }}
              />
            </div>
            <input data-oh-part="forces.deployField"
              type="text"
              className="oh-tap-row"
              value={deployName}
              placeholder="Unit name (optional)"
              onChange={(e) => setDeployName(e.target.value)}
              style={{ width: "100%", boxSizing: "border-box", background: "var(--oh-ui-overlay-strong, rgba(0,0,0,0.3))", color: "var(--oh-ui-text, white)", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.15))", borderRadius: "6px", padding: "4px", fontSize: "12px", marginBottom: "6px" }}
            />
            {/* What the formation actually IS. A counter that only says "Naval, 78%"
                tells the player nothing; "1 aircraft carrier, 2 frigates" does. */}
            <input data-oh-part="forces.deployField"
              type="text"
              className="oh-tap-row"
              value={deployComposition}
              placeholder="Composition, e.g. 2 frigates (optional)"
              onChange={(e) => setDeployComposition(e.target.value)}
              style={{ width: "100%", boxSizing: "border-box", background: "var(--oh-ui-overlay-strong, rgba(0,0,0,0.3))", color: "var(--oh-ui-text, white)", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.15))", borderRadius: "6px", padding: "4px", fontSize: "12px", marginBottom: "6px" }}
            />
            <button data-oh-part="forces.deploy"
              className="oh-tap-row"
              onClick={startDeploy}
              disabled={turnRunning}
              style={{ width: "100%", background: "var(--oh-ui-active, rgba(59,130,246,0.35))", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.15))", borderRadius: "6px", color: turnRunning ? "rgba(255,255,255,0.4)" : "white", cursor: turnRunning ? "not-allowed" : "pointer", fontSize: "12px", fontWeight: 600, padding: "6px 0" }}
            >
              Place on map →
            </button>
            {turnRunning && (
              <div style={{ fontSize: "10px", color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", marginTop: "5px" }}>
                {TURN_RUNNING_NOTE}
              </div>
            )}
          </div>

          {/* Named army muster (the "army" war style): one block on the map with
              its divisions, commander and objective. */}
          <div style={{ background: "rgba(255,255,255,0.05)", borderRadius: "8px", padding: "8px", marginBottom: "10px" }}>
            <div style={{ fontSize: "11px", color: "rgba(255,255,255,0.6)", marginBottom: "6px" }}>Muster an army</div>
            {/* The player's manpower: what the country has to fight with, what
                stands in its armies, what waits in reserve and what is lost. */}
            {manpower ? (
              <div style={{ fontSize: "10px", color: "rgba(255,255,255,0.6)", marginBottom: "6px", lineHeight: 1.5 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: "6px" }}>
                  <span>Mobilisation potential</span>
                  <span style={{ color: "rgba(255,255,255,0.9)", fontVariantNumeric: "tabular-nums" }}>
                    {manpower.potential}% · {Math.max(0, Math.round(Number(manpower.field) || 0)).toLocaleString()} men
                  </span>
                </div>
                {[["Men fit to fight", manpower.fit], ["In armies", manpower.inArmies], ["In reserve", manpower.reserve], ["Lost", manpower.lost]].map(([label, value]) => (
                  <div key={label} style={{ display: "flex", justifyContent: "space-between", gap: "6px" }}>
                    <span>{label}</span>
                    <span style={{ color: label === "Lost" ? "#fca5a5" : "rgba(255,255,255,0.9)", fontVariantNumeric: "tabular-nums" }}>
                      {Math.max(0, Math.round(Number(value) || 0)).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
            {forceBasis ? (
              <div style={{ fontSize: "10px", color: "rgba(255,255,255,0.5)", marginBottom: "6px", lineHeight: 1.5 }}>
                Mobilisation basis: base {forceBasis.basePotential}% × land {Math.round((forceBasis.landFactor || 1) * 100)}% × reform {Math.round((forceBasis.reform || 1) * 100)}%.
                Reform rises with manpower share and military ratings above 50.
              </div>
            ) : null}
            <div style={{ fontSize: "10px", color: "rgba(255,255,255,0.65)", marginBottom: "6px" }}>
              Available to raise: {raiseAvailable === null ? "—" : `${raiseAvailable.toLocaleString()} men`}
            </div>
            {armyOverBudget ? (
              <div role="alert" style={{ color: "#fca5a5", fontSize: "10px", marginBottom: "6px" }}>
                Too many men: you can raise at most {raiseAvailable.toLocaleString()} men.
              </div>
            ) : null}
            <input
              type="text"
              className="oh-tap-row"
              value={armyName}
              placeholder="Army name, e.g. 1st Army (optional)"
              onChange={(e) => setArmyName(e.target.value)}
              style={{ width: "100%", boxSizing: "border-box", background: "rgba(0,0,0,0.3)", color: "white", border: "1px solid rgba(255,255,255,0.15)", borderRadius: "6px", padding: "4px", fontSize: "12px", marginBottom: "6px" }}
            />
            <input
              type="text"
              className="oh-tap-row"
              value={armyCommander}
              placeholder="Commander (optional)"
              onChange={(e) => setArmyCommander(e.target.value)}
              style={{ width: "100%", boxSizing: "border-box", background: "rgba(0,0,0,0.3)", color: "white", border: "1px solid rgba(255,255,255,0.15)", borderRadius: "6px", padding: "4px", fontSize: "12px", marginBottom: "6px" }}
            />
            <input
              type="text"
              className="oh-tap-row"
              value={armyObjective}
              placeholder="Objective (optional)"
              onChange={(e) => setArmyObjective(e.target.value)}
              style={{ width: "100%", boxSizing: "border-box", background: "rgba(0,0,0,0.3)", color: "white", border: "1px solid rgba(255,255,255,0.15)", borderRadius: "6px", padding: "4px", fontSize: "12px", marginBottom: "6px" }}
            />
            <div style={{ display: "flex", gap: "4px", marginBottom: "6px" }}>
              {[["Infantry", armyInfantry, setArmyInfantry], ["Cavalry", armyCavalry, setArmyCavalry], ["Artillery", armyArtillery, setArmyArtillery]].map(([label, value, setter]) => (
                <label key={label} style={{ flex: 1, fontSize: "10px", color: "rgba(255,255,255,0.55)" }}>
                  {label}
                  <input
                    type="number"
                    className="oh-tap-row"
                    min={0}
                    value={value}
                    onChange={(e) => setter(String(Math.max(0, Math.floor(Number(e.target.value) || 0))))}
                    style={{ width: "100%", boxSizing: "border-box", background: "rgba(0,0,0,0.3)", color: "white", border: "1px solid rgba(255,255,255,0.15)", borderRadius: "6px", padding: "3px", fontSize: "11px", marginTop: "2px" }}
                  />
                </label>
              ))}
            </div>
            <button
              className="oh-tap-row"
              onClick={startArmyDeploy}
              disabled={turnRunning || armyOverBudget || armyRequested <= 0}
              style={{ width: "100%", background: "rgba(192,57,43,0.4)", border: "1px solid rgba(255,255,255,0.15)", borderRadius: "6px", color: turnRunning || armyOverBudget || armyRequested <= 0 ? "rgba(255,255,255,0.4)" : "white", cursor: turnRunning || armyOverBudget || armyRequested <= 0 ? "not-allowed" : "pointer", fontSize: "12px", fontWeight: 600, padding: "6px 0" }}
            >
              Muster on map →
            </button>
            <div style={{ fontSize: "10px", color: "rgba(255,255,255,0.45)", marginTop: "5px" }}>
              A new army starts at 35% of its strength and fills up each day.
            </div>
          </div>

          <div data-oh-part="forces.unitList" className="oh-cheats-force-list">
            {playerCode ? <ArmyRoster playerCode={playerCode} onOpenArmy={openArmyCard} /> : null}
            <div style={{ fontSize: "11px", color: "var(--oh-ui-muted, rgba(255,255,255,0.6))", margin: "0 0 5px" }}>
              Your units ({myUnits.length})
            </div>
            {myUnits.length === 0 && (
              <div style={{ fontSize: "11px", color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", marginBottom: "8px" }}>
                None yet — deploy a unit above, or jump time to let the war unfold.
              </div>
            )}
            {myUnits.map((u) => renderUnit(u, false))}

            {otherUnits.length > 0 && (
              <>
                <div style={{ fontSize: "11px", color: "var(--oh-ui-muted, rgba(255,255,255,0.6))", margin: "8px 0 5px" }}>
                  Other forces ({otherUnits.length})
                </div>
                {otherUnits.map((u) => renderUnit(u, true))}
              </>
            )}
          </div>
        </div>, embeddedHost
      )}
    </>
  );
};

export default ForcesPanel;
