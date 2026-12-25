/*! Open Historia — the record of a war when it ends: who fought, the men mobilised, the losses and the places taken © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "At the end of a war just after the turn finishes a main screen tab should
// show a summary of the overall war: places captured, casualties and mobilised
// men and such." The world keeps one record for each war as it ends
// (world.warSummaries), written by the peace that ends it (AI/warAndPeace.js)
// from the armies still in the field, their battles, the provinces they held
// and the ground the peace hands over. The screen reads it back
// (GameUI/warSummary.jsx).
//
// Pure, and loads in plain Node.

import { armyMen, normalizeArmies, normalizeArmyBattles, normalizeArmyOccupations } from "./armies.js";

export const WAR_SUMMARIES_MOST = 12;

const clean = (value, most = 160) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most).trim();
const fold = (value) => clean(value).toLowerCase();
const list = (value) => (Array.isArray(value) ? value : []);
const figure = (value) => {
  const read = Number(value);
  return Number.isFinite(read) && read > 0 ? read : 0;
};

const sideOfIn = (sides, name) => {
  const key = fold(name);
  if (!key) return -1;
  return sides.findIndex((members) => members.some((member) => fold(member) === key));
};

// A war as it ends, told in one record for the player's screen.
//   world    the world at the end of the war (armies, battles, occupations still kept)
//   war      the war record: id, title, sideA, sideB
//   date, round   the day and turn it ended
//   territory     "restored" or "as held" (the peace's land terms), "" when none
//   ceded         names of regions the peace handed to a side
//   cededTo       the side (a country on it) that received them
export const buildWarSummary = (world, war, { date = "", round = 0, territory = "", ceded = [], cededTo = "" } = {}) => {
  const sides = [list(war?.sideA).map((name) => clean(name)).filter(Boolean), list(war?.sideB).map((name) => clean(name)).filter(Boolean)];
  if (!war || !sides[0].length || !sides[1].length) return null;
  const sideOf = (name) => sideOfIn(sides, name);
  const rows = [0, 1].map((side) => ({
    side,
    lead: sides[side][0],
    members: [...sides[side]],
    mobilised: 0,
    casualties: 0,
    battlesWon: 0,
    battlesLost: 0,
    captured: [],
  }));
  const captured = [new Set(), new Set()];
  const take = (side, place) => {
    const name = clean(place);
    if (side < 0 || side > 1 || !name || captured[side].has(fold(name))) return;
    captured[side].add(fold(name));
    rows[side].captured.push(name);
  };
  // The men still under arms at the end; the dead are added below.
  for (const army of normalizeArmies(world?.armies)) {
    const side = sideOf(army.owner);
    if (side >= 0) rows[side].mobilised += armyMen(army);
  }
  // Battles between the two sides: losses, wins and the places fought for.
  for (const battle of normalizeArmyBattles(world?.armyBattles)) {
    const attackerSide = sideOf(battle?.sides?.attacker?.country);
    const defenderSide = sideOf(battle?.sides?.defender?.country);
    if (attackerSide < 0 || defenderSide < 0 || attackerSide === defenderSide) continue;
    rows[attackerSide].casualties += figure(battle.sides.attacker.menLost);
    rows[defenderSide].casualties += figure(battle.sides.defender.menLost);
    const winnerSide = battle.winner === "attacker" ? attackerSide : defenderSide;
    rows[winnerSide].battlesWon += 1;
    rows[1 - winnerSide].battlesLost += 1;
    take(winnerSide, battle.location?.regionName || battle.location?.regionId);
  }
  // Provinces held by one side of the other when the war ended.
  for (const occupation of normalizeArmyOccupations(world?.armyOccupations)) {
    const side = sideOf(occupation.occupier);
    const other = sideOf(occupation.previousOwner);
    if (side < 0 || other < 0 || side === other) continue;
    take(side, occupation.regionName || occupation.regionId);
  }
  // Ground a peace ceded by name.
  const receiver = sideOf(cededTo);
  if (receiver >= 0) for (const name of list(ceded)) take(receiver, typeof name === "string" ? name : name?.region);
  for (const row of rows) row.mobilised += row.casualties;
  return {
    id: `war-summary:${clean(war.id)}:${clean(date)}`,
    warId: clean(war.id),
    title: clean(war.title) || clean(war.id) || "The war",
    startedDate: clean(war.startedDate),
    date: clean(date),
    round: Math.max(0, Math.round(figure(round))),
    territory: clean(territory, 40),
    sides: [sides[0].slice(), sides[1].slice()],
    rows,
  };
};

export const normalizeWarSummary = (raw) => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const id = clean(raw.id, 200);
  const warId = clean(raw.warId, 160);
  const sides = [0, 1].map((at) => list(raw.sides?.[at]).map((name) => clean(name)).filter(Boolean));
  if (!id || !warId || !sides[0].length || !sides[1].length) return null;
  const rows = [0, 1].map((at) => {
    const source = list(raw.rows).find((row) => Number(row?.side) === at) ?? {};
    const seen = new Set();
    const places = [];
    for (const place of list(source.captured)) {
      const name = clean(place);
      if (!name || seen.has(fold(name))) continue;
      seen.add(fold(name));
      places.push(name);
    }
    return {
      side: at,
      lead: clean(source.lead) || sides[at][0],
      members: list(source.members).map((name) => clean(name)).filter(Boolean).length
        ? list(source.members).map((name) => clean(name)).filter(Boolean)
        : sides[at].slice(),
      mobilised: Math.round(figure(source.mobilised)),
      casualties: Math.round(figure(source.casualties)),
      battlesWon: Math.round(figure(source.battlesWon)),
      battlesLost: Math.round(figure(source.battlesLost)),
      captured: places,
    };
  });
  return {
    id,
    warId,
    title: clean(raw.title) || warId,
    startedDate: clean(raw.startedDate, 40),
    date: clean(raw.date, 40),
    round: Math.max(0, Math.round(figure(raw.round))),
    territory: clean(raw.territory, 40),
    sides,
    rows,
  };
};

// The records kept on the world, newest last, capped.
export const normalizeWarSummaries = (value) => {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const out = [];
  for (const entry of value) {
    const kept = normalizeWarSummary(entry);
    if (!kept || seen.has(kept.id)) continue;
    seen.add(kept.id);
    out.push(kept);
  }
  return out.slice(-WAR_SUMMARIES_MOST);
};

// Adds one record to the world's list (replacing an earlier record with the same id).
export const withWarSummary = (world, summary) => {
  if (!summary) return world;
  return {
    ...world,
    warSummaries: normalizeWarSummaries([...list(world?.warSummaries).filter((entry) => clean(entry?.id) !== summary.id), summary]),
  };
};

// The records for a country: each ended war it was on a side of, newest first.
export const warSummariesForCountry = (world, country) => {
  const key = fold(country);
  if (!key) return [];
  return normalizeWarSummaries(world?.warSummaries)
    .filter((summary) => summary.sides.some((members) => members.some((name) => fold(name) === key)))
    .sort((a, b) => (String(b.date) > String(a.date) ? 1 : String(b.date) < String(a.date) ? -1 : b.round - a.round));
};
