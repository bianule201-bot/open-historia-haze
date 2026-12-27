/*! Open Historia — army depots: men gather at a city and a corps forms when they are ready © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The "army" war style no longer drops a new army on the map in one turn.
// A country calls men up at a depot (a city on its own land). Men arrive in
// the depot's pool day by day; when the pool holds the corps' full size, the
// corps forms there as a named army. Calling up a small reserve is fast, a
// full corps is slow (DEPOT_MODES). A depot may be stopped at any time: the
// men already gathered go back to the reserve.
//
// Pure apart from the records handed in; loads under plain Node.

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => clean(value).toLowerCase();
const clamp = (value, least, most) => Math.min(most, Math.max(least, value));
const number = (value) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

// How many men a depot calls up and how fast. `share` is the share of a full
// corps of that age; `days` is how many days the call-up takes on flat pace.
export const DEPOT_MODES = Object.freeze({
  reserves: Object.freeze({ key: "reserves", label: "Reserves", share: 0.35, days: 10 }),
  half: Object.freeze({ key: "half", label: "Half", share: 0.65, days: 20 }),
  full: Object.freeze({ key: "full", label: "Full", share: 1, days: 35 }),
});
export const DEPOT_MODE_KEYS = Object.freeze(["reserves", "half", "full"]);
export const DEPOT_MODE_LEAST_MEN = 2000;

export const depotModeOf = (value) => DEPOT_MODES[clean(value).toLowerCase()] || DEPOT_MODES.half;

export const normalizeArmyDepot = (value) => {
  if (!value || typeof value !== "object") return null;
  const country = clean(value.country);
  const id = clean(value.id);
  const lng = number(value.lng);
  const lat = number(value.lat);
  if (!country || !id || !Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  if (Math.abs(lng) > 180 || Math.abs(lat) > 90) return null;
  const mode = depotModeOf(value.mode).key;
  const men = Math.max(0, Math.round(number(value.men)));
  if (men <= 0) return null;
  const pool = clamp(Math.round(number(value.pool)), 0, men);
  return {
    id,
    country,
    lng,
    lat,
    regionId: clean(value.regionId),
    regionName: clean(value.regionName),
    mode,
    men,
    pool,
    since: clean(value.since),
  };
};

export const normalizeArmyDepots = (value) => {
  if (!Array.isArray(value)) return [];
  const out = [];
  const seen = new Set();
  for (const entry of value) {
    const depot = normalizeArmyDepot(entry);
    if (!depot || seen.has(depot.id)) continue;
    seen.add(depot.id);
    out.push(depot);
  }
  return out;
};

// The full size of a depot's corps: the share of one army of its age, never
// below the least a corps can be, never above the age's most in one army and
// never more than the men the country may still raise.
export const depotTargetMen = ({ perArmyMen = 0, mode = "half", armyMenMost = Infinity, room = Infinity } = {}) => {
  const key = depotModeOf(mode).key;
  const base = Math.min(Math.max(0, number(perArmyMen)), number(armyMenMost) > 0 ? number(armyMenMost) : Infinity);
  // A tiny country still calls up a corps of at least the least size when it
  // has that many men to spare.
  const least = Math.min(DEPOT_MODE_LEAST_MEN, base);
  const wanted = Math.max(least, Math.round(base * DEPOT_MODES[key].share));
  return Math.max(0, Math.min(wanted, Math.max(0, number(room))));
};

// The share of the corps' men that arrives each day, by the mode and the
// age's pace (1 is the modern pace; earlier ages call men up more slowly).
export const depotDailyShare = (mode = "half", pace = 1) => {
  const days = depotModeOf(mode).days;
  const factor = clamp(number(pace) || 1, 0.4, 2.5);
  return clamp(factor / days, 0.01, 1);
};

// Days from a depot's pool to full strength at this daily share: 0 when ready.
export const depotDaysLeft = (depot, dailyShare = 0.05) => {
  const kept = normalizeArmyDepot(depot);
  if (!kept) return 0;
  const left = kept.men - kept.pool;
  if (left <= 0) return 0;
  const each = Math.max(1, kept.men * clamp(number(dailyShare) || 0.05, 0.005, 1));
  return Math.max(1, Math.ceil(left / each));
};

// One day later: the pool grows by the daily share of the full size, up to it.
export const depotGatherDay = (depot, dailyShare = 0.05) => {
  const kept = normalizeArmyDepot(depot);
  if (!kept) return null;
  const each = Math.max(1, Math.round(kept.men * clamp(number(dailyShare) || 0.05, 0.005, 1)));
  return { ...kept, pool: Math.min(kept.men, kept.pool + each) };
};

// The depot's progress as a rounded percentage, 0 to 100.
export const depotProgress = (depot) => {
  const kept = normalizeArmyDepot(depot);
  if (!kept) return 0;
  return clamp(Math.round((kept.pool / kept.men) * 100), 0, 100);
};

// Stops one of `country`'s depots: the men already gathered go back to the
// reserve. Returns a new world; the one handed in is not changed.
export const cancelArmyDepot = (world, { country = "", depotId = "" } = {}) => {
  const depots = normalizeArmyDepots(world?.armyDepots);
  const key = fold(country);
  const id = clean(depotId);
  return { ...world, armyDepots: depots.filter((depot) => !(depot.id === id && fold(depot.country) === key)) };
};

// A new depot record for `country` at a point, or null when the numbers fail.
export const makeArmyDepot = ({ id, country, lng, lat, regionId = "", regionName = "", mode = "half", men = 0, since = "" } = {}) => normalizeArmyDepot({
  id: clean(id) || `depot-${fold(country)}-${Math.round(number(lng) * 100)}-${Math.round(number(lat) * 100)}-${Date.now()}`,
  country,
  lng,
  lat,
  regionId,
  regionName,
  mode,
  men,
  pool: 0,
  since,
});
