/*! Open Historia — Battle System: its saved record © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The Battle System keeps its whole state in world.battleSystem. This module
// owns the shape and the one normalizer every read and write passes through.
// Each later step fills one slice; undeveloped slices are still kept as safe
// plain records here so a save never loses the work of a later step.
//
// Nothing here reads a feature switch, the map or the model. It is pure and
// loads under plain Node.

import { BATTLE_SYSTEM_SETTINGS } from "./settings.js";

const S_ALLIES = BATTLE_SYSTEM_SETTINGS.allies;

export const BATTLE_SYSTEM_VERSION = 1;

export const BATTLE_SYSTEM_ARMY_STATUSES = Object.freeze([
  "ready", "marching", "retreating", "fighting", "resting", "disbanded", "destroyed", "surrendered",
]);
export const BATTLE_SYSTEM_SUPPLY_STATES = Object.freeze(["fed", "short", "starving", "cutOff"]);
export const BATTLE_SYSTEM_FORMATIONS = Object.freeze(["spread", "massed"]);
export const BATTLE_SYSTEM_STANCES = Object.freeze(["cautious", "normal", "allOut"]);
export const BATTLE_SYSTEM_MOBILISATION_RATES = Object.freeze(["professional", "conscription", "massLevy"]);
export const BATTLE_SYSTEM_MOBILISATION_STATUSES = Object.freeze(["arriving", "done", "cancelled"]);
export const BATTLE_SYSTEM_OCCUPATION_KINDS = Object.freeze(["openTown", "garrisoned", "fortress"]);
export const BATTLE_SYSTEM_CORPS_KINDS = Object.freeze(["infantry", "cavalry", "artillery"]);
export const BATTLE_SYSTEM_GROUND_KINDS = Object.freeze(["road", "rough", "veryRough", "impassable"]);
export const BATTLE_SYSTEM_INTEL_SOURCES = Object.freeze(["unscouted", "cavalry", "spy"]);
export const BATTLE_SYSTEM_ALLY_COMMITMENTS = Object.freeze(["full", "limited", "wavering"]);
export const BATTLE_SYSTEM_ALLY_STATUSES = Object.freeze(["joined", "holding", "refused"]);
export const BATTLE_SYSTEM_ALLY_DECISIONS = Object.freeze(["join", "hold", "refuse"]);

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value, most = 160) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
const fold = (value) => clean(value).toLowerCase();
const whole = (value, fallback = 0, min = 0, max = 1000000000) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) : fallback;
};
const numberIn = (value, fallback = 0, min = 0, max = 1000000) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
};
const choice = (value, choices, fallback) => (choices.includes(value) ? value : fallback);
const rows = (value, most) => list(value).filter(isRecord).slice(0, most);

const safeClone = (value, mostBytes = 2000000) => {
  if (!isRecord(value)) return null;
  try {
    const text = JSON.stringify(value);
    if (!text || text.length > mostBytes) return null;
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const menOf = (value) => ({
  infantry: whole(value?.infantry, 0, 0, 100000000),
  cavalry: whole(value?.cavalry, 0, 0, 100000000),
  artillery: whole(value?.artillery, 0, 0, 100000000),
});

// A country-keyed map of figures, such as war support 0-100. Names are kept as
// written because the diplomacy ledgers resolve a country's current name.
const countryNumbers = (value, { min = 0, max = 100, most = 200 } = {}) => {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value)
      .map(([country, number]) => [clean(country), numberIn(number, Number.NaN, min, max)])
      .filter(([country, number]) => country && Number.isFinite(number))
      .slice(0, most),
  );
};

const countryRegionLists = (value) => {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value)
      .map(([country, regions]) => [clean(country), [...new Set(list(regions).map((region) => clean(region)).filter(Boolean))].slice(0, 2000)])
      .filter(([country]) => country)
      .slice(0, 200),
  );
};

export const emptyBattleSystemState = () => ({
  version: BATTLE_SYSTEM_VERSION,
  startedDate: "",
  ground: {},
  armies: [],
  wars: [],
  occupations: [],
  battles: [],
  intel: [],
  mobilisations: [],
  allies: [],
  notices: [],
  pendingSkip: null,
});

export const battleSystemArmyMen = (army) => {
  const men = menOf(army?.men);
  return men.infantry + men.cavalry + men.artillery;
};

// A corps is one arm of an army (infantry, cavalry or artillery) with its
// place on the map, arranged by the engine, never by the player. Its men are
// that arm's men; the army's own totals stay authoritative.
const normalizeCorps = (value, armyId) => rows(value, 6).map((row) => {
  const kind = choice(row.kind, BATTLE_SYSTEM_CORPS_KINDS, "");
  const regionId = clean(row.regionId);
  if (!kind || !regionId) return null;
  return {
    id: clean(row.id) || `${armyId}:${kind}`,
    kind,
    regionId,
    men: menOf(row.men),
  };
}).filter(Boolean);

// A region's ground can be set in the saved record; an absent region is road
// (or follows the scenario's region type rules in the engine).
const normalizeGround = (value) => {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value)
      .map(([regionId, kind]) => [clean(regionId), choice(kind, BATTLE_SYSTEM_GROUND_KINDS, "")])
      .filter(([regionId, kind]) => regionId && kind)
      .slice(0, 10000),
  );
};

// One field army. A row without an owner or a place cannot be placed, marched
// or supplied, so it is left out rather than kept as a ghost.
const normalizeArmy = (value) => {
  if (!isRecord(value)) return null;
  const id = clean(value.id);
  const owner = clean(value.owner);
  const locationId = clean(value.locationId);
  if (!id || !owner || !locationId) return null;
  const path = [...new Set(list(value.path).map((regionId) => clean(regionId)).filter(Boolean))].slice(0, 2000);
  const supply = choice(value.supply, BATTLE_SYSTEM_SUPPLY_STATES, "fed");
  const defaultShare = supply === "fed" ? 1 : supply === "short" ? 0.75 : 0;
  return {
    id,
    owner,
    name: clean(value.name),
    men: menOf(value.men),
    morale: numberIn(value.morale, 80, 0, 100),
    supply,
    supplyRatio: numberIn(value.supplyRatio, defaultShare, 0, 1),
    cutOffDays: whole(value.cutOffDays, 0, 0, 1000000),
    holdsUntilDate: clean(value.holdsUntilDate, 40),
    locationId,
    targetId: clean(value.targetId),
    path,
    marchProgress: numberIn(value.marchProgress, 0, 0, 1000000),
    lastMoveDate: clean(value.lastMoveDate, 40),
    formation: choice(value.formation, BATTLE_SYSTEM_FORMATIONS, "spread"),
    stance: choice(value.stance, BATTLE_SYSTEM_STANCES, "normal"),
    status: choice(value.status, BATTLE_SYSTEM_ARMY_STATUSES, "ready"),
    corps: normalizeCorps(value.corps, id),
    createdDate: clean(value.createdDate, 40),
    ...(whole(value.peakMen, 0, 0, 100000000) > 0 ? { peakMen: whole(value.peakMen, 0, 0, 100000000) } : null),
    ...(clean(value.lastRecoveryDate, 40) ? { lastRecoveryDate: clean(value.lastRecoveryDate, 40) } : null),
  };
};

const normalizeWar = (value) => {
  if (!isRecord(value)) return null;
  const warId = clean(value.warId);
  if (!warId) return null;
  return {
    warId,
    startedDate: clean(value.startedDate, 40),
    endedDate: clean(value.endedDate, 40),
    goals: countryRegionLists(value.goals),
    support: countryNumbers(value.support, { min: 0, max: 100 }),
    points: countryNumbers(value.points, { min: 0, max: 100000, most: 200 }),
    sought: [...new Set(list(value.sought).map((name) => clean(name)).filter(Boolean))].slice(0, 60),
  };
};

const normalizeAlly = (value) => {
  if (!isRecord(value)) return null;
  const warId = clean(value.warId);
  const owner = clean(value.owner);
  if (!warId || !owner) return null;
  return {
    warId,
    owner,
    commitment: choice(value.commitment, BATTLE_SYSTEM_ALLY_COMMITMENTS, "limited"),
    trust: numberIn(value.trust, S_ALLIES.trustStart, S_ALLIES.trustMin, S_ALLIES.trustMax),
    status: choice(value.status, BATTLE_SYSTEM_ALLY_STATUSES, "joined"),
    sharedTarget: clean(value.sharedTarget),
    calledDate: clean(value.calledDate, 40),
    answeredDate: clean(value.answeredDate, 40),
  };
};

const normalizeOccupation = (value) => {
  if (!isRecord(value)) return null;
  const regionId = clean(value.regionId);
  const legalOwner = clean(value.legalOwner);
  const occupier = clean(value.occupier);
  if (!regionId || !legalOwner || !occupier) return null;
  const row = {
    regionId,
    legalOwner,
    occupier,
    kind: choice(value.kind, BATTLE_SYSTEM_OCCUPATION_KINDS, "openTown"),
    sinceDate: clean(value.sinceDate, 40),
    progressDays: numberIn(value.progressDays, 0, 0, 100000),
  };
  const armyId = clean(value.armyId);
  if (armyId) row.armyId = armyId;
  if (value.completed === true) row.completed = true;
  const completedDate = clean(value.completedDate, 40);
  if (completedDate) row.completedDate = completedDate;
  return row;
};

const normalizeMobilisation = (value) => {
  if (!isRecord(value)) return null;
  const id = clean(value.id);
  const owner = clean(value.owner);
  if (!id || !owner) return null;
  const orderedMen = whole(value.orderedMen, 0, 0, 100000000);
  const arrivedMen = whole(value.arrivedMen, 0, 0, orderedMen);
  return {
    id,
    owner,
    cityId: clean(value.cityId),
    rate: choice(value.rate, BATTLE_SYSTEM_MOBILISATION_RATES, "professional"),
    mix: menOf(value.mix),
    orderedMen,
    arrivedMen,
    orderedDate: clean(value.orderedDate, 40),
    ...(clean(value.lastArrivalDate, 40) ? { lastArrivalDate: clean(value.lastArrivalDate, 40) } : null),
    status: choice(value.status, BATTLE_SYSTEM_MOBILISATION_STATUSES, orderedMen > arrivedMen ? "arriving" : "done"),
  };
};

// One scouting report about a foreign army. Rows without a viewer or an army
// cannot be read, so they are dropped.
const normalizeIntel = (value) => {
  if (!isRecord(value)) return null;
  const viewer = clean(value.viewer);
  const armyId = clean(value.armyId);
  if (!viewer || !armyId) return null;
  const source = choice(value.source, BATTLE_SYSTEM_INTEL_SOURCES, "unscouted");
  return {
    id: clean(value.id) || `${viewer}::${armyId}`,
    viewer,
    armyId,
    subjectOwner: clean(value.subjectOwner),
    source,
    seenMen: whole(value.seenMen, 0, 0, 100000000),
    atDate: clean(value.atDate, 40),
  };
};

// One stored battle event. Every fact the replay needs is kept; the reader
// cleans the identifying fields and keeps the rest as plain, bounded data.
const normalizeBattle = (value) => {
  if (!isRecord(value)) return null;
  const id = clean(value.id);
  if (!id) return null;
  const row = safeClone(value);
  if (!row) return null;
  row.id = id;
  if ("date" in row) row.date = clean(row.date, 40);
  if ("regionId" in row) row.regionId = clean(row.regionId);
  if ("warId" in row) row.warId = clean(row.warId);
  return row;
};

// One notice: a thing the player should know that did not stop the skip, or
// the short record of a battle, retreat, rearguard or surrender.
const normalizeNotice = (value) => {
  if (!isRecord(value)) return null;
  const id = clean(value.id);
  const type = clean(value.type);
  if (!id || !type) return null;
  return {
    id,
    date: clean(value.date, 40),
    type,
    key: clean(value.key),
    owner: clean(value.owner),
    armyId: clean(value.armyId),
    regionId: clean(value.regionId),
    battleId: clean(value.battleId),
    data: isRecord(value.data) ? safeClone(value.data) : null,
  };
};

// A time skip stopped for the player's orders. It keeps where it stopped and
// how many days remain, so the pause survives a reload and can be resumed.
const normalizePendingSkip = (value) => {
  if (!isRecord(value)) return null;
  const skipId = clean(value.skipId);
  if (!skipId) return null;
  return {
    skipId,
    startedDate: clean(value.startedDate, 40),
    targetDate: clean(value.targetDate, 40),
    pausedDate: clean(value.pausedDate, 40),
    daysDone: whole(value.daysDone, 0, 0, 1000000),
    daysRemaining: whole(value.daysRemaining, 0, 0, 1000000),
    stage: choice(value.stage, ["done", "battle"], "done"),
    reasons: rows(value.reasons, 30).map((reason) => ({
      type: clean(reason.type),
      key: clean(reason.key),
      owner: clean(reason.owner),
      armyId: clean(reason.armyId),
      regionId: clean(reason.regionId),
      date: clean(reason.date, 40),
    })).filter((reason) => reason.type && reason.key),
    handled: [...new Set(list(value.handled).map((key) => clean(key)).filter(Boolean))].slice(0, 500),
    context: isRecord(value.context) ? safeClone(value.context) : null,
  };
};

export const normalizeBattleSystemState = (value) => {
  if (!isRecord(value)) return null;
  const pendingSkip = normalizePendingSkip(value.pendingSkip);
  return {
    version: BATTLE_SYSTEM_VERSION,
    startedDate: clean(value.startedDate, 40),
    ground: normalizeGround(value.ground),
    armies: rows(value.armies, 4000).map(normalizeArmy).filter(Boolean),
    wars: rows(value.wars, 2000).map(normalizeWar).filter(Boolean),
    occupations: rows(value.occupations, 4000).map(normalizeOccupation).filter(Boolean),
    battles: rows(value.battles, 5000).map(normalizeBattle).filter(Boolean),
    intel: rows(value.intel, 8000).map(normalizeIntel).filter(Boolean),
    mobilisations: rows(value.mobilisations, 2000).map(normalizeMobilisation).filter(Boolean),
    allies: rows(value.allies, 2000).map(normalizeAlly).filter(Boolean),
    notices: rows(value.notices, 4000).map(normalizeNotice).filter(Boolean),
    pendingSkip,
  };
};

// Whether turning the Battle System off would abandon live work. It is true
// while an army, an occupation, an unfinished call-up, an unfinished Battle
// System war or a paused time skip remains. Ended wars and destroyed or
// disbanded armies do not lock the switch.
export const hasLiveBattleSystemState = (value) => {
  const state = normalizeBattleSystemState(value);
  if (!state) return false;
  if (state.pendingSkip) return true;
  if (state.occupations.length > 0) return true;
  if (state.armies.some((army) => !["destroyed", "disbanded", "surrendered"].includes(army.status) && battleSystemArmyMen(army) > 0)) return true;
  if (state.mobilisations.some((order) => order.status === "arriving" && order.arrivedMen < order.orderedMen)) return true;
  if (state.wars.some((war) => !war.endedDate)) return true;
  return false;
};

// The countries in a war still being fought or held by a ceasefire. An ended
// war is history and does not block a new way of fighting the next one.
export const unresolvedWarsOf = (world) => list(world?.wars).filter((war) => isRecord(war) && fold(war.status || "active") !== "ended");
