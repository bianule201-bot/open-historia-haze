/*! Open Historia — Battle System: food capacity, supply states and cut-off © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Each region feeds a fixed number of rations a day. An army in a spread
// formation draws its food from the regions its corps stand in; a massed army
// draws all of it from one region and needs more rations per man. When more
// armies want food than a region can give, every one of them gets the same
// share of what it asked for. A share of 100% is fed, 50-99% is short and
// below 50% is starving.
//
// An army is cut off when no route to a region owned by its country, or
// occupied by it, lies within the cut-off march distance. A cut-off army eats
// nothing from the region it stands in.
//
// Pure. No map file, feature switch or model is read here.

import { BATTLE_SYSTEM_SETTINGS } from "./settings.js";
import { battleSystemArmyMen } from "./state.js";
import { regionsWithinMarchDays } from "./graph.js";

const S = BATTLE_SYSTEM_SETTINGS.supply;
const ARMS = ["infantry", "cavalry", "artillery"];
const GONE = new Set(["destroyed", "disbanded", "surrendered"]);

const clean = (value, most = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
const sameName = (one, other) => clean(one).toLowerCase() === clean(other).toLowerCase();
const isLive = (army) => Boolean(army) && !GONE.has(army.status);

// The supply state for a share of need met: 100% is fed, 50-99% is short and
// below 50% is starving.
export const battleSystemSupplyState = (share) => {
  const value = Number(share);
  if (!Number.isFinite(value)) return "starving";
  if (value + 1e-9 >= S.fedShare) return "fed";
  if (value + 1e-9 >= S.shortShare) return "short";
  return "starving";
};

// A region supplies an army when no other country occupies it and its owner
// is the army's country, or when the army's country occupies it.
export const regionIsFriendlyOrOccupied = (armyOwner, regionId, graph, occupations = []) => {
  const owner = clean(armyOwner);
  const id = clean(regionId);
  if (!owner || !id) return false;
  const occupied = (Array.isArray(occupations) ? occupations : [])
    .find((row) => clean(row?.regionId) === id);
  if (occupied) return sameName(occupied.occupier, owner);
  return sameName(graph?.regionOf?.(id)?.owner, owner);
};

// True when a route to a friendly or occupied region lies within the cut-off
// march distance; false when one does not; null when there is no map to check.
export const armyHasSupplyRoute = (army, { graph = null, occupations = [] } = {}) => {
  if (!graph || !army || !graph.has?.(army.locationId)) return null;
  const reach = regionsWithinMarchDays(graph, army.locationId, S.cutOffAfterMarchDaysWithoutSupply);
  return reach.some((row) => regionIsFriendlyOrOccupied(army.owner, row.id, graph, occupations));
};

// The rations an army needs in a day, split by the region each corps draws
// from. A spread army uses the regions of its corps; a massed army draws all
// of it from its own region at the massed rate.
export const armySupplyDemand = (army) => {
  const total = battleSystemArmyMen(army);
  const rate = S.rationPerManPerDay * (army.formation === "massed" ? S.massedRationFactor : 1);
  const byRegion = new Map();
  if (total <= 0) return { totalNeed: 0, byRegion };
  if (army.formation === "spread" && Array.isArray(army.corps) && army.corps.length > 0) {
    let placed = 0;
    for (const corps of army.corps) {
      const regionId = clean(corps?.regionId);
      if (!regionId) continue;
      const count = ARMS.reduce((sum, kind) => sum + Math.max(0, Math.round(Number(corps?.men?.[kind]) || 0)), 0);
      if (count <= 0) continue;
      byRegion.set(regionId, (byRegion.get(regionId) ?? 0) + count * rate);
      placed += count;
    }
    if (placed > total) {
      byRegion.clear();
      placed = 0;
    }
    if (placed < total) {
      byRegion.set(army.locationId, (byRegion.get(army.locationId) ?? 0) + (total - placed) * rate);
    }
  } else {
    byRegion.set(army.locationId, total * rate);
  }
  return { totalNeed: total * rate, byRegion };
};

// Feed every live army for one day. `graph` may be null when no map was read:
// a known cut-off is then kept, and food capacity is still worked out.
export const applyDailySupply = (armies, { graph = null, occupations = [] } = {}) => {
  const rows = Array.isArray(armies) ? armies : [];
  const plans = rows.map((army) => {
    if (!isLive(army)) return null;
    let cutOff = false;
    if (graph) {
      const route = armyHasSupplyRoute(army, { graph, occupations });
      cutOff = route === false;
    } else if (army.supply === "cutOff") {
      // No map this day: an army already known to be cut off stays cut off.
      cutOff = true;
    }
    if (cutOff) return { cutOff: true, demand: null };
    return { cutOff: false, demand: armySupplyDemand(army) };
  });

  const regionDemand = new Map();
  for (const plan of plans) {
    if (!plan || plan.cutOff || !plan.demand) continue;
    for (const [regionId, need] of plan.demand.byRegion) {
      regionDemand.set(regionId, (regionDemand.get(regionId) ?? 0) + need);
    }
  }
  const regionShare = new Map();
  for (const [regionId, total] of regionDemand) {
    regionShare.set(regionId, total > 0 ? Math.min(1, S.regionCapacityMenPerDay / total) : 1);
  }

  return rows.map((army, index) => {
    const plan = plans[index];
    if (!plan) return army;
    if (plan.cutOff) {
      return {
        ...army,
        supply: "cutOff",
        supplyRatio: 0,
        cutOffDays: Math.max(0, Math.round(Number(army.cutOffDays) || 0)) + 1,
      };
    }
    const { totalNeed, byRegion } = plan.demand;
    let supplied = 0;
    for (const [regionId, need] of byRegion) supplied += need * (regionShare.get(regionId) ?? 1);
    const ratio = totalNeed > 0 ? Math.max(0, Math.min(1, supplied / totalNeed)) : 1;
    return {
      ...army,
      supply: battleSystemSupplyState(ratio),
      supplyRatio: Number(ratio.toFixed(4)),
      cutOffDays: 0,
    };
  });
};
