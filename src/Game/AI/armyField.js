/*! Open Historia — the named armies' field: day-by-day march, fight, rest and siege © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The field part of the "army" war style's turn (Game/AI/armyTurn.js). The
// period is followed day by day, so a fast army can cut off a slower enemy, a
// siege can be relieved and a routed army can be caught:
//
//   march   each army moves one day's march (Game/AI/armyTurn.js
//           ARMY_MARCH_KM_PER_DAY) toward the enemy. A player's advance order
//           follows its waypoints (army.route) in turn. The staff spreads a
//           side's armies across the front, one target each: relief of a
//           besieged city first; then an army that is strong enough attacks
//           the nearest enemy army no other friendly army has claimed; most
//           armies take enemy provinces instead, each a different one, and
//           move on to the next once one is taken; only one army for each
//           enemy capital marches on that capital.
//   fight   enemies within reach (meetingKm) fight a battle
//           (runtime/armies.js resolveBattle). Nearby friendly armies of
//           either side (within ARMY_REINFORCE_KM, at most
//           ARMY_REINFORCEMENTS_MOST a side) join the battle and take the same
//           share of loss. A beaten army is routed; it is destroyed when no
//           man is left or battleDestroysArmy says so. A routed army never
//           starts a fight, but an enemy army on the march that catches one
//           fights it again. Armies that fought wait: a winner needs
//           ARMY_VICTOR_REST_DAYS days before it can fight again. Each army
//           fights at most once a day, and a skip fights at most
//           battleCapForDays(days) battles (more meetings stand off).
//   rest    a routed army falls back to its rally point: the nearest place of
//           its own country or an ally's in the direction away from the enemy
//           (and never on toward the enemy). It rests there ARMY_REST_DAYS
//           days, getting men back each day (recoverArmy), then it is ready.
//   siege   a standing army within ARMY_SIEGE_KM of an enemy capital or major
//           city besieges it (world.armySieges). The siege gains
//           siegeProgressPerDay each day; at 100 the city falls, its province
//           is occupied and, for a capital, its country's war weariness rises
//           (ARMY_CAPITAL_WEARINESS). A siege ends only when the besieger
//           leaves, is routed or destroyed, or makes peace: a relieving army
//           must beat the besieger in battle to raise the siege.
//
// The turn keeps a small timeline of where the armies, sieges and occupied
// provinces stood on chosen days (runtime/armyTimeline.js), so the map can
// move with the turn's events.
//
// Pure apart from the ownership changes it makes through the helpers handed
// in (holdProvince, dropOccupation, occupationOf). Loads under plain Node.

import { addGameDays, diffGameDays } from "../../runtime/gameDates.js";
import {
  ARMY_CAPITAL_WEARINESS,
  ARMY_MAJOR_CITY_POP,
  ARMY_REINFORCE_KM,
  ARMY_REINFORCEMENTS_MOST,
  ARMY_REST_DAYS,
  ARMY_ROUTED_PENALTY,
  ARMY_SIEGE_KM,
  ARMY_SIEGE_PROGRESS_PER_DAY,
  ARMY_VICTOR_REST_DAYS,
  applyBattleToArmy,
  applySharedLossToArmy,
  armyMen,
  armyStrength,
  battleDestroysArmy,
  normalizeArmySiege,
  normalizeArmySieges,
  recoverArmy,
  resolveBattle,
} from "../../runtime/armies.js";
import { normalizeWarWeariness, wearinessOf } from "../../runtime/warWeariness.js";
import { accessCountriesOf, makeCountryLookup, routeWithAccess, segmentAllowed } from "../../runtime/armyAccess.js";
import { ARMY_FRONT_ARRIVED_KM, ARMY_FRONT_SUPPORT_KM, frontForArmy, frontLeadOf, frontNeedsCatchUp, normalizeArmyFronts } from "../../runtime/armyFronts.js";
import {
  ARMY_BLOCKADE_ATTRITION_SHARE,
  ARMY_BLOCKADE_WEARINESS_PER_DAY,
  ARMY_OUT_OF_SUPPLY_SHARE,
  ARMY_SEA_KM_PER_DAY,
  ARMY_SEA_LOSS_SHARE,
  ARMY_SEA_TURNBACK_RATIO,
  crossesOpenWater,
  isCoastal,
} from "../../runtime/armyManoeuvre.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => clean(value).toLowerCase();
const list = (value) => (Array.isArray(value) ? value : []);
const clamp = (value, least, most) => Math.min(most, Math.max(least, value));

// The most battles one skip fights, from its length. A ceiling, not a plan:
// battles happen only when armies really meet, and a longer skip leaves room
// for the rest of the world's events. Past the cap, meeting armies stand off.
export const battleCapForDays = (days, armies = 0) => {
  const span = Number(days) || 0;
  let base;
  if (span <= 7) base = 1;
  else if (span <= 30) base = 3;
  else if (span <= 90) base = 6;
  else if (span <= 180) base = 8;
  else base = 10;
  // More armies in the field means more meetings: every eight field armies
  // adds room for one more battle.
  const extra = Math.floor(Math.max(0, Number(armies) || 0) / 8);
  return base + extra;
};

// How far ahead of a falling-back army its rally point is looked for, past one
// day's march.
const ARMY_RALLY_LOOK_KM = 300;
// A staff army only goes for an enemy field army when its strength is at least
// this share of the enemy's; a weaker army seeks provinces instead.
const ARMY_ENGAGE_SHARE = 0.9;
// How near an allied army must be to join a battle: allies fight for each other
// over a wider distance than a country's own armies.
export const ARMY_ALLY_REINFORCE_KM = 240;
// How far around a target the enemy armies that could defend it are counted
// (the same reach as AI/armyTurn.js ARMY_CONTEST_KM).
const ARMY_CONTEST_KM = 450;

// How fast a siege goes for `army` in one day: a plain siege takes 40 days
// (ARMY_SIEGE_PROGRESS_PER_DAY). Guns help: catapults and bombards before 1500
// help a little (x1.25), cannons and later guns from 1500 help much more
// (x1.75). An army with no artillery (or armour) has no guns.
export const siegeProgressPerDay = (army, { gunpowder = true } = {}) => {
  const hasGuns = list(army?.divisions).some((division) => (division?.type === "artillery" || division?.type === "armor") && Number(division.men) > 0);
  if (!hasGuns) return ARMY_SIEGE_PROGRESS_PER_DAY;
  return ARMY_SIEGE_PROGRESS_PER_DAY * (gunpowder ? 1.75 : 1.25);
};

export const runArmyField = ({
  world,
  places = [],
  cities = [],
  fromDate = "",
  toDate = "",
  days = 1,
  random = Math.random,
  onLand = (point) => point,
  sides,
  limits,
  ownership = {},
  sovereignty = {},
  holdProvince,
  dropOccupation,
  occupationOf,
  occupationsNow = () => [],
  objectiveAfter = (army) => army.objective,
  onManpowerLost = null,
  battles: previousBattles = [],
  armies: starting = [],
  eventDates = [],
  objectives = [],
  tools = {},
} = {}) => {
  const {
    distanceKm, moveToward, retreatPoint, confinedRetreatPoint, nearestPlace, homeOf, retreatCountriesOf,
    meetingKm = 60, grid = null, inSupply = () => true, ownSeaPower = () => 0, enemySeaPower = () => 0,
    blockadeShortage = () => 0,
  } = tools;
  const shortageOf = (country) => Math.min(1, Math.max(0, Number(blockadeShortage(country)) || 0));
  const atWar = (army) => sides.get(fold(army.owner)) ?? null;
  // A country's battle losses are reported to the manpower ledger
  // (Game/AI/armyTurn.js -> runtime/armyManpower.js): they are lost for good.
  const loseMen = (country, men) => {
    if (typeof onManpowerLost !== "function") return;
    const name = clean(country);
    const value = Math.max(0, Math.round(Number(men) || 0));
    if (name && value > 0) onManpowerLost(name, value);
  };
  const armies = list(starting).filter(Boolean);
  const byId = new Map(armies.map((army) => [army.id, army]));
  const battles = list(previousBattles);
  const takenIds = new Set(battles.map((battle) => battle.id));
  const fought = new Set();
  const fallen = new Set();
  const stepDay = Number(tools.stepKm) > 0 ? tools.stepKm : 35;
  const gunpowder = clean(limits?.id) !== "before-1500";
  const battlesBefore = previousBattles.length;
  const mostBattles = battleCapForDays(days, armies.length);
  // Battles are spaced through the skip instead of spent on its first days:
  // one battle a day at most, and at least `gapDays` between two battles.
  const gapDays = Math.max(1, Math.floor(days / Math.max(1, mostBattles)));
  let lastBattleDay = -1;
  const startDate = clean(fromDate);
  // The date the day ending at index `day` has: day 0 is the first day after
  // the skip began (fromDate + 1).
  const dayDate = (day) => (startDate ? addGameDays(startDate, day + 1) : toDate) || toDate;
  // Day index from which an army may fight again: a winner waits
  // ARMY_VICTOR_REST_DAYS days after its last battle (a routed army rests at
  // its rally point and never starts a fight anyway).
  const availableFrom = new Map();
  if (startDate) {
    for (const army of starting) {
      const last = clean(army?.lastBattleDate);
      if (!last) continue;
      const ready = addGameDays(last, ARMY_VICTOR_REST_DAYS);
      const gap = ready ? diffGameDays(startDate, ready) : null;
      if (Number.isFinite(gap) && gap > 1) availableFrom.set(army.id, gap - 1);
    }
  }
  const canFight = (army, day) => {
    if (!army || fallen.has(army.id) || army.status === "routed") return false;
    const from = availableFrom.get(army.id);
    return from === undefined || day >= from;
  };
  // The days whose frame the timeline keeps: the dates of the turn's own
  // events, evenly spread days, and any day where something happened.
  const timelineDays = new Set();
  const stride = Math.max(1, Math.ceil(days / 24));
  if (startDate) {
    for (const date of list(eventDates)) {
      const offset = diffGameDays(startDate, clean(date));
      if (Number.isFinite(offset) && offset >= 1 && offset <= days) timelineDays.add(offset - 1);
    }
  }
  const frames = [];
  const compactArmy = (army) => ({
    id: army.id,
    name: army.name,
    owner: army.owner,
    lng: army.lng,
    lat: army.lat,
    men: armyMen(army),
    status: army.status,
    regionId: army.regionId,
    regionName: army.regionName,
    ...(army.marchTo ? { marchTo: { lng: army.marchTo.lng, lat: army.marchTo.lat } } : {}),
    marchToName: army.marchToName,
    supply: army.supply === "out" ? "out" : "in",
    ...(army.seaVoyage ? { seaVoyage: { ...army.seaVoyage } } : {}),
    order: army.order,
    orderTargetArmyId: army.orderTargetArmyId,
    orderTargetName: army.orderTargetName,
    ...(army.route?.length ? { route: army.route } : {}),
  });
  const recordFrame = (dayIndex, date) => {
    if (!date) return;
    frames.push({
      date,
      day: dayIndex + 1,
      armies: [...byId.values()].map(compactArmy),
      sieges: sieges.map((entry) => ({ ...entry })),
      occupations: list(occupationsNow()).map((entry) => ({ ...entry })),
    });
  };

  const latLngOf = (entry) => {
    const lng = Number(entry?.lng);
    const lat = Number(entry?.lat);
    return Number.isFinite(lng) && Number.isFinite(lat) && lng >= -180 && lng <= 180 && lat >= -90 && lat <= 90 ? { lng, lat } : null;
  };

  // ---- weariness (a captured capital pushes its country hard toward peace) ----
  let weariness = normalizeWarWeariness(world?.warWeariness);
  let wearinessChanged = false;
  const addWeariness = (country, points) => {
    const name = clean(country);
    const key = fold(name);
    if (!key || !(points > 0)) return;
    const before = wearinessOf(weariness, name);
    const value = Math.min(100, Math.round((before + points) * 10) / 10);
    weariness = normalizeWarWeariness([...weariness.filter((entry) => fold(entry.country) !== key), { country: name, value }]);
    wearinessChanged = true;
  };
  // A blockade adds a little weariness each day; it is summed over the period
  // and added once, so the daily shares are not rounded away to nothing.
  const blockadeWeariness = new Map();

  // ---- the cities a siege can be made against: capitals and major cities ----
  const warCities = list(cities).map((city) => {
    const at = latLngOf(city);
    const name = clean(city?.name);
    if (!at || !name) return null;
    const near = nearestPlace(places, at);
    const nearId = clean(near?.regionId);
    const owner = clean(city.owner) || (near ? clean(sovereignty[nearId]) || clean(ownership[nearId]) || clean(near.country) : "");
    if (!owner) return null;
    const capital = city.capital === true;
    const population = Number(city.population) || 0;
    if (!capital && !(population >= ARMY_MAJOR_CITY_POP)) return null;
    return {
      name,
      lng: at.lng,
      lat: at.lat,
      owner,
      capital,
      population,
      regionId: clean(city.regionId) || clean(near?.regionId),
      regionName: clean(city.regionName) || clean(near?.regionName),
    };
  }).filter(Boolean);
  // Who holds the city: its lawful owner where its province is only occupied
  // (sovereignty keeps the lawful owner until peace), else the ground's holder.
  const cityOwnerNow = (city) => {
    const id = clean(city.regionId);
    return (id ? clean(sovereignty[id]) : "") || clean(ownership[id]) || clean(city.owner);
  };
  let sieges = normalizeArmySieges(world?.armySieges);
  const capturedNow = [];
  if (startDate) recordFrame(-1, startDate);

  // ---- helpers -------------------------------------------------------------------------
  // Whether two armies are on the same side: the same country, or friendly
  // countries (the same side of a war, or allies by a pact).
  const sameSide = (one, two) => {
    if (!one || !two) return false;
    const a = fold(one.owner);
    const b = fold(two.owner);
    if (!a || !b) return false;
    if (a === b) return true;
    const side = atWar(one);
    return Boolean(side && side.friends?.has(b));
  };
  const reinforceKmFor = (main, other) => (fold(main.owner) === fold(other.owner) ? ARMY_REINFORCE_KM : ARMY_ALLY_REINFORCE_KM);
  const enemyArmiesOf = (army) => {
    const side = atWar(army);
    if (!side) return [];
    const out = [];
    for (const other of byId.values()) {
      if (other.id === army.id || fallen.has(other.id)) continue;
      if (other.seaVoyage) continue;
      if (!side.enemies.has(fold(other.owner))) continue;
      out.push(other);
    }
    return out;
  };

  // ---- sea and land (runtime/armyManoeuvre.js) ------------------------------------------
  // An army walks on land and may cross only a narrow strait. Open water needs
  // a voyage: started from a coast by a country with a navy, and turned back
  // when the enemy at sea is much stronger.
  const canSail = (army) => Boolean(grid && ownSeaPower(army) > 0
    && isCoastal(grid, { lng: army.lng, lat: army.lat })
    && enemySeaPower(army) <= ownSeaPower(army) * ARMY_SEA_TURNBACK_RATIO);
  const reachableFrom = (army, point) => {
    if (!grid || !point) return true;
    const from = { lng: army.lng, lat: army.lat };
    if (!crossesOpenWater(grid, from, point)) return true;
    return canSail(army);
  };
  const voyageTo = (from, target, name = "") => ({
    fromLng: from.lng,
    fromLat: from.lat,
    toLng: Number(target.lng),
    toLat: Number(target.lat),
    day: 0,
    days: Math.max(1, Math.ceil(distanceKm(from, target) / ARMY_SEA_KM_PER_DAY)),
    name: clean(name),
  });
  const stepFor = (army) => (army.supply === "out" ? Math.max(1, stepDay * 0.6) : stepDay);

  const countryAt = (point) => {
    const near = nearestPlace(places, point);
    if (!near) return "";
    return clean(ownership[clean(near.regionId)]) || clean(near.country);
  };
  const insideAllowed = (allowed, point) => {
    if (!list(places).length) return true;
    const country = countryAt(point);
    return !country || allowed.has(fold(country));
  };

  // Military access: the countries an army of `owner` may enter (its own, its
  // allies' and friends', its enemies', and any country that gave it military
  // access). The lookup keeps the land's country at a point, built once.
  const accessLookup = makeCountryLookup(list(places), ownership);
  const accessCache = new Map();
  const accessFor = (army) => {
    const owner = clean(army.owner);
    const key = fold(owner);
    if (!accessCache.has(key)) {
      const set = accessCountriesOf(world, owner);
      const side = atWar(army);
      if (side?.friends) for (const friend of side.friends) set.add(friend);
      accessCache.set(key, set);
    }
    return accessCache.get(key);
  };
  const canWalk = (army, from, to) => segmentAllowed(accessLookup, accessFor(army), from, to);
  // The way from `from` to `to` that stays in land the army may enter: null when
  // the straight line is open (walk straight at the target), [] when there is no
  // way at all (closed border), or the waypoints of the way round.
  const wayRound = (army, from, to) => {
    if (!list(places).length) return null;
    if (segmentAllowed(accessLookup, accessFor(army), from, to)) return null;
    const allowed = accessFor(army);
    const dest = fold(accessLookup(to));
    if (dest && !allowed.has(dest)) return [];
    const way = routeWithAccess({ places, ownership, allowed, from, to, lookup: accessLookup });
    return way && way.length ? way : [];
  };
  // One day's move toward `target`: a point on land, or a voyage when the
  // target lies across open water or the way round needs ships, or no move
  // when neither is possible. `next` is the waypoint the arrow points at and
  // `route` the waypoints left after it, so a bent road shows on the map.
  const stepTo = (army, from, target, km, name = "") => {
    const step = Math.max(1, Number(km) || stepDay);
    const across = Boolean(grid && crossesOpenWater(grid, from, target));
    if (across) {
      if (canSail(army)) return { point: { lng: from.lng, lat: from.lat }, voyage: voyageTo(from, target, name), route: [], next: null };
      return { point: onLand(from), voyage: null, route: [], next: null };
    }
    const direct = canWalk(army, from, target);
    if (direct) {
      const proposed = moveToward(from, target, step);
      if (!grid || !crossesOpenWater(grid, from, proposed)) return { point: onLand(proposed), voyage: null, route: [], next: target };
    }
    const way = wayRound(army, from, target);
    if (way === null) {
      const proposed = moveToward(from, target, step);
      if (!grid || !crossesOpenWater(grid, from, proposed)) return { point: onLand(proposed), voyage: null, route: [], next: target };
      return { point: onLand(from), voyage: null, route: [], next: null };
    }
    if (!way.length) return { point: onLand(from), voyage: null, route: [], next: null, blocked: true };
    // Walk along the waypoints as far as one day's step reaches.
    let remaining = step;
    let position = from;
    let index = 0;
    let arrived = false;
    while (index < way.length) {
      const goal = way[index];
      if (grid && crossesOpenWater(grid, position, goal)) {
        if (!canSail(army)) return { point: onLand(from), voyage: null, route: [], next: null, blocked: true };
        return { point: { lng: position.lng, lat: position.lat }, voyage: voyageTo(position, goal, name), route: way.slice(index), next: goal };
      }
      const kmLeft = distanceKm(position, goal);
      if (kmLeft <= remaining) {
        position = onLand(goal);
        remaining -= kmLeft;
        index += 1;
        if (index >= way.length) {
          arrived = true;
          break;
        }
        if (remaining <= 0.001) break;
      } else {
        position = onLand(moveToward(position, goal, remaining));
        remaining = 0;
        break;
      }
    }
    if (arrived) return { point: onLand(target), voyage: null, route: [], next: null, arrived: true };
    const rest = way.slice(index);
    return { point: position, voyage: null, route: rest, next: rest[0] || null };
  };

  // The rally point of a routed or retreating army: the nearest place of its
  // country or an ally's in the direction away from the enemy, never one that
  // stands toward the enemy (or under the army's own feet). Where no place of
  // its own or an ally's lies that way it falls back on open ground inside the
  // allowed land; cut off from both, it heads for the nearest friendly place.
  const rallyFor = (army, enemies, from) => {
    const allowed = retreatCountriesOf(world, army.owner);
    const safe = (point) => insideAllowed(allowed, point);
    if (army.marchTo && Number.isFinite(Number(army.marchTo.lng)) && Number.isFinite(Number(army.marchTo.lat)) && safe(army.marchTo)) {
      return { lng: Number(army.marchTo.lng), lat: Number(army.marchTo.lat), regionName: clean(army.marchToName) };
    }
    const enemyPoints = enemies.map((other) => ({ lng: other.lng, lat: other.lat }));
    const nearestEnemyTo = (point) => enemyPoints.reduce((best, other) => Math.min(best, distanceKm(point, other)), Infinity);
    const here = nearestEnemyTo(from);
    const reach = stepDay + ARMY_RALLY_LOOK_KM;
    const away = retreatPoint(from, enemyPoints, reach);
    const byAway = (a, b) => distanceKm(away, a) - distanceKm(away, b);
    const candidates = [];
    for (const entry of list(places)) {
      const at = latLngOf(entry);
      if (!at) continue;
      const country = clean(ownership[clean(entry.id)]) || clean(entry.country);
      if (!country || !allowed.has(fold(country))) continue;
      if (!safe(at)) continue;
      candidates.push({ ...at, regionId: clean(entry.id), regionName: clean(entry.name) });
    }
    const farther = candidates.filter((place) => nearestEnemyTo(place) > here);
    if (farther.length) return [...farther].sort(byAway)[0];
    const apart = candidates.filter((place) => distanceKm(from, place) > 20);
    if (apart.length) return [...apart].sort(byAway)[0];
    const confined = confinedRetreatPoint(from, enemyPoints, reach, { inside: (point) => safe(point), land: onLand });
    if (confined) return confined;
    const home = homeOf(world, army.owner, places);
    if (home) return onLand({ lng: home.lng, lat: home.lat, regionName: home.regionName });
    return onLand(retreatPoint(from, enemyPoints, reach));
  };

  // An enemy country's capital as a goal: its capital city if one is known,
  // else its home on the map.
  const enemyCapitalGoal = (enemyKey, enemyName) => {
    const capital = warCities.find((city) => city.capital && fold(cityOwnerNow(city)) === enemyKey);
    if (capital) return { lng: capital.lng, lat: capital.lat, kind: "capital", regionId: clean(capital.regionId), owner: enemyKey };
    const home = homeOf(world, enemyName, places);
    if (!home) return null;
    return { lng: home.lng, lat: home.lat, kind: "capital", regionId: clean(home.regionId), owner: enemyKey };
  };

  // What the general staff sends a side's marching armies to do, one target
  // for each army so no two march on the same ground:
  //   1. relieve a besieged city of its own side;
  //   2. attack the nearest enemy field army it is strong enough to beat
  //      (at least ARMY_ENGAGE_SHARE of the enemy's strength) that no other
  //      friendly army has claimed;
  //   3. one army for each enemy capital, the friendly staff army nearest to
  //      it, marches on that capital;
  //   4. most armies take the nearest enemy province no other friendly army
  //      has claimed, and move on to the next once it is taken;
  //   5. where none of these is left, fall back toward the nearest capital.
  const staffTargetsFor = (side, day = 0) => {
    const targets = new Map();
    const ownLand = new Set(side.friends ?? [fold(side.name)]);
    for (const name of retreatCountriesOf(world, side.name)) ownLand.add(name);
    const staffArmies = [...byId.values()]
      .filter((army) => (
        !fallen.has(army.id) && !army.seaVoyage && army.status !== "routed" && ownLand.has(fold(army.owner))
        && !["hold", "dig", "retreat", "advance", "seize", "objective"].includes(army.order)
      ))
      .sort((one, two) => String(one.id).localeCompare(String(two.id)));
    if (!staffArmies.length) return targets;
    const takenArmies = new Set();
    const takenPlaces = new Set();
    // One capital striker for each enemy capital still in enemy hands: the
    // friendly staff army nearest to it.
    const strikerFor = new Map();
    for (const enemyKey of [...side.enemies].sort()) {
      const enemyName = side.enemyNames.get(enemyKey) ?? enemyKey;
      const goal = enemyCapitalGoal(enemyKey, enemyName);
      if (!goal) continue;
      const holder = clean(ownership[goal.regionId]);
      if (holder && ownLand.has(fold(holder))) continue; // already taken
      let pick = null;
      let bestKm = Infinity;
      for (const army of staffArmies) {
        if (strikerFor.has(army.id)) continue;
        if (!reachableFrom(army, goal)) continue;
        const km = distanceKm({ lng: army.lng, lat: army.lat }, goal);
        if (km < bestKm || (km === bestKm && String(army.id) < String(pick?.id ?? ""))) {
          bestKm = km;
          pick = army;
        }
      }
      if (pick) strikerFor.set(pick.id, goal);
    }
    for (const army of staffArmies) {
      const myPoint = { lng: army.lng, lat: army.lat };
      // 1. Relieve a besieged city of our side.
      for (const siege of sieges) {
        if (siege.captured) continue;
        if (!side.enemies.has(fold(siege.besieger))) continue;
        if (!ownLand.has(fold(siege.owner))) continue;
        const raider = byId.get(siege.armyId);
        const raiderPoint = raider && !fallen.has(raider.id) && raider.status !== "routed"
          ? { lng: raider.lng, lat: raider.lat }
          : { lng: siege.lng, lat: siege.lat };
        if (!reachableFrom(army, raiderPoint)) continue;
        if (raider && !fallen.has(raider.id) && raider.status !== "routed") {
          targets.set(army.id, { lng: raider.lng, lat: raider.lat, kind: "army" });
        } else {
          targets.set(army.id, { lng: siege.lng, lat: siege.lat, kind: "city" });
        }
        break;
      }
      if (targets.has(army.id)) continue;
      // 2. Attack the nearest enemy army it is strong enough to beat, when no
      // other friendly army has claimed that enemy.
      const mineStrength = armyStrength(army);
      // An enemy's strength counts the friendly armies near it that can join
      // the battle (within ARMY_REINFORCE_KM, ready to fight).
      const enemySideStrength = (target) => {
        const helpers = [];
        for (const other of byId.values()) {
          if (other.id === target.id || fallen.has(other.id)) continue;
          if (!sameSide(target, other)) continue;
          if (!canFight(other, day)) continue;
          if (distanceKm({ lng: target.lng, lat: target.lat }, { lng: other.lng, lat: other.lat }) > reinforceKmFor(target, other)) continue;
          helpers.push(armyStrength(other));
        }
        helpers.sort((a, b) => b - a);
        return armyStrength(target) + helpers.slice(0, ARMY_REINFORCEMENTS_MOST).reduce((sum, value) => sum + value, 0);
      };
      let enemyTarget = null;
      let enemyKm = Infinity;
      for (const other of byId.values()) {
        if (other.id === army.id || fallen.has(other.id) || takenArmies.has(other.id)) continue;
        if (other.status === "routed" || !side.enemies.has(fold(other.owner))) continue;
        if (!reachableFrom(army, { lng: other.lng, lat: other.lat })) continue;
        if (!(mineStrength > 0 && mineStrength >= enemySideStrength(other) * ARMY_ENGAGE_SHARE)) continue;
        const km = distanceKm(myPoint, { lng: other.lng, lat: other.lat });
        if (km < enemyKm || (km === enemyKm && String(other.id) < String(enemyTarget?.id ?? ""))) {
          enemyKm = km;
          enemyTarget = other;
        }
      }
      if (enemyTarget) {
        takenArmies.add(enemyTarget.id);
        targets.set(army.id, { lng: enemyTarget.lng, lat: enemyTarget.lat, kind: "army" });
        continue;
      }
      // 3. March on an enemy capital, if this army is its striker.
      const capital = strikerFor.get(army.id);
      if (capital && !takenPlaces.has(`place:${capital.regionId}`)) {
        takenPlaces.add(`place:${capital.regionId}`);
        targets.set(army.id, capital);
        continue;
      }
      // 4. Take the nearest enemy province no other friendly army has claimed.
      let placeTarget = null;
      let placeKm = Infinity;
      for (const entry of list(places)) {
        const at = latLngOf(entry);
        const regionId = clean(entry?.id);
        if (!at || !regionId) continue;
        const owner = clean(ownership[regionId]) || clean(entry.country);
        if (!owner || !side.enemies.has(fold(owner))) continue;
        if (takenPlaces.has(`place:${regionId}`)) continue;
        if (!reachableFrom(army, at)) continue;
        const km = distanceKm(myPoint, at);
        if (km < placeKm || (km === placeKm && regionId < String(placeTarget?.regionId ?? ""))) {
          placeKm = km;
          placeTarget = { lng: at.lng, lat: at.lat, kind: "province", regionId };
        }
      }
      if (placeTarget) {
        takenPlaces.add(`place:${placeTarget.regionId}`);
        targets.set(army.id, placeTarget);
        continue;
      }
      // 5. Nothing left: fall back toward the nearest enemy capital not taken.
      let fallback = null;
      let fallbackKm = Infinity;
      for (const enemyKey of [...side.enemies].sort()) {
        const enemyName = side.enemyNames.get(enemyKey) ?? enemyKey;
        const goal = enemyCapitalGoal(enemyKey, enemyName);
        if (!goal || takenPlaces.has(`place:${goal.regionId}`)) continue;
        if (!reachableFrom(army, goal)) continue;
        const km = distanceKm(myPoint, goal);
        if (km < fallbackKm) {
          fallbackKm = km;
          fallback = goal;
        }
      }
      if (fallback) {
        takenPlaces.add(`place:${fallback.regionId}`);
        targets.set(army.id, fallback);
      }
    }
    // A target across open water is skipped in favour of a reachable one.
    for (const [id, target] of [...targets]) {
      const army = byId.get(id);
      if (army && target && !reachableFrom(army, target)) targets.delete(id);
    }
    return targets;
  };

  // Whether a point is not held against `army` by a stronger enemy force: the
  // fighting strength of the enemy armies within reach of the point, each with
  // the close friendly armies that could join it, against this army's own
  // strength with the friendly armies near it. Used by the seize order and the
  // marked regions order (objectives) alike.
  const strengthCheckFor = (army) => {
    const side = atWar(army);
    if (!side) return () => false;
    const key = fold(army.owner);
    const myPoint = { lng: army.lng, lat: army.lat };
    const enemyStrengthAt = (point) => {
      let most = 0;
      for (const other of byId.values()) {
        if (fallen.has(other.id) || !side.enemies.has(fold(other.owner))) continue;
        if (distanceKm(point, { lng: other.lng, lat: other.lat }) > ARMY_CONTEST_KM) continue;
        let value = armyStrength(other) * (other.status === "routed" ? 1 - ARMY_ROUTED_PENALTY : 1);
        const helpers = [];
        for (const friend of byId.values()) {
          if (friend.id === other.id || fallen.has(friend.id) || friend.status === "routed") continue;
          if (fold(friend.owner) !== fold(other.owner)) continue;
          if (distanceKm({ lng: other.lng, lat: other.lat }, { lng: friend.lng, lat: friend.lat }) > ARMY_REINFORCE_KM) continue;
          helpers.push(armyStrength(friend));
        }
        helpers.sort((a, b) => b - a);
        value += helpers.slice(0, ARMY_REINFORCEMENTS_MOST).reduce((sum, entry) => sum + entry, 0);
        if (value > most) most = value;
      }
      return most;
    };
    const myStrength = (() => {
      const helpers = [];
      for (const friend of byId.values()) {
        if (friend.id === army.id || fallen.has(friend.id) || friend.status === "routed") continue;
        if (!sameSide(army, friend)) continue;
        if (distanceKm(myPoint, { lng: friend.lng, lat: friend.lat }) > reinforceKmFor(army, friend)) continue;
        helpers.push(armyStrength(friend));
      }
      helpers.sort((a, b) => b - a);
      return armyStrength(army) + helpers.slice(0, ARMY_REINFORCEMENTS_MOST).reduce((sum, entry) => sum + entry, 0);
    })();
    return (point) => reachableFrom(army, point) && !(enemyStrengthAt(point) > myStrength);
  };

  // A player's "Seize towns and provinces" order: what the army goes for each
  // day. It never hunts enemy armies. It first marches to a friendly siege
  // already under way to add its strength to it; else to the nearest enemy
  // capital or major city not yet under siege; else to the nearest enemy
  // province not held or already being taken by a friendly army. A target is
  // skipped when a stronger enemy force stands near it: the fighting strength
  // of the enemy armies within reach of the target, each with the close
  // friendly armies that could join it, against this army's own strength with
  // the friendly armies near it. Where no target is left, the army holds.
  const seizeTargetFor = (army) => {
    const side = atWar(army);
    if (!side) return null;
    const key = fold(army.owner);
    const ownLand = retreatCountriesOf(world, army.owner);
    const myPoint = { lng: army.lng, lat: army.lat };
    const strongEnough = strengthCheckFor(army);
    // A friendly army already taking a place or a city: standing at it, or an
    // occupation of ours already there.
    const friendNear = (point, km) => {
      for (const friend of byId.values()) {
        if (friend.id === army.id || fallen.has(friend.id) || friend.status === "routed") continue;
        if (!ownLand.has(fold(friend.owner))) continue;
        if (distanceKm(point, { lng: friend.lng, lat: friend.lat }) <= km) return true;
      }
      return false;
    };
    let best = null;
    let bestKm = Infinity;
    // 1. Join a friendly siege already under way.
    for (const siege of sieges) {
      if (siege.captured || !ownLand.has(fold(siege.besieger))) continue;
      const city = warCities.find((entry) => fold(entry.name) === fold(siege.city));
      if (!city) continue;
      const point = { lng: city.lng, lat: city.lat };
      if (!strongEnough(point)) continue;
      const km = distanceKm(myPoint, point);
      if (km < bestKm) { bestKm = km; best = { lng: point.lng, lat: point.lat, name: city.name }; }
    }
    if (best) return best;
    // 2. An enemy capital or major city not under siege and not already held
    // or besieged by a friendly army.
    for (const city of warCities) {
      const owner = cityOwnerNow(city);
      if (!owner || fold(owner) === key || !side.enemies.has(fold(owner))) continue;
      if (sieges.some((entry) => fold(entry.city) === fold(city.name))) continue;
      const point = { lng: city.lng, lat: city.lat };
      if (friendNear(point, ARMY_SIEGE_KM)) continue;
      if (!strongEnough(point)) continue;
      const km = distanceKm(myPoint, point);
      if (km < bestKm) { bestKm = km; best = { lng: point.lng, lat: point.lat, name: city.name }; }
    }
    if (best) return best;
    // 3. The nearest enemy province not held or being taken by a friendly army.
    for (const entry of list(places)) {
      const at = latLngOf(entry);
      const regionId = clean(entry?.id);
      if (!at || !regionId) continue;
      const owner = clean(ownership[regionId]) || clean(entry.country);
      if (!owner || fold(owner) === key || !side.enemies.has(fold(owner))) continue;
      const existing = occupationOf(regionId);
      if (existing && ownLand.has(fold(existing.occupier))) continue;
      if (friendNear(at, 40)) continue;
      if (!strongEnough(at)) continue;
      const km = distanceKm(myPoint, at);
      if (km < bestKm) {
        bestKm = km;
        best = { lng: at.lng, lat: at.lat, name: clean(entry.name) || regionId, regionId };
      }
    }
    return best;
  };

  // A player's "Take marked regions" order (world.armyObjectives, one shared
  // list for every army): what each army with the order goes for that day.
  // The marked regions are dealt out one to an army, nearest first, so no two
  // armies march on the same ground. A marked region is free when its owner is
  // an enemy of the army's side, it is not already held (or occupied) by that
  // side, it is not already secured (a friendly army stands at it with no
  // enemy force near), the army can reach it, and no stronger enemy force
  // defends it. An army with no region left stands still and keeps the order,
  // so it resumes when a new region is marked or the enemy weakens.
  const objectiveTargetsFor = () => {
    const targets = new Map();
    const marked = list(objectives)
      .map((entry) => {
        const regionId = clean(entry?.regionId);
        if (!regionId) return null;
        const catalog = list(places).find((place) => clean(place?.id) === regionId) ?? null;
        const at = latLngOf(catalog) ?? latLngOf(entry);
        if (!at) return null;
        return {
          regionId,
          name: clean(entry?.regionName) || clean(catalog?.name) || regionId,
          lng: at.lng,
          lat: at.lat,
          country: clean(catalog?.country),
        };
      })
      .filter(Boolean);
    if (!marked.length) return targets;
    for (const side of sides.values()) {
      const key = fold(side.name);
      const ownLand = retreatCountriesOf(world, side.name);
      const mine = [...byId.values()]
        .filter((army) => (
          !fallen.has(army.id) && !army.seaVoyage && army.status !== "routed"
          && fold(army.owner) === key && army.order === "objective"
        ))
        .sort((one, two) => String(one.id).localeCompare(String(two.id)));
      if (!mine.length) continue;
      const open = [];
      for (const entry of marked) {
        const owner = clean(ownership[entry.regionId]) || entry.country;
        if (!owner || ownLand.has(fold(owner)) || !side.enemies.has(fold(owner))) continue;
        const existing = occupationOf(entry.regionId);
        if (existing && ownLand.has(fold(existing.occupier))) continue;
        const point = { lng: entry.lng, lat: entry.lat };
        const friendAt = [...byId.values()].some((other) => (
          !fallen.has(other.id) && !other.seaVoyage && other.status !== "routed"
          && fold(other.owner) === key
          && distanceKm(point, { lng: other.lng, lat: other.lat }) <= 25
        ));
        const enemyNear = [...byId.values()].some((other) => (
          !fallen.has(other.id) && side.enemies.has(fold(other.owner))
          && distanceKm(point, { lng: other.lng, lat: other.lat }) <= ARMY_CONTEST_KM
        ));
        // A friendly army already stands at the region and no enemy is near:
        // it is taken, and every army moves on to the next marked region.
        if (friendAt && !enemyNear) continue;
        open.push(entry);
      }
      if (!open.length) continue;
      const checks = new Map(mine.map((army) => [army.id, strengthCheckFor(army)]));
      const pairs = [];
      for (const army of mine) {
        const strongEnough = checks.get(army.id);
        for (const entry of open) {
          const point = { lng: entry.lng, lat: entry.lat };
          if (!strongEnough(point)) continue;
          pairs.push({
            armyId: army.id,
            regionId: entry.regionId,
            km: distanceKm({ lng: army.lng, lat: army.lat }, point),
            entry,
          });
        }
      }
      pairs.sort((a, b) => (
        a.km - b.km
        || String(a.armyId).localeCompare(String(b.armyId))
        || String(a.regionId).localeCompare(String(b.regionId))
      ));
      const takenArmies = new Set();
      const takenRegions = new Set();
      for (const pair of pairs) {
        if (takenArmies.has(pair.armyId) || takenRegions.has(pair.regionId)) continue;
        takenArmies.add(pair.armyId);
        takenRegions.add(pair.regionId);
        targets.set(pair.armyId, pair.entry);
      }
    }
    return targets;
  };

  // ---- fight ---------------------------------------------------------------------------
  // Fights one battle between `army` (attacker) and `enemy` (defender), with
  // the nearby friendly armies of either side that join in.
  const fightPair = (army, enemy, day = 0, dateStr = toDate) => {
    if (!army || !enemy || fallen.has(army.id) || fallen.has(enemy.id) || fought.has(army.id) || fought.has(enemy.id)) return;
    if (army.seaVoyage || enemy.seaVoyage) return;
    if (battles.length - battlesBefore >= mostBattles) return; // the skip's battle cap: the armies stand off
    // One battle a day at most, spaced through the skip.
    if (lastBattleDay >= 0 && day - lastBattleDay < gapDays) return;
    if (!canFight(army, day)) return;
    if (enemy.status !== "routed" && !canFight(enemy, day)) return;
    fought.add(army.id);
    fought.add(enemy.id);
    const midpoint = onLand({ lng: (army.lng + enemy.lng) / 2, lat: (army.lat + enemy.lat) / 2 });
    const place = nearestPlace(places, midpoint);
    const regionName = place?.regionName || army.regionName || enemy.regionName || "";
    const regionId = place?.regionId || army.regionId || enemy.regionId || "";
    const groundOwner = clean(ownership[regionId]) || clean(place?.country) || "";
    // Friendly armies near the field join the battle, the nearest first, at
    // most ARMY_REINFORCEMENTS_MOST a side. A routed army does not join.
    const joinersFor = (main) => {
      const out = [];
      for (const other of byId.values()) {
        if (other.id === army.id || other.id === enemy.id) continue;
        if (fallen.has(other.id) || fought.has(other.id) || !canFight(other, day)) continue;
        if (!sameSide(main, other)) continue;
        const km = distanceKm(midpoint, { lng: other.lng, lat: other.lat });
        if (km > reinforceKmFor(main, other)) continue;
        // Armies of the same group answer first; the rest by distance.
        const frontsNow = normalizeArmyFronts(world.armyFronts);
        const mainFront = frontForArmy(frontsNow, main);
        const mate = Boolean(mainFront && frontForArmy(frontsNow, other)?.id === mainFront.id);
        out.push({ other, km, mate });
      }
      return out.sort((a, b) => (Number(b.mate) - Number(a.mate)) || a.km - b.km).slice(0, ARMY_REINFORCEMENTS_MOST).map((entry) => entry.other);
    };
    const attackerHelpers = joinersFor(army);
    const defenderHelpers = joinersFor(enemy);
    for (const helper of [...attackerHelpers, ...defenderHelpers]) fought.add(helper.id);
    const battle = resolveBattle({
      attacker: army,
      defender: enemy,
      regionName,
      regionId,
      lng: midpoint.lng,
      lat: midpoint.lat,
      date: dateStr,
      takenNames: battles.map((entry) => entry?.name).filter(Boolean),
      bonus: { defender: enemy.order === "dig" ? 1.25 : 1.10 },
      reinforcements: { attacker: attackerHelpers, defender: defenderHelpers },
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
    lastBattleDay = day;

    // The winner's army occupies the ground where it won, until peace at the
    // earliest (as before): the region must be held by the loser or by the
    // loser's occupation.
    const winnerArmy = battle.winner === "attacker" ? army : enemy;
    const loserArmy = battle.winner === "attacker" ? enemy : army;
    const occRegionId = clean(battle.location?.regionId) || clean(place?.regionId) || clean(loserArmy.regionId);
    const occRegionName = clean(battle.location?.regionName) || clean(place?.regionName) || clean(loserArmy.regionName);
    if (occRegionId && clean(winnerArmy.owner) && clean(loserArmy.owner) && fold(winnerArmy.owner) !== fold(loserArmy.owner)) {
      const currentOwner = clean(ownership[occRegionId]);
      const existing = occupationOf(occRegionId);
      const heldByLoser = fold(currentOwner) === fold(loserArmy.owner)
        || Boolean(existing && fold(existing.occupier) === fold(loserArmy.owner));
      if (heldByLoser) {
        if (existing && fold(existing.previousOwner) === fold(winnerArmy.owner)) {
          dropOccupation(occRegionId, winnerArmy.owner);
        } else {
          holdProvince({
            regionId: occRegionId,
            regionName: occRegionName,
            occupier: winnerArmy.owner,
            previousOwner: existing?.previousOwner || currentOwner || loserArmy.owner,
            army: winnerArmy,
            lng: midpoint.lng,
            lat: midpoint.lat,
            since: dateStr,
          });
        }
      }
    }
    // Every army that fought waits ARMY_VICTOR_REST_DAYS before it can fight
    // again; the beaten side is routed and rests at its rally point instead.
    const restFrom = day + ARMY_VICTOR_REST_DAYS;
    availableFrom.set(army.id, restFrom);
    availableFrom.set(enemy.id, restFrom);

    const verdictLabel = clean(battle.verdict?.label);
    const applySide = (beforeArmy, key) => {
      const record = battle.sides?.[key];
      const after = applyBattleToArmy(beforeArmy, battle, key);
      const lost = record?.outcome !== "victory";
      const destroyed = !after || (lost && battleDestroysArmy({
        before: beforeArmy,
        after,
        side: record,
        key,
        winnerKey: battle.winner,
        verdictLabel,
      }));
      return { after, destroyed, lost, record };
    };
    const attackerSide = applySide(army, "attacker");
    const defenderSide = applySide(enemy, "defender");
    battle.destroyed = { attacker: attackerSide.destroyed, defender: defenderSide.destroyed };
    const sidesByKey = { attacker: attackerSide, defender: defenderSide };
    // Every man lost in the battle — the armies of the record and their
    // reinforcements — joins his country's manpower ledger for good.
    for (const key of ["attacker", "defender"]) {
      const record = battle.sides?.[key];
      if (!record) continue;
      const byCountry = new Map();
      const addLost = (country, men) => {
        const name = clean(country) || clean(record.country);
        const value = Math.max(0, Math.round(Number(men) || 0));
        if (!name || value <= 0) return;
        const k = fold(name);
        byCountry.set(k, { name, men: (byCountry.get(k)?.men ?? 0) + value });
      };
      addLost(record.country, record.menLost);
      for (const row of list(record.reinforcements)) addLost(row.country || record.country, row.menLost);
      for (const entry of byCountry.values()) loseMen(entry.name, entry.men);
    }

    for (const [beforeArmy, key] of [[army, "attacker"], [enemy, "defender"]]) {
      const { after, destroyed, lost } = sidesByKey[key];
      if (!after || destroyed) {
        fallen.add(beforeArmy.id);
        byId.delete(beforeArmy.id);
        continue;
      }
      const ownSide = atWar(beforeArmy);
      byId.set(beforeArmy.id, {
        ...after,
        marchTo: null,
        route: [],
        ...(lost
          ? {
            // A beaten army loses its orders and falls back to reform.
            order: "",
            orderTarget: null,
            orderTargetArmyId: "",
            orderTargetName: "",
            orderReply: "We were beaten. The army falls back to reform.",
          }
          : {
            lng: midpoint.lng,
            lat: midpoint.lat,
            regionId: place?.regionId || beforeArmy.regionId,
            regionName: place?.regionName || beforeArmy.regionName,
          }),
        ...(ownSide ? { objective: objectiveAfter(beforeArmy, ownSide) } : {}),
      });
    }

    // Reinforcements take the same share of loss as the side they joined.
    for (const [helper, key] of [
      ...attackerHelpers.map((entry) => [entry, "attacker"]),
      ...defenderHelpers.map((entry) => [entry, "defender"]),
    ]) {
      const { record, lost } = sidesByKey[key];
      const share = record && record.menBefore > 0 ? record.menLost / record.menBefore : 0;
      const row = list(record?.reinforcements).find((entry) => entry.armyId === helper.id);
      const after = applySharedLossToArmy(helper, share, { routed: lost, date: dateStr });
      availableFrom.set(helper.id, restFrom);
      const destroyed = !after || (lost && battleDestroysArmy({
        before: helper,
        after,
        side: { menBefore: row?.menBefore ?? armyMen(helper), menLost: row?.menLost ?? 0 },
        key,
        winnerKey: battle.winner,
        verdictLabel,
      }));
      if (destroyed) {
        fallen.add(helper.id);
        byId.delete(helper.id);
        continue;
      }
      const ownSide = atWar(helper);
      byId.set(helper.id, {
        ...after,
        lastBattleId: battle.id,
        ...(lost
          ? {
            order: "",
            orderTarget: null,
            route: [],
            orderTargetArmyId: "",
            orderTargetName: "",
            orderReply: "We were beaten. The army falls back to reform.",
            marchTo: null,
          }
          : {}),
        ...(ownSide ? { objective: objectiveAfter(helper, ownSide) } : {}),
      });
    }
  };

  // ---- siege ---------------------------------------------------------------------------
  const finishSiege = (siege, army, city, dateStr = toDate) => {
    const owner = cityOwnerNow(city) || siege.owner;
    const record = normalizeArmySiege({
      ...siege,
      owner,
      progress: 100,
      captured: true,
      capturedDate: dateStr,
      lastDate: dateStr,
      armyId: army.id,
      armyName: army.name,
    });
    if (!record) return null;
    capturedNow.push(record);
    const regionId = clean(siege.regionId) || clean(city.regionId);
    if (regionId && owner && fold(owner) !== fold(army.owner)) {
      const existing = occupationOf(regionId);
      if (!(existing && fold(existing.occupier) === fold(army.owner))) {
        if (existing && fold(existing.previousOwner) === fold(army.owner)) {
          dropOccupation(regionId, army.owner);
        } else {
          holdProvince({
            regionId,
            regionName: city.regionName || existing?.regionName || regionId,
            occupier: army.owner,
            previousOwner: clean(existing?.previousOwner) || owner,
            army,
            lng: city.lng,
            lat: city.lat,
            since: dateStr,
          });
        }
      }
    }
    // A captured capital is a hard blow: its country is pushed hard toward peace.
    if (record.capital) addWeariness(owner, ARMY_CAPITAL_WEARINESS);
    return record;
  };

  // Every army of `besieger` in reach of `city`, ready to fight (not routed),
  // with the city held by its enemy: the armies whose strength adds to the
  // siege's progress each day.
    const siegeArmiesAt = (city, besieger) => {
    const owner = cityOwnerNow(city);
    const out = [];
    if (!owner) return out;
    const besiegerSide = sides.get(fold(besieger));
    for (const army of byId.values()) {
      if (fallen.has(army.id) || army.status === "routed") continue;
      if (fold(army.owner) !== fold(besieger) && !besiegerSide?.friends?.has(fold(army.owner))) continue;
      const side = atWar(army);
      if (!side || !side.enemies.has(fold(owner))) continue;
      if (distanceKm({ lng: army.lng, lat: army.lat }, city) > ARMY_SIEGE_KM) continue;
      out.push(army);
    }
    return out;
  };

  const stepSieges = (day = 0, dateStr = toDate) => {
    if (!warCities.length) return;
    const next = [];
    for (const siege of sieges) {
      if (siege.captured) {
        next.push(siege);
        continue;
      }
      const city = warCities.find((entry) => fold(entry.name) === fold(siege.city));
      const owner = city ? cityOwnerNow(city) : "";
      // Every friendly army of the besieging country still within reach of the
      // city joins the siege and adds to its progress. A siege ends only when
      // none of them is left: the besieger left, was routed or destroyed, or
      // made peace. A relieving army must beat the besiegers in battle to
      // raise the siege.
      const helpers = city && owner ? siegeArmiesAt(city, siege.besieger) : [];
      if (!city || !owner || !helpers.length) continue; // abandoned: the besiegers are gone, beaten, at peace or marched off
      // The current main besieger keeps the siege if it still stands there;
      // else the nearest friendly army there takes it over.
      const main = helpers.find((army) => army.id === siege.armyId)
        ?? [...helpers].sort((a, b) => distanceKm(a, city) - distanceKm(b, city))[0];
      const gain = helpers.reduce((sum, army) => sum + siegeProgressPerDay(army, { gunpowder }), 0);
      const progress = Math.min(100, Math.round((siege.progress + gain) * 10) / 10);
      const updated = {
        ...siege,
        owner,
        progress,
        lastDate: dateStr,
        armyId: main.id,
        armyName: main.name,
        armies: helpers.map((army) => ({ armyId: army.id, armyName: army.name })),
      };
      if (progress >= 100) {
        const captured = finishSiege(updated, main, city, dateStr);
        if (captured) next.push(captured);
        continue;
      }
      next.push(updated);
    }
    // New sieges: a standing army within reach of an enemy capital or major city.
    for (const army of [...byId.values()]) {
      if (fallen.has(army.id) || army.status === "routed") continue;
      const side = atWar(army);
      if (!side) continue;
      const point = { lng: army.lng, lat: army.lat };
      for (const city of warCities) {
        const owner = cityOwnerNow(city);
        if (!owner || fold(owner) === fold(army.owner) || !side.enemies.has(fold(owner))) continue;
        if (distanceKm(point, city) > ARMY_SIEGE_KM) continue;
        // A siege already running on this city, or a city this army already
        // took (even in this same day), is not besieged again. A province the
        // army holds from a battle is still besieged until its city falls:
        // the ground is not the city.
        if (next.some((entry) => !entry.captured && fold(entry.city) === fold(city.name))) continue;
        if (next.some((entry) => entry.captured && fold(entry.city) === fold(city.name) && fold(entry.besieger) === fold(army.owner))) continue;
        // Every friendly army of this country already at the city joins the new siege.
        const helpers = siegeArmiesAt(city, army.owner);
        if (!helpers.some((entry) => entry.id === army.id)) helpers.push(army);
        const fresh = normalizeArmySiege({
          city: city.name,
          lng: city.lng,
          lat: city.lat,
          regionId: city.regionId,
          regionName: city.regionName,
          owner,
          besieger: army.owner,
          armyId: army.id,
          armyName: army.name,
          armies: helpers.map((entry) => ({ armyId: entry.id, armyName: entry.name })),
          capital: city.capital,
          progress: 0,
          since: dateStr,
          lastDate: dateStr,
        });
        if (!fresh) continue;
        // A siege never falls on the day it begins: one day's gain is a small
        // share, at most a quarter of the city even with the best guns. Every
        // friendly army of this country at the city adds to that gain.
        const gain = helpers.reduce((sum, entry) => sum + siegeProgressPerDay(entry, { gunpowder }), 0);
        const progress = clamp(gain, 0, 25);
        next.push({ ...fresh, progress: Math.round(progress * 10) / 10 });
      }
    }
    sieges = next;
  };

  // ---- the days ------------------------------------------------------------------------
  for (let day = 0; day < days; day += 1) {
    // Each army fights at most once a day: a new day clears yesterday's fights.
    fought.clear();
    const dateStr = dayDate(day);
    const battlesAtStart = battles.length;
    const siegesAtStart = sieges.length;
    const occupationsAtStart = list(occupationsNow()).length;
    const siegeProgressAtStart = sieges.map((entry) => `${entry.city}|${entry.progress}`).join(";");
    // ---- at sea: a voyage goes on, lands, or is turned back ------------------------------
    for (const original of armies) {
      const army = byId.get(original.id);
      if (!army || fallen.has(army.id) || !army.seaVoyage) continue;
      const voyage = army.seaVoyage;
      const own = ownSeaPower(army);
      const enemy = enemySeaPower(army);
      if (enemy > own * ARMY_SEA_TURNBACK_RATIO) {
        // Turned back by a stronger enemy at sea: the army returns home and loses men.
        const beforeMen = armyMen(army);
        const after = applySharedLossToArmy({ ...army, seaVoyage: null }, ARMY_SEA_LOSS_SHARE, { date: dateStr });
        const lost = beforeMen - (after ? armyMen(after) : 0);
        if (lost > 0) loseMen(army.owner, lost);
        if (!after || armyMen(after) <= 0) {
          fallen.add(army.id);
          byId.delete(army.id);
          continue;
        }
        const back = onLand({ lng: voyage.fromLng, lat: voyage.fromLat });
        const place = nearestPlace(places, back);
        byId.set(army.id, {
          ...after,
          lng: back.lng,
          lat: back.lat,
          ...(place ? { regionId: place.regionId, regionName: place.regionName } : {}),
          seaVoyage: null,
          marchTo: null,
          marchToName: "",
          status: after.status === "routed" ? "routed" : "ready",
          orderReply: "The enemy at sea turned the crossing back. The army has returned to its coast.",
        });
        continue;
      }
      const nextDay = (voyage.day || 0) + 1;
      if (nextDay >= voyage.days) {
        const landed = onLand({ lng: voyage.toLng, lat: voyage.toLat });
        const place = nearestPlace(places, landed);
        byId.set(army.id, {
          ...army,
          lng: landed.lng,
          lat: landed.lat,
          ...(place ? { regionId: place.regionId, regionName: place.regionName } : {}),
          seaVoyage: null,
          marchTo: null,
          marchToName: "",
          status: army.status === "routed" ? "routed" : "ready",
          orderReply: "The army has landed.",
        });
      } else {
        byId.set(army.id, { ...army, seaVoyage: { ...voyage, day: nextDay }, status: "marching" });
      }
    }
    // ---- supply: an army far from its side's land loses men and marches slower --------
    // A country under blockade is short on land too: its armies lose a share of
    // their men each day, and its war weariness rises.
    for (const original of armies) {
      const army = byId.get(original.id);
      if (!army || fallen.has(army.id) || army.seaVoyage) continue;
      const ok = inSupply(army);
      const lack = shortageOf(army.owner);
      if (ok && !(lack > 0)) {
        if (army.supply === "out") byId.set(army.id, { ...army, supply: "in" });
        continue;
      }
      const share = (ok ? 0 : ARMY_OUT_OF_SUPPLY_SHARE) + ARMY_BLOCKADE_ATTRITION_SHARE * lack;
      const beforeMen = armyMen(army);
      const after = applySharedLossToArmy({ ...army, supply: ok ? "in" : "out" }, share, { date: dateStr });
      const lost = beforeMen - (after ? armyMen(after) : 0);
      if (lost > 0) loseMen(army.owner, lost);
      if (!after || armyMen(after) <= 0) {
        fallen.add(army.id);
        byId.delete(army.id);
        continue;
      }
      byId.set(army.id, { ...after, supply: ok ? "in" : "out", status: army.status === "routed" ? "routed" : after.status });
    }
    for (const side of sides.values()) {
      const lack = shortageOf(side.name);
      if (!(lack > 0)) continue;
      const key = fold(side.name);
      blockadeWeariness.set(key, (blockadeWeariness.get(key) ?? 0) + ARMY_BLOCKADE_WEARINESS_PER_DAY * lack);
    }
    // The staff sets each side's targets for the day before anyone moves, so
    // no two friendly armies march on the same army, province or capital. A
    // coalition of friendly countries plans together, one plan for its armies.
    const staffTargets = new Map();
    const planned = new Set();
    for (const side of sides.values()) {
      const planKey = [...(side.friends ?? [fold(side.name)])].sort().join("|");
      if (planned.has(planKey)) continue;
      planned.add(planKey);
      for (const [id, target] of staffTargetsFor(side, day)) staffTargets.set(id, target);
    }
    // The marked regions the player's armies with that order go for today.
    const objectiveTargets = objectiveTargetsFor();
    // Army groups (runtime/armyFronts.js): one plan per group for the day. The
    // strongest ready army leads; the rest march on the same goal, and one
    // that falls more than ARMY_FRONT_SUPPORT_KM behind closes up first.
    const armyFronts = normalizeArmyFronts(world.armyFronts);
    const groupTargets = new Map();
    for (const front of armyFronts) {
      const members = [...byId.values()].filter((army) => !fallen.has(army.id) && frontForArmy(armyFronts, army)?.id === front.id);
      if (!members.length) continue;
      const lead = frontLeadOf(front, members, armyStrength);
      for (const army of members) {
        const ownPoint = { lng: army.lng, lat: army.lat };
        if (!lead || front.mode === "hold") {
          groupTargets.set(army.id, { hold: true });
          continue;
        }
        const leadPoint = { lng: lead.lng, lat: lead.lat };
        const toLead = distanceKm(ownPoint, leadPoint);
        if (front.mode === "screen") {
          if (army.id === lead.id || !frontNeedsCatchUp(army, lead, toLead)) groupTargets.set(army.id, { hold: true });
          else groupTargets.set(army.id, { point: leadPoint });
          continue;
        }
        if (!front.goal) { groupTargets.set(army.id, { hold: true }); continue; }
        if (army.id === lead.id || !frontNeedsCatchUp(army, lead, toLead)) {
          if (distanceKm(ownPoint, front.goal) <= ARMY_FRONT_ARRIVED_KM) groupTargets.set(army.id, { hold: true });
          else groupTargets.set(army.id, { point: front.goal });
        } else {
          groupTargets.set(army.id, { point: leadPoint });
        }
      }
    }
    // march one day
    for (const original of armies) {
      const army = byId.get(original.id);
      if (!army || fallen.has(army.id) || army.seaVoyage) continue;
      const side = atWar(army);
      if (!side) continue;
      const myPoint = { lng: army.lng, lat: army.lat };
      const myStep = stepFor(army);
      const enemies = enemyArmiesOf(army);
      // A routed or retreating army falls back, even with a hold or dig order.
      if (army.status === "routed" || army.order === "retreat") {
        const routed = army.status === "routed";
        const atRally = routed && army.marchTo && distanceKm(myPoint, army.marchTo) <= 1;
        if (!enemies.length || atRally) {
          if (!routed) {
            if (!enemies.length) {
              byId.set(army.id, { ...army, marchTo: null, marchToName: "", status: "ready", order: "", orderTarget: null, route: [] });
            }
            continue;
          }
          // Rest at the rally point: each day gives men back; after
          // ARMY_REST_DAYS the army is ready again.
          const restDays = (army.restDays || 0) + 1;
          let next = recoverArmy({ ...army, restDays }, 1);
          if (restDays >= ARMY_REST_DAYS) {
            next = { ...next, status: "ready", restDays: 0, order: "", orderTarget: null, route: [], marchTo: null, marchToName: "", orderReply: "The army has rested and is ready again." };
          }
          byId.set(army.id, next);
          continue;
        }
        const destination = rallyFor(army, enemies, myPoint);
        const distance = distanceKm(myPoint, destination);
        if (!routed && distance <= stepDay) {
          const at = nearestPlace(places, destination);
          byId.set(army.id, { ...army, lng: destination.lng, lat: destination.lat, ...(at ? { regionId: at.regionId, regionName: at.regionName } : {}), marchTo: null, marchToName: "", route: [], order: "", orderTarget: null, status: "ready", orderReply: "The army has fallen back and holds here." });
          continue;
        }
        const blocked = Boolean(grid && crossesOpenWater(grid, myPoint, destination));
        if (routed && blocked) {
          // Cut off from its own land by the sea: the army cannot walk home, so
          // it rests where it stands, recovers, and is ready again in time.
          const restDays = (army.restDays || 0) + 1;
          let next = recoverArmy({ ...army, restDays, marchTo: null, marchToName: "" }, 1);
          if (restDays >= ARMY_REST_DAYS) {
            next = { ...next, status: "ready", restDays: 0, order: "", orderTarget: null, route: [], marchTo: null, marchToName: "", orderReply: "The army has rested and is ready again." };
          }
          byId.set(army.id, next);
          continue;
        }
        const moved = blocked ? onLand(myPoint) : onLand(moveToward(myPoint, destination, myStep));
        const at = nearestPlace(places, moved);
        const to = nearestPlace(places, destination);
        byId.set(army.id, {
          ...army,
          lng: moved.lng,
          lat: moved.lat,
          ...(at ? { regionId: at.regionId, regionName: at.regionName } : {}),
          marchTo: { lng: destination.lng, lat: destination.lat },
          marchToName: clean(destination.regionName) || clean(to?.regionName) || clean(army.marchToName),
          status: routed ? "routed" : "marching",
        });
        continue;
      }
      // A standing or dug-in army keeps its ground.
      if (army.order === "hold" || army.order === "dig") {
        if (army.marchTo || army.status === "marching") {
          byId.set(army.id, { ...army, marchTo: null, status: army.status === "marching" ? "ready" : army.status });
        }
        continue;
      }
      // A player's marked regions order: take the nearest free marked enemy
      // region dealt out by objectiveTargetsFor, then the next one. Where no
      // region is left the army stands still and keeps the order.
      if (army.order === "objective") {
        const target = objectiveTargets.get(army.id) ?? null;
        if (!target) {
          if (army.marchTo || army.marchToName || army.status === "marching") {
            byId.set(army.id, { ...army, marchTo: null, marchToName: "", status: army.status === "marching" ? "ready" : army.status });
          }
          continue;
        }
        const stepped = stepTo(army, myPoint, target, myStep, target.name);
        const moved = stepped.point;
        const place = nearestPlace(places, moved);
        byId.set(army.id, {
          ...army,
          lng: moved.lng,
          lat: moved.lat,
          marchTo: stepped.voyage ? null : { lng: (stepped.next || target).lng, lat: (stepped.next || target).lat },
          ...(stepped.route?.length ? { route: stepped.route } : { route: [] }),
          marchToName: clean(target.name) || clean(army.marchToName),
          status: stepped.blocked ? "ready" : "marching",
          ...(stepped.voyage ? { seaVoyage: stepped.voyage } : {}),
          ...(place && !stepped.voyage ? { regionId: place.regionId, regionName: place.regionName } : {}),
        });
        continue;
      }
      // A player's seize order: take enemy towns and provinces by the rules of
      // seizeTargetFor, never hunt armies, and hold when nothing is left to take.
      if (army.order === "seize") {
        const target = seizeTargetFor(army);
        if (!target) {
          byId.set(army.id, { ...army, marchTo: null, marchToName: "", status: army.status === "marching" ? "ready" : army.status });
          continue;
        }
        const stepped = stepTo(army, myPoint, target, myStep, target.name);
        const moved = stepped.point;
        const place = nearestPlace(places, moved);
        byId.set(army.id, {
          ...army,
          lng: moved.lng,
          lat: moved.lat,
          marchTo: stepped.voyage ? null : { lng: (stepped.next || target).lng, lat: (stepped.next || target).lat },
          ...(stepped.route?.length ? { route: stepped.route } : { route: [] }),
          marchToName: clean(target.name) || clean(army.marchToName),
          status: stepped.blocked ? "ready" : "marching",
          ...(stepped.voyage ? { seaVoyage: stepped.voyage } : {}),
          ...(place && !stepped.voyage ? { regionId: place.regionId, regionName: place.regionName } : {}),
        });
        continue;
      }
      // A player's advance follows its waypoints (the road) in turn.
      if (army.order === "advance") {
        let route = (army.route.length ? army.route : (army.orderTarget ? [army.orderTarget] : []))
          .map(latLngOf).filter(Boolean);
        if (!route.length) {
          byId.set(army.id, { ...army, order: "hold", status: "ready", marchTo: null, route: [] });
          continue;
        }
        // A closed border stops the army at the edge: it keeps its order and
        // waits, and moves on as soon as access is given. An open way round
        // bends the arrow along it.
        const round = wayRound(army, myPoint, route[0]);
        if (Array.isArray(round) && !round.length) {
          if (army.marchTo || army.status === "marching" || army.route.length > 1) {
            byId.set(army.id, { ...army, marchTo: null, route: [], status: "ready", orderReply: "The border is closed. Ask for military access to cross." });
          }
          continue;
        }
        if (Array.isArray(round) && round.length) route = round;
        // A waypoint across open water is reached by sea, if the army can sail.
        if (grid && crossesOpenWater(grid, myPoint, route[0])) {
          const last = route[route.length - 1];
          const voyage = canSail(army) && reachableFrom(army, last) ? voyageTo(myPoint, last, army.marchToName) : null;
          byId.set(army.id, { ...army, ...(voyage ? { seaVoyage: voyage, status: "marching" } : { status: "ready" }) });
          continue;
        }
        let remaining = myStep;
        let position = myPoint;
        let index = 0;
        let arrived = false;
        while (index < route.length) {
          const goal = route[index];
          const km = distanceKm(position, goal);
          if (km <= remaining) {
            position = onLand(goal);
            remaining -= km;
            index += 1;
            if (index >= route.length) {
              arrived = true;
              break;
            }
            if (remaining <= 0.001) break;
          } else {
            position = onLand(moveToward(position, goal, remaining));
            remaining = 0;
            break;
          }
        }
        const place = nearestPlace(places, position);
        const here = { ...army, lng: position.lng, lat: position.lat, ...(place ? { regionId: place.regionId, regionName: place.regionName } : {}) };
        if (arrived) {
          byId.set(army.id, { ...here, marchTo: null, route: [], orderTarget: null, order: "hold", status: "ready", orderReply: "We have reached the ground and hold here." });
        } else {
          const rest = route.slice(index);
          byId.set(army.id, { ...here, route: rest, orderTarget: rest[rest.length - 1], marchTo: rest[0], status: "marching" });
        }
        continue;
      }
      // An army in a group with no order of its own follows the group plan.
      const group = army.order === "attack" ? null : groupTargets.get(army.id);
      if (group) {
        if (group.hold) {
          if (army.marchTo || army.status === "marching") {
            byId.set(army.id, { ...army, marchTo: null, status: army.status === "marching" ? "ready" : army.status });
          }
          continue;
        }
        const stepped = stepTo(army, myPoint, group.point, myStep, "");
        const moved = stepped.point;
        const place = nearestPlace(places, moved);
        byId.set(army.id, {
          ...army,
          lng: moved.lng,
          lat: moved.lat,
          marchTo: stepped.voyage ? null : { lng: (stepped.next || group.point).lng, lat: (stepped.next || group.point).lat },
          ...(stepped.route?.length ? { route: stepped.route } : { route: [] }),
          status: stepped.blocked ? "ready" : "marching",
          ...(stepped.voyage ? { seaVoyage: stepped.voyage } : {}),
          ...(place && !stepped.voyage ? { regionId: place.regionId, regionName: place.regionName } : {}),
        });
        continue;
      }
      let target = null;
      if (army.order === "attack" && army.orderTargetArmyId) {
        const wanted = byId.get(army.orderTargetArmyId);
        if (wanted && !fallen.has(wanted.id) && side.enemies.has(fold(wanted.owner))) target = { lng: wanted.lng, lat: wanted.lat };
      }
      if (!target) target = staffTargets.get(army.id) || null;
      if (!target) continue;
      const stepped = stepTo(army, myPoint, target, myStep, target.name || target.regionName);
      const moved = stepped.point;
      const place = nearestPlace(places, moved);
      byId.set(army.id, {
        ...army,
        lng: moved.lng,
        lat: moved.lat,
        marchTo: stepped.voyage ? null : { lng: (stepped.next || target).lng, lat: (stepped.next || target).lat },
        ...(stepped.route?.length ? { route: stepped.route } : { route: [] }),
        status: stepped.blocked ? "ready" : "marching",
        ...(stepped.voyage ? { seaVoyage: stepped.voyage } : {}),
        ...(place && !stepped.voyage ? { regionId: place.regionId, regionName: place.regionName } : {}),
      });
    }

    // fight: a player's attack order goes first
    for (const original of armies) {
      const army = byId.get(original.id);
      if (!army || fought.has(army.id) || fallen.has(army.id)) continue;
      if (army.order !== "attack" || !army.orderTargetArmyId) continue;
      const side = atWar(army);
      if (!side) continue;
      const enemy = byId.get(army.orderTargetArmyId);
      if (!enemy || enemy.id === army.id || fought.has(enemy.id) || fallen.has(enemy.id)) continue;
      if (!side.enemies.has(fold(enemy.owner))) continue;
      if (distanceKm({ lng: army.lng, lat: army.lat }, { lng: enemy.lng, lat: enemy.lat }) > meetingKm) continue;
      fightPair(army, enemy, day, dateStr);
    }
    // fight: any other enemies that met. A routed army never starts a fight,
    // but an enemy army on the march that catches a routed one fights it again.
    for (const original of armies) {
      let army = byId.get(original.id);
      if (!army || fought.has(army.id) || fallen.has(army.id)) continue;
      if (army.status === "routed") continue;
      let side = atWar(army);
      if (!side) continue;
      const myPoint = { lng: army.lng, lat: army.lat };
      let enemy = null;
      let best = Infinity;
      for (const other of byId.values()) {
        if (other.id === army.id || fought.has(other.id) || fallen.has(other.id)) continue;
        if (!side.enemies.has(fold(other.owner))) continue;
        if (other.status === "routed") {
          // A holding or dug-in army lets a beaten enemy go; an army on the march pursues it.
          if (army.order === "hold" || army.order === "dig") continue;
        }
        const km = distanceKm(myPoint, { lng: other.lng, lat: other.lat });
        if (km <= meetingKm && km < best) {
          best = km;
          enemy = other;
        }
      }
      if (!enemy) continue;
      fightPair(army, enemy, day, dateStr);
    }

    stepSieges(day, dateStr);
    const dayChanged = battles.length !== battlesAtStart
      || sieges.length !== siegesAtStart
      || list(occupationsNow()).length !== occupationsAtStart
      || siegeProgressAtStart !== sieges.map((entry) => `${entry.city}|${entry.progress}`).join(";");
    if (day === days - 1 || (day + 1) % stride === 0 || timelineDays.has(day) || dayChanged) {
      recordFrame(day, dateStr);
    }
  }

  for (const side of sides.values()) {
    const points = blockadeWeariness.get(fold(side.name)) ?? 0;
    if (points > 0) addWeariness(side.name, points);
  }

  return {
    battles,
    sieges,
    captured: capturedNow,
    weariness,
    wearinessChanged,
    fallen,
    fought,
    byId,
    timeline: { fromDate: startDate || toDate, toDate, frames },
  };
};
