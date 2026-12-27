/*! Open Historia — war at sea in the "army" war style: fleets, blockade, its cost © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The named-armies war style fights its land war in Game/AI/armyTurn.js. This
// gives that style ships and blockade, using the same rules as the war at sea
// (runtime/naval/blockade.js):
//
//   fleets       a country at war that has a coast and a navy (its military
//                figures' sea arm above 0) and no fleet is given a Home Fleet
//                in the water off its own coast. A fleet is a world unit of
//                type "naval", so the war room can command it (fleetOps.js).
//   sailing      a fleet under a standing order sails toward it over the
//                days of the period. A fleet of a country nobody plays that
//                has the stronger navy at sea takes the blockade posture and
//                makes for the enemy coast nearest it; a weaker navy patrols.
//   blockade     a fleet in the posture "blockade", lying within its reach
//                of an enemy coast, closes the coast's places (blockade.js
//                dayPressure). Enemy fleets in reach tie down part of it. The
//                share of the coast closed times the country's sea trade is
//                the blockade's pressure, 0 to 1, and the world keeps it
//                (world.blockades) with the days it has stood.
//   economy      what the blockade costs the blockaded country is taken off
//                its sheet: GDP and its budget balance (gdpUnderBlockade,
//                budgetUnderBlockade).
//   land war     shortageOfBlockade gives how short the blockade leaves the
//                country on land (0 to 1): Game/AI/armyField.js uses it to
//                shorten its armies' supply reach, wear them down and raise
//                its war weariness.
//
// Pure apart from the ownership helpers it reads; loads under plain Node.

import {
  BLOCKADE_CLOSES,
  BLOCKADE_LEAST,
  budgetUnderBlockade,
  gdpUnderBlockade,
  normalizeBlockades,
  seaShareOf,
  shortageOfBlockade,
  withTurnBlockades,
} from "./blockade.js";
// How far apart hostile fleets can fight, in km, by era (before 1500, 1500 to
// 1849, 1850 to 1944, from 1945): the war-at-sea engine's table (the old
// runtime/naval/engine.js, which the forces engine replaced).
const NAVAL_REACH_KM = Object.freeze([150, 300, 600, 900]);
import { isCoastal, pointKm, seaPowerFor } from "../armyManoeuvre.js";
import { diffGameDays, parseGameDate } from "../gameDates.js";
import { regionBaseOwner } from "../ownerNames.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => clean(value).toLowerCase();
const list = (value) => (Array.isArray(value) ? value : []);
const clamp = (value, least, most) => Math.min(most, Math.max(least, value));
const slug = (name) => fold(name).replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "") || "state";

// A fleet commissioned for a country that had none, and how many days after it
// last had one (or lost the last of one) it is given another: a navy takes years.
export const ARMY_FLEET_REBUILD_DAYS = 1095;
const FLEET_KM_PER_DAY = Object.freeze([130, 200, 480, 750]);
const FLEET_KINDS_BY_ERA = Object.freeze([
  "galleys and transports",
  "ships of the line and frigates",
  "battleships, cruisers and destroyers",
  "carriers, destroyers and submarines",
]);
// What a blockading fleet's strength is against the weight that closes a place.
const FLEET_SPEED_OF_SEA = 50;
// The era of a date, from its year: 0 before 1500, 1 1500 to 1849, 2 1850 to
// 1944, 3 from 1945 (the same bands as runtime/naval/engine.js).
export const navalEraOf = (date = "") => {
  const year = parseGameDate(date)?.year;
  if (!Number.isFinite(year)) return 2;
  if (year < 1500) return 0;
  if (year < 1850) return 1;
  if (year < 1945) return 2;
  return 3;
};

// How far a blockading fleet commands the water in its age, in km.
export const armyBlockadeReachKm = (date = "") => NAVAL_REACH_KM[navalEraOf(date)];

// The countries at war, by folded name: { key -> { name, enemies: Map(folded -> name) } }.
const warSides = (world) => {
  const sides = new Map();
  const add = (country, enemies) => {
    const name = clean(country);
    const key = fold(name);
    if (!key) return;
    if (!sides.has(key)) sides.set(key, { name, enemies: new Map() });
    const side = sides.get(key);
    for (const other of enemies) {
      const otherName = clean(other);
      if (!otherName || fold(otherName) === key) continue;
      side.enemies.set(fold(otherName), otherName);
    }
  };
  for (const war of list(world?.wars)) {
    if (fold(war?.status || "active") !== "active") continue;
    const a = list(war?.sideA).map(clean).filter(Boolean);
    const b = list(war?.sideB).map(clean).filter(Boolean);
    for (const name of a) add(name, b);
    for (const name of b) add(name, a);
  }
  return sides;
};

// The land a country holds outright on the map: its ownership override wins,
// else the owner the region catalog bakes in. A province it only occupies does
// not count as its own coast.
const heldPlaces = (country, places, ownership = {}) => {
  const key = fold(country);
  if (!key) return [];
  const overrides = ownership && typeof ownership === "object" ? ownership : {};
  return list(places).filter((entry) => {
    const lng = Number(entry?.lng);
    const lat = Number(entry?.lat);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
    const id = clean(entry?.id);
    const owner = id && Object.prototype.hasOwnProperty.call(overrides, id) ? overrides[id] : regionBaseOwner(entry) ?? entry?.country;
    return fold(owner) === key;
  });
};

// The code that groups a place with its country's main regions: its
// countryCode, else the part of its id before the dot (FRA.1_1 -> FRA).
const homeCodeOf = (entry) => {
  const code = clean(entry?.countryCode).toUpperCase();
  if (code) return code;
  const id = clean(entry?.id);
  const head = id.includes(".") ? id.slice(0, id.indexOf(".")) : "";
  return /^[A-Za-z]{2,4}$/.test(head) ? head.toUpperCase() : "";
};

// A country's homeland places: the places it holds whose own country on the
// map is itself, and within those the largest family by country code. France's
// mainland (FRA) is kept and its overseas territories (MYT, SPM, ATF ...) are
// left out, so a blockade is laid off the mainland coast. Falls back on all it
// holds where the catalog bakes no homeland or no code.
const homelandPlaces = (country, places, ownership) => {
  const held = heldPlaces(country, places, ownership);
  const key = fold(country);
  const home = held.filter((entry) => fold(entry?.country) === key);
  const pool = home.length ? home : held;
  const scores = new Map();
  for (const entry of pool) {
    const code = homeCodeOf(entry);
    if (!code) continue;
    const bounds = entry?.bounds;
    let area = 0;
    if (Array.isArray(bounds) && bounds.length === 2 && Array.isArray(bounds[0]) && Array.isArray(bounds[1])) {
      const [west, south, east, north] = [Number(bounds[0][0]), Number(bounds[0][1]), Number(bounds[1][0]), Number(bounds[1][1])];
      if ([west, south, east, north].every(Number.isFinite)) area = Math.max(0, east - west) * Math.max(0, north - south);
    }
    const row = scores.get(code) ?? { area: 0, count: 0 };
    row.area += area;
    row.count += 1;
    scores.set(code, row);
  }
  if (!scores.size) return pool;
  // The main homeland is the family that covers the most ground (France's
  // mainland, not Mayotte's many small communes or a far island); place count
  // breaks a tie where the catalog gives no bounds.
  const major = [...scores.entries()].sort((a, b) => b[1].area - a[1].area || b[1].count - a[1].count || a[0].localeCompare(b[0]))[0][0];
  const main = pool.filter((entry) => homeCodeOf(entry) === major);
  return main.length ? main : pool;
};

// A country's coast for blockade: the places on its homeland beside the sea,
// and how much of its trade goes by sea (blockade.js seaShareOf: its coastal
// places against the inland ones it holds). No coast, no blockade to lay.
export const blockadeCoastOf = (country, { places = [], ownership = {}, grid = null } = {}) => {
  if (!grid) return { stations: [], seaShare: 0 };
  const held = homelandPlaces(country, places, ownership);
  const coastal = held.filter((entry) => isCoastal(grid, { lng: Number(entry.lng), lat: Number(entry.lat) }));
  if (!coastal.length) return { stations: [], seaShare: 0 };
  const stations = coastal.map((entry) => [Number(entry.lng), Number(entry.lat)]);
  return { stations, seaShare: seaShareOf(stations.length, Math.max(0, held.length - stations.length)) };
};

const cellOf = (grid, lng, lat) => ({
  col: clamp(Math.floor((lng + 180) / grid.cell), 0, grid.cols - 1),
  row: clamp(Math.floor((lat + 90) / grid.cell), 0, grid.rows - 1),
});
const cellIsWater = (grid, col, row) => {
  if (col < 0 || col >= grid.cols || row < 0 || row >= grid.rows) return false;
  const index = row * grid.cols + col;
  return (grid.bytes[index >> 3] & (1 << (index & 7))) === 0;
};
const cellCentre = (grid, col, row) => ({
  lng: Math.round((-180 + (col + 0.5) * grid.cell) * 10000) / 10000,
  lat: Math.round((-90 + (row + 0.5) * grid.cell) * 10000) / 10000,
});

// Open water off a country's coast: the water cell nearest one of its coastal
// places (within 24 cells, about 600 km on the stock grid). null when none.
export const homeWaterFor = (country, { places = [], ownership = {}, grid = null } = {}) => {
  if (!grid) return null;
  const held = homelandPlaces(country, places, ownership);
  const coastal = held.filter((entry) => isCoastal(grid, { lng: Number(entry.lng), lat: Number(entry.lat) }));
  const pool = coastal.length ? coastal : held;
  let best = null;
  let bestKm = Infinity;
  for (const entry of pool) {
    const point = { lng: Number(entry.lng), lat: Number(entry.lat) };
    const { col, row } = cellOf(grid, point.lng, point.lat);
    for (let ring = 1; ring <= 24; ring += 1) {
      let found = null;
      let foundKm = Infinity;
      for (let dy = -ring; dy <= ring; dy += 1) {
        for (let dx = -ring; dx <= ring; dx += 1) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
          if (!cellIsWater(grid, col + dx, row + dy)) continue;
          const centre = cellCentre(grid, col + dx, row + dy);
          const km = pointKm(point, centre);
          if (km < foundKm) {
            foundKm = km;
            found = centre;
          }
        }
      }
      if (found) {
        if (foundKm < bestKm) {
          bestKm = foundKm;
          best = found;
        }
        break;
      }
    }
  }
  return best;
};

// A fleet of a country at war that has a coast, a navy and no fleet of its
// own: its Home Fleet in the water off its coast. A country given one (or whose
// last fleet was lost) waits ARMY_FLEET_REBUILD_DAYS before another.
// Returns { units, naviesRaised, added }.
export const commissionFleets = (world, { places = [], landGrid = null, fromDate = "", ownership = {} } = {}) => {
  const units = list(world?.units).map((unit) => unit);
  const raised = list(world?.naviesRaised).filter((entry) => clean(entry?.country) && clean(entry?.date)).map((entry) => ({ country: clean(entry.country), date: clean(entry.date) }));
  const sides = warSides(world);
  const added = [];
  if (!sides.size || !landGrid) return { units, naviesRaised: raised, added };
  const sailors = new Set(units.filter((unit) => unit && fold(unit.type) === "naval").map((unit) => fold(unit.ownerCode)));
  const lastGiven = new Map(raised.map((entry) => [fold(entry.country), entry.date]));
  const era = navalEraOf(fromDate);
  for (const [key, side] of sides) {
    if (sailors.has(key)) continue;
    // A navy of its own: its military figures' sea arm must be above 0.
    let sea = 50;
    try {
      sea = seaPowerFor(world, side.name);
    } catch {
      sea = 50;
    }
    if (!(sea > 0)) continue;
    const since = lastGiven.get(key);
    if (since && Number.isFinite(diffGameDays(since, fromDate)) && diffGameDays(since, fromDate) < ARMY_FLEET_REBUILD_DAYS) continue;
    const home = homeWaterFor(side.name, { places, ownership, grid: landGrid });
    if (!home) continue;
    const unit = {
      id: `fleet-${slug(side.name)}-${clean(fromDate) || "start"}`,
      name: `${side.name} Home Fleet`,
      type: "naval",
      ownerCode: side.name,
      strength: Math.round(clamp(30 + sea * 0.7, 30, 100)),
      lng: home.lng,
      lat: home.lat,
      status: "idle",
      posture: "patrol",
      composition: FLEET_KINDS_BY_ERA[era],
      source: "ai",
      created: clean(fromDate),
    };
    units.push(unit);
    added.push(unit);
    sailors.add(key);
    raised.push({ country: side.name, date: clean(fromDate) });
    lastGiven.set(key, clean(fromDate));
  }
  return { units, naviesRaised: raised.slice(-120), added };
};

const moveToward = (from, to, km) => {
  const far = pointKm(from, to);
  if (!(far > 0.001)) return { lng: to.lng, lat: to.lat };
  const share = Math.min(1, km / far);
  return { lng: from.lng + (to.lng - from.lng) * share, lat: from.lat + (to.lat - from.lat) * share };
};

// The world's fleets after the period's sailing. A fleet under a standing
// order (war room) sails toward it by its age's speed over the days of the
// period; when it is within reach of its station it stops there. A fleet of a
// country nobody plays takes the blockade posture when its navy is clearly the
// stronger at sea and makes for the enemy coast nearest it; a weaker navy
// patrols.
export const sailFleets = (world, { units = [], fromDate = "", days = 1, places = [], landGrid = null, ownership = {}, playerCountry = "" } = {}) => {
  const sides = warSides(world);
  if (!sides.size || !landGrid || !(days > 0)) return units.slice();
  const era = navalEraOf(fromDate);
  const stepKm = FLEET_KM_PER_DAY[era] * Math.max(1, days);
  const reachKm = NAVAL_REACH_KM[era];
  const orders = new Map(list(world?.pendingUnitOrders).filter((entry) => entry && typeof entry === "object").map((entry) => [clean(entry.unitId), entry]));
  const player = fold(playerCountry);
  const seaCache = new Map();
  const seaOf = (country) => {
    const key = fold(country);
    if (!seaCache.has(key)) {
      let value = 50;
      try {
        value = seaPowerFor(world, country);
      } catch {
        value = 50;
      }
      seaCache.set(key, value);
    }
    return seaCache.get(key);
  };
  const out = units.map((unit) => (unit && typeof unit === "object" ? { ...unit } : unit));
  // Every fleet at war: first those under the war room's orders, then the AI's own choices.
  for (const unit of out) {
    if (!unit || fold(unit.type) !== "naval" || !(Number(unit.strength) > 0)) continue;
    const key = fold(unit.ownerCode);
    const side = sides.get(key);
    if (!side || !Number.isFinite(Number(unit.lng)) || !Number.isFinite(Number(unit.lat))) continue;
    if (clean(unit.committedTo)) continue;
    const order = orders.get(clean(unit.id));
    if (order && Number.isFinite(Number(order.toLng)) && Number.isFinite(Number(order.toLat))) {
      const here = { lng: Number(unit.lng), lat: Number(unit.lat) };
      const to = { lng: Number(order.toLng), lat: Number(order.toLat) };
      const far = pointKm(here, to);
      // A move order stops on arrival; a patrol station is reached and kept.
      if (far > 1) {
        const step = fold(order.kind) === "patrol" ? Math.min(far, stepKm) : stepKm;
        const moved = moveToward(here, to, step);
        unit.lng = Math.round(moved.lng * 10000) / 10000;
        unit.lat = Math.round(moved.lat * 10000) / 10000;
      }
      continue;
    }
    if (key === player) continue;
    if (["blockade", "withdrawing", "holding"].includes(fold(unit.posture))) continue;
    // The strongest enemy at sea, and the enemy coast nearest this fleet.
    let strongest = 0;
    let target = null;
    let targetKm = Infinity;
    for (const [enemyKey, enemyName] of side.enemies) {
      strongest = Math.max(strongest, seaOf(enemyName));
      const coast = blockadeCoastOf(enemyName, { places, ownership, grid: landGrid });
      for (const [lng, lat] of coast.stations) {
        const km = pointKm({ lng: Number(unit.lng), lat: Number(unit.lat) }, { lng, lat });
        if (km < targetKm) {
          targetKm = km;
          target = { name: enemyName, lng, lat };
        }
      }
    }
    if (target && seaOf(unit.ownerCode) > strongest * 1.15) {
      // Sail to open water just off the nearest enemy coast place, then blockade.
      unit.posture = "blockade";
      if (targetKm > reachKm) {
        const seaPoint = homeWaterFor(target.name, { places, ownership, grid: landGrid }) ?? { lng: target.lng, lat: target.lat };
        const moved = moveToward({ lng: Number(unit.lng), lat: Number(unit.lat) }, seaPoint, stepKm);
        unit.lng = Math.round(moved.lng * 10000) / 10000;
        unit.lat = Math.round(moved.lat * 10000) / 10000;
      }
    } else if (fold(unit.posture) === "assaulting") {
      unit.posture = "patrol";
    }
  }
  return out;
};

// What one fleet brings to a blockade: its strength times its country's sea
// power against 50 (a country with no navy brings nothing).
const fleetWeight = (world, unit, seaPower) => {
  if (!(Number(unit?.strength) > 0) || !(seaPower > 0)) return 0;
  return Number(unit.strength) * (seaPower / FLEET_SPEED_OF_SEA);
};

// The period's blockades: for each country at war, the share of its coast its
// enemies' blockading fleets close within their reach, less what its own
// fleets tie down, times the share of its trade that goes by sea.
export const blockadePeriodOf = (world, { units = [], places = [], landGrid = null, ownership = {}, date = "", days = 1, blockades: standing = [] } = {}) => {
  const sides = warSides(world);
  if (!sides.size || !landGrid || !(days > 0)) return [];
  const reachKm = armyBlockadeReachKm(date);
  const seaCache = new Map();
  const seaOf = (country) => {
    const key = fold(country);
    if (!seaCache.has(key)) {
      let value = 50;
      try {
        value = seaPowerFor(world, country);
      } catch {
        value = 50;
      }
      seaCache.set(key, value);
    }
    return seaCache.get(key);
  };
  const fleets = list(units).filter((unit) => unit && fold(unit.type) === "naval" && Number(unit.strength) > 0 && !clean(unit.committedTo) && Number.isFinite(Number(unit.lng)) && Number.isFinite(Number(unit.lat)));
  const folded = new Map(standing.map((entry) => [fold(entry?.country), entry]));
  const out = [];
  for (const [key, side] of sides) {
    const coast = blockadeCoastOf(side.name, { places, ownership, grid: landGrid });
    if (!coast.stations.length) continue;
    const blockaders = [];
    for (const fleet of fleets) {
      if (fold(fleet.posture) !== "blockade") continue;
      const ownerSide = sides.get(fold(fleet.ownerCode));
      if (!ownerSide || !ownerSide.enemies.has(key)) continue;
      const mine = fleetWeight(world, fleet, seaOf(fleet.ownerCode));
      if (!(mine > 0)) continue;
      const at = { lng: Number(fleet.lng), lat: Number(fleet.lat) };
      // Its enemies' fleets in reach of it tie down part of what it can close.
      let tied = 0;
      for (const other of fleets) {
        if (fold(other.ownerCode) === fold(fleet.ownerCode) || fold(other.posture) === "withdrawing") continue;
        const otherSide = sides.get(fold(other.ownerCode));
        if (!otherSide || !otherSide.enemies.has(fold(fleet.ownerCode))) continue;
        if (pointKm(at, { lng: Number(other.lng), lat: Number(other.lat) }) > reachKm) continue;
        tied += fleetWeight(world, other, seaOf(other.ownerCode)) * 0.8;
      }
      const weight = (mine * mine) / (mine + tied);
      if (weight > 0) blockaders.push({ lng: at.lng, lat: at.lat, weight, owner: clean(fleet.ownerCode) });
    }
    if (!blockaders.length) continue;
    let closed = 0;
    let covered = 0;
    for (const [lng, lat] of coast.stations) {
      let weight = 0;
      for (const row of blockaders) if (pointKm({ lng, lat }, { lng: row.lng, lat: row.lat }) <= reachKm) weight += row.weight;
      if (weight > 0) covered += 1;
      closed += Math.min(1, weight / BLOCKADE_CLOSES);
    }
    const pressure = Math.round(((coast.seaShare * closed) / coast.stations.length) * 1000) / 1000;
    if (!(pressure >= BLOCKADE_LEAST)) continue;
    const was = folded.get(key);
    const by = [...new Set(blockaders.map((row) => row.owner))].sort();
    out.push({
      country: was?.country ? clean(was.country) : side.name,
      by,
      pressure,
      covered: Math.round((covered / coast.stations.length) * 1000) / 1000,
      days: Math.max(1, Math.round(days)),
    });
  }
  return out;
};

// What the period's blockades take off a country's economy sheet (gdpUnderBlockade,
// budgetUnderBlockade). Returns the new countryStats object, or null when
// nothing changed.
export const withArmyBlockadeEconomy = (world, period = [], days = 0) => {
  const laid = list(period).filter((entry) => clean(entry?.country) && Number(entry.pressure) > 0);
  if (!laid.length || !(days > 0) || !world?.countryStats || typeof world.countryStats !== "object") return null;
  const next = { ...world.countryStats };
  const keys = new Map(Object.keys(next).map((key) => [fold(key), key]));
  let changed = false;
  for (const entry of laid) {
    const key = keys.get(fold(entry.country));
    const economy = key ? next[key]?.economy : null;
    if (!economy) continue;
    const gdp = Number(economy.gdp);
    const gdpAfter = gdp > 0 ? Math.max(1, Math.round(gdpUnderBlockade(gdp, entry.pressure, days))) : null;
    const head = Number(economy.gdpPerCapita);
    const balance = economy.budgetBalance === null || economy.budgetBalance === undefined || economy.budgetBalance === "" ? NaN : Number(economy.budgetBalance);
    const balanceAfter = Number.isFinite(balance) ? Math.round(budgetUnderBlockade(balance, entry.pressure, days) * 100) / 100 : null;
    const write = {
      ...(gdpAfter !== null && gdpAfter < gdp ? { gdp: gdpAfter, ...(head > 0 ? { gdpPerCapita: Math.round(((head * gdpAfter) / gdp) * 100) / 100 } : {}) } : {}),
      ...(balanceAfter !== null && balanceAfter < balance ? { budgetBalance: balanceAfter } : {}),
    };
    if (!Object.keys(write).length) continue;
    next[key] = { ...next[key], economy: { ...economy, ...write } };
    changed = true;
  }
  return changed ? next : null;
};

// Runs the period's war at sea for the "army" war style: commissions fleets,
// sails them, works out the blockades, keeps them in the world and takes their
// cost off the blockaded countries' economies.
// Returns { units, naviesRaised, blockades, periodBlockades, countryStats,
//           shortageOf(country) } where blockades/countryStats are undefined
// when unchanged, and shortageOf(country) is 0 to 1 (shortageOfBlockade of the
// world's blockades after this period).
export const runArmyBlockade = (world, { fromDate = "", toDate = "", days = 1, places = [], landGrid = null, playerCountry = "" } = {}) => {
  const sides = warSides(world);
  const ownership = world?.regionOwnershipOverrides && typeof world.regionOwnershipOverrides === "object" ? world.regionOwnershipOverrides : {};
  if (!sides.size) {
    const had = list(world?.blockades).length > 0;
    return {
      units: world?.units,
      naviesRaised: world?.naviesRaised,
      blockades: had ? [] : undefined,
      periodBlockades: [],
      countryStats: undefined,
      shortageOf: () => 0,
    };
  }
  const hired = commissionFleets(world, { places, landGrid, fromDate, ownership });
  const before = list(world?.units);
  const unitsDiffer = hired.units.length !== before.length || hired.units.some((unit, index) => unit !== before[index]);
  const units = sailFleets(world, { units: hired.units, fromDate, days, places, landGrid, ownership, playerCountry });
  const sailed = unitsDiffer || units.some((unit, index) => unit !== hired.units[index]);
  const periodBlockades = blockadePeriodOf({ ...world, units }, { units, places, landGrid, ownership, date: toDate || fromDate, days, blockades: world?.blockades });
  const blockades = withTurnBlockades(world?.blockades, periodBlockades, fromDate);
  const blockadesDiffer = JSON.stringify(blockades) !== JSON.stringify(normalizeBlockades(world?.blockades));
  const countryStats = withArmyBlockadeEconomy(world, periodBlockades, days) ?? undefined;
  const byCountry = new Map(blockades.map((entry) => [fold(entry.country), shortageOfBlockade(entry)]));
  const raisedDiffer = JSON.stringify(hired.naviesRaised) !== JSON.stringify(list(world?.naviesRaised));
  return {
    units: sailed ? units : world?.units,
    naviesRaised: raisedDiffer ? hired.naviesRaised : world?.naviesRaised,
    blockades: blockadesDiffer ? blockades : undefined,
    periodBlockades,
    countryStats,
    shortageOf: (country) => byCountry.get(fold(country)) ?? 0,
  };
};
