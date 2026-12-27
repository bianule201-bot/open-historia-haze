/*! Open Historia — the record of a war when it ends: who fought, the men mobilised, the losses, the places taken and the generals who won it © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "At the end of a war just after the turn finishes a main screen tab should
// show a summary of the overall war: places captured, casualties and mobilised
// men and such." The world keeps one record for each war as it ends
// (world.warSummaries), written by the peace that ends it (AI/warAndPeace.js)
// from the armies still in the field, their battles, the provinces they held
// and the ground the peace hands over. The screen reads it back
// (GameUI/warSummary.jsx).
//
// The expanded record adds the war's length, the men still under arms, the
// biggest battle, the bloodiest day, the capitals taken, the longest siege,
// the best generals of each side and the account of how the war went that the
// AI writes for the record (AI/warStory.js).
//
// A running ledger (world.warLedgers, one entry per war, updated each turn by
// the army turn) keeps the totals of a long war after old battles scroll out
// of world.armyBattles. Older saves have no ledger: the record then counts
// what the battles, armies and occupations still on the world say.
//
// Pure, and loads in plain Node.

import { diffGameDays } from "./gameDates.js";
import { armyMen, normalizeArmies, normalizeArmyBattles, normalizeArmyOccupations } from "./armies.js";
import { normalizeWarWeariness, wearinessOf } from "./warWeariness.js";

export const WAR_SUMMARIES_MOST = 12;
export const WAR_GENERALS_MOST = 3;
export const WAR_TITLE_PLAIN = "Finest commander of the war";

const clean = (value, most = 160) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most).trim();
const fold = (value) => clean(value).toLowerCase();
const list = (value) => (Array.isArray(value) ? value : []);
const figure = (value) => {
  const read = Number(value);
  return Number.isFinite(read) && read > 0 ? read : 0;
};
const whole = (value) => Math.round(figure(value));

const sideOfIn = (sides, name) => {
  const key = fold(name);
  if (!key) return -1;
  return sides.findIndex((members) => members.some((member) => fold(member) === key));
};

// The running ledger entry of this war, when the turn kept one.
const ledgerFor = (world, warId) => {
  const key = fold(warId);
  if (!key) return null;
  const found = list(world?.warLedgers).find((entry) => entry && fold(entry.warId) === key);
  return found && typeof found === "object" ? found : null;
};

// A general's record as kept in the ledger or counted from the battles.
const generalRecord = (raw, most = 160) => {
  if (!raw || typeof raw !== "object") return null;
  const country = clean(raw.country, 80);
  const name = clean(raw.commander, 80) || clean(raw.name, 80);
  if (!country || !name) return null;
  const armyId = clean(raw.armyId, 120);
  const armyName = clean(raw.armyName, 120);
  return {
    key: clean(raw.key, 200) || `${fold(country)}|${fold(armyId) || fold(armyName) || fold(name)}`,
    name,
    country,
    armyName,
    armyId,
    battles: whole(raw.battles),
    wins: whole(raw.wins),
    losses: whole(raw.losses),
    menCommanded: whole(raw.menCommanded),
    ownLost: whole(raw.ownLost),
    enemyLost: whole(raw.enemyLost),
    placesTaken: whole(raw.placesTaken),
    xp: whole(raw.xp),
    title: clean(raw.title, 80),
  };
};

const sortGenerals = (one, two) => (
  two.wins - one.wins
  || two.enemyLost - one.enemyLost
  || two.menCommanded - one.menCommanded
  || one.name.localeCompare(two.name)
);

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
  const ledger = ledgerFor(world, war.id);
  const rows = [0, 1].map((side) => ({
    side,
    lead: sides[side][0],
    members: [...sides[side]],
    mobilised: 0,
    menLeft: 0,
    casualties: 0,
    battlesWon: 0,
    battlesLost: 0,
    captured: [],
    capitalsTaken: [],
    peakMen: 0,
    weariness: 0,
  }));
  const captured = [new Set(), new Set()];
  const take = (side, place, capital = false) => {
    const name = clean(place);
    if (side < 0 || side > 1 || !name) return;
    if (!captured[side].has(fold(name))) {
      captured[side].add(fold(name));
      rows[side].captured.push(name);
    }
    if (capital && !rows[side].capitalsTaken.includes(name)) rows[side].capitalsTaken.push(name);
  };
  const capturedBy = (side, place, capital = false) => {
    if (side < 0 || side > 1) return;
    take(side, place, capital);
  };
  // The men still under arms at the end; the dead are added below.
  for (const army of normalizeArmies(world?.armies)) {
    const side = sideOf(army.owner);
    if (side < 0) continue;
    const men = armyMen(army);
    rows[side].menLeft += men;
    rows[side].mobilised += men;
  }
  // How weary of the war each side was at its end.
  const weariness = normalizeWarWeariness(world?.warWeariness);
  for (const row of rows) {
    for (const member of row.members) row.weariness = Math.max(row.weariness, Math.round(wearinessOf(weariness, member) * 10) / 10);
  }
  // The battles still kept on the world: losses, wins, biggest battle, bloodiest day.
  const battleSides = [];
  const dayLosses = new Map();
  let biggestBattle = null;
  for (const battle of normalizeArmyBattles(world?.armyBattles)) {
    const attacker = battle?.sides?.attacker;
    const defender = battle?.sides?.defender;
    const attackerSide = sideOf(attacker?.country);
    const defenderSide = sideOf(defender?.country);
    if (attackerSide < 0 || defenderSide < 0 || attackerSide === defenderSide) continue;
    battleSides.push({ battle, attacker, defender, attackerSide, defenderSide });
    take(battle.winner === "defender" ? defenderSide : attackerSide, battle.location?.regionName || battle.location?.regionId);
    const lost = figure(attacker.menLost) + figure(defender.menLost);
    const battleDate = clean(battle.date, 40);
    if (battleDate && lost > 0) dayLosses.set(battleDate, (dayLosses.get(battleDate) ?? 0) + lost);
    const men = figure(attacker.menBefore) + figure(defender.menBefore);
    if (men > 0 && (!biggestBattle || men > biggestBattle.men)) {
      biggestBattle = {
        name: clean(battle.name, 120) || clean(battle.location?.regionName, 120) || "A battle",
        date: battleDate,
        men,
        place: clean(battle.location?.regionName, 120),
      };
    }
  }
  // The ledger, when the turn kept one: the totals of the whole war.
  let ledgerGenerals = null;
  let ledgerCasualties = null;
  let ledgerCaptures = null;
  if (ledger && typeof ledger === "object") {
    if (Array.isArray(ledger.casualties)) ledgerCasualties = ledger.casualties;
    if (Array.isArray(ledger.captures)) ledgerCaptures = ledger.captures;
    if (Array.isArray(ledger.generals)) ledgerGenerals = ledger.generals;
    for (const entry of list(ledger.peakMen)) {
      const side = sideOf(entry?.country);
      if (side >= 0) rows[side].peakMen += whole(entry?.men);
    }
  }
  if (ledgerCasualties) {
    for (const entry of ledgerCasualties) {
      const side = sideOf(entry?.country);
      if (side >= 0) rows[side].casualties += whole(entry?.men);
    }
  } else {
    for (const entry of battleSides) {
      rows[entry.attackerSide].casualties += figure(entry.attacker.menLost);
      rows[entry.defenderSide].casualties += figure(entry.defender.menLost);
    }
  }
  // Generals: from the ledger when it has them, else counted from the battles.
  const fromLedger = Array.isArray(ledgerGenerals) && ledgerGenerals.some((entry) => generalRecord(entry));
  let generals = (ledgerGenerals ?? []).map((entry) => generalRecord(entry)).filter(Boolean);
  // Battle wins and losses: the ledger's generals hold every battle it counted.
  if (generals.length) {
    for (const general of generals) {
      const side = sideOf(general.country);
      if (side < 0) continue;
      rows[side].battlesWon += general.wins;
      rows[side].battlesLost += general.losses;
    }
  } else {
    const byKey = new Map();
    for (const entry of battleSides) {
      rows[entry.attackerSide].battlesWon += entry.battle.winner === "attacker" ? 1 : 0;
      rows[entry.attackerSide].battlesLost += entry.battle.winner === "attacker" ? 0 : 1;
      rows[entry.defenderSide].battlesWon += entry.battle.winner === "defender" ? 1 : 0;
      rows[entry.defenderSide].battlesLost += entry.battle.winner === "defender" ? 0 : 1;
      for (const [own, other, won] of [[entry.attacker, entry.defender, entry.battle.winner === "attacker"], [entry.defender, entry.attacker, entry.battle.winner === "defender"]]) {
        const country = clean(own?.country, 80);
        const name = clean(own?.commander, 80) || clean(own?.armyName, 120);
        if (!country || !name) continue;
        const armyId = clean(own?.armyId, 120);
        const armyName = clean(own?.armyName, 120);
        const key = `${fold(country)}|${fold(armyId) || fold(armyName) || fold(name)}`;
        const kept = byKey.get(key) ?? generalRecord({ key, commander: name, country, armyId, armyName });
        kept.battles += 1;
        if (won) kept.wins += 1;
        else kept.losses += 1;
        kept.menCommanded += figure(own?.menBefore);
        kept.ownLost += figure(own?.menLost);
        kept.enemyLost += figure(other?.menLost);
        byKey.set(key, kept);
      }
    }
    generals = [...byKey.values()];
  }
  const generalByArmy = new Map();
  for (const general of generals) {
    if (general.armyId) generalByArmy.set(`${fold(general.country)}|${fold(general.armyId)}`, general);
  }
  // Provinces held by one side of the other when the war ended; the army that
  // holds one is credited with the place.
  for (const occupation of normalizeArmyOccupations(world?.armyOccupations)) {
    const side = sideOf(occupation.occupier);
    const other = sideOf(occupation.previousOwner);
    if (side < 0 || other < 0 || side === other) continue;
    take(side, occupation.regionName || occupation.regionId);
    const general = generalByArmy.get(`${fold(occupation.occupier)}|${fold(occupation.armyId)}`);
    if (general && !fromLedger) general.placesTaken += 1;
  }
  // The ledger's captures: every place and capital taken through the whole war.
  for (const entry of list(ledgerCaptures)) {
    const side = sideOf(entry?.country);
    if (side < 0) continue;
    take(side, entry?.place, entry?.capital === true);
    // (The ledger's own general records already count the places they took.)
    if (!fromLedger) {
      const general = generalByArmy.get(`${fold(entry?.country)}|${fold(entry?.armyId)}`);
      if (general) general.placesTaken += 1;
    }
  }
  // The longest siege the ledger counted.
  let longestSiege = null;
  for (const entry of list(ledger?.siegesWon)) {
    const days = whole(entry?.days);
    if (!clean(entry?.city) || days <= 0) continue;
    if (!longestSiege || days > longestSiege.days) {
      longestSiege = { city: clean(entry.city, 120), days, country: clean(entry.country, 80), date: clean(entry.date, 40) };
    }
  }
  // Ground a peace ceded by name.
  const receiver = sideOf(cededTo);
  if (receiver >= 0) for (const name of list(ceded)) capturedBy(receiver, typeof name === "string" ? name : name?.region);
  for (const row of rows) row.mobilised += row.casualties;
  // The best generals of each side, the finest of the war titled.
  const keptGenerals = [];
  for (const side of [0, 1]) {
    const mine = generals
      .filter((general) => sideOf(general.country) === side && general.battles > 0)
      .sort(sortGenerals)
      .slice(0, WAR_GENERALS_MOST);
    for (const general of mine) keptGenerals.push({ ...general, side });
  }
  const best = [...keptGenerals].sort(sortGenerals)[0] ?? null;
  if (best && !best.title) best.title = WAR_TITLE_PLAIN;
  let bloodiestDay = null;
  for (const [day, men] of dayLosses) {
    if (!bloodiestDay || men > bloodiestDay.men) bloodiestDay = { date: day, men };
  }
  const duration = clean(war.startedDate) && clean(date) ? diffGameDays(clean(war.startedDate), clean(date)) : null;
  const record = {
    id: `war-summary:${clean(war.id)}:${clean(date)}`,
    warId: clean(war.id),
    title: clean(war.title) || clean(war.id) || "The war",
    startedDate: clean(war.startedDate),
    date: clean(date),
    round: Math.max(0, Math.round(figure(round))),
    durationDays: Number.isFinite(duration) && duration > 0 ? duration : 0,
    territory: clean(territory, 40),
    sides: [sides[0].slice(), sides[1].slice()],
    rows,
    biggestBattle,
    bloodiestDay,
    longestSiege,
    generals: keptGenerals,
    story: null,
  };
  return normalizeWarSummary(record);
};

const normalizeBattle = (raw) => {
  if (!raw || typeof raw !== "object") return null;
  const name = clean(raw.name, 120);
  const men = whole(raw.men);
  if (!name && !men) return null;
  return { name: name || "A battle", date: clean(raw.date, 40), men, place: clean(raw.place, 120) };
};

const normalizeStory = (raw) => {
  if (!raw || typeof raw !== "object") return null;
  const text = clean(raw.text, 6000);
  if (!text) return null;
  const titles = {};
  for (const [key, value] of Object.entries(raw.titles && typeof raw.titles === "object" && !Array.isArray(raw.titles) ? raw.titles : {})) {
    const name = clean(key, 160);
    const title = clean(value, 80);
    if (name && title) titles[name] = title;
  }
  return {
    text,
    by: clean(raw.by, 20) || "ai",
    date: clean(raw.date, 40),
    ...(Object.keys(titles).length ? { titles } : {}),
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
      mobilised: whole(source.mobilised),
      menLeft: whole(source.menLeft),
      casualties: whole(source.casualties),
      battlesWon: whole(source.battlesWon),
      battlesLost: whole(source.battlesLost),
      captured: places,
      capitalsTaken: list(source.capitalsTaken).map((name) => clean(name)).filter(Boolean).slice(0, 40),
      peakMen: whole(source.peakMen),
      weariness: Math.round(figure(source.weariness) * 10) / 10,
    };
  });
  const longest = raw.longestSiege && typeof raw.longestSiege === "object" ? raw.longestSiege : null;
  const longestSiege = longest && clean(longest.city) && whole(longest.days) > 0
    ? { city: clean(longest.city, 120), days: whole(longest.days), country: clean(longest.country, 80), date: clean(longest.date, 40) }
    : null;
  const seenGenerals = new Set();
  const generals = [];
  for (const entry of list(raw.generals)) {
    const general = generalRecord(entry);
    if (!general || seenGenerals.has(general.key)) continue;
    seenGenerals.add(general.key);
    generals.push({ ...general, side: Number(entry?.side) === 1 ? 1 : 0 });
  }
  return {
    id,
    warId,
    title: clean(raw.title) || warId,
    startedDate: clean(raw.startedDate, 40),
    date: clean(raw.date, 40),
    round: Math.max(0, Math.round(figure(raw.round))),
    durationDays: whole(raw.durationDays),
    territory: clean(raw.territory, 40),
    sides,
    rows,
    biggestBattle: normalizeBattle(raw.biggestBattle),
    bloodiestDay: raw.bloodiestDay && clean(raw.bloodiestDay.date) && whole(raw.bloodiestDay.men) > 0
      ? { date: clean(raw.bloodiestDay.date, 40), men: whole(raw.bloodiestDay.men) }
      : null,
    longestSiege,
    generals,
    story: normalizeStory(raw.story),
  };
};

// The summary with its AI-written account (and any general titles the account
// gave) added: { text, titles: [{ name, title }], date }. Titles are matched to
// the generals by name (or by their key). Returns the summary unchanged when
// there is no text.
export const withWarStory = (summary, { text = "", titles = [], date = "" } = {}) => {
  const kept = normalizeWarSummary(summary);
  if (!kept) return summary;
  const said = clean(text, 6000);
  if (!said) return kept;
  const picked = {};
  for (const entry of list(titles)) {
    const name = clean(entry?.name || entry?.key, 160);
    const title = clean(entry?.title, 80);
    if (name && title) picked[name] = title;
  }
  const generals = kept.generals.map((general) => {
    const title = picked[general.name] || picked[`${general.name}|${general.country}`] || picked[general.key] || "";
    return title ? { ...general, title } : general;
  });
  const story = normalizeStory({ text: said, by: "ai", date: clean(date, 40) });
  return { ...kept, generals, story };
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
