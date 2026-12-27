/*! Open Historia — the "army" war style's turn: raise, march, meet and fight © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Runs once per time skip, after the turn's world is otherwise settled, and
// only where the war style is "army" (warSettings.js warfareOf). It does three
// things the rest of the game never asks the model for:
//
//   raise   every country at war gets armies of its own, formed from what its
//           military figures, people and land allow (militaryPower.js
//           militaryProfile: the men it can mobilise, their quality; the
//           country's size on the map; its own unit mix). A country with no
//           army raises its first ones at once; after that it reinforces up
//           to what its strength allows, one army a turn;
//   march   each army moves toward the nearest enemy army, or toward the
//           enemy's home where no enemy army stands, at a fixed pace; a
//           routed or retreating army falls back away from the enemy armies
//           and never stays on its spot while an enemy stands in the field;
//   fight   where two enemy armies come within MEETING_KM of each other a
//           battle is fought (runtime/armies.js resolveBattle), named after the
//           nearest place or from the game's list, and kept in world.armyBattles
//           for the battle screen. Losses are applied to both armies; an army
//           with no men left is gone.
//
// Pure apart from the battle ids it reads from the world: dates and places are
// handed in, `rng` fixes the random rolls for a test. Loads under plain Node.

import { addGameDays, diffGameDays, parseGameDate } from "../../runtime/gameDates.js";
import { ARMY_FRONT_MODES, makeArmyFront, normalizeArmyFront, normalizeArmyFronts } from "../../runtime/armyFronts.js";
import {
  DEPOT_MODE_LEAST_MEN,
  DEPOT_MODE_KEYS,
  cancelArmyDepot as cancelDepot,
  depotDailyShare,
  depotGatherDay,
  depotModeOf,
  depotTargetMen,
  makeArmyDepot,
  normalizeArmyDepots,
} from "../../runtime/armyDepots.js";
import { nearestLandPoint } from "../../runtime/armyLand.js";
import { MANPOWER_PERCENT, militaryProfile, peopleFor } from "../../runtime/militaryPower.js";
import { militaryLookup } from "../../runtime/militaryStats.js";
import {
  ARMY_REFORM_BOOST_MOST,
  armyManpowerAfterLoss,
  armyManpowerLost,
  fitMenFor,
  manpowerRecoveryCap,
  normalizeArmyManpower,
  reformFactorFor,
} from "../../runtime/armyManpower.js";
import { musterTable } from "../../runtime/mustering.js";
import { resolveStockCountryCode } from "../../runtime/polityIdentity.js";
import { regionBaseOwner } from "../../runtime/ownerNames.js";
import { eraSettingOf, warSettingsOf, warfareOf } from "../../runtime/warSettings.js";
import { runArmyField } from "./armyField.js";
import { normalizeArmyObjectives } from "../../runtime/armyObjectives.js";
import { ARMY_BLOCKADE_SUPPLY_SHARE, ARMY_SUPPLY_KM, seaPowerFor, suppliedAt } from "../../runtime/armyManoeuvre.js";
import { runArmyBlockade } from "../../runtime/naval/armyBlockade.js";
import { normalizeBlockades } from "../../runtime/naval/blockade.js";
import { withWarLedgersTurn } from "../../runtime/warLedgers.js";
import {
  ARMY_REST_DAYS,
  ARMY_VICTOR_REST_DAYS,
  COMMANDER_NAMES,
  MAX_ARMY_BATTLES,
  ORDER_LABELS,
  MUSTER_START_SHARE,
  armyCompositionText,
  armyLevel,
  armyMen,
  armyStrength,
  createArmy,
  dedupeBattleNames,
  musterArmy,
  normalizeArmies,
  normalizeArmyBattles,
  normalizeArmyOccupations,
  normalizeArmySieges,
} from "../../runtime/armies.js";

const ARMY_MARCH_KM_PER_DAY = 35;
// How far ahead of a falling-back army its arrow points, past this turn's step.
const ARMY_RETREAT_ARROW_KM = 300;
export const ARMY_MEETING_KM = 60;
// An army that ends its move in an enemy province occupies it at once, unless
// an enemy army strong enough (ARMY_CONTEST_SHARE of its strength) stands
// within ARMY_CONTEST_KM to defend the province.
const ARMY_CONTEST_KM = 450;
const ARMY_CONTEST_SHARE = 0.5;
// What one age allows a country at war to put in the field, from what history
// allows rather than one flat number for every century. Each band is its own
// ceiling, and inside a band the ceiling is soft: a country's own people,
// manpower and land set what it actually raises, so two great powers of one age
// do not field the same number and a small state raises only a few thousand
// even in an age when great powers raise a million.
//   id        the band's name and the year range it covers
//   fieldMost a great power's field armies together saturate smoothly toward
//             this many men (never reach it); before 1500 about 80,000, in the
//             18th century up to 800,000, and from 1836 millions
//   targetMen men wanted in one army: a country raises as many armies as that
//   armyMenMost never more men in one army
//   armiesMost never more armies raised for one country
// The band is read off the year of the game date; a date with no readable year
// (a calendar of its own) goes by the scenario's own era setting
// (warSettings.js eraSettingOf), else the present.
export const ARMY_ERAS = Object.freeze([
  { id: "before-1500", label: "before 1500", fromYear: -Infinity, fieldMost: 80000, targetMen: 12000, armyMenMost: 30000, armiesMost: 6 },
  { id: "1500-1699", label: "1500 to 1699", fromYear: 1500, fieldMost: 150000, targetMen: 18000, armyMenMost: 50000, armiesMost: 6 },
  { id: "1700-1835", label: "1700 to 1835", fromYear: 1700, fieldMost: 800000, targetMen: 50000, armyMenMost: 150000, armiesMost: 8 },
  { id: "1836-1945", label: "1836 to 1945", fromYear: 1836, fieldMost: 3000000, targetMen: 120000, armyMenMost: 450000, armiesMost: 10 },
  { id: "from-1946", label: "from 1946", fromYear: 1946, fieldMost: 2500000, targetMen: 100000, armyMenMost: 400000, armiesMost: 8 },
]);
// The band a scenario's era setting picks where the date has no year to read:
// era 0 before 1500, 1 the 1500s and 1600s, 2 the age from the railways to
// 1945, 3 the present.
const ERA_BANDS = Object.freeze([0, 1, 3, 4]);

// The mobilisation limits of the age the game is in, for a world and a date:
// the matching ARMY_ERAS band as { ...band, fieldOfManpower }.
export const armyLimitsFor = (world, date = "") => {
  const year = parseGameDate(date)?.year;
  let index;
  if (Number.isFinite(year)) {
    index = 0;
    for (let at = 0; at < ARMY_ERAS.length; at += 1) if (year >= ARMY_ERAS[at].fromYear) index = at;
  } else {
    const setEra = eraSettingOf(world);
    index = setEra !== null && setEra !== undefined ? ERA_BANDS[setEra] : ARMY_ERAS.length - 1;
  }
  return { ...ARMY_ERAS[index], fieldOfManpower: ARMY_FIELD_OF_MANPOWER };
};

// How far a country's military reforms lift its age's ceiling: up to half
// again (ARMY_REFORM_BOOST_MOST). Its military figures say how far it has
// reformed, against its age's norm (runtime/armyManpower.js reformFactorFor):
//   manpower  its manpower share above the usual share of its people (the
//             world's own, else 12): conscription, a reserve and a mass
//             call-up are what let a nation raise armies beyond its age's norm;
//   army      its land arm, technology, quality and spending above the middle
//             (50): a larger standing army, a general staff, better arms and
//             the money to keep men in the field.
// The boost climbs from 1 with each gain, never falls below 1, and is held at
// ARMY_REFORM_BOOST_MOST. A small state stays small: its own people, manpower
// and land still set what it actually raises. The same reform figure sets how
// many of its battle losses a country may replace in one period.
export { ARMY_REFORM_BOOST_MOST };
export const armyReformFactor = (world, country, figures = null) => reformFactorFor(world, country, figures);

// The share of its full strength a mustering army gains each day, by the
// game's age: earlier ages call up and drill men more slowly. A scenario's own
// Mustering setting (warSettings.muster, or a country's own) overrides it:
// the setting is a curve of [share, days], and the daily share is the pace the
// curve keeps between the army's starting share (MUSTER_START_SHARE) and full
// strength.
export const MUSTER_DAILY_SHARE_BY_ERA = Object.freeze({
  "before-1500": 0.06,
  "1500-1699": 0.09,
  "1700-1835": 0.12,
  "1836-1945": 0.18,
  "from-1946": 0.2,
});
export const musterDailyShareFor = (world, country = "", date = "") => {
  const limits = armyLimitsFor(world, date);
  const eraRate = MUSTER_DAILY_SHARE_BY_ERA[limits.id] ?? 0.12;
  const settings = warSettingsOf(world);
  const own = country ? militaryLookup(world)(country)?.muster ?? null : null;
  const points = own ?? settings?.muster ?? null;
  if (Array.isArray(points) && points.length === 2) {
    try {
      const table = musterTable(points);
      const start = MUSTER_START_SHARE;
      const from = table.findIndex((value) => value >= start);
      const to = table.findIndex((value) => value >= 1);
      const span = (to >= 0 ? to : table.length - 1) - (from >= 0 ? from : 0);
      if (span > 0) {
        const rate = (1 - start) / span;
        if (Number.isFinite(rate) && rate > 0) return Math.min(1, Math.max(0.01, Math.round(rate * 1000) / 1000));
      }
    } catch {
      // A curve that cannot be read falls back on the age's own pace.
    }
  }
  return Number(eraRate) > 0 ? Number(eraRate) : 0.12;
};

// How many men a country can put in the field (its field armies together),
// from what it really has rather than the paper strength of its whole army:
//   manpower   at most ARMY_FIELD_OF_MANPOWER of the men its military figures
//              say can be called up (its people times its manpower share;
//              militaryProfile.js): most stay behind as depots, training and
//              home guard;
//   land       scaled by the country's size on the map (landSizeFactor): a
//              country with more regions held raises a larger field force
//              than a smaller one with the same people and manpower, and one
//              with fewer raises a smaller one;
//   era        the age of the game caps it smoothly toward its ARMY_ERAS
//              fieldMost: a medieval country cannot field a million men, and a
//              19th-century great power can field more than an army of 1600.
// A country nobody counted gets a small force from the regions it holds, or
// FIELD_MEN_FALLBACK men when its land is unknown too.
export const ARMY_FIELD_OF_MANPOWER = 0.15;
const ARMY_FIELD_MEN_LEAST = 1000;
const ARMY_FIELD_MEN_PER_REGION = 1500;
const FIELD_MEN_FALLBACK = 12000;
// The size of a country on the map, by regions held: a country with the
// median (LAND_SIZE_MEDIAN) fields its full force; one with more or fewer is
// scaled by the square root of its share of that land, held between
// LAND_SIZE_FACTOR_LEAST and LAND_SIZE_FACTOR_MOST.
export const LAND_SIZE_MEDIAN = 12;
const LAND_SIZE_FACTOR_LEAST = 0.35;
const LAND_SIZE_FACTOR_MOST = 3;
export const landSizeFactor = (regions) => {
  const count = Number(regions);
  if (!Number.isFinite(count) || count <= 0) return 1;
  return clamp(Math.sqrt(count / LAND_SIZE_MEDIAN), LAND_SIZE_FACTOR_LEAST, LAND_SIZE_FACTOR_MOST);
};
// The field force a raw number of men comes to under the age's smooth ceiling.
const softFieldForce = (raw, most) => (raw > 0 && most > 0 ? (raw * most) / (raw + most) : 0);

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => clean(value).toLowerCase();
const clamp = (value, least, most) => Math.min(most, Math.max(least, value));
const list = (value) => (Array.isArray(value) ? value : []);

const latLngOf = (entry) => {
  const lng = Number(entry?.lng);
  const lat = Number(entry?.lat);
  return Number.isFinite(lng) && Number.isFinite(lat) && lng >= -180 && lng <= 180 && lat >= -90 && lat <= 90
    ? { lng, lat }
    : null;
};

// Rough great-circle distance in kilometres.
export const distanceKm = (a, b) => {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
};

// A point `stepKm` along the way from `from` to `to`, or `to` when the step
// covers the whole distance.
export const moveToward = (from, to, stepKm) => {
  const distance = distanceKm(from, to);
  if (distance <= stepKm || distance === 0) return { lng: to.lng, lat: to.lat };
  const fraction = stepKm / distance;
  return { lng: from.lng + (to.lng - from.lng) * fraction, lat: from.lat + (to.lat - from.lat) * fraction };
};

// A point `km` from `from`, straight away from the enemy armies: each enemy
// pushes it away, the nearer ones with the most weight. An enemy on the same
// spot, or pushes that cancel out, send it east.
export const retreatPoint = (from, enemies, km) => {
  const cos = Math.max(0.2, Math.cos((from.lat * Math.PI) / 180));
  let east = 0;
  let north = 0;
  let nearestEast = 0;
  let nearestNorth = 0;
  let nearestKm = Infinity;
  for (const enemy of list(enemies)) {
    const dx = (from.lng - Number(enemy?.lng)) * 111.32 * cos;
    const dy = (from.lat - Number(enemy?.lat)) * 111.32;
    const distance = Math.hypot(dx, dy);
    if (!Number.isFinite(distance)) continue;
    if (distance < nearestKm) {
      nearestKm = distance;
      nearestEast = dx;
      nearestNorth = dy;
    }
    if (distance < 1e-6) continue;
    const weight = 1 / Math.max(distance, 1);
    east += (dx / distance) * weight;
    north += (dy / distance) * weight;
  }
  let length = Math.hypot(east, north);
  if (length < 1e-9) {
    east = nearestEast || 1;
    north = nearestNorth || 0;
    length = Math.hypot(east, north) || 1;
  }
  const awayEast = east / length;
  const awayNorth = north / length;
  const reach = Number(km) > 0 ? Number(km) : 1;
  return {
    lng: clamp(from.lng + (awayEast * reach) / (111.32 * cos), -180, 180),
    lat: clamp(from.lat + (awayNorth * reach) / 111.32, -90, 90),
  };
};

// The countries an army of `owner` may fall back into: its own, and those it
// has an alliance or a mutual defence pact with (world.agreements, active).
export const retreatCountriesOf = (world, owner) => {
  const key = fold(owner);
  const out = new Set(key ? [key] : []);
  for (const agreement of list(world?.agreements)) {
    if (fold(agreement?.status) !== "active") continue;
    if (!["alliance", "mutual_defense"].includes(fold(agreement?.type))) continue;
    const parties = list(agreement?.parties).map(fold).filter(Boolean);
    if (!key || !parties.includes(key)) continue;
    for (const party of parties) out.add(party);
  }
  return out;
};

// A point `km` from `from` where a routed army can regroup: the plain retreat
// away from the enemies when it lies inside the allowed land, else the point
// on a ring round `from` (nearest ring first) inside the allowed land and as
// far from the enemies as can be found. null when there is no such point.
export const confinedRetreatPoint = (from, enemies, km, { inside = () => true, land = (point) => point } = {}) => {
  const reach = Number(km) > 0 ? Number(km) : 1;
  const fits = (point) => {
    if (!Number.isFinite(point?.lng) || !Number.isFinite(point?.lat)) return null;
    const spot = land(point);
    return Number.isFinite(spot?.lng) && Number.isFinite(spot?.lat) && inside(spot) ? spot : null;
  };
  const plain = fits(retreatPoint(from, enemies, reach));
  if (plain) return plain;
  const cos = Math.max(0.2, Math.cos((from.lat * Math.PI) / 180));
  let best = null;
  let bestScore = -Infinity;
  for (const share of [1, 0.6, 0.3]) {
    const radius = reach * share;
    for (let step = 0; step < 24; step += 1) {
      const angle = (step * Math.PI * 2) / 24;
      const point = {
        lng: clamp(from.lng + (Math.cos(angle) * radius) / (111.32 * cos), -180, 180),
        lat: clamp(from.lat + (Math.sin(angle) * radius) / 111.32, -90, 90),
      };
      const spot = fits(point);
      if (!spot) continue;
      const score = Math.min(...list(enemies).map((enemy) => distanceKm(spot, { lng: Number(enemy?.lng), lat: Number(enemy?.lat) })));
      if (score > bestScore) {
        best = spot;
        bestScore = Number.isFinite(score) ? score : 0;
      }
    }
    if (best) return best;
  }
  return null;
};

// Every country at war, by its exact name, with the countries it fights and
// the countries beside it (its friends: the other members of its side in a war,
// and its allies by an active alliance or mutual defence pact). Friends' armies
// fight for each other: they join each other's battles and share targets.
// { sides: Map(country -> { enemies: Set, enemyNames: Map, friends: Set, friendNames: Map }) }
export const warSidesOf = (world) => {
  const sides = new Map();
  const ensure = (country) => {
    const name = clean(country);
    if (!name) return null;
    const key = fold(name);
    if (!sides.has(key)) sides.set(key, { name, enemies: new Set(), enemyNames: new Map(), friends: new Set([key]), friendNames: new Map([[key, name]]) });
    return sides.get(key);
  };
  const add = (country, enemies) => {
    const entry = ensure(country);
    if (!entry) return;
    const key = fold(country);
    for (const enemy of enemies) {
      const other = clean(enemy);
      if (!other || fold(other) === key) continue;
      entry.enemies.add(fold(other));
      entry.enemyNames.set(fold(other), other);
    }
  };
  const addFriend = (country, friend) => {
    const entry = sides.get(fold(country));
    const name = clean(friend);
    if (!entry || !name) return;
    entry.friends.add(fold(name));
    entry.friendNames.set(fold(name), name);
  };
  for (const war of list(world?.wars)) {
    if (fold(war?.status || "active") !== "active") continue;
    const a = list(war?.sideA).map(clean).filter(Boolean);
    const b = list(war?.sideB).map(clean).filter(Boolean);
    for (const member of a) add(member, b);
    for (const member of b) add(member, a);
    for (const side of [a, b]) for (const one of side) for (const two of side) if (fold(one) !== fold(two)) addFriend(one, two);
  }
  for (const agreement of list(world?.agreements)) {
    if (fold(agreement?.status) !== "active") continue;
    if (!["alliance", "mutual_defense"].includes(fold(agreement?.type))) continue;
    const parties = list(agreement?.parties).map(clean).filter(Boolean);
    for (const one of parties) for (const two of parties) if (fold(one) !== fold(two)) addFriend(one, two);
  }
  return sides;
};

// The men an army counts against its country's mobilisation cap: the full size
// it is being raised to while it musters, and its men once it is at full
// strength. Automatic armies count the same as the player's own.
export const armyCommittedMen = (army) => Math.max(armyMen(army), Math.max(0, Math.round(Number(army?.authorizedMen) || 0)));

// The regions a country holds outright: its own land by the ownership rule
// (an ownership override wins, else the owner the catalog bakes in, the same
// rule as regionOwnerNow in gmAnnex.js), minus any province it only occupies
// (regionSovereigntyOverrides names another lawful owner there; holdProvince
// in runArmyTurn). A war never turns an enemy's province or an occupied
// province into a country's own land.
const heldRegionsOf = (world, country, places = []) => {
  const key = fold(country);
  if (!key) return [];
  const overrides = world?.regionOwnershipOverrides && typeof world.regionOwnershipOverrides === "object" ? world.regionOwnershipOverrides : {};
  const sovereignty = world?.regionSovereigntyOverrides && typeof world.regionSovereigntyOverrides === "object" ? world.regionSovereigntyOverrides : {};
  const overrideOf = (map, id) => (id && Object.prototype.hasOwnProperty.call(map, id) ? map[id] : undefined);
  return list(places).filter((entry) => {
    if (!entry || typeof entry !== "object") return false;
    const id = clean(entry.id);
    const override = overrideOf(overrides, id);
    if (fold(override != null ? override : regionBaseOwner(entry)) !== key) return false;
    const sovereign = overrideOf(sovereignty, id);
    return sovereign == null || fold(sovereign) === key;
  });
};

// How many regions a country holds outright on the map: its size on the map,
// which scales what it can mobilise (fieldForceFor).
export const landSizeOf = (world, country, places = []) => heldRegionsOf(world, country, list(places).filter((entry) => latLngOf(entry) || clean(entry?.id) || clean(entry?.name))).length;

// Where a country's armies stand: a region it owns in the catalog handed in
// (`places`), else its own unit, else its own structure. null when none is known.
export const homeOf = (world, country, places = []) => {
  const key = fold(country);
  if (!key) return null;
  const catalog = list(places).filter((entry) => latLngOf(entry));
  if (catalog.length) {
    const held = heldRegionsOf(world, country, catalog);
    if (held.length) {
      // Its main land first: the regions the catalog bakes as the country's own
      // (France's are FRA, while Mayotte, Réunion and New Caledonia carry their
      // own codes), so an overseas territory or a conquest never stands in for
      // the homeland.
      const code = fold(resolveStockCountryCode(country) || "");
      const byCode = code ? held.filter((entry) => fold(entry.countryCode) === code) : [];
      const byBase = byCode.length ? [] : held.filter((entry) => fold(regionBaseOwner(entry)) === key);
      const land = byCode.length ? byCode : byBase.length ? byBase : held;
      // The place near the middle of that land, so the army forms in the heart
      // of the country and not on a far edge.
      const mid = land.reduce((sum, entry) => {
        const point = latLngOf(entry);
        return { lng: sum.lng + point.lng / land.length, lat: sum.lat + point.lat / land.length };
      }, { lng: 0, lat: 0 });
      let chosen = land[0];
      let bestDistance = Infinity;
      for (const entry of land) {
        const distance = distanceKm(latLngOf(entry), mid);
        if (distance < bestDistance) { bestDistance = distance; chosen = entry; }
      }
      const point = latLngOf(chosen);
      return { ...point, regionId: clean(chosen.id), regionName: clean(chosen.name) };
    }
  }
  for (const source of [world?.units, world?.markers]) {
    const found = list(source).find((entry) => fold(entry?.ownerCode ?? entry?.owner) === key && latLngOf(entry));
    if (found) {
      const point = latLngOf(found);
      // A unit's own name is not a place ("1st Corps" is no region): only its
      // host region's name is used, and the nearest place fills a blank one.
      return {
        ...point,
        regionId: clean(found.regionId ?? found.hostRegionId),
        regionName: clean(found.regionName ?? found.hostRegionName ?? found.placeName),
      };
    }
  }
  return null;
};

// The places a country may set depots at: its home region first, then its own
// main land far from home and apart from each other (at least 250 km), so two
// depots do not gather men on one spot. `places` is the region catalog.
export const armyDepotPointsFor = (world, country, places = [], count = 4) => {
  const key = fold(country);
  const catalog = list(places).filter((entry) => latLngOf(entry));
  if (!key || !catalog.length || count <= 0) return [];
  const home = homeOf(world, country, catalog);
  if (!home) return [];
  const held = heldRegionsOf(world, country, catalog).map((entry) => {
    const point = latLngOf(entry);
    return { lng: point.lng, lat: point.lat, regionId: clean(entry.id), regionName: clean(entry.name) };
  }).filter((entry) => entry.regionId || entry.regionName);
  const first = held.find((entry) => entry.regionId && entry.regionId === home.regionId)
    || { lng: home.lng, lat: home.lat, regionId: home.regionId, regionName: home.regionName };
  const picked = [first];
  const rest = held
    .filter((entry) => entry.regionId !== first.regionId || entry.lng !== first.lng || entry.lat !== first.lat)
    .sort((a, b) => distanceKm(b, first) - distanceKm(a, first));
  for (const entry of rest) {
    if (picked.length >= count) break;
    if (picked.every((other) => distanceKm(other, entry) >= 250)) picked.push(entry);
  }
  for (const entry of rest) {
    if (picked.length >= count) break;
    if (!picked.some((other) => other.regionId && other.regionId === entry.regionId)) picked.push(entry);
  }
  return picked.slice(0, count);
};

// ---- player orders at depots ------------------------------------------------------------
// The player calls men up through the Forces panel. These two helpers check the
// same rules as the AI and return a new world (never change the one handed in).
//
//   orderArmyDepot(world, { country, mode, lng, lat, regionId, regionName, places, date })
//     -> { ok, world, depot } or { ok: false, world, error }
//   cancelArmyDepot(world, { country, depotId }) -> new world (the men go back
//     to the reserve)
export const orderArmyDepot = (world, { country = "", mode = "half", lng = null, lat = null, regionId = "", regionName = "", places = [], date = "" } = {}) => {
  const name = clean(country);
  const key = fold(name);
  const point = { lng: Number(lng), lat: Number(lat) };
  if (!world || !key || !Number.isFinite(point.lng) || !Number.isFinite(point.lat)) {
    return { ok: false, world, error: "Choose a place for the depot." };
  }
  const catalog = list(places).filter((entry) => latLngOf(entry));
  const place = catalog.find((entry) => clean(entry.id) === clean(regionId)) || nearestPlace(catalog, point);
  const placeId = clean(place?.regionId) || clean(place?.id);
  const owners = world.regionOwnershipOverrides && typeof world.regionOwnershipOverrides === "object" ? world.regionOwnershipOverrides : {};
  const sovereigns = world.regionSovereigntyOverrides && typeof world.regionSovereigntyOverrides === "object" ? world.regionSovereigntyOverrides : {};
  const owner = placeId && Object.prototype.hasOwnProperty.call(owners, placeId) ? owners[placeId] : (place?.country ?? "");
  const sovereign = placeId && Object.prototype.hasOwnProperty.call(sovereigns, placeId) ? sovereigns[placeId] : "";
  if (placeId && fold(owner) !== key) {
    return { ok: false, world, error: "You can only set a depot on your own land." };
  }
  if (sovereign && fold(sovereign) !== key) {
    return { ok: false, world, error: "You can only set a depot on your own land." };
  }
  const depotsNow = normalizeArmyDepots(world.armyDepots);
  const mineDepots = depotsNow.filter((depot) => fold(depot.country) === key);
  const limits = armyLimitsFor(world, date);
  const mine = normalizeArmies(world.armies).filter((army) => fold(army.owner) === key);
  if (mine.length + mineDepots.length >= limits.armiesMost) {
    return { ok: false, world, error: `You already have the most armies this age allows (${limits.armiesMost}).` };
  }
  const force = fieldForceFor(world, name, places, date);
  const state = manpowerStateFor(world, name, places, date);
  const powerCeiling = Math.max(1, limits.fieldMost * (Number(force.reform) > 0 ? Number(force.reform) : 1));
  const forceShare = clamp(Number(force.men) / powerCeiling, 0, 1);
  const wantedCount = clamp(Math.max(1, Math.round(1 + forceShare * (limits.armiesMost - 1))), 1, limits.armiesMost);
  const perArmyMen = Math.max(DEPOT_MODE_LEAST_MEN, Math.min(limits.armyMenMost, Math.round(force.men / wantedCount)));
  const chosen = DEPOT_MODE_KEYS.includes(clean(mode).toLowerCase()) ? clean(mode).toLowerCase() : depotModeOf(mode).key;
  const men = depotTargetMen({ perArmyMen, mode: chosen, armyMenMost: limits.armyMenMost, room: state.canRaise });
  if (men < DEPOT_MODE_LEAST_MEN) {
    return { ok: false, world, error: "Not enough men in reserve to call up a corps." };
  }
  const depot = makeArmyDepot({
    id: `depot-${key}-${date || "day"}-${depotsNow.length + 1}`,
    country: name,
    lng: point.lng,
    lat: point.lat,
    regionId: placeId || clean(regionId),
    regionName: clean(place?.regionName) || clean(place?.name) || clean(regionName),
    mode: chosen,
    men,
    since: date,
  });
  if (!depot) return { ok: false, world, error: "The depot could not be set." };
  const next = { ...world, armyDepots: [...depotsNow, depot] };
  return { ok: true, world: next, depot };
};

export const cancelArmyDepot = (world, { country = "", depotId = "" } = {}) => cancelDepot(world, { country, depotId });

// ---- player army groups -----------------------------------------------------------------
// A player groups their ready armies into one front with one goal. The armies
// then march on that goal together (Game/AI/armyField.js); a single army with
// its own order still follows that order. These helpers return a new world.
export const groupPlayerArmies = (world, { country = "", mode = "advance", name = "" } = {}) => {
  const own = clean(country);
  const key = fold(own);
  if (!world || !key) return { ok: false, world, error: "No country to group." };
  const fronts = normalizeArmyFronts(world.armyFronts);
  const already = new Set(fronts.flatMap((front) => front.armyIds));
  const armyIds = normalizeArmies(world.armies)
    .filter((army) => fold(army.owner) === key && army.status !== "routed" && !already.has(army.id))
    .map((army) => army.id);
  if (!armyIds.length) return { ok: false, world, error: "All your ready armies are already in a group." };
  const chosen = ARMY_FRONT_MODES.includes(clean(mode).toLowerCase()) ? clean(mode).toLowerCase() : "advance";
  const front = makeArmyFront({
    id: `front-${key}-${fronts.length + 1}-${armyIds.length}`,
    name: clean(name) || `${own} army group`,
    owner: own,
    mode: chosen,
    goal: null,
    auto: false,
    armyIds,
  });
  if (!front) return { ok: false, world, error: "The group could not be formed." };
  return { ok: true, world: { ...world, armyFronts: [...fronts, front] }, front };
};

// Changes one of the player's groups: its mode, or a new goal under `lng`/`lat`.
export const setArmyFront = (world, { country = "", frontId = "", mode, goal = undefined } = {}) => {
  const key = fold(country);
  const id = clean(frontId);
  const fronts = normalizeArmyFronts(world?.armyFronts);
  let changed = false;
  const next = fronts.map((front) => {
    if (front.id !== id || fold(front.owner) !== key) return front;
    changed = true;
    const nextMode = mode === undefined ? front.mode : (ARMY_FRONT_MODES.includes(clean(mode).toLowerCase()) ? clean(mode).toLowerCase() : front.mode);
    const nextGoal = goal === undefined ? front.goal : (goal === null ? null : (normalizeArmyFront({ ...front, goal }).goal || front.goal));
    return { ...front, mode: nextMode, goal: nextGoal };
  });
  return { ok: changed, world: changed ? { ...world, armyFronts: next } : world };
};

export const removeArmyFront = (world, { country = "", frontId = "" } = {}) => {
  const key = fold(country);
  const id = clean(frontId);
  const fronts = normalizeArmyFronts(world?.armyFronts);
  return { ...world, armyFronts: fronts.filter((front) => !(front.id === id && fold(front.owner) === key)) };
};

// The nearest named place to a spot, for a battle's name and where an army is.
// `country` is the country the place belongs to (its ground).
const nearestPlace = (places, point) => {
  let best = null;
  let bestDistance = Infinity;
  for (const entry of list(places)) {
    const at = latLngOf(entry);
    if (!at) continue;
    const distance = distanceKm(point, at);
    if (distance < bestDistance && clean(entry.name)) {
      best = { regionId: clean(entry.id), regionName: clean(entry.name), country: clean(entry.country) };
      bestDistance = distance;
    }
  }
  return best;
};

// The men a country at war can put in the field, from its people, its
// manpower figures and its land on the map (see the limits above). Also the
// unit mix its military figures give it (cavalryShare, siegeShare) and its
// size on the map in regions.
export const fieldForceFor = (world, country, places = [], date = "") => {
  const profile = militaryProfile(world, country);
  const people = Number(peopleFor(world, country)) || 0;
  const figures = profile?.figures ?? {};
  const share = Number(figures.manpowerShare);
  const regions = landSizeOf(world, country, places);
  const size = regions > 0 ? landSizeFactor(regions) : 1;
  const eraLimits = armyLimitsFor(world, date);
  // The age's ceiling, lifted by the country's own military reforms, but never
  // past what its armies of that age can hold.
  const reform = armyReformFactor(world, country, figures);
  const fieldMost = Math.min(eraLimits.fieldMost * reform, eraLimits.armiesMost * eraLimits.armyMenMost);
  // Every man its people and manpower share allow it to call up.
  const fitMen = people > 0 && Number.isFinite(share) && share > 0 ? (people * share) / 100 : 0;
  const raw = fitMen * ARMY_FIELD_OF_MANPOWER * size;
  // A country nobody counted still fields men from the land it holds.
  const fallback = regions > 0 ? regions * ARMY_FIELD_MEN_PER_REGION : FIELD_MEN_FALLBACK;
  const men = clamp(raw > 0 ? softFieldForce(raw, fieldMost) : fallback, ARMY_FIELD_MEN_LEAST, fieldMost);
  // Its own unit mix, where its military figures are counted: how much of its
  // army is horse (cavalry) and guns (artillery).
  const rating = profile?.counted ? militaryLookup(world)(country) : null;
  return {
    men: Math.round(men),
    fitMen: Math.round(fitMen),
    quality: clamp(Math.round(Number(figures.quality ?? 50) || 50), 0, 100),
    power: Number.isFinite(Number(profile?.power)) ? Number(profile.power) : null,
    era: eraLimits.id,
    fieldMost,
    reform,
    regions,
    cavalryShare: rating?.cavalryShare ?? null,
    siegeShare: rating?.siegeShare ?? null,
  };
};

// A country's manpower as the player and the AI are shown it:
//   fit        men fit to fight: its people times its manpower share
//   lost       men lost in battle and not yet replaced (world.armyManpower)
//   inArmies   men now in its field armies
//   reserve    men it can still call up: fit - lost - inArmies, never below zero
//   budget     men it may still put into new field armies this age
//              (the age's field force minus the men already in its field armies)
//   canRaise   what a new army may take: min(budget, reserve)
//   recoveryCap  the most men it may recover in one period through real
//              measures (runtime/armyManpower.js): set by its military reform.
// Battle losses lower the reserve for good; disbanding an army returns its men
// to the reserve. `places` is the region catalog, for the size of its land.
export const manpowerStateFor = (world, country, places = [], date = "") => {
  const force = fieldForceFor(world, country, places, date);
  const fit = force.fitMen || fitMenFor(world, country);
  const lost = armyManpowerLost(world, country);
  const key = fold(country);
  const inArmies = normalizeArmies(world?.armies)
    .filter((army) => fold(army.owner) === key)
    .reduce((sum, army) => sum + armyCommittedMen(army), 0);
  // Men promised to active depots count against the reserve too.
  const inDepots = normalizeArmyDepots(world?.armyDepots)
    .filter((depot) => fold(depot.country) === key)
    .reduce((sum, depot) => sum + depot.men, 0);
  const reserve = Math.max(0, fit - lost - inArmies - inDepots);
  const budget = Math.max(0, Math.round(force.men) - inArmies - inDepots);
  const canRaise = Math.max(0, Math.min(budget, reserve));
  const recoveryCap = manpowerRecoveryCap(world, country, lost);
  return { fit, lost, inArmies, inDepots, reserve, budget, canRaise, recoveryCap, field: Math.round(force.men) };
};

// The default unit mix when a country's military figures give none: about two
// thirds foot, an eighth horse and the rest guns, as a 19th-century army was.
const DEFAULT_CAVALRY_SHARE = 0.12;
const DEFAULT_SIEGE_SHARE = 0.23;

// The divisions a body of `men` is made of, in the unit mix of its country's
// military figures when given (cavalryShare, siegeShare, each 0 to 1), else
// the default mix above. Foot is always at least a fifth of the army; empty
// of any division without men.
export const divisionsFor = (men, mix = {}) => {
  const total = Math.max(0, Math.round(Number(men) || 0));
  if (total <= 0) return [];
  const shareOf = (value, fallback, most) => {
    const number = Number(value);
    const usable = value !== null && value !== undefined && value !== "" && Number.isFinite(number);
    return clamp(usable ? number : fallback, 0, most);
  };
  let cavalryShare = shareOf(mix?.cavalryShare, DEFAULT_CAVALRY_SHARE, 0.6);
  let artilleryShare = shareOf(mix?.siegeShare, DEFAULT_SIEGE_SHARE, 0.5);
  const horseAndGuns = cavalryShare + artilleryShare;
  if (horseAndGuns > 0.8) {
    const scale = 0.8 / horseAndGuns;
    cavalryShare *= scale;
    artilleryShare *= scale;
  }
  const cavalry = Math.min(total, Math.round(total * cavalryShare));
  const artillery = Math.min(total - cavalry, Math.round(total * artilleryShare));
  const infantry = total - cavalry - artillery;
  return [
    { id: "infantry-1", type: "infantry", men: infantry },
    { id: "cavalry-1", type: "cavalry", men: cavalry },
    { id: "artillery-1", type: "artillery", men: artillery },
  ].filter((division) => division.men > 0);
};

// The army's objective line, in plain words for its card.
const objectiveFor = (side, home, enemyNames) => {
  const first = [...enemyNames.values()][0] || "the enemy";
  if (home?.regionName) return `Defend ${home.regionName} and seek the enemy (${first})`;
  return `Seek the enemy (${first})`;
};

// Runs the armies of one time skip over `world`. Touches nothing unless the
// war style is "army". `landGrid` (runtime/armyLand.js) keeps every army and
// every battle on land: a place in the sea moves to the nearest land.
export const runArmyTurn = (world, { fromDate = "", toDate = "", places = [], cities = [], eventDates = [], rng = Math.random, landGrid = null, playerCountry = "" } = {}) => {
  if (!world || typeof world !== "object") return world;
  if (warfareOf(world, toDate) !== "army") return world;
  const random = typeof rng === "function" ? rng : Math.random;
  // A place on land: unchanged when it is on land already (or no grid is given).
  const onLand = (point) => {
    if (!landGrid) return point;
    const spot = nearestLandPoint(landGrid, point);
    return Number.isFinite(spot?.lng) && Number.isFinite(spot?.lat) ? spot : point;
  };

  const sides = warSidesOf(world);
  const before = normalizeArmies(world.armies);
  const daysRaw = diffGameDays(fromDate, toDate);
  const days = Number.isFinite(daysRaw) && daysRaw > 0 ? daysRaw : 1;
  // A saved army or battle may carry a unit's name ("Spain Field Army") where
  // its region's name belongs. That is not a place: the region's own name from
  // the catalog is put in its place, and a battle named after it is renamed.
  const placeById = new Map(list(places).map((entry) => [clean(entry?.id), entry]));
  const unitNames = new Set([...list(world.units), ...list(world.markers)].map((entry) => fold(entry?.name)).filter(Boolean));
  const realPlace = (regionId, regionName, point) => {
    const known = placeById.get(clean(regionId));
    const given = clean(regionName);
    const bad = !given || unitNames.has(fold(given));
    if (known && clean(known.name) && bad) {
      return { regionId: clean(known.id), regionName: clean(known.name), country: clean(known.country) };
    }
    if (!bad) return { regionId: clean(regionId), regionName: given, country: clean(known?.country) };
    const near = point ? nearestPlace(places, point) : null;
    return near ? { ...near } : null;
  };
  // Battles with the same name are given a random unused one: the first battle
  // in a region keeps the region's name, and a second battle in that region
  // gets a name of its own (runtime/armies.js dedupeBattleNames).
  const fixedBattles = dedupeBattleNames(normalizeArmyBattles(world.armyBattles).map((battle) => {
    const loc = battle.location || {};
    const oldName = clean(loc.regionName);
    const place = realPlace(loc.regionId, oldName, Number.isFinite(Number(loc.lng)) && Number.isFinite(Number(loc.lat)) ? { lng: Number(loc.lng), lat: Number(loc.lat) } : null);
    if (!place) return battle;
    const regionName = place.regionName || oldName;
    const regionId = place.regionId || clean(loc.regionId);
    const changed = regionName !== oldName || regionId !== clean(loc.regionId);
    if (!changed) return battle;
    const name = oldName && clean(battle.name) === `Battle of ${oldName}` && regionName && regionName !== oldName
      ? `Battle of ${regionName}`
      : battle.name;
    return { ...battle, name, location: { ...loc, regionId, regionName } };
  }), random);
  // An earlier save may hold an army at sea; it is moved onto land here. Its
  // "At" place is the region it stands in, never a unit's name.
  let armies = before.map((army) => {
    const spot = onLand({ lng: army.lng, lat: army.lat });
    const place = realPlace(army.regionId, army.regionName, spot);
    return {
      ...army,
      lng: spot.lng,
      lat: spot.lat,
      ...(place ? { regionId: place.regionId, regionName: place.regionName } : {}),
    };
  });

  // ---- muster --------------------------------------------------------------------------
  // A newly raised army fills up toward its full strength over the days that
  // follow; an army already at full strength is left as it is. The pace is the
  // age's, or the scenario's own Mustering setting where it has one, and one
  // rule serves the player's armies and the AI's alike.
  // A routed army does not muster: it gets its men back by resting at its rally
  // point (Game/AI/armyField.js recoverArmy).
  const musterRate = new Map();
  const musterRateFor = (owner) => {
    const key = fold(owner);
    if (!musterRate.has(key)) musterRate.set(key, musterDailyShareFor(world, owner, toDate));
    return musterRate.get(key);
  };
  armies = armies.map((army) => (army.status === "routed" ? army : musterArmy(army, days, musterRateFor(army.owner))));

  // Land held by a battle's winner stays occupied only while that war goes on.
  // At peace the occupier keeps it for good (the legal title follows it) and
  // the occupation record is dropped. An occupied province is drawn in stripes
  // of the occupier's colour and the lawful owner's (world.regionClaimants,
  // which Nations.jsx paints as disputed stripes), never as a written label.
  const ownership = { ...(world.regionOwnershipOverrides || {}) };
  const sovereignty = { ...(world.regionSovereigntyOverrides || {}) };
  const claimants = { ...(world.regionClaimants && typeof world.regionClaimants === "object" ? world.regionClaimants : {}) };
  const addClaimant = (regionId, name, owner) => {
    const kept = (Array.isArray(claimants[regionId]) ? claimants[regionId] : [])
      .map(clean).filter((entry) => entry && fold(entry) !== fold(name) && (!owner || fold(entry) !== fold(owner)));
    claimants[regionId] = [...kept, name];
  };
  const removeClaimant = (regionId, name) => {
    const kept = (Array.isArray(claimants[regionId]) ? claimants[regionId] : []).filter((entry) => fold(entry) !== fold(name));
    if (kept.length) claimants[regionId] = kept;
    else delete claimants[regionId];
  };
  let occupations = normalizeArmyOccupations(world.armyOccupations);
  let landChanged = false;
  // Puts one province under an army's occupation: the occupier holds the
  // ground, a claim stripe keeps the lawful owner's colour until peace, and an
  // armyOccupations record names the army. Replaces any earlier record of the
  // same province.
  const holdProvince = ({ regionId, regionName, occupier, previousOwner, army, lng, lat, since }) => {
    ownership[regionId] = occupier;
    sovereignty[regionId] = previousOwner;
    addClaimant(regionId, previousOwner, occupier);
    occupations = occupations.filter((entry) => entry.regionId !== regionId);
    occupations.push({
      regionId,
      regionName,
      occupier,
      previousOwner,
      armyId: army.id,
      armyName: army.name,
      since: clean(since) || toDate,
      lng,
      lat,
    });
    landChanged = true;
  };
  if (occupations.length) {
    occupations = occupations.filter((occupation) => {
      const occupierSide = sides.get(fold(occupation.occupier));
      const stillAtWar = Boolean(occupierSide?.enemies.has(fold(occupation.previousOwner)));
      if (stillAtWar) {
        // An occupation saved before the stripes existed gets the lawful
        // owner's stripe on the next turn.
        const stripes = Array.isArray(claimants[occupation.regionId]) ? claimants[occupation.regionId] : [];
        if (!stripes.some((name) => fold(name) === fold(occupation.previousOwner))) {
          addClaimant(occupation.regionId, occupation.previousOwner, occupation.occupier);
          landChanged = true;
        }
        return true;
      }
      if (fold(ownership[occupation.regionId]) === fold(occupation.occupier)) {
        sovereignty[occupation.regionId] = occupation.occupier;
      }
      removeClaimant(occupation.regionId, occupation.previousOwner);
      landChanged = true;
      return false;
    });
  }

  // A war that is over leaves no claim between its sides: a stale save (a
  // peace made before this rule, or a war ended by the story) is cleaned here.
  for (const war of list(world.wars)) {
    if (fold(war?.status || "active") !== "ended") continue;
    const sideA = list(war?.sideA).map(fold);
    const sideB = list(war?.sideB).map(fold);
    if (!sideA.length || !sideB.length) continue;
    const sideOf = (name) => (sideA.includes(fold(name)) ? 0 : sideB.includes(fold(name)) ? 1 : -1);
    for (const regionId of Object.keys(claimants)) {
      const controller = clean(ownership[regionId]) || clean(sovereignty[regionId]);
      const side = sideOf(controller);
      if (side < 0) continue;
      const held = list(claimants[regionId]);
      const kept = held.filter((name) => sideOf(name) !== 1 - side);
      if (kept.length === held.length) continue;
      if (kept.length) claimants[regionId] = kept;
      else delete claimants[regionId];
      landChanged = true;
    }
  }

  // ---- raise ----------------------------------------------------------------------------
  // One rule for the player's country and the AI's alike: the age's own limits
  // say what an army of this period can be and how many, and a country may
  // raise no more men than its manpower allows. Men no longer appear as a
  // ready army: a country calls them up at a depot on its own land, men gather
  // in the depot's pool day by day, and a corps forms there when the pool is
  // full (runtime/armyDepots.js). A small reserve call-up is fast; a full
  // corps is slow.
  const limits = armyLimitsFor(world, toDate);
  let depots = normalizeArmyDepots(world.armyDepots);
  const depotMenOf = (key) => depots
    .filter((depot) => fold(depot.country) === key)
    .reduce((sum, depot) => sum + depot.men, 0);
  // The age and the country's own Mustering setting set how fast men gather.
  const depotPaceFor = (country) => {
    const share = Number(musterDailyShareFor(world, country, toDate)) || 0.12;
    return clamp(share / 0.12, 0.4, 2.5);
  };
  // Gather at every depot of a country still at war; a full depot forms a corps.
  if (sides.size && depots.length) {
    const nextDepots = [];
    for (const depot of depots) {
      const key = fold(depot.country);
      const side = sides.get(key);
      if (!side) continue;
      const dailyShare = depotDailyShare(depot.mode, depotPaceFor(depot.country));
      let current = depot;
      let formed = null;
      let formedOn = toDate;
      for (let offset = 1; offset <= days; offset += 1) {
        current = depotGatherDay(current, dailyShare);
        if (current && current.pool >= current.men) {
          formed = current;
          formedOn = addGameDays(fromDate, offset) || toDate;
          break;
        }
      }
      if (!formed) {
        if (current) nextDepots.push(current);
        continue;
      }
      const force = fieldForceFor(world, side.name, places, toDate);
      const spot = onLand({ lng: formed.lng, lat: formed.lat });
      const near = nearestPlace(places, spot);
      const regionId = near?.regionId || formed.regionId;
      const regionName = near?.regionName || formed.regionName;
      const commander = COMMANDER_NAMES[Math.floor(random() * COMMANDER_NAMES.length) % COMMANDER_NAMES.length];
      const army = createArmy(armies, {
        owner: side.name,
        commander,
        objective: objectiveFor(side, { ...spot, regionId, regionName }, side.enemyNames),
        lng: spot.lng,
        lat: spot.lat,
        regionId,
        regionName,
        divisions: divisionsFor(formed.men, force),
        authorizedMen: formed.men,
        quality: force.quality,
        created: formedOn,
      });
      if (army) armies.push(army);
    }
    depots = nextDepots;
  }
  // The AI calls men up under the same rules: a country with no army calls up
  // its first quick reserves at once; one already fighting fills out with a
  // depot whenever it is below what its strength allows.
  if (sides.size) {
    for (const [key, side] of sides) {
      const force = fieldForceFor(world, side.name, places, toDate);
      const mine = armies.filter((army) => fold(army.owner) === key);
      if (depots.some((depot) => fold(depot.country) === key)) continue;
      const have = mine.reduce((sum, army) => sum + armyCommittedMen(army), 0) + depotMenOf(key);
      // The number of armies follows the country's own strength, not one flat
      // number for every nation: its share of the age's great-power force sets
      // how near it comes to the age's limit (a great power near the top, a
      // medium power about half, a small state 1 or 2).
      const powerCeiling = Math.max(1, limits.fieldMost * (Number(force.reform) > 0 ? Number(force.reform) : 1));
      const forceShare = clamp(Number(force.men) / powerCeiling, 0, 1);
      const wantedCount = clamp(Math.max(1, Math.round(1 + forceShare * (limits.armiesMost - 1))), 1, limits.armiesMost);
      const points = armyDepotPointsFor(world, side.name, places, limits.armiesMost);
      if (!points.length) continue;
      const fit = force.fitMen || fitMenFor(world, side.name);
      const reserve = Math.max(0, fit - armyManpowerLost(world, side.name) - have);
      const room = Math.min(Math.max(0, Math.round(force.men) - have), reserve);
      if (room < DEPOT_MODE_LEAST_MEN) continue;
      const wantNew = mine.length === 0
        ? Math.min(wantedCount, limits.armiesMost - mine.length)
        : (mine.length < wantedCount && have < force.men * 0.8 ? 1 : 0);
      if (wantNew <= 0) continue;
      const mode = mine.length === 0 ? "reserves" : "half";
      const perArmyMen = Math.max(DEPOT_MODE_LEAST_MEN, Math.min(limits.armyMenMost, Math.round(force.men / wantedCount)));
      let leftRoom = room;
      for (let index = 0; index < wantNew; index += 1) {
        const men = depotTargetMen({ perArmyMen, mode, armyMenMost: limits.armyMenMost, room: leftRoom });
        if (men < DEPOT_MODE_LEAST_MEN) break;
        const point = points[index % points.length];
        const depot = makeArmyDepot({
          id: `depot-${key}-${toDate}-${depots.length + index}`,
          country: side.name,
          lng: point.lng,
          lat: point.lat,
          regionId: point.regionId,
          regionName: point.regionName,
          mode,
          men,
          since: fromDate,
        });
        if (!depot || depots.some((entry) => entry.id === depot.id)) continue;
        depots.push(depot);
        leftRoom -= men;
      }
    }
  }

  // ---- army groups ----------------------------------------------------------------------
  // Every AI country at war gets one automatic group: its armies march on the
  // enemy's home together instead of each chasing its own nearest target. The
  // player forms groups from the Forces panel; their groups are never touched.
  let fronts = normalizeArmyFronts(world.armyFronts);
  if (sides.size) {
    for (const [key, side] of sides) {
      if (playerCountry && fold(side.name) === fold(playerCountry)) continue;
      if (fronts.some((front) => front.auto && fold(front.owner) === key)) continue;
      const mine = armies.filter((army) => fold(army.owner) === key && army.status !== "routed");
      if (!mine.length) continue;
      const enemyName = [...(side.enemyNames ?? new Map()).values()][0] || "";
      const enemyHome = enemyName ? homeOf(world, enemyName, places) : null;
      const front = makeArmyFront({
        id: `front-${key}-${toDate || "war"}`,
        name: `${side.name} field force`,
        owner: side.name,
        mode: "advance",
        goal: enemyHome ? { lng: enemyHome.lng, lat: enemyHome.lat, regionId: enemyHome.regionId, regionName: enemyHome.regionName } : null,
        auto: true,
      });
      if (front) fronts.push(front);
    }
  }

  // ---- march, fight, rest, siege: day by day ---------------------------------------------
  // Each day of the period the armies move one day's march, enemies in reach
  // fight, routed armies rest at their rally point and besiegers press their
  // siege (Game/AI/armyField.js). The general staff is a fixed set of rules,
  // not a language model: relieve a besieged city first, then the nearest enemy
  // army no nearer friendly army has taken on, or the enemy capital where no
  // enemy army stands.
  const atWar = (army) => sides.get(fold(army.owner)) ?? null;
  const dropOccupation = (regionId, winner) => {
    const existing = occupations.find((entry) => entry.regionId === regionId);
    if (!existing) return;
    ownership[regionId] = winner;
    delete sovereignty[regionId];
    removeClaimant(regionId, existing.previousOwner);
    occupations = occupations.filter((entry) => entry.regionId !== regionId);
    landChanged = true;
  };
  const occupationOf = (regionId) => occupations.find((entry) => entry.regionId === regionId) ?? null;
  // Battle losses are permanent: every man lost joins his country's manpower
  // ledger for good (runtime/armyManpower.js). Men return only when a real
  // measure replaces them, judged in a time skip.
  let manpowerLedger = normalizeArmyManpower(world.armyManpower);
  const manpowerBefore = JSON.stringify(manpowerLedger);
  const onManpowerLost = (country, men) => {
    manpowerLedger = armyManpowerAfterLoss({ armyManpower: manpowerLedger }, country, men);
  };
  // Sea power and supply (runtime/armyManoeuvre.js): one sea-power figure for
  // each country at war, and an army is in supply when land its side holds or
  // occupies lies within ARMY_SUPPLY_KM of it.
  const seaPowerCache = new Map();
  const seaPowerOf = (country) => {
    const k = fold(country);
    if (!seaPowerCache.has(k)) seaPowerCache.set(k, seaPowerFor(world, country));
    return seaPowerCache.get(k);
  };
  const ownSeaPower = (army) => seaPowerOf(army.owner);
  const enemySeaPower = (army) => {
    const side = sides.get(fold(army.owner));
    if (!side) return 0;
    let most = 0;
    for (const [enemyKey, enemyName] of side.enemyNames) {
      const value = seaPowerOf(enemyName || enemyKey);
      if (value > most) most = value;
    }
    return most;
  };
  // The war at sea (runtime/naval/armyBlockade.js): fleets are commissioned and
  // sail, fleets in the blockade posture close the enemy coast, the blockade
  // takes its cost off the enemy's economy and leaves it short on land.
  const seaBlockade = runArmyBlockade(world, { fromDate, toDate, days, places, landGrid, playerCountry });
  const blockadeShortage = seaBlockade.shortageOf;
  const inSupply = (army) => suppliedAt({
    places,
    ownership,
    allowed: retreatCountriesOf(world, army.owner),
    point: { lng: army.lng, lat: army.lat },
    reachKm: ARMY_SUPPLY_KM * (1 - ARMY_BLOCKADE_SUPPLY_SHARE * Math.min(1, Math.max(0, blockadeShortage(army.owner)))),
  });
  const field = runArmyField({
    onManpowerLost,
    world,
    places,
    cities,
    fromDate,
    toDate,
    days,
    random,
    onLand,
    sides,
    limits,
    ownership,
    sovereignty,
    holdProvince,
    dropOccupation,
    occupationOf,
    occupationsNow: () => occupations,
    eventDates,
    objectives: normalizeArmyObjectives(world.armyObjectives),
    objectiveAfter: (army) => {
      const own = atWar(army);
      return own ? objectiveFor(own, null, own.enemyNames) : army.objective;
    },
    battles: fixedBattles,
    armies,
    tools: {
      distanceKm,
      moveToward,
      retreatPoint,
      confinedRetreatPoint,
      nearestPlace,
      homeOf,
      retreatCountriesOf,
      meetingKm: ARMY_MEETING_KM,
      stepKm: ARMY_MARCH_KM_PER_DAY,
      grid: landGrid,
      inSupply,
      ownSeaPower,
      enemySeaPower,
      blockadeShortage,
    },
  });
  const battles = field.battles;
  const sieges = field.sieges;
  const fallen = field.fallen;
  const byId = field.byId;

  // ---- occupy without a fight -----------------------------------------------------------
  // An army that ends its march in an enemy province takes it when no enemy
  // army strong enough stands near to defend it. The province is occupied under
  // the same rule as a battle's winner: the occupier holds the ground, a claim
  // stripe keeps the lawful owner's colour until peace, and an armyOccupations
  // record names the army. A routed army does not occupy.
  const standing = armies
    .filter((army) => !fallen.has(army.id))
    .map((army) => byId.get(army.id) ?? army)
    .filter((army) => sides.has(fold(army.owner)) && army.status !== "routed");
  // One occupation per province per turn: the owners as they stood before this
  // pass decide who may take a province, so a second army arriving on the same
  // ground cannot undo the first one's occupation in the same turn.
  const ownersBeforePass = { ...ownership };
  const claimedNow = new Set();
  for (const army of standing) {
    const side = sides.get(fold(army.owner));
    if (!side) continue;
    const point = { lng: army.lng, lat: army.lat };
    const place = nearestPlace(places, point);
    const regionId = clean(place?.regionId) || clean(army.regionId);
    const regionName = clean(place?.regionName) || clean(army.regionName);
    if (!regionId || !regionName) continue;
    if (claimedNow.has(regionId)) continue;
    const owner = clean(ownersBeforePass[regionId]) || clean(place?.country);
    // Only a province held by an enemy of this army can be occupied.
    if (!owner || fold(owner) === fold(army.owner) || !side.enemies.has(fold(owner))) continue;
    const existing = occupations.find((entry) => entry.regionId === regionId);
    if (existing && fold(existing.occupier) === fold(army.owner)) continue;
    const mine = armyStrength(army);
    const defended = standing.some((other) => {
      if (other.id === army.id) return false;
      if (!side.enemies.has(fold(other.owner))) return false;
      if (distanceKm(point, { lng: other.lng, lat: other.lat }) > ARMY_CONTEST_KM) return false;
      return mine <= 0 || armyStrength(other) >= mine * ARMY_CONTEST_SHARE;
    });
    if (defended) continue;
    holdProvince({
      regionId,
      regionName,
      occupier: army.owner,
      previousOwner: clean(existing?.previousOwner) || owner,
      army,
      lng: army.lng,
      lat: army.lat,
    });
    claimedNow.add(regionId);
    byId.set(army.id, { ...army, regionId, regionName });
  }

  // ---- demobilise -----------------------------------------------------------------------
  // A country no longer at war sends its field armies home: they are disbanded
  // at the end of the turn. Provinces they occupied were already settled above
  // (the occupier keeps them at peace).
  const surviving = armies
    .filter((army) => !fallen.has(army.id))
    .map((army) => byId.get(army.id) ?? army)
    .filter((army) => sides.has(fold(army.owner)))
    // The place an army stands in is the nearest named region to its spot.
    .map((army) => {
      const near = nearestPlace(places, { lng: army.lng, lat: army.lat });
      return near && (army.regionName !== near.regionName || army.regionId !== near.regionId)
        ? { ...army, regionId: near.regionId, regionName: near.regionName }
        : army;
    });
  const result = {
    ...world,
    armies: surviving,
    armyBattles: battles.slice(-MAX_ARMY_BATTLES),
    ...(depots.length || list(world.armyDepots).length ? { armyDepots: depots } : {}),
    ...(fronts.length || list(world.armyFronts).length ? { armyFronts: fronts } : {}),
    ...(field.timeline?.frames?.length ? { armyTimeline: field.timeline } : {}),
    ...(sieges.length || list(world.armySieges).length ? { armySieges: sieges } : {}),
    ...(field.wearinessChanged ? { warWeariness: field.weariness } : {}),
    ...(JSON.stringify(manpowerLedger) !== manpowerBefore ? { armyManpower: manpowerLedger } : {}),
    ...(landChanged ? { regionOwnershipOverrides: ownership, regionSovereigntyOverrides: sovereignty, regionClaimants: claimants } : {}),
    ...(occupations.length || (world.armyOccupations || []).length ? { armyOccupations: occupations } : {}),
    ...(seaBlockade.units !== undefined && seaBlockade.units !== world.units ? { units: seaBlockade.units } : {}),
    ...(seaBlockade.naviesRaised !== undefined && seaBlockade.naviesRaised !== world.naviesRaised ? { naviesRaised: seaBlockade.naviesRaised } : {}),
    ...(seaBlockade.blockades !== undefined ? { blockades: seaBlockade.blockades } : {}),
    ...(seaBlockade.countryStats !== undefined ? { countryStats: seaBlockade.countryStats } : {}),
  };
  // Fold this turn's battles, captures and sieges into each war's running
  // record, so the war summary keeps every general's record past the newest 60
  // battles (runtime/warLedgers.js).
  return withWarLedgersTurn(world, world, result, { date: toDate });
};

// A small seeded generator (mulberry32), so the same turn fights the same
// battles when it is applied again (a retry, an Intervene replay).
export const armyTurnRng = (seedText = "") => {
  const text = clean(seedText);
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  let state = hash >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

// What the armies did this turn, as timeline events: one for each battle
// fought, one line for each province newly occupied, and one for each country
// that raised new armies. They carry no impacts (the world is already changed)
// and the caller keeps them off the Intervene journal, like the life cycle's
// events: replaying the turn runs the armies again.
export const armyTurnEvents = (before, after, { date = "", playerCountry = "" } = {}) => {
  const events = [];
  if (!before || !after || before === after) return events;
  const player = fold(playerCountry);
  const involved = (...countries) => Boolean(player) && countries.some((name) => fold(name) === player);
  // A region place, as an event keeps it: the map's key and the name beside it.
  const regionPlace = (regionId, regionName, lng, lat) => {
    const id = clean(regionId);
    const name = clean(regionName) || id;
    if (!id || !name) return [];
    const x = Number(lng);
    const y = Number(lat);
    const point = Number.isFinite(x) && Number.isFinite(y) ? { lng: x, lat: y } : {};
    return [{ kind: "region", name, regionId: id, ...point }];
  };
  const day = clean(date);
  const previousBattleIds = new Set(normalizeArmyBattles(before.armyBattles).map((battle) => battle.id));
  const previousOccupations = new Map(normalizeArmyOccupations(before.armyOccupations).map((entry) => [entry.regionId, entry]));
  const newOccupations = normalizeArmyOccupations(after.armyOccupations).filter((occupation) => {
    const old = previousOccupations.get(occupation.regionId);
    return !old || fold(old.occupier) !== fold(occupation.occupier);
  });
  const occupiedByRegion = new Map(newOccupations.map((occupation) => [occupation.regionId, occupation]));
  const toldOccupations = new Set();

  const lineFor = (place, regionId) => {
    const occupation = regionId ? occupiedByRegion.get(regionId) : null;
    if (!occupation) return "";
    toldOccupations.add(occupation.regionId);
    return ` ${occupation.occupier} now occupies ${occupation.regionName || "the province"}.`;
  };

  for (const battle of normalizeArmyBattles(after.armyBattles)) {
    if (previousBattleIds.has(battle.id)) continue;
    const attacker = battle.sides?.attacker;
    const defender = battle.sides?.defender;
    if (!attacker || !defender) continue;
    const attackerWon = battle.winner === "attacker";
    const winner = attackerWon ? attacker : defender;
    const loser = attackerWon ? defender : attacker;
    const where = battle.location || {};
    const placeName = clean(where.regionName);
    const verdict = clean(battle.verdict?.label);
    const loserVerdict = clean(battle.verdict?.loserLabel);
    const summary = clean(battle.summary);
    const opening = `The ${winner.armyName} of ${winner.country} beat the ${loser.armyName} of ${loser.country}${placeName ? ` at ${placeName}` : ""}.`;
    const outcome = verdict
      ? ` ${winner.country} won a ${verdict.toLowerCase()}${loserVerdict ? `, and ${loser.country} suffered a ${loserVerdict.toLowerCase()}` : ""}.`
      : "";
    const story = summary ? ` ${summary}` : ` ${winner.country} lost ${winner.menLost} men and ${loser.country} lost ${loser.menLost}.`;
    const loserAfter = normalizeArmies(after.armies).find((army) => fold(army.owner) === fold(loser.country) && fold(army.name) === fold(loser.armyName));
    const routed = loserAfter?.status === "routed" ? ` The ${loser.armyName} is routed: it falls back to regroup and does not fight or take ground until it recovers.` : "";
    // A destroyed army is gone from the world; its owner is still at war.
    const destroyed = loserAfter ? "" : ` The ${loser.armyName} of ${loser.country} is destroyed.`;
    const joined = [...(attacker.reinforcements ?? []), ...(defender.reinforcements ?? [])]
      .map((entry) => `${entry.armyName} of ${entry.country}`)
      .filter(Boolean);
    const joinedLine = joined.length ? ` Reinforcements joined the battle: ${joined.join(", ")}.` : "";
    events.push({
      id: `army-${battle.id}`,
      battleId: battle.id,
      date: clean(battle.date) || day,
      title: `${battle.name}: ${winner.country} wins`,
      description: `${opening}${joinedLine}${outcome}${story}${routed}${destroyed}${lineFor(placeName, clean(where.regionId))}`,
      kind: "military",
      importance: "major",
      source: "army",
      notable: true,
      playerRelated: involved(winner.country, loser.country),
      combatants: [winner.country, loser.country],
      places: regionPlace(where.regionId, where.regionName, where.lng, where.lat),
      impacts: {},
    });
  }

  for (const occupation of newOccupations) {
    if (toldOccupations.has(occupation.regionId)) continue;
    events.push({
      id: `army-occupied-${occupation.regionId}-${day.replace(/[^0-9a-z]+/gi, "")}`,
      date: clean(occupation.since) || day,
      title: `${occupation.occupier} occupies ${occupation.regionName || "the province"}`,
      description: `${occupation.armyName || `The army of ${occupation.occupier}`} holds ${occupation.regionName || "the province"} for ${occupation.occupier}, taken from ${occupation.previousOwner}. It stays occupied until peace.`,
      kind: "military",
      importance: "minor",
      source: "army",
      notable: false,
      playerRelated: involved(occupation.occupier, occupation.previousOwner),
      combatants: [occupation.occupier, occupation.previousOwner],
      places: regionPlace(occupation.regionId, occupation.regionName, occupation.lng, occupation.lat),
      impacts: {},
    });
  }

  // The short army life-cycle events (routed, resting, recovered, raised,
  // destroyed and disbanded) are not written to the timeline: the battle and
  // siege events already tell what happened to an army, and the army card
  // shows its state. This keeps the turn's Events list to real happenings.

  // Sieges: one event when a siege begins, one when it breaks, one when a city falls.
  const siegeKey = (entry) => `${fold(entry.city)}|${fold(entry.besieger)}`;
  const beforeSieges = normalizeArmySieges(before.armySieges);
  const afterSieges = normalizeArmySieges(after.armySieges);
  const beforeBySiege = new Map(beforeSieges.map((entry) => [siegeKey(entry), entry]));
  const afterBySiege = new Map(afterSieges.map((entry) => [siegeKey(entry), entry]));
  const siegePlace = (siege) => regionPlace(siege.regionId, siege.regionName || siege.city, siege.lng, siege.lat);
  for (const siege of afterSieges) {
    const was = beforeBySiege.get(siegeKey(siege));
    if (was?.captured) continue;
    // A siege laid and won inside the same period still tells both: it began,
    // and the city fell. Both events share the period's date.
    if (!was) {
      events.push({
        id: `army-siege-${fold(siege.city).replace(/[^a-z0-9]+/g, "-")}-${fold(siege.besieger).replace(/[^a-z0-9]+/g, "-")}-${day.replace(/[^0-9a-z]+/gi, "")}`,
        date: clean(siege.since) || day,
        title: `${siege.besieger} besieges ${siege.city}`,
        description: `${siege.armyName || `The army of ${siege.besieger}`} has laid siege to ${siege.city}${siege.capital ? ", its capital," : ""} held by ${siege.owner}.${siege.captured ? " The city fell before the period ended." : ` The siege stands at ${Math.round(siege.progress)}%. A relieving army can break it; a captured capital pushes its country hard toward peace.`}`,
        kind: "military",
        importance: "minor",
        source: "army",
        notable: false,
        playerRelated: involved(siege.besieger, siege.owner),
        combatants: [siege.besieger, siege.owner],
        places: siegePlace(siege),
        impacts: {},
      });
    }
    if (siege.captured) {
      const kind = siege.capital ? ", its capital," : "";
      events.push({
        id: `army-siege-fallen-${fold(siege.city).replace(/[^a-z0-9]+/g, "-")}-${fold(siege.besieger).replace(/[^a-z0-9]+/g, "-")}-${day.replace(/[^0-9a-z]+/gi, "")}`,
        date: clean(siege.capturedDate) || day,
        title: `${siege.city} has fallen to ${siege.besieger}`,
        description: `${siege.armyName || `The army of ${siege.besieger}`} took ${siege.city}${kind} from ${siege.owner} after a siege.${siege.capital ? ` The fall of its capital pushes ${siege.owner} hard toward peace.` : ""} The province is now occupied by ${siege.besieger}.`,
        kind: "military",
        importance: siege.capital ? "major" : "minor",
        source: "army",
        notable: siege.capital === true,
        playerRelated: involved(siege.besieger, siege.owner),
        combatants: [siege.besieger, siege.owner],
        places: siegePlace(siege),
        impacts: {},
      });
    }
  }
  for (const siege of beforeSieges) {
    if (siege.captured || afterBySiege.has(siegeKey(siege))) continue;
    events.push({
      id: `army-siege-lifted-${fold(siege.city).replace(/[^a-z0-9]+/g, "-")}-${fold(siege.besieger).replace(/[^a-z0-9]+/g, "-")}-${day.replace(/[^0-9a-z]+/gi, "")}`,
      date: day,
      title: `The siege of ${siege.city} is broken`,
      description: `The siege of ${siege.city} by ${siege.besieger} is broken: the besieging army was beaten or left, or the war ended.`,
      kind: "military",
      importance: "minor",
      source: "army",
      notable: false,
      playerRelated: involved(siege.besieger, siege.owner),
      combatants: [siege.besieger, siege.owner],
      places: siegePlace(siege),
      impacts: {},
    });
  }

  // Blockades laid or lifted this turn: on the timeline like a siege, so the
  // player sees the war at sea in the story of the turn.
  const beforeBlockades = new Map(normalizeBlockades(before.blockades).map((entry) => [fold(entry.country), entry]));
  const afterBlockades = new Map(normalizeBlockades(after.blockades).map((entry) => [fold(entry.country), entry]));
  for (const [key, blockade] of afterBlockades) {
    if (beforeBlockades.has(key)) continue;
    const by = blockade.by.join(", ") || "its enemies";
    events.push({
      id: `army-blockade-${key.replace(/[^a-z0-9]+/g, "-")}-${day.replace(/[^0-9a-z]+/gi, "")}`,
      date: clean(blockade.since) || day,
      title: `${by} blockades ${blockade.country}`,
      description: `${blockade.country} is blockaded by ${by}: about ${Math.round(blockade.pressure * 100)}% of its sea trade is cut. Its economy suffers, and its armies lose men and draw supplies from a shorter reach while the blockade stands.`,
      kind: "military",
      importance: "major",
      source: "army",
      notable: true,
      playerRelated: involved(blockade.country, ...blockade.by),
      combatants: [blockade.country, ...blockade.by],
      impacts: {},
    });
  }
  for (const [key, blockade] of beforeBlockades) {
    if (afterBlockades.has(key)) continue;
    events.push({
      id: `army-blockade-lifted-${key.replace(/[^a-z0-9]+/g, "-")}-${day.replace(/[^0-9a-z]+/gi, "")}`,
      date: day,
      title: `The blockade of ${blockade.country} is lifted`,
      description: `No fleet closes the coast of ${blockade.country} any more. Its trade and its armies recover.`,
      kind: "military",
      importance: "minor",
      source: "army",
      notable: false,
      playerRelated: involved(blockade.country, ...blockade.by),
      combatants: [blockade.country],
      impacts: {},
    });
  }
  return events;
};

// The forces on the map listed for an AI prompt (promptContext.js forcePosture)
// in the "army" war style: the named armies, owner by owner, the player's first.
// "" in every other style, which lists its own units.
export const armiesPostureText = (world, playerCountry = "", date = "") => {
  if (warfareOf(world, date) !== "army") return "";
  const armies = normalizeArmies(world?.armies).filter((army) => armyMen(army) > 0);
  if (!armies.length) {
    return "This world's wars are fought by named armies. No army is raised yet; the game raises them when a war begins.";
  }
  const player = fold(playerCountry);
  const byOwner = new Map();
  for (const army of armies) {
    const key = fold(army.owner) || "unknown";
    if (!byOwner.has(key)) byOwner.set(key, { owner: clean(army.owner) || "Unknown", armies: [] });
    byOwner.get(key).armies.push(army);
  }
  const owners = [...byOwner.keys()].sort((a, b) => {
    if (a === player) return -1;
    if (b === player) return 1;
    return byOwner.get(b).armies.length - byOwner.get(a).armies.length;
  });
  const listed = owners.map((key) => {
    const { owner, armies: mine } = byOwner.get(key);
    const header = key === player ? `${owner} (your own armies)` : owner;
    const lines = mine.slice(0, 12).map((army) => {
      const where = clean(army.regionName) || "in the field";
      const level = armyLevel(army).name;
      const status = army.status === "routed" ? `, routed (falling back to regroup${clean(army.marchToName) ? ` toward ${clean(army.marchToName)}` : ""}, cannot fight or take ground)` : army.status === "marching" ? ", marching" : "";
      const threshold = armyMen(army);
      const muster = army.authorizedMen > threshold ? `, mustering (${threshold} of ${army.authorizedMen})` : "";
      const order = ORDER_LABELS[army.order] ? `; order: ${ORDER_LABELS[army.order]}` : "";
      const commander = clean(army.commander) ? `; commander ${clean(army.commander)}` : "";
      const goal = clean(army.objective) ? `; goal: ${clean(army.objective)}` : "";
      return `- ${army.name}: ${armyMen(army)} men${muster}, ${level}${status}, at ${where}${commander}${order}${goal}`;
    }).join("\n");
    return `${header}:\n${lines}`;
  }).join("\n");
  const sieges = normalizeArmySieges(world?.armySieges);
  const siegeLines = [
    ...sieges.filter((entry) => !entry.captured).map((entry) => `Siege of ${entry.city} by ${entry.besieger}: ${Math.round(entry.progress)}% (the ${entry.armyName || "besieging army"}).`),
    ...sieges.filter((entry) => entry.captured && entry.capital).map((entry) => `${entry.city}, the capital of ${entry.owner}, has fallen to ${entry.besieger}; ${entry.owner} is pushed hard toward peace.`),
  ];
  return siegeLines.length ? `${listed}\n${siegeLines.join("\n")}` : listed;
};

// The [Armies] block of a time skip's prompt, for the "army" war style: the
// named armies as they stand, so the turn's events tell of them and not of
// armies of their own invention. "" in every other style.
export const armiesPromptBlock = (world, game = {}) => {
  const date = clean(game?.gameDate || game?.startDate);
  if (warfareOf(world, date) !== "army") return "";
  const lines = [
    "[Armies]",
    "This world's wars are fought by named armies. After this answer the game itself moves these armies each turn, fights their battles, lays their sieges, takes and occupies ground and writes the events for all of it: do not move them with unitOps, and do not invent other named armies.",
    "Do not write events that narrate battles, sieges, city captures, blockades or the marching and fighting of these named armies. The game writes those events itself, in its own set form, after this answer. Write the wider story instead: politics, orders and reactions, the home front, other countries and events elsewhere. You may mention one of these armies in that wider story, but never as a battle report.",
    "Each army is exactly where its line below says it is right now. Never write that a named army is stationed, based, training or fighting anywhere else, and never give a named army another place through unitOps (do not move a map unit as a stand-in for it).",
    "An army marked routed has just lost a battle. It is falling back to regroup inside its own country or an ally's, and it does not fight or take ground while routed. When an event tells of a routed army, say that it was routed and is falling back; do not write it as attacking or holding ground.",
    `A routed army falls back to its rally point in its own country or an ally's, rests there ${ARMY_REST_DAYS} days and recovers. An enemy army on the march that catches a routed army fights it again. An army that fought waits ${ARMY_VICTOR_REST_DAYS} days before it can fight again. Nearby armies of either side join a battle (at most two a side). An army within reach of an enemy capital or major city besieges it: the events tell of each siege, and a captured capital pushes its country hard toward peace.`,
  ];
  const limits = armyLimitsFor(world, date);
  lines.push(`The armies of this age: the date is ${date || "the present"}, in the period ${limits.label}. In this period a great power can put at most about ${limits.fieldMost.toLocaleString("en-US")} men in the field at one time, and a country's own people, manpower and land decide what it actually raises: most countries raise far fewer, and a small state may raise only a few thousand even when great powers raise a million. A country whose military figures show real reform (a higher manpower share than usual, a stronger land army, better technology and more military spending) may raise this ceiling by up to half again. Never write a country raising more men in the field than this period allows.`);
  // The men each country at war can still call up, and how many of its losses
  // it may replace this period (runtime/armyManpower.js).
  const manpowerLines = [];
  for (const side of warSidesOf(world).values()) {
    const state = manpowerStateFor(world, side.name, [], date);
    if (!(state.fit > 0)) continue;
    manpowerLines.push(`- ${side.name}: ${state.fit} men fit to fight, ${state.inArmies} in field armies, ${state.reserve} in reserve, ${state.lost} lost and not replaced; it may recover at most ${state.recoveryCap} men this period.`);
  }
  if (manpowerLines.length) {
    lines.push("Manpower: a country's men fit to fight are its people who can serve. Battle losses are lost for good: manpower normally falls and does not come back by itself. Men return only when a real measure replaces them — a recruiting drive, conscription, calling up reservists, a new levy — and the country's military reform sets how many it can replace in one period. When an action or event this period really does this, write the men recovered on that country's polityChanges entry as military: { manpowerRecovered: N }, never more than its recovery cap above, and never without a real measure in the event. A measure that also raises its manpower share carries both: military: { manpower: +X, manpowerRecovered: N }.");
    lines.push(...manpowerLines);
  }
  const armies = normalizeArmies(world?.armies);
  if (!armies.length) {
    lines.push("No army stands yet; the game raises them when a war begins.");
    return lines.join("\n");
  }
  const byOwner = new Map();
  for (const army of armies) {
    const key = fold(army.owner);
    if (!key || armyMen(army) <= 0) continue;
    if (!byOwner.has(key)) byOwner.set(key, { owner: clean(army.owner), armies: [] });
    byOwner.get(key).armies.push(army);
  }
  for (const { owner, armies: mine } of byOwner.values()) {
    const parts = mine.slice(0, 8).map((army) => {
      const where = clean(army.regionName) || "in the field";
      const coords = Number.isFinite(Number(army.lng)) && Number.isFinite(Number(army.lat))
        ? ` (lng ${Number(army.lng).toFixed(2)}, lat ${Number(army.lat).toFixed(2)})`
        : "";
      const level = armyLevel(army).name;
      const status = army.status === "routed" ? `, routed (falling back to regroup${clean(army.marchToName) ? ` toward ${clean(army.marchToName)}` : ""}, cannot fight or take ground)` : "";
      const mustering = army.authorizedMen > armyMen(army) ? `, mustering to ${army.authorizedMen}` : "";
      const attack = army.order === "attack" && clean(army.orderTargetName) ? `, attacking ${clean(army.orderTargetName)}` : "";
      return `${army.name} (${armyMen(army)} men${mustering}, ${level}${status}) at ${where}${coords}${attack}`;
    });
    lines.push(`- ${owner}: ${parts.join("; ")}${mine.length > 8 ? `; and ${mine.length - 8} more` : ""}`);
  }
  const sieges = normalizeArmySieges(world?.armySieges);
  for (const siege of sieges.filter((entry) => !entry.captured)) {
    lines.push(`- Siege of ${siege.city} by ${siege.besieger}: ${Math.round(siege.progress)}% (the ${siege.armyName || "besieging army"}).`);
  }
  for (const siege of sieges.filter((entry) => entry.captured && entry.capital)) {
    lines.push(`- ${siege.city}, the capital of ${siege.owner}, has fallen to ${siege.besieger}: ${siege.owner} is pushed hard toward peace.`);
  }
  for (const blockade of normalizeBlockades(world?.blockades)) {
    lines.push(`- ${blockade.country} is blockaded by ${blockade.by.join(", ") || "its enemies"}: about ${Math.round(blockade.pressure * 100)}% of its sea trade is cut (day ${blockade.days} of the blockade); its armies lose men and its economy suffers. Do not invent or lift blockades yourself.`);
  }
  return lines.join("\n");
};
