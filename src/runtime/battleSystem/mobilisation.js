/*! Open Historia — Battle System: call-ups, arrivals, recovery and war records © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Manual mobilisation. A country's limit is the lower of its recruit
// population times the chosen rate (professional 1%, conscription 3%, mass
// levy 5%) and what its income can pay under the upkeep cap. An order names
// the men, the mix and the city; 20% of the men arrive every 30 days in that
// city, as a new army or joining one already there. An arriving order can be
// cancelled, a live army can be disbanded, and a fed resting army recovers
// losses slowly from the peak it was raised to. All figures are pure.

import { addGameDays, diffGameDays } from "../gameDates.js";
import { BATTLE_SYSTEM_SETTINGS } from "./settings.js";
import {
  BATTLE_SYSTEM_MOBILISATION_RATES,
  normalizeBattleSystemState,
} from "./state.js";
import {
  armyMenTotal,
  mixMenFor,
  mixSharesOf,
  upkeepSummary,
} from "./economy.js";
import { occupationIsCompleted } from "./occupation.js";
import { battleSystemEra } from "./era.js";

const S = BATTLE_SYSTEM_SETTINGS;
const ARMS = ["infantry", "cavalry", "artillery"];
const GONE = new Set(["destroyed", "disbanded", "surrendered"]);

const clean = (value, most = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
const fold = (value) => clean(value).toLowerCase();
const sameName = (one, other) => fold(one) === fold(other);
const number = (value, fallback = 0) => {
  const found = Number(value);
  return Number.isFinite(found) ? found : fallback;
};
const whole = (value, fallback = 0) => Math.max(0, Math.round(number(value, fallback)));
const round2 = (value) => Math.round(value * 100) / 100;

const cloneMen = (men) => ({ infantry: whole(men?.infantry), cavalry: whole(men?.cavalry), artillery: whole(men?.artillery) });
const cloneArmy = (army) => ({
  ...army,
  men: cloneMen(army.men),
  path: Array.isArray(army.path) ? [...army.path] : [],
  corps: Array.isArray(army.corps) ? army.corps.map((corps) => ({ ...corps, men: cloneMen(corps.men) })) : [],
});
const cloneOrder = (order) => ({ ...order, mix: cloneMen(order.mix) });
const addMen = (one, other) => ({
  infantry: whole(one.infantry) + whole(other.infantry),
  cavalry: whole(one.cavalry) + whole(other.cavalry),
  artillery: whole(one.artillery) + whole(other.artillery),
});

// Add `men` in the army's current proportions (or the default mix when it is
// empty), so recovery and new levies do not distort the army's arms.
const addToArmyMen = (army, men) => {
  const amount = whole(men);
  const current = cloneMen(army.men);
  const total = current.infantry + current.cavalry + current.artillery;
  const shares = total > 0
    ? { infantry: current.infantry / total, cavalry: current.cavalry / total, artillery: current.artillery / total }
    : mixSharesOf(S.mobilisation.defaultMix);
  const added = mixMenFor(amount, shares);
  army.men = addMen(current, added);
  army.peakMen = Math.max(whole(army.peakMen), armyMenTotal(army));
  if (!army.lastRecoveryDate) army.lastRecoveryDate = clean(army.lastRecoveryDate) || "";
};

// The manpower and money picture for one country at one moment.
export const mobilisationPlan = ({
  world = {},
  state = null,
  owner = "",
  rate = "professional",
  mix = S.mobilisation.defaultMix,
  graph = null,
  date = "",
  era = null,
} = {}) => {
  const who = clean(owner);
  const chosenRate = BATTLE_SYSTEM_MOBILISATION_RATES.includes(rate) ? rate : "professional";
  const shares = mixSharesOf(mix);
  const current = normalizeBattleSystemState(state) ?? normalizeBattleSystemState({});
  const upkeep = upkeepSummary(world, current, who, { graph, mix: shares, date, era });
  const economy = upkeep.economy;
  const rateValue = number(S.mobilisation.rates[chosenRate], S.mobilisation.rates.professional);
  const populationLimit = Math.floor(economy.population * rateValue);
  const moneyLimit = Math.max(0, Math.floor(upkeep.moneyLimit));
  const limit = Math.max(0, Math.min(populationLimit, moneyLimit));
  const mobilised = upkeep.existingMen;
  const orders = current.mobilisations.filter((order) => sameName(order.owner, who));
  const arriving = orders
    .filter((order) => order.status === "arriving" && order.arrivedMen < order.orderedMen)
    .reduce((sum, order) => sum + (order.orderedMen - order.arrivedMen), 0);
  const available = Math.max(0, limit - mobilised - arriving);
  const raiseRate = ARMS.reduce((sum, kind) => sum + shares[kind] * number(S.money.raiseCostPerThousand[kind], 0), 0);
  return {
    owner: who,
    rate: chosenRate,
    mix: shares,
    monthlyIncome: economy.monthlyIncome,
    population: economy.population,
    basePopulation: economy.basePopulation,
    baseMonthlyIncome: economy.baseMonthlyIncome,
    lostIncome: economy.lostIncome,
    gainedIncome: economy.gainedIncome,
    lostRecruits: economy.lostRecruits,
    populationLimit,
    moneyLimit,
    limit,
    mobilised,
    arriving,
    available,
    raiseCostPerThousandShare: raiseRate,
    raiseCostPerAvailableMen: round2((available / 1000) * raiseRate * economy.monthlyIncome),
    raiseCostForMen: (men) => round2((whole(men) / 1000) * raiseRate * economy.monthlyIncome),
    dailyUpkeep: upkeep.dailyUpkeep,
    dailyUpkeepShare: upkeep.dailyUpkeepShare,
    maxUpkeepShare: upkeep.maxUpkeepShare,
    occupiedRegions: economy.occupiedRegions,
  };
};

const unitExists = (state, id) => state.mobilisations.some((order) => order.id === id);

// Order a call-up. `mix` may be shares or whole men; the saved order keeps
// whole men per arm. Returns { ok, reason, state, order, cost, plan } and
// leaves the state unchanged on refusal. Reasons: ownerMissing, badRate,
// badMen, cityMissing, unknownCity, cityNotOwned, noMen, overLimit.
export const setMobilisationOrder = (state, {
  owner = "",
  men = 0,
  rate = "professional",
  mix = S.mobilisation.defaultMix,
  cityId = "",
  date = "",
  graph = null,
  world = {},
} = {}) => {
  const current = normalizeBattleSystemState(state) ?? normalizeBattleSystemState({});
  const who = clean(owner);
  const city = clean(cityId);
  const day = clean(date, 40);
  const ordered = whole(men);
  if (!who) return { ok: false, reason: "ownerMissing", state, order: null, cost: 0, plan: null };
  if (!BATTLE_SYSTEM_MOBILISATION_RATES.includes(rate)) {
    return { ok: false, reason: "badRate", state, order: null, cost: 0, plan: null };
  }
  if (!(ordered > 0)) return { ok: false, reason: "badMen", state, order: null, cost: 0, plan: null };
  if (!city) return { ok: false, reason: "cityMissing", state, order: null, cost: 0, plan: null };
  if (graph) {
    if (!graph.has?.(city)) return { ok: false, reason: "unknownCity", state, order: null, cost: 0, plan: null };
    const local = sameName(graph.ownerOf?.(city), who);
    const occupied = current.occupations.some((row) => occupationIsCompleted(row) && sameName(row.occupier, who) && row.regionId === city);
    if (!local && !occupied) return { ok: false, reason: "cityNotOwned", state, order: null, cost: 0, plan: null };
  }
  const plan = mobilisationPlan({ world, state: current, owner: who, rate, mix, graph, date: day });
  if (plan.available <= 0) return { ok: false, reason: "noMen", state, order: null, cost: 0, plan };
  if (ordered > plan.available) return { ok: false, reason: "overLimit", state, order: null, cost: 0, plan };
  const mixCounts = mixMenFor(ordered, mix);
  let sequence = current.mobilisations.length + 1;
  let id = `mob:${fold(who)}:${day || "undated"}:${sequence}`;
  while (unitExists(current, id)) {
    sequence += 1;
    id = `mob:${fold(who)}:${day || "undated"}:${sequence}`;
  }
  const order = {
    id,
    owner: who,
    cityId: city,
    rate,
    mix: mixCounts,
    orderedMen: ordered,
    arrivedMen: 0,
    orderedDate: day,
    lastArrivalDate: day,
    status: "arriving",
  };
  const next = normalizeBattleSystemState({
    ...current,
    mobilisations: [...current.mobilisations, order],
  });
  const saved = next.mobilisations.find((row) => row.id === id) ?? order;
  return {
    ok: true,
    reason: "",
    state: next,
    order: saved,
    cost: plan.raiseCostForMen(ordered),
    plan,
  };
};

export const cancelMobilisation = (state, { orderId = "" } = {}) => {
  const current = normalizeBattleSystemState(state);
  if (!current) return { ok: false, reason: "orderMissing", state };
  const id = clean(orderId);
  const index = current.mobilisations.findIndex((order) => order.id === id);
  if (index < 0) return { ok: false, reason: "orderMissing", state };
  const order = current.mobilisations[index];
  if (order.status !== "arriving") return { ok: false, reason: "orderNotArriving", state };
  const mobilisations = current.mobilisations.map((row) => (row.id === id ? { ...row, status: "cancelled" } : row));
  return {
    ok: true,
    reason: "",
    order: { ...order, status: "cancelled" },
    state: normalizeBattleSystemState({ ...current, mobilisations }),
  };
};

// Disband a live army. No refund is paid (settings.money.disbandRefundShare).
export const disbandArmy = (state, { armyId = "" } = {}) => {
  const current = normalizeBattleSystemState(state);
  if (!current) return { ok: false, reason: "armyMissing", state };
  const id = clean(armyId);
  const index = current.armies.findIndex((army) => army.id === id);
  if (index < 0) return { ok: false, reason: "armyMissing", state };
  const army = current.armies[index];
  if (GONE.has(army.status)) return { ok: false, reason: "armyGone", state };
  const nextArmy = {
    ...army,
    status: "disbanded",
    targetId: "",
    path: [],
    marchProgress: 0,
    corps: [],
  };
  const armies = current.armies.map((row, at) => (at === index ? nextArmy : row));
  return {
    ok: true,
    reason: "",
    army: nextArmy,
    state: normalizeBattleSystemState({ ...current, armies }),
  };
};

// One day's call-up arrivals and recovery. Returns cloned rows ready for the
// day loop, without touching the input.
export const advanceMobilisations = ({
  mobilisations = [],
  armies = [],
  date = "",
  graph = null,
  settings = S,
} = {}) => {
  const day = clean(date, 40);
  const orders = (Array.isArray(mobilisations) ? mobilisations : []).map(cloneOrder);
  const nextArmies = (Array.isArray(armies) ? armies : []).map(cloneArmy);
  const arrivals = [];
  const recovered = [];
  const interval = Math.max(1, whole(settings?.mobilisation?.arrivalIntervalDays, S.mobilisation.arrivalIntervalDays));
  const arrivalShare = Math.max(0, Math.min(1, number(settings?.mobilisation?.arrivalShareEveryInterval, S.mobilisation.arrivalShareEveryInterval)));

  const placeLevies = (order, chunk) => {
    const owner = clean(order.owner);
    const city = clean(order.cityId);
    let host = nextArmies.find((army) => !GONE.has(army.status) && sameName(army.owner, owner) && army.locationId === city);
    if (!host) {
      host = {
        id: `army:${fold(owner)}:${city}:${nextArmies.length + 1}`,
        owner,
        name: `${owner} army`,
        men: cloneMen({}),
        morale: 80,
        supply: "fed",
        supplyRatio: 1,
        cutOffDays: 0,
        holdsUntilDate: "",
        locationId: city,
        targetId: "",
        path: [],
        marchProgress: 0,
        lastMoveDate: day,
        formation: "spread",
        stance: "normal",
        status: "ready",
        corps: [],
        createdDate: day,
        peakMen: 0,
        lastRecoveryDate: day,
      };
      nextArmies.push(host);
    }
    addToArmyMen(host, chunk);
    if (!host.lastRecoveryDate) host.lastRecoveryDate = day;
    // Keep corps placement for a city that exists on the map; an unplaced
    // army still gets corps when the day loop places it.
    if (graph && graph.has?.(city)) {
      const shares = { infantry: host.men.infantry, cavalry: host.men.cavalry, artillery: host.men.artillery };
      host.corps = ARMS.filter((kind) => shares[kind] > 0).map((kind) => ({
        id: `${host.id}:${kind}`,
        kind,
        regionId: city,
        men: { infantry: kind === "infantry" ? shares.infantry : 0, cavalry: kind === "cavalry" ? shares.cavalry : 0, artillery: kind === "artillery" ? shares.artillery : 0 },
      }));
    }
    return host;
  };

  for (const order of orders) {
    if (order.status !== "arriving" || order.arrivedMen >= order.orderedMen) continue;
    if (!order.lastArrivalDate) {
      order.lastArrivalDate = order.orderedDate || day;
      if (!order.lastArrivalDate) continue;
    }
    const elapsed = diffGameDays(order.lastArrivalDate, day);
    if (!Number.isFinite(elapsed) || elapsed < interval) continue;
    const rounds = Math.floor(elapsed / interval);
    for (let round = 0; round < rounds && order.arrivedMen < order.orderedMen; round += 1) {
      const remaining = order.orderedMen - order.arrivedMen;
      const chunk = Math.min(remaining, Math.max(1, Math.round(order.orderedMen * arrivalShare)));
      order.arrivedMen = Math.min(order.orderedMen, order.arrivedMen + chunk);
      order.lastArrivalDate = addGameDays(order.lastArrivalDate, interval);
      const army = placeLevies(order, chunk);
      arrivals.push({
        orderId: order.id,
        owner: order.owner,
        cityId: order.cityId,
        armyId: army.id,
        men: chunk,
        date: day,
      });
      if (order.arrivedMen >= order.orderedMen) order.status = "done";
    }
  }

  const recoveryInterval = Math.max(1, whole(settings?.mobilisation?.recoveryIntervalDays, S.mobilisation.recoveryIntervalDays));
  const recoveryShare = Math.max(0, Math.min(1, number(settings?.mobilisation?.recoveryShareEveryInterval, S.mobilisation.recoveryShareEveryInterval)));
  for (const army of nextArmies) {
    if (GONE.has(army.status)) continue;
    const total = armyMenTotal(army);
    const peak = Math.max(total, whole(army.peakMen));
    if (!(peak > total)) continue;
    if (!army.lastRecoveryDate) {
      army.lastRecoveryDate = day;
      continue;
    }
    if (army.supply !== "fed" || !["ready", "resting"].includes(army.status)) continue;
    const elapsed = diffGameDays(army.lastRecoveryDate, day);
    if (!Number.isFinite(elapsed) || elapsed < recoveryInterval) continue;
    const rounds = Math.floor(elapsed / recoveryInterval);
    const gap = peak - total;
    const chunk = Math.min(gap, Math.max(1, Math.round(peak * recoveryShare * rounds)));
    if (chunk <= 0) continue;
    addToArmyMen(army, chunk);
    army.lastRecoveryDate = addGameDays(army.lastRecoveryDate, recoveryInterval * rounds);
    recovered.push({ armyId: army.id, owner: army.owner, men: chunk, date: day });
  }

  return { mobilisations: orders, armies: nextArmies, arrivals, recovered };
};

const ownerCityOf = (graph, owner) => {
  if (!graph || !Array.isArray(graph.ids)) return "";
  const own = graph.ids.filter((id) => sameName(graph.regionOf?.(id)?.owner, owner));
  return own.find((id) => graph.regionOf?.(id)?.capital === true) ?? own[0] ?? "";
};

// When a war has belligerents with no force at all (a newly started war, or a
// save from before this rule), raise part of what each can call up as a ready
// army at its capital. The share of the limit and the era come from settings.
// An owner who already has a live army or an arriving call-up is left alone.
export const autoMobiliseForWars = (state, {
  world = {},
  wars = [],
  date = "",
  graph = null,
} = {}) => {
  const current = normalizeBattleSystemState(state);
  if (!current) return current;
  const day = clean(date, 40);
  const active = (Array.isArray(wars) ? wars : []).filter((war) => war && clean(war.id) && fold(war.status || "active") !== "ended");
  if (active.length === 0) return current;
  const era = battleSystemEra(world ?? {}, day);
  const share = Math.max(0.01, Math.min(1, number(era?.warStartShare, 0.3)));
  const owners = [];
  for (const war of active) {
    for (const name of [...(Array.isArray(war.sideA) ? war.sideA : []), ...(Array.isArray(war.sideB) ? war.sideB : [])]) {
      const owner = clean(name);
      if (owner && !owners.some((seen) => sameName(seen, owner))) owners.push(owner);
    }
  }
  if (owners.length === 0) return current;
  let next = current;
  for (const owner of owners) {
    const hasArmy = next.armies.some((army) => !GONE.has(army.status) && sameName(army.owner, owner) && armyMenTotal(army) > 0);
    const hasOrder = next.mobilisations.some((order) => sameName(order.owner, owner) && (order.status === "arriving" || order.arrivedMen < order.orderedMen));
    if (hasArmy || hasOrder) continue;
    const cityId = ownerCityOf(graph, owner);
    if (!cityId) continue;
    const plan = mobilisationPlan({ world, state: next, owner, rate: "professional", mix: S.mobilisation.defaultMix, graph, date: day });
    const available = Math.max(0, Math.floor(plan.available));
    if (available <= 0) continue;
    const orderedMen = Math.max(1, Math.min(available, Math.round(available * share)));
    const mixCounts = mixMenFor(orderedMen, S.mobilisation.defaultMix);
    let sequence = next.mobilisations.length + 1;
    let orderId = `mob:${fold(owner)}:${day || "undated"}:${sequence}`;
    while (next.mobilisations.some((order) => order.id === orderId)) {
      sequence += 1;
      orderId = `mob:${fold(owner)}:${day || "undated"}:${sequence}`;
    }
    let armySeq = next.armies.length + 1;
    let armyId = `army:${fold(owner)}:${cityId}:${armySeq}`;
    while (next.armies.some((army) => army.id === armyId)) {
      armySeq += 1;
      armyId = `army:${fold(owner)}:${cityId}:${armySeq}`;
    }
    const corps = ARMS.filter((kind) => mixCounts[kind] > 0).map((kind) => ({
      id: `${armyId}:${kind}`,
      kind,
      regionId: cityId,
      men: { infantry: kind === "infantry" ? mixCounts.infantry : 0, cavalry: kind === "cavalry" ? mixCounts.cavalry : 0, artillery: kind === "artillery" ? mixCounts.artillery : 0 },
    }));
    const order = {
      id: orderId,
      owner,
      cityId,
      rate: "professional",
      mix: mixCounts,
      orderedMen,
      arrivedMen: orderedMen,
      orderedDate: day,
      lastArrivalDate: day,
      status: "done",
    };
    const army = {
      id: armyId,
      owner,
      name: `${owner} army`,
      men: mixCounts,
      morale: S.morale.start,
      supply: "fed",
      supplyRatio: 1,
      cutOffDays: 0,
      holdsUntilDate: "",
      locationId: cityId,
      targetId: "",
      path: [],
      marchProgress: 0,
      lastMoveDate: day,
      formation: "spread",
      stance: "normal",
      status: "ready",
      corps,
      createdDate: day,
      peakMen: orderedMen,
      lastRecoveryDate: day,
    };
    next = normalizeBattleSystemState({
      ...next,
      armies: [...next.armies, army],
      mobilisations: [...next.mobilisations, order],
    });
  }
  return next;
};

// Keep the saved Battle System war rows in step with the world's war ledger.
// A new active war gets its start date, sides' initial support (attacker 55,
// defender 65 from settings) and any stated goals. An ended war gets its end
// date. Rows are left alone when the world gives no matching war.
export const syncBattleSystemWars = (state, worldWars = [], { date = "" } = {}) => {
  const current = normalizeBattleSystemState(state);
  if (!current) return current;
  const day = clean(date, 40);
  const incoming = (Array.isArray(worldWars) ? worldWars : []).filter((war) => war && clean(war.id));
  if (incoming.length === 0) return current;
  const byId = new Map(current.wars.map((war) => [war.warId, war]));
  const touched = new Set();
  for (const war of incoming) {
    const warId = clean(war.id);
    touched.add(warId);
    const existing = byId.get(warId);
    const ended = fold(war.status || "active") === "ended";
    if (existing) {
      const next = {
        ...existing,
        startedDate: existing.startedDate || clean(war.startedDate ?? war.startDate ?? day, 40),
        endedDate: ended ? (existing.endedDate || clean(war.endedDate ?? day, 40)) : existing.endedDate,
      };
      byId.set(warId, next);
      continue;
    }
    if (ended) continue;
    const support = {};
    for (const name of Array.isArray(war.sideA) ? war.sideA : []) {
      const key = clean(name);
      if (key) support[key] = number(S.warSupport.startAttacker, 55);
    }
    for (const name of Array.isArray(war.sideB) ? war.sideB : []) {
      const key = clean(name);
      if (key) support[key] = number(S.warSupport.startDefender, 65);
    }
    const goals = war.goals && typeof war.goals === "object" && !Array.isArray(war.goals) ? war.goals : {};
    byId.set(warId, {
      warId,
      startedDate: clean(war.startedDate ?? war.startDate ?? day, 40),
      endedDate: "",
      goals,
      support,
      points: {},
    });
  }
  const rows = [...byId.values()];
  let next = normalizeBattleSystemState({ ...current, wars: rows });
  // A war ended by the game's own peace system takes its belligerents' armies
  // and arriving call-ups down, unless that country still fights another war.
  const activeOwners = new Set();
  const endedOwners = new Set();
  for (const war of incoming) {
    const ended = fold(war.status || "active") === "ended";
    const names = [...(Array.isArray(war.sideA) ? war.sideA : []), ...(Array.isArray(war.sideB) ? war.sideB : [])]
      .map(fold).filter(Boolean);
    for (const name of names) (ended ? endedOwners : activeOwners).add(name);
  }
  for (const name of endedOwners) {
    if (activeOwners.has(name)) continue;
    next = normalizeBattleSystemState({
      ...next,
      armies: next.armies.map((army) => (fold(army.owner) === name && !GONE.has(army.status)
        ? { ...army, status: "disbanded", men: { infantry: 0, cavalry: 0, artillery: 0 }, path: [], targetId: "", marchProgress: 0, corps: [] }
        : army)),
      mobilisations: next.mobilisations.map((order) => (fold(order.owner) === name && order.status !== "done" && order.status !== "cancelled"
        ? { ...order, status: "cancelled" }
        : order)),
    });
  }
  return next;
};
