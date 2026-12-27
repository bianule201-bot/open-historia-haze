/*! Open Historia — the live view of a war in progress: sides, armies, sieges, ground and battles © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The War overview panel (GameUI/warOverview.jsx) reads this. It is the live
// counterpart of runtime/warSummary.js (the record of a war when it ends):
// armies still in the field, sieges under way, occupied provinces, recent
// battles and war weariness, grouped by the two sides of one war.
// Pure, and loads in plain Node.

import { armyMen, normalizeArmies, normalizeArmyBattles, normalizeArmyOccupations, normalizeArmySieges } from "./armies.js";
import { compareGameDates, diffGameDays, isGameDate } from "./gameDates.js";
import { wearinessOf } from "./warWeariness.js";
import { normalizeBlockades, shortageOfBlockade } from "./naval/blockade.js";

const clean = (value, most = 160) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most).trim();
const fold = (value) => clean(value).toLowerCase();
const list = (value) => (Array.isArray(value) ? value : []);
const figure = (value) => {
  const read = Number(value);
  return Number.isFinite(read) && read > 0 ? read : 0;
};
const round1 = (value) => Math.round(value * 10) / 10;

// The two sides of a war: [[names], [names]].
export const warSideNames = (war) => [
  list(war?.sideA).map((name) => clean(name)).filter(Boolean),
  list(war?.sideB).map((name) => clean(name)).filter(Boolean),
];

// Whether a war is still being fought (its status is active, or not set).
export const warIsActive = (war) => {
  if (!war || typeof war !== "object") return false;
  const status = fold(war.status || "active");
  return !["ended", "over", "closed", "peace", "peaced"].includes(status);
};

const sideOfIn = (sides, name) => {
  const key = fold(name);
  if (!key) return -1;
  return sides.findIndex((members) => members.some((member) => fold(member) === key));
};

// A battle belongs to this war when its two sides are on opposite sides of it.
const battleSidesOf = (battle, sideOf) => {
  const attacker = sideOf(battle?.sides?.attacker?.country);
  const defender = sideOf(battle?.sides?.defender?.country);
  if (attacker < 0 || defender < 0 || attacker === defender) return null;
  return { attacker, defender };
};

// One war as it stands, for the overview panel. null when the war has no sides.
//   world    the world to read (armies, sieges, occupations, battles, weariness)
//   war      the war record: id, title, status, startedDate, sideA, sideB
//   player   the player's country, to mark the player's side (-1 when none)
//   date     the date the panel stands at (usually the game date), for days at war
export const buildWarOverview = (world, war, { player = "", date = "" } = {}) => {
  const sides = warSideNames(war);
  if (!war || typeof war !== "object" || !clean(war.id) || !sides[0].length || !sides[1].length) return null;
  const sideOf = (name) => sideOfIn(sides, name);
  const startedDate = clean(war.startedDate, 40);
  const now = clean(date, 40) || startedDate;
  const daysAtWar = isGameDate(startedDate) && isGameDate(now)
    ? Math.max(0, Math.round(diffGameDays(startedDate, now)))
    : 0;
  const rows = [0, 1].map((side) => ({
    side,
    lead: sides[side][0],
    countries: sides[side].slice(),
    armyCount: 0,
    men: 0,
    losses: 0,
    battlesWon: 0,
    battlesLost: 0,
    captured: [],
    weariness: 0,
    wearinessByCountry: [],
    blockades: [],
    blockadePressure: 0,
  }));
  const capturedSets = [new Set(), new Set()];
  const takePlace = (side, place) => {
    const name = clean(place);
    if (side < 0 || side > 1 || !name || capturedSets[side].has(fold(name))) return;
    capturedSets[side].add(fold(name));
    rows[side].captured.push(name);
  };

  // Armies in the field, grouped by side.
  const siegeOfArmy = new Map();
  const siegesRaw = normalizeArmySieges(world?.armySieges);
  for (const siege of siegesRaw) {
    if (siege.captured) continue;
    const ids = new Set([siege.armyId, ...list(siege.armies).map((row) => row?.armyId)].filter(Boolean));
    for (const id of ids) if (!siegeOfArmy.has(id)) siegeOfArmy.set(id, siege.city);
  }
  const armiesBySide = [[], []];
  for (const army of normalizeArmies(world?.armies)) {
    const side = sideOf(army.owner);
    if (side < 0) continue;
    const men = armyMen(army);
    const authorized = Math.max(men, Math.round(figure(army.authorizedMen)));
    const siegeCity = siegeOfArmy.get(army.id) || "";
    const target = clean(army.marchToName) || siegeCity || clean(army.orderTargetName);
    armiesBySide[side].push({
      id: clean(army.id, 120),
      name: clean(army.name, 120) || `${clean(army.owner, 80)} Army`,
      owner: clean(army.owner, 80),
      commander: clean(army.commander, 80),
      men,
      authorizedMen: authorized,
      mustering: authorized > men,
      status: clean(army.status, 20) || "ready",
      order: clean(army.order, 20),
      place: clean(army.regionName, 120),
      target,
      siegeCity,
      lng: Number(army.lng),
      lat: Number(army.lat),
      side,
    });
    rows[side].armyCount += 1;
    rows[side].men += men;
  }
  for (const side of [0, 1]) {
    armiesBySide[side].sort((a, b) => b.men - a.men || a.name.localeCompare(b.name));
  }

  // Battles between the two sides: losses, wins and the places fought for.
  const battleRows = [];
  for (const battle of normalizeArmyBattles(world?.armyBattles)) {
    const joined = battleSidesOf(battle, sideOf);
    if (!joined) continue;
    const battleDate = clean(battle.date, 40);
    if (isGameDate(startedDate) && isGameDate(battleDate) && compareGameDates(battleDate, startedDate) < 0) continue;
    const { attacker, defender } = joined;
    const lostOf = (key) => {
      const record = battle.sides?.[key];
      if (!record) return 0;
      let sum = figure(record.menLost);
      for (const row of list(record.reinforcements)) sum += figure(row?.menLost);
      return sum;
    };
    const attackerLost = lostOf("attacker");
    const defenderLost = lostOf("defender");
    rows[attacker].losses += Math.round(attackerLost);
    rows[defender].losses += Math.round(defenderLost);
    const winnerSide = battle.winner === "defender" ? defender : attacker;
    const loserSide = winnerSide === attacker ? defender : attacker;
    rows[winnerSide].battlesWon += 1;
    rows[loserSide].battlesLost += 1;
    const place = clean(battle.location?.regionName) || clean(battle.location?.regionId);
    takePlace(winnerSide, place);
    battleRows.push({
      id: clean(battle.id, 160),
      name: clean(battle.name, 160) || "Battle",
      date: battleDate,
      verdict: clean(battle.verdict?.label, 40),
      loserLabel: clean(battle.verdict?.loserLabel, 40),
      winnerSide,
      loserSide,
      winner: clean(battle.sides?.[battle.winner === "defender" ? "defender" : "attacker"]?.country, 80),
      loser: clean(battle.sides?.[battle.winner === "defender" ? "attacker" : "defender"]?.country, 80),
      place,
      attackerCountry: clean(battle.sides?.attacker?.country, 80),
      defenderCountry: clean(battle.sides?.defender?.country, 80),
    });
  }
  battleRows.sort((a, b) => {
    if (isGameDate(a.date) && isGameDate(b.date)) return compareGameDates(b.date, a.date);
    return String(b.date).localeCompare(String(a.date));
  });

  // Occupied provinces of this war.
  const occupations = [];
  for (const occupation of normalizeArmyOccupations(world?.armyOccupations)) {
    const side = sideOf(occupation.occupier);
    const other = sideOf(occupation.previousOwner);
    if (side < 0 || other < 0 || side === other) continue;
    occupations.push({
      regionId: clean(occupation.regionId, 120),
      regionName: clean(occupation.regionName, 120) || clean(occupation.regionId, 120),
      occupier: clean(occupation.occupier, 80),
      previousOwner: clean(occupation.previousOwner, 80),
      side,
      since: clean(occupation.since, 40),
      armyName: clean(occupation.armyName, 120),
    });
    takePlace(side, occupation.regionName || occupation.regionId);
  }

  // Sieges of this war, running and captured.
  const sieges = [];
  for (const siege of siegesRaw) {
    const side = sideOf(siege.besieger);
    const ownerSide = sideOf(siege.owner);
    if (side < 0 || ownerSide < 0 || side === ownerSide) continue;
    sieges.push({
      id: clean(siege.id, 160),
      city: clean(siege.city, 120),
      regionName: clean(siege.regionName, 120),
      owner: clean(siege.owner, 80),
      besieger: clean(siege.besieger, 80),
      side,
      capital: siege.capital === true,
      captured: siege.captured === true,
      progress: siege.captured ? 100 : Math.round(Math.min(100, Math.max(0, Number(siege.progress) || 0))),
      since: clean(siege.since, 40),
      lastDate: clean(siege.lastDate, 40),
      armies: list(siege.armies).map((row) => ({ armyId: clean(row?.armyId, 120), armyName: clean(row?.armyName, 120) })),
    });
  }
  sieges.sort((a, b) => Number(a.captured) - Number(b.captured) || b.progress - a.progress || a.city.localeCompare(b.city));

  // War weariness, averaged over each side's countries.
  for (const row of rows) {
    let sum = 0;
    let counted = 0;
    for (const country of row.countries) {
      const value = round1(figure(wearinessOf(world?.warWeariness, country)));
      row.wearinessByCountry.push({ country, value });
      if (value > 0) {
        sum += value;
        counted += 1;
      }
    }
    row.weariness = counted ? round1(sum / counted) : 0;
  }

  // Blockades standing against either side's countries (runtime/naval/armyBlockade.js,
  // runtime/naval/blockade.js): who is cut off, by whom, how hard and how long.
  const blockades = [];
  for (const record of normalizeBlockades(world?.blockades)) {
    const side = sideOf(record.country);
    if (side < 0) continue;
    const entry = {
      country: record.country,
      by: record.by.slice(),
      pressure: record.pressure,
      covered: record.covered,
      days: record.days,
      since: record.since,
      shortage: Math.round(shortageOfBlockade(record) * 100) / 100,
      side,
    };
    blockades.push(entry);
    rows[side].blockades.push(entry);
    rows[side].blockadePressure = Math.max(rows[side].blockadePressure, Math.round(record.pressure * 100));
  }
  for (const row of rows) row.blockadePressure = Math.round(row.blockadePressure) / 100;

  const playerSide = sideOf(player);
  return {
    id: clean(war.id),
    title: clean(war.title) || clean(war.id) || "The war",
    startedDate,
    date: now,
    daysAtWar,
    status: clean(war.status) || "active",
    sides,
    rows,
    playerSide,
    armies: armiesBySide,
    sieges,
    occupations,
    battles: battleRows,
    totalBattles: battleRows.length,
    blockades,
  };
};

// The active wars a country fights in, newest first: [{ ...overview }].
export const warOverviewsFor = (world, country = "", { date = "" } = {}) => {
  const key = fold(country);
  const out = [];
  for (const war of list(world?.wars)) {
    if (!warIsActive(war)) continue;
    const sides = warSideNames(war);
    if (!sides[0].length || !sides[1].length) continue;
    if (key && sideOfIn(sides, country) < 0) continue;
    const overview = buildWarOverview(world, war, { player: country, date });
    if (overview) out.push(overview);
  }
  out.sort((a, b) => {
    if (isGameDate(a.startedDate) && isGameDate(b.startedDate)) return compareGameDates(b.startedDate, a.startedDate);
    return 0;
  });
  return out;
};

// Whether a country is in any active war (for the toolbar dot).
export const isAtWar = (world, country = "") => {
  const key = fold(country);
  if (!key) return false;
  return list(world?.wars).some((war) => {
    if (!warIsActive(war)) return false;
    const sides = warSideNames(war);
    return sides[0].length > 0 && sides[1].length > 0 && sideOfIn(sides, country) >= 0;
  });
};
