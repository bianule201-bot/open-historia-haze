/*! Open Historia — Battle System: national income, recruits and occupation shares © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The real income and recruitment path for the Battle System. A country's
// monthly income is a twelfth of its sheet's GDP, and its recruit population
// is its sheet's people. Every region of a country carries a share of both:
// its population when the map gives one, otherwise an equal share.
//
// A finished occupation moves that region's share by the configured rules:
//   - the legal owner keeps only its configured income share and gets no
//     recruits from the region;
//   - the occupier gets its configured income share and no soldiers from the
//     region (food supply is handled by supply.js);
//   - an unfinished occupation changes nothing yet.
// All figures are pure; no browser, map file or model is read here.

import { BATTLE_SYSTEM_SETTINGS } from "./settings.js";
import { normalizeBattleSystemState } from "./state.js";
import { occupationIsCompleted, occupationSharesFor } from "./occupation.js";
import { populationFigureOf } from "../populationFigure.js";
import { battleSystemEra } from "./era.js";

const S = BATTLE_SYSTEM_SETTINGS;
const MONTHS_PER_YEAR = 12;
const ARMS = ["infantry", "cavalry", "artillery"];
const GONE = new Set(["destroyed", "disbanded", "surrendered"]);

const clean = (value, most = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
const fold = (value) => clean(value).toLowerCase();
const sameName = (one, other) => fold(one) === fold(other);
const number = (value, fallback = 0) => {
  const found = Number(value);
  return Number.isFinite(found) ? found : fallback;
};
const round2 = (value) => Math.round(value * 100) / 100;
const round4 = (value) => Math.round(value * 10000) / 10000;

const record = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {});

// People a country's regions add up to on the map, when no sheet or author
// figure gives its population. Built-in cities set each region's population.
const graphPopulationOf = (graph, owner) => {
  const wanted = fold(owner);
  if (!graph || !Array.isArray(graph.ids)) return 0;
  let total = 0;
  let regions = 0;
  for (const id of graph.ids) {
    const row = graph.regionOf?.(id);
    if (!row || !sameName(row.owner, wanted)) continue;
    regions += 1;
    total += Math.max(0, number(row.population, 0));
  }
  if (total > 0) return total;
  return regions > 0 ? regions * 50000 : 0;
};

// A country's sheet and author fallback, under any walking of its name. When
// the map gives people but no GDP (the built-in scenarios carry no country
// sheets), a modest era GDP per head gives a working income instead of zero.
export const countryBaseEconomy = (world, owner, { graph = null, date = "", era = null } = {}) => {
  const wanted = fold(owner);
  if (!wanted) return { owner: "", population: 0, gdp: 0, monthlyIncome: 0 };
  const sheets = record(world?.countryStats);
  const key = Object.keys(sheets).find((name) => fold(name) === wanted);
  const sheet = record(key ? sheets[key] : null);
  let population = number(sheet.population?.total ?? sheet.population, 0);
  if (!(population > 0)) population = populationFigureOf(record(world?.polityOverrides)?.[key ?? owner]);
  if (!(population > 0)) population = populationFigureOf(record(world?.groups)?.[key ?? owner]);
  if (!(population > 0)) population = graphPopulationOf(graph, owner);
  let gdp = Math.max(0, number(sheet.economy?.gdp ?? sheet.gdp, 0));
  if (!(gdp > 0) && population > 0) {
    const eraInfo = battleSystemEra(world, date, era);
    gdp = population * Math.max(1, number(eraInfo?.gdpPerCapita, 700));
  }
  return {
    owner: clean(owner),
    population: Math.max(0, Math.round(population)),
    gdp,
    monthlyIncome: round2(gdp / MONTHS_PER_YEAR),
  };
};

const completedOccupations = (state) => {
  const rows = normalizeBattleSystemState(state)?.occupations ?? [];
  return rows.filter((row) => occupationIsCompleted(row));
};

const regionWeightOf = (graph, regionId) => {
  const weight = number(graph?.regionOf?.(regionId)?.population, 0);
  return weight > 0 ? weight : 1;
};

// The regions a country still legally holds: the ones it administers plus the
// ones a finished occupation has taken from it but not settled.
const legalRegionsOf = (world, owner, completed, graph) => {
  const ids = new Set();
  if (graph && Array.isArray(graph.ids)) {
    for (const id of graph.ids) {
      if (sameName(graph.ownerOf?.(id), owner)) ids.add(clean(id));
    }
  } else {
    for (const [id, who] of Object.entries(record(world?.regionOwnershipOverrides))) {
      if (sameName(who, owner)) ids.add(clean(id));
    }
  }
  for (const row of completed) {
    if (sameName(row.legalOwner, owner)) ids.add(clean(row.regionId));
  }
  return [...ids].filter(Boolean);
};

// The share of a legal owner's country that one region carries. Built once
// per legal owner per economy pass and kept in `weights`.
const regionShareOf = (world, row, completed, graph, weights) => {
  const owner = clean(row.legalOwner);
  const key = fold(owner);
  if (!weights.has(key)) {
    const ids = legalRegionsOf(world, owner, completed, graph);
    if (ids.length === 0) weights.set(key, { total: 1, region: 1 });
    else {
      let total = 0;
      for (const id of ids) total += regionWeightOf(graph, id);
      weights.set(key, { total: Math.max(1, total), region: regionWeightOf(graph, row.regionId) });
    }
  }
  const entry = weights.get(key);
  return Math.max(0, Math.min(1, entry.region / Math.max(1, entry.total)));
};

// A country's monthly income and recruit population after every finished
// occupation is applied by its configured shares.
export const economyForOwner = (world, state, owner, { graph = null, settings = S, date = "", era = null } = {}) => {
  const base = countryBaseEconomy(world, owner, { graph, date, era });
  const completed = completedOccupations(state);
  const weights = new Map();
  let lostIncome = 0;
  let gainedIncome = 0;
  let lostRecruits = 0;
  let gainedRecruits = 0;
  let occupiedIncome = 0;
  let occupiedRecruits = 0;
  let occupiedCount = 0;
  const occupiedRegions = [];
  for (const row of completed) {
    if (sameName(row.legalOwner, row.occupier)) continue;
    const share = regionShareOf(world, row, completed, graph, weights);
    if (sameName(row.legalOwner, owner)) {
      const regionIncome = base.monthlyIncome * share;
      const regionPeople = base.population * share;
      const terms = occupationSharesFor(completed, row.regionId, owner, settings.supply ?? S.supply);
      lostIncome += regionIncome - regionIncome * terms.incomeShare;
      lostRecruits += regionPeople - regionPeople * terms.recruitShare;
      occupiedIncome += regionIncome;
      occupiedRecruits += regionPeople;
      occupiedCount += 1;
      occupiedRegions.push(row.regionId);
    } else if (sameName(row.occupier, owner)) {
      const legalBase = countryBaseEconomy(world, row.legalOwner, { graph, date, era });
      const regionIncome = legalBase.monthlyIncome * share;
      const terms = occupationSharesFor(completed, row.regionId, owner, settings.supply ?? S.supply);
      gainedIncome += regionIncome * terms.incomeShare;
      gainedRecruits += legalBase.population * share * terms.recruitShare;
      occupiedRegions.push(row.regionId);
    }
  }
  const monthlyIncome = Math.max(0, base.monthlyIncome - lostIncome + gainedIncome);
  const population = Math.max(0, base.population - lostRecruits + gainedRecruits);
  return {
    owner: base.owner,
    baseMonthlyIncome: base.monthlyIncome,
    basePopulation: base.population,
    monthlyIncome: round2(monthlyIncome),
    population: Math.round(population),
    lostIncome: round2(lostIncome),
    gainedIncome: round2(gainedIncome),
    occupiedIncome: round2(occupiedIncome),
    lostRecruits: Math.round(lostRecruits),
    gainedRecruits: Math.round(gainedRecruits),
    occupiedRecruits: Math.round(occupiedRecruits),
    incomeShare: base.monthlyIncome > 0 ? round4(monthlyIncome / base.monthlyIncome) : 1,
    recruitShare: base.population > 0 ? round4(population / base.population) : 1,
    occupiedCount,
    occupiedRegions: [...new Set(occupiedRegions)].sort(),
  };
};

export const liveArmiesOf = (state, owner) => {
  const rows = normalizeBattleSystemState(state)?.armies ?? [];
  return rows.filter((army) => !GONE.has(army.status) && sameName(army.owner, owner));
};

export const armyMenTotal = (army) => ARMS.reduce((sum, kind) => sum + Math.max(0, number(army?.men?.[kind], 0)), 0);

// Daily upkeep as a share of one month's national income: [men/1000 * rate].
export const upkeepShareOfArmies = (armies) => {
  let share = 0;
  for (const army of Array.isArray(armies) ? armies : []) {
    if (!army || GONE.has(army.status)) continue;
    for (const kind of ARMS) {
      const men = Math.max(0, number(army.men?.[kind], 0));
      share += (men / 1000) * number(S.money.dailyUpkeepPerThousand[kind], 0);
    }
  }
  return share;
};

export const raiseShareOf = (orderedMen, mix) => {
  const shares = mixSharesOf(mix);
  const rates = S.money.raiseCostPerThousand;
  return (Math.max(0, number(orderedMen, 0)) / 1000)
    * ARMS.reduce((sum, kind) => sum + shares[kind] * number(rates[kind], 0), 0);
};

// A mix may be given as shares ({infantry: 0.75, ...}) or as whole men
// ({infantry: 22500, ...}); this reads either as three shares adding to one.
export const mixSharesOf = (mix) => {
  const source = record(mix);
  const values = ARMS.map((kind) => Math.max(0, number(source[kind], 0)));
  const total = values.reduce((sum, value) => sum + value, 0);
  const fallback = S.mobilisation.defaultMix;
  const chosen = total > 1.0001
    ? values.map((value) => value / total)
    : total > 0
      ? values.map((value) => value / total)
      : ARMS.map((kind) => number(fallback[kind], kind === "infantry" ? 0.75 : kind === "cavalry" ? 0.15 : 0.1));
  const sum = chosen.reduce((acc, value) => acc + value, 0) || 1;
  return {
    infantry: chosen[0] / sum,
    cavalry: chosen[1] / sum,
    artillery: chosen[2] / sum,
  };
};

export const mixMenFor = (men, mix) => {
  const total = Math.max(0, Math.round(number(men, 0)));
  const shares = mixSharesOf(mix);
  const infantry = Math.round(total * shares.infantry);
  const cavalry = Math.round(total * shares.cavalry);
  return { infantry, cavalry, artillery: Math.max(0, total - infantry - cavalry) };
};

// The country's daily army upkeep and what its income can support. Money can
// pay the men already under arms plus as many more as fit under the configured
// share of monthly income. A country with no known income can support no new
// call-up.
export const upkeepSummary = (world, state, owner, { graph = null, mix = S.mobilisation.defaultMix, date = "", era = null } = {}) => {
  const economy = economyForOwner(world, state, owner, { graph, date, era });
  const armies = liveArmiesOf(state, owner);
  const existingMen = armies.reduce((sum, army) => sum + armyMenTotal(army), 0);
  const existingShare = upkeepShareOfArmies(armies);
  const shares = mixSharesOf(mix);
  const mixedRate = ARMS.reduce((sum, kind) => sum + shares[kind] * number(S.money.dailyUpkeepPerThousand[kind], 0), 0);
  const remainingShare = Math.max(0, number(S.money.maxUpkeepShareOfMonthlyIncome, 0.5) - existingShare);
  const affordableAdditional = economy.monthlyIncome > 0 && mixedRate > 0
    ? Math.floor((remainingShare / mixedRate) * 1000)
    : 0;
  return {
    economy,
    armies,
    existingMen,
    dailyUpkeep: round2(existingShare * economy.monthlyIncome),
    dailyUpkeepShare: round4(existingShare),
    maxUpkeepShare: number(S.money.maxUpkeepShareOfMonthlyIncome, 0.5),
    mixedDailyRatePerThousand: mixedRate,
    remainingShare: round4(remainingShare),
    moneyLimit: economy.monthlyIncome > 0 ? existingMen + affordableAdditional : existingMen,
  };
};

export const occupationEconomyFor = (world, state, owner, options = {}) => economyForOwner(world, state, owner, options);
