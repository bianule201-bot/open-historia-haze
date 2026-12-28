/*! Open Historia — Battle System: the AI's army priorities © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The code moves every country nobody plays, and it does so by four
// priorities in order: defend the capital, rescue a cut-off army, attack an
// enemy it knows to be weaker through the same scouting estimate the player
// sees, otherwise gather with the largest friendly army and feed on friendly
// ground. An ally under full commitment takes every priority; a limited or
// holding ally only defends its own ground and capital; a wavering or refused
// ally does nothing. It returns orders only; the day loop applies them through
// the ordinary march rules, so AI armies obey the same roads, supply and
// battles as the player's.
//
// Pure. No map file, feature switch or model is read here.

import { BATTLE_SYSTEM_SETTINGS } from "./settings.js";
import { normalizeBattleSystemState, battleSystemArmyMen } from "./state.js";
import { battleSystemIntelFor } from "./intel.js";
import { findMarchPath } from "./graph.js";
import { regionHopDistance } from "./battle.js";
import { allyPolicyFor } from "./allies.js";

const AI = BATTLE_SYSTEM_SETTINGS.ai;
const GONE = new Set(["destroyed", "disbanded", "surrendered"]);
const STUCK = new Set(["retreating", "fighting"]);

const clean = (value, most = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
const fold = (value) => clean(value).toLowerCase();
const sameName = (one, other) => fold(one) === fold(other);
const finite = (value, fallback = 0) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};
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

const activeWars = (wars) => list(wars).filter((war) => war && clean(war.id) && fold(war.status || "active") !== "ended");
const sideFor = (war, owner) => {
  if (uniqueNames(war?.sideA).some((name) => sameName(name, owner))) return "A";
  if (uniqueNames(war?.sideB).some((name) => sameName(name, owner))) return "B";
  return "";
};
const enemiesFor = (owner, wars) => {
  const out = [];
  for (const war of activeWars(wars)) {
    const side = sideFor(war, owner);
    if (!side) continue;
    for (const name of uniqueNames(side === "A" ? war.sideB : war.sideA)) {
      if (!sameName(name, owner)) out.push({ owner: name, warId: clean(war.id) });
    }
  }
  return out;
};
const ownerGround = (graph, owner) => {
  if (!graph || !Array.isArray(graph.ids)) return [];
  return graph.ids.filter((id) => sameName(graph.regionOf?.(id)?.owner, owner));
};
const capitalOf = (graph, owner) => {
  if (!graph || !Array.isArray(graph.ids)) return "";
  const own = ownerGround(graph, owner);
  return own.find((id) => graph.regionOf?.(id)?.capital === true) ?? "";
};
const friendlyHere = (graph, owner, regionId) => {
  if (!graph?.has?.(regionId)) return false;
  const region = graph.regionOf?.(regionId);
  return sameName(region?.owner, owner);
};
const marchDays = (graph, fromId, toId, army) => {
  if (!graph || !fromId || !toId) return Infinity;
  const found = findMarchPath(graph, fromId, toId, { artilleryShare: (Number(army?.men?.artillery) || 0) / Math.max(1, battleSystemArmyMen(army)) });
  return found.ok ? found.days : Infinity;
};
const hops = (graph, fromId, toId, limit) => regionHopDistance(graph, fromId, toId, limit);

// The estimate a viewer has of an enemy army, through the ordinary intel
// rules. It is known only when a fresh report exists, and never its true men.
const estimatedMen = (state, { viewer, enemy, date }) => {
  if (!enemy) return 0;
  const view = battleSystemIntelFor(state, { viewer, armyId: enemy.id, date });
  return view?.known && Number.isFinite(Number(view.read)) ? Math.max(0, Number(view.read)) : 0;
};

// Plan the day's orders for every live army of a country nobody plays.
// Returns [{ armyId, owner, targetId, reason }], each army at most once.
export const planAiOrders = ({
  state = null,
  graph = null,
  wars = [],
  playerOwners = [],
  date = "",
  settings = BATTLE_SYSTEM_SETTINGS,
} = {}) => {
  const current = normalizeBattleSystemState(state);
  if (!current || !graph) return [];
  const players = new Set(uniqueNames(playerOwners).map(fold));
  const live = current.armies.filter((army) => army && !GONE.has(army.status) && battleSystemArmyMen(army) > 0);
  const aiArmies = live.filter((army) => !players.has(fold(army.owner)));
  if (aiArmies.length === 0) return [];
  const owners = uniqueNames(aiArmies.map((army) => army.owner));
  const claims = new Set();
  const orders = [];
  const occupiedByFriendly = (owner, regionId) => current.occupations.some((row) => row.regionId === regionId && sameName(row.occupier, owner));

  // Whether an owner is an ally with a limited or refused policy for any war
  // it is in. Full allies and ordinary AI countries take every priority.
  const policyOf = (owner) => {
    let defensiveOnly = false;
    let refused = false;
    for (const war of activeWars(wars)) {
      if (!sideFor(war, owner)) continue;
      const policy = allyPolicyFor(current, { warId: clean(war.id), owner, settings });
      if (policy.known) {
        if (policy.refused) refused = true;
        if (policy.defensiveOnly) defensiveOnly = true;
      }
    }
    return { defensiveOnly, refused };
  };
  const policies = new Map(owners.map((owner) => [owner, policyOf(owner)]));

  const issue = (army, targetId, reason) => {
    if (!army || !targetId || STUCK.has(army.status) || claims.has(army.id)) return false;
    if (sameName(army.locationId, targetId) || sameName(army.targetId, targetId)) return false;
    if (!graph.has?.(targetId)) return false;
    claims.add(army.id);
    orders.push({ armyId: army.id, owner: army.owner, targetId, reason });
    return true;
  };
  const nearestOf = (armies, fromId, limit = Infinity) => armies
    .map((army) => ({ army, hops: hops(graph, army.locationId, fromId, limit) }))
    .filter((row) => row.hops >= 0)
    .sort((one, other) => one.hops - other.hops
      || battleSystemArmyMen(other.army) - battleSystemArmyMen(one.army)
      || one.army.id.localeCompare(other.army.id))[0]?.army ?? null;

  const priorities = list(settings?.ai?.priorities ?? AI.priorities);
  for (const priority of priorities) {
    for (const owner of owners) {
      const policy = policies.get(owner) ?? { defensiveOnly: false, refused: false };
      if (policy.refused) continue;
      const own = aiArmies.filter((army) => sameName(army.owner, owner));
      const enemies = enemiesFor(owner, wars);

      if (priority === "defendCapital") {
        const capital = capitalOf(graph, owner);
        if (!capital) continue;
        const reach = Math.max(0, Math.trunc(finite(settings?.ai?.capitalThreatRegions, AI.capitalThreatRegions)));
        const threatened = enemies.some((enemy) => live.some((army) => sameName(army.owner, enemy.owner)
          && (sameName(army.locationId, capital) || sameName(army.targetId, capital)
            || (hops(graph, army.locationId, capital, reach) >= 0))));
        if (!threatened) continue;
        const helpers = own.filter((army) => !claims.has(army.id) && !sameName(army.locationId, capital));
        const helper = nearestOf(helpers, capital);
        if (helper) issue(helper, capital, "defendCapital");
        continue;
      }

      if (priority === "rescueCutOffArmy") {
        const limit = Math.max(1, Math.trunc(finite(settings?.ai?.rescueWithinRegions, AI.rescueWithinRegions)));
        const trapped = own.filter((army) => army.supply === "cutOff" && army.status !== "retreating");
        for (const cut of trapped) {
          if (sameName(cut.locationId, capitalOf(graph, owner))) continue;
          const helpers = own.filter((army) => army.id !== cut.id && army.supply !== "cutOff" && !claims.has(army.id));
          const helper = nearestOf(helpers, cut.locationId, limit);
          if (helper) issue(helper, cut.locationId, "rescueCutOffArmy");
        }
        continue;
      }

      if (priority === "attackWeakerEnemy") {
        if (enemies.length === 0) continue;
        const maxDays = Math.max(0.5, finite(settings?.ai?.attackWithinMarchDays, AI.attackWithinMarchDays));
        const weakerRatio = Math.max(1, finite(settings?.ai?.weakerRatio, 1.2));
        const idle = own.filter((army) => !claims.has(army.id));
        for (const army of idle) {
          const ownMen = battleSystemArmyMen(army);
          if (ownMen <= 0) continue;
          let best = null;
          for (const enemy of live) {
            if (!enemies.some((row) => sameName(row.owner, enemy.owner))) continue;
            if (policy.defensiveOnly && !sameName(graph.regionOf?.(enemy.locationId)?.owner, owner)) continue;
            if (marchDays(graph, army.locationId, enemy.locationId, army) > maxDays + 1e-9) continue;
            const seen = estimatedMen(current, { viewer: owner, enemy, date });
            if (!(seen > 0)) continue;
            if (ownMen / seen + 1e-9 < weakerRatio) continue;
            const score = ownMen / seen;
            if (!best || score > best.score || (Math.abs(score - best.score) < 1e-9 && enemy.id.localeCompare(best.army.id) < 0)) {
              best = { army: enemy, score };
            }
          }
          if (best) issue(army, best.army.locationId, "attackWeakerEnemy");
        }
        continue;
      }

      if (priority === "gatherAndFeed") {
        const ownRegions = ownerGround(graph, owner);
        const capital = capitalOf(graph, owner);
        for (const army of own.filter((row) => !claims.has(row.id))) {
          if (army.supply !== "fed") {
            const spots = ownRegions.filter((id) => !sameName(id, army.locationId) && (friendlyHere(graph, owner, id) || occupiedByFriendly(owner, id)));
            const spot = capital && !sameName(capital, army.locationId) && friendlyHere(graph, owner, capital)
              ? capital
              : spots.map((id) => ({ id, days: marchDays(graph, army.locationId, id, army) }))
                .filter((row) => Number.isFinite(row.days))
                .sort((one, other) => one.days - other.days || one.id.localeCompare(other.id))[0]?.id;
            if (spot) {
              issue(army, spot, "gatherAndFeed");
              continue;
            }
          }
          // A fed army on enemy ground holds what it stands on; it is not
          // pulled home merely because the ground is not its own.
          if (!friendlyHere(graph, owner, army.locationId)) continue;
          const limit = Math.max(1, Math.trunc(finite(settings?.ai?.gatherWithinRegions, AI.gatherWithinRegions)));
          const others = own.filter((row) => row.id !== army.id && !sameName(row.locationId, army.locationId)
            && hops(graph, army.locationId, row.locationId, limit) >= 0);
          const largest = [...others].sort((one, other) => battleSystemArmyMen(other) - battleSystemArmyMen(one)
            || one.id.localeCompare(other.id))[0];
          if (largest && battleSystemArmyMen(largest) > battleSystemArmyMen(army)) {
            issue(army, largest.locationId, "gatherAndFeed");
          } else if (army.targetId && !policy.defensiveOnly) {
            // A fed idle army with no one to gather on stays put and rests.
          }
        }
      }
    }
  }
  return orders;
};
