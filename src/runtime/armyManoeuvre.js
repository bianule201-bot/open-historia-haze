/*! Open Historia — named armies on the map: sea crossings, ports and supply lines © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The rules that keep the "army" war style's armies on land and feed them:
//
//   waterRunKm      the longest stretch of open water (km) on the straight
//                   line between two points, read off the land grid
//                   (runtime/armyLand.js). A strait no wider than
//                   ARMY_STRAIT_KM may be crossed on foot; open water may not.
//   isCoastal       whether a point lies on the coast: water within a few
//                   land-grid cells of it. A coastal army can start a voyage.
//   seaPowerFor     a country's one sea-power figure, 0 to 100, from its
//                   military figures (its "sea" arm; 50 when none are counted).
//   suppliedAt      whether land its side holds or occupies lies within
//                   ARMY_SUPPLY_KM of a point. An army beyond that reach is out
//                   of supply and loses a small share of its men each day.
//
// Pure apart from militaryProfile's world reads; loads under plain Node.

import { isLand } from "./armyLand.js";
import { militaryProfile } from "./militaryPower.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => clean(value).toLowerCase();

// The widest water an army may cross without ships, in kilometres (a narrow
// strait, like Dover). Open water beyond this needs a voyage.
export const ARMY_STRAIT_KM = 50;
// A transport crossing covers about this many kilometres a day.
export const ARMY_SEA_KM_PER_DAY = 250;
// An army draws supply from land its side holds within this reach.
export const ARMY_SUPPLY_KM = 600;
// An army out of supply loses this share of its men each day, for good.
export const ARMY_OUT_OF_SUPPLY_SHARE = 0.01;
// A voyage is turned back when the enemy's sea power is this much stronger.
export const ARMY_SEA_TURNBACK_RATIO = 1.25;
// A turned-back transport loses this share of its men.
export const ARMY_SEA_LOSS_SHARE = 0.05;
// A blockade shortens an army's supply reach by this share of it at full shortage.
export const ARMY_BLOCKADE_SUPPLY_SHARE = 0.5;
// A blockaded country's armies lose this share of their men each day at full shortage.
export const ARMY_BLOCKADE_ATTRITION_SHARE = 0.005;
// And its war weariness rises by this many points each day at full shortage.
export const ARMY_BLOCKADE_WEARINESS_PER_DAY = 0.05;

const toRad = (degrees) => (degrees * Math.PI) / 180;

// Rough great-circle distance in kilometres.
export const pointKm = (a, b) => {
  const dLat = toRad((Number(b?.lat) || 0) - (Number(a?.lat) || 0));
  const dLng = toRad((Number(b?.lng) || 0) - (Number(a?.lng) || 0));
  const lat1 = toRad(Number(a?.lat) || 0);
  const lat2 = toRad(Number(b?.lat) || 0);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
};

// The longest continuous stretch of water, in km, along the straight line from
// `from` to `to`, sampled every ~8 km on the land grid. 0 with no grid or no
// water on the line.
export const waterRunKm = (grid, from, to, { sampleKm = 8 } = {}) => {
  if (!grid) return 0;
  const lng1 = Number(from?.lng);
  const lat1 = Number(from?.lat);
  const lng2 = Number(to?.lng);
  const lat2 = Number(to?.lat);
  if (![lng1, lat1, lng2, lat2].every(Number.isFinite)) return 0;
  const total = pointKm(from, to);
  if (total < 1) return 0;
  const steps = Math.max(1, Math.ceil(total / Math.max(1, sampleKm)));
  const piece = total / steps;
  let run = 0;
  let most = 0;
  for (let index = 1; index < steps; index += 1) {
    const share = index / steps;
    const point = { lng: lng1 + (lng2 - lng1) * share, lat: lat1 + (lat2 - lat1) * share };
    if (isLand(grid, point.lng, point.lat)) {
      run = 0;
    } else {
      run += piece;
      if (run > most) most = run;
    }
  }
  return Math.round(most * 10) / 10;
};

// Whether the straight line between two points crosses open water wider than
// a narrow strait: an army may not walk that way.
export const crossesOpenWater = (grid, from, to, { straitKm = ARMY_STRAIT_KM } = {}) => {
  if (!grid) return false;
  const run = waterRunKm(grid, from, to);
  if (run <= straitKm) return false;
  // The run may cut the start or the end of the line (the point itself stands
  // on the coast): those pieces are not open sea between two shores.
  return run < pointKm(from, to) - 0.5;
};

// Whether a point is on the coast: a water cell lies within `rings` grid cells.
export const isCoastal = (grid, point, { rings = 4 } = {}) => {
  if (!grid) return false;
  const lng = Number(point?.lng);
  const lat = Number(point?.lat);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
  const cell = Number(grid.cell) || 0.25;
  const col = Math.floor((lng + 180) / cell);
  const row = Math.floor((lat + 90) / cell);
  for (let dr = -rings; dr <= rings; dr += 1) {
    for (let dc = -rings; dc <= rings; dc += 1) {
      if (dr === 0 && dc === 0) continue;
      const atLng = -180 + (col + dc + 0.5) * cell;
      const atLat = -90 + (row + dr + 0.5) * cell;
      if (atLat < -90 || atLat > 90 || atLng < -180 || atLng > 180) continue;
      if (!isLand(grid, atLng, atLat)) return true;
    }
  }
  return false;
};

// A country's one sea-power figure, 0 to 100: its military figures' sea arm
// (0 means it has no navy and sends nothing by sea), else 50 when no figures
// are counted for it.
export const seaPowerFor = (world, country) => {
  const name = clean(country);
  if (!name) return 0;
  try {
    const profile = militaryProfile(world, name);
    const figures = profile?.figures ?? {};
    if (figures.sea !== null && figures.sea !== undefined && figures.sea !== "" && Number.isFinite(Number(figures.sea))) {
      return Math.min(100, Math.max(0, Number(figures.sea)));
    }
    return profile?.counted ? 50 : 50;
  } catch {
    return 50;
  }
};

// Whether friendly land lies within `reachKm` of `point`. `ownership` is the
// live region-ownership map; `allowed` a Set of folded country names (own and
// allies). `places` is the region catalog, whose own country is the fallback.
export const suppliedAt = ({ places = [], ownership = {}, allowed = new Set(), point = null, reachKm = ARMY_SUPPLY_KM } = {}) => {
  const lng = Number(point?.lng);
  const lat = Number(point?.lat);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return true;
  if (!Array.isArray(places) || !places.length) return true;
  for (const entry of places) {
    const x = Number(entry?.lng);
    const y = Number(entry?.lat);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const id = clean(entry?.id);
    const owner = clean(id && Object.prototype.hasOwnProperty.call(ownership, id) ? ownership[id] : entry?.country);
    if (!owner || !allowed.has(fold(owner))) continue;
    if (pointKm({ lng, lat }, { lng: x, lat: y }) <= reachKm) return true;
  }
  return false;
};
