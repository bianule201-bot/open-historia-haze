/*! Open Historia — named field army card and battle screen © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The click card of an army block (Map/ArmyLayer.jsx): its name, commander,
// objective and every division with its men. From the card, the last battle the
// army fought opens the battle screen (ArmyBattleScreen): the battle's name and
// place, the outcome, and the losses of each side division by division.
//
// Both work like the feature card (Selection/Features.jsx): opened by the map's
// click dispatcher (Map/Nations.jsx) or from the card, a floating card at the
// army's spot on a desktop, a sheet on a phone, and a portal onto document.body.
import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useMap } from "react-map-gl/maplibre";
import { useWorldState } from "../Map/useWorldState.js";
import { getNationColors } from "../../runtime/assets.js";
import { createOwnerRgbResolver, ownerDisplayCss } from "../Map/ownerColors.js";
import { setSelectedArmyId } from "../Map/armySelection.js";
import { watchBattleFx } from "../Map/battleFxStore.js";
import { mutateWorldState } from "../../runtime/gameState.js";
import { spreadArmyPositions } from "../../runtime/armyMap.js";
import { isLand, loadLandGrid, nearestLandPoint } from "../../runtime/armyLand.js";
import { getPlayerCode, setInteractionMode } from "../Map/unitsController.js";
import { generateArmyCommanderReply } from "../AI/armyAI.js";
import { ARMY_DIVISION_TYPES, ARMY_MERGE_KM, ARMY_REST_DAYS, ARMY_ROLES, ARMY_ROLE_LABELS, ORDER_LABELS, armyDivisionSummary, armyEtaDays, armyGroupsOf, armyLevel, armyMen, armyMergeOptions, armyMusterReport, armyOwnerKey, armyWithChatMessage, changeArmyCommander, commanderBonusOf, commanderCandidates, disbandArmy, mergeArmies, newArmyGroup, normalizeArmy, setArmiesOrder, setArmyGroup, setArmyOrder, toggleArmyRole } from "../../runtime/armies.js";
import { useCountryDisplayName } from "../../runtime/polityNames.js";
import { useIsMobile } from "../../runtime/useIsMobile.js";
import { APP_HEIGHT, MAP_CARD_OPENED, SAFE_BOTTOM, SAFE_LEFT, SAFE_RIGHT, SAFE_TOP, useShortTouchScreen } from "../../runtime/mobileUi.js";
import { useBackToClose } from "../../runtime/backToClose.js";
import { dismissRegionPopup } from "./Regions.jsx";
import { dismissFeaturePopup } from "./Features.jsx";
import { dismissUnitPopup } from "./Units.jsx";
import { useCardScreenPos } from "./mapCards.js";
import { formatGameDateReadable } from "../../runtime/gameDates.js";

const DIVISION_LABEL = Object.freeze({
  infantry: "Infantry",
  cavalry: "Cavalry",
  artillery: "Artillery",
  armor: "Armour",
  engineer: "Engineers",
  support: "Support",
});
const divisionLabel = (type) => DIVISION_LABEL[type] || String(type || "");

const STATUS_LABEL = Object.freeze({
  ready: { label: "Ready", color: "#86efac" },
  marching: { label: "Marching", color: "#fcd34d" },
  battle: { label: "In battle", color: "#fca5a5" },
  routed: { label: "Routed", color: "#fdba74" },
  destroyed: { label: "Destroyed", color: "#f87171" },
});
const statusMeta = (status) => STATUS_LABEL[String(status || "").toLowerCase()] || STATUS_LABEL.ready;

const menText = (men) => `${Math.max(0, Math.round(Number(men) || 0)).toLocaleString()} men`;
const foldName = armyOwnerKey;

// A date as the battle report writes it. The game's own reader handles the
// calendars it knows; a plain ISO date (2026-12-04) that it cannot read falls
// back to plain English, so the report never shows a raw machine date.
const MONTHS_EN = Object.freeze(["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]);
const isoDateText = (value) => {
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(String(value ?? "").trim());
  if (!match) return "";
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!(month >= 1 && month <= 12) || !(day >= 1 && day <= 31)) return "";
  return `${day} ${MONTHS_EN[month - 1]} ${match[1]}`;
};
const battleDateText = (value) => {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  return formatGameDateReadable(raw) || isoDateText(raw) || raw;
};

const orderButtonStyle = {
  background: "rgba(255,255,255,0.08)",
  border: "1px solid rgba(255,255,255,0.2)",
  borderRadius: "6px",
  color: "white",
  cursor: "pointer",
  fontSize: "10px",
  fontWeight: 700,
  padding: "5px 7px",
};
const orderButtonActive = {
  ...orderButtonStyle,
  background: "rgba(134,239,172,0.2)",
  border: "1px solid rgba(134,239,172,0.6)",
};
const OrderButton = ({ active = false, disabled = false, style, onClick, children }) => (
  <button
    className="oh-tap"
    disabled={disabled}
    onClick={onClick}
    style={{ ...(active ? orderButtonActive : orderButtonStyle), ...(disabled ? { cursor: "default", opacity: 0.45 } : {}), ...style }}
    type="button"
  >
    {children}
  </button>
);
const ORDER_ROW = { display: "flex", flexWrap: "wrap", gap: "4px", marginTop: "5px" };
const SINGLE_ORDERS = Object.freeze([
  { type: "seize", label: "⚑ Seize towns and provinces" },
  { type: "hold", label: "■ Hold position" },
  { type: "dig", label: "⛏ Dig in" },
  { type: "retreat", label: "← Retreat" },
]);
const GROUP_ORDERS = Object.freeze([
  { type: "seize", label: "⚑ Group seize" },
  { type: "hold", label: "■ Group hold" },
  { type: "dig", label: "⛏ Group dig in" },
  { type: "retreat", label: "← Group retreat" },
]);
const ROLE_HINTS = Object.freeze({
  strike: "Strike force: the staff sends it against enemy armies it can beat.",
  siege: "Siege: the staff sends it to enemy cities and capitals.",
  raider: "Raider: the staff sends it to take enemy provinces. It does not seek battle.",
  reserve: "Reserve: it only marches to relieve your besieged cities, and rests otherwise.",
  garrison: "Garrison: it holds its ground and takes no staff targets.",
});

// ---- the army card's selection store ----------------------------------------------------

let _setArmySelection = null;
let _currentArmySelection = null;
let _dismissArmy = null;

// Called by the map's click dispatcher when an army block is clicked. Clicking
// the same army again closes its card.
export const onArmySelected = (payload) => {
  if (!_setArmySelection || !payload?.id) return;
  if (_currentArmySelection?.id === payload.id) {
    _dismissArmy?.();
    return;
  }
  if (_currentArmySelection) _dismissArmy?.();
  _setArmySelection(payload);
};

export const dismissArmyPopup = () => {
  if (_currentArmySelection) _dismissArmy?.();
};

// ---- the battle screen's store ------------------------------------------------------------

let _setBattleId = null;

// Opens the battle screen on one battle of world.armyBattles, by its id.
export const openArmyBattle = (battleId) => {
  if (typeof battleId === "string" && battleId) _setBattleId?.(battleId);
};

const ANIM_ID = "army-popup-anims";
if (typeof document !== "undefined" && !document.getElementById(ANIM_ID)) {
  const style = document.createElement("style");
  style.id = ANIM_ID;
  style.textContent = `
  @keyframes armyPopupFadeIn {
    from { opacity: 0; transform: translateY(calc(-100% + 10px)); }
    to   { opacity: 1; transform: translateY(-100%); }
  }
  @keyframes armySheetFadeIn {
    from { opacity: 0; transform: translateY(10px); }
    to   { opacity: 1; transform: none; }
  }
  @keyframes armyStampDrop {
    from { opacity: 0; transform: rotate(-14deg) scale(1.5); }
    to   { opacity: 1; transform: rotate(-4deg) scale(1); }
  }
  .army-stamp { animation: armyStampDrop 0.28s cubic-bezier(0.22, 1, 0.36, 1) both; }
  html[data-oh-still-troops] .army-stamp { animation: none; }`;
  document.head.appendChild(style);
}

// A phone's card is a sheet across the bottom, as a feature's is (Features.jsx).
const SHEET_PLACEMENT = {
  left: `calc(0.5rem + ${SAFE_LEFT})`,
  right: `calc(0.5rem + ${SAFE_RIGHT})`,
  bottom: `calc(5rem + ${SAFE_BOTTOM})`,
};
const SHEET_MAX_HEIGHT = `calc(${APP_HEIGHT} - 6rem - ${SAFE_TOP} - 5rem - ${SAFE_BOTTOM})`;

const DetailRow = ({ label, value }) => (
  <div style={{ display: "flex", justifyContent: "space-between", gap: "10px", fontSize: "11px", color: "rgba(255,255,255,0.6)", marginTop: "3px" }}>
    <span style={{ flexShrink: 0 }}>{label}</span>
    <span style={{ color: "rgba(255,255,255,0.9)", textAlign: "right", wordBreak: "break-word" }}>{value}</span>
  </div>
);

// The level mark: one chevron for Seasoned, two for Veteran, three for Elite.
const LEVEL_CHEVRON_COLOR = Object.freeze({ seasoned: "#c98a4b", veteran: "#cfd4dc", elite: "#f2c94c" });
const LevelChevrons = ({ levelKey }) => {
  const count = levelKey === "elite" ? 3 : levelKey === "veteran" ? 2 : levelKey === "seasoned" ? 1 : 0;
  if (!count) return null;
  return (
    <span aria-hidden="true" style={{ color: LEVEL_CHEVRON_COLOR[levelKey], fontSize: "10px", letterSpacing: "1px", marginLeft: "3px" }}>
      {"\u25B8".repeat(count)}
    </span>
  );
};

// A thin stacked bar of the army's arms: one flat colour a type.
const DIVISION_COLORS = Object.freeze({ infantry: "#d97706", cavalry: "#60a5fa", artillery: "#f87171", armor: "#34d399", engineer: "#94a3b8", support: "#64748b" });
const ArmMixBar = ({ types, total }) => {
  const sum = types?.summary ?? {};
  const all = Math.max(0, Number(total) || 0);
  if (all <= 0) return null;
  const parts = ARMY_DIVISION_TYPES.filter((type) => Number(sum[type]) > 0);
  if (!parts.length) return null;
  return (
    <div aria-hidden="true" style={{ display: "flex", gap: "1px", height: "5px", borderRadius: "3px", overflow: "hidden", marginTop: "6px" }}>
      {parts.map((type) => (
        <span key={type} style={{ width: `${(Number(sum[type]) / all) * 100}%`, background: DIVISION_COLORS[type] || "#94a3b8" }} />
      ))}
    </div>
  );
};

const closeButtonStyle = {
  background: "rgba(24,24,27,0.7)",
  border: "1px solid rgba(255,255,255,0.12)",
  borderRadius: "6px",
  width: "20px",
  height: "20px",
  cursor: "pointer",
  color: "rgba(255,255,255,0.5)",
  fontSize: "11px",
  padding: 0,
  flexShrink: 0,
};

export const ArmyPopup = () => {
  const isMobile = useIsMobile();
  const shortTouch = useShortTouchScreen();
  const asSheet = isMobile || shortTouch;
  const { current: map } = useMap();
  const [selection, setSelection] = useState(null);
  const { armies = [], armyBattles = [], wars = [], worldState, armySieges = [] } = useWorldState();
  const [pendingBattleId, setPendingBattleId] = useState(null);
  const [editingCommander, setEditingCommander] = useState(false);
  const [commanderPickOpen, setCommanderPickOpen] = useState(false);
  const [commanderDraft, setCommanderDraft] = useState("");
  const [confirmDisband, setConfirmDisband] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatText, setChatText] = useState("");
  const [chatSending, setChatSending] = useState(false);

  _setArmySelection = (value) => {
    _currentArmySelection = value;
    setSelectedArmyId(value?.id || "");
    setSelection(value);
  };
  _dismissArmy = () => {
    _currentArmySelection = null;
    setSelectedArmyId("");
    setSelection(null);
  };

  // The card follows live world state: an army that moved or changed is the
  // same card with new figures; one no longer in the world closes the card.
  const liveArmy = selection ? armies.find((army) => army.id === selection.id) ?? null : null;

  useEffect(() => {
    if (selection && !liveArmy) _dismissArmy?.();
  }, [selection, liveArmy]);

  // A new army opens a clean card: no half-typed name or chat between armies.
  useEffect(() => {
    setEditingCommander(false);
    setCommanderPickOpen(false);
    setConfirmDisband(false);
    setCommanderDraft("");
    setChatOpen(false);
    setChatText("");
    setChatSending(false);
  }, [selection?.id]);

  // One card at a time on a phone, as a feature's sheet does.
  useEffect(() => {
    if (!asSheet || !selection) return;
    dismissRegionPopup();
    dismissUnitPopup();
    dismissFeaturePopup();
  }, [asSheet, selection]);

  // The token sits at the army's spread place on the map (ArmyLayer.jsx), not
  // its true spot, so the card points at the token, not at a spot 100 km away.
  const [landGrid, setLandGrid] = useState(null);
  useEffect(() => {
    let cancelled = false;
    loadLandGrid().then((grid) => { if (!cancelled && grid) setLandGrid(grid); });
    return () => { cancelled = true; };
  }, []);
  const positions = useMemo(() => {
    const raw = spreadArmyPositions(armies, {
      isLand: landGrid ? (lng, lat) => isLand(landGrid, lng, lat) : null,
    });
    if (!landGrid) return raw;
    const out = {};
    for (const [id, place] of Object.entries(raw)) {
      const spot = nearestLandPoint(landGrid, place);
      out[id] = Number.isFinite(spot?.lng) && Number.isFinite(spot?.lat) ? spot : place;
    }
    return out;
  }, [armies, landGrid]);
  const anchor = liveArmy ? (positions[liveArmy.id] ?? { lng: liveArmy.lng, lat: liveArmy.lat }) : null;
  const screenPos = useCardScreenPos(
    map,
    selection ? anchor : null,
    Boolean(selection) && !asSheet,
  );

  const ownerName = useCountryDisplayName(liveArmy?.owner || selection?.owner || "");

  useEffect(() => {
    if (isMobile && selection) window.dispatchEvent(new CustomEvent(MAP_CARD_OPENED));
  }, [isMobile, selection]);

  useBackToClose(Boolean(selection) && !pendingBattleId, () => _dismissArmy?.());

  // A battle opened from the card closes the card first, so the battle screen
  // stands alone over the map.
  useEffect(() => {
    if (!pendingBattleId) return;
    _dismissArmy?.();
    openArmyBattle(pendingBattleId);
    setPendingBattleId(null);
  }, [pendingBattleId]);

  if (!selection || !liveArmy || (!asSheet && !screenPos)) return null;

  const army = liveArmy;
  const status = statusMeta(army.status);
  const routed = army.status === "routed";
  const total = armyMen(army);
  const summary = armyDivisionSummary(army);
  const basis = army.sizeBasis || null;
  const musterReport = armyMusterReport(army, basis?.musterDailyShare);
  // The siege this army is pressing or helping (Game/AI/armyField.js): live
  // only. Several friendly armies may press one siege together (entry.armies).
  const siege = (Array.isArray(armySieges) ? armySieges : []).find((entry) => entry && !entry.captured
    && (entry.armyId === army.id || (Array.isArray(entry.armies) && entry.armies.some((row) => row?.armyId === army.id)))) || null;
  const latestBattle = ((army.lastBattleId && armyBattles.find((battle) => battle?.id === army.lastBattleId))
    || [...armyBattles].reverse().find((battle) => (
      battle?.sides?.attacker?.armyId === army.id || battle?.sides?.defender?.armyId === army.id
    ))) ?? null;
  // The verdict as this army saw it: victory for the winner, defeat for the loser.
  const latestBattleSide = latestBattle
    ? (latestBattle.sides?.attacker?.armyId === army.id ? "attacker" : latestBattle.sides?.defender?.armyId === army.id ? "defender" : "")
    : "";
  const latestVerdictLabel = latestBattle?.verdict && latestBattleSide
    ? (latestBattle.sides[latestBattleSide].outcome === "victory" ? latestBattle.verdict.label : latestBattle.verdict.loserLabel)
    : "";
  // Only the player may order its own armies.
  const playerCode = getPlayerCode();
  const isMine = Boolean(playerCode && foldName(army.owner) === foldName(playerCode));
  // The armies of countries this one is at war with, for the attack order.
  const enemyNames = new Set();
  for (const war of Array.isArray(wars) ? wars : []) {
    if (!war || String(war.status || "active").toLowerCase() !== "active") continue;
    const a = (Array.isArray(war.sideA) ? war.sideA : []).map(foldName);
    const b = (Array.isArray(war.sideB) ? war.sideB : []).map(foldName);
    if (a.includes(foldName(army.owner))) for (const name of b) enemyNames.add(name);
    if (b.includes(foldName(army.owner))) for (const name of a) enemyNames.add(name);
  }
  const enemyArmies = armies.filter((other) => other.id !== army.id && enemyNames.has(foldName(other.owner)));
  // The army group this army belongs to (same owner, same groupId) and the
  // other groups of its country it may join. A group takes one order together.
  const groupMembers = army.groupId
    ? armies.filter((other) => foldName(other.owner) === foldName(army.owner) && other.groupId === army.groupId)
    : [];
  const groupIds = groupMembers.map((other) => other.id);
  const inGroup = groupIds.length > 1;
  const groupDisabled = routed || groupMembers.some((entry) => entry.status === "routed");
  const otherGroups = isMine ? armyGroupsOf(armies, army.owner).filter((group) => group.id !== army.groupId) : [];
  const groupOrderIs = (type) => inGroup && groupMembers.every((other) => other.order === type);
  const etaDays = armyEtaDays(army);
  const issueOrder = (type, context = {}, ids = [army.id]) => {
    void mutateWorldState((world) => {
      const list = Array.isArray(world?.armies) ? world.armies : [];
      const nextList = setArmiesOrder(list, ids, army.owner, type, context);
      return nextList === list ? world : { ...world, armies: nextList };
    }).catch((error) => console.error("Failed to order army:", error));
  };
  const issueGroupOrder = (type, context = {}) => issueOrder(type, context, groupIds);
  const startAdvanceFor = (ids, owner) => {
    setInteractionMode({ kind: "army-order-place", params: { armyIds: ids, owner } });
    _dismissArmy?.();
  };
  const startAdvance = () => startAdvanceFor([army.id], army.owner);
  const chooseRole = (role) => updateArmy((current) => toggleArmyRole(current, role));
  const chooseGroup = (group) => updateArmy((current) => setArmyGroup(current, group.id, group.name));
  const startNewGroup = () => {
    const fresh = newArmyGroup(armies, army.owner);
    updateArmy((current) => setArmyGroup(current, fresh.id, fresh.name));
  };
  const leaveGroup = () => updateArmy((current) => setArmyGroup(current, "", ""));
  // Changes one army in the world (its commander's name, its talk).
  const updateArmy = (mutator) => {
    void mutateWorldState((world) => {
      const list = Array.isArray(world?.armies) ? world.armies : [];
      const index = list.findIndex((entry) => entry.id === army.id);
      if (index < 0) return world;
      const nextArmy = mutator(list[index]);
      if (!nextArmy || nextArmy === list[index]) return world;
      const nextList = list.slice();
      nextList[index] = nextArmy;
      return { ...world, armies: nextList };
    }).catch((error) => console.error("Failed to update army:", error));
  };
  const saveCommander = () => {
    const name = commanderDraft.trim();
    updateArmy((current) => normalizeArmy({ ...current, commander: name }));
    setEditingCommander(false);
  };
  // Puts a different general in command: he starts with no battle experience.
  const pickCommander = (name) => {
    updateArmy((current) => changeArmyCommander(current, name));
    setCommanderPickOpen(false);
    setEditingCommander(false);
  };
  const mergeInto = (otherId) => {
    void mutateWorldState((world) => mergeArmies(world, army.id, otherId))
      .catch((error) => console.error("Failed to merge armies:", error));
  };
  const disband = () => {
    void mutateWorldState((world) => disbandArmy(world, army.id))
      .then(() => _dismissArmy?.())
      .catch((error) => console.error("Failed to disband army:", error));
  };
  const sendToCommander = async () => {
    const said = chatText.trim();
    if (!said || chatSending) return;
    const history = Array.isArray(army.chat) ? army.chat : [];
    setChatText("");
    setChatSending(true);
    updateArmy((current) => armyWithChatMessage(current, "you", said));
    try {
      const reply = await generateArmyCommanderReply({
        army,
        message: said,
        history,
        language: worldState?.language || "",
      });
      updateArmy((current) => armyWithChatMessage(current, "commander", reply));
    } catch (error) {
      console.warn("The commander could not be reached:", error);
      updateArmy((current) => armyWithChatMessage(current, "commander", "My lines are cut, but I hear you. The army stands ready."));
    } finally {
      setChatSending(false);
    }
  };
  const level = armyLevel(army);
  const mergeOptions = isMine ? armyMergeOptions(army, armies) : [];
  const newCommanders = isMine ? commanderCandidates(army, armies) : [];
  const POPUP_WIDTH = 250;
  // The card opens upward from the token: keep its top on screen even for a
  // long card over an army low on the map, and let its body scroll instead.
  const roomAbove = screenPos ? Math.max(160, screenPos.y - 22) : 400;
  const desktopMaxHeight = `${Math.min(Math.round(window.innerHeight * 0.72), roomAbove)}px`;

  return createPortal(
    <div
      style={{
        position: "fixed",
        ...(asSheet ? SHEET_PLACEMENT : {
          left: screenPos.x - POPUP_WIDTH / 2,
          top: screenPos.y - 14,
          width: `${POPUP_WIDTH}px`,
        }),
        zIndex: 21,
        animation: asSheet
          ? "armySheetFadeIn 0.22s cubic-bezier(0.22, 1, 0.36, 1) both"
          : "armyPopupFadeIn 0.22s cubic-bezier(0.22, 1, 0.36, 1) both",
        fontFamily: "sans-serif",
      }}
    >
      <div
        style={{
          backgroundColor: "rgba(24, 24, 27, 0.96)",
          backdropFilter: "blur(4px)",
          WebkitBackdropFilter: "blur(4px)",
          borderRadius: "12px",
          overflow: "auto",
          maxHeight: asSheet ? SHEET_MAX_HEIGHT : desktopMaxHeight,
          boxShadow: "0 8px 32px rgba(0,0,0,0.5), 0 2px 8px rgba(0,0,0,0.3)",
          border: "1px solid rgba(255,255,255,0.12)",
          color: "white",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "9px", padding: "10px 12px 8px" }}>
          <span aria-hidden="true" style={{ fontSize: "1.4rem", lineHeight: 1 }}>⚔</span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontWeight: 700, fontSize: "13px", wordBreak: "break-word" }}>{army.name}</div>
            <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "5px", marginTop: "1px" }}>
              <span style={{ fontSize: "11px", color: "rgba(255,255,255,0.6)" }}>Army · {ownerName || army.owner}</span>
              <span style={{
                border: `1px solid ${status.color}55`,
                borderRadius: "999px",
                color: status.color,
                fontSize: "9px",
                fontWeight: 800,
                letterSpacing: "0.04em",
                padding: "1px 5px",
                textTransform: "uppercase",
              }}>
                {status.label}
              </span>
            </div>
          </div>
          <button aria-label="Close army card" className="oh-tap" onClick={() => _dismissArmy?.()} style={closeButtonStyle} type="button">✕</button>
        </div>

        <div style={{ padding: "0 12px 10px" }}>
          <DetailRow label="Commander" value={army.commander || "None named"} />
          <DetailRow label="Objective" value={army.objective || "None set"} />
          {army.order ? <DetailRow label="Order" value={ORDER_LABELS[army.order] || army.order} /> : null}
          {army.order === "seize" ? (
            <DetailRow label="Seizing" value={army.marchToName ? army.marchToName : "No target — holding"} />
          ) : null}
          {army.regionName ? <DetailRow label="At" value={army.regionName} /> : null}
          <DetailRow label="Total" value={menText(total)} />
          {musterReport.mustering ? (
            <DetailRow label="Mustering" value={`${musterReport.percent}% → 100% in ${musterReport.days} day${musterReport.days === 1 ? "" : "s"} (${menText(musterReport.men)} of ${menText(musterReport.target)})`} />
          ) : null}
          {basis ? (
            <DetailRow label="Size basis" value={`${Math.round(basis.people || 0).toLocaleString()} people × ${Math.round((basis.manpowerShare || 0) * 10) / 10}% manpower = ${Math.round(basis.fitMen || 0).toLocaleString()} fit`} />
          ) : null}
          {basis && basis.potential !== undefined ? (
            <DetailRow label="Mobilisation potential" value={`${Math.round((basis.potential || 0) * 10) / 10}% of fit men (base ${Math.round((basis.basePotential || 0) * 100) / 100}% × land ${Math.round((basis.landFactor || 1) * 100)}% × reform ${Math.round((basis.reform || 1) * 100)}%) = ${Math.round(basis.fieldForce || 0).toLocaleString()} men`} />
          ) : basis ? (
            <DetailRow label="Field force" value={`${Math.round(basis.fieldForce || 0).toLocaleString()} men`} />
          ) : null}
          {army.seaVoyage ? (
            <DetailRow label="At sea" value={`Crossing to ${army.seaVoyage.name || "the far coast"} · day ${army.seaVoyage.day + 1} of ${army.seaVoyage.days}`} />
          ) : (
            <DetailRow label="Supply" value={army.supply === "out" ? <span style={{ color: "#fca5a5" }}>Out of supply · loses men each day</span> : "In supply"} />
          )}
          {etaDays !== null ? (
            <DetailRow label="March ETA" value={etaDays === 0 ? "At the destination" : `About ${etaDays} day${etaDays === 1 ? "" : "s"}`} />
          ) : null}
          {army.role ? (
            <DetailRow label="Role" value={ARMY_ROLE_LABELS[army.role]} />
          ) : null}
          {army.groupId ? (
            <DetailRow label="Army group" value={`${army.groupName || army.groupId}${inGroup ? ` · ${groupMembers.length} armies` : ""}`} />
          ) : null}
          {army.status === "routed" ? (
            <DetailRow label="Resting" value={`${army.restDays || 0} of ${ARMY_REST_DAYS} days`} />
          ) : null}
          {army.status === "routed" && army.marchToName ? (
            <DetailRow label="Rally point" value={army.marchToName} />
          ) : null}
          {army.order === "advance" && Array.isArray(army.route) && army.route.length > 1 ? (
            <DetailRow label="Waypoints" value={`${army.route.length}`} />
          ) : null}
          {siege ? (
            <DetailRow label="Siege" value={`${siege.city} · ${Math.round(siege.progress)}%${Array.isArray(siege.armies) && siege.armies.length > 1 ? ` · ${siege.armies.length} armies` : ""}`} />
          ) : null}
          <DetailRow label="Experience" value={<span>{level.name} · {army.xp} XP{level.next ? ` (${level.next - army.xp} to next level)` : ""}<LevelChevrons levelKey={level.key} /></span>} />
          <DetailRow label="Commander experience" value={`${army.commanderXp || 0} XP (+${Math.round((commanderBonusOf(army) - 1) * 100)}% strength)`} />

          <div style={{ marginTop: "9px", borderTop: "1px solid rgba(255,255,255,0.1)", paddingTop: "7px" }}>
            <div style={{ fontSize: "10px", fontWeight: 700, letterSpacing: "0.05em", textTransform: "uppercase", color: "rgba(255,255,255,0.5)" }}>
              Divisions ({army.divisions.length})
            </div>
            {army.divisions.length === 0 ? (
              <div style={{ fontSize: "11px", color: "rgba(255,255,255,0.6)", marginTop: "4px" }}>
                No divisions yet.
              </div>
            ) : null}
            {army.divisions.map((division) => (
              <div key={division.id} style={{ display: "flex", justifyContent: "space-between", gap: "8px", fontSize: "11px", marginTop: "4px" }}>
                <span style={{ color: "rgba(255,255,255,0.82)" }}>
                  {division.name ? `${division.name} · ` : ""}{divisionLabel(division.type)}
                </span>
                <span style={{ color: "rgba(255,255,255,0.95)", fontVariantNumeric: "tabular-nums" }}>{menText(division.men)}</span>
              </div>
            ))}
            <ArmMixBar summary={summary} total={total} />
            {army.divisions.length > 1 ? (
              <div style={{ fontSize: "10px", color: "rgba(255,255,255,0.45)", marginTop: "5px" }}>
                {ARMY_DIVISION_TYPES.filter((type) => summary[type]).map((type) => `${summary[type].toLocaleString()} ${divisionLabel(type).toLowerCase()}`).join(" · ")}
              </div>
            ) : null}
          </div>

          {isMine ? (
            <div style={{ marginTop: "9px", borderTop: "1px solid rgba(255,255,255,0.1)", paddingTop: "7px" }}>
              <div style={{ fontSize: "10px", fontWeight: 700, letterSpacing: "0.05em", textTransform: "uppercase", color: "rgba(255,255,255,0.5)" }}>
                Orders
              </div>
              <div style={ORDER_ROW}>
                <OrderButton disabled={routed} active={army.order === "advance"} onClick={startAdvance}>→ Advance to spot</OrderButton>
                {SINGLE_ORDERS.map(({ type, label }) => (
                  <OrderButton key={type} disabled={routed} active={army.order === type} onClick={() => issueOrder(type)}>{label}</OrderButton>
                ))}
              </div>
              {routed ? (
                <div style={{ fontSize: "10px", color: "#fdba74", marginTop: "4px" }}>
                  This army is routed. Wait for it to rest and recover before you give it an order.
                </div>
              ) : null}
              <div style={{ fontSize: "10px", color: "rgba(255,255,255,0.5)", marginTop: "4px" }}>
                Advance: click the map to send it there. Click again to add a waypoint.
              </div>
              <div style={{ fontSize: "10px", color: "rgba(255,255,255,0.5)", marginTop: "2px" }}>
                Seize: the army takes enemy towns and provinces by itself, skips targets with a stronger enemy force near them, and joins friendly sieges.
              </div>
              <div style={{ marginTop: "7px" }}>
                <div style={{ fontSize: "10px", fontWeight: 700, letterSpacing: "0.05em", textTransform: "uppercase", color: "rgba(255,255,255,0.5)" }}>
                  Role
                </div>
                <div style={ORDER_ROW}>
                  {ARMY_ROLES.map((role) => (
                    <OrderButton key={role} disabled={routed} active={army.role === role} onClick={() => chooseRole(role)}>{ARMY_ROLE_LABELS[role]}</OrderButton>
                  ))}
                </div>
                {army.role ? (
                  <div style={{ fontSize: "10px", color: "rgba(255,255,255,0.5)", marginTop: "4px" }}>{ROLE_HINTS[army.role]}</div>
                ) : (
                  <div style={{ fontSize: "10px", color: "rgba(255,255,255,0.45)", marginTop: "4px" }}>Pick a role and the general staff gives this army targets each day. Pick it again to clear it.</div>
                )}
                <div style={{ fontSize: "10px", color: "rgba(255,255,255,0.45)", marginTop: "2px" }}>A direct order overrides a role. Pick the role again to resume it.</div>
                <div style={{ fontSize: "10px", fontWeight: 700, letterSpacing: "0.05em", textTransform: "uppercase", color: "rgba(255,255,255,0.5)", marginTop: "7px" }}>
                  Army group
                </div>
                {army.groupId ? (
                  <div style={{ fontSize: "10px", color: "rgba(255,255,255,0.65)", marginTop: "4px" }}>
                    {army.groupName || army.groupId} · {groupMembers.length} {groupMembers.length === 1 ? "army" : "armies"}
                  </div>
                ) : null}
                <div style={ORDER_ROW}>
                  {army.groupId ? (
                    <OrderButton onClick={leaveGroup}>Leave group</OrderButton>
                  ) : (
                    <OrderButton onClick={startNewGroup}>New group</OrderButton>
                  )}
                  {otherGroups.map((group) => (
                    <OrderButton key={group.id} onClick={() => chooseGroup(group)}>Join {group.name}</OrderButton>
                  ))}
                </div>
                {inGroup ? (
                  <>
                    <div style={ORDER_ROW}>
                      <OrderButton disabled={groupDisabled} active={groupOrderIs("advance")} onClick={() => startAdvanceFor(groupIds, army.owner)}>→ Group advance to spot</OrderButton>
                      {GROUP_ORDERS.map(({ type, label }) => (
                        <OrderButton key={type} disabled={groupDisabled} active={groupOrderIs(type)} onClick={() => issueGroupOrder(type)}>{label}</OrderButton>
                      ))}
                    </div>
                    {enemyArmies.length ? (
                      <div style={{ ...ORDER_ROW, marginTop: "4px" }}>
                        {enemyArmies.map((other) => (
                          <OrderButton
                            key={other.id}
                            disabled={groupDisabled}
                            active={groupOrderIs("attack") && groupMembers.every((entry) => entry.orderTargetArmyId === other.id)}
                            onClick={() => issueGroupOrder("attack", { targetArmyId: other.id, targetName: other.name, targetLng: other.lng, targetLat: other.lat })}
                          >
                            ⚔ Group attack {other.name}
                          </OrderButton>
                        ))}
                      </div>
                    ) : null}
                  </>
                ) : null}
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "4px", marginTop: "6px" }}>
                {!confirmDisband ? (
                  <OrderButton onClick={() => setConfirmDisband(true)} style={{ border: "1px solid rgba(248,113,113,0.45)", color: "#fca5a5" }}>Disband army</OrderButton>
                ) : (
                  <>
                    <OrderButton onClick={disband} style={{ background: "rgba(248,113,113,0.22)", border: "1px solid rgba(248,113,113,0.7)", color: "#fecaca" }}>Confirm disband</OrderButton>
                    <OrderButton onClick={() => setConfirmDisband(false)}>Keep army</OrderButton>
                  </>
                )}
              </div>
              {confirmDisband ? (
                <div style={{ fontSize: "10px", color: "rgba(255,255,255,0.55)", marginTop: "4px" }}>
                  The army leaves the map. Its men return to the reserve. Its land stays occupied until peace.
                </div>
              ) : null}
              {enemyArmies.length ? (
                <>
                  <div style={{ fontSize: "10px", color: "rgba(255,255,255,0.5)", marginTop: "6px" }}>Attack an enemy army</div>
                  <div style={{ ...ORDER_ROW, marginTop: "4px" }}>
                    {enemyArmies.map((other) => (
                      <OrderButton
                        key={other.id}
                        disabled={routed}
                        active={army.order === "attack" && army.orderTargetArmyId === other.id}
                        onClick={() => issueOrder("attack", { targetArmyId: other.id, targetName: other.name, targetLng: other.lng, targetLat: other.lat })}
                      >
                        ⚔ {other.name}
                      </OrderButton>
                    ))}
                  </div>
                </>
              ) : null}
            </div>
          ) : null}

          {army.orderReply ? (
            <div style={{ marginTop: "9px", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: "8px", padding: "6px 7px" }}>
              <div style={{ fontSize: "9px", fontWeight: 800, letterSpacing: "0.05em", textTransform: "uppercase", color: "rgba(255,255,255,0.55)" }}>
                {army.commander || "Commander"} replies
              </div>
              <div style={{ fontSize: "11px", fontStyle: "italic", color: "rgba(255,255,255,0.92)", marginTop: "2px" }}>
                “{army.orderReply}”
              </div>
            </div>
          ) : null}

          {isMine ? (
            <div style={{ marginTop: "9px", borderTop: "1px solid rgba(255,255,255,0.1)", paddingTop: "7px" }}>
              <div style={{ fontSize: "10px", fontWeight: 700, letterSpacing: "0.05em", textTransform: "uppercase", color: "rgba(255,255,255,0.5)" }}>
                Merge
              </div>
              <div style={{ fontSize: "10px", color: "rgba(255,255,255,0.5)", marginTop: "3px" }}>
                Fold a friendly army within {ARMY_MERGE_KM} km into this one. This army keeps its commander and place and takes a new name for the bigger army.
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "4px", marginTop: "4px" }}>
                {mergeOptions.map((other) => (
                  <button key={other.id} className="oh-tap" onClick={() => mergeInto(other.id)} style={orderButtonStyle} type="button">
                    {other.name} · {other.men.toLocaleString()} men · {other.km} km
                  </button>
                ))}
              </div>
              {mergeOptions.length === 0 ? (
                <div style={{ fontSize: "10px", color: "rgba(255,255,255,0.45)", marginTop: "3px" }}>No friendly army is within reach.</div>
              ) : null}
            </div>
          ) : null}

          {isMine ? (
            <div style={{ marginTop: "9px", borderTop: "1px solid rgba(255,255,255,0.1)", paddingTop: "7px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "6px" }}>
                <div style={{ fontSize: "10px", fontWeight: 700, letterSpacing: "0.05em", textTransform: "uppercase", color: "rgba(255,255,255,0.5)" }}>
                  Commander
                </div>
                {!editingCommander && !commanderPickOpen ? (
                  <div style={{ display: "flex", gap: "4px" }}>
                    <button className="oh-tap" onClick={() => setCommanderPickOpen(true)} style={orderButtonStyle} type="button">Change commander</button>
                    <button className="oh-tap" onClick={() => { setCommanderDraft(army.commander || ""); setEditingCommander(true); }} style={orderButtonStyle} type="button">Rename</button>
                  </div>
                ) : null}
              </div>
              {commanderPickOpen ? (
                <div style={{ marginTop: "5px" }}>
                  <div style={{ fontSize: "10px", color: "rgba(255,255,255,0.55)" }}>
                    Pick a new commander. He takes over at once, with no battle experience of his own.
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "4px", marginTop: "4px" }}>
                    {newCommanders.map((name) => (
                      <button key={name} className="oh-tap" onClick={() => pickCommander(name)} style={orderButtonStyle} type="button">{name}</button>
                    ))}
                  </div>
                  {newCommanders.length === 0 ? (
                    <div style={{ fontSize: "10px", color: "rgba(255,255,255,0.45)", marginTop: "3px" }}>No other commander is free.</div>
                  ) : null}
                  <div style={{ display: "flex", gap: "4px", marginTop: "5px" }}>
                    <button className="oh-tap" onClick={() => setCommanderPickOpen(false)} style={orderButtonStyle} type="button">Cancel</button>
                  </div>
                </div>
              ) : null}
              {editingCommander ? (
                <div style={{ display: "flex", gap: "4px", marginTop: "5px" }}>
                  <input
                    type="text"
                    className="oh-tap-row"
                    value={commanderDraft}
                    placeholder="Commander name"
                    onChange={(event) => setCommanderDraft(event.target.value)}
                    onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); saveCommander(); } }}
                    style={{ flex: 1, minWidth: 0, background: "rgba(0,0,0,0.3)", color: "white", border: "1px solid rgba(255,255,255,0.15)", borderRadius: "6px", padding: "4px 6px", fontSize: "11px" }}
                  />
                  <button className="oh-tap" onClick={saveCommander} style={orderButtonStyle} type="button">Save</button>
                </div>
              ) : null}
              <div style={{ display: "flex", flexWrap: "wrap", gap: "4px", marginTop: "6px" }}>
                <button className="oh-tap" onClick={() => setChatOpen((open) => !open)} style={orderButtonStyle} type="button">{chatOpen ? "Hide talk" : "Talk to commander"}</button>
              </div>
              {chatOpen ? (
                <div style={{ marginTop: "6px" }}>
                  <div style={{ maxHeight: "140px", overflowY: "auto", display: "flex", flexDirection: "column", gap: "4px" }}>
                    {(army.chat || []).length === 0 ? (
                      <div style={{ fontSize: "10px", color: "rgba(255,255,255,0.5)" }}>Ask {army.commander || "your commander"} about the army.</div>
                    ) : null}
                    {(army.chat || []).map((entry, index) => (
                      <div
                        key={`${index}-${entry.role}`}
                        style={{
                          alignSelf: entry.role === "you" ? "flex-end" : "flex-start",
                          background: entry.role === "you" ? "rgba(59,130,246,0.3)" : "rgba(255,255,255,0.08)",
                          borderRadius: "7px",
                          padding: "4px 6px",
                          maxWidth: "92%",
                          fontSize: "11px",
                          color: "rgba(255,255,255,0.92)",
                        }}
                      >
                        {entry.role === "commander" ? (
                          <div style={{ fontSize: "9px", fontWeight: 700, color: "rgba(255,255,255,0.55)", marginBottom: "1px" }}>{army.commander || "Commander"}</div>
                        ) : null}
                        {entry.text}
                      </div>
                    ))}
                    {chatSending ? <div style={{ fontSize: "10px", color: "rgba(255,255,255,0.5)" }}>The commander is answering…</div> : null}
                  </div>
                  <div style={{ display: "flex", gap: "4px", marginTop: "6px" }}>
                    <input
                      type="text"
                      className="oh-tap-row"
                      value={chatText}
                      placeholder="Write to your commander"
                      onChange={(event) => setChatText(event.target.value)}
                      onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void sendToCommander(); } }}
                      style={{ flex: 1, minWidth: 0, background: "rgba(0,0,0,0.3)", color: "white", border: "1px solid rgba(255,255,255,0.15)", borderRadius: "6px", padding: "4px 6px", fontSize: "11px" }}
                    />
                    <button className="oh-tap" disabled={chatSending || !chatText.trim()} onClick={() => void sendToCommander()} style={{ ...orderButtonStyle, opacity: chatSending || !chatText.trim() ? 0.5 : 1 }} type="button">Send</button>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {latestBattle ? (
            <button
              className="oh-tap"
              onClick={() => setPendingBattleId(latestBattle.id)}
              style={{
                marginTop: "10px",
                width: "100%",
                background: "rgba(255,255,255,0.08)",
                border: "1px solid rgba(255,255,255,0.18)",
                borderRadius: "7px",
                color: "white",
                cursor: "pointer",
                fontSize: "11px",
                fontWeight: 700,
                padding: "6px 8px",
              }}
              type="button"
            >
              Battle report: {latestBattle.name}
              {latestVerdictLabel ? <span style={{ display: "block", fontWeight: 600, color: "#fcd34d", marginTop: "2px" }}>{latestVerdictLabel}</span> : null}
            </button>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
};

// The battle screen: a full-screen report of one battle of world.armyBattles.
// The outcome, who led each side, and the losses of every division on both
// sides. Opened by openArmyBattle(id); closed by its button, the backdrop, Esc,
// or Back on a phone.
export const ArmyBattleScreen = () => {
  const { current: mapRef } = useMap();
  const { armyBattles = [], polityOverrides } = useWorldState();
  const [battleId, setBattleId] = useState(null);
  const [colorMap, setColorMap] = useState({});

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
  const resolveOwnerRgb = useMemo(
    () => createOwnerRgbResolver(colorMap, polityOverrides),
    [colorMap, polityOverrides],
  );

  _setBattleId = (id) => setBattleId(id);
  const close = () => setBattleId(null);

  useEffect(() => {
    if (!battleId || typeof window === "undefined") return undefined;
    const onKey = (event) => { if (event.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [battleId]);

  useBackToClose(Boolean(battleId), close);

  const battle = battleId ? armyBattles.find((entry) => entry.id === battleId) ?? null : null;
  // The record can be gone (a game switched under it): close the screen.
  useEffect(() => {
    if (battleId && !battle) setBattleId(null);
  }, [battleId, battle]);

  if (!battle) return null;

  // Close the report and open the battle's own full-screen view. The map and
  // its camera stay as they are.
  const seeBattle = () => {
    const id = battle.id;
    close();
    watchBattleFx(id, battle);
  };

  const attacker = battle.sides.attacker;
  const defender = battle.sides.defender;
  const winner = battle.winner === "attacker" ? attacker : defender;
  const loser = battle.winner === "attacker" ? defender : attacker;
  // The stamp shows the player's own result when the player's country fought:
  // a winner's label for a win, a loser's label for a loss. Otherwise it shows
  // the winner's verdict.
  const playerCode = getPlayerCode();
  const playerFought = Boolean(playerCode) && [attacker.country, defender.country].some((name) => foldName(name) === foldName(playerCode));
  const playerSide = playerFought ? (foldName(attacker.country) === foldName(playerCode) ? attacker : defender) : null;
  const stampLabel = playerSide
    ? (playerSide.outcome === "victory" ? (battle.verdict?.label || "Victory") : (battle.verdict?.loserLabel || "Defeat"))
    : (battle.verdict?.label || "");
  const stampLoss = Boolean(playerSide && playerSide.outcome !== "victory");
  const stampColor = stampLabel === "Decisive victory" ? "#fcd34d" : stampLabel === "Pyrrhic victory" ? "#d6b28a" : stampLabel === "Stalemate" ? "#cbd5e1" : stampLoss ? "#f87171" : "#e5e7eb";
  const sideColor = (country) => ownerDisplayCss(resolveOwnerRgb, country, "#52525b");

  const dateText = battle.date ? battleDateText(battle.date) : "";
  return createPortal(
    <div
      onClick={close}
      role="presentation"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 10060,
        background: "rgba(4, 6, 9, 0.78)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "calc(1rem + env(safe-area-inset-top, 0px)) calc(1rem + env(safe-area-inset-right, 0px)) calc(1rem + env(safe-area-inset-bottom, 0px)) calc(1rem + env(safe-area-inset-left, 0px))",
        fontFamily: "sans-serif",
        color: "white",
      }}
    >
      <div
        aria-labelledby="army-battle-title"
        aria-modal="true"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        style={{
          width: "min(48rem, 100%)",
          maxHeight: "100%",
          overflow: "auto",
          background: "#18181b",
          border: "1px solid rgba(255,255,255,0.14)",
          borderRadius: "16px",
          boxShadow: "0 24px 64px rgba(0,0,0,0.6)",
        }}
      >
        <div style={{ padding: "1rem 1.1rem 0.9rem", borderBottom: "1px solid rgba(255,255,255,0.1)", display: "flex", gap: "0.7rem", alignItems: "flex-start", background: "#1b1b20", borderRadius: "16px 16px 0 0" }}>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontSize: "1.2rem", fontWeight: 800, lineHeight: 1.25 }} id="army-battle-title">{battle.name}</div>
            <div style={{ marginTop: "0.25rem", fontSize: "0.75rem", color: "rgba(255,255,255,0.6)" }}>
              {[dateText, battle.location?.regionName].filter(Boolean).join(" · ") || "A battle"}
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem", marginTop: "0.55rem" }}>
              {stampLabel ? (
                <span
                  className="army-stamp"
                  style={{
                    border: `2px solid ${stampColor}`,
                    borderRadius: "6px",
                    color: stampColor,
                    display: "inline-block",
                    fontSize: "0.74rem",
                    fontWeight: 900,
                    letterSpacing: "0.07em",
                    padding: "0.24rem 0.55rem",
                    textTransform: "uppercase",
                    transform: "rotate(-4deg)",
                    whiteSpace: "nowrap",
                  }}
                >
                  {stampLabel}
                </span>
              ) : null}
              {battle.verdict?.line ? (
                <span style={{ fontSize: "0.78rem", color: "rgba(255,255,255,0.8)" }}>{battle.verdict.line}</span>
              ) : null}
            </div>
          </div>
          <button aria-label="Close battle report" className="oh-tap" onClick={close} style={closeButtonStyle} type="button">✕</button>
        </div>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: "0.6rem", padding: "0.8rem 1.1rem 0" }}>
          <span style={{ flex: 1, height: "3px", background: sideColor(winner.country), borderRadius: "2px" }} />
          <span style={{ alignItems: "center", background: "#27272a", border: "1px solid rgba(255,255,255,0.2)", borderRadius: "999px", color: "rgba(255,255,255,0.85)", display: "flex", fontSize: "0.6rem", fontWeight: 900, height: "30px", justifyContent: "center", letterSpacing: "0.05em", width: "30px" }}>
            VS
          </span>
          <span style={{ flex: 1, height: "3px", background: sideColor(loser.country), borderRadius: "2px" }} />
        </div>

        <div style={{ display: "grid", gap: "0.8rem", gridTemplateColumns: "repeat(auto-fit, minmax(15rem, 1fr))", padding: "0.7rem 1.1rem 0.9rem" }}>
          {[attacker, defender].map((side) => {
            const colour = sideColor(side.country);
            const heaviest = Math.max(0, ...(side.divisions || []).map((division) => Number(division.menLost) || 0));
            const lostPct = side.menBefore > 0 ? Math.min(100, Math.round((side.menLost / side.menBefore) * 100)) : 0;
            return (
              <div
                key={side.key}
                style={{
                  background: "rgba(255,255,255,0.03)",
                  border: "1px solid rgba(255,255,255,0.1)",
                  borderTop: `4px solid ${colour}`,
                  borderRadius: "12px",
                  padding: "0.7rem 0.8rem",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem", alignItems: "baseline" }}>
                  <div style={{ fontSize: "0.86rem", fontWeight: 800 }}>{side.armyName}</div>
                  <span style={{
                    border: `1px solid ${side.outcome === "victory" ? "#86efac55" : "#f8717155"}`,
                    borderRadius: "999px",
                    color: side.outcome === "victory" ? "#86efac" : "#fca5a5",
                    fontSize: "0.6rem",
                    fontWeight: 800,
                    letterSpacing: "0.04em",
                    padding: "0.12rem 0.4rem",
                    textTransform: "uppercase",
                    whiteSpace: "nowrap",
                  }}>
                    {side.outcome === "victory"
                      ? (battle.verdict?.label || "Victory")
                      : (battle.verdict?.loserLabel || "Defeat")}
                  </span>
                </div>
                <div style={{ fontSize: "0.72rem", color: "rgba(255,255,255,0.6)", marginTop: "0.15rem" }}>
                  {side.country}{side.commander ? ` · ${side.commander}` : ""}
                </div>
                {side.objective ? (
                  <div style={{ fontSize: "0.7rem", color: "rgba(255,255,255,0.5)", marginTop: "0.1rem" }}>Objective: {side.objective}</div>
                ) : null}

                <div style={{ display: "flex", gap: "0.9rem", marginTop: "0.55rem", fontSize: "0.72rem" }}>
                  <div><div style={{ color: "rgba(255,255,255,0.5)" }}>Before</div><div style={{ fontWeight: 700 }}>{side.menBefore.toLocaleString()}</div></div>
                  <div><div style={{ color: "rgba(255,255,255,0.5)" }}>Lost</div><div style={{ fontWeight: 700, color: "#fca5a5" }}>{side.menLost.toLocaleString()}</div></div>
                  <div><div style={{ color: "rgba(255,255,255,0.5)" }}>Left</div><div style={{ fontWeight: 700 }}>{side.menAfter.toLocaleString()}</div></div>
                </div>
                {side.menBefore > 0 ? (
                  <div aria-hidden="true" style={{ background: "rgba(255,255,255,0.08)", borderRadius: "2px", height: "3px", marginTop: "0.4rem", overflow: "hidden" }}>
                    <span style={{ background: "#f87171", display: "block", height: "100%", width: `${lostPct}%` }} />
                  </div>
                ) : null}

                <table style={{ width: "100%", borderCollapse: "collapse", marginTop: "0.6rem", fontSize: "0.72rem" }}>
                  <thead>
                    <tr style={{ color: "rgba(255,255,255,0.5)", textAlign: "right" }}>
                      <th style={{ textAlign: "left", fontWeight: 600, padding: "0.2rem 0" }}>Division</th>
                      <th style={{ fontWeight: 600, padding: "0.2rem 0.25rem" }}>Before</th>
                      <th style={{ fontWeight: 600, padding: "0.2rem 0.25rem" }}>Lost</th>
                      <th style={{ fontWeight: 600, padding: "0.2rem 0" }}>Left</th>
                    </tr>
                  </thead>
                  <tbody>
                    {side.divisions.map((division) => (
                      <tr
                        key={division.id}
                        style={{
                          borderTop: "1px solid rgba(255,255,255,0.07)",
                          textAlign: "right",
                          background: heaviest > 0 && division.menLost === heaviest ? "rgba(248,113,113,0.08)" : undefined,
                        }}
                      >
                        <td style={{ textAlign: "left", padding: "0.3rem 0", color: "rgba(255,255,255,0.85)" }}>
                          {division.name ? `${division.name} · ` : ""}{divisionLabel(division.type)}
                        </td>
                        <td style={{ padding: "0.3rem 0.25rem", fontVariantNumeric: "tabular-nums" }}>{division.menBefore.toLocaleString()}</td>
                        <td style={{ padding: "0.3rem 0.25rem", color: "#fca5a5", fontVariantNumeric: "tabular-nums" }}>{division.menLost.toLocaleString()}</td>
                        <td style={{ padding: "0.3rem 0", fontVariantNumeric: "tabular-nums" }}>{division.menAfter.toLocaleString()}</td>
                      </tr>
                    ))}
                    {side.divisions.length === 0 ? (
                      <tr><td colSpan={4} style={{ padding: "0.35rem 0", color: "rgba(255,255,255,0.5)", textAlign: "left" }}>No divisions listed.</td></tr>
                    ) : null}
                  </tbody>
                </table>

                {Array.isArray(side.reinforcements) && side.reinforcements.length ? (
                  <div style={{ marginTop: "0.55rem", borderTop: "1px solid rgba(255,255,255,0.07)", paddingTop: "0.45rem" }}>
                    <div style={{ color: "rgba(255,255,255,0.5)", fontSize: "0.66rem", fontWeight: 700, letterSpacing: "0.05em", textTransform: "uppercase" }}>Joined armies</div>
                    {side.reinforcements.map((row) => (
                      <div key={row.armyId || row.armyName} style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem", fontSize: "0.7rem", marginTop: "0.22rem" }}>
                        <span style={{ color: "rgba(255,255,255,0.85)" }}>{row.armyName}{row.country ? ` · ${row.country}` : ""}</span>
                        <span style={{ color: "rgba(255,255,255,0.7)", fontVariantNumeric: "tabular-nums" }}>{Number(row.menBefore || 0).toLocaleString()} → {Number(row.menAfter || 0).toLocaleString()}</span>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>

        {battle.summary ? (
          <div style={{ background: "#efe6d0", border: "1px solid #c9b79a", borderRadius: "10px", color: "#2b2118", margin: "0 1.1rem 0.9rem", padding: "0.7rem 0.8rem" }}>
            <div style={{ color: "#7c5f3d", fontSize: "0.62rem", fontWeight: 800, letterSpacing: "0.07em", marginBottom: "0.25rem", textTransform: "uppercase" }}>How the battle took place</div>
            <div style={{ fontFamily: "Georgia, 'Times New Roman', serif", fontSize: "0.82rem", lineHeight: 1.5 }}>{battle.summary}</div>
          </div>
        ) : null}

        <div style={{ padding: "0 1.1rem 1rem", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "1rem", flexWrap: "wrap" }}>
          <div style={{ fontSize: "0.75rem", color: "rgba(255,255,255,0.6)" }}>
            Total: {battle.totalMenBefore.toLocaleString()} men engaged, {battle.totalMenLost.toLocaleString()} lost
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
            <button
              className="oh-tap-row"
              onClick={seeBattle}
              style={{
                alignItems: "center",
                background: "rgba(251,146,60,0.12)",
                border: "1px solid rgba(251,146,60,0.38)",
                borderRadius: "999px",
                color: "rgba(254,215,170,0.95)",
                cursor: "pointer",
                display: "inline-flex",
                font: "inherit",
                fontSize: "0.78rem",
                fontWeight: 700,
                gap: "0.3rem",
                padding: "0.5rem 0.9rem",
              }}
              title="See this battle"
              type="button"
            >
              <span aria-hidden="true" style={{ opacity: 0.8 }}>⚔</span>
              See battle
            </button>
            <button
              className="oh-tap"
              onClick={close}
              style={{
                background: "rgba(255,255,255,0.08)",
                border: "1px solid rgba(255,255,255,0.18)",
                borderRadius: "8px",
                color: "white",
                cursor: "pointer",
                fontSize: "0.78rem",
                fontWeight: 700,
                padding: "0.5rem 0.9rem",
              }}
              type="button"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
};

export default ArmyPopup;
