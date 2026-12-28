/*! Open Historia — Battle System: the war panel's read model © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// One pure read of what the war panel shows: the player's war, its goal, war
// support, allies and their commitment, the peace table (war points and the
// cost of each enemy region), armies and orders, and the manpower and money
// picture from the same economy and mobilisation rules the engine uses.

import { BATTLE_SYSTEM_SETTINGS } from "./settings.js";
import { normalizeBattleSystemState } from "./state.js";
import { armyMenTotal, liveArmiesOf } from "./economy.js";
import { mobilisationPlan, syncBattleSystemWars } from "./mobilisation.js";
import { commitmentForTrust } from "./allies.js";
import { availablePeaceDemands, warPointsFor } from "./peace.js";

const S = BATTLE_SYSTEM_SETTINGS;
const clean = (value, most = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
const fold = (value) => clean(value).toLowerCase();
const sameName = (one, other) => fold(one) === fold(other);
const list = (value) => (Array.isArray(value) ? value : []);

const warOf = (world, state, player, date = "") => {
  const active = list(world?.wars).filter((war) => war && clean(war.id) && fold(war.status || "active") !== "ended");
  const mine = active.find((war) => [...list(war.sideA), ...list(war.sideB)].some((name) => sameName(name, player)));
  if (!mine) return null;
  const warId = clean(mine.id);
  const synced = syncBattleSystemWars(state, [mine], { date });
  const row = synced?.wars?.find((war) => war.warId === warId) ?? null;
  const sideA = list(mine.sideA).map((name) => clean(name)).filter(Boolean);
  const sideB = list(mine.sideB).map((name) => clean(name)).filter(Boolean);
  const onA = sideA.some((name) => sameName(name, player));
  const allies = (onA ? sideA : sideB).filter((name) => !sameName(name, player));
  const enemies = onA ? sideB : sideA;
  const support = row?.support?.[clean(player)]
    ?? S.warSupport[onA ? "startAttacker" : "startDefender"]
    ?? 55;
  const goalIds = row?.goals?.[clean(player)] ?? [];
  return {
    side: onA ? "A" : "B",
    warId,
    title: clean(mine.title ?? mine.name, 160),
    startedDate: row?.startedDate || clean(mine.startedDate ?? mine.startDate, 40),
    support,
    row,
    goalIds,
    goals: goalIds,
    allies,
    enemies,
    raw: mine,
  };
};

export const warPanelModel = ({
  world = {},
  state = null,
  player = "",
  date = "",
  graph = null,
  names = null,
  rate = "professional",
  mix = S.mobilisation.defaultMix,
} = {}) => {
  const current = normalizeBattleSystemState(state) ?? normalizeBattleSystemState({});
  const who = clean(player);
  const war = warOf(world, current, who, date);
  const nameOf = (id) => clean(typeof names?.get === "function" ? names.get(id) : names?.[id]) || clean(id);
  const plan = mobilisationPlan({ world, state: current, owner: who, rate, mix, graph, date });
  const warId = war?.warId ?? "";
  const sharedTarget = war?.goalIds?.[0] ?? "";
  const enemyNames = new Set((war?.enemies ?? []).map(fold));
  const allyNames = [];
  for (const name of [
    ...(war?.allies ?? []),
    ...current.allies
      .filter((row) => row.warId === warId && !sameName(row.owner, who) && !enemyNames.has(fold(row.owner)))
      .map((row) => row.owner),
  ]) {
    if (!clean(name) || allyNames.some((seen) => sameName(seen, name))) continue;
    allyNames.push(clean(name));
  }
  const alliesInfo = (war ? allyNames : []).map((owner) => {
    const row = current.allies.find((entry) => entry.warId === warId && sameName(entry.owner, owner));
    const trust = row?.trust ?? S.allies.trustStart;
    const commitment = row?.commitment ?? commitmentForTrust(trust);
    const status = row?.status ?? "joined";
    return {
      owner,
      trust,
      commitment,
      status,
      called: Boolean(clean(row?.calledDate) || clean(row?.answeredDate)),
      sharedTarget: row?.sharedTarget || sharedTarget,
      sharedTargetName: nameOf(row?.sharedTarget || sharedTarget),
      defensiveOnly: status === "refused" || status === "holding" || commitment !== "full",
    };
  });
  const countries = new Set();
  if (graph?.regions && typeof graph.regions.values === "function") {
    for (const region of graph.regions.values()) {
      const owner = clean(region?.owner);
      if (owner) countries.add(owner);
    }
  }
  for (const entry of list(world?.wars)) {
    for (const name of [...list(entry?.sideA), ...list(entry?.sideB)]) {
      const owner = clean(name);
      if (owner) countries.add(owner);
    }
  }
  const askedNames = new Set(current.allies
    .filter((row) => row.warId === warId && (clean(row.calledDate) || clean(row.answeredDate)))
    .map((row) => fold(row.owner)));
  const inviteOptions = (war ? [...countries] : [])
    .filter((name) => !sameName(name, who)
      && !enemyNames.has(fold(name))
      && !allyNames.some((ally) => sameName(ally, name))
      && !askedNames.has(fold(name)))
    .sort((one, other) => one.localeCompare(other));
  const pending = current.pendingSkip;
  const pauseReasons = (pending?.reasons ?? []).map((reason) => {
    const parts = clean(reason.key).split(":");
    const enemyArmyId = reason.type === "aboutToEngage"
      ? parts.slice(1).find((part) => part && part !== reason.armyId) ?? ""
      : "";
    const army = current.armies.find((row) => row.id === reason.armyId);
    const enemyArmy = enemyArmyId ? current.armies.find((row) => row.id === enemyArmyId) : null;
    return {
      type: reason.type,
      key: reason.key,
      owner: reason.owner,
      armyId: reason.armyId,
      enemyArmyId,
      regionId: reason.regionId,
      regionName: reason.regionId ? nameOf(reason.regionId) : "",
      from: reason.type === "newWar" || reason.type === "allyCall" ? parts[1] || "" : "",
      kind: reason.type === "allyCall" ? parts[2] || "help" : "",
      armyName: clean(army?.name) || reason.armyId,
      enemyArmyName: clean(enemyArmy?.name) || enemyArmyId,
    };
  });
  const pause = pending ? {
    skipId: pending.skipId,
    startedDate: pending.startedDate,
    targetDate: pending.targetDate,
    pausedDate: pending.pausedDate,
    daysDone: pending.daysDone,
    daysRemaining: pending.daysRemaining,
    stage: pending.stage,
    reasons: pauseReasons,
    surrounded: pauseReasons.some((reason) => reason.type === "surrounded"),
    choices: pauseReasons.filter((reason) => reason.type === "surrounded").map((reason) => reason.key),
  } : null;
  const earnedPoints = war ? warPointsFor(world, current, { warId, owner: who, graph }) : 0;
  const demands = war ? availablePeaceDemands(world, current, { warId, from: who, graph, names, most: 14 }) : [];
  const leadEnemy = war?.enemies?.[0] ?? "";
  const enemySupport = war?.row?.support?.[leadEnemy]
    ?? (war?.side === "A" ? S.warSupport.startDefender : S.warSupport.startAttacker);
  return {
    hasWar: Boolean(war),
    warId,
    title: war?.title ?? "",
    startedDate: war?.startedDate ?? "",
    side: war?.side ?? "",
    support: war?.support ?? 0,
    goalIds: war?.goalIds ?? [],
    goalNames: (war?.goalIds ?? []).map(nameOf).filter(Boolean),
    sharedTargetName: sharedTarget ? nameOf(sharedTarget) : "",
    allies: war?.allies ?? [],
    alliesInfo,
    inviteOptions,
    enemies: war?.enemies ?? [],
    pause,
    peace: {
      points: earnedPoints,
      demands,
      enemySupport,
      whitePeace: true,
      tradeRebate: S.peace?.cost?.tradeRebatePerOccupiedRegionGivenBack ?? 1,
    },
    player: who,
    plan,
    armies: liveArmiesOf(current, who).map((army) => ({
      id: army.id,
      name: army.name || army.id,
      men: armyMenTotal(army),
      locationId: army.locationId,
      targetId: army.targetId,
      stance: army.stance,
      formation: army.formation,
      status: army.status,
      supply: army.supply,
    })),
    mobilisations: current.mobilisations.filter((order) => sameName(order.owner, who)),
  };
};
