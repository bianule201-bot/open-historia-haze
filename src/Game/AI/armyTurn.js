/*! Open Historia — the "army" war style's turn: raise, march, meet and fight © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Runs once per time skip, after the turn's world is otherwise settled, and
// only where the war style is "army" (warSettings.js warfareOf). It does three
// things the rest of the game never asks the model for:
//
//   raise   every country at war gets armies of its own, formed from what its
//           military figures and people allow (militaryPower.js militaryProfile:
//           the men it can mobilise, their quality). A country with no army
//           raises its first ones at once; after that it reinforces up to what
//           its strength allows, one army a turn;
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

import { diffGameDays } from "../../runtime/gameDates.js";
import { nearestLandPoint } from "../../runtime/armyLand.js";
import { militaryProfile, peopleFor } from "../../runtime/militaryPower.js";
import { resolveStockCountryCode } from "../../runtime/polityIdentity.js";
import { warfareOf } from "../../runtime/warSettings.js";
import {
  COMMANDER_NAMES,
  MAX_ARMY_BATTLES,
  ORDER_LABELS,
  MUSTER_START_SHARE,
  applyBattleToArmy,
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
  resolveBattle,
} from "../../runtime/armies.js";

const ARMY_MARCH_KM_PER_DAY = 35;
// How far ahead of a falling-back army its arrow points, past this turn's step.
const ARMY_RETREAT_ARROW_KM = 300;
export const ARMY_MEETING_KM = 180;
// An army that ends its move in an enemy province occupies it at once, unless
// an enemy army strong enough (ARMY_CONTEST_SHARE of its strength) stands
// within ARMY_CONTEST_KM to defend the province.
const ARMY_CONTEST_KM = 450;
const ARMY_CONTEST_SHARE = 0.5;
const ARMY_MEN_MOST = 90000;
const ARMIES_PER_COUNTRY_MOST = 5;

// How many men a country can put in the field (its field armies together), by
// realistic limits rather than the paper strength of its whole army:
//   people     at most ARMY_FIELD_PEOPLE_SHARE of its people (2 in every 1000)
//              serve in the field armies at one time;
//   manpower   at most ARMY_FIELD_OF_MANPOWER of the men its military figures
//              say it can put under arms (militaryProfile.base): most of an
//              army's people stay behind as depots, training and home guard;
//   the whole field force never passes ARMY_FIELD_MEN_MOST (300,000 men).
// The smaller of the first two is the limit; a country nobody rated or counted
// gets FIELD_MEN_FALLBACK men.
export const ARMY_FIELD_PEOPLE_SHARE = 0.002;
const ARMY_FIELD_OF_MANPOWER = 0.15;
export const ARMY_FIELD_MEN_MOST = 300000;
const ARMY_FIELD_MEN_LEAST = 1000;
const FIELD_MEN_FALLBACK = 12000;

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

// Every country at war, by its exact name, with the countries it fights.
// { sides: Map(country -> { enemies: Set(folded names), enemyNames: Map(folded -> exact name) }) }
export const warSidesOf = (world) => {
  const sides = new Map();
  const add = (country, enemies) => {
    const name = clean(country);
    if (!name) return;
    const key = fold(name);
    if (!sides.has(key)) sides.set(key, { name, enemies: new Set(), enemyNames: new Map() });
    const entry = sides.get(key);
    for (const enemy of enemies) {
      const other = clean(enemy);
      if (!other || fold(other) === key) continue;
      entry.enemies.add(fold(other));
      entry.enemyNames.set(fold(other), other);
    }
  };
  for (const war of list(world?.wars)) {
    if (fold(war?.status || "active") !== "active") continue;
    const a = list(war?.sideA).map(clean).filter(Boolean);
    const b = list(war?.sideB).map(clean).filter(Boolean);
    for (const member of a) add(member, b);
    for (const member of b) add(member, a);
  }
  return sides;
};

// Where a country's armies stand: a region it owns in the catalog handed in
// (`places`), else its own unit, else its own structure. null when none is known.
export const homeOf = (world, country, places = []) => {
  const key = fold(country);
  if (!key) return null;
  const catalog = list(places).filter((entry) => latLngOf(entry));
  if (catalog.length) {
    const overrides = world?.regionOwnershipOverrides && typeof world.regionOwnershipOverrides === "object" ? world.regionOwnershipOverrides : {};
    const ownedIds = new Set(Object.entries(overrides).filter(([, owner]) => fold(owner) === key).map(([id]) => clean(id)));
    // The country's own land first (its regions name it as their country), so
    // an overseas territory listed first in the overrides does not count as
    // home: France's armies should form in France, not in New Caledonia.
    const own = catalog.filter((entry) => fold(entry.country) === key || fold(entry.countryCode) === key);
    const held = own.length ? own : catalog.filter((entry) => ownedIds.has(clean(entry.id)));
    if (held.length) {
      // Its main land: the regions whose country code is the country's own
      // (France's are FRA, while Mayotte, Réunion and New Caledonia carry their
      // own codes), so an overseas territory never stands in for the homeland.
      const code = fold(resolveStockCountryCode(country));
      const main = code ? held.filter((entry) => fold(entry.countryCode) === code) : [];
      const land = main.length ? main : held;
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

// The men a country at war can put in the field, from its people and its
// military figures (militaryProfile.js), within the realistic limits above.
// Never more than ARMY_MEN_MOST is spent on one army; the whole field force is
// capped at ARMY_FIELD_MEN_MOST per country so a great power does not fill the
// map.
export const fieldForceFor = (world, country) => {
  const profile = militaryProfile(world, country);
  const base = Number(profile?.base);
  const people = Number(peopleFor(world, country)) || 0;
  const figures = profile?.figures ?? {};
  const byPeople = people > 0 ? people * ARMY_FIELD_PEOPLE_SHARE : 0;
  const byManpower = Number.isFinite(base) && base > 0 ? base * 1000 * ARMY_FIELD_OF_MANPOWER : 0;
  const limits = [byPeople, byManpower].filter((value) => value > 0);
  const men = limits.length
    ? Math.min(ARMY_FIELD_MEN_MOST, Math.max(ARMY_FIELD_MEN_LEAST, Math.min(...limits)))
    : FIELD_MEN_FALLBACK;
  return {
    men: Math.round(men),
    quality: clamp(Math.round(Number(figures.quality ?? 50) || 50), 0, 100),
    power: Number.isFinite(Number(profile?.power)) ? Number(profile.power) : null,
  };
};

// The divisions a body of `men` is made of: mostly foot, with horse and guns,
// as a 19th-century field army was; small armies keep at least one of each that
// has men.
export const divisionsFor = (men) => {
  const total = Math.max(0, Math.round(Number(men) || 0));
  const infantry = Math.round(total * 0.65);
  const cavalry = Math.round(total * 0.12);
  const artillery = Math.max(0, total - infantry - cavalry);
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
export const runArmyTurn = (world, { fromDate = "", toDate = "", places = [], rng = Math.random, landGrid = null } = {}) => {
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
  // follow; an army already at full strength is left as it is.
  armies = armies.map((army) => musterArmy(army, days));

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
  const holdProvince = ({ regionId, regionName, occupier, previousOwner, army, lng, lat }) => {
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
      since: toDate,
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
  if (sides.size) {
    for (const [key, side] of sides) {
      const force = fieldForceFor(world, side.name);
      const mine = armies.filter((army) => fold(army.owner) === key);
      const have = mine.reduce((sum, army) => sum + armyMen(army), 0);
      const wantedCount = clamp(Math.round(force.men / 45000) || 1, 1, ARMIES_PER_COUNTRY_MOST);
      const home = homeOf(world, side.name, places);
      if (!home) continue;
      // A country with no army raises its first ones at once; one already
      // fighting reinforces up to what its strength allows, one army a turn.
      const wantNew = mine.length === 0
        ? wantedCount
        : (mine.length < wantedCount && have < force.men * 0.8 ? 1 : 0);
      for (let index = 0; index < wantNew; index += 1) {
        const menEach = Math.max(2000, Math.min(ARMY_MEN_MOST, Math.round(force.men / wantedCount)));
        const spread = mine.length === 0 ? index : mine.length;
        // Fan the first armies out a little around their home, so the blocks do
        // not sit exactly one on another; the rng keeps a test still.
        const angle = (spread * 2.4) + random() * 0.6;
        const fan = {
          lng: clamp(home.lng + Math.cos(angle) * 0.6, -180, 180),
          lat: clamp(home.lat + Math.sin(angle) * 0.45, -90, 90),
        };
        const spot = onLand(fan);
        const lng = spot.lng;
        const lat = spot.lat;
        const near = nearestPlace(places, spot);
        const commander = COMMANDER_NAMES[Math.floor(random() * COMMANDER_NAMES.length) % COMMANDER_NAMES.length];
        // A new army musters: it is raised at MUSTER_START_SHARE of its full
        // strength and fills up in the turns that follow (musterArmy).
        const draft = divisionsFor(menEach).map((division) => ({
          ...division,
          men: Math.max(1, Math.round(division.men * MUSTER_START_SHARE)),
        }));
        const army = createArmy(armies, {
          owner: side.name,
          commander,
          objective: objectiveFor(side, near ?? home, side.enemyNames),
          lng,
          lat,
          regionId: near?.regionId || home.regionId,
          regionName: near?.regionName || home.regionName,
          divisions: draft,
          authorizedMen: menEach,
          quality: force.quality,
          created: toDate,
        });
        if (army) armies.push(army);
      }
    }
  }

  // ---- march ----------------------------------------------------------------------------
  const stepKm = ARMY_MARCH_KM_PER_DAY * days;
  const atWar = (army) => sides.get(fold(army.owner)) ?? null;

  armies = armies.map((army) => {
    const side = atWar(army);
    if (!side) return army;
    const myPoint = { lng: army.lng, lat: army.lat };
    // Enemy armies in the field against this one.
    const enemies = armies.filter((other) => (
      other.id !== army.id && side.enemies.has(fold(other.owner))
    ));
    // A routed or retreating army falls back away from the enemy armies, even
    // with a hold or dig order. It falls back only on its own country's land
    // and that of its allies; the rest of the land is no refuge. Its arrow
    // points to the ground it falls back to, and the block moves toward it this
    // turn and the turns after.
    if (army.status === "routed" || army.order === "retreat") {
      if (!enemies.length) {
        return { ...army, marchTo: null, status: army.status === "routed" ? "routed" : "ready" };
      }
      const allowed = retreatCountriesOf(world, army.owner);
      const countryAt = (point) => {
        const near = nearestPlace(places, point);
        if (!near) return "";
        return clean(ownership[clean(near.regionId)]) || near.country;
      };
      const inside = (point) => {
        if (!list(places).length) return true;
        const country = countryAt(point);
        return !country || allowed.has(fold(country));
      };
      // The nearest place of its own or an allied country: when no safe land
      // is within reach (an army cut off across the sea), it heads home there.
      const nearestAllowedPlace = () => {
        if (!list(places).some((entry) => latLngOf(entry))) return null;
        let best = null;
        let bestDistance = Infinity;
        for (const entry of list(places)) {
          const at = latLngOf(entry);
          if (!at) continue;
          const country = clean(ownership[clean(entry.id)]) || clean(entry.country);
          if (!country || !allowed.has(fold(country))) continue;
          const distance = distanceKm(myPoint, at);
          if (distance < bestDistance) {
            best = { ...at, regionId: clean(entry.id), regionName: clean(entry.name) };
            bestDistance = distance;
          }
        }
        return best;
      };
      let destination = confinedRetreatPoint(myPoint, enemies, stepKm + ARMY_RETREAT_ARROW_KM, { inside, land: onLand });
      if (!destination) {
        // No safe land in reach: fall back on the nearest place of the
        // country or its allies, else the country's own home.
        const nearest = nearestAllowedPlace();
        if (nearest) destination = onLand({ lng: nearest.lng, lat: nearest.lat });
      }
      if (!destination) {
        const home = homeOf(world, army.owner, places);
        if (home) destination = onLand({ lng: home.lng, lat: home.lat });
      }
      if (!destination) destination = onLand(retreatPoint(myPoint, enemies, stepKm + ARMY_RETREAT_ARROW_KM));
      const moved = onLand(moveToward(myPoint, destination, stepKm));
      const at = nearestPlace(places, moved);
      const to = nearestPlace(places, destination);
      return {
        ...army,
        lng: moved.lng,
        lat: moved.lat,
        ...(at ? { regionId: at.regionId, regionName: at.regionName } : {}),
        marchTo: destination,
        marchToName: clean(to?.regionName),
        status: army.status === "routed" ? "routed" : "marching",
      };
    }
    // A standing or dug-in army keeps its ground.
    if (army.order === "hold" || army.order === "dig") {
      return { ...army, marchTo: null, status: army.status === "marching" ? "ready" : army.status };
    }
    let target = null;
    let best = Infinity;
    // A player's order comes first: advance to the chosen spot, or attack the
    // chosen enemy army. Without one, the army seeks the nearest enemy.
    if (army.order === "advance" && army.orderTarget) {
      const goal = army.orderTarget;
      if (distanceKm(myPoint, goal) <= stepKm) {
        const arrived = onLand({ lng: goal.lng, lat: goal.lat });
        return {
          ...army,
          lng: arrived.lng,
          lat: arrived.lat,
          marchTo: null,
          status: army.status === "routed" ? "routed" : "ready",
          order: "hold",
          orderTarget: null,
          orderReply: "We have reached the ground and hold here.",
        };
      }
      target = { lng: goal.lng, lat: goal.lat };
    } else if (army.order === "attack" && army.orderTargetArmyId) {
      const wanted = armies.find((other) => other.id === army.orderTargetArmyId && side.enemies.has(fold(other.owner)));
      if (wanted) target = { lng: wanted.lng, lat: wanted.lat };
    }
    if (!target) {
      for (const other of armies) {
        if (other.id === army.id) continue;
        if (!side.enemies.has(fold(other.owner))) continue;
        const distance = distanceKm(myPoint, { lng: other.lng, lat: other.lat });
        if (distance < best) {
          best = distance;
          target = { lng: other.lng, lat: other.lat };
        }
      }
    }
    if (!target) {
      // No enemy army in the field: march on the nearest enemy home.
      for (const enemyKey of side.enemies) {
        const home = homeOf(world, side.enemyNames.get(enemyKey) ?? enemyKey, places);
        if (!home) continue;
        const distance = distanceKm(myPoint, home);
        if (distance < best) {
          best = distance;
          target = { lng: home.lng, lat: home.lat };
        }
      }
    }
    if (!target) return army;
    const moved = onLand(moveToward(myPoint, target, stepKm));
    const place = nearestPlace(places, moved);
    return {
      ...army,
      lng: moved.lng,
      lat: moved.lat,
      marchTo: { lng: target.lng, lat: target.lat },
      status: army.status === "routed" ? "routed" : "marching",
      // The army stands in the nearest named region; its card says where it is.
      ...(place ? { regionId: place.regionId, regionName: place.regionName } : {}),
    };
  });

  // ---- fight ----------------------------------------------------------------------------
  const battles = fixedBattles;
  const takenIds = new Set(battles.map((battle) => battle.id));
  const fought = new Set();
  const fallen = new Set();
  const byId = new Map(armies.map((army) => [army.id, army]));

  // Fights one battle between `army` (attacker) and `enemy` (defender).
  const fightPair = (army, enemy) => {
    fought.add(army.id);
    fought.add(enemy.id);
    const midpoint = onLand({ lng: (army.lng + enemy.lng) / 2, lat: (army.lat + enemy.lat) / 2 });
    const place = nearestPlace(places, midpoint);
    const regionName = place?.regionName || army.regionName || enemy.regionName || "";
    const regionId = place?.regionId || army.regionId || enemy.regionId || "";
    // The battle is named after the place where it was fought; whose ground it
    // is decides whether the defender truly fights on its own ground.
    const groundOwner = clean(ownership[regionId]) || clean(place?.country) || "";
    const battle = resolveBattle({
      attacker: army,
      defender: enemy,
      regionName,
      regionId,
      lng: midpoint.lng,
      lat: midpoint.lat,
      date: toDate,
      // A later battle in the same region gets a random unused name, not the
      // region's name a second time.
      takenNames: battles.map((entry) => entry?.name).filter(Boolean),
      // A dug-in defender holds a stronger position.
      bonus: { defender: enemy.order === "dig" ? 1.35 : 1.15 },
      ground: {
        owner: groundOwner,
        attackerOwnGround: Boolean(groundOwner) && fold(groundOwner) === fold(army.owner),
        defenderOwnGround: Boolean(groundOwner) && fold(groundOwner) === fold(enemy.owner),
      },
      rng: random,
    });
    if (!battle) return;
    let id = battle.id;
    let suffix = 2;
    while (takenIds.has(id)) id = `${battle.id}-${suffix++}`;
    takenIds.add(id);
    battle.id = id;
    battles.push(battle);

    // The winner's army occupies the ground where it won, until peace at the
    // earliest. The region must be held by the loser (or already by the loser's
    // occupation); taking it back restores it to its lawful owner.
    const winnerArmy = battle.winner === "attacker" ? army : enemy;
    const loserArmy = battle.winner === "attacker" ? enemy : army;
    const occRegionId = clean(battle.location?.regionId) || clean(place?.regionId) || clean(loserArmy.regionId);
    const occRegionName = clean(battle.location?.regionName) || clean(place?.regionName) || clean(loserArmy.regionName);
    if (occRegionId && clean(winnerArmy.owner) && clean(loserArmy.owner) && fold(winnerArmy.owner) !== fold(loserArmy.owner)) {
      const currentOwner = clean(ownership[occRegionId]);
      const existing = occupations.find((occupation) => occupation.regionId === occRegionId);
      const heldByLoser = fold(currentOwner) === fold(loserArmy.owner)
        || Boolean(existing && fold(existing.occupier) === fold(loserArmy.owner));
      if (heldByLoser) {
        if (existing && fold(existing.previousOwner) === fold(winnerArmy.owner)) {
          ownership[occRegionId] = winnerArmy.owner;
          delete sovereignty[occRegionId];
          removeClaimant(occRegionId, existing.previousOwner);
          occupations = occupations.filter((occupation) => occupation.regionId !== occRegionId);
          landChanged = true;
        } else {
          holdProvince({
            regionId: occRegionId,
            regionName: occRegionName,
            occupier: winnerArmy.owner,
            previousOwner: existing?.previousOwner || currentOwner || loserArmy.owner,
            army: winnerArmy,
            lng: midpoint.lng,
            lat: midpoint.lat,
          });
        }
      }
    }

    const attackerAfter = applyBattleToArmy(army, battle, "attacker");
    const defenderAfter = applyBattleToArmy(enemy, battle, "defender");
    const winnerAfter = battle.winner === "attacker" ? attackerAfter : defenderAfter;
    // The winner holds the field where the armies met.
    for (const [beforeArmy, afterArmy] of [[army, attackerAfter], [enemy, defenderAfter]]) {
      if (!afterArmy) {
        fallen.add(beforeArmy.id);
        byId.delete(beforeArmy.id);
        continue;
      }
      const isWinner = afterArmy === winnerAfter;
      const ownSide = atWar(beforeArmy) ?? atWar(army) ?? atWar(enemy);
      byId.set(beforeArmy.id, {
        ...afterArmy,
        marchTo: null,
        ...(isWinner
          ? {
            lng: midpoint.lng,
            lat: midpoint.lat,
            regionId: place?.regionId || beforeArmy.regionId,
            regionName: place?.regionName || beforeArmy.regionName,
          }
          : {
            // A beaten army loses its orders and falls back to reform.
            order: "",
            orderTarget: null,
            orderTargetArmyId: "",
            orderTargetName: "",
            orderReply: "We were beaten. The army falls back to reform.",
          }),
        ...(ownSide ? { objective: objectiveFor(ownSide, null, ownSide.enemyNames) } : {}),
      });
    }
  };

  // A player's attack order goes first: the ordered army attacks the enemy it
  // was sent against, when that enemy is in reach of it. Another enemy army
  // that happens to stand nearer does not take its place.
  for (const army of armies) {
    if (fought.has(army.id) || fallen.has(army.id)) continue;
    if (army.order !== "attack" || !army.orderTargetArmyId) continue;
    const side = atWar(army);
    if (!side) continue;
    const enemy = armies.find((other) => (
      other.id !== army.id
      && other.id === army.orderTargetArmyId
      && !fought.has(other.id)
      && !fallen.has(other.id)
      && side.enemies.has(fold(other.owner))
    ));
    if (!enemy) continue;
    if (distanceKm({ lng: army.lng, lat: army.lat }, { lng: enemy.lng, lat: enemy.lat }) > ARMY_MEETING_KM) continue;
    fightPair(army, enemy);
  }

  // Then any other enemy armies that met on the same ground. A routed army is
  // falling back and is not drawn into another fight.
  for (const army of armies) {
    if (fought.has(army.id) || fallen.has(army.id)) continue;
    if (army.status === "routed") continue;
    const side = atWar(army);
    if (!side) continue;
    const myPoint = { lng: army.lng, lat: army.lat };
    let enemy = null;
    let best = Infinity;
    for (const other of armies) {
      if (other.id === army.id || fought.has(other.id) || fallen.has(other.id)) continue;
      if (other.status === "routed") continue;
      if (!side.enemies.has(fold(other.owner))) continue;
      const distance = distanceKm(myPoint, { lng: other.lng, lat: other.lat });
      if (distance <= ARMY_MEETING_KM && distance < best) {
        best = distance;
        enemy = other;
      }
    }
    if (!enemy) continue;
    fightPair(army, enemy);
  }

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
  return {
    ...world,
    armies: surviving,
    armyBattles: battles.slice(-MAX_ARMY_BATTLES),
    ...(landChanged ? { regionOwnershipOverrides: ownership, regionSovereigntyOverrides: sovereignty, regionClaimants: claimants } : {}),
    ...(occupations.length || (world.armyOccupations || []).length ? { armyOccupations: occupations } : {}),
  };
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
  const previousArmyIds = new Set(normalizeArmies(before.armies).map((army) => army.id));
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
    events.push({
      id: `army-${battle.id}`,
      date: clean(battle.date) || day,
      title: `${battle.name}: ${winner.country} wins`,
      description: `${opening}${outcome}${story}${routed}${lineFor(placeName, clean(where.regionId))}`,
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
      date: day || occupation.since,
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

  // A routed army falling back to regroup: said on the timeline so the turns
  // and the player know it is retreating and where to.
  const beforeById = new Map(normalizeArmies(before.armies).map((army) => [army.id, army]));
  for (const army of normalizeArmies(after.armies)) {
    if (army.status !== "routed") continue;
    const was = beforeById.get(army.id);
    if (was && was.status !== "routed") continue; // just routed: the battle event says so
    const moved = !was || distanceKm({ lng: was.lng, lat: was.lat }, { lng: army.lng, lat: army.lat }) > 0.5;
    if (!moved && was?.regionId === army.regionId) continue;
    const toward = clean(army.marchToName) ? ` toward ${clean(army.marchToName)}` : "";
    events.push({
      id: `army-routed-${army.id}-${day.replace(/[^0-9a-z]+/gi, "")}`,
      date: day,
      title: `${army.name} falls back`,
      description: `The ${army.name} of ${army.owner} is routed and falls back${toward} to regroup. It does not fight or take ground until it recovers.`,
      kind: "military",
      importance: "minor",
      source: "army",
      notable: false,
      playerRelated: involved(army.owner),
      combatants: [army.owner],
      places: regionPlace(army.regionId, army.regionName, army.lng, army.lat),
      impacts: {},
    });
  }

  const raised = new Map();
  for (const army of normalizeArmies(after.armies)) {
    if (previousArmyIds.has(army.id)) continue;
    const key = fold(army.owner);
    if (!key) continue;
    if (!raised.has(key)) raised.set(key, { owner: clean(army.owner), names: [], men: 0, full: 0 });
    const entry = raised.get(key);
    entry.names.push(army.name);
    entry.men += armyMen(army);
    entry.full += Math.max(armyMen(army), army.authorizedMen || 0);
  }
  for (const entry of raised.values()) {
    events.push({
      id: `army-raised-${fold(entry.owner).replace(/[^a-z0-9]+/g, "-")}-${day.replace(/[^0-9a-z]+/gi, "")}`,
      date: day,
      title: `${entry.owner} raises ${entry.names.join(", ")}`,
      description: `${entry.names.length === 1 ? "A new army forms" : `${entry.names.length} new armies form`} for ${entry.owner}, with ${entry.men} men now${entry.full > entry.men ? `; it musters toward a full strength of ${entry.full} men` : ` in all`}.`,
      kind: "military",
      importance: "minor",
      source: "army",
      notable: false,
      playerRelated: involved(entry.owner),
      combatants: [entry.owner],
      impacts: {},
    });
  }

  // Armies disbanded after their country's wars ended (demobilisation).
  const afterArmyIds = new Set(normalizeArmies(after.armies).map((army) => army.id));
  const sidesAfter = warSidesOf(after);
  const disbanded = new Map();
  for (const army of normalizeArmies(before.armies)) {
    if (afterArmyIds.has(army.id)) continue;
    const key = fold(army.owner);
    if (!key || sidesAfter.has(key)) continue;
    if (!disbanded.has(key)) disbanded.set(key, { owner: clean(army.owner), names: [] });
    disbanded.get(key).names.push(army.name);
  }
  for (const entry of disbanded.values()) {
    events.push({
      id: `army-disbanded-${fold(entry.owner).replace(/[^a-z0-9]+/g, "-")}-${day.replace(/[^0-9a-z]+/gi, "")}`,
      date: day,
      title: `${entry.owner} disbands its armies`,
      description: `With no war left to fight, ${entry.owner} sends its field armies home: ${entry.names.join(", ")}.`,
      kind: "military",
      importance: "minor",
      source: "army",
      notable: false,
      playerRelated: involved(entry.owner),
      combatants: [entry.owner],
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
  return owners.map((key) => {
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
};

// The [Armies] block of a time skip's prompt, for the "army" war style: the
// named armies as they stand, so the turn's events tell of them and not of
// armies of their own invention. "" in every other style.
export const armiesPromptBlock = (world, game = {}) => {
  const date = clean(game?.gameDate || game?.startDate);
  if (warfareOf(world, date) !== "army") return "";
  const lines = [
    "[Armies]",
    "This world's wars are fought by named armies. After this answer the game itself moves these armies each turn, fights their battles and marks the ground they occupy: do not move them with unitOps, and do not invent other named armies. Name these armies in your events when they march or fight.",
    "Each army is exactly where its line below says it is right now. Never write that a named army is stationed, based, training or fighting anywhere else, and never give a named army another place through unitOps (do not move a map unit as a stand-in for it).",
    "An army marked routed has just lost a battle. It is falling back to regroup inside its own country or an ally's, and it does not fight or take ground while routed. When an event tells of a routed army, say that it was routed and is falling back; do not write it as attacking or holding ground.",
  ];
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
  return lines.join("\n");
};
