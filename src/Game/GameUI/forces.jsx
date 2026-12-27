/*! Open Historia — Forces panel © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import React, { useCallback, useEffect, useState } from "react";
import {
  subscribeUnits,
  getUnits,
  getPlayerCode,
  getAllowedUnitTypes,
  getInteractionMode,
  setInteractionMode,
  clearInteractionMode,
  updateUnitAdmin,
  UNIT_NOT_SAVED,
} from "../Map/unitsController.js";
import { UNIT_STATUSES, UNIT_TYPES } from "../../runtime/gameState.js";
import { ensurePolityNames, polityDisplayName, subscribePolityNames } from "../../runtime/polityNames.js";
import { APP_HEIGHT, SAFE_BOTTOM, SAFE_LEFT, SAFE_TOP, useTouchPrimary } from "../../runtime/mobileUi.js";
import { useIsMobile } from "../../runtime/useIsMobile.js";
import { useBackToClose } from "../../runtime/backToClose.js";
import { TURN_RUNNING_NOTE } from "../AI/simulationStatus.js";
import { useTurnRunning } from "./useTurnRunning.js";
import { armyDepotPointsFor, armyLimitsFor, cancelArmyDepot, groupPlayerArmies, manpowerStateFor, musterDailyShareFor, orderArmyDepot, removeArmyFront, setArmyFront } from "../AI/armyTurn.js";
import { ARMY_FRONT_MODE_LABELS, ARMY_FRONT_MODES, frontsOf } from "../../runtime/armyFronts.js";
import { DEPOT_MODES, DEPOT_MODE_KEYS, depotDailyShare, depotDaysLeft, depotProgress, normalizeArmyDepots } from "../../runtime/armyDepots.js";
import { normalizeArmies, setArmyOrder } from "../../runtime/armies.js";
import { normalizeArmyObjectives, withoutArmyObjective } from "../../runtime/armyObjectives.js";
import { mutateWorldState } from "../../runtime/gameState.js";
import { loadRegionCatalog } from "../../runtime/assets.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";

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
  "army-front-goal": "Click the map to set the army group's target",
  "army-place": "Click the map to muster your army there",
  "army-order-place": "Click the map to send this army there",
  "army-objective-pick": "Click enemy land to mark it for your armies. Click it again to unmark it.",
  "admin-place": "Click the map to move this unit",
  "structure-place": "Click the map where this structure really is",
};
// The same instruction where there is no mouse to click with.
const TOUCH_MODE_HINT = {
  deploy: "Tap the map to place your unit",
  "army-front-goal": "Tap the map to set the army group's target",
  "army-place": "Tap the map to muster your army there",
  "army-order-place": "Tap the map to send this army there",
  "army-objective-pick": "Tap enemy land to mark it for your armies. Tap it again to unmark it.",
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
  border: "1px solid rgba(255,255,255,0.12)",
  borderRadius: "12px",
  color: "white",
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

const UnitRow = ({ unit, dimmed, onClick }) => (
  <button
    className="oh-tap-row"
    onClick={onClick}
    style={{
      display: "flex",
      alignItems: "center",
      gap: "8px",
      flex: 1,
      minWidth: 0,
      background: "rgba(255,255,255,0.04)",
      border: "1px solid rgba(255,255,255,0.08)",
      borderRadius: "8px",
      padding: "6px 8px",
      cursor: "pointer",
      color: "white",
      textAlign: "left",
      opacity: dimmed ? 0.65 : 1,
    }}
  >
    <span style={{ fontSize: "1.1rem", lineHeight: 1 }}>{TYPE_GLYPH[unit.type] ?? "🛡"}</span>
    <div style={{ minWidth: 0, flex: 1 }}>
      <div style={{ fontSize: "12px", fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
        {unit.name}
      </div>
      <div style={{ fontSize: "10px", color: "rgba(255,255,255,0.55)" }}>
        {TYPE_LABEL[unit.type] ?? unit.type} · {polityDisplayName(unit.ownerCode)} · {unitActivity(unit)}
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
  background: "rgba(0,0,0,0.3)",
  color: "white",
  border: "1px solid rgba(255,255,255,0.15)",
  borderRadius: "6px",
  padding: "4px",
  fontSize: "12px",
};
const smallButtonStyle = {
  background: "rgba(255,255,255,0.08)",
  border: "1px solid rgba(255,255,255,0.15)",
  borderRadius: "6px",
  color: "white",
  cursor: "pointer",
  fontSize: "11px",
  padding: "4px 8px",
};

// The Force Manager's repair form (Cheats → Force Manager opens this panel):
// what a unit is called, what it is, how strong, its status and its note,
// written straight to the unit (updateUnitAdmin) — no order, no AI step — and
// a hand placement anywhere on the map (the admin-place mode Nations.jsx
// handles with placeUnitAdmin).
const UnitEditor = ({ unit, onPlace, onClose }) => {
  const [name, setName] = useState(unit.name);
  const [type, setType] = useState(unit.type);
  const [strength, setStrength] = useState(unit.strength);
  const [status, setStatus] = useState(unit.status);
  const [note, setNote] = useState(unit.note || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const save = async () => {
    if (saving) return;
    setSaving(true);
    setError("");
    let saved = null;
    try {
      saved = await updateUnitAdmin(unit.id, {
        name: name.trim() || unit.name,
        type,
        strength: Math.max(1, Math.min(100, Number(strength) || unit.strength)),
        status,
        note: note.trim(),
      });
    } catch (failure) {
      console.error("Failed to edit unit:", failure);
    }
    setSaving(false);
    if (saved) onClose();
    else setError(UNIT_NOT_SAVED);
  };

  return (
    <div style={{ background: "rgba(255,255,255,0.05)", borderRadius: "8px", padding: "8px", margin: "-2px 0 7px", display: "flex", flexDirection: "column", gap: "5px" }}>
      <input className="oh-tap-row" type="text" value={name} aria-label="Unit name" onChange={(e) => setName(e.target.value)} style={fieldStyle} />
      <div style={{ display: "flex", gap: "5px" }}>
        <select className="oh-tap-row" value={type} aria-label="Unit type" onChange={(e) => setType(e.target.value)} style={{ ...fieldStyle, flex: 1 }}>
          {UNIT_TYPES.map((entry) => (
            <option key={entry} value={entry} style={{ color: "black" }}>{TYPE_LABEL[entry] ?? entry}</option>
          ))}
        </select>
        <input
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
      <select className="oh-tap-row" value={status} aria-label="Unit status" onChange={(e) => setStatus(e.target.value)} style={fieldStyle}>
        {UNIT_STATUSES.map((entry) => (
          <option key={entry} value={entry} style={{ color: "black" }}>{STATUS_LABEL[entry] ?? entry}</option>
        ))}
      </select>
      <input className="oh-tap-row" type="text" value={note} placeholder="Note (optional)" aria-label="Note" onChange={(e) => setNote(e.target.value)} style={fieldStyle} />
      {error && <div role="alert" style={{ color: "#fca5a5", fontSize: "11px" }}>{error}</div>}
      <div style={{ display: "flex", gap: "5px" }}>
        <button className="oh-tap-row" onClick={save} disabled={saving} style={{ ...smallButtonStyle, flex: 1, background: "rgba(59,130,246,0.35)", fontWeight: 600 }}>
          {saving ? "Saving…" : "Save"}
        </button>
        <button className="oh-tap-row" onClick={onPlace} style={{ ...smallButtonStyle, flex: 1 }}>Move on map</button>
        <button className="oh-tap-row" onClick={onClose} style={smallButtonStyle}>Cancel</button>
      </div>
    </div>
  );
};

// Controlled panel: the launcher button lives in the bottom toolbar (chat.jsx
// Toolbar) alongside Chat and Actions; main.jsx owns the open state.
export const ForcesPanel = ({ mapRef, topOffset = "0px", open = false, onToggle, showManager = false }) => {
  const setOpen = (next) => {
    const resolved = typeof next === "function" ? next(open) : next;
    if (resolved !== open) onToggle?.();
  };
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
  // The panel's three short tabs, the muster form (closed until asked for)
  // and the line that says what the last "take the marked regions" order did.
  const [tab, setTab] = useState("mobilise");
  // The Forces panel keeps only the Mobilise tab. The old Deploy and Units
  // forms are reachable only through Cheats → Force Manager (showManager).
  const activeTab = showManager ? tab : "mobilise";
  const [showMuster, setShowMuster] = useState(false);
  // Depot call-up: size of the corps, the place it gathers at, and the last note.
  const [depotMode, setDepotMode] = useState("half");
  const [depotPlaceId, setDepotPlaceId] = useState("");
  const [depotNote, setDepotNote] = useState("");
  const [frontNote, setFrontNote] = useState("");
  const [orderNote, setOrderNote] = useState("");
  const isMobile = useIsMobile();
  const isTouch = useTouchPrimary();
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
  const raiseAvailable = manpower ? Math.max(0, Math.round(Number(manpower.canRaise) || 0)) : null;
  const armyRequested = [armyInfantry, armyCavalry, armyArtillery]
    .reduce((sum, value) => sum + Math.max(0, Math.floor(Number(value) || 0)), 0);
  const armyOverBudget = raiseAvailable !== null && armyRequested > raiseAvailable;

  // The cap of men and armies (AI/armyTurn.js): the age's field force and
  // army count, the men in the player's armies now, and the shared list of
  // enemy provinces marked for the "objective" order.
  const foldCode = (value) => String(value ?? "").trim().toLowerCase();
  const world = worldForManpower;
  const limits = world ? armyLimitsFor(world, gameDate) : null;
  const playerArmies = normalizeArmies(world?.armies).filter((army) => foldCode(army.owner) === foldCode(playerCode));
  const activeArmies = playerArmies.filter((army) => army.status !== "routed");
  const armiesMost = limits?.armiesMost ?? null;
  const armyRoom = armiesMost === null ? null : Math.max(0, armiesMost - playerArmies.length);
  const menCap = manpower ? Math.max(0, Math.round(Number(manpower.field) || 0)) : null;
  const menInArmies = manpower ? Math.max(0, Math.round(Number(manpower.inArmies) || 0)) : 0;
  const objectives = normalizeArmyObjectives(world?.armyObjectives);
  const menLeftToRaise = raiseAvailable === null ? null : Math.max(0, raiseAvailable - armyRequested);

  // Depots: the player picks a size (Reserves, Half or Full) and a place on
  // their own land. Men gather there day by day; a corps forms when the depot
  // is full (runtime/armyDepots.js, AI/armyTurn.js orderArmyDepot).
  const depotPoints = world && playerCode && Array.isArray(regionPlaces)
    ? armyDepotPointsFor(world, playerCode, regionPlaces, 6)
    : [];
  const chosenDepotPlace = depotPoints.find((point) => point.regionId === depotPlaceId) || depotPoints[0] || null;
  const activeDepots = normalizeArmyDepots(world?.armyDepots).filter((depot) => foldCode(depot.country) === foldCode(playerCode));
  const depotPace = world && playerCode
    ? Math.min(2.5, Math.max(0.4, (Number(musterDailyShareFor(world, playerCode, gameDate)) || 0.12) / 0.12))
    : 1;
  const depotOptions = chosenDepotPlace && Array.isArray(regionPlaces)
    ? DEPOT_MODE_KEYS.map((key) => {
      const result = orderArmyDepot(world, {
        country: playerCode,
        mode: key,
        lng: chosenDepotPlace.lng,
        lat: chosenDepotPlace.lat,
        regionId: chosenDepotPlace.regionId,
        regionName: chosenDepotPlace.regionName,
        places: regionPlaces,
        date: gameDate,
      });
      return {
        key,
        label: DEPOT_MODES[key].label,
        days: Math.ceil(DEPOT_MODES[key].days / depotPace),
        men: result?.ok ? result.depot.men : 0,
        can: Boolean(result?.ok),
        error: result?.ok ? "" : (result?.error || "Not enough men in reserve."),
      };
    })
    : [];
  const chosenDepotOption = depotOptions.find((option) => option.key === depotMode) || depotOptions[0] || null;
  const callDepot = () => {
    if (turnRunning || !playerCode || !chosenDepotPlace || !Array.isArray(regionPlaces)) return;
    let note = "";
    void mutateWorldState((current) => {
      const result = orderArmyDepot(current, {
        country: playerCode,
        mode: depotMode,
        lng: chosenDepotPlace.lng,
        lat: chosenDepotPlace.lat,
        regionId: chosenDepotPlace.regionId,
        regionName: chosenDepotPlace.regionName,
        places: regionPlaces,
        date: gameDate,
      });
      if (!result?.ok) {
        note = result?.error || "The depot could not be set.";
        return current;
      }
      note = `${result.depot.men.toLocaleString()} men called up at ${result.depot.regionName || "the depot"}.`;
      return result.world;
    }).then(() => setDepotNote(note)).catch((error) => console.error("Failed to set depot:", error));
  };
  const stopDepot = (depotId) => {
    if (turnRunning) return;
    setDepotNote("");
    void mutateWorldState((current) => cancelArmyDepot(current, { country: playerCode, depotId }))
      .catch((error) => console.error("Failed to stop depot:", error));
  };
  // Army groups: one plan and one goal for several armies (runtime/armyFronts.js).
  const playerFronts = frontsOf(world?.armyFronts, playerCode);
  const formFront = () => {
    if (turnRunning || !playerCode) return;
    let note = "";
    void mutateWorldState((current) => {
      const result = groupPlayerArmies(current, { country: playerCode, mode: "advance" });
      if (!result.ok) { note = result.error || "No ready armies to group."; return current; }
      note = `${result.front.name} formed with ${result.front.armyIds.length} ${result.front.armyIds.length === 1 ? "army" : "armies"}. Set its target on the map.`;
      return result.world;
    }).then(() => setFrontNote(note)).catch((error) => console.error("Failed to form group:", error));
  };
  const changeFrontMode = (frontId, mode) => {
    if (turnRunning || !playerCode) return;
    setFrontNote("");
    void mutateWorldState((current) => setArmyFront(current, { country: playerCode, frontId, mode }).world)
      .catch((error) => console.error("Failed to change group:", error));
  };
  const pickFrontGoal = (frontId) => {
    if (turnRunning || !playerCode) return;
    setInteractionMode({ kind: "army-front-goal", params: { frontId, owner: playerCode } });
    setOpen(false);
  };
  const dropFront = (frontId) => {
    if (turnRunning || !playerCode) return;
    setFrontNote("");
    void mutateWorldState((current) => removeArmyFront(current, { country: playerCode, frontId }))
      .catch((error) => console.error("Failed to drop group:", error));
  };

  const removeObjective = (regionId) => {
    setOrderNote("");
    void mutateWorldState((current) => ({
      ...current,
      armyObjectives: withoutArmyObjective(current?.armyObjectives, regionId),
    })).catch((error) => console.error("Failed to unmark region:", error));
  };
  const clearObjectives = () => {
    setOrderNote("");
    void mutateWorldState((current) => ({ ...current, armyObjectives: [] }))
      .catch((error) => console.error("Failed to clear marked regions:", error));
  };
  const startMarking = () => {
    if (turnRunning) return;
    setOrderNote("");
    setInteractionMode({ kind: "army-objective-pick", params: {} });
    setOpen(false);
  };
  // Every army of the player that is not routed takes the "objective" order:
  // each marches on the nearest free marked region, then the next.
  const orderObjectives = () => {
    if (turnRunning || !objectives.length || !activeArmies.length) return;
    let ordered = 0;
    setOrderNote("");
    void mutateWorldState((current) => {
      const list = normalizeArmies(current?.armies);
      let changed = false;
      const next = list.map((army) => {
        if (foldCode(army.owner) !== foldCode(playerCode) || army.status === "routed" || army.order === "objective") return army;
        const withOrder = setArmyOrder(army, "objective");
        if (!withOrder || withOrder === army) return army;
        changed = true;
        ordered += 1;
        return withOrder;
      });
      return changed ? { ...current, armies: next } : current;
    }).then(() => {
      if (ordered > 0) setOrderNote(`${ordered} ${ordered === 1 ? "army takes" : "armies take"} the marked regions.`);
    }).catch((error) => console.error("Failed to order armies:", error));
  };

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
    setOpen(false);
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
    setOpen(false);
  };

  // Each row flies to its unit; the pencil opens the Force Manager's repair
  // form under it (UnitEditor).
  const [editingId, setEditingId] = useState("");
  const renderUnit = (u, dimmed) => (
    <div key={u.id}>
      <div style={{ display: "flex", gap: "5px", marginBottom: "5px" }}>
        <UnitRow unit={u} dimmed={dimmed} onClick={() => flyTo(u)} />
        <button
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
            setEditingId("");
            setOpen(false);
          }}
        />
      )}
    </div>
  );

  return (
    <>
      {/* Mode banner — global instruction while deploying / moving / attacking. */}
      {mode.kind !== "idle" && (
        <div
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
          <button
            className="oh-tap-row"
            onClick={() => clearInteractionMode()}
            style={{
              background: "rgba(220,70,70,0.25)",
              border: "1px solid rgba(255,255,255,0.15)",
              borderRadius: "6px",
              color: "white",
              cursor: "pointer",
              fontSize: "11px",
              padding: "3px 9px",
            }}
          >
            Cancel
          </button>
        </div>
      )}

      {open && (
        <div
          style={{
            ...surface,
            position: "fixed",
            bottom: `calc(4.75rem + ${SAFE_BOTTOM})`,
            left: `calc(0.5rem + ${SAFE_LEFT})`,
            width: "17rem",
            // 60% of the height the screen actually shows, which follows a
            // phone's address bar and keyboard; 60vh is of the tallest it can.
            maxHeight: `calc(${APP_HEIGHT} * 0.6)`,
            display: "flex",
            flexDirection: "column",
            zIndex: 9999,
            padding: "12px",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" }}>
            <strong style={{ fontSize: "14px" }}>Forces</strong>
            <button
              className="oh-tap"
              onClick={() => setOpen(false)}
              aria-label="Close forces"
              style={{ background: "none", border: "none", color: "rgba(255,255,255,0.6)", cursor: "pointer", fontSize: "14px" }}
            >
              ✕
            </button>
          </div>

          {/* The old Deploy and Units tabs live only in the Cheat's Force Manager. */}
          {showManager && (
            <div role="tablist" aria-label="Forces tabs" style={{ display: "flex", gap: "4px", marginBottom: "8px" }}>
              {[["mobilise", "Mobilise"], ["deploy", "Deploy"], ["units", "Units"]].map(([key, label]) => (
                <button
                  key={key}
                  className="oh-tap-row"
                  onClick={() => setTab(key)}
                  style={{
                    flex: 1,
                    background: activeTab === key ? "rgba(192,57,43,0.45)" : "rgba(255,255,255,0.06)",
                    border: "1px solid rgba(255,255,255,0.14)",
                    borderRadius: "6px",
                    color: activeTab === key ? "white" : "rgba(255,255,255,0.7)",
                    cursor: "pointer",
                    fontSize: "11px",
                    fontWeight: 700,
                    padding: "4px 0",
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          <div style={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
            {activeTab === "mobilise" && (
              <>
                {/* The cap: the age's army count and field force (AI/armyTurn.js),
                    then the men still to raise and the men lost. */}
                <div style={{ background: "rgba(255,255,255,0.05)", borderRadius: "8px", padding: "8px", marginBottom: "8px" }}>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "4px 8px", fontSize: "10px" }}>
                    <div title="Armies you have, and the most this age allows">
                      <div style={{ color: "rgba(255,255,255,0.5)" }}>Armies</div>
                      <div style={{ fontSize: "12px", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                        {playerArmies.length}{armiesMost === null ? "" : ` / ${armiesMost}`}
                      </div>
                    </div>
                    <div title="Men now in your armies, and the most your country can field">
                      <div style={{ color: "rgba(255,255,255,0.5)" }}>Men in armies</div>
                      <div style={{ fontSize: "12px", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                        {menInArmies.toLocaleString()}{menCap === null ? "" : ` / ${menCap.toLocaleString()}`}
                      </div>
                    </div>
                    <div title="Men you can still put into a new army">
                      <div style={{ color: "rgba(255,255,255,0.5)" }}>Can still raise</div>
                      <div style={{ fontSize: "12px", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                        {raiseAvailable === null ? "—" : raiseAvailable.toLocaleString()}
                      </div>
                    </div>
                    <div title="Men lost in battle and not yet replaced">
                      <div style={{ color: "rgba(255,255,255,0.5)" }}>Lost</div>
                      <div style={{ fontSize: "12px", fontWeight: 700, color: manpower && Number(manpower.lost) > 0 ? "#fca5a5" : "white", fontVariantNumeric: "tabular-nums" }}>
                        {manpower ? Math.max(0, Math.round(Number(manpower.lost) || 0)).toLocaleString() : "—"}
                      </div>
                    </div>
                  </div>
                  {turnRunning && (
                    <div style={{ fontSize: "10px", color: "rgba(255,255,255,0.45)", marginTop: "5px" }}>{TURN_RUNNING_NOTE}</div>
                  )}
                </div>

                {/* Depots: men gather at a place on your own land, day by day,
                    and a corps forms there when the depot is full. */}
                <div style={{ background: "rgba(255,255,255,0.05)", borderRadius: "8px", padding: "8px", marginBottom: "8px" }}>
                  <div style={{ fontSize: "11px", fontWeight: 700, marginBottom: "5px" }}>Call up men at a depot</div>
                  <div style={{ display: "flex", gap: "4px", marginBottom: "6px" }}>
                    {depotOptions.map((option) => (
                      <button
                        key={option.key}
                        className="oh-tap-row"
                        onClick={() => setDepotMode(option.key)}
                        disabled={turnRunning}
                        title={option.can ? `${option.men.toLocaleString()} men, about ${option.days} days` : option.error}
                        style={{ flex: 1, background: depotMode === option.key ? "rgba(192,57,43,0.45)" : "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.14)", borderRadius: "6px", color: option.can ? "white" : "rgba(255,255,255,0.4)", cursor: turnRunning ? "not-allowed" : "pointer", fontSize: "10px", fontWeight: 700, padding: "4px 0" }}
                      >
                        {option.label}
                        <div style={{ fontWeight: 400, fontSize: "9px", opacity: 0.75 }}>
                          {option.can ? `${Math.round(option.men / 1000)}k · ${option.days}d` : "—"}
                        </div>
                      </button>
                    ))}
                  </div>
                  {depotPoints.length ? (
                    <select
                      className="oh-tap-row"
                      value={chosenDepotPlace?.regionId || ""}
                      onChange={(e) => setDepotPlaceId(e.target.value)}
                      disabled={turnRunning}
                      aria-label="Depot place"
                      style={{ width: "100%", boxSizing: "border-box", background: "rgba(0,0,0,0.3)", color: "white", border: "1px solid rgba(255,255,255,0.15)", borderRadius: "6px", padding: "4px", fontSize: "11px", marginBottom: "5px" }}
                    >
                      {depotPoints.map((point) => (
                        <option key={point.regionId} value={point.regionId} style={{ color: "black" }}>
                          {point.regionName || point.regionId}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div style={{ fontSize: "10px", color: "rgba(255,255,255,0.45)", marginBottom: "5px" }}>
                      No place of your country is known on the map.
                    </div>
                  )}
                  <button
                    className="oh-tap-row"
                    onClick={callDepot}
                    disabled={turnRunning || !chosenDepotPlace || !chosenDepotOption?.can}
                    style={{ width: "100%", background: "rgba(192,57,43,0.4)", border: "1px solid rgba(255,255,255,0.15)", borderRadius: "6px", color: turnRunning || !chosenDepotOption?.can ? "rgba(255,255,255,0.4)" : "white", cursor: turnRunning || !chosenDepotOption?.can ? "not-allowed" : "pointer", fontSize: "12px", fontWeight: 600, padding: "5px 0" }}
                  >
                    {chosenDepotOption?.can ? `Call up ${chosenDepotOption.men.toLocaleString()} men` : (chosenDepotOption?.error || "Call up men")}
                  </button>
                  {armyRoom !== null && armyRoom <= 0 ? (
                    <div style={{ fontSize: "10px", color: "#fdba74", marginTop: "4px" }}>
                      You already have the most armies this age allows ({armiesMost}).
                    </div>
                  ) : null}
                  {depotNote ? <div style={{ fontSize: "10px", color: "#86efac", marginTop: "5px" }}>{depotNote}</div> : null}
                  {activeDepots.length ? (
                    <div style={{ marginTop: "7px", display: "flex", flexDirection: "column", gap: "4px" }}>
                      {activeDepots.map((depot) => {
                        const percent = depotProgress(depot);
                        const daysLeft = depotDaysLeft(depot, depotDailyShare(depot.mode, depotPace));
                        return (
                          <div key={depot.id} style={{ background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: "6px", padding: "5px 6px", fontSize: "10px" }}>
                            <div style={{ display: "flex", justifyContent: "space-between", gap: "6px" }}>
                              <span style={{ fontWeight: 700 }}>{depot.regionName || "Depot"} · {DEPOT_MODES[depot.mode]?.label || depot.mode}</span>
                              <button
                                className="oh-tap"
                                onClick={() => stopDepot(depot.id)}
                                disabled={turnRunning}
                                style={{ background: "none", border: "none", color: "#fca5a5", cursor: turnRunning ? "not-allowed" : "pointer", fontSize: "10px", padding: 0 }}
                              >
                                Stop
                              </button>
                            </div>
                            <div style={{ height: "4px", background: "rgba(255,255,255,0.12)", borderRadius: "2px", margin: "4px 0" }}>
                              <div style={{ width: `${percent}%`, height: "100%", background: "#4ade80", borderRadius: "2px" }} />
                            </div>
                            <div style={{ color: "rgba(255,255,255,0.6)" }}>
                              {depot.pool.toLocaleString()} / {depot.men.toLocaleString()} men · about {daysLeft} {daysLeft === 1 ? "day" : "days"} left
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                  <div style={{ fontSize: "10px", color: "rgba(255,255,255,0.45)", marginTop: "5px", lineHeight: 1.4 }}>
                    Men gather at the depot each day. A corps forms there when the depot is full.
                  </div>
                </div>

                {/* Army groups: several armies with one goal and one plan. */}
                <div style={{ background: "rgba(255,255,255,0.05)", borderRadius: "8px", padding: "8px", marginBottom: "8px" }}>
                  <div style={{ fontSize: "11px", fontWeight: 700, marginBottom: "5px" }}>Army groups ({playerFronts.length})</div>
                  <button
                    className="oh-tap-row"
                    onClick={formFront}
                    disabled={turnRunning || activeArmies.length === 0}
                    style={{ width: "100%", background: "rgba(192,57,43,0.4)", border: "1px solid rgba(255,255,255,0.15)", borderRadius: "6px", color: turnRunning || activeArmies.length === 0 ? "rgba(255,255,255,0.4)" : "white", cursor: turnRunning || activeArmies.length === 0 ? "not-allowed" : "pointer", fontSize: "11px", fontWeight: 600, padding: "5px 0" }}
                  >
                    Form a group from my ready armies
                  </button>
                  {frontNote ? <div style={{ fontSize: "10px", color: "#86efac", marginTop: "5px" }}>{frontNote}</div> : null}
                  {playerFronts.length ? (
                    <div style={{ marginTop: "7px", display: "flex", flexDirection: "column", gap: "5px" }}>
                      {playerFronts.map((front) => (
                        <div key={front.id} style={{ background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: "6px", padding: "5px 6px", fontSize: "10px" }}>
                          <div style={{ display: "flex", justifyContent: "space-between", gap: "6px", marginBottom: "4px" }}>
                            <span style={{ fontWeight: 700 }}>{front.name} · {front.armyIds.length} {front.armyIds.length === 1 ? "army" : "armies"}</span>
                            <button className="oh-tap" onClick={() => dropFront(front.id)} disabled={turnRunning} style={{ background: "none", border: "none", color: "#fca5a5", cursor: turnRunning ? "not-allowed" : "pointer", fontSize: "10px", padding: 0 }}>
                              Drop
                            </button>
                          </div>
                          <div style={{ display: "flex", gap: "3px", marginBottom: "4px" }}>
                            {ARMY_FRONT_MODES.map((key) => (
                              <button
                                key={key}
                                className="oh-tap-row"
                                onClick={() => changeFrontMode(front.id, key)}
                                disabled={turnRunning}
                                style={{ flex: 1, background: front.mode === key ? "rgba(192,57,43,0.45)" : "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.14)", borderRadius: "6px", color: "white", cursor: turnRunning ? "not-allowed" : "pointer", fontSize: "10px", fontWeight: 600, padding: "3px 0" }}
                              >
                                {ARMY_FRONT_MODE_LABELS[key]}
                              </button>
                            ))}
                          </div>
                          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", color: "rgba(255,255,255,0.65)" }}>
                            <span>Target: {front.goal?.regionName || (front.goal ? "map point" : "none yet")}</span>
                            <button className="oh-tap" onClick={() => pickFrontGoal(front.id)} disabled={turnRunning} style={{ background: "none", border: "none", color: "#93c5fd", cursor: turnRunning ? "not-allowed" : "pointer", fontSize: "10px", padding: 0 }}>
                              Set target
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div style={{ fontSize: "10px", color: "rgba(255,255,255,0.45)", marginTop: "5px", lineHeight: 1.4 }}>
                      A group marches on one target together: the strongest army leads, and the rest stay close and join its battles.
                    </div>
                  )}
                </div>

                {/* Marked regions: one shared list (world.armyObjectives) that
                    the armies with the "objective" order take in turn. */}
                <div style={{ background: "rgba(255,255,255,0.05)", borderRadius: "8px", padding: "8px" }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", marginBottom: "5px" }}>
                    <span style={{ fontSize: "11px", fontWeight: 700 }}>Marked regions ({objectives.length})</span>
                    {objectives.length > 0 ? (
                      <button className="oh-tap-row" onClick={clearObjectives} disabled={turnRunning} style={{ ...smallButtonStyle, fontSize: "10px", padding: "2px 7px" }}>Clear</button>
                    ) : null}
                  </div>
                  <button
                    className="oh-tap-row"
                    onClick={startMarking}
                    disabled={turnRunning}
                    style={{ width: "100%", background: "rgba(245,196,81,0.22)", border: "1px solid rgba(245,196,81,0.5)", borderRadius: "6px", color: "white", cursor: turnRunning ? "not-allowed" : "pointer", fontSize: "11px", fontWeight: 600, padding: "5px 0" }}
                  >
                    Mark enemy land on map
                  </button>
                  {objectives.length ? (
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "4px", marginTop: "6px" }}>
                      {objectives.map((entry, index) => (
                        <button
                          key={entry.regionId}
                          className="oh-tap"
                          title={`Unmark ${entry.regionName || entry.regionId}`}
                          onClick={() => removeObjective(entry.regionId)}
                          style={{ background: "rgba(245,196,81,0.16)", border: "1px solid rgba(245,196,81,0.35)", borderRadius: "999px", color: "rgba(255,255,255,0.9)", cursor: "pointer", fontSize: "10px", padding: "2px 7px" }}
                        >
                          {index + 1}. {entry.regionName || entry.regionId} ✕
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div style={{ fontSize: "10px", color: "rgba(255,255,255,0.45)", marginTop: "5px", lineHeight: 1.4 }}>
                      Mark enemy provinces, then order your armies to take them. Each army goes for the nearest free marked province.
                    </div>
                  )}
                  <button
                    className="oh-tap-row"
                    onClick={orderObjectives}
                    disabled={turnRunning || !objectives.length || activeArmies.length === 0}
                    style={{ width: "100%", marginTop: "6px", background: "rgba(192,57,43,0.4)", border: "1px solid rgba(255,255,255,0.15)", borderRadius: "6px", color: turnRunning || !objectives.length || activeArmies.length === 0 ? "rgba(255,255,255,0.4)" : "white", cursor: turnRunning || !objectives.length || activeArmies.length === 0 ? "not-allowed" : "pointer", fontSize: "11px", fontWeight: 600, padding: "5px 0" }}
                  >
                    {activeArmies.length === 0 ? "No armies to order" : `Order ${activeArmies.length} ${activeArmies.length === 1 ? "army" : "armies"} to take them`}
                  </button>
                  {orderNote ? <div style={{ fontSize: "10px", color: "#86efac", marginTop: "5px" }}>{orderNote}</div> : null}
                </div>
              </>
            )}

            {activeTab === "deploy" && (
              /* Deploy controls */
              <div style={{ background: "rgba(255,255,255,0.05)", borderRadius: "8px", padding: "8px" }}>
                <div style={{ display: "flex", gap: "5px", marginBottom: "6px" }}>
                  <select
                    className="oh-tap-row"
                    value={deployType}
                    onChange={(e) => setDeployType(e.target.value)}
                    style={{ flex: 1, background: "rgba(0,0,0,0.3)", color: "white", border: "1px solid rgba(255,255,255,0.15)", borderRadius: "6px", padding: "4px", fontSize: "12px" }}
                  >
                    {availableTypes.map((t) => (
                      <option key={t} value={t} style={{ color: "black" }}>
                        {TYPE_LABEL[t] ?? t}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    className="oh-tap-row"
                    min={1}
                    max={100}
                    value={deployStrength}
                    onChange={(e) => setDeployStrength(e.target.value)}
                    title="Strength, as a percentage of the formation's established strength"
                    style={{ width: "4rem", background: "rgba(0,0,0,0.3)", color: "white", border: "1px solid rgba(255,255,255,0.15)", borderRadius: "6px", padding: "4px", fontSize: "12px" }}
                  />
                </div>
                <input
                  type="text"
                  className="oh-tap-row"
                  value={deployName}
                  placeholder="Unit name (optional)"
                  onChange={(e) => setDeployName(e.target.value)}
                  style={{ width: "100%", boxSizing: "border-box", background: "rgba(0,0,0,0.3)", color: "white", border: "1px solid rgba(255,255,255,0.15)", borderRadius: "6px", padding: "4px", fontSize: "12px", marginBottom: "6px" }}
                />
                {/* What the formation actually IS. A counter that only says "Naval, 78%"
                    tells the player nothing; "1 aircraft carrier, 2 frigates" does. */}
                <input
                  type="text"
                  className="oh-tap-row"
                  value={deployComposition}
                  placeholder="Composition, e.g. 2 frigates (optional)"
                  onChange={(e) => setDeployComposition(e.target.value)}
                  style={{ width: "100%", boxSizing: "border-box", background: "rgba(0,0,0,0.3)", color: "white", border: "1px solid rgba(255,255,255,0.15)", borderRadius: "6px", padding: "4px", fontSize: "12px", marginBottom: "6px" }}
                />
                <button
                  className="oh-tap-row"
                  onClick={startDeploy}
                  disabled={turnRunning}
                  style={{ width: "100%", background: "rgba(59,130,246,0.35)", border: "1px solid rgba(255,255,255,0.15)", borderRadius: "6px", color: turnRunning ? "rgba(255,255,255,0.4)" : "white", cursor: turnRunning ? "not-allowed" : "pointer", fontSize: "12px", fontWeight: 600, padding: "6px 0" }}
                >
                  Place on map →
                </button>
                {turnRunning && (
                  <div style={{ fontSize: "10px", color: "rgba(255,255,255,0.45)", marginTop: "5px" }}>
                    {TURN_RUNNING_NOTE}
                  </div>
                )}
              </div>
            )}

            {activeTab === "units" && (
              <>
                <div style={{ fontSize: "11px", color: "rgba(255,255,255,0.6)", margin: "0 0 5px" }}>
                  Your units ({myUnits.length})
                </div>
                {myUnits.length === 0 && (
                  <div style={{ fontSize: "11px", color: "rgba(255,255,255,0.35)", marginBottom: "8px" }}>
                    None yet — deploy a unit, or jump time to let the war unfold.
                  </div>
                )}
                {myUnits.map((u) => renderUnit(u, false))}

                {otherUnits.length > 0 && (
                  <>
                    <div style={{ fontSize: "11px", color: "rgba(255,255,255,0.6)", margin: "8px 0 5px" }}>
                      Other forces ({otherUnits.length})
                    </div>
                    {otherUnits.map((u) => renderUnit(u, true))}
                  </>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
};

export default ForcesPanel;
