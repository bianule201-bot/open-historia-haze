/*! Open Historia — Battle System: battles, retreats, rearguards and surrenders © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Pure battle rules. A battle joins friendly armies within the join distance
// of its region, applies formation, supply, morale, artillery, terrain and
// surprise modifiers, adds one seeded roll for each side, then looks the
// winning ratio up in the settings table. Losses and morale change by that
// table; cavalry pursuit adds to the loser's loss unless the loser has enough
// cavalry to cover the retreat.
//
// A losing army retreats toward its nearest friendly or occupied region. It
// escapes safely when its retreat reaches supply at least one day before the
// enemy can follow. Otherwise it leaves part of its infantry as a rearguard
// that is lost after the held day, and the main body escapes. With no route to
// supply the army surrenders. A surrounded side is decided before the battle:
// the player chooses fight or surrender at the pause; AI fights unless it is
// starving or below the surrender morale.
//
// No model, feature switch or browser is imported here.

import { addGameDays } from "../gameDates.js";
import { BATTLE_SYSTEM_SETTINGS } from "./settings.js";
import { battleSystemArmyMen } from "./state.js";
import { artilleryShareOfMen, findMarchPath, marchDistanceDays, regionsWithinMarchDays } from "./graph.js";
import { regionIsFriendlyOrOccupied } from "./supply.js";
import { battleSystemIntelFor } from "./intel.js";

const C = BATTLE_SYSTEM_SETTINGS.combat;
const ST = BATTLE_SYSTEM_SETTINGS.stance;
const S = BATTLE_SYSTEM_SETTINGS.supply;
const GONE = new Set(["destroyed", "disbanded", "surrendered"]);

const clean = (value, most = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
const fold = (value) => clean(value).toLowerCase();
const sameName = (one, other) => fold(one) === fold(other);
const isLive = (army) => Boolean(army) && !GONE.has(army.status);
const list = (value) => (Array.isArray(value) ? value : []);
const unique = (values) => [...new Set(values.filter(Boolean))];
const menOf = (men) => ({
  infantry: Math.max(0, Math.round(Number(men?.infantry) || 0)),
  cavalry: Math.max(0, Math.round(Number(men?.cavalry) || 0)),
  artillery: Math.max(0, Math.round(Number(men?.artillery) || 0)),
});
const totalMen = (army) => battleSystemArmyMen(army);
const clampMorale = (value) => Math.max(
  BATTLE_SYSTEM_SETTINGS.morale.least,
  Math.min(BATTLE_SYSTEM_SETTINGS.morale.most, Number(value) || 0),
);

const hashFraction = (text) => {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) / 4294967296;
};

// One seeded battle roll in [1 - swing, 1 + swing].
export const battleRandomRoll = (seed = "", swing = C.randomSwing) => {
  const spread = Math.max(0, Number(swing) || 0);
  return 1 + (hashFraction(clean(seed, 1000)) - 0.5) * 2 * spread;
};

// One army's strength before the side roll: men x morale/100 x supply x
// formation x surprise x artillery x terrain.
export const battleStrengthForArmy = (army, { defenderGoodGround = false, surprised = false } = {}) => {
  const men = totalMen(army);
  if (men <= 0) return 0;
  const morale = clampMorale(army?.morale) / 100;
  const supplyMultiplier = S.multipliers?.[army?.supply] ?? S.multipliers?.starving ?? 0.6;
  let formation = 1;
  if (army?.formation === "massed") formation = C.massedStrengthMultiplier;
  else if (surprised) formation = C.spreadSurprisedStrengthMultiplier;
  const artilleryShare = artilleryShareOfMen(army?.men);
  const artilleryBonus = 1 + Math.min(C.artilleryStrengthBonusMost, artilleryShare * C.artilleryStrengthPerShare);
  const terrain = defenderGoodGround ? C.defendingGoodGroundMultiplier : 1;
  return men * morale * supplyMultiplier * formation * artilleryBonus * terrain;
};

export const battleBandFor = (ratio) => {
  const value = Number.isFinite(Number(ratio)) ? Math.max(1, Number(ratio)) : 1;
  return C.ratioBands.find((band) => value + 1e-9 >= band.from
    && (band.below === null || value < band.below - 1e-9)) ?? C.ratioBands[C.ratioBands.length - 1];
};

// Estimated enemy strength divided by our own strength, read through the
// army's stance. Boundaries follow the approved table: under 1.2, 1.2 to
// under 2, and 2 or more.
export const battleStanceAction = (stance = "normal", enemyRatio = 1) => {
  const row = ST[stance] ?? ST.normal;
  const ratio = Number(enemyRatio);
  if (!Number.isFinite(ratio) || ratio < 1.2 - 1e-9) return row.underOnePointTwo;
  if (ratio < 2 - 1e-9) return row.onePointTwoToTwo;
  return row.overTwo;
};

export const battleGoodGround = (region) => region?.ground === "rough" || region?.ground === "veryRough";

export const battleCavalryShare = (army) => {
  const total = totalMen(army);
  if (total <= 0) return 0;
  return Math.max(0, Number(army?.men?.cavalry) || 0) / total;
};

const ownerList = (values) => unique(list(values).map((value) => clean(value)));
const ownersOfArmies = (armies) => unique(armies.map((army) => clean(army.owner)));
const sideArmies = (armies, ids) => {
  const wanted = new Set(list(ids));
  return armies.filter((army) => wanted.has(army.id) && isLive(army));
};
const replaceArmy = (armies, id, next) => armies.map((army) => (army.id === id ? next : army));
const regionOwner = (graph, regionId) => clean(graph?.ownerOf?.(regionId) ?? graph?.regionOf?.(regionId)?.owner ?? "");

// Distance in land borders, capped at `limit`; -1 when farther or unknown.
export const regionHopDistance = (graph, fromId, toId, limit = Infinity) => {
  const from = clean(fromId);
  const to = clean(toId);
  if (!graph || !graph.has?.(from) || !graph.has?.(to)) return -1;
  if (from === to) return 0;
  const most = Math.max(0, Math.floor(Number(limit)));
  const seen = new Set([from]);
  let frontier = [from];
  for (let hops = 1; hops <= most && frontier.length > 0; hops += 1) {
    const next = [];
    for (const at of frontier) {
      for (const neighbour of graph.neighboursOf(at)) {
        if (neighbour === to) return hops;
        if (seen.has(neighbour)) continue;
        seen.add(neighbour);
        next.push(neighbour);
      }
    }
    frontier = next;
  }
  return -1;
};

// The nearest friendly or occupied region reachable from an army, preferring
// another region over the one it stands in. The route uses the army's pace.
export const findRetreatRoute = ({ graph = null, army = null, occupations = [] } = {}) => {
  const none = { ok: false, reason: "noPath", targetId: "", path: [], days: Infinity, atSupply: false };
  if (!graph || !army || !graph.has?.(army.locationId)) return { ...none, reason: "noMap" };
  const artilleryShare = artilleryShareOfMen(army.men);
  const reach = regionsWithinMarchDays(graph, army.locationId, 1000000000, { artilleryShare });
  const friendly = reach.filter((row) => regionIsFriendlyOrOccupied(army.owner, row.id, graph, occupations));
  if (friendly.length === 0) return none;
  const away = friendly.filter((row) => row.id !== army.locationId);
  const chosen = away[0] ?? friendly[0];
  const found = findMarchPath(graph, army.locationId, chosen.id, { artilleryShare });
  if (!found.ok) return none;
  return {
    ok: true,
    reason: "",
    targetId: chosen.id,
    path: [...found.path],
    days: found.days,
    atSupply: chosen.id === army.locationId,
  };
};

export const armyIsSurrounded = ({ graph = null, army = null, occupations = [] } = {}) => {
  if (!graph || !army) return false;
  const route = findRetreatRoute({ graph, army, occupations });
  return !route.ok;
};

export const sideIsSurrounded = ({ graph = null, armies = [], ids = [], occupations = [] } = {}) => {
  if (!graph) return false;
  const live = sideArmies(armies, ids);
  if (live.length === 0) return false;
  return live.every((army) => armyIsSurrounded({ graph, army, occupations }));
};

const retreatNoticeId = (type, date, armyId, extra = "") => `notice:${type}:${date}:${armyId}${extra ? `:${extra}` : ""}`;

export const addNotice = (notices, notice) => {
  if (!notice || !notice.id) return notices;
  if (notices.some((row) => row.id === notice.id)) return notices;
  return [...notices, notice];
};

// Retreat one side after a battle or a stance withdrawal. Returns the updated
// army array (including any new rearguards), the retreat facts and notices.
const retreatSide = ({
  armies,
  sideIds,
  pursuers = [],
  battleRegion,
  date,
  graph,
  occupations = [],
  notices = [],
  extraKey = "",
}) => {
  let nextArmies = armies;
  const nextNotices = [...notices];
  const retreats = [];
  const surrenderedArmyIds = [];
  const destroyedArmyIds = [];
  const rearguardArmyIds = [];
  const pursuerShare = pursuers.length > 0
    ? Math.max(...pursuers.map((army) => artilleryShareOfMen(army.men)))
    : 0;

  for (const id of sideIds) {
    const army = nextArmies.find((row) => row.id === id);
    if (!army || !isLive(army)) continue;
    if (totalMen(army) <= 0) {
      const next = {
        ...army,
        status: "destroyed",
        men: { infantry: 0, cavalry: 0, artillery: 0 },
        path: [],
        targetId: "",
        marchProgress: 0,
        corps: [],
      };
      nextArmies = replaceArmy(nextArmies, id, next);
      destroyedArmyIds.push(id);
      retreats.push({
        armyId: id, owner: army.owner, destroyed: true, ok: false, safe: false, surrendered: false,
        targetId: "", path: [], days: null, enemyDays: null, rearguard: null, reason: "destroyed",
      });
      continue;
    }

    const route = findRetreatRoute({ graph, army, occupations });
    if (!route.ok) {
      const next = {
        ...army,
        status: "surrendered",
        men: { infantry: 0, cavalry: 0, artillery: 0 },
        path: [],
        targetId: "",
        marchProgress: 0,
        corps: [],
      };
      nextArmies = replaceArmy(nextArmies, id, next);
      surrenderedArmyIds.push(id);
      retreats.push({
        armyId: id, owner: army.owner, ok: false, safe: false, surrendered: true, destroyed: false,
        targetId: "", path: [], days: null, enemyDays: null, rearguard: null, reason: route.reason || "noPath",
      });
      nextNotices.push({
        id: retreatNoticeId("surrendered", date, id, extraKey),
        date,
        type: "surrendered",
        key: id,
        owner: clean(army.owner),
        armyId: id,
        regionId: army.locationId,
        battleId: "",
        data: { armyId: id, owner: army.owner, regionId: army.locationId },
      });
      continue;
    }

    const enemyDays = graph
      ? marchDistanceDays(graph, battleRegion, route.targetId, { artilleryShare: pursuerShare })
      : Infinity;
    const safe = Number.isFinite(enemyDays) && enemyDays - route.days >= 1 - 1e-9;
    let next = { ...army, men: { ...army.men }, corps: army.corps.map((corps) => ({ ...corps, men: { ...corps.men } })) };
    let rearguard = null;

    if (!safe) {
      const infantry = Math.max(0, Math.round(Number(next.men.infantry) || 0));
      let keep = Math.round(infantry * C.rearguardShareOfInfantry);
      if (infantry > 0 && keep === 0) keep = 1;
      keep = Math.min(infantry, Math.max(0, keep));
      if (keep > 0) {
        next = { ...next, men: { ...next.men, infantry: infantry - keep } };
        let rgId = `${id}:rearguard:${date}`;
        let suffix = 1;
        while (nextArmies.some((row) => row.id === rgId)) {
          suffix += 1;
          rgId = `${id}:rearguard:${date}:${suffix}`;
        }
        const holdsUntilDate = addGameDays(date, C.rearguardHoldsDays);
        const rg = {
          id: rgId,
          owner: army.owner,
          name: `${clean(army.name) || id} rearguard`,
          men: { infantry: keep, cavalry: 0, artillery: 0 },
          morale: next.morale,
          supply: next.supply,
          supplyRatio: next.supplyRatio ?? 1,
          cutOffDays: next.cutOffDays ?? 0,
          holdsUntilDate,
          locationId: battleRegion,
          targetId: "",
          path: [],
          marchProgress: 0,
          lastMoveDate: next.lastMoveDate ?? "",
          formation: "spread",
          stance: "normal",
          status: "fighting",
          corps: [],
          createdDate: date,
        };
        nextArmies = [...nextArmies, rg];
        rearguardArmyIds.push(rgId);
        rearguard = {
          armyId: rgId,
          owner: army.owner,
          regionId: battleRegion,
          men: { infantry: keep, cavalry: 0, artillery: 0 },
          holdsUntilDate,
          lostDate: holdsUntilDate,
          holdsDays: C.rearguardHoldsDays,
        };
        nextNotices.push({
          id: retreatNoticeId("rearguard", date, rgId, extraKey),
          date,
          type: "rearguard",
          key: rgId,
          owner: clean(army.owner),
          armyId: rgId,
          regionId: battleRegion,
          battleId: "",
          data: { armyId: id, rearguardArmyId: rgId, owner: army.owner, regionId: battleRegion, infantry: keep, holdsUntilDate },
        });
      }
    }

    const retreat = route.path.length > 0
      ? {
        ...next,
        targetId: route.targetId,
        path: [...route.path],
        marchProgress: 0,
        status: "retreating",
      }
      : { ...next, targetId: "", path: [], marchProgress: 0, status: "ready" };
    nextArmies = replaceArmy(nextArmies, id, retreat);
    retreats.push({
      armyId: id,
      owner: army.owner,
      ok: true,
      safe,
      surrendered: false,
      destroyed: false,
      targetId: route.targetId,
      path: [...route.path],
      days: route.days,
      enemyDays: Number.isFinite(enemyDays) ? enemyDays : null,
      rearguard,
      reason: "",
    });
    nextNotices.push({
      id: retreatNoticeId("retreat", date, id, extraKey),
      date,
      type: "retreat",
      key: id,
      owner: clean(army.owner),
      armyId: id,
      regionId: battleRegion,
      battleId: "",
      data: { armyId: id, owner: army.owner, targetId: route.targetId, safe, rearguard: Boolean(rearguard) },
    });
  }

  return { armies: nextArmies, retreats, surrenderedArmyIds, destroyedArmyIds, rearguardArmyIds, notices: nextNotices };
};

// Plan the day's battles: find hostile contacts, group nearby clashes, and
// gather each side's armies within the join distance of the chosen region.
export const planDayBattles = ({
  armies = [],
  previousLocations = new Map(),
  graph = null,
  wars = [],
} = {}) => {
  const plans = [];
  // An army already falling back does not open a fresh battle each day it
  // spends crossing out of the region it lost; the rearguard and the next
  // contact are where it can fight again.
  const live = armies.filter((army) => isLive(army) && army.status !== "retreating");
  const prevOf = (army) => previousLocations.get(army.id) ?? army.locationId;
  for (const war of list(wars)) {
    if (!war || typeof war !== "object") continue;
    const status = fold(war.status || "active");
    if (status === "ended") continue;
    const side0Owners = ownerList(war.sideA);
    const side1Owners = ownerList(war.sideB);
    if (side0Owners.length === 0 || side1Owners.length === 0) continue;
    const side0Armies = live.filter((army) => side0Owners.some((owner) => sameName(owner, army.owner)));
    const side1Armies = live.filter((army) => side1Owners.some((owner) => sameName(owner, army.owner)));
    if (side0Armies.length === 0 || side1Armies.length === 0) continue;

    const contacts = new Set();
    for (const one of side0Armies) {
      for (const other of side1Armies) {
        let regionId = "";
        if (one.locationId === other.locationId) {
          regionId = one.locationId;
        } else if (prevOf(one) === other.locationId && prevOf(other) === one.locationId) {
          // The two armies crossed on the same road; the defender's old
          // region is the place of the clash when possible.
          const defenderOwner = [regionOwner(graph, prevOf(other)), regionOwner(graph, prevOf(one))];
          if (side1Owners.some((owner) => sameName(owner, defenderOwner[0]))) regionId = prevOf(other);
          else if (side1Owners.some((owner) => sameName(owner, defenderOwner[1]))) regionId = prevOf(one);
          else regionId = [prevOf(one), prevOf(other)].sort()[0];
        }
        if (regionId) contacts.add(regionId);
      }
    }
    if (contacts.size === 0) continue;

    const limit = Math.max(0, Number(C.groupClashesWithinRegions) || 0);
    const groups = [];
    for (const regionId of [...contacts].sort()) {
      const found = groups.find((group) => group.some((other) => regionHopDistance(graph, regionId, other, limit) >= 0));
      if (found) found.push(regionId);
      else groups.push([regionId]);
    }

    for (const group of groups) {
      const sorted = [...group].sort();
      const defenderOwned = sorted.find((regionId) => side1Owners.some((owner) => sameName(owner, regionOwner(graph, regionId))));
      const attackerOwned = sorted.find((regionId) => side0Owners.some((owner) => sameName(owner, regionOwner(graph, regionId))));
      const battleRegion = defenderOwned || attackerOwned || sorted[0];
      const within = new Set(
        graph
          ? regionsWithinMarchDays(graph, battleRegion, BATTLE_SYSTEM_SETTINGS.movement.joinBattleWithinMarchDays).map((row) => row.id)
          : [battleRegion],
      );
      const engaged = (army, owners) => owners.some((owner) => sameName(owner, army.owner)) && within.has(army.locationId);
      const side0Ids = live.filter((army) => engaged(army, side0Owners)).map((army) => army.id);
      const side1Ids = live.filter((army) => engaged(army, side1Owners)).map((army) => army.id);
      if (side0Ids.length === 0 || side1Ids.length === 0) continue;

      const owner = regionOwner(graph, battleRegion);
      let defenderSide = 1;
      if (side0Owners.some((name) => sameName(name, owner)) && !side1Owners.some((name) => sameName(name, owner))) {
        defenderSide = 0;
      } else if (side1Owners.some((name) => sameName(name, owner))) {
        defenderSide = 1;
      } else {
        const stationary = (ids) => sideArmies(armies, ids).some((army) => (previousLocations.get(army.id) ?? army.locationId) === battleRegion && army.locationId === battleRegion);
        if (stationary(side0Ids) && !stationary(side1Ids)) defenderSide = 0;
      }
      plans.push({
        war,
        warId: clean(war.id),
        regionId: battleRegion,
        battleRegion,
        contactRegions: sorted,
        side0Ids,
        side1Ids,
        side0Owners,
        side1Owners,
        defenderSide,
      });
    }
  }
  return plans;
};

const sideScouted = ({ intel = [], viewerOwners = [], enemyArmyIds = [] } = {}) => {
  const owners = viewerOwners.map(fold);
  const enemies = new Set(enemyArmyIds);
  return list(intel).some((report) => owners.includes(fold(report.viewer))
    && enemies.has(report.armyId)
    && (report.source === "cavalry" || report.source === "spy"));
};

const estimateEnemy = ({ intel, armies, viewerOwner, enemyArmies, date, stance }) => {
  const intelState = { version: 1, armies, intel };
  return enemyArmies.reduce((sum, enemy) => {
    const view = battleSystemIntelFor(intelState, {
      viewer: viewerOwner,
      armyId: enemy.id,
      date,
      stance,
    });
    const read = view?.known && Number.isFinite(view.read) ? view.read : 0;
    return sum + read;
  }, 0);
};

const sideStrengthRaw = ({ armies, defenderGoodGround, defenderSide, side, surprised }) => armies.reduce(
  (sum, army) => sum + battleStrengthForArmy(army, {
    defenderGoodGround: defenderGoodGround && side === defenderSide,
    surprised: surprised.has(army.id),
  }),
  0,
);

const applyLossShare = (army, share) => {
  const men = menOf(army.men);
  const amount = Math.max(0, Math.min(1, Number(share) || 0));
  const infantry = Math.max(0, men.infantry - Math.round(men.infantry * amount));
  const cavalry = Math.max(0, men.cavalry - Math.round(men.cavalry * amount));
  const artillery = Math.max(0, men.artillery - Math.round(men.artillery * amount));
  return { ...army, men: { infantry, cavalry, artillery } };
};

const detailOf = (army, side, extra = {}) => ({
  armyId: army.id,
  owner: clean(army.owner),
  side,
  menBefore: menOf(army.men),
  menAfter: menOf(extra.after?.men ?? army.men),
  moraleBefore: Number(army.morale) || 0,
  moraleAfter: extra.after ? Number(extra.after.morale) || 0 : Number(army.morale) || 0,
  formation: clean(army.formation),
  supply: clean(army.supply),
  morale: Number(army.morale) || 0,
  cavalryShare: Number(battleCavalryShare(army).toFixed(4)),
  surprised: Boolean(extra.surprised),
  strength: Number(extra.strength) || 0,
  statusAfter: clean(extra.after?.status ?? army.status),
});

const surrenderBattle = ({
  plan,
  date,
  battleId,
  battleRegion,
  attackerSide,
  defenderSide,
  attackerIds,
  defenderIds,
  attackerOwners,
  defenderOwners,
  armies,
  surrenderingSide,
  notices,
  kind = "surrender",
}) => {
  const sideKey = (side) => (side === attackerSide ? "attacker" : "defender");
  const winnerSide = 1 - surrenderingSide;
  const winnerOwners = surrenderingSide === attackerSide ? defenderOwners : attackerOwners;
  const loserOwners = surrenderingSide === attackerSide ? attackerOwners : defenderOwners;
  let nextArmies = armies;
  const details = [];
  const surrenderedArmyIds = [];
  const nextNotices = [...notices];
  for (const id of [...attackerIds, ...defenderIds]) {
    const army = nextArmies.find((row) => row.id === id);
    if (!army || !isLive(army)) continue;
    const side = attackerIds.includes(id) ? attackerSide : defenderSide;
    if (surrenderingSide === side) {
      const next = {
        ...army,
        status: "surrendered",
        men: { infantry: 0, cavalry: 0, artillery: 0 },
        path: [],
        targetId: "",
        marchProgress: 0,
        corps: [],
      };
      nextArmies = replaceArmy(nextArmies, id, next);
      surrenderedArmyIds.push(id);
      details.push(detailOf(army, sideKey(side), { after: next }));
      nextNotices.push({
        id: retreatNoticeId("surrendered", date, id, battleId),
        date,
        type: "surrendered",
        key: id,
        owner: clean(army.owner),
        armyId: id,
        regionId: battleRegion,
        battleId,
        data: { armyId: id, owner: army.owner, regionId: battleRegion },
      });
    } else {
      details.push(detailOf(army, sideKey(side), { after: army }));
    }
  }
  const battle = {
    id: battleId,
    kind,
    date,
    regionId: battleRegion,
    regionName: clean(plan?.regionName || battleRegion),
    warId: clean(plan?.warId || plan?.war?.id),
    goodGround: false,
    sides: {
      attacker: {
        owners: attackerOwners,
        armyIds: attackerIds,
        men: sideArmies(armies, attackerIds).reduce((sum, army) => sum + totalMen(army), 0),
        rawStrength: 0,
        strength: 0,
        roll: 0,
        loss: surrenderingSide === attackerSide ? sideArmies(armies, attackerIds).reduce((sum, army) => sum + totalMen(army), 0) : 0,
      },
      defender: {
        owners: defenderOwners,
        armyIds: defenderIds,
        men: sideArmies(armies, defenderIds).reduce((sum, army) => sum + totalMen(army), 0),
        rawStrength: 0,
        strength: 0,
        roll: 0,
        loss: surrenderingSide === defenderSide ? sideArmies(armies, defenderIds).reduce((sum, army) => sum + totalMen(army), 0) : 0,
      },
    },
    winnerSide: sideKey(winnerSide),
    winnerOwner: winnerOwners[0] || "",
    loserOwner: loserOwners[0] || "",
    ratio: 0,
    winnerLoss: 0,
    loserLoss: 0,
    winnerMorale: 0,
    loserMorale: 0,
    pursuit: false,
    surprisedArmies: [],
    calledArmyIds: [],
    stanceActions: {},
    armies: details,
    retreats: surrenderedArmyIds.map((id) => ({
      armyId: id,
      owner: details.find((row) => row.armyId === id)?.owner ?? "",
      ok: false,
      safe: false,
      surrendered: true,
      destroyed: false,
      targetId: "",
      path: [],
      days: null,
      enemyDays: null,
      rearguard: null,
      reason: "surrendered",
    })),
    surrenderedArmyIds,
    surrenderedOwners: loserOwners,
    destroyedArmyIds: [],
    rearguardArmyIds: [],
  };
  nextNotices.push({
    id: `notice:battle:${date}:${battleId}`,
    date,
    type: "battle",
    key: battleId,
    owner: battle.winnerOwner,
    armyId: "",
    regionId: battleRegion,
    battleId,
    data: {
      kind,
      winnerOwner: battle.winnerOwner,
      loserOwner: battle.loserOwner,
      regionId: battleRegion,
      ratio: 0,
      surrenderedOwners: loserOwners,
    },
  });
  return { armies: nextArmies, battle, notices: nextNotices };
};

// Resolve one planned battle. A pre-battle stance retreat returns battle null
// and moves the withdrawing side. `choices` holds the player's surrounded
// decisions, keyed by `surrounded:<regionId>:<owner>` or by owner.
export const resolveBattle = ({
  plan,
  battleId = "",
  date = "",
  graph = null,
  armies = [],
  intel = [],
  occupations = [],
  choices = {},
  playerOwners = [],
  notices = [],
} = {}) => {
  if (!plan) return { armies, battle: null, notices };
  const war = plan.war ?? {};
  const side0Owners = ownerList(plan.side0Owners?.length ? plan.side0Owners : war.sideA);
  const side1Owners = ownerList(plan.side1Owners?.length ? plan.side1Owners : war.sideB);
  let side0Ids = sideArmies(armies, plan.side0Ids).map((army) => army.id);
  let side1Ids = sideArmies(armies, plan.side1Ids).map((army) => army.id);
  if (side0Ids.length === 0 || side1Ids.length === 0) return { armies, battle: null, notices };

  const battleRegion = clean(plan.battleRegion || plan.regionId);
  const region = graph?.regionOf?.(battleRegion) ?? null;
  const goodGround = battleGoodGround(region);
  const defenderSide = plan.defenderSide === 0 ? 0 : 1;
  const attackerSide = 1 - defenderSide;

  // Surrounded player choices and AI surrender happen before fighting.
  const sideSurrounded = [
    sideIsSurrounded({ graph, armies, ids: side0Ids, occupations }),
    sideIsSurrounded({ graph, armies, ids: side1Ids, occupations }),
  ];
  const surrenderSides = new Set();
  for (const side of [0, 1]) {
    if (!sideSurrounded[side]) continue;
    const owners = side === 0 ? side0Owners : side1Owners;
    for (const owner of ownersOfArmies(sideArmies(armies, side === 0 ? side0Ids : side1Ids))) {
      const key = `surrounded:${battleRegion}:${owner}`;
      const player = playerOwners.some((name) => sameName(name, owner));
      if (player && playerOwners.length > 0) {
        const choice = choices?.[key] ?? choices?.[owner] ?? "fight";
        if (choice === "surrender") surrenderSides.add(side);
      } else {
        const sideRows = sideArmies(armies, side === 0 ? side0Ids : side1Ids)
          .filter((army) => sameName(army.owner, owner));
        const weak = sideRows.some((army) => army.supply === "starving"
          || army.supply === "cutOff"
          || (Number(army.morale) || 0) < C.surrenderBelowMorale);
        if (weak) surrenderSides.add(side);
      }
    }
  }
  if (surrenderSides.size > 0) {
    const side = [...surrenderSides][0];
    const attackerOwners = ownersOfArmies(sideArmies(armies, attackerSide === 0 ? side0Ids : side1Ids));
    const defenderOwners = ownersOfArmies(sideArmies(armies, defenderSide === 0 ? side0Ids : side1Ids));
    return surrenderBattle({
      plan: { ...plan, regionName: clean(region?.name || battleRegion), warId: clean(war.id) },
      date,
      battleId: battleId || `battle:${date}:${clean(war.id) || "war"}:${battleRegion}`,
      battleRegion,
      attackerSide,
      defenderSide,
      attackerIds: attackerSide === 0 ? side0Ids : side1Ids,
      defenderIds: defenderSide === 0 ? side0Ids : side1Ids,
      attackerOwners,
      defenderOwners,
      armies,
      surrenderingSide: side,
      notices,
      kind: "surrender",
    });
  }

  // Stance decides press on, hold and call, or retreat before fighting. A
  // surrounded side that chose to fight does not withdraw.
  const sideIdsFor = (side) => (side === 0 ? side0Ids : side1Ids);
  const sideOwnersFor = (side) => (side === 0 ? side0Owners : side1Owners);
  const sideArmiesFor = (side) => sideArmies(armies, sideIdsFor(side));
  const actions = {};
  const calledArmyIds = [];
  for (const side of [0, 1]) {
    const rows = sideArmiesFor(side);
    const lead = [...rows].sort((one, other) => totalMen(other) - totalMen(one) || one.id.localeCompare(other.id))[0];
    const enemyRows = sideArmiesFor(1 - side);
    const enemyIds = new Set(enemyRows.map((army) => army.id));
    const enemyOwners = sideOwnersFor(1 - side);
    let action = "pressOn";
    let ratio = 1;
    if (lead && !sideSurrounded[side]) {
      const own = sideStrengthRaw({
        armies: rows, defenderGoodGround: goodGround, defenderSide, side, surprised: new Set(),
      });
      const enemy = estimateEnemy({
        intel,
        armies,
        viewerOwner: lead.owner,
        enemyArmies: enemyRows,
        date,
        stance: lead.stance,
      });
      ratio = own > 0 ? enemy / own : 99;
      action = battleStanceAction(lead.stance, ratio);
      if (action === "holdAndCall") {
        // Call the nearest friendly army within the call distance.
        const candidates = armies.filter((army) => isLive(army)
          && !sideIdsFor(side).includes(army.id)
          && sideOwnersFor(side).some((owner) => sameName(owner, army.owner))
          && !enemyIds.has(army.id));
        let best = null;
        let bestHops = Infinity;
        for (const candidate of candidates) {
          const hops = regionHopDistance(graph, candidate.locationId, battleRegion, ST.callWithinRegions);
          if (hops >= 0 && hops < bestHops) {
            best = candidate;
            bestHops = hops;
          }
        }
        if (best) {
          if (side === 0) side0Ids = [...side0Ids, best.id];
          else side1Ids = [...side1Ids, best.id];
          calledArmyIds.push(best.id);
          action = "holdAndCall";
        }
      }
    }
    actions[side === attackerSide ? "attacker" : "defender"] = {
      owner: clean(lead?.owner),
      stance: clean(lead?.stance || "normal"),
      ratio: Number(ratio.toFixed(4)),
      action,
    };
  }

  const retreatingSides = [0, 1].filter((side) => !sideSurrounded[side] && actions[side === attackerSide ? "attacker" : "defender"].action === "retreat");
  if (retreatingSides.length > 0) {
    let nextArmies = armies;
    let nextNotices = [...notices];
    let retreated = false;
    for (const side of retreatingSides) {
      const ids = sideIdsFor(side).filter((id) => nextArmies.some((army) => army.id === id && isLive(army)));
      if (ids.length === 0) continue;
      const opponent = sideArmiesFor(1 - side);
      const result = retreatSide({
        armies: nextArmies,
        sideIds: ids,
        pursuers: opponent,
        battleRegion,
        date,
        graph,
        occupations,
        notices: nextNotices,
        extraKey: `stance:${clean(war.id)}:${battleRegion}`,
      });
      nextArmies = result.armies;
      nextNotices = result.notices;
      retreated = true;
    }
    if (retreated) return { armies: nextArmies, battle: null, notices: nextNotices };
  }

  // Surprise by scouting. A spread army with too little cavalry is surprised
  // when its side has no cavalry or spy report on the opposing side.
  const surprised = new Set();
  for (const side of [0, 1]) {
    const rows = sideArmiesFor(side);
    const enemyIds = sideIdsFor(1 - side);
    const scouted = sideScouted({
      intel,
      viewerOwners: sideOwnersFor(side),
      enemyArmyIds: enemyIds,
    });
    if (!scouted) {
      for (const army of rows) {
        if (army.formation === "spread"
          && battleCavalryShare(army) < C.spreadNeedsCavalryShareToAvoidSurprise) {
          surprised.add(army.id);
        }
      }
    }
  }

  const attackerIds = attackerSide === 0 ? side0Ids : side1Ids;
  const defenderIds = defenderSide === 0 ? side0Ids : side1Ids;
  const attackerRows = sideArmies(armies, attackerIds);
  const defenderRows = sideArmies(armies, defenderIds);
  const attackerOwners = ownersOfArmies(attackerRows);
  const defenderOwners = ownersOfArmies(defenderRows);
  const attackerRaw = sideStrengthRaw({
    armies: attackerRows, defenderGoodGround: goodGround, defenderSide, side: attackerSide, surprised,
  });
  const defenderRaw = sideStrengthRaw({
    armies: defenderRows, defenderGoodGround: goodGround, defenderSide, side: defenderSide, surprised,
  });
  const seed = `${date}|${clean(war.id) || "war"}|${battleRegion}|${attackerIds.slice().sort().join(",")}|${defenderIds.slice().sort().join(",")}`;
  const attackerRoll = battleRandomRoll(`${seed}|attacker`);
  const defenderRoll = battleRandomRoll(`${seed}|defender`);
  const attackerStrength = attackerRaw * attackerRoll;
  const defenderStrength = defenderRaw * defenderRoll;
  const attackerWins = attackerStrength > defenderStrength + 1e-9;
  const winnerSide = attackerWins ? attackerSide : defenderSide;
  const loserSide = 1 - winnerSide;
  const winnerStrength = attackerWins ? attackerStrength : defenderStrength;
  const loserStrength = attackerWins ? defenderStrength : attackerStrength;
  const ratio = loserStrength > 0 ? winnerStrength / loserStrength : 1;
  const band = battleBandFor(ratio);

  const winnerRows = sideArmiesFor(winnerSide);
  const loserRows = sideArmiesFor(loserSide);
  const winnerCavalry = winnerRows.reduce((sum, army) => sum + Math.max(0, Number(army.men.cavalry) || 0), 0);
  const winnerMen = winnerRows.reduce((sum, army) => sum + totalMen(army), 0);
  const loserCavalry = loserRows.reduce((sum, army) => sum + Math.max(0, Number(army.men.cavalry) || 0), 0);
  const loserMen = loserRows.reduce((sum, army) => sum + totalMen(army), 0);
  const pursuit = winnerMen > 0 && loserMen >= 0
    && winnerCavalry / winnerMen >= C.cavalryPursuitShare - 1e-9
    && (loserMen <= 0 ? 0 : loserCavalry / loserMen) < C.enemyCavalryCoverShare - 1e-9;
  const winnerLoss = band.winnerLoss;
  const loserLoss = Math.min(1, band.loserLoss + (pursuit ? C.pursuitExtraLoserLoss : 0));

  let nextArmies = armies;
  const details = [];
  const stats = new Map();
  for (const side of [0, 1]) {
    for (const army of sideArmiesFor(side)) {
      const before = nextArmies.find((row) => row.id === army.id);
      if (!before) continue;
      const raw = battleStrengthForArmy(before, {
        defenderGoodGround: goodGround && side === defenderSide,
        surprised: surprised.has(before.id),
      });
      const isWinner = side === winnerSide;
      const share = isWinner ? winnerLoss : loserLoss;
      let after = applyLossShare(before, share);
      const moraleChange = isWinner ? band.winnerMorale : band.loserMorale;
      after = { ...after, morale: clampMorale((Number(before.morale) || 0) + moraleChange) };
      if (totalMen(after) <= 0) {
        after = { ...after, status: "destroyed", path: [], targetId: "", marchProgress: 0, corps: [] };
      }
      nextArmies = replaceArmy(nextArmies, before.id, after);
      stats.set(before.id, { before, after, strength: raw, side: side === attackerSide ? "attacker" : "defender" });
      details.push(detailOf(before, side === attackerSide ? "attacker" : "defender", {
        after,
        surprised: surprised.has(before.id),
        strength: raw,
      }));
    }
  }

  const winnerSideKey = winnerSide === attackerSide ? "attacker" : "defender";
  const loserSideKey = loserSide === attackerSide ? "attacker" : "defender";
  const winnerOwner = (winnerSide === attackerSide ? attackerOwners : defenderOwners)[0] || "";
  const loserOwner = (loserSide === attackerSide ? attackerOwners : defenderOwners)[0] || "";
  const effectiveBattleId = battleId || `battle:${date}:${clean(war.id) || "war"}:${battleRegion}`;
  const winnerPursuers = nextArmies.filter((army) => sideIdsFor(winnerSide).includes(army.id) && isLive(army));
  const retreatResult = retreatSide({
    armies: nextArmies,
    sideIds: sideIdsFor(loserSide),
    pursuers: winnerPursuers,
    battleRegion,
    date,
    graph,
    occupations,
    notices,
    extraKey: effectiveBattleId,
  });
  nextArmies = retreatResult.armies;
  let nextNotices = [...retreatResult.notices];

  const attackerMen = attackerRows.reduce((sum, army) => sum + totalMen(stats.get(army.id)?.before ?? army), 0);
  const defenderMen = defenderRows.reduce((sum, army) => sum + totalMen(stats.get(army.id)?.before ?? army), 0);
  const attackerAfter = attackerRows.reduce((sum, army) => sum + totalMen(stats.get(army.id)?.after ?? army), 0);
  const defenderAfter = defenderRows.reduce((sum, army) => sum + totalMen(stats.get(army.id)?.after ?? army), 0);

  const battle = {
    id: effectiveBattleId,
    kind: "battle",
    date,
    regionId: battleRegion,
    regionName: clean(region?.name || battleRegion),
    warId: clean(war.id),
    goodGround,
    sides: {
      attacker: {
        owners: attackerOwners,
        armyIds: attackerIds,
        men: attackerMen,
        rawStrength: Number(attackerRaw.toFixed(4)),
        strength: Number(attackerStrength.toFixed(4)),
        roll: Number(attackerRoll.toFixed(6)),
        loss: Math.max(0, attackerMen - attackerAfter),
        moraleChange: winnerSide === attackerSide ? band.winnerMorale : band.loserMorale,
        stance: actions.attacker,
      },
      defender: {
        owners: defenderOwners,
        armyIds: defenderIds,
        men: defenderMen,
        rawStrength: Number(defenderRaw.toFixed(4)),
        strength: Number(defenderStrength.toFixed(4)),
        roll: Number(defenderRoll.toFixed(6)),
        loss: Math.max(0, defenderMen - defenderAfter),
        moraleChange: winnerSide === defenderSide ? band.winnerMorale : band.loserMorale,
        stance: actions.defender,
      },
    },
    winnerSide: winnerSideKey,
    winnerOwner,
    loserOwner,
    ratio: Number(ratio.toFixed(4)),
    winnerLoss: Number(winnerLoss.toFixed(4)),
    loserLoss: Number(loserLoss.toFixed(4)),
    winnerMorale: band.winnerMorale,
    loserMorale: band.loserMorale,
    pursuit,
    surprisedArmies: [...surprised],
    calledArmyIds,
    stanceActions: actions,
    armies: details,
    retreats: retreatResult.retreats,
    surrenderedArmyIds: retreatResult.surrenderedArmyIds,
    surrenderedOwners: ownersOfArmies(
      nextArmies.filter((army) => retreatResult.surrenderedArmyIds.includes(army.id)),
    ),
    destroyedArmyIds: retreatResult.destroyedArmyIds,
    rearguardArmyIds: retreatResult.rearguardArmyIds,
  };
  nextNotices = addNotice(nextNotices, {
    id: `notice:battle:${date}:${effectiveBattleId}`,
    date,
    type: "battle",
    key: effectiveBattleId,
    owner: winnerOwner,
    armyId: "",
    regionId: battleRegion,
    battleId: effectiveBattleId,
    data: {
      kind: "battle",
      winnerOwner,
      loserOwner,
      winnerSide: winnerSideKey,
      loserSideKey,
      regionId: battleRegion,
      ratio: battle.ratio,
      attackerLoss: battle.sides.attacker.loss,
      defenderLoss: battle.sides.defender.loss,
    },
  });

  return { armies: nextArmies, battle, notices: nextNotices };
};

// Mark a surrounded side as surrendered without fighting (used when the
// player chooses surrender or when a surrounded AI side is starving or low).
export const surrenderBattleSide = (options) => surrenderBattle({
  ...options,
  battleId: options.battleId || `battle:${options.date || ""}:${clean(options.plan?.warId || options.plan?.war?.id) || "war"}:${clean(options.plan?.regionId)}`,
  kind: "surrender",
});
