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
//           fights it again.
//   rest    a routed army falls back to its rally point: the nearest place of
//           its own country or an ally's in the direction away from the enemy
//           (and never on toward the enemy). It rests there ARMY_REST_DAYS
//           days, getting men back each day (recoverArmy), then it is ready.
//   siege   a standing army within ARMY_SIEGE_KM of an enemy capital or major
//           city besieges it (world.armySieges). The siege gains
//           siegeProgressPerDay each day; at 100 the city falls, its province
//           is occupied and, for a capital, its country's war weariness rises
//           (ARMY_CAPITAL_WEARINESS). A relieving army near the city, or the
//           besieger's defeat or departure, ends the siege.
//
// Pure apart from the ownership changes it makes through the helpers handed
// in (holdProvince, dropOccupation, occupationOf). Loads under plain Node.

import {
  ARMY_CAPITAL_WEARINESS,
  ARMY_MAJOR_CITY_POP,
  ARMY_REINFORCE_KM,
  ARMY_REINFORCEMENTS_MOST,
  ARMY_REST_DAYS,
  ARMY_SIEGE_KM,
  ARMY_SIEGE_PROGRESS_PER_DAY,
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

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => clean(value).toLowerCase();
const list = (value) => (Array.isArray(value) ? value : []);
const clamp = (value, least, most) => Math.min(most, Math.max(least, value));

// How far ahead of a falling-back army its rally point is looked for, past one
// day's march.
const ARMY_RALLY_LOOK_KM = 300;
// A staff army only goes for an enemy field army when its strength is at least
// this share of the enemy's; a weaker army seeks provinces instead.
const ARMY_ENGAGE_SHARE = 0.9;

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
  objectiveAfter = (army) => army.objective,
  battles: previousBattles = [],
  armies: starting = [],
  tools = {},
} = {}) => {
  const { distanceKm, moveToward, retreatPoint, confinedRetreatPoint, nearestPlace, homeOf, retreatCountriesOf, meetingKm = 180 } = tools;
  const atWar = (army) => sides.get(fold(army.owner)) ?? null;
  const armies = list(starting).filter(Boolean);
  const byId = new Map(armies.map((army) => [army.id, army]));
  const battles = list(previousBattles);
  const takenIds = new Set(battles.map((battle) => battle.id));
  const fought = new Set();
  const fallen = new Set();
  const stepDay = Number(tools.stepKm) > 0 ? tools.stepKm : 35;
  const gunpowder = clean(limits?.id) !== "before-1500";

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

  // ---- helpers -------------------------------------------------------------------------
  const enemyArmiesOf = (army) => {
    const side = atWar(army);
    if (!side) return [];
    const out = [];
    for (const other of byId.values()) {
      if (other.id === army.id || fallen.has(other.id)) continue;
      if (!side.enemies.has(fold(other.owner))) continue;
      out.push(other);
    }
    return out;
  };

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
  const staffTargetsFor = (side) => {
    const targets = new Map();
    const key = fold(side.name);
    const ownLand = retreatCountriesOf(world, side.name);
    const staffArmies = [...byId.values()]
      .filter((army) => (
        !fallen.has(army.id) && army.status !== "routed" && fold(army.owner) === key
        && !["hold", "dig", "retreat", "advance"].includes(army.order)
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
      let enemyTarget = null;
      let enemyKm = Infinity;
      for (const other of byId.values()) {
        if (other.id === army.id || fallen.has(other.id) || takenArmies.has(other.id)) continue;
        if (other.status === "routed" || !side.enemies.has(fold(other.owner))) continue;
        if (!(mineStrength > 0 && mineStrength >= armyStrength(other) * ARMY_ENGAGE_SHARE)) continue;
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
    return targets;
  };

  // ---- fight ---------------------------------------------------------------------------
  // Fights one battle between `army` (attacker) and `enemy` (defender), with
  // the nearby friendly armies of either side that join in.
  const fightPair = (army, enemy) => {
    if (!army || !enemy || fallen.has(army.id) || fallen.has(enemy.id) || fought.has(army.id) || fought.has(enemy.id)) return;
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
        if (fallen.has(other.id) || fought.has(other.id) || other.status === "routed") continue;
        if (fold(other.owner) !== fold(main.owner)) continue;
        const km = distanceKm(midpoint, { lng: other.lng, lat: other.lat });
        if (km > ARMY_REINFORCE_KM) continue;
        out.push({ other, km });
      }
      return out.sort((a, b) => a.km - b.km).slice(0, ARMY_REINFORCEMENTS_MOST).map((entry) => entry.other);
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
      date: toDate,
      takenNames: battles.map((entry) => entry?.name).filter(Boolean),
      bonus: { defender: enemy.order === "dig" ? 1.35 : 1.15 },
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
          });
        }
      }
    }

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
      const after = applySharedLossToArmy(helper, share, { routed: lost });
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
  const finishSiege = (siege, army, city) => {
    const owner = cityOwnerNow(city) || siege.owner;
    const record = normalizeArmySiege({
      ...siege,
      owner,
      progress: 100,
      captured: true,
      capturedDate: toDate,
      lastDate: toDate,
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
          });
        }
      }
    }
    // A captured capital is a hard blow: its country is pushed hard toward peace.
    if (record.capital) addWeariness(owner, ARMY_CAPITAL_WEARINESS);
    return record;
  };

  const stepSieges = () => {
    if (!warCities.length) return;
    const next = [];
    for (const siege of sieges) {
      if (siege.captured) {
        next.push(siege);
        continue;
      }
      const army = byId.get(siege.armyId);
      const city = warCities.find((entry) => fold(entry.name) === fold(siege.city));
      const owner = city ? cityOwnerNow(city) : "";
      const armySide = army ? atWar(army) : null;
      if (!army || fallen.has(army.id) || army.status === "routed" || !armySide || !city || !owner
        || fold(army.owner) !== fold(siege.besieger) || !armySide.enemies.has(fold(owner))
        || distanceKm(army, city) > ARMY_SIEGE_KM) {
        continue; // abandoned: the besieger is gone, beaten, at peace or marched off
      }
      // A relieving army of the city's owner or its allies near the city breaks the siege.
      const defenders = retreatCountriesOf(world, owner);
      const relieved = [...byId.values()].some((other) => (
        !fallen.has(other.id) && other.id !== army.id && other.status !== "routed"
        && armySide.enemies.has(fold(other.owner)) && defenders.has(fold(other.owner))
        && distanceKm(city, { lng: other.lng, lat: other.lat }) <= meetingKm
      ));
      if (relieved) continue;
      const progress = Math.min(100, Math.round((siege.progress + siegeProgressPerDay(army, { gunpowder })) * 10) / 10);
      const updated = { ...siege, owner, progress, lastDate: toDate };
      if (progress >= 100) {
        const captured = finishSiege(updated, army, city);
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
        // A relieving army near the city keeps a siege from being laid at all.
        const defenders = retreatCountriesOf(world, owner);
        const guarded = [...byId.values()].some((other) => (
          !fallen.has(other.id) && other.id !== army.id && other.status !== "routed"
          && side.enemies.has(fold(other.owner)) && defenders.has(fold(other.owner))
          && distanceKm(city, { lng: other.lng, lat: other.lat }) <= meetingKm
        ));
        if (guarded) continue;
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
          capital: city.capital,
          progress: 0,
          since: toDate,
          lastDate: toDate,
        });
        if (!fresh) continue;
        // A siege never falls on the day it begins: one day's gain is a small
        // share, at most a quarter of the city even with the best guns.
        const progress = clamp(siegeProgressPerDay(army, { gunpowder }), 0, 25);
        next.push({ ...fresh, progress: Math.round(progress * 10) / 10 });
      }
    }
    sieges = next;
  };

  // ---- the days ------------------------------------------------------------------------
  for (let day = 0; day < days; day += 1) {
    // The staff sets each side's targets for the day before anyone moves, so
    // no two friendly armies march on the same army, province or capital.
    const staffTargets = new Map();
    for (const side of sides.values()) {
      for (const [id, target] of staffTargetsFor(side)) staffTargets.set(id, target);
    }
    // march one day
    for (const original of armies) {
      const army = byId.get(original.id);
      if (!army || fallen.has(army.id)) continue;
      const side = atWar(army);
      if (!side) continue;
      const myPoint = { lng: army.lng, lat: army.lat };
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
        const moved = onLand(moveToward(myPoint, destination, stepDay));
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
      // A player's advance follows its waypoints (the road) in turn.
      if (army.order === "advance") {
        const route = (army.route.length ? army.route : (army.orderTarget ? [army.orderTarget] : []))
          .map(latLngOf).filter(Boolean);
        if (!route.length) {
          byId.set(army.id, { ...army, order: "hold", status: "ready", marchTo: null, route: [] });
          continue;
        }
        let remaining = stepDay;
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
      let target = null;
      if (army.order === "attack" && army.orderTargetArmyId) {
        const wanted = byId.get(army.orderTargetArmyId);
        if (wanted && !fallen.has(wanted.id) && side.enemies.has(fold(wanted.owner))) target = { lng: wanted.lng, lat: wanted.lat };
      }
      if (!target) target = staffTargets.get(army.id) || null;
      if (!target) continue;
      const moved = onLand(moveToward(myPoint, target, stepDay));
      const place = nearestPlace(places, moved);
      byId.set(army.id, {
        ...army,
        lng: moved.lng,
        lat: moved.lat,
        marchTo: { lng: target.lng, lat: target.lat },
        status: "marching",
        ...(place ? { regionId: place.regionId, regionName: place.regionName } : {}),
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
      fightPair(army, enemy);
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
      fightPair(army, enemy);
    }

    stepSieges();
  }

  return { battles, sieges, captured: capturedNow, weariness, wearinessChanged, fallen, fought, byId };
};
