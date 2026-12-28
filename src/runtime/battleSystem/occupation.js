/*! Open Historia — Battle System: occupation timers, control and shares © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// An army that stops in an enemy region starts to occupy it. An open town
// takes 3 days, a garrisoned place 10 and a fortress 30; artillery shortens
// the work by its share, up to the cap in settings. A battle in the region
// pauses the timer, and an occupier that leaves before the work is done resets
// it. When the work is done the legal owner and occupier are both kept: the
// occupier controls the region (striped on the map) and supplies its armies
// from it, while the owner loses income and recruits and the occupier gains
// money but no soldiers. A legal owner's army that stands in the occupied
// region without an occupier retakes it.
//
// Pure. No map file, feature switch or model is read here.

import { BATTLE_SYSTEM_SETTINGS } from "./settings.js";
import { artilleryShareOfMen } from "./graph.js";
import { normalizeBattleSystemState } from "./state.js";

const OCC = BATTLE_SYSTEM_SETTINGS.occupation;
const COMBAT = BATTLE_SYSTEM_SETTINGS.combat;
const SUPPLY = BATTLE_SYSTEM_SETTINGS.supply;

const clean = (value, most = 160) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
const fold = (value) => clean(value).toLowerCase();
const sameName = (one, other) => fold(one) === fold(other);
const finite = (value, fallback = 0) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};
const round4 = (value) => Math.round(value * 10000) / 10000;
const list = (value) => (Array.isArray(value) ? value : []);
const tagList = (value) => {
  if (Array.isArray(value)) return value.map((entry) => fold(entry)).filter(Boolean);
  return fold(value).split(/[,\s]+/).filter(Boolean);
};

const liveArmy = (army) => Boolean(army) && !["destroyed", "disbanded", "surrendered"].includes(army.status);
const stationary = (army) => !clean(army?.targetId) && list(army?.path).length === 0;
const atWar = (wars, one, other) => {
  if (!Array.isArray(wars) || sameName(one, other)) return false;
  return wars.some((war) => {
    if (!war || typeof war !== "object") return false;
    const status = fold(war.status || "active");
    if (status === "ended") return false;
    const sideA = list(war.sideA).map(fold);
    const sideB = list(war.sideB).map(fold);
    return (sideA.includes(fold(one)) && sideB.includes(fold(other)))
      || (sideB.includes(fold(one)) && sideA.includes(fold(other)));
  });
};

// Days to occupy one place, after the artillery share speeds the work.
export const occupationDaysFor = (kind, artilleryShare = 0, settings = OCC) => {
  const days = settings?.days ?? OCC.days;
  const base = Math.max(1, finite(days?.[kind], days?.openTown ?? 3));
  const share = Math.max(0, Math.min(1, finite(artilleryShare, 0)));
  const perShare = finite(COMBAT.artilleryOccupationSpeedPerShare, 1);
  const most = Math.max(0, finite(COMBAT.artilleryOccupationBonusMost, 0.3));
  const bonus = Math.min(most, share * perShare);
  return round4(base / (1 + bonus));
};

const occupationRate = (artilleryShare = 0) => {
  const share = Math.max(0, Math.min(1, finite(artilleryShare, 0)));
  const perShare = finite(COMBAT.artilleryOccupationSpeedPerShare, 1);
  const most = Math.max(0, finite(COMBAT.artilleryOccupationBonusMost, 0.3));
  return 1 + Math.min(most, share * perShare);
};

// What kind of place a region is: a fortress tag or kind, a capital, a
// garrison tag or a large population, otherwise an open town. A region the map
// gives no such detail is an open town.
export const occupationKindForRegion = (region, settings = OCC) => {
  const tags = tagList(region?.tags);
  const kind = fold(region?.kind);
  const population = Math.max(0, finite(region?.population, 0));
  if (kind === "fortress" || tags.includes("fortress")) return "fortress";
  if (population >= Math.max(1, finite(settings?.fortressFromPopulation, OCC.fortressFromPopulation))) return "fortress";
  if (region?.capital === true || kind === "garrisoned" || tags.includes("garrison") || tags.includes("garrisoned")) return "garrisoned";
  if (population >= Math.max(1, finite(settings?.garrisonedFromPopulation, OCC.garrisonedFromPopulation))) return "garrisoned";
  return "openTown";
};

export const occupationIsCompleted = (row, settings = OCC) => {
  if (!row) return false;
  if (row.completed === true) return true;
  return finite(row.progressDays, 0) + 1e-9 >= occupationDaysFor(row.kind, 0, settings);
};

// Advance every occupation by one day: start new ones, pause on a day with a
// battle in the region, reset one whose occupying army has left, finish the
// work, and let a legal owner's army retake a completed occupation.
// Returns the next rows and the events that follow (started, completed,
// released) so the caller can add notices and update the map ledger.
export const updateOccupations = ({
  occupations = [],
  armies = [],
  graph = null,
  wars = [],
  date = "",
  battleRegions = [],
  settings = OCC,
} = {}) => {
  if (!graph) return { occupations: list(occupations).map((row) => ({ ...row })), started: [], completed: [], released: [], resets: [] };
  const day = clean(date, 40);
  const inBattle = new Set([...(battleRegions instanceof Set ? battleRegions : list(battleRegions))].map((id) => clean(id)).filter(Boolean));
  const live = list(armies).filter(liveArmy);
  const inRegion = new Map();
  for (const army of live) {
    const regionId = clean(army.locationId);
    if (!regionId) continue;
    if (!inRegion.has(regionId)) inRegion.set(regionId, []);
    inRegion.get(regionId).push(army);
  }
  const started = [];
  const completed = [];
  const released = [];
  const resets = [];
  const next = [];
  const knownRegions = new Set();

  const finishIfDone = (row, artilleryShare, source) => {
    if (row.completed === true) return row;
    const needed = occupationDaysFor(row.kind, 0, settings);
    if (finite(row.progressDays, 0) + 1e-9 < needed) return row;
    const done = { ...row, progressDays: needed, completed: true, completedDate: day };
    completed.push({ ...done, source });
    return done;
  };

  for (const raw of list(occupations)) {
    const row = { ...raw };
    const regionId = clean(row.regionId);
    if (!regionId) continue;
    knownRegions.add(regionId);
    const regionArmies = inRegion.get(regionId) ?? [];
    const occupiers = regionArmies.filter((army) => sameName(army.owner, row.occupier));
    const legalArmies = regionArmies.filter((army) => sameName(army.owner, row.legalOwner));
    const done = occupationIsCompleted(row, settings);

    if (!done) {
      // Only a row tied to an occupying army resets when that army is gone;
      // an older saved row without an armyId stays as the record it is.
      if (row.armyId && occupiers.length === 0) {
        resets.push({ ...row, reason: "left" });
        continue;
      }
      if (inBattle.has(regionId)) {
        next.push(row);
        continue;
      }
      const bestShare = occupiers.reduce((most, army) => Math.max(most, artilleryShareOfMen(army.men)), 0);
      const nextProgress = finite(row.progressDays, 0) + occupationRate(bestShare);
      const updated = {
        ...row,
        progressDays: nextProgress,
        ...(occupiers.length > 0 ? { armyId: clean(occupiers.slice().sort((a, b) => clean(a.id).localeCompare(clean(b.id)))[0]?.id) || row.armyId } : {}),
      };
      next.push(done ? finishIfDone(row, bestShare, "existing") : finishIfDone(updated, bestShare, "existing"));
      continue;
    }

    // Completed occupation: the legal owner's army standing here without an
    // occupier takes the region back. Otherwise the occupation stands even
    // after its occupying army has marched away.
    if (legalArmies.length > 0 && occupiers.length === 0) {
      released.push({ ...row, reason: "retaken" });
      continue;
    }
    next.push(row);
  }

  const regionIds = [...new Set([...(graph.ids ?? []), ...knownRegions])].sort();
  for (const regionId of regionIds) {
    if (knownRegions.has(regionId) || inBattle.has(regionId)) continue;
    const legalOwner = clean(graph.ownerOf?.(regionId) || graph.regionOf?.(regionId)?.owner);
    if (!legalOwner) continue;
    const regionArmies = inRegion.get(regionId) ?? [];
    const candidates = regionArmies
      .filter((army) => stationary(army) && !sameName(army.owner, legalOwner) && atWar(wars, army.owner, legalOwner))
      .sort((one, other) => clean(one.id).localeCompare(clean(other.id)));
    if (candidates.length === 0) continue;
    const lead = candidates[0];
    const occupier = clean(lead.owner);
    const kind = occupationKindForRegion(graph.regionOf?.(regionId), settings);
    const bestShare = candidates.reduce((most, army) => Math.max(most, artilleryShareOfMen(army.men)), 0);
    const needed = occupationDaysFor(kind, bestShare, settings);
    const progressDays = round4(Math.min(needed, occupationRate(bestShare)));
    let row = {
      regionId,
      legalOwner,
      occupier,
      kind,
      sinceDate: day,
      progressDays,
      armyId: clean(lead.id),
    };
    started.push({ ...row, source: "new" });
    row = finishIfDone(row, bestShare, "new");
    next.push(row);
  }

  next.sort((one, other) => clean(one.regionId).localeCompare(clean(other.regionId)));
  return { occupations: next, started, completed, released, resets };
};

// What share of a region's income and recruits each country gets. A finished
// occupation pays the occupier its share and leaves the legal owner its own
// (zero in the test settings); neither gets soldiers from it. An unoccupied
// or unfinished region stays with its legal owner.
export const occupationSharesFor = (occupations, regionId, owner, settings = SUPPLY) => {
  const id = clean(regionId);
  const who = clean(owner);
  const row = list(occupations).find((entry) => clean(entry?.regionId) === id && occupationIsCompleted(entry));
  if (!row || !who) return { incomeShare: 1, recruitShare: 1, occupied: false };
  const ownerShare = Math.max(0, Math.min(1, finite(settings?.ownerIncomeShare, SUPPLY.ownerIncomeShare)));
  const occupierShare = Math.max(0, Math.min(1, finite(settings?.occupierIncomeShare, SUPPLY.occupierIncomeShare)));
  if (sameName(who, row.legalOwner)) return { incomeShare: ownerShare, recruitShare: 0, occupied: true, role: "legalOwner" };
  if (sameName(who, row.occupier)) return { incomeShare: occupierShare, recruitShare: 0, occupied: true, role: "occupier" };
  return { incomeShare: 0, recruitShare: 0, occupied: true, role: "other" };
};

// The world's sparse region ledger with every finished occupation applied:
// the occupier controls the region, the legal owner stays sovereign and is
// listed as its claimant, so the map draws the region striped in both colours.
// A released occupation restores the legal owner and clears those stripes.
// Returns null when the ledger would not change, so an OFF or unchanged game
// writes nothing. Does not mutate `baseWorld`.
export const battleSystemOccupationWorldPatch = (baseWorld, state, settings = OCC) => {
  const before = normalizeBattleSystemState(baseWorld?.battleSystem)?.occupations ?? [];
  const after = normalizeBattleSystemState(state)?.occupations ?? [];
  const beforeByRegion = new Map(before.map((row) => [row.regionId, row]));
  const afterByRegion = new Map(after.map((row) => [row.regionId, row]));
  const owners = { ...(baseWorld?.regionOwnershipOverrides && typeof baseWorld.regionOwnershipOverrides === "object" ? baseWorld.regionOwnershipOverrides : {}) };
  const sovereigns = { ...(baseWorld?.regionSovereigntyOverrides && typeof baseWorld.regionSovereigntyOverrides === "object" ? baseWorld.regionSovereigntyOverrides : {}) };
  const claimants = { ...(baseWorld?.regionClaimants && typeof baseWorld.regionClaimants === "object" ? baseWorld.regionClaimants : {}) };
  const settled = new Set(Array.isArray(baseWorld?.settledRegionClaims) ? baseWorld.settledRegionClaims.map(clean).filter(Boolean) : []);
  let changed = false;

  for (const row of after) {
    if (!occupationIsCompleted(row, settings)) continue;
    if (sameName(row.legalOwner, row.occupier)) continue;
    const regionId = row.regionId;
    const oldClaims = Array.isArray(claimants[regionId]) ? claimants[regionId] : [];
    const alreadyOwned = sameName(owners[regionId], row.occupier)
      && sameName(sovereigns[regionId], row.legalOwner);
    const alreadyClaimed = oldClaims.some((name) => sameName(name, row.legalOwner))
      && !oldClaims.some((name) => sameName(name, row.occupier));
    if (alreadyOwned && alreadyClaimed) continue;
    owners[regionId] = row.occupier;
    sovereigns[regionId] = row.legalOwner;
    const kept = oldClaims.filter((name) => !sameName(name, row.occupier) && !sameName(name, row.legalOwner));
    claimants[regionId] = [...kept, row.legalOwner];
    settled.delete(regionId);
    changed = true;
  }

  for (const row of before) {
    const afterRow = afterByRegion.get(row.regionId);
    const wasCompleted = occupationIsCompleted(row, settings);
    const stillCompleted = afterRow ? occupationIsCompleted(afterRow, settings) : false;
    if (!wasCompleted || stillCompleted) continue;
    const regionId = row.regionId;
    const legal = clean(row.legalOwner);
    if (legal) owners[regionId] = legal;
    if (sameName(sovereigns[regionId], legal)) delete sovereigns[regionId];
    const oldClaims = Array.isArray(claimants[regionId]) ? claimants[regionId] : [];
    claimants[regionId] = oldClaims.filter((name) => !sameName(name, legal) && !sameName(name, row.occupier));
    // An empty live claimant list is dropped by the world normaliser, and its
    // baked claimants would come back as stripes; settle the region instead.
    if (claimants[regionId].length === 0) settled.add(regionId);
    changed = true;
  }

  if (!changed) return null;
  return {
    regionOwnershipOverrides: owners,
    regionSovereigntyOverrides: sovereigns,
    regionClaimants: claimants,
    settledRegionClaims: [...settled],
  };
};

