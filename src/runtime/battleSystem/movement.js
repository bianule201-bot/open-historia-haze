/*! Open Historia — Battle System: army orders, automatic corps and day marches © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Orders are given to a whole army; the engine works out its route, arranges
// its corps and moves it one day at a time. A route is stored when the order
// is given and walked region by region during a time skip. Progress carries
// across legs, so a road region costs 2 days, a rough one 3 and a very rough
// one 4, plus the army's artillery surcharge.
//
// Corps are the army's arms (infantry, cavalry and artillery) with a region
// each. They never need the player's attention: a massed army keeps every
// corps in its own region; a spread army may send its cavalry one road region
// ahead so all its corps stay within the spread distance in march days.
//
// Pure. No map file, feature switch or model is read here.

import { addGameDays, diffGameDays } from "../gameDates.js";
import { BATTLE_SYSTEM_SETTINGS } from "./settings.js";
import { applyDailySupply } from "./supply.js";
import { advanceMobilisations, autoMobiliseForWars, syncBattleSystemWars } from "./mobilisation.js";
import { battleSystemEraMobilisation } from "./era.js";
import { refreshBattleSystemIntel } from "./intel.js";
import { addNotice, planDayBattles, resolveBattle, sideIsSurrounded } from "./battle.js";
import { updateOccupations } from "./occupation.js";
import { syncBattleSystemAllies } from "./allies.js";
import { planAiOrders } from "./ai.js";
import {
  battleWarSupport,
  dailyWarSupport,
  occupationWarSupport,
  seekPeaceNotices,
} from "./peace.js";
import {
  BATTLE_SYSTEM_FORMATIONS,
  BATTLE_SYSTEM_STANCES,
  battleSystemArmyMen,
  emptyBattleSystemState,
  normalizeBattleSystemState,
} from "./state.js";
import {
  artilleryShareOfMen,
  findMarchPath,
  marchDaysForRegion,
  regionsWithinMarchDays,
} from "./graph.js";

const S = BATTLE_SYSTEM_SETTINGS.movement;
const ARMS = ["infantry", "cavalry", "artillery"];
const GONE = new Set(["destroyed", "disbanded", "surrendered"]);
const MOVING_STATUS = new Set(["ready", "marching", "retreating"]);

const clean = (value, most = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
const menOf = (men) => ({
  infantry: Math.max(0, Math.round(Number(men?.infantry) || 0)),
  cavalry: Math.max(0, Math.round(Number(men?.cavalry) || 0)),
  artillery: Math.max(0, Math.round(Number(men?.artillery) || 0)),
});

export const armyArtilleryShare = (army) => artilleryShareOfMen(army?.men);

export const battleSystemArmyIsLive = (army) => Boolean(army) && !GONE.has(army.status);

// An army with a target and a route to walk. Stationary armies do not need
// the map for movement.
export const armyIsMarching = (army) => battleSystemArmyIsLive(army)
  && (Boolean(clean(army.targetId)) || (Array.isArray(army.path) && army.path.length > 0));

const replaceArmy = (state, index, army) => ({
  ...state,
  armies: state.armies.map((row, at) => (at === index ? army : row)),
});

// Place an army's corps automatically. One corps per arm that has men. A
// spread army's corps all stay within the spread distance in march days of
// each other; a massed army keeps all of them in the army's own region. The
// spread distance is measured on the ground's own cost (road 2, rough 3, very
// rough 4), without the army's artillery surcharge, so a road region next door
// is within the 2 day limit as the setting says.
export const placeCorps = (army, graph = null) => {
  if (!army || !army.id || !army.locationId) return [];
  const men = menOf(army.men);
  const previous = new Map((Array.isArray(army.corps) ? army.corps : []).map((corps) => [corps.kind, corps]));
  const arms = ARMS.filter((kind) => men[kind] > 0);
  let forward = "";
  if (army.formation === "spread" && graph?.regionOf?.(army.locationId)) {
    const reach = regionsWithinMarchDays(graph, army.locationId, S.spreadCorpsWithinMarchDays);
    forward = reach.find((row) => row.id !== army.locationId && row.days <= S.spreadCorpsWithinMarchDays)?.id ?? "";
  }
  return arms.map((kind) => {
    const own = { infantry: 0, cavalry: 0, artillery: 0 };
    own[kind] = men[kind];
    return {
      id: clean(previous.get(kind)?.id) || `${army.id}:${kind}`,
      kind,
      regionId: kind === "cavalry" && forward ? forward : army.locationId,
      men: own,
    };
  });
};

const stopArmy = (army) => ({
  ...army,
  targetId: "",
  path: [],
  marchProgress: 0,
  status: MOVING_STATUS.has(army.status) ? "ready" : army.status,
});

// Give an army a new order. `targetId` is the first region to reach (empty
// stops the army). Stance and formation are kept unless the order names them.
// Returns { ok, reason, state, path, days }; state is unchanged when the order
// is refused. `reason` is a short code: armyMissing, armyGone, noMap,
// unknownRegion, impassable, unreachable, badStance, badFormation.
export const setArmyOrder = (state, { armyId, targetId = "", stance = undefined, formation = undefined, graph = null } = {}) => {
  const current = normalizeBattleSystemState(state) ?? emptyBattleSystemState();
  const id = clean(armyId);
  const index = current.armies.findIndex((army) => army.id === id);
  if (index < 0) return { ok: false, reason: "armyMissing", state, path: [], days: 0 };
  const army = current.armies[index];
  if (GONE.has(army.status)) return { ok: false, reason: "armyGone", state, path: [], days: 0 };
  if (stance !== undefined && !BATTLE_SYSTEM_STANCES.includes(stance)) {
    return { ok: false, reason: "badStance", state, path: [], days: 0 };
  }
  if (formation !== undefined && !BATTLE_SYSTEM_FORMATIONS.includes(formation)) {
    return { ok: false, reason: "badFormation", state, path: [], days: 0 };
  }

  let next = {
    ...army,
    stance: stance ?? army.stance,
    formation: formation ?? army.formation,
  };
  const target = clean(targetId);

  if (!target) {
    next = stopArmy(next);
    if (graph) next.corps = placeCorps(next, graph);
    return { ok: true, reason: "", state: replaceArmy(current, index, next), path: [], days: 0 };
  }
  if (!graph) return { ok: false, reason: "noMap", state, path: [], days: 0 };
  const route = findMarchPath(graph, army.locationId, target, {
    artilleryShare: armyArtilleryShare(next),
  });
  if (!route.ok) return { ok: false, reason: route.reason, state, path: [], days: 0 };
  if (route.path.length === 0) {
    next = stopArmy(next);
    next.corps = placeCorps(next, graph);
    return { ok: true, reason: "", state: replaceArmy(current, index, next), path: [], days: 0 };
  }
  next = {
    ...next,
    targetId: target,
    path: [...route.path],
    marchProgress: 0,
    status: "marching",
  };
  next.corps = placeCorps(next, graph);
  return {
    ok: true,
    reason: "",
    state: replaceArmy(current, index, next),
    path: [...route.path],
    days: route.days,
  };
};

const cloneArmy = (row) => ({
  ...row,
  men: { ...row.men },
  path: [...row.path],
  corps: row.corps.map((corps) => ({ ...corps, men: { ...corps.men } })),
});

const fold = (value) => clean(value).toLowerCase();
const sameName = (one, other) => fold(one) === fold(other);
const unique = (values) => [...new Set(values.filter(Boolean))];

const atWar = (wars, one, other) => {
  if (!Array.isArray(wars) || sameName(one, other)) return false;
  return wars.some((war) => {
    if (!war || typeof war !== "object") return false;
    const status = fold(war.status || "active");
    if (status === "ended") return false;
    const sideA = (Array.isArray(war.sideA) ? war.sideA : []).map(fold);
    const sideB = (Array.isArray(war.sideB) ? war.sideB : []).map(fold);
    return (sideA.includes(fold(one)) && sideB.includes(fold(other)))
      || (sideB.includes(fold(one)) && sideA.includes(fold(other)));
  });
};

const interruptEnabled = (interrupts, type) => {
  const value = interrupts && typeof interrupts === "object"
    ? (Object.prototype.hasOwnProperty.call(interrupts, type) ? interrupts[type] : interrupts.pauseOn?.[type])
    : undefined;
  if (value !== undefined) return Boolean(value);
  return BATTLE_SYSTEM_SETTINGS.interrupts.pauseOn[type] !== false;
};

// One day's work after all armies have moved: scouting, battles, food and the
// threats that can pause the skip. Shared by normal days and by resuming a
// skip that paused before a surrounded battle.
const finishDay = ({
  context,
  date,
  dayNumber,
  previousLocations,
  graph,
  wars,
  playerOwners,
  interrupts,
  choices,
  spies,
  viewers,
  warDeclarations,
  allyCalls,
  handled,
  state,
}) => {
  const { getArmies, setArmies, getIntel, setIntel, getBattles, setBattles, getNotices, setNotices, getOccupations, setOccupations, getWars, setWars } = context;
  const plans = graph ? planDayBattles({ armies: getArmies(), previousLocations, graph, wars }) : [];

  // A surrounded player side chooses at the pause before any fighting.
  const unresolved = [];
  for (const plan of plans) {
    for (const side of [
      { ids: plan.side0Ids, owners: plan.side0Owners },
      { ids: plan.side1Ids, owners: plan.side1Owners },
    ]) {
      if (!sideIsSurrounded({ graph, armies: getArmies(), ids: side.ids, occupations: getOccupations() })) continue;
      const owners = unique(side.ids
        .map((id) => getArmies().find((army) => army.id === id))
        .filter((army) => army && battleSystemArmyIsLive(army))
        .map((army) => army.owner)
        .filter((owner) => playerOwners.some((name) => sameName(name, owner))));
      for (const owner of owners) {
        const key = `surrounded:${plan.battleRegion}:${owner}`;
        if (handled.has(key)) continue;
        const choice = choices?.[key] ?? choices?.[owner];
        if (choice === "fight" || choice === "surrender") continue;
        if (interruptEnabled(interrupts, "surrounded")) {
          unresolved.push({
            type: "surrounded", key, owner, armyId: "", regionId: plan.battleRegion, date,
            data: { regionId: plan.battleRegion, owner },
          });
        } else {
          handled.add(key);
          setNotices(addNotice(getNotices(), {
            id: `notice:surrounded:${date}:${key}`,
            date, type: "surrounded", key, owner, armyId: "", regionId: plan.battleRegion,
            battleId: "", data: { regionId: plan.battleRegion, owner },
          }));
        }
      }
    }
  }
  if (unresolved.length > 0) {
    for (const reason of unresolved) handled.add(reason.key);
    return {
      paused: true,
      stage: "battle",
      reasons: unresolved,
      context: { previousLocations: Object.fromEntries(previousLocations ?? []) },
    };
  }

  let battleHappened = false;
  const battleRegions = new Set();
  for (const plan of plans) {
    const battleId = `battle:${date}:${plan.warId || "war"}:${plan.battleRegion}`;
    const result = resolveBattle({
      plan: { ...plan, regionName: graph?.nameOf?.(plan.battleRegion) || plan.battleRegion },
      battleId,
      date,
      graph,
      armies: getArmies(),
      intel: getIntel(),
      occupations: getOccupations(),
      choices,
      playerOwners,
      notices: getNotices(),
    });
    setArmies(result.armies);
    setNotices(result.notices);
    if (result.battle) {
      setBattles([...getBattles(), result.battle]);
      battleRegions.add(plan.battleRegion);
      battleHappened = true;
      if (getWars && setWars) {
        setWars(battleWarSupport(getWars(), result.battle).wars);
      }
    }
  }

  // Occupation progress runs after the fighting: a battle in the region
  // pauses its timer, a departed occupier resets it, and finished work takes
  // control of the region for the occupier.
  const occupationResult = updateOccupations({
    occupations: getOccupations(),
    armies: getArmies(),
    graph,
    wars,
    date,
    battleRegions,
  });
  setOccupations(occupationResult.occupations);
  for (const row of occupationResult.completed) {
    if (getWars && setWars) {
      const warId = (Array.isArray(wars) ? wars : []).find((war) => {
        if (!war || clean(war.id) === "") return false;
        if (clean(war.status || "active").toLowerCase() === "ended") return false;
        const sideA = (Array.isArray(war.sideA) ? war.sideA : []).map((name) => clean(name).toLowerCase());
        const sideB = (Array.isArray(war.sideB) ? war.sideB : []).map((name) => clean(name).toLowerCase());
        const legal = clean(row.legalOwner).toLowerCase();
        const occupier = clean(row.occupier).toLowerCase();
        return (sideA.includes(legal) && sideB.includes(occupier)) || (sideB.includes(legal) && sideA.includes(occupier));
      })?.id;
      if (warId) setWars(occupationWarSupport(getWars(), row, { graph, warId }).wars);
    }
    setNotices(addNotice(getNotices(), {
      id: `notice:occupied:${date}:${row.regionId}:${row.occupier}`,
      date,
      type: "occupied",
      key: `occupied:${row.regionId}`,
      owner: clean(row.legalOwner),
      armyId: "",
      regionId: row.regionId,
      battleId: "",
      data: { legalOwner: row.legalOwner, occupier: row.occupier, kind: row.kind },
    }));
  }
  for (const row of occupationResult.released) {
    setNotices(addNotice(getNotices(), {
      id: `notice:occupiedEnded:${date}:${row.regionId}:${row.occupier}`,
      date,
      type: "occupiedEnded",
      key: `occupiedEnded:${row.regionId}`,
      owner: clean(row.legalOwner),
      armyId: "",
      regionId: row.regionId,
      battleId: "",
      data: { legalOwner: row.legalOwner, occupier: row.occupier, reason: row.reason },
    }));
  }

  const beforeSupply = new Map(getArmies().map((army) => [army.id, army.supply]));
  setArmies(applyDailySupply(getArmies(), { graph, occupations: getOccupations() }));
  if (getWars && setWars) {
    setWars(dailyWarSupport(getWars(), getArmies()).wars);
  }
  if (battleHappened) {
    setIntel(refreshBattleSystemIntel(
      { ...context.current, armies: getArmies(), intel: getIntel() },
      { date, graph, spies, viewers },
    ).intel);
  }

  // Same-day threats are collected together and become one pause.
  const threats = new Map();
  const addThreat = (threat) => {
    if (threat && threat.key && !threats.has(threat.key)) threats.set(threat.key, threat);
  };
  if (playerOwners.length > 0) {
    const armies = getArmies();
    for (const army of armies) {
      if (!battleSystemArmyIsLive(army)) continue;
      if (!playerOwners.some((name) => sameName(name, army.owner))) continue;
      if (army.supply === "cutOff" && (beforeSupply.get(army.id) !== "cutOff" || army.cutOffDays === 1)) {
        addThreat({
          type: "cutOff", key: `cutOff:${army.id}`, owner: army.owner, armyId: army.id,
          regionId: army.locationId, date, data: { armyId: army.id, regionId: army.locationId },
        });
      }
      if (!graph) continue;
      for (const enemy of armies) {
        if (!battleSystemArmyIsLive(enemy) || !atWar(wars, army.owner, enemy.owner)) continue;
        if (enemy.locationId === army.locationId) continue;
        if (!graph.neighboursOf(army.locationId).includes(enemy.locationId)) continue;
        const closeTo = (one, other) => (Boolean(one.targetId) && one.targetId === other.locationId)
          || (Array.isArray(one.path) && one.path[0] === other.locationId);
        if (!closeTo(army, enemy) && !closeTo(enemy, army)) continue;
        addThreat({
          type: "aboutToEngage",
          key: `aboutToEngage:${[army.id, enemy.id].sort().join(":")}`,
          owner: army.owner,
          armyId: army.id,
          regionId: army.locationId,
          date,
          data: { armyId: army.id, enemyArmyId: enemy.id, regionId: army.locationId },
        });
      }
    }
    for (const row of getOccupations()) {
      if (row.sinceDate !== date || row.completed === true) continue;
      const mine = playerOwners.some((name) => sameName(name, row.legalOwner))
        || (graph && playerOwners.some((name) => sameName(name, graph.ownerOf?.(row.regionId))));
      if (!mine) continue;
      addThreat({
        type: "siege", key: `siege:${row.regionId}`, owner: row.legalOwner || "", armyId: "",
        regionId: row.regionId, date, data: { regionId: row.regionId, occupier: row.occupier },
      });
    }
    for (const row of Array.isArray(warDeclarations) ? warDeclarations : []) {
      if (!row || clean(row.date, 40) !== date) continue;
      const target = clean(row.target ?? row.against);
      if (!playerOwners.some((name) => sameName(name, target))) continue;
      addThreat({
        type: "newWar", key: `newWar:${clean(row.by)}:${target}`, owner: target, armyId: "",
        regionId: "", date, data: { by: clean(row.by), target },
      });
    }
    for (const row of Array.isArray(allyCalls) ? allyCalls : []) {
      if (!row || clean(row.date, 40) !== date) continue;
      const to = clean(row.to);
      if (!playerOwners.some((name) => sameName(name, to))) continue;
      addThreat({
        type: "allyCall", key: `allyCall:${clean(row.from)}:${clean(row.kind || "help")}`, owner: to,
        armyId: "", regionId: "", date, data: { from: clean(row.from), kind: clean(row.kind || "help") },
      });
    }
  }
  // A country under the seek-terms threshold asks for terms once. The notice
  // is also a pause threat when ally-call pauses are on.
  if (getWars && setWars) {
    const sought = seekPeaceNotices(getWars(), wars, { date });
    setWars(sought.wars);
    for (const notice of sought.notices) {
      addThreat(notice);
    }
  }

  const pauseReasons = [];
  for (const threat of threats.values()) {
    if (handled.has(threat.key)) continue;
    if (interruptEnabled(interrupts, threat.type)) {
      pauseReasons.push(threat);
      handled.add(threat.key);
    } else {
      handled.add(threat.key);
      setNotices(addNotice(getNotices(), {
        id: `notice:${threat.type}:${date}:${threat.key}`,
        date,
        type: threat.type,
        key: threat.key,
        owner: clean(threat.owner),
        armyId: clean(threat.armyId),
        regionId: clean(threat.regionId),
        battleId: "",
        data: threat.data ?? null,
      }));
    }
  }
  if (pauseReasons.length > 0) return { paused: true, stage: "done", reasons: pauseReasons, context: null };
  return { paused: false };
};

// Run a slice of days. Used for a fresh skip and for resuming a paused one.
const executeSkip = ({
  state,
  startDate,
  dayCount,
  baseDaysDone,
  targetDate,
  skipId,
  startedDate,
  handled,
  graph,
  wars,
  playerOwners,
  interrupts,
  choices,
  spies,
  viewers,
  warDeclarations,
  allyCalls,
  battleStage = null,
  world = null,
}) => {
  let armies = state.armies.map(cloneArmy);
  let intel = state.intel;
  let battles = [...state.battles];
  let notices = [...state.notices];
  let occupations = state.occupations.map((row) => ({ ...row }));
  let mobilisations = state.mobilisations.map((order) => ({ ...order, mix: { ...order.mix } }));
  let warRows = syncBattleSystemWars(state, wars, { date: startDate })?.wars ?? state.wars;
  let allies = syncBattleSystemAllies(state, wars, { date: startDate })?.allies ?? state.allies;
  if (world) {
    // A belligerent with no force at all raises part of what it can call up as
    // a ready army when a war is active, so the war starts with troops on the map.
    const ledger = Array.isArray(wars) && wars.length > 0 ? wars : (Array.isArray(world?.wars) ? world.wars : []);
    const auto = autoMobiliseForWars(
      { ...state, armies, mobilisations, wars: warRows, allies },
      { world, wars: ledger, date: startDate, graph },
    );
    if (auto) {
      armies = auto.armies.map(cloneArmy);
      mobilisations = auto.mobilisations.map((order) => ({ ...order, mix: { ...order.mix } }));
    }
  }
  const context = {
    current: { ...state, wars: warRows, allies },
    getWars: () => warRows,
    setWars: (next) => { warRows = next; },
    getAllies: () => allies,
    setAllies: (next) => { allies = next; },
    getArmies: () => armies,
    setArmies: (next) => { armies = next; },
    getIntel: () => intel,
    setIntel: (next) => { intel = next; },
    getBattles: () => battles,
    setBattles: (next) => { battles = next; },
    getNotices: () => notices,
    setNotices: (next) => { notices = next; },
    getOccupations: () => occupations,
    setOccupations: (next) => { occupations = next; },
    getMobilisations: () => mobilisations,
    setMobilisations: (next) => { mobilisations = next; },
  };
  const remainingAfter = (date, dayNumber) => {
    if (targetDate) {
      const left = diffGameDays(date, targetDate);
      if (Number.isFinite(left)) return Math.max(0, left);
    }
    return Math.max(0, baseDaysDone + dayCount - dayNumber);
  };
  const pauseState = (result, date, dayNumber, dayDateForDay) => normalizeBattleSystemState({
    ...state,
    startedDate: state.startedDate || startedDate || startDate,
    armies,
    intel,
    battles,
    occupations,
    mobilisations,
    wars: warRows,
    allies,
    notices,
    pendingSkip: {
      skipId,
      startedDate: state.startedDate || startedDate || startDate,
      targetDate,
      pausedDate: dayDateForDay ?? date,
      daysDone: dayNumber,
      daysRemaining: remainingAfter(date, dayNumber),
      stage: result.stage,
      reasons: result.reasons.map((reason) => ({
        type: reason.type, key: reason.key, owner: reason.owner ?? "", armyId: reason.armyId ?? "",
        regionId: reason.regionId ?? "", date,
      })),
      handled: [...handled],
      context: result.context ?? null,
    },
  });

  const moveOneDay = (army, dayDate, movedIds) => {
    if (!battleSystemArmyIsLive(army)) return army;

    if (army.targetId && army.path.length === 0) {
      if (army.targetId === army.locationId) {
        army = stopArmy(army);
      } else if (graph) {
        const route = findMarchPath(graph, army.locationId, army.targetId, {
          artilleryShare: armyArtilleryShare(army),
        });
        if (route.ok && route.path.length > 0) {
          army.path = [...route.path];
          army.marchProgress = 0;
          if (army.status === "ready") army.status = "marching";
        } else {
          army = stopArmy(army);
        }
      }
    }

    let movedToday = false;
    if (graph && army.targetId && army.path.length > 0) {
      // A stored route can be stale after a map change (or a broken save): the
      // next region must touch where the army stands, or the route is worked
      // out again from here and dropped when there is no way.
      if (!graph.neighboursOf(army.locationId).includes(army.path[0])) {
        const fresh = findMarchPath(graph, army.locationId, army.targetId, {
          artilleryShare: armyArtilleryShare(army),
        });
        if (fresh.ok && fresh.path.length > 0) {
          army.path = [...fresh.path];
          army.marchProgress = 0;
        } else {
          army = stopArmy(army);
        }
      }
    }
    if (graph && army.targetId && army.path.length > 0) {
      army.marchProgress += 1;
      let guard = 0;
      while (army.path.length > 0 && guard < 100) {
        guard += 1;
        const nextId = army.path[0];
        if (!graph.neighboursOf(army.locationId).includes(nextId)) {
          army = stopArmy(army);
          break;
        }
        const cost = marchDaysForRegion(graph, nextId, armyArtilleryShare(army));
        if (!Number.isFinite(cost)) {
          army = stopArmy(army);
          break;
        }
        if (army.marchProgress + 1e-9 < cost) break;
        army.marchProgress = Math.max(0, army.marchProgress - cost);
        army.locationId = nextId;
        army.path.shift();
        movedToday = true;
        if (army.path.length === 0) {
          army = stopArmy(army);
        }
      }
    }

    if (movedToday && dayDate) army.lastMoveDate = dayDate;
    if (movedToday && movedIds) movedIds.add(army.id);
    if (army.targetId && army.path.length > 0 && army.status === "ready") army.status = "marching";
    if (!army.targetId && army.status === "marching") army.status = "ready";
    if (graph) army.corps = placeCorps(army, graph);
    else if (army.corps.length === 0) army.corps = placeCorps(army, null);
    return army;
  };

  // A resumed skip may have paused just before a surrounded battle.
  if (battleStage) {
    const previousLocations = new Map(Object.entries(battleStage.context?.previousLocations ?? {}));
    const result = finishDay({
      context,
      date: battleStage.date,
      dayNumber: battleStage.dayNumber,
      previousLocations,
      graph,
      wars,
      playerOwners,
      interrupts,
      choices,
      spies,
      viewers,
      warDeclarations,
      allyCalls,
      handled,
      state,
    });
    if (result.paused) return pauseState(result, battleStage.date, battleStage.dayNumber);
  }

  for (let step = 1; step <= dayCount; step += 1) {
    const dayNumber = baseDaysDone + step;
    const dayDate = startDate ? addGameDays(startDate, step) : "";
    const previousLocations = new Map(armies.map((army) => [army.id, army.locationId]));
    const movedIds = new Set();

    // Rearguards hold for their stated day, then are gone.
    let rearguardLost = false;
    armies = armies.map((army) => {
      if (!battleSystemArmyIsLive(army) || !army.holdsUntilDate) return army;
      const elapsed = diffGameDays(army.holdsUntilDate, dayDate);
      if (!Number.isFinite(elapsed) || elapsed < 0) return army;
      rearguardLost = true;
      notices = addNotice(notices, {
        id: `notice:rearguardLost:${dayDate}:${army.id}`,
        date: dayDate,
        type: "rearguardLost",
        key: army.id,
        owner: clean(army.owner),
        armyId: army.id,
        regionId: army.locationId,
        battleId: "",
        data: { armyId: army.id, regionId: army.locationId },
      });
      return { ...army, status: "destroyed", men: { infantry: 0, cavalry: 0, artillery: 0 }, path: [], targetId: "", marchProgress: 0, corps: [] };
    });
    void rearguardLost;

    // Call-up arrivals join at their city before the day's fighting; fed
    // resting armies also recover a little of their losses.
    if (mobilisations.some((order) => order.status === "arriving" || order.arrivedMen < order.orderedMen)
      || armies.some((army) => army.peakMen > battleSystemArmyMen(army))) {
      const mob = advanceMobilisations({
        mobilisations,
        armies,
        date: dayDate,
        graph,
        settings: { ...BATTLE_SYSTEM_SETTINGS, mobilisation: battleSystemEraMobilisation(world, dayDate) },
      });
      mobilisations = mob.mobilisations;
      armies = mob.armies;
      for (const row of mob.arrivals) {
        notices = addNotice(notices, {
          id: `notice:callUpArrived:${dayDate}:${row.orderId}:${row.men}`,
          date: dayDate,
          type: "callUpArrived",
          key: `${row.orderId}:${row.men}`,
          owner: clean(row.owner),
          armyId: row.armyId,
          regionId: row.cityId,
          battleId: "",
          data: { orderId: row.orderId, men: row.men, cityId: row.cityId },
        });
      }
    }

    // The AI plans for every country the player does not play, then its orders
    // go through the ordinary march rules like any other order.
    if (graph && playerOwners.length > 0) {
      const beforeAi = { ...state, armies, intel, battles, occupations, mobilisations, wars: warRows, allies, notices };
      const aiOrders = planAiOrders({ state: beforeAi, graph, wars, playerOwners, date: dayDate });
      if (aiOrders.length > 0) {
        let orderState = beforeAi;
        for (const order of aiOrders) {
          if (playerOwners.some((name) => sameName(name, order.owner))) continue;
          const applied = setArmyOrder(orderState, { armyId: order.armyId, targetId: order.targetId, graph });
          if (!applied.ok) continue;
          orderState = applied.state;
          armies = applied.state.armies;
        }
      }
    }

    armies = armies.map((army) => moveOneDay(army, dayDate, movedIds));
    intel = refreshBattleSystemIntel(
      { ...state, armies, intel, battles, notices },
      { date: dayDate, graph, spies, viewers },
    ).intel;

    const result = finishDay({
      context,
      date: dayDate,
      dayNumber,
      previousLocations,
      graph,
      wars,
      playerOwners,
      interrupts,
      choices,
      spies,
      viewers,
      warDeclarations,
      allyCalls,
      handled,
      state,
    });
    if (result.paused) return pauseState(result, dayDate, dayNumber, dayDate);
  }

  armies = armies.map((army) => {
    if (!battleSystemArmyIsLive(army)) return army;
    if (graph) return { ...army, corps: placeCorps(army, graph) };
    if (army.corps.length === 0) return { ...army, corps: placeCorps(army, null) };
    return army;
  });

  return normalizeBattleSystemState({
    ...state,
    startedDate: state.startedDate || startedDate || startDate,
    armies,
    intel,
    battles,
    occupations,
    mobilisations,
    wars: warRows,
    allies,
    notices,
    pendingSkip: null,
  });
};

// Advance every live army by whole days, one day at a time. On each day an
// army on the march adds one day of progress; when progress reaches the cost
// of entering the next region it enters, carries the rest of the day onward,
// and stops if that region is its target. Its last move date is the date of
// the day it last entered a region, not the first day of the skip. Battles
// happen when at-war armies meet or cross, grouped within the clash distance;
// food, intel, retreats and interrupts follow. A skip stops at a player pause
// and returns with world.battleSystem.pendingSkip so it can be resumed after
// new orders. Without a map, armies stay where they stood but food capacity
// and intel still update.
export const advanceBattleSystemDays = (state, {
  days = 1,
  startDate = "",
  targetDate = "",
  graph = null,
  spies = [],
  viewers = null,
  wars = [],
  playerOwners = [],
  interrupts = null,
  choices = {},
  warDeclarations = [],
  allyCalls = [],
  world = null,
} = {}) => {
  const current = normalizeBattleSystemState(state);
  if (!current) return null;
  if (current.pendingSkip) return current;
  const wholeDays = Math.max(0, Math.floor(Number(days) || 0));
  const start = clean(startDate, 40);
  const target = clean(targetDate, 40) || (start ? addGameDays(start, wholeDays) : "");
  return executeSkip({
    state: current,
    startDate: start,
    dayCount: wholeDays,
    baseDaysDone: 0,
    targetDate: target,
    skipId: `bs-skip:${start || "undated"}:${target || wholeDays}`,
    startedDate: start,
    handled: new Set(),
    graph,
    wars,
    playerOwners: unique(playerOwners.map((owner) => clean(owner))),
    interrupts,
    choices: choices && typeof choices === "object" ? choices : {},
    spies,
    viewers,
    warDeclarations,
    allyCalls,
    world,
  });
};

// Resume a skip that paused for the player's orders. New orders can already
// have been set with setArmyOrder, or passed as `orders`. A surrounded choice
// is `{ "surrounded:<regionId>:<owner>": "fight" | "surrender" }` or
// `{ <owner>: "fight" | "surrender" }`.
export const resumeBattleSystemSkip = (state, {
  graph = null,
  spies = [],
  viewers = null,
  wars = [],
  playerOwners = [],
  interrupts = null,
  choices = {},
  orders = [],
  warDeclarations = [],
  allyCalls = [],
  world = null,
} = {}) => {
  let current = normalizeBattleSystemState(state);
  if (!current) return null;
  const pending = current.pendingSkip;
  if (!pending) return current;
  for (const order of Array.isArray(orders) ? orders : []) {
    if (!order || typeof order !== "object") continue;
    const result = setArmyOrder(current, { ...order, graph });
    if (result.ok) current = result.state;
  }
  const pausedDate = clean(pending.pausedDate, 40);
  const startDate = clean(pending.startedDate, 40) || pausedDate;
  const targetDate = clean(pending.targetDate, 40);
  let dayCount = pending.daysRemaining;
  if (pausedDate && targetDate) {
    const left = diffGameDays(pausedDate, targetDate);
    if (Number.isFinite(left)) dayCount = Math.max(0, left);
  }
  const handled = new Set(pending.handled);
  const stateWithoutPending = { ...current, pendingSkip: null };
  const battleStage = pending.stage === "battle"
    ? { date: pausedDate, dayNumber: pending.daysDone, context: pending.context }
    : null;
  return executeSkip({
    state: stateWithoutPending,
    startDate: pausedDate,
    dayCount,
    baseDaysDone: pending.daysDone,
    targetDate,
    skipId: pending.skipId,
    startedDate: startDate,
    handled,
    graph,
    wars,
    playerOwners: unique(playerOwners.map((owner) => clean(owner))),
    interrupts,
    choices: choices && typeof choices === "object" ? choices : {},
    spies,
    viewers,
    warDeclarations,
    allyCalls,
    battleStage,
    world,
  });
};
