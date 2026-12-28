/*! Open Historia — Battle System: scouting reports and fog of war © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A country never reads an enemy army's true strength. It gets a band from a
// report: unscouted reports are wide, cavalry reports are narrower, and a spy
// already in that country gives the narrowest. Reports stay fresh for a few
// days, then grow wider by a fixed amount each day up to the unscouted error.
//
// The band is built around a rounded estimate that is shifted a little by a
// stable seeded offset, so its middle is not the true strength either. Each
// stance reads the band differently (high, middle or low), and neither the
// player nor the AI gets the true men from a foreign army.
//
// Pure. No model, feature switch or browser is imported here.

import { diffGameDays } from "../gameDates.js";
import { BATTLE_SYSTEM_SETTINGS } from "./settings.js";
import { battleSystemArmyMen, normalizeBattleSystemState } from "./state.js";

const I = BATTLE_SYSTEM_SETTINGS.intel;
const GONE = new Set(["destroyed", "disbanded", "surrendered"]);
const SOURCES = ["unscouted", "cavalry", "spy"];
const LIVE_SPY_STATUSES = new Set(["active", "turned"]);

const clean = (value, most = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
const sameName = (one, other) => clean(one).toLowerCase() === clean(other).toLowerCase();
const isLiveArmy = (army) => Boolean(army) && !GONE.has(army.status);
const numberOfMen = (army) => battleSystemArmyMen(army);

// A stable number between 0 and 1 made from the report's own facts.
const seedFraction = (text) => {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) / 4294967296;
};

// The rounded estimate a report shows, shifted by up to half the error either
// way. The shift is stable for the same report so a reload reads the same band.
export const estimateSeenMen = (trueMen, { viewer = "", armyId = "", atDate = "", error = I.error.unscouted } = {}) => {
  const men = Math.max(0, Math.round(Number(trueMen) || 0));
  if (men <= 0) return 0;
  const step = Math.max(1, Number(I.roundMenTo) || 1);
  const spread = Math.max(0, Number(error) || 0);
  const fraction = seedFraction(`${clean(viewer)}|${clean(armyId)}|${clean(atDate, 40)}|${men}`);
  const shift = (fraction - 0.5) * spread;
  return Math.max(0, Math.round((men * (1 + shift)) / step) * step);
};

const baseErrorOf = (source) => Number(I.error?.[source] ?? I.error.unscouted);

// How stale a report is and how wide its band is on a given date.
export const intelAge = ({ source = "unscouted", atDate = "", date = "" } = {}) => {
  const elapsed = diffGameDays(clean(atDate, 40), clean(date, 40));
  const ageDays = Number.isFinite(elapsed) ? Math.max(0, elapsed) : 0;
  const freshDays = Math.max(0, Number(I.freshDays) || 0);
  const staleDays = Math.max(0, ageDays - freshDays);
  const error = Math.min(
    I.staleErrorMost,
    baseErrorOf(source) + staleDays * I.staleExtraErrorPerDay,
  );
  return {
    ageDays,
    fresh: staleDays === 0,
    error: Number(error.toFixed(4)),
    staleDays,
  };
};

// The public band of one report: low and high men, both multiples of the
// round step, and the error they were built from. Never includes true men.
export const intelRange = (report, { date = "" } = {}) => {
  const source = SOURCES.includes(report?.source) ? report.source : "unscouted";
  const age = intelAge({ source, atDate: report?.atDate ?? "", date });
  const step = Math.max(1, Number(I.roundMenTo) || 1);
  const seen = Math.max(0, Number(report?.seenMen) || 0);
  const low = Math.max(0, Math.floor((seen * (1 - age.error)) / step) * step);
  const high = Math.max(low, Math.ceil((seen * (1 + age.error)) / step) * step);
  return {
    source,
    atDate: clean(report?.atDate, 40),
    low,
    high,
    error: age.error,
    ageDays: age.ageDays,
    fresh: age.fresh,
  };
};

// Read a band the way a stance reads it: cautious takes the high end, all-out
// takes the low end, normal takes the middle rounded to the report step.
export const intelReadFor = (band, stance = "normal") => {
  const read = I.readByStance?.[stance] ?? I.readByStance?.normal ?? "middle";
  if (read === "high") return band.high;
  if (read === "low") return band.low;
  const step = Math.max(1, Number(I.roundMenTo) || 1);
  return Math.round((((band.low + band.high) / 2) / step)) * step;
};

// True when a region can be seen by cavalry from another region: up to the
// normal range across roads, or the shorter range across rough ground.
export const cavalrySees = (graph, fromId, toId) => {
  const from = clean(fromId);
  const to = clean(toId);
  if (!graph || !graph.has?.(from) || !graph.has?.(to)) return false;
  if (from === to) return true;
  const normalRange = Math.max(0, Number(I.cavalryRangeRegions) || 0);
  const roughRange = Math.max(0, Number(I.cavalryRangeRoughRegions) || 0);
  if (normalRange <= 0) return false;
  const queue = [{ id: from, hops: 0, rough: false }];
  const seen = new Set([`${from}|0`]);
  while (queue.length > 0) {
    const at = queue.shift();
    if (at.hops >= normalRange) continue;
    for (const next of graph.neighboursOf(at.id)) {
      const region = graph.regionOf(next);
      if (!region || region.ground === "impassable") continue;
      const rough = at.rough || region.ground === "rough" || region.ground === "veryRough";
      const hops = at.hops + 1;
      if (hops > (rough ? roughRange : normalRange)) continue;
      if (next === to) return true;
      const key = `${next}|${rough ? 1 : 0}`;
      if (seen.has(key)) continue;
      seen.add(key);
      queue.push({ id: next, hops, rough });
    }
  }
  return false;
};

const activeSpyIn = (spies, viewer, targetOwner) => {
  if (!Array.isArray(spies)) return false;
  return spies.some((spy) => {
    if (!spy || typeof spy !== "object") return false;
    const status = clean(spy.status || "active");
    return LIVE_SPY_STATUSES.has(status)
      && sameName(spy.owner, viewer)
      && sameName(spy.target, targetOwner);
  });
};

// The best source a viewer has for one foreign army on this day, or "" when
// no cavalry or spy can see it.
export const intelSourceFor = ({
  viewer = "",
  targetArmy = null,
  viewerArmies = [],
  graph = null,
  spies = [],
} = {}) => {
  if (!targetArmy || !isLiveArmy(targetArmy)) return "";
  if (sameName(viewer, targetArmy.owner)) return "";
  if (activeSpyIn(spies, viewer, targetArmy.owner)) return "spy";
  if (graph && Array.isArray(viewerArmies)) {
    const riders = viewerArmies.some((army) => isLiveArmy(army)
      && sameName(army.owner, viewer)
      && Math.max(0, Number(army.men?.cavalry) || 0) > 0);
    if (riders) {
      const sees = viewerArmies.some((army) => isLiveArmy(army)
        && sameName(army.owner, viewer)
        && Math.max(0, Number(army.men?.cavalry) || 0) > 0
        && cavalrySees(graph, army.locationId, targetArmy.locationId));
      if (sees) return "cavalry";
    }
  }
  return "";
};

const reportKey = (viewer, armyId) => `${clean(viewer)}::${clean(armyId)}`;

const makeReport = ({ viewer, army, source, atDate = "" }) => {
  const error = baseErrorOf(source);
  return {
    id: reportKey(viewer, army.id),
    viewer: clean(viewer),
    armyId: clean(army.id),
    subjectOwner: clean(army.owner),
    source,
    seenMen: estimateSeenMen(numberOfMen(army), { viewer, armyId: army.id, atDate, error }),
    atDate: clean(atDate, 40),
  };
};

// Refresh the intel reports after a day. A viewer gets a fresh spy or cavalry
// report when it has that source; otherwise it keeps its old report and lets
// it age, or gets an unscouted report if it had none. Reports for armies that
// are gone are dropped. Returns the state with its new intel list.
export const refreshBattleSystemIntel = (state, {
  date = "",
  graph = null,
  spies = [],
  viewers = null,
} = {}) => {
  const current = normalizeBattleSystemState(state);
  if (!current) return null;
  const live = current.armies.filter(isLiveArmy);
  const liveIds = new Set(live.map((army) => army.id));
  const viewerSet = new Set([
    ...live.map((army) => clean(army.owner)),
    ...(Array.isArray(viewers) ? viewers.map((name) => clean(name)) : []),
  ].filter(Boolean));

  const reports = new Map();
  for (const row of current.intel) {
    if (!row || !liveIds.has(row.armyId) || !viewerSet.has(row.viewer)) continue;
    reports.set(reportKey(row.viewer, row.armyId), row);
  }

  for (const viewer of viewerSet) {
    const viewerArmies = live.filter((army) => sameName(army.owner, viewer));
    for (const army of live) {
      if (sameName(viewer, army.owner)) continue;
      const key = reportKey(viewer, army.id);
      const old = reports.get(key);
      const source = intelSourceFor({ viewer, targetArmy: army, viewerArmies, graph, spies });
      if (source === "spy" || source === "cavalry") {
        reports.set(key, makeReport({ viewer, army, source, atDate: date }));
      } else if (!old) {
        reports.set(key, makeReport({ viewer, army, source: "unscouted", atDate: date }));
      }
    }
  }

  return {
    ...current,
    intel: [...reports.values()]
      .sort((one, other) => one.viewer.localeCompare(other.viewer) || one.armyId.localeCompare(other.armyId)),
  };
};

// What one country knows about one army. Its own army is exact; a foreign army
// is a band and stance reads only. The result never carries the true men.
export const battleSystemIntelFor = (state, {
  viewer = "",
  armyId = "",
  date = "",
  stance = "normal",
} = {}) => {
  const current = normalizeBattleSystemState(state);
  if (!current) return null;
  const army = current.armies.find((row) => row.id === clean(armyId));
  if (!army) return null;
  const watcher = clean(viewer);
  if (sameName(watcher, army.owner)) {
    const total = numberOfMen(army);
    return {
      known: true,
      own: true,
      armyId: army.id,
      owner: army.owner,
      source: "own",
      atDate: date,
      low: total,
      high: total,
      error: 0,
      ageDays: 0,
      fresh: true,
      reads: { cautious: total, normal: total, allOut: total },
      read: total,
    };
  }
  const report = current.intel.find((row) => row.viewer === watcher && row.armyId === army.id);
  if (!report) {
    return {
      known: false,
      own: false,
      armyId: army.id,
      owner: army.owner,
      source: "none",
      atDate: "",
      low: null,
      high: null,
      error: null,
      ageDays: null,
      fresh: false,
      reads: { cautious: null, normal: null, allOut: null },
      read: null,
    };
  }
  const band = intelRange(report, { date });
  const reads = {
    cautious: intelReadFor(band, "cautious"),
    normal: intelReadFor(band, "normal"),
    allOut: intelReadFor(band, "allOut"),
  };
  return {
    known: true,
    own: false,
    armyId: army.id,
    owner: report.subjectOwner || army.owner,
    source: band.source,
    atDate: band.atDate,
    low: band.low,
    high: band.high,
    error: band.error,
    ageDays: band.ageDays,
    fresh: band.fresh,
    reads,
    read: reads[stance] ?? reads.normal,
  };
};

export const BATTLE_SYSTEM_INTEL_SOURCES = Object.freeze([...SOURCES]);
