/*! Open Historia — Battle System: what an army shows on the map © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Pure marker data for the map layer. Zoomed in, an army is a block formation:
// a solid block for infantry, a half-slashed block for cavalry, a small gun
// mark for artillery, the owner's colour, its count, a morale bar and its
// marching or retreating state. Zoomed out, it is a simple badge. The component
// only turns this data into elements and picks the owner's colour.
//
// Fog of war: a country's own army shows its exact count and supply state. A
// foreign army shows the scouting band the viewer has, never its true men. If
// the viewer has no report, it shows "?".

import { BATTLE_SYSTEM_SETTINGS } from "./settings.js";
import { battleSystemArmyMen, normalizeBattleSystemState } from "./state.js";
import { battleSystemIntelFor } from "./intel.js";
import { battleSystemEraKey } from "./era.js";

const clean = (value, most = 160) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
const sameName = (one, other) => clean(one).toLowerCase() === clean(other).toLowerCase();

const grouped = (value) => String(Math.max(0, Math.round(Number(value) || 0)))
  .replace(/\B(?=(\d{3})+(?!\d))/g, ",");

// "30,000" when zoomed in, "30k" on a badge.
export const armyCountText = (men, { compact = false } = {}) => {
  const total = Math.max(0, Math.round(Number(men) || 0));
  if (!compact || total < 1000) return grouped(total);
  if (total >= 1000000) {
    const millions = total / 1000000;
    return `${millions >= 10 ? Math.round(millions) : Number(millions.toFixed(1))}m`;
  }
  const thousands = total / 1000;
  return `${thousands >= 100 ? Math.round(thousands) : Number(thousands.toFixed(0))}k`;
};

// "18,000–42,000" when zoomed in, "18k–42k" on a badge.
export const armyRangeText = (low, high, { compact = false } = {}) => {
  const a = Number(low);
  const b = Number(high);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return "?";
  if (a === b) return armyCountText(a, { compact });
  return `${armyCountText(a, { compact })}–${armyCountText(b, { compact })}`;
};

// Which blocks a zoomed-in army shows, and its state. `own` is false for a
// foreign army, whose count is the scouting band in `intel` instead of men.
export const armyMarkerModel = (army, { zoomedIn = true, own = true, intel = null, era = "gunpowder" } = {}) => {
  const men = {
    infantry: Math.max(0, Math.round(Number(army?.men?.infantry) || 0)),
    cavalry: Math.max(0, Math.round(Number(army?.men?.cavalry) || 0)),
    artillery: Math.max(0, Math.round(Number(army?.men?.artillery) || 0)),
  };
  const total = battleSystemArmyMen(army);
  const exact = Boolean(own) || (intel && intel.own);
  const known = !exact && intel && intel.known;
  const low = exact ? total : (known ? intel.low : null);
  const high = exact ? total : (known ? intel.high : null);
  const count = exact
    ? armyCountText(total, { compact: !zoomedIn })
    : known
      ? armyRangeText(intel.low, intel.high, { compact: !zoomedIn })
      : "?";
  const marching = army?.status === "marching"
    || (Boolean(army?.targetId) && Array.isArray(army?.path) && army.path.length > 0);
  const retreating = army?.status === "retreating";
  return {
    id: clean(army?.id),
    owner: clean(army?.owner),
    name: clean(army?.name),
    locationId: clean(army?.locationId),
    targetId: clean(army?.targetId),
    total: exact ? total : null,
    low,
    high,
    exact,
    own: exact,
    count,
    zoomedIn: Boolean(zoomedIn),
    arms: {
      infantry: men.infantry > 0,
      cavalry: men.cavalry > 0,
      artillery: men.artillery > 0,
    },
    men,
    morale: Math.max(0, Math.min(100, Number(army?.morale) || 0)),
    supply: exact ? clean(army?.supply) || "fed" : "",
    intelSource: exact ? "own" : (known ? intel.source : "none"),
    status: clean(army?.status),
    marching,
    retreating,
    era: clean(era) || "gunpowder",
  };
};

// Every live army with a place to draw, given a Map (or plain object) of
// region id -> [lng, lat]. An army is drawn where it stands, not where it is
// going: the target and path are for its state label and later arrows.
export const battleSystemMarkers = (state, points, {
  zoomedIn = true,
  viewer = "",
  date = "",
  world = null,
  era = null,
} = {}) => {
  const normalized = normalizeBattleSystemState(state);
  if (!normalized) return [];
  const markerEra = battleSystemEraKey(world, date, era);
  // When the world states its wars, only armies of countries still at war are
  // drawn: a peace made in the game's own diplomacy system takes the armies
  // down at once, before the next skip clears them from the saved state.
  const worldWars = Array.isArray(world?.wars) ? world.wars : null;
  const activeOwners = worldWars
    ? new Set(worldWars
      .filter((war) => war && clean(war.id) && clean(war.status || "active").toLowerCase() !== "ended")
      .flatMap((war) => [...(Array.isArray(war.sideA) ? war.sideA : []), ...(Array.isArray(war.sideB) ? war.sideB : [])])
      .map((name) => clean(name).toLowerCase())
      .filter(Boolean))
    : null;
  const readPoint = (regionId) => {
    if (points && typeof points.get === "function") return points.get(regionId) ?? null;
    return points && typeof points === "object" ? points[regionId] ?? null : null;
  };
  const watcher = clean(viewer);
  const markers = [];
  for (const army of normalized.armies) {
    if (["destroyed", "disbanded", "surrendered"].includes(army.status)) continue;
    if (activeOwners && !activeOwners.has(clean(army.owner).toLowerCase())) continue;
    const at = readPoint(army.locationId);
    if (!Array.isArray(at) || at.length < 2) continue;
    const lng = Number(at[0]);
    const lat = Number(at[1]);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    const own = !watcher || sameName(army.owner, watcher);
    const intel = own ? null : battleSystemIntelFor(normalized, {
      viewer: watcher,
      armyId: army.id,
      date,
    });
    markers.push({
      ...armyMarkerModel(army, { zoomedIn, own, intel, era: markerEra }),
      at: [lng, lat],
    });
  }
  return markers;
};

export const battleSystemMapZooms = () => Object.freeze({ ...BATTLE_SYSTEM_SETTINGS.movement.map });
