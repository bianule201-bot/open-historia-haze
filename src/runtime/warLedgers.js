/*! Open Historia — the running record of each war, kept turn by turn © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A war's summary at peace (runtime/warSummary.js) needs every battle and every
// general's record, but the world keeps only the newest 60 battles
// (MAX_ARMY_BATTLES). So each army turn also folds what happened into one
// running record per war in world.warLedgers:
//
//   { warId, title, startedDate, updatedDate, battles,
//     casualties: [{ country, men }],
//     captures: [{ country, place, date, capital }],
//     siegesWon: [{ country, city, date, days }],
//     generals: [{ key, name, commander, country, armyName, armyId, battles,
//                  wins, losses, menCommanded, ownLost, enemyLost,
//                  placesTaken, xp }],
//     peakMen: [{ country, men }] }
//
// Pure, and loads under plain Node.

export const WAR_LEDGERS_MOST = 24;

const clean = (value, most = 160) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most).trim();
const fold = (value) => clean(value).toLowerCase();
const list = (value) => (Array.isArray(value) ? value : []);
const count = (value) => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.round(number) : 0;
};

const normalizeGeneral = (raw) => {
  if (!raw || typeof raw !== "object") return null;
  const country = clean(raw.country, 80);
  const commander = clean(raw.commander ?? raw.name, 80);
  const key = clean(raw.key, 200) || `${fold(country)}|${fold(commander)}`;
  if (!country || !commander) return null;
  return {
    key,
    name: clean(raw.name, 80) || commander,
    commander,
    country,
    armyName: clean(raw.armyName, 120),
    armyId: clean(raw.armyId, 120),
    battles: count(raw.battles),
    wins: count(raw.wins),
    losses: count(raw.losses),
    menCommanded: count(raw.menCommanded),
    ownLost: count(raw.ownLost),
    enemyLost: count(raw.enemyLost),
    placesTaken: count(raw.placesTaken),
    xp: count(raw.xp),
  };
};

const normalizeLedger = (raw) => {
  if (!raw || typeof raw !== "object") return null;
  const warId = clean(raw.warId, 160);
  if (!warId) return null;
  const mergeBy = (entries, keyOf, merge) => {
    const map = new Map();
    for (const entry of list(entries)) {
      const key = keyOf(entry);
      if (!key) continue;
      map.set(key, map.has(key) ? merge(map.get(key), entry) : entry);
    }
    return [...map.values()];
  };
  return {
    warId,
    title: clean(raw.title, 160),
    startedDate: clean(raw.startedDate, 40),
    updatedDate: clean(raw.updatedDate, 40),
    battles: count(raw.battles),
    casualties: mergeBy(
      list(raw.casualties).map((entry) => ({ country: clean(entry?.country, 80), men: count(entry?.men) })).filter((entry) => entry.country && entry.men),
      (entry) => fold(entry.country),
      (one, two) => ({ ...one, men: one.men + two.men }),
    ),
    captures: mergeBy(
      list(raw.captures).map((entry) => ({
        country: clean(entry?.country, 80),
        place: clean(entry?.place, 160),
        date: clean(entry?.date, 40),
        capital: entry?.capital === true,
      })).filter((entry) => entry.country && entry.place),
      (entry) => `${fold(entry.country)}|${fold(entry.place)}|${entry.date}`,
      (one, two) => ({ ...one, capital: one.capital || two.capital }),
    ).slice(-400),
    siegesWon: list(raw.siegesWon).map((entry) => ({
      country: clean(entry?.country, 80),
      city: clean(entry?.city, 160),
      date: clean(entry?.date, 40),
      days: count(entry?.days),
    })).filter((entry) => entry.country && entry.city).slice(-200),
    generals: mergeBy(
      list(raw.generals).map(normalizeGeneral).filter(Boolean),
      (entry) => entry.key,
      (one, two) => ({
        ...one,
        name: one.name || two.name,
        armyName: two.armyName || one.armyName,
        armyId: two.armyId || one.armyId,
        battles: one.battles + two.battles,
        wins: one.wins + two.wins,
        losses: one.losses + two.losses,
        menCommanded: one.menCommanded + two.menCommanded,
        ownLost: one.ownLost + two.ownLost,
        enemyLost: one.enemyLost + two.enemyLost,
        placesTaken: one.placesTaken + two.placesTaken,
        xp: one.xp + two.xp,
      }),
    ).slice(-120),
    peakMen: mergeBy(
      list(raw.peakMen).map((entry) => ({ country: clean(entry?.country, 80), men: count(entry?.men) })).filter((entry) => entry.country),
      (entry) => fold(entry.country),
      (one, two) => ({ ...one, men: Math.max(one.men, two.men) }),
    ),
  };
};

export const normalizeWarLedgers = (value) => list(value).map(normalizeLedger).filter(Boolean).slice(-WAR_LEDGERS_MOST);

// The active war two countries fight in, if any (the first by id).
export const warForCountries = (world, one, two) => {
  const a = fold(one);
  const b = fold(two);
  if (!a || !b || a === b) return null;
  const wars = list(world?.wars)
    .filter((war) => fold(war?.status || "active") === "active")
    .sort((x, y) => clean(x?.id).localeCompare(clean(y?.id)));
  for (const war of wars) {
    const sideA = list(war?.sideA).map(fold);
    const sideB = list(war?.sideB).map(fold);
    if ((sideA.includes(a) && sideB.includes(b)) || (sideB.includes(a) && sideA.includes(b))) return war;
  }
  return null;
};

const addCasualty = (ledger, country, men) => {
  const name = clean(country, 80);
  const value = count(men);
  if (!name || !value) return;
  const found = ledger.casualties.find((entry) => fold(entry.country) === fold(name));
  if (found) found.men += value;
  else ledger.casualties.push({ country: name, men: value });
};

const generalFor = (ledger, { country, commander, armyName, armyId }) => {
  const nation = clean(country, 80);
  const who = clean(commander, 80);
  if (!nation || !who) return null;
  const key = `${fold(nation)}|${fold(who)}`;
  let found = ledger.generals.find((entry) => entry.key === key);
  if (!found) {
    found = {
      key, name: who, commander: who, country: nation,
      armyName: clean(armyName, 120), armyId: clean(armyId, 120),
      battles: 0, wins: 0, losses: 0, menCommanded: 0, ownLost: 0, enemyLost: 0, placesTaken: 0, xp: 0,
    };
    ledger.generals.push(found);
  } else if (armyName && !found.armyName) {
    found.armyName = clean(armyName, 120);
    if (armyId) found.armyId = clean(armyId, 120);
  }
  return found;
};

// The world with this turn's battles, captures and sieges folded into each
// war's running record. Reads `before` and `after` (the world before and after
// the army turn); returns `world` itself when nothing changed.
export const withWarLedgersTurn = (world, before, after, { date = "" } = {}) => {
  if (!world || !before || !after) return world;
  const ledgers = normalizeWarLedgers(world.warLedgers);
  const beforeBattles = new Set(list(before.armyBattles).map((battle) => clean(battle?.id)));
  const newBattles = list(after.armyBattles).filter((battle) => battle?.id && !beforeBattles.has(clean(battle.id)));
  const beforeOccupations = new Map(list(before.armyOccupations).map((entry) => [clean(entry?.regionId), entry]));
  const newOccupations = list(after.armyOccupations).filter((entry) => {
    const old = beforeOccupations.get(clean(entry?.regionId));
    return !old || fold(old.occupier) !== fold(entry.occupier);
  });
  const beforeSieges = new Set(list(before.armySieges).filter((entry) => entry?.captured).map((entry) => `${fold(entry.city)}|${fold(entry.besieger)}`));
  const newCaptures = list(after.armySieges).filter((entry) => entry?.captured && !beforeSieges.has(`${fold(entry.city)}|${fold(entry.besieger)}`));
  const armiesAfter = list(after.armies);
  if (!newBattles.length && !newOccupations.length && !newCaptures.length && !ledgers.length) return after;
  const changedWarIds = new Set();
  const ledgerFor = (war) => {
    const id = clean(war?.id, 160);
    if (!id) return null;
    let ledger = ledgers.find((entry) => entry.warId === id);
    if (!ledger) {
      ledger = normalizeLedger({
        warId: id,
        title: clean(war?.title, 160),
        startedDate: clean(war?.startedDate, 40),
        updatedDate: clean(date, 40),
      });
      ledgers.push(ledger);
    }
    if (date) ledger.updatedDate = clean(date, 40);
    changedWarIds.add(id);
    return ledger;
  };
  for (const battle of newBattles) {
    const attacker = battle.sides?.attacker;
    const defender = battle.sides?.defender;
    if (!attacker || !defender) continue;
    const war = warForCountries(after, attacker.country, defender.country);
    const ledger = ledgerFor(war);
    if (!ledger) continue;
    ledger.battles += 1;
    const attackerWon = battle.winner === "attacker";
    for (const [side, key, won] of [[attacker, "attacker", attackerWon], [defender, "defender", !attackerWon]]) {
      addCasualty(ledger, side.country, side.menLost);
      for (const row of list(side.reinforcements)) addCasualty(ledger, row.country || side.country, row.menLost);
      const general = generalFor(ledger, {
        country: side.country,
        commander: side.commander,
        armyName: side.armyName,
        armyId: side.armyId,
      });
      if (!general) continue;
      general.battles += 1;
      if (won) general.wins += 1;
      else general.losses += 1;
      general.menCommanded += count(side.menBefore);
      general.ownLost += count(side.menLost);
      general.enemyLost += count((key === "attacker" ? defender : attacker).menLost);
      general.xp += won ? 10 : 3;
    }
  }
  const commanderOfArmy = (armyId, country) => {
    const army = armiesAfter.find((entry) => clean(entry?.id) === clean(armyId));
    if (army?.commander) return { commander: army.commander, armyName: army.name, armyId: army.id };
    return null;
  };
  for (const occupation of newOccupations) {
    const war = warForCountries(after, occupation.occupier, occupation.previousOwner);
    const ledger = ledgerFor(war);
    if (!ledger) continue;
    ledger.captures.push({
      country: clean(occupation.occupier, 80),
      place: clean(occupation.regionName || occupation.regionId, 160),
      date: clean(occupation.since, 40) || clean(date, 40),
      capital: false,
    });
    const who = commanderOfArmy(occupation.armyId, occupation.occupier);
    const general = who ? generalFor(ledger, { country: occupation.occupier, ...who }) : null;
    if (general) general.placesTaken += 1;
  }
  for (const siege of newCaptures) {
    const war = warForCountries(after, siege.besieger, siege.owner);
    const ledger = ledgerFor(war);
    if (!ledger) continue;
    ledger.captures.push({
      country: clean(siege.besieger, 80),
      place: clean(siege.city, 160),
      date: clean(siege.capturedDate || siege.lastDate, 40) || clean(date, 40),
      capital: siege.capital === true,
    });
    const days = siege.since && siege.capturedDate ? Math.max(1, Math.round((Date.parse(siege.capturedDate) - Date.parse(siege.since)) / 86400000) || 1) : 0;
    ledger.siegesWon.push({
      country: clean(siege.besieger, 80),
      city: clean(siege.city, 160),
      date: clean(siege.capturedDate || siege.lastDate, 40) || clean(date, 40),
      days,
    });
    const who = commanderOfArmy(siege.armyId, siege.besieger);
    const general = who ? generalFor(ledger, { country: siege.besieger, ...who }) : null;
    if (general) general.placesTaken += 1;
  }
  // The most men each country had under arms in the armies it still fields.
  for (const ledger of ledgers) {
    if (!changedWarIds.has(ledger.warId)) continue;
    const war = list(after.wars).find((entry) => clean(entry?.id) === ledger.warId);
    const countries = war ? [...list(war.sideA), ...list(war.sideB)].map((name) => clean(name)).filter(Boolean) : [];
    for (const country of countries) {
      const men = armiesAfter
        .filter((army) => fold(army?.owner) === fold(country))
        .reduce((sum, army) => sum + list(army.divisions).reduce((total, division) => total + count(division.men), 0), 0);
      if (!(men > 0)) continue;
      const found = ledger.peakMen.find((entry) => fold(entry.country) === fold(country));
      if (found) found.men = Math.max(found.men, men);
      else ledger.peakMen.push({ country, men });
    }
  }
  if (!changedWarIds.size) return after;
  return { ...after, warLedgers: normalizeWarLedgers(ledgers) };
};
