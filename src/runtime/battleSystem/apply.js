/*! Open Historia — Battle System: one turn's day marches, ready for the turn apply © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Called from the turn apply while the Battle System is on. It reads the
// world's saved record, works out how many days the turn covers, and advances
// every army day by day. On a turn with no marching army the map is not read:
// food capacity and reports that need no map still update, using a cached
// graph from an earlier marching turn when this campaign has one. A marching
// turn reads the map once (through the caller's reader), builds the graph with
// the world's ownership overrides and runs movement, supply, occupation and
// intel. Occupation changes are returned separately as a sparse region patch
// (occupation.js), so this module itself never writes the world ledger. It
// never calls the model: with no armies there is nothing to do. A missing or
// broken map leaves the armies as they stood, so a turn is never lost to the
// map read.

import { diffGameDays } from "../gameDates.js";
import { normalizeBattleSystemState } from "./state.js";
import { buildRegionGraph } from "./graph.js";
import { advanceBattleSystemDays, armyIsMarching } from "./movement.js";

const clean = (value, most = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);

// One cached map per campaign while the app stays open. It is only used when
// the caller gives a map key; a stationary turn never reads the map file.
let graphCache = { key: "", graph: null };

const cacheKeyFor = ({ mapKey = "", regionTypes = [], ground = null, owners = null, hasCities = false } = {}) => {
  const key = clean(mapKey, 800);
  if (!key) return "";
  try {
    return `${key}|${hasCities ? "cities" : "no-cities"}|${JSON.stringify(regionTypes ?? [])}|${JSON.stringify(ground ?? {})}|${JSON.stringify(owners ?? {})}`;
  } catch {
    return "";
  }
};

// Days a turn covers: the skip's requested days when it gave them, else the
// calendar days from the old game date to the new one.
export const battleSystemDaysForTurn = ({ fromDate = "", toDate = "", requestedDays = 0 } = {}) => {
  const asked = Math.floor(Number(requestedDays) || 0);
  if (asked > 0) return asked;
  const elapsed = diffGameDays(fromDate, toDate);
  return Number.isFinite(elapsed) && elapsed > 0 ? Math.floor(elapsed) : 0;
};

const intelViewersFor = (baseGame, state) => [...new Set([
  clean(baseGame?.country),
  ...state.armies.map((army) => clean(army.owner)),
].filter(Boolean))];

export const applyTurnBattleSystem = async ({
  baseWorld = {},
  baseGame = {},
  nextGame = {},
  requestedDays = 0,
  loadRegions = null,
  loadCities = null,
  ground = null,
  mapKey = "",
} = {}) => {
  const state = normalizeBattleSystemState(baseWorld?.battleSystem);
  if (!state) return state;
  // A pause waits for the player's new orders and an explicit resume.
  if (state.pendingSkip) return state;
  const startDate = clean(baseGame?.gameDate, 40);
  const days = battleSystemDaysForTurn({
    fromDate: startDate,
    toDate: clean(nextGame?.gameDate, 40),
    requestedDays,
  });
  if (days <= 0) return state;
  const wars = Array.isArray(baseWorld?.wars) ? baseWorld.wars : [];
  const activeWar = wars.some((war) => war && clean(war.id) && String(war.status || "active").toLowerCase() !== "ended");
  // No army and no war: nothing for the Battle System to do. An active war with
  // no army raises the belligerents' opening call-up, so the map is read for it.
  if (state.armies.length === 0 && !activeWar) return state;
  const warMobilisation = state.armies.length === 0 && activeWar;

  const mergedGround = { ...(state.ground ?? {}), ...(ground && typeof ground === "object" ? ground : {}) };
  const marching = state.armies.some(armyIsMarching);
  const activeArmies = state.armies.some((army) => !["destroyed", "disbanded", "surrendered"].includes(army.status));
  // A stationary army can still occupy a region when the caller gives the map
  // key (the real turn apply always does). A test or a turn without one keeps
  // the old no-map path. Existing occupation rows also need the map to finish
  // or reset their timers.
  const occupationWork = state.occupations.length > 0 || (Boolean(clean(mapKey, 800)) && activeArmies);
  const spies = Array.isArray(baseWorld?.spies) ? baseWorld.spies : [];
  const viewers = intelViewersFor(baseGame, state);
  const playerOwners = clean(baseGame?.country) ? [clean(baseGame.country)] : [];
  const cacheKey = cacheKeyFor({
    mapKey,
    regionTypes: baseWorld?.regionTypes,
    ground: mergedGround,
    owners: baseWorld?.regionOwnershipOverrides,
    hasCities: typeof loadCities === "function",
  });
  let graph = cacheKey && graphCache.key === cacheKey ? graphCache.graph : null;

  if (!marching && !occupationWork && !warMobilisation) {
    // No army is marching and no occupation needs the map: do not read it.
    // Use the cached graph when there is one; otherwise food capacity and
    // map-free intel still update.
    return advanceBattleSystemDays(state, {
      days,
      startDate,
      graph,
      spies,
      viewers,
      wars,
      playerOwners,
      world: baseWorld,
    });
  }

  if (!graph) {
    try {
      const [source, cities] = await Promise.all([
        typeof loadRegions === "function" ? loadRegions() : null,
        typeof loadCities === "function" ? loadCities().catch(() => null) : null,
      ]);
      if (source) {
        graph = buildRegionGraph(source, {
          regionTypes: baseWorld?.regionTypes,
          ground: mergedGround,
          owners: baseWorld?.regionOwnershipOverrides,
          cities,
        });
        if (cacheKey && graph.size > 0) graphCache = { key: cacheKey, graph };
      }
    } catch (error) {
      console.warn("[battleSystem] the map could not be read; armies stay where they stood this turn.", error);
      return state;
    }
  }
  if (!graph || graph.size === 0) return state;
  return advanceBattleSystemDays(state, {
    days,
    startDate,
    graph,
    spies,
    viewers,
    wars,
    playerOwners,
    world: baseWorld,
  });
};
