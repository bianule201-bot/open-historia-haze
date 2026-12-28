/*! Open Historia — Battle System: war support, war points and peace terms © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// War support falls with losses and hard times and rises with victory. What a
// side has won and taken becomes war points. A peace may annex land (occupied
// land costs far less than land never taken, and a capital costs more), return
// land for nothing, or trade an occupied region back for a rebate. At peace
// every occupied region not named in the settlement goes back to its legal
// owner. A demand above the agreed share of earned points angers other
// countries. A country whose support is under 30 seeks terms, and at 0 it must
// accept any terms put to it.
//
// Pure. No map file, feature switch or model is read here.

import { BATTLE_SYSTEM_SETTINGS } from "./settings.js";
import { normalizeBattleSystemState, battleSystemArmyMen } from "./state.js";
import { occupationIsCompleted } from "./occupation.js";
import { battleSystemOccupationWorldPatch } from "./occupation.js";

const WS = BATTLE_SYSTEM_SETTINGS.warSupport;
const P = BATTLE_SYSTEM_SETTINGS.peace;
const GONE = new Set(["destroyed", "disbanded", "surrendered"]);

const clean = (value, most = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
const fold = (value) => clean(value).toLowerCase();
const sameName = (one, other) => fold(one) === fold(other);
const list = (value) => (Array.isArray(value) ? value : []);
const uniqueNames = (values) => {
  const seen = new Set();
  const out = [];
  for (const raw of list(values)) {
    const name = clean(raw);
    const key = fold(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
};
const number = (value, fallback = 0) => {
  const found = Number(value);
  return Number.isFinite(found) ? found : fallback;
};
const round2 = (value) => Math.round(value * 100) / 100;
const clampSupport = (value) => Math.max(number(WS.min, 0), Math.min(number(WS.max, 100), value));

const warRowOf = (wars, warId) => list(wars).find((row) => clean(row?.warId) === clean(warId)) ?? null;
const activeWorldWar = (world, warId) => list(world?.wars).find((war) => war && clean(war.id) === clean(warId) && fold(war.status || "active") !== "ended") ?? null;
const sideOf = (war, owner) => {
  if (uniqueNames(war?.sideA).some((name) => sameName(name, owner))) return "A";
  if (uniqueNames(war?.sideB).some((name) => sameName(name, owner))) return "B";
  return "";
};
const sideMembers = (war, side) => uniqueNames(side === "A" ? war?.sideA : war?.sideB);
const otherSide = (side) => (side === "A" ? "B" : "A");

// A copy of the war rows with one country's support changed by `delta`.
const addSupport = (wars, warId, owner, delta) => {
  const id = clean(warId);
  const who = clean(owner);
  if (!id || !who) return { wars, changed: false, before: 0, after: 0 };
  let changed = false;
  let before = 0;
  let after = 0;
  const next = list(wars).map((row) => {
    if (clean(row?.warId) !== id) return row;
    const key = Object.keys(row.support ?? {}).find((name) => sameName(name, who));
    if (!key) return row;
    before = number(row.support[key], WS.startAttacker);
    after = clampSupport(before + delta);
    changed = Math.abs(after - before) > 1e-9;
    return { ...row, support: { ...row.support, [key]: after } };
  });
  return { wars: changed ? next : wars, changed, before, after };
};

const addPoints = (wars, warId, owner, points) => {
  const id = clean(warId);
  const who = clean(owner);
  if (!id || !who || !(points > 0)) return wars;
  let changed = false;
  const next = list(wars).map((row) => {
    if (clean(row?.warId) !== id) return row;
    const key = Object.keys(row.points ?? {}).find((name) => sameName(name, who)) ?? who;
    const before = number(row.points?.[key], 0);
    changed = true;
    return { ...row, points: { ...(row.points ?? {}), [key]: before + points } };
  });
  return changed ? next : wars;
};

// One fought battle moves both sides' support and gives the winner its big
// victory points. Lost or won battles are read from the stored winnerSide.
export const battleWarSupport = (wars, battle) => {
  const warId = clean(battle?.warId);
  if (!warId || !battle?.sides) return { wars, changes: [] };
  const attackerOwners = uniqueNames(battle.sides.attacker?.owners);
  const defenderOwners = uniqueNames(battle.sides.defender?.owners);
  const winnerSide = battle.winnerSide === "defender" ? "defender" : "attacker";
  const winnerOwners = winnerSide === "defender" ? defenderOwners : attackerOwners;
  const loserOwners = winnerSide === "defender" ? attackerOwners : defenderOwners;
  const ratio = number(battle.ratio, 1);
  const big = ratio + 1e-9 >= number(WS.bigBattleRatio, 1.25);
  const winDelta = number(big ? WS.battleWinBig : WS.battleWin, big ? 4 : 2);
  const lossDelta = number(big ? WS.battleLossBig : WS.battleLoss, big ? -6 : -3);
  let next = wars;
  const changes = [];
  for (const owner of winnerOwners) {
    const result = addSupport(next, warId, owner, winDelta);
    next = result.wars;
    if (result.changed) changes.push({ warId, owner, before: result.before, after: result.after, reason: "battleWin" });
  }
  for (const owner of loserOwners) {
    const result = addSupport(next, warId, owner, lossDelta);
    next = result.wars;
    if (result.changed) changes.push({ warId, owner, before: result.before, after: result.after, reason: "battleLoss" });
  }
  if (big) {
    const bonus = number(P.pointsPerBigVictory, 1);
    for (const owner of winnerOwners) next = addPoints(next, warId, owner, bonus);
  }
  return { wars: next, changes };
};

// A newly completed occupation hurts the legal owner's support; a capital
// hurts more on the day it falls.
export const occupationWarSupport = (wars, row, { graph = null, warId = "" } = {}) => {
  const legalOwner = clean(row?.legalOwner);
  if (!legalOwner) return { wars, changes: [] };
  const id = clean(warId) || clean(list(wars).find((entry) => Object.hasOwn(entry?.support ?? {}, legalOwner))?.warId);
  if (!id) return { wars, changes: [] };
  const region = graph?.regionOf?.(row.regionId);
  const capital = region?.capital === true;
  const delta = number(WS.regionFirstOccupiedLoss, -2) + (capital ? number(WS.capitalOccupiedExtraLoss, -8) : 0);
  const result = addSupport(wars, id, legalOwner, delta);
  return {
    wars: result.wars,
    changes: result.changed ? [{ warId: id, owner: legalOwner, before: result.before, after: result.after, reason: capital ? "capitalOccupied" : "regionOccupied" }] : [],
  };
};

// Hunger and cut-off camps wear a country's war support down each day.
export const dailyWarSupport = (wars, armies = []) => {
  let next = wars;
  const changes = [];
  for (const army of list(armies)) {
    if (!army || GONE.has(army.status) || battleSystemArmyMen(army) <= 0) continue;
    const delta = army.supply === "cutOff"
      ? number(WS.cutOffPerDay, -1)
      : army.supply === "starving" ? number(WS.starvingPerDay, -1) : 0;
    if (!delta) continue;
    for (const row of list(next)) {
      if (row.endedDate) continue;
      const result = addSupport(next, row.warId, army.owner, delta);
      if (!result.changed) continue;
      next = result.wars;
      changes.push({ warId: row.warId, owner: clean(army.owner), before: result.before, after: result.after, reason: army.supply });
    }
  }
  return { wars: next, changes };
};

// A country under `seekTermsBelow` asks for terms once. Its name is kept in
// the war row's `sought` list so it is not asked again every day.
export const seekPeaceNotices = (wars, worldWars, { date = "", settings = BATTLE_SYSTEM_SETTINGS } = {}) => {
  const threshold = number(WS.seekTermsBelow, 30);
  const day = clean(date, 40);
  let changed = false;
  const notices = [];
  const next = list(wars).map((row) => {
    if (row.endedDate) return row;
    const war = list(worldWars).find((entry) => entry && clean(entry.id) === row.warId && fold(entry.status || "active") !== "ended");
    if (!war) return row;
    const sought = new Set(list(row.sought).map(fold));
    let added = null;
    const names = uniqueNames([...list(war.sideA), ...list(war.sideB)]);
    for (const name of names) {
      const key = Object.keys(row.support ?? {}).find((candidate) => sameName(candidate, name));
      if (!key) continue;
      const support = number(row.support[key], 100);
      if (support + 1e-9 >= threshold) continue;
      if (sought.has(fold(name))) continue;
      sought.add(fold(name));
      added ??= [];
      added.push({
        warId: row.warId,
        date: day,
        type: "allyCall",
        key: `peace:${row.warId}:${fold(name)}`,
        owner: name,
        data: { warId: row.warId, from: name, kind: "peace", support: round2(support), forced: support <= number(WS.mustAcceptAt, 0) },
      });
    }
    if (!added) return row;
    changed = true;
    notices.push(...added);
    return { ...row, sought: [...new Set([...list(row.sought), ...added.map((entry) => entry.owner)])] };
  });
  return { wars: changed ? next : wars, notices };
};

// The legal owner of a region, even while an occupier holds it.
export const legalOwnerOf = (world, state, graph, regionId) => {
  const id = clean(regionId);
  if (!id) return "";
  const sovereign = clean(world?.regionSovereigntyOverrides?.[id]);
  if (sovereign) return sovereign;
  const row = normalizeBattleSystemState(state)?.occupations.find((entry) => entry.regionId === id && occupationIsCompleted(entry));
  if (row) return clean(row.legalOwner);
  const override = clean(world?.regionOwnershipOverrides?.[id]);
  if (override) return override;
  return clean(graph?.regionOf?.(id)?.owner);
};

const capitalOf = (graph, regionId) => graph?.regionOf?.(regionId)?.capital === true;

const sideHoldsRegion = (state, war, side, regionId) => {
  const owners = sideMembers(war, side);
  return list(normalizeBattleSystemState(state)?.occupations).some((row) => row.regionId === regionId
    && occupationIsCompleted(row)
    && owners.some((name) => sameName(name, row.occupier)));
};

const claimedBy = (world, state, war, side, regionId) => {
  const owners = sideMembers(war, side);
  const row = warRowOf(list(normalizeBattleSystemState(state)?.wars), war?.id);
  const goals = list(normalizeBattleSystemState(state)?.wars).find((entry) => entry.warId === clean(war?.id))?.goals ?? {};
  for (const owner of owners) {
    if (list(row?.goals?.[owner]).includes(regionId)) return true;
    const key = Object.keys(goals).find((name) => sameName(name, owner));
    if (list(key ? goals[key] : null).includes(regionId)) return true;
    const claims = list(world?.regionClaimants?.[regionId]);
    if (claims.some((name) => sameName(name, owner))) return true;
  }
  return false;
};

// The cost in war points of one demand, read from the settings table.
export const peaceDemandCost = (world, state, {
  warId = "",
  from = "",
  regionId = "",
  kind = "annex",
  giveBack = [],
  graph = null,
  settings = BATTLE_SYSTEM_SETTINGS,
} = {}) => {
  const cost = settings?.peace?.cost ?? P.cost;
  const war = activeWorldWar(world, warId);
  const id = clean(regionId);
  if (!war || !id) return { regionId: id, kind, cost: 0, occupied: false, claimed: false, capital: false, legalOwner: "" };
  const side = sideOf(war, from);
  if (!side) return { regionId: id, kind, cost: 0, occupied: false, claimed: false, capital: false, legalOwner: "" };
  const legalOwner = legalOwnerOf(world, state, graph, id);
  const enemySide = otherSide(side);
  const enemyRegion = sideMembers(war, enemySide).some((name) => sameName(name, legalOwner));
  const occupied = sideHoldsRegion(state, war, side, id);
  const claimed = claimedBy(world, state, war, side, id);
  const capital = capitalOf(graph, id);
  if (kind === "return") return { regionId: id, kind, cost: 0, occupied, claimed, capital, legalOwner };
  if (!enemyRegion && kind !== "return") return { regionId: id, kind, cost: 0, occupied, claimed, capital, legalOwner, invalid: true };
  let points;
  if (occupied) points = capital ? cost.annexOccupiedCapital : cost.annexOccupied;
  else if (claimed) points = capital ? cost.annexUnoccupiedClaimedCapital : cost.annexUnoccupiedClaimed;
  else points = capital ? cost.annexUnoccupiedUnclaimedCapital : cost.annexUnoccupiedUnclaimed;
  if (kind === "trade") {
    const returned = list(giveBack).filter((region) => clean(region) && !sameName(region, id)).length;
    points = Math.max(0, points - returned * number(cost.tradeRebatePerOccupiedRegionGivenBack, 1));
  }
  return { regionId: id, kind, cost: points, occupied, claimed, capital, legalOwner, enemyRegion };
};

// Enemy regions that may be named in a settlement, occupied ones first and
// then claimed ones, each with its cost. Limited to `most` for a readable list.
export const availablePeaceDemands = (world, state, {
  warId = "",
  from = "",
  graph = null,
  names = null,
  most = 18,
  settings = BATTLE_SYSTEM_SETTINGS,
} = {}) => {
  const war = activeWorldWar(world, warId);
  if (!war) return [];
  const side = sideOf(war, from);
  if (!side) return [];
  const enemySide = otherSide(side);
  const enemies = sideMembers(war, enemySide);
  const ids = new Set();
  if (graph && Array.isArray(graph.ids)) for (const id of graph.ids) ids.add(clean(id));
  for (const id of Object.keys(world?.regionOwnershipOverrides ?? {})) ids.add(clean(id));
  for (const id of Object.keys(world?.regionSovereigntyOverrides ?? {})) ids.add(clean(id));
  for (const row of list(normalizeBattleSystemState(state)?.occupations)) ids.add(clean(row.regionId));
  const nameOf = (id) => clean(typeof names?.get === "function" ? names.get(id) : names?.[id]) || graph?.nameOf?.(id) || id;
  const rows = [];
  for (const regionId of ids) {
    if (!regionId) continue;
    const legalOwner = legalOwnerOf(world, state, graph, regionId);
    if (!enemies.some((name) => sameName(name, legalOwner))) continue;
    const demand = peaceDemandCost(world, state, { warId, from, regionId, kind: "annex", graph, settings });
    rows.push({
      regionId,
      name: nameOf(regionId),
      legalOwner,
      occupied: demand.occupied,
      claimed: demand.claimed,
      capital: demand.capital,
      cost: demand.cost,
      kind: "annex",
    });
  }
  rows.sort((one, other) => Number(other.occupied) - Number(one.occupied)
    || Number(other.claimed) - Number(one.claimed)
    || one.cost - other.cost
    || one.name.localeCompare(other.name));
  return rows.slice(0, Math.max(1, Math.trunc(number(most, 18))));
};

// Points a side has earned in one war: big victories recorded on the war row
// plus every enemy region it has finished occupying (a capital is worth more).
export const warPointsFor = (world, state, { warId = "", owner = "", graph = null } = {}) => {
  const war = activeWorldWar(world, warId);
  const current = normalizeBattleSystemState(state);
  if (!war || !current) return 0;
  const side = sideOf(war, owner);
  if (!side) return 0;
  const row = warRowOf(current.wars, warId);
  let points = 0;
  for (const name of sideMembers(war, side)) {
    const key = Object.keys(row?.points ?? {}).find((candidate) => sameName(candidate, name));
    if (key) points += number(row.points[key], 0);
  }
  const seen = new Set();
  for (const entry of current.occupations) {
    if (!occupationIsCompleted(entry) || seen.has(entry.regionId)) continue;
    const occupierSide = sideOf(war, entry.occupier);
    const legalSide = sideOf(war, entry.legalOwner);
    if (occupierSide !== side || legalSide !== otherSide(side)) continue;
    seen.add(entry.regionId);
    points += capitalOf(graph, entry.regionId) ? number(P.pointsPerOccupiedCapital, 3) : number(P.pointsPerOccupiedOrdinaryRegion, 1);
  }
  return points;
};

// Whether a country takes the terms put to it. White peace (cost 0) is always
// taken; a forced country at 0 support takes anything; support at or above 60
// refuses all demands; 30-59 accepts up to half the earned points; under 30
// accepts up to all earned points.
export const peaceAcceptance = ({ support = 0, earnedPoints = 0, cost = 0, settings = BATTLE_SYSTEM_SETTINGS } = {}) => {
  const rules = settings?.peace ?? P;
  const value = number(support, 0);
  const earned = Math.max(0, number(earnedPoints, 0));
  const points = Math.max(0, number(cost, 0));
  if (combinationZero(points)) return { accepted: true, forced: false, reason: "whitePeace" };
  if (value <= number(WS.mustAcceptAt, 0)) return { accepted: true, forced: true, reason: "forced" };
  if (value >= number(rules.noDemandsAtOrAboveSupport, 60)) return { accepted: false, forced: false, reason: "support" };
  if (points > earned) return { accepted: false, forced: false, reason: "points" };
  if (value < number(rules.acceptAllPointsBelowSupport, 30)) return { accepted: true, forced: false, reason: "allPoints" };
  if (value < number(rules.acceptHalfPointsBelowSupport, 60) && points <= earned / 2 + 1e-9) {
    return { accepted: true, forced: false, reason: "halfPoints" };
  }
  return { accepted: false, forced: false, reason: "points" };
};
const combinationZero = (value) => Math.abs(value) < 1e-9;

// Price a set of demands and say whether the enemy would take them, without
// changing anything. The war panel shows this as the player picks demands and
// makePeaceOffer uses the same figures for the settlement.
export const pricePeaceOffer = (world, state, {
  warId = "",
  from = "",
  demands = [],
  graph = null,
  settings = BATTLE_SYSTEM_SETTINGS,
} = {}) => {
  const current = normalizeBattleSystemState(state);
  const who = clean(from);
  const war = activeWorldWar(world, warId);
  if (!current || !war) return { ok: false, reason: "warMissing", state, world };
  const side = sideOf(war, who);
  if (!side) return { ok: false, reason: "notInWar", state, world };
  const enemySide = otherSide(side);
  const enemies = sideMembers(war, enemySide);
  const target = enemies[0] ?? "";
  if (!target) return { ok: false, reason: "noEnemy", state, world };
  const row = warRowOf(current.wars, war.id);
  const supportKey = Object.keys(row?.support ?? {}).find((name) => sameName(name, target));
  const targetSupport = supportKey
    ? number(row.support[supportKey], 0)
    : number(side === "A" ? WS.startDefender : WS.startAttacker, 65);
  const rawDemands = [];
  for (const raw of list(demands)) {
    const regionId = clean(raw?.regionId);
    const kind = ["annex", "return", "trade"].includes(raw?.kind) ? raw.kind : "annex";
    if (!regionId || rawDemands.some((entry) => entry.regionId === regionId)) continue;
    rawDemands.push({ regionId, kind, giveBack: uniqueNames(raw?.giveBack).filter((id) => !sameName(id, regionId)) });
  }
  // A region taken in the same offer (annex or trade) cannot also be a give-back;
  // one listed as a return still counts once.
  const claimedIds = new Set(rawDemands.filter((entry) => entry.kind !== "return").map((entry) => entry.regionId));
  // Every region given back lowers the price once for the whole offer, even
  // when several trade demands each carry the same give-back list.
  const givenBack = [];
  for (const entry of rawDemands) {
    if (entry.kind !== "trade") continue;
    for (const id of entry.giveBack) {
      if (claimedIds.has(id) || givenBack.some((seen) => sameName(seen, id))) continue;
      givenBack.push(id);
    }
  }
  const cleanDemands = [];
  for (const raw of rawDemands) {
    const entry = { regionId: raw.regionId, kind: raw.kind, giveBack: raw.giveBack };
    const priced = peaceDemandCost(world, current, { warId: war.id, from: who, regionId: entry.regionId, kind: entry.kind, giveBack: [], graph, settings });
    if (priced.invalid) return { ok: false, reason: "invalidDemand", state, world };
    entry.cost = priced.cost;
    entry.legalOwner = priced.legalOwner;
    entry.occupied = priced.occupied;
    entry.claimed = priced.claimed;
    entry.capital = priced.capital;
    cleanDemands.push(entry);
  }
  const rebatePer = number(settings?.peace?.cost?.tradeRebatePerOccupiedRegionGivenBack, P.cost.tradeRebatePerOccupiedRegionGivenBack);
  const rebate = cleanDemands.some((entry) => entry.kind === "trade") ? givenBack.length * rebatePer : 0;
  const cost = Math.max(0, cleanDemands.reduce((sum, entry) => sum + number(entry.cost, 0), 0) - rebate);
  const earned = warPointsFor(world, current, { warId: war.id, owner: who, graph });
  const acceptance = peaceAcceptance({ support: targetSupport, earnedPoints: earned, cost, settings });
  return { ok: true, reason: "", war, side, target, enemies, demands: cleanDemands, cost, earned, acceptance, state: current };
};

const relationLoss = (world, from, war, amount) => {
  if (!(amount > 0)) return { relations: world?.relations, anger: {} };
  const enemies = new Set([...sideMembers(war, "A"), ...sideMembers(war, "B")].map(fold));
  const anger = {};
  let changed = false;
  const relations = list(world?.relations).map((row) => {
    if (!row || typeof row !== "object") return row;
    const a = clean(row.a);
    const b = clean(row.b);
    let other = "";
    if (sameName(a, from)) other = b;
    else if (sameName(b, from)) other = a;
    if (!other || enemies.has(fold(other))) return row;
    const loss = Math.max(0, amount);
    anger[other] = round2(Math.max(number(anger[other], 0), loss));
    changed = true;
    return { ...row, score: Math.max(-100, Math.min(100, number(row.score, 0) - loss)), lastUpdatedDate: clean(row.lastUpdatedDate) };
  });
  return { relations: changed ? relations : world?.relations, anger };
};

// Make peace on the terms `from` demands. `demands` is a list of
// { regionId, kind: "annex" | "return" | "trade", giveBack?: [regionId] }.
// Returns { ok, accepted, reason, forced, cost, earned, anger, treaty, state,
// world }; when refused, state and world are unchanged.
export const makePeaceOffer = (world, state, {
  warId = "",
  from = "",
  demands = [],
  date = "",
  graph = null,
  names = null,
  settings = BATTLE_SYSTEM_SETTINGS,
} = {}) => {
  const day = clean(date, 40);
  const who = clean(from);
  const quote = pricePeaceOffer(world, state, { warId, from: who, demands, graph, settings });
  if (!quote.ok) return { ok: false, accepted: false, reason: quote.reason, state, world };
  const { war, side, enemies, target, acceptance } = quote;
  const current = quote.state;
  const { demands: cleanDemands, cost, earned } = quote;
  if (!acceptance.accepted) {
    return { ok: true, accepted: false, reason: "peaceRefused", forced: false, cost, earned, anger: {}, acceptance, state, world };
  }

  const transferred = cleanDemands.filter((entry) => entry.kind !== "return" && !entry.occupied);
  const annexed = cleanDemands.filter((entry) => entry.kind !== "return");
  const returnedIds = new Set(cleanDemands.flatMap((entry) => (entry.kind === "return" ? [entry.regionId] : entry.giveBack)).filter(Boolean));
  const warSides = new Set([...sideMembers(war, side), ...enemies].map(fold));
  const occupations = current.occupations.filter((entry) => {
    if (returnedIds.has(entry.regionId)) return false;
    const legalIn = warSides.has(fold(entry.legalOwner));
    const occupierIn = warSides.has(fold(entry.occupier));
    return !(legalIn && occupierIn && !sameName(entry.legalOwner, entry.occupier));
  });
  const wars = current.wars.map((entry) => (entry.warId === war.id ? { ...entry, endedDate: day } : entry));
  const nextState = normalizeBattleSystemState({ ...current, occupations, wars });

  // Released occupations go back to their legal owners first, then named
  // annexations and trades write the new owner over them.
  const released = battleSystemOccupationWorldPatch(world, nextState) ?? {};
  const owners = { ...(released.regionOwnershipOverrides ?? world.regionOwnershipOverrides ?? {}) };
  const sovereigns = { ...(released.regionSovereigntyOverrides ?? world.regionSovereigntyOverrides ?? {}) };
  const claimants = { ...(released.regionClaimants ?? world.regionClaimants ?? {}) };
  const settled = new Set(list(released.settledRegionClaims ?? world.settledRegionClaims).map((name) => clean(name)).filter(Boolean));
  for (const entry of annexed) {
    owners[entry.regionId] = who;
    delete sovereigns[entry.regionId];
    const oldClaims = list(claimants[entry.regionId]).filter((name) => !sameName(name, who) && !sameName(name, entry.legalOwner));
    claimants[entry.regionId] = oldClaims;
    if (oldClaims.length === 0) {
      delete claimants[entry.regionId];
      settled.add(entry.regionId);
    }
  }
  for (const regionId of returnedIds) {
    const legal = legalOwnerOf(world, current, graph, regionId);
    if (legal) owners[regionId] = legal;
    delete sovereigns[regionId];
    const oldClaims = list(claimants[regionId]).filter((name) => !sameName(name, legal));
    claimants[regionId] = oldClaims;
    if (oldClaims.length === 0) {
      delete claimants[regionId];
      settled.add(regionId);
    }
  }

  // Greedy demands turn other countries against the demander.
  const greedyAbove = number(earned, 0) * number(P.greedyShareOfPoints, 0.5);
  const excess = Math.max(0, cost - greedyAbove);
  const unoccupied = cleanDemands.filter((entry) => entry.kind === "annex" && !entry.occupied).length;
  const angerRaw = excess > 0
    ? Math.min(0, -(excess * Math.abs(number(P.greedyRelationLossPerPoint, 1))
      + unoccupied * Math.abs(number(P.greedyUnoccupiedExtraLossPerRegion, 2))))
    : 0;
  const angerLoss = Math.max(number(P.greedyRelationLossMost, -10), angerRaw);
  const { relations, anger } = relationLoss(world, who, war, Math.abs(angerLoss));

  const annexNames = annexed.map((entry) => {
    const name = typeof names?.get === "function" ? names.get(entry.regionId) : names?.[entry.regionId];
    return clean(name) || graph?.nameOf?.(entry.regionId) || entry.regionId;
  });
  const treatyIdBase = `treaty:${war.id}:${day || "undated"}`;
  const existingIds = new Set(list(world.peaceTreaties).map((entry) => clean(entry?.id)));
  let treatyId = treatyIdBase;
  for (let serial = 2; existingIds.has(treatyId); serial += 1) treatyId = `${treatyIdBase}:${serial}`;
  const treaty = {
    id: treatyId,
    warId: war.id,
    title: clean(war.title ?? war.name),
    date: day,
    round: 0,
    from: who,
    to: target,
    sides: [sideMembers(war, side), enemies],
    terms: {
      territory: annexNames.length > 0 ? "as held" : "restored",
      reparations: null,
      ...(annexNames.length > 0 ? { cessions: annexNames.map((region) => ({ region, to: who })) } : {}),
    },
    by: "proposal",
  };
  const nextWars = list(world.wars).map((entry) => (entry && clean(entry.id) === clean(war.id)
    ? {
      ...entry,
      status: "ended",
      endedDate: day,
      lastUpdatedDate: day,
      note: clean(entry.note) || "Peace settled.",
    }
    : entry));
  const nextWorld = {
    ...world,
    regionOwnershipOverrides: owners,
    regionSovereigntyOverrides: sovereigns,
    regionClaimants: claimants,
    settledRegionClaims: [...settled],
    relations,
    wars: nextWars,
    peaceTreaties: [...list(world.peaceTreaties), treaty],
  };
  return {
    ok: true,
    accepted: true,
    forced: acceptance.forced,
    reason: acceptance.reason,
    cost,
    earned,
    anger,
    treaty,
    acceptance,
    state: nextState,
    world: nextWorld,
    transferred: transferred.map((entry) => entry.regionId),
    returned: [...returnedIds],
  };
};
