/*! Open Historia — named field armies and their battles © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The "armies" war style: a war fought by named armies, each one feature on
// the map — "1st Prussian Army", "4th Prussian Army" — not by a front line of
// single troops. An army is a whole body: a commander, an objective, and a list
// of divisions (infantry, cavalry, artillery and the rest) with their men.
// When two enemy armies meet, a battle is fought between the two bodies, named
// after the place it happened in (or a name from a list), and its losses are
// kept division by division so the battle screen can list them.
//
// Pure: only + - * / and Math.sqrt, and loads under plain Node (the tests run
// without a bundler). Randomness is passed in as `rng` so a test can fix it.
//
// Kept in world.armies[] (normalizeArmies) and the battles they fought in
// world.armyBattles[] (normalizeArmyBattles), both written by gameState.js.

export const ARMY_DIVISION_TYPES = Object.freeze(["infantry", "cavalry", "artillery", "armor", "engineer", "support"]);

// How much one man of a type is worth in a battle. Cavalry and armour hit
// harder than foot; engineers and support count for little in a fight.
const DIVISION_WEIGHT = Object.freeze({
  infantry: 1,
  cavalry: 1.1,
  artillery: 1.35,
  armor: 1.6,
  engineer: 0.9,
  support: 0.5,
});

const ARMY_STATUSES = Object.freeze(["ready", "marching", "battle", "routed", "destroyed"]);
export const ARMY_ORDER_TYPES = Object.freeze(["advance", "hold", "retreat", "dig", "attack", "seize"]);
export const ORDER_LABELS = Object.freeze({ advance: "Advance", hold: "Hold position", retreat: "Retreat", dig: "Dig in", attack: "Attack", seize: "Seize towns and provinces" });
// A standing role a player may give an army: the general staff (AI/armyField.js
// staffTargetsFor) then picks that army's targets each day without a new order.
// strike: seeks enemy armies it can beat. siege: marches on enemy cities and
// capitals. raider: takes enemy provinces and avoids battle. reserve: only
// relieves friendly besieged cities. garrison: holds where it stands.
export const ARMY_ROLES = Object.freeze(["strike", "siege", "raider", "reserve", "garrison"]);
export const ARMY_ROLE_LABELS = Object.freeze({ strike: "Strike force", siege: "Siege", raider: "Raider", reserve: "Reserve", garrison: "Garrison" });
// The distance an army covers in one day, for the march ETA on its card.
export const ARMY_MARCH_KM_PER_DAY = 35;

// How battle-hardened an army is, from its experience points. Each level above
// Green adds a little to its fighting strength (armyStrength).
const ARMY_LEVELS = Object.freeze([
  { key: "green", name: "Green", min: 0, bonus: 0 },
  { key: "seasoned", name: "Seasoned", min: 25, bonus: 0.05 },
  { key: "veteran", name: "Veteran", min: 60, bonus: 0.1 },
  { key: "elite", name: "Elite", min: 120, bonus: 0.15 },
]);
const ARMY_XP_MOST = 300;
// A commander's own experience, earned in battle: a general who has fought
// many battles gives his army a bonus to its strength (commanderBonusOf), up to
// +25% at COMMANDER_XP_MOST.
export const COMMANDER_XP_MOST = 200;
const COMMANDER_XP_WIN = 12;
const COMMANDER_XP_LOSS = 5;
// The names a commander can have: a new army draws one (AI/armyTurn.js), and
// the player may pick another for his own army (commanderCandidates).
export const COMMANDER_NAMES = Object.freeze([
  "General von Stein", "General Moreau", "General al-Karim", "General Petrov",
  "General Okafor", "General Lindqvist", "General de Souza", "General Tanaka",
  "General Novák", "General Hashim", "General Bennett", "General Kovalenko",
  "General Marchetti", "General Duarte", "General Haddad", "General Sato",
  "General Fitzgerald", "General Adeyemi", "General Varga", "General Castellanos",
]);
// Two friendly armies within this distance may be merged into one (armyMergeOptions).
export const ARMY_MERGE_KM = 500;
// Mustering: a newly raised army starts at part of its full strength and fills
// up over the days that follow (musterArmy). MUSTER_START_SHARE is the share of
// its full strength it has on the day it is raised; MUSTER_DAILY_SHARE is the
// share of its full strength it gains each day until it is complete.
export const MUSTER_START_SHARE = 0.35;
export const MUSTER_DAILY_SHARE = 0.12;

// ---- routing, rest and recovery -----------------------------------------------------------
// A beaten army is routed. It falls back to its rally point (AI/armyTurn.js),
// rests there for ARMY_REST_DAYS days, then is ready again. Each day of rest
// it gets back ARMY_RECOVER_DAILY_SHARE of its full strength in men. A winning
// army and the helpers on its side need ARMY_VICTOR_REST_DAYS days to get
// ready again before they can start or join another battle.
export const ARMY_REST_DAYS = 30;
export const ARMY_VICTOR_REST_DAYS = 14;
export const ARMY_RECOVER_DAILY_SHARE = 0.03;
// A routed army fights weaker (resolveBattle).
export const ARMY_ROUTED_PENALTY = 0.25;
// An army is destroyed in battle when it loses every man, or, as the beaten
// side, when its defeat is decisive and it loses ARMY_ANNIHILATE_LOSS_SHARE of
// its men, when fewer than ARMY_WIPE_MEN_LEAST men (or ARMY_WIPE_SHARE) are
// left, or when a routed army is caught again and loses ARMY_CAUGHT_LOSS_SHARE
// of its men.
export const ARMY_ANNIHILATE_LOSS_SHARE = 0.6;
export const ARMY_WIPE_MEN_LEAST = 500;
export const ARMY_WIPE_SHARE = 0.1;
export const ARMY_CAUGHT_LOSS_SHARE = 0.3;
// Nearby friendly armies join a battle: at most ARMY_REINFORCEMENTS_MOST a side,
// within ARMY_REINFORCE_KM of where the armies meet.
export const ARMY_REINFORCE_KM = 120;
export const ARMY_REINFORCEMENTS_MOST = 2;
// A siege of a capital or major city: an army within ARMY_SIEGE_KM of it
// besieges it. Its progress runs at ARMY_SIEGE_PROGRESS_PER_DAY a day without
// guns; artillery changes it (siegeProgressPerDay).
export const ARMY_SIEGE_KM = 70;
export const ARMY_SIEGE_PROGRESS_PER_DAY = 100 / 40;
export const ARMY_MAJOR_CITY_POP = 300000;
// A captured capital is a hard blow: its country's weariness of the war rises
// by this many points (runtime/warWeariness.js).
export const ARMY_CAPITAL_WEARINESS = 25;

// The names a battle's end can be given, from the winner's side. The loser's
// side sees the matching defeat (or the same stalemate).
export const VERDICT_LABELS = Object.freeze(["Decisive victory", "Victory", "Pyrrhic victory", "Stalemate", "Defeat", "Decisive defeat"]);
const VERDICT_SET = new Set(VERDICT_LABELS);
const VERDICT_XP = Object.freeze({
  "Decisive victory": 25,
  "Victory": 15,
  "Pyrrhic victory": 12,
  "Stalemate": 8,
  "Defeat": 5,
  "Decisive defeat": 3,
});
const MAX_DIVISIONS_PER_ARMY = 24;
const MAX_MEN_PER_DIVISION = 2000000;
export const MAX_ARMY_BATTLES = 60;
const ARMY_BATTLE_SCREEN_VERSION = 1;

const text = (value, most = 120) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
export const armyOwnerKey = (value) => text(value).toLowerCase();
const idText = (value, most = 80) => text(value, most).replace(/[^A-Za-z0-9_.:-]+/g, "-");
const finite = (value) => (value === null || value === undefined || value === "" || !Number.isFinite(Number(value)) ? null : Number(value));
const commanderXpOf = (value) => {
  const number = finite(value);
  return number === null ? 0 : Math.min(COMMANDER_XP_MOST, Math.max(0, Math.round(number)));
};

const lngOf = (value) => {
  const number = finite(value);
  return number === null || number < -180 || number > 180 ? null : number;
};
const latOf = (value) => {
  const number = finite(value);
  return number === null || number < -90 || number > 90 ? null : number;
};

const menOf = (value) => {
  const number = finite(value);
  if (number === null || number <= 0) return 0;
  return Math.min(MAX_MEN_PER_DIVISION, Math.round(number));
};

// 1 -> "1st", 2 -> "2nd", 11 -> "11th", 22 -> "22nd". A figure past 100 that is
// not a round hundred is read by its last two digits, as English ordinals are.
export const ordinal = (number) => {
  const n = Math.max(1, Math.trunc(Number(number) || 1));
  const lastTwo = n % 100;
  const last = n % 10;
  const suffix = lastTwo >= 11 && lastTwo <= 13 ? "th" : last === 1 ? "st" : last === 2 ? "nd" : last === 3 ? "rd" : "th";
  return `${n}${suffix}`;
};

// The number the next army of `owner` gets: one more than the highest ordinal
// its existing armies carry in their names, or the count plus one.
export const nextArmyNumber = (armies, owner) => {
  const key = text(owner).toLowerCase();
  const mine = (Array.isArray(armies) ? armies : []).filter((army) => text(army?.owner).toLowerCase() === key);
  let highest = 0;
  for (const army of mine) {
    const match = /^(\d+)/.exec(text(army?.name));
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  return Math.max(highest, mine.length) + 1;
};

export const defaultArmyName = (armies, owner, countryName = "") => {
  const country = text(countryName) || text(owner) || "Army";
  return `${ordinal(nextArmyNumber(armies, owner))} ${country} Army`;
};

const normalizeDivision = (value, index = 0) => {
  if (!value || typeof value !== "object") return null;
  const type = text(value.type).toLowerCase();
  if (!ARMY_DIVISION_TYPES.includes(type)) return null;
  const men = menOf(value.men);
  if (men <= 0) return null;
  return {
    id: idText(value.id) || `${type}-${index + 1}`,
    type,
    men,
    ...(text(value.name) ? { name: text(value.name) } : {}),
  };
};

const normalizeDivisions = (value) => {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const out = [];
  for (let index = 0; index < value.length && out.length < MAX_DIVISIONS_PER_ARMY; index += 1) {
    const division = normalizeDivision(value[index], index);
    if (!division) continue;
    let id = division.id;
    let suffix = 2;
    while (seen.has(id)) id = `${division.id}-${suffix++}`;
    seen.add(id);
    out.push({ ...division, id });
  }
  return out;
};

// One army as it is kept. An army with no owner or no divisions left is not a
// field army; it is dropped by normalizeArmies (a destroyed army is removed,
// the battle record keeps what became of it).
const sizeBasisOf = (value) => {
  if (!value || typeof value !== "object") return null;
  const basis = {};
  for (const key of ["people", "manpowerShare", "fitMen", "regions", "landFactor", "reform", "basePotential", "potential", "fieldForce", "musterDailyShare"]) {
    const number = Number(value[key]);
    if (value[key] !== null && value[key] !== undefined && value[key] !== "" && Number.isFinite(number)) basis[key] = Math.round(number * 1000) / 1000;
  }
  return Object.keys(basis).length ? basis : null;
};

export const normalizeArmy = (value) => {
  if (!value || typeof value !== "object") return null;
  const id = idText(value.id);
  const owner = text(value.owner);
  if (!id || !owner) return null;
  const lng = lngOf(value.lng);
  const lat = latOf(value.lat);
  if (lng === null || lat === null) return null;
  const divisions = normalizeDivisions(value.divisions);
  const status = text(value.status).toLowerCase();
  const orderText = text(value.order).toLowerCase();
  const roleText = text(value.role).toLowerCase();
  const role = ARMY_ROLES.includes(roleText) ? roleText : "";
  // A garrison holds its ground even when an old save kept no order beside it.
  const order = ARMY_ORDER_TYPES.includes(orderText) ? orderText : (role === "garrison" ? "hold" : "");
  const targetLng = lngOf(value.orderTarget?.lng);
  const targetLat = latOf(value.orderTarget?.lat);
  const marchLng = lngOf(value.marchTo?.lng);
  const marchLat = latOf(value.marchTo?.lat);
  const xpNumber = finite(value.xp);
  return {
    id,
    name: text(value.name) || `${ordinal(1)} ${owner} Army`,
    owner,
    commander: text(value.commander, 80),
    objective: text(value.objective, 160),
    objectiveRegionId: text(value.objectiveRegionId, 120),
    regionId: text(value.regionId, 120),
    regionName: text(value.regionName, 120),
    lng,
    lat,
    divisions,
    // How well its men fight, 0 to 100 (50 the middle): a country's military
    // figures (militaryPower.js). It shifts the army's strength a little.
    quality: (() => {
      const number = finite(value.quality);
      return number === null ? 50 : Math.min(100, Math.max(0, Math.round(number)));
    })(),
    status: ARMY_STATUSES.includes(status) ? status : "ready",
    // What the player told it to do, and what its commander answered
    // (commanderReply below). `orderTarget` is a point for "advance".
    order,
    orderTarget: order === "advance" && targetLng !== null && targetLat !== null ? { lng: targetLng, lat: targetLat } : null,
    orderTargetArmyId: order === "attack" ? idText(value.orderTargetArmyId) : "",
    orderTargetName: order === "attack" ? text(value.orderTargetName) : "",
    // Standing role and army group (coordination): role drives the general
    // staff, group lets several armies take one order together.
    role,
    groupId: text(value.groupId, 80),
    groupName: text(value.groupName, 80),
    orderReply: text(value.orderReply, 240),
    orderDate: text(value.orderDate, 40),
    // Where the army is marching this turn, for the arrow on the map; for a
    // routed army, the name of the place it falls back to.
    marchTo: marchLng !== null && marchLat !== null ? { lng: marchLng, lat: marchLat } : null,
    marchToName: text(value.marchToName, 120),
    // Supply: "in" when friendly land lies within reach (runtime/armyManoeuvre.js),
    // "out" when the army is cut off and loses men each day.
    supply: text(value.supply).toLowerCase() === "out" ? "out" : "in",
    // A sea voyage while the army crosses open water by transport: where it
    // set out from and where it lands, and how many days it has been at sea.
    seaVoyage: (() => {
      const voyage = value.seaVoyage;
      if (!voyage || typeof voyage !== "object") return null;
      const fromLng = lngOf(voyage.fromLng);
      const fromLat = latOf(voyage.fromLat);
      const toLng = lngOf(voyage.toLng);
      const toLat = latOf(voyage.toLat);
      const total = Math.round(Number(voyage.days) || 0);
      if (fromLng === null || fromLat === null || toLng === null || toLat === null || !(total > 0)) return null;
      const day = Math.min(total, Math.max(0, Math.round(Number(voyage.day) || 0)));
      return { fromLng, fromLat, toLng, toLat, day, days: total, name: text(voyage.name, 120) };
    })(),
    // Days spent resting at its rally point since it was routed; at
    // ARMY_REST_DAYS the army is ready again.
    restDays: (() => {
      const number = finite(value.restDays);
      return number === null ? 0 : Math.min(3650, Math.max(0, Math.round(number)));
    })(),
    // The date of the last battle it fought or joined: a winner waits
    // ARMY_VICTOR_REST_DAYS days before it can fight again.
    lastBattleDate: text(value.lastBattleDate, 40),
    // The waypoints of an advance order, the next one first (the last is the
    // destination, orderTarget). Empty for every other order.
    route: order === "advance" && Array.isArray(value.route)
      ? value.route
        .map((entry) => ({ lng: lngOf(entry?.lng), lat: latOf(entry?.lat) }))
        .filter((entry) => entry.lng !== null && entry.lat !== null)
        .slice(0, 12)
      : [],
    // The battle it last fought (world.armyBattles[].id), so the map shows that
    // battle's verdict beside its block (victory for the winner, defeat for the
    // loser).
    lastBattleId: idText(value.lastBattleId),
    // Experience points, the commander's own experience, and the short talk
    // with its commander.
    xp: xpNumber === null ? 0 : Math.min(ARMY_XP_MOST, Math.max(0, Math.round(xpNumber))),
    commanderXp: commanderXpOf(value.commanderXp),
    // Mustering: the full strength the army is being raised to. Its men fill up
    // toward this over the following days (musterArmy); equal to its men once
    // the army is at full strength.
    authorizedMen: Math.max(
      divisions.reduce((sum, division) => sum + division.men, 0),
      Math.max(0, Math.round(Number(value.authorizedMen) || 0)),
    ),
    // What the army's size was based on when it was raised, for its card.
    sizeBasis: sizeBasisOf(value.sizeBasis),
    chat: Array.isArray(value.chat)
      ? value.chat
        .filter((entry) => entry && typeof entry === "object" && text(entry.text))
        .slice(-12)
        .map((entry) => ({ role: entry.role === "you" ? "you" : "commander", text: text(entry.text, 600) }))
      : [],
    created: text(value.created, 40),
  };
};

export const normalizeArmies = (value) => {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const out = [];
  for (const entry of value) {
    const army = normalizeArmy(entry);
    if (!army || seen.has(army.id)) continue;
    seen.add(army.id);
    out.push(army);
  }
  return out;
};

// A new army. `armies` is the world's list so far, so a number already taken
// (the 1st Prussian Army) is not used twice.
export const createArmy = (armies, input = {}) => {
  const owner = text(input.owner);
  if (!owner) return null;
  const lng = lngOf(input.lng);
  const lat = latOf(input.lat);
  if (lng === null || lat === null) return null;
  const list = Array.isArray(armies) ? armies : [];
  const existing = new Set(list.map((army) => text(army?.id)));
  let id = idText(input.id);
  if (!id) {
    // Never reuse a live army's number: after losses a short list would start
    // again at a low number and shadow an army that already fought.
    let number = list.reduce((highest, army) => {
      const match = /^army-(\d+)$/.exec(text(army?.id));
      return match ? Math.max(highest, Number(match[1])) : highest;
    }, list.length) + 1;
    do { id = `army-${number++}`; } while (existing.has(id));
  } else if (existing.has(id)) {
    return null;
  }
  return normalizeArmy({
    id,
    name: text(input.name) || defaultArmyName(list, owner, input.countryName),
    owner,
    commander: input.commander,
    objective: input.objective,
    objectiveRegionId: input.objectiveRegionId,
    regionId: input.regionId,
    regionName: input.regionName,
    lng,
    lat,
    divisions: normalizeDivisions(input.divisions),
    quality: input.quality,
    status: input.status ?? "ready",
    order: input.order,
    orderTarget: input.orderTarget,
    orderTargetArmyId: input.orderTargetArmyId,
    orderTargetName: input.orderTargetName,
    role: input.role,
    groupId: input.groupId,
    groupName: input.groupName,
    orderReply: input.orderReply,
    orderDate: input.orderDate,
    marchTo: input.marchTo,
    marchToName: input.marchToName,
    supply: input.supply,
    seaVoyage: input.seaVoyage,
    restDays: input.restDays,
    lastBattleDate: input.lastBattleDate,
    route: input.route,
    lastBattleId: input.lastBattleId,
    xp: input.xp,
    commanderXp: input.commanderXp,
    authorizedMen: input.authorizedMen,
    sizeBasis: input.sizeBasis,
    chat: input.chat,
    created: input.created,
  });
};

// The level an army has reached from its experience points, and how far the
// next level is: { key, name, bonus, xp, next } (`next` is null at the top).
export const armyLevel = (army) => {
  const xp = Math.min(ARMY_XP_MOST, Math.max(0, Math.round(Number(normalizeArmy(army)?.xp) || 0)));
  let index = 0;
  for (let at = 0; at < ARMY_LEVELS.length; at += 1) if (xp >= ARMY_LEVELS[at].min) index = at;
  const level = ARMY_LEVELS[index];
  const next = ARMY_LEVELS[index + 1] ?? null;
  return { key: level.key, name: level.name, bonus: level.bonus, xp, next: next ? next.min : null };
};

// The experience a battle gives one side, from the verdict as that side sees it.
export const battleExperience = (label) => VERDICT_XP[String(label || "")] ?? VERDICT_XP.Defeat;

// What a commander's own experience adds to his army's strength: 1 for a
// general who has never fought, 1.25 at COMMANDER_XP_MOST.
export const commanderBonusOf = (army) => 1 + 0.25 * (commanderXpOf(normalizeArmy(army)?.commanderXp) / COMMANDER_XP_MOST);

// Other commanders this army's country may put in its place: names from
// COMMANDER_NAMES not held by another army of the same country, offered in an
// order that varies by army. [] for an unknown army or no free name.
export const commanderCandidates = (army, armies = [], max = 5) => {
  const kept = normalizeArmy(army);
  if (!kept) return [];
  const owner = text(kept.owner).toLowerCase();
  const current = text(kept.commander, 80).toLowerCase();
  const used = new Set(
    (Array.isArray(armies) ? armies : [])
      .filter((other) => other && other.id !== kept.id && text(other.owner).toLowerCase() === owner)
      .map((other) => text(other.commander, 80).toLowerCase())
      .filter(Boolean),
  );
  const free = COMMANDER_NAMES.filter((name) => {
    const key = name.toLowerCase();
    return key !== current && !used.has(key);
  });
  if (!free.length) return [];
  let hash = 0;
  for (let index = 0; index < kept.id.length; index += 1) hash = (hash * 31 + kept.id.charCodeAt(index)) >>> 0;
  const start = hash % free.length;
  const rotated = [...free.slice(start), ...free.slice(0, start)];
  return rotated.slice(0, Math.max(0, Math.round(Number(max) || 0)));
};

// Gives an army a different commander. The new man starts with no battle
// experience of his own (commanderXp 0) and a clear talk. Same name, or no
// name: the army is unchanged.
export const changeArmyCommander = (army, name) => {
  const kept = normalizeArmy(army);
  const next = text(name, 80);
  if (!kept) return kept;
  if (!next || next.toLowerCase() === kept.commander.toLowerCase()) return kept;
  return normalizeArmy({ ...kept, commander: next, commanderXp: 0, orderReply: "", chat: [] });
};

const kmBetweenPoints = (a, b) => {
  const rad = Math.PI / 180;
  const dLat = (Number(b.lat) - Number(a.lat)) * rad;
  const dLng = (Number(b.lng) - Number(a.lng)) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(Number(a.lat) * rad) * Math.cos(Number(b.lat) * rad) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
};

// The friendly armies that may be merged into `army`: same owner, within
// ARMY_MERGE_KM, with men. Nearest first: [{ id, name, men, km }].
export const armyMergeOptions = (army, armies = []) => {
  const kept = normalizeArmy(army);
  if (!kept) return [];
  const owner = text(kept.owner).toLowerCase();
  return (Array.isArray(armies) ? armies : [])
    .map((other) => normalizeArmy(other))
    .filter((other) => other && other.id !== kept.id && text(other.owner).toLowerCase() === owner && armyMen(other) > 0)
    .map((other) => ({
      id: other.id,
      name: other.name,
      men: armyMen(other),
      km: Math.round(kmBetweenPoints(kept, other)),
    }))
    .filter((entry) => entry.km <= ARMY_MERGE_KM)
    .sort((a, b) => a.km - b.km);
};

// The names a merged (bigger) army can take, in the manner of the great field
// armies: the Army of the Rhine, the Grand Army, and so on.
const MERGED_ARMY_NAMES = Object.freeze([
  "Army of the Rhine", "Army of the Danube", "Army of the Alps", "Army of the North",
  "Army of the South", "Army of the East", "Army of the West", "Army of the Centre",
  "Army of the Frontier", "Grand Army",
]);

// The name a merged army takes: the first free name of MERGED_ARMY_NAMES from a
// start that varies by `seed` (the target's id), so two merges of one country
// do not take the same name. When every name is taken, the least used one gets
// the next ordinal before it ("2nd Army of the Rhine").
export const mergedArmyName = (armies, seed = "") => {
  const list = (Array.isArray(armies) ? armies : []).filter((army) => army && typeof army === "object");
  const used = new Set(list.map((army) => text(army.name).toLowerCase()));
  const key = text(seed);
  let hash = 0;
  for (let index = 0; index < key.length; index += 1) hash = (hash * 31 + key.charCodeAt(index)) >>> 0;
  const free = MERGED_ARMY_NAMES.filter((name) => !used.has(name.toLowerCase()));
  if (free.length) return free[hash % free.length];
  let best = MERGED_ARMY_NAMES[hash % MERGED_ARMY_NAMES.length];
  let fewest = Infinity;
  for (const name of MERGED_ARMY_NAMES) {
    const count = list.filter((army) => text(army.name).toLowerCase().startsWith(name.toLowerCase())).length;
    if (count < fewest) {
      fewest = count;
      best = name;
    }
  }
    return `${ordinal(fewest + 1)} ${best}`;
};

// Merges `sourceId` into `targetId`: both must belong to the same country and
// exist. The target keeps its commander, place and orders, and takes a new name
// for the bigger army (mergedArmyName); it gains the source's men (same-type
// divisions are added together), its men-weighted experience, its full-strength
// target and its occupations. The source is removed. Returns the world
// unchanged when the merge is not allowed.
export const mergeArmies = (world, targetId, sourceId) => {
  if (!world || typeof world !== "object") return world;
  const targetKey = idText(targetId);
  const sourceKey = idText(sourceId);
  if (!targetKey || !sourceKey || targetKey === sourceKey) return world;
  const armies = normalizeArmies(world.armies);
  const target = armies.find((army) => army.id === targetKey);
  const source = armies.find((army) => army.id === sourceKey);
  if (!target || !source) return world;
  if (text(target.owner).toLowerCase() !== text(source.owner).toLowerCase()) return world;
  const targetMen = armyMen(target);
  const sourceMen = armyMen(source);
  const totalMen = targetMen + sourceMen;
  if (totalMen <= 0) return world;
  const divisions = target.divisions.map((division) => ({ ...division }));
  const usedIds = new Set(divisions.map((division) => division.id));
  for (const division of source.divisions) {
    const same = divisions.find((entry) => entry.type === division.type);
    if (same) {
      same.men += division.men;
      continue;
    }
    if (divisions.length < MAX_DIVISIONS_PER_ARMY) {
      let id = division.id;
      let suffix = 2;
      while (usedIds.has(id)) id = `${division.id}-${suffix++}`;
      usedIds.add(id);
      divisions.push({ ...division, id });
    } else {
      const largest = divisions.reduce((a, b) => (a.men >= b.men ? a : b));
      largest.men += division.men;
    }
  }
  const xp = Math.min(ARMY_XP_MOST, Math.round((target.xp * targetMen + source.xp * sourceMen) / totalMen));
  const merged = normalizeArmy({
    ...target,
    name: mergedArmyName(armies.filter((army) => army.id !== sourceKey), target.id),
    divisions,
    xp,
    commander: target.commander || source.commander,
    commanderXp: target.commander ? target.commanderXp : source.commanderXp,
    authorizedMen: Math.max(totalMen, target.authorizedMen + source.authorizedMen),
    status: target.status === "routed" && source.status !== "routed" ? "ready" : target.status,
    lastBattleId: target.lastBattleId || source.lastBattleId,
  });
  if (!merged) return world;
  const nextArmies = armies
    .filter((army) => army.id !== sourceKey)
    .map((army) => (army.id === targetKey ? merged : army));
  if (!Array.isArray(world.armyOccupations) || !world.armyOccupations.length) {
    return { ...world, armies: nextArmies };
  }
  const occupations = normalizeArmyOccupations(world.armyOccupations).map((entry) => (
    entry.armyId === sourceKey ? { ...entry, armyId: merged.id, armyName: merged.name } : entry
  ));
  return { ...world, armies: nextArmies, armyOccupations: occupations };
};

// Disbands one army: it is removed from the world, and any province it occupied
// stays occupied by its country (the occupation keeps no army name). Its men
// return to the country's reserve, which is worked out from the men it has fit
// to fight, its losses and the men its field armies hold (runtime/armyManpower.js).
// Returns the world unchanged when the army is not there.
export const disbandArmy = (world, armyId) => {
  if (!world || typeof world !== "object") return world;
  const id = idText(armyId);
  const armies = normalizeArmies(world.armies);
  if (!id || !armies.some((army) => army.id === id)) return world;
  const nextArmies = armies.filter((army) => army.id !== id);
  if (!Array.isArray(world.armyOccupations) || !world.armyOccupations.length) {
    return { ...world, armies: nextArmies };
  }
  const occupations = normalizeArmyOccupations(world.armyOccupations).map((entry) => (
    entry.armyId === id ? { ...entry, armyId: "", armyName: "" } : entry
  ));
  return { ...world, armies: nextArmies, armyOccupations: occupations };
};

// The army's level mark beside its name on the map.
export const armyLevelMark = (army) => {
  const level = armyLevel(army);
  if (level.key === "elite") return "★★";
  if (level.key === "veteran") return "★";
  if (level.key === "seasoned") return "▴";
  return "";
};

// A message added to the army's talk with its commander.
export const armyWithChatMessage = (army, role, message) => {
  const kept = normalizeArmy(army);
  const said = text(message, 600);
  if (!kept || !said) return kept;
  return normalizeArmy({
    ...kept,
    chat: [...kept.chat, { role: role === "you" ? "you" : "commander", text: said }].slice(-12),
  });
};

// What the army's commander says back when given an order, in plain words for
// its card. A shaken (routed) army answers the same, with a warning first.
export const commanderReply = (orderType, army, context = {}) => {
  const type = text(orderType).toLowerCase();
  const place = text(context.placeName);
  const target = text(context.targetName);
  let line = "";
  if (type === "advance") line = place ? `We march for ${place} at once. The men are ready.` : "We march at once. The men are ready.";
  else if (type === "hold") line = "We hold our ground here. No man falls back.";
  else if (type === "dig") line = "We dig in. Let them come and pay for every yard.";
  else if (type === "retreat") line = "We fall back to keep the army whole.";
  else if (type === "attack") line = `We march on ${target || "the enemy"}. They will not hold.`;
  else if (type === "seize") line = "We will seize the enemy's towns and provinces as we find them. We take no ground that a stronger force can hold against us.";
  else return "";
  if (text(army?.status).toLowerCase() === "routed") line = `The men are shaken, but it will be done. ${line}`;
  return line;
};

// The army after the player gave it an order. Returns the army unchanged when
// the order is unknown or lacks what it needs (a spot to advance to, an enemy
// army to attack). `context`: { lng, lat, placeName, targetArmyId, targetName, date }.
export const setArmyOrder = (army, orderType, context = {}) => {
  const kept = normalizeArmy(army);
  const type = text(orderType).toLowerCase();
  if (!kept || !ARMY_ORDER_TYPES.includes(type)) return kept;
  if (type === "advance") {
    const lng = lngOf(context.lng);
    const lat = latOf(context.lat);
    if (lng === null || lat === null) return kept;
  }
  if (type === "attack" && !idText(context.targetArmyId)) return kept;
  // The arrow on the map points at once to where the army is headed: the chosen
  // spot for an advance, the enemy army's place for an attack. A hold, dig or
  // retreat clears it; the next turn sets the retreat's heading.
  // An advance already on its way, given another spot, takes it as the next
  // waypoint of its road: the first click sets the destination, a second
  // click on the way adds a waypoint.
  const attackLng = lngOf(context.targetLng);
  const attackLat = latOf(context.targetLat);
  const spot = { lng: lngOf(context.lng), lat: latOf(context.lat) };
  const earlier = type === "advance" && kept.order === "advance"
    ? (kept.route.length ? kept.route : kept.orderTarget ? [kept.orderTarget] : [])
    : [];
  const route = type === "advance" ? [...earlier, spot].slice(-12) : [];
  const destination = type === "advance" ? route[route.length - 1] : null;
  const marchTo = type === "advance"
    ? route[0]
    : type === "attack" && attackLng !== null && attackLat !== null
      ? { lng: attackLng, lat: attackLat }
      : null;
  // A routed army stays routed when it is given an order: it rests at its
  // rally point until it is ready again, and the order waits on its card.
  return normalizeArmy({
    ...kept,
    order: type,
    route,
    orderTarget: destination,
    orderTargetArmyId: type === "attack" ? context.targetArmyId : "",
    orderTargetName: type === "attack" ? context.targetName : "",
    orderReply: commanderReply(type, kept, context),
    orderDate: context.date,
    marchTo,
  });
};

// Give an army a standing role, or remove it (""). A role replaces any direct
// order: the general staff takes over from the next day. Garrison holds its
// ground; the other roles leave the army free for the staff to task.
export const setArmyRole = (army, role) => {
  const kept = normalizeArmy(army);
  const next = text(role).toLowerCase();
  if (!kept || (next && !ARMY_ROLES.includes(next))) return kept;
  const routed = kept.status === "routed";
  const garrison = next === "garrison";
  return normalizeArmy({
    ...kept,
    role: next,
    order: garrison ? "hold" : "",
    orderTarget: null,
    orderTargetArmyId: "",
    orderTargetName: "",
    orderReply: next ? (garrison ? "We hold this ground. No man leaves it without orders." : `We take up the role of ${ARMY_ROLE_LABELS[next].toLowerCase()}. The staff will direct us.`) : "",
    orderDate: "",
    route: [],
    marchTo: null,
    marchToName: "",
    status: routed ? "routed" : "ready",
  });
};

// Pick a role on the card: another role replaces it; picking the active role
// resumes it after a direct order, or clears it when it is already in force.
export const toggleArmyRole = (army, role) => {
  const kept = normalizeArmy(army);
  const next = text(role).toLowerCase();
  if (!kept || !ARMY_ROLES.includes(next)) return kept;
  if (kept.role !== next) return setArmyRole(kept, next);
  const overridden = next !== "garrison" && Boolean(kept.order);
  return setArmyRole(kept, overridden ? next : "");
};

// Put an army in an army group, or take it out (""). The group's name is kept
// on every member so a card or roster can show it without the other armies.
export const setArmyGroup = (army, groupId, groupName = "") => {
  const kept = normalizeArmy(army);
  if (!kept) return kept;
  const id = text(groupId, 80);
  return normalizeArmy({ ...kept, groupId: id, groupName: id ? text(groupName, 80) || id : "" });
};

// All armies of one country in one group, in world order.
export const armyGroupMembers = (armies, owner, groupId) => {
  const key = armyOwnerKey(owner);
  const group = text(groupId);
  if (!key || !group) return [];
  return (Array.isArray(armies) ? armies : [])
    .map(normalizeArmy)
    .filter((army) => army && armyOwnerKey(army.owner) === key && army.groupId === group);
};

// The groups a country's armies form now: [{ id, name, count }], in name order.
export const armyGroupsOf = (armies, owner) => {
  const key = armyOwnerKey(owner);
  const groups = new Map();
  for (const raw of Array.isArray(armies) ? armies : []) {
    const army = normalizeArmy(raw);
    if (!army || armyOwnerKey(army.owner) !== key || !army.groupId) continue;
    const entry = groups.get(army.groupId) || { id: army.groupId, name: army.groupName || army.groupId, count: 0 };
    entry.count += 1;
    groups.set(army.groupId, entry);
  }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
};

// A new free group name for a country: "Army Group A", "Army Group B", ...
export const newArmyGroup = (armies, owner) => {
  const key = armyOwnerKey(owner);
  const used = new Set((Array.isArray(armies) ? armies : [])
    .map(normalizeArmy)
    .filter((army) => army && armyOwnerKey(army.owner) === key)
    .map((army) => army.groupId)
    .filter(Boolean));
  let index = 1;
  while (used.has(`group-${index}`)) index += 1;
  const letter = index <= 26 ? String.fromCharCode(64 + index) : String(index);
  return { id: `group-${index}`, name: `Army Group ${letter}` };
};

// Change each listed army of one country and return a new list, or the same
// list when nothing changed.
const changeArmies = (armies, ids, owner, mutate) => {
  const list = Array.isArray(armies) ? armies : [];
  const wanted = new Set((Array.isArray(ids) ? ids : []).map((id) => text(id)).filter(Boolean));
  const key = armyOwnerKey(owner);
  let changed = false;
  const next = list.map((raw) => {
    const army = normalizeArmy(raw);
    if (!army || !wanted.has(army.id) || armyOwnerKey(army.owner) !== key) return raw;
    const updated = mutate(army);
    if (!updated || JSON.stringify(updated) === JSON.stringify(army)) return raw;
    changed = true;
    return updated;
  });
  return changed ? next : list;
};

// Form a group from the given army ids of one country: returns a new army list
// with them sharing the group, or the same list when none match.
export const formArmyGroup = (armies, ids, owner, { groupId = "", name = "" } = {}) => {
  const fresh = newArmyGroup(armies, owner);
  const id = text(groupId, 80) || fresh.id;
  const label = text(name, 80) || fresh.name;
  return changeArmies(armies, ids, owner, (army) => setArmyGroup(army, id, label));
};

// One order to every listed own army: the same setArmyOrder each army would
// get alone, so a group order never touches another country's armies.
export const setArmiesOrder = (armies, ids, owner, orderType, context = {}) => (
  changeArmies(armies, ids, owner, (army) => setArmyOrder(army, orderType, context))
);

// Rough days of march to the army's current destination: the next waypoint of
// an advance, the target of an attack or the last march point. null when the
// army stands still.
export const armyEtaDays = (army) => {
  const kept = normalizeArmy(army);
  if (!kept) return null;
  const target = kept.order === "advance"
    ? (kept.route[0] ?? kept.orderTarget)
    : (kept.order === "attack" || kept.order === "seize" || kept.role) ? kept.marchTo : null;
  if (!target || !Number.isFinite(Number(target.lng)) || !Number.isFinite(Number(target.lat))) return null;
  const km = kmBetweenPoints(kept, target);
  if (!(km > 1)) return 0;
  return Math.max(1, Math.ceil(km / ARMY_MARCH_KM_PER_DAY));
};

// One day of rest: the army gets back ARMY_RECOVER_DAILY_SHARE of its full
// strength in men, toward its authorized strength (or, with none kept, toward
// the men it had before its losses are not known; it never gains past
// authorizedMen). Returns the army with its men back, or unchanged at full
// strength.
export const recoverArmy = (army, days = 1) => {
  const kept = normalizeArmy(army);
  if (!kept) return kept;
  const now = armyMen(kept);
  const target = Math.max(now, kept.authorizedMen || 0);
  if (target <= now) return kept;
  const span = Number(days) > 0 ? Number(days) : 1;
  const add = Math.max(1, Math.min(target - now, Math.round(target * ARMY_RECOVER_DAILY_SHARE * span)));
  let left = add;
  const divisions = kept.divisions.map((division, index) => {
    if (left <= 0) return division;
    const share = index === kept.divisions.length - 1
      ? left
      : Math.min(left, Math.round((add * division.men) / Math.max(1, now)));
    left -= share;
    return { ...division, men: division.men + share };
  });
  if (left > 0 && divisions.length) divisions[0] = { ...divisions[0], men: divisions[0].men + left };
  return normalizeArmy({ ...kept, divisions, authorizedMen: target });
};

// Whether a battle destroys the beaten side's army: no man left, a decisive
// defeat that cost it ARMY_ANNIHILATE_LOSS_SHARE of its men, fewer than
// ARMY_WIPE_MEN_LEAST men (or ARMY_WIPE_SHARE) left, or a routed army caught
// again that loses ARMY_CAUGHT_LOSS_SHARE of its men.
export const battleDestroysArmy = ({ before, after, side, key = "", winnerKey = "", verdictLabel = "" } = {}) => {
  if (!after) return true;
  if (key && key === winnerKey) return false;
  const menBefore = Number(side?.menBefore) || 0;
  const menLost = Number(side?.menLost) || 0;
  const share = menBefore > 0 ? menLost / menBefore : 1;
  const left = armyMen(after);
  if (left < ARMY_WIPE_MEN_LEAST || (menBefore > 0 && left < menBefore * ARMY_WIPE_SHARE)) return true;
  if (verdictLabel === "Decisive victory" && share >= ARMY_ANNIHILATE_LOSS_SHARE) return true;
  if (before?.status === "routed" && share >= ARMY_CAUGHT_LOSS_SHARE) return true;
  return false;
};

// A reinforcing army takes its share of a battle's losses on its own men (its
// own divisions lose them, as applyBattleToArmy does for the armies of the
// record). Returns the army after the losses, null when no man is left.
export const applySharedLossToArmy = (army, share, { routed = false, date = "" } = {}) => {
  const kept = normalizeArmy(army);
  if (!kept) return kept;
  const portion = Math.min(1, Math.max(0, Number(share) || 0));
  const menBefore = armyMen(kept);
  const lost = Math.min(menBefore, Math.max(0, Math.round(menBefore * portion)));
  const divisions = lost > 0 ? divisionsAfterLosses(kept.divisions, divisionLosses(kept.divisions, lost)) : kept.divisions;
  if (!divisions.length) return null;
  const after = divisions.reduce((sum, division) => sum + division.men, 0);
  return normalizeArmy({
    ...kept,
    divisions,
    ...(kept.authorizedMen > menBefore ? {} : { authorizedMen: after }),
    status: routed ? "routed" : (kept.status === "routed" ? kept.status : "ready"),
    ...(routed ? { restDays: 0 } : {}),
    ...(text(date, 40) ? { lastBattleDate: text(date, 40) } : {}),
  });
};

// The army's men, all divisions together.
export const armyMen = (army) => normalizeArmy(army)?.divisions.reduce((sum, division) => sum + division.men, 0) ?? 0;

// Men of each type in one line of words, e.g. "12000 infantry · 3000 cavalry".
export const armyCompositionText = (army) => {
  const summary = armyDivisionSummary(army);
  return ARMY_DIVISION_TYPES.filter((type) => summary[type]).map((type) => `${summary[type].toLocaleString()} ${type}`).join(" · ");
};

// Its strength in a fight, from the rules that decide battles:
//   size       men weighed by their arm (DIVISION_WEIGHT): infantry 1, cavalry
//              1.1, artillery 1.35, armour 1.6, engineers 0.9, support 0.5;
//   quality    the country's military quality: 50 the middle is worth 1, 100
//              is worth 1.25, 0 is worth 0.75;
//   experience the army's battle experience level: Green 1, Elite 1.15;
//   command    the commander's own battle experience: up to 1.25
//              (commanderBonusOf).
export const armyStrength = (army) => {
  const kept = normalizeArmy(army);
  if (!kept) return 0;
  const base = kept.divisions.reduce((sum, division) => sum + division.men * (DIVISION_WEIGHT[division.type] ?? 1), 0);
  return base * (0.75 + kept.quality / 200) * (1 + armyLevel(kept).bonus) * commanderBonusOf(kept);
};

// How far an army has mustered: { men, target, share, complete }.
export const armyMuster = (army) => {
  const kept = normalizeArmy(army);
  const men = kept ? armyMen(kept) : 0;
  const target = Math.max(men, kept?.authorizedMen || 0);
  return { men, target, complete: target <= men, share: target > 0 ? men / target : 1 };
};

// How an army is mustering, for its card: { mustering, men, target, percent, days }.
// days is how many more days of the age's muster pace until it reaches its full
// strength. A full army reports mustering: false and days: 0.
export const armyMusterReport = (army, dailyShare = MUSTER_DAILY_SHARE) => {
  const { men, target, complete } = armyMuster(army);
  if (complete) return { mustering: false, men, target, percent: 100, days: 0 };
  const rate = Number(dailyShare) > 0 ? Number(dailyShare) : MUSTER_DAILY_SHARE;
  const gain = Math.max(1, Math.round(target * rate));
  const days = Math.max(1, Math.ceil((target - men) / gain));
  return { mustering: true, men, target, percent: Math.round((men / target) * 100), days };
};

// One turn of mustering: the army gains men toward its full strength, at
// MUSTER_DAILY_SHARE of that strength a day (or the daily share handed in,
// which AI/armyTurn.js sets by age and by the scenario's Mustering setting),
// and loses none. `days` is the number of days the turn covers. Returns the
// army unchanged when complete.
export const musterArmy = (army, days = 1, dailyShare = MUSTER_DAILY_SHARE) => {
  const kept = normalizeArmy(army);
  if (!kept) return kept;
  const now = armyMen(kept);
  const target = Math.max(now, kept.authorizedMen || 0);
  if (target <= now) {
    return kept.authorizedMen === now ? kept : normalizeArmy({ ...kept, authorizedMen: now });
  }
  const span = Number(days) > 0 ? Number(days) : 1;
  const rate = Number(dailyShare) > 0 ? Number(dailyShare) : MUSTER_DAILY_SHARE;
  const add = Math.max(1, Math.min(target - now, Math.round(target * rate * span)));
  let left = add;
  const divisions = kept.divisions.map((division, index) => {
    if (left <= 0) return division;
    const share = index === kept.divisions.length - 1
      ? left
      : Math.min(left, Math.round((add * division.men) / Math.max(1, now)));
    left -= share;
    return { ...division, men: division.men + share };
  });
  if (left > 0 && divisions.length) {
    divisions[0] = { ...divisions[0], men: divisions[0].men + left };
  }
  return normalizeArmy({ ...kept, divisions, authorizedMen: target });
};

// Men of each type: { infantry: 12000, cavalry: 2000, ... }.
export const armyDivisionSummary = (army) => {
  const kept = normalizeArmy(army);
  const summary = {};
  if (!kept) return summary;
  for (const division of kept.divisions) {
    summary[division.type] = (summary[division.type] ?? 0) + division.men;
  }
  return summary;
};

// ---- battle names ------------------------------------------------------------------------

const BATTLE_ADJECTIVES = Object.freeze([
  "Red", "Black", "Iron", "Golden", "Broken", "Silent", "Burning", "Frozen",
  "Howling", "Pale", "Crimson", "Drowned", "Hollow", "Storm", "Thunder", "Wolf",
]);
const BATTLE_NOUNS = Object.freeze([
  "Field", "Ridge", "Crossing", "Valley", "Ford", "Heights", "Pass", "Marsh",
  "Bridge", "Hollow", "Wood", "Plain", "Creek", "Gate",
]);

// The name of a battle: after the region or place it was fought in (the Battle
// of Waterloo), or, where there is no name to use, "the Battle of the <word>
// <word>" from the lists above. When `takenNames` already holds the place's
// name (a second battle in the same region), the battle gets a random unused
// name from the lists instead. `rng` returns 0..1 (default Math.random).
export const battleNameFor = ({ regionName = "", placeName = "", takenNames = [], rng = Math.random } = {}) => {
  const random = typeof rng === "function" ? rng : Math.random;
  const pick = (list) => list[Math.min(list.length - 1, Math.max(0, Math.floor(random() * list.length)))];
  const taken = new Set((Array.isArray(takenNames) ? takenNames : [])
    .map((value) => text(value).toLowerCase())
    .filter(Boolean));
  const place = text(placeName) || text(regionName);
  if (place && !taken.has(`Battle of ${place}`.toLowerCase())) return `Battle of ${place}`;
  for (let tries = 0; tries < 48; tries += 1) {
    const name = `Battle of the ${pick(BATTLE_ADJECTIVES)} ${pick(BATTLE_NOUNS)}`;
    if (!taken.has(name.toLowerCase())) return name;
  }
  for (const adjective of BATTLE_ADJECTIVES) {
    for (const noun of BATTLE_NOUNS) {
      const name = `Battle of the ${adjective} ${noun}`;
      if (!taken.has(name.toLowerCase())) return name;
    }
  }
  return place ? `Battle of ${place}` : "Battle";
};

// Battles kept in world.armyBattles, each with a name of its own: the first
// battle keeps its name, and any later battle with the same name is given a
// random unused one (a second battle in the same region, or a name from the
// lists drawn twice). `rng` fixes the rolls for a test.
export const dedupeBattleNames = (battles, rng = Math.random) => {
  const rows = Array.isArray(battles) ? battles : [];
  const names = rows.map((battle) => text(battle?.name));
  const used = new Set();
  return rows.map((battle, index) => {
    if (!battle || typeof battle !== "object") return battle;
    const name = text(battle.name) || "Battle";
    const key = name.toLowerCase();
    if (!used.has(key)) {
      used.add(key);
      return battle;
    }
    const fresh = battleNameFor({
      regionName: text(battle?.location?.regionName),
      takenNames: [...used, ...names.slice(index + 1)].filter(Boolean),
      rng,
    });
    used.add(fresh.toLowerCase());
    return { ...battle, name: fresh };
  });
};

// ---- the fighting ------------------------------------------------------------------------

// The share of a side's men a battle costs: the winner loses 8% to 15%, the
// loser 35% to 55%, and a lopsided fight costs the winner a little less and the
// loser a little more.
export const lossShare = (winner, loser, rng = Math.random) => {
  const random = typeof rng === "function" ? rng : Math.random;
  const ratio = loser > 0 ? winner / loser : 10;
  const edge = Math.min(1, Math.max(0, (ratio - 1) / 3));
  const winnerShare = 0.15 - 0.07 * random() - 0.05 * edge;
  const loserShare = 0.35 + 0.15 * random() + 0.05 * edge;
  return {
    winner: Math.min(0.15, Math.max(0.08, winnerShare)),
    loser: Math.min(0.55, Math.max(0.35, loserShare)),
  };
};

// What a battle costs each division of one side, adding up to `menLost` and
// never more than a division has. Losses fall on each type by its weight in
// the fight: the guns and horsemen suffer a little more than the foot.
export const divisionLosses = (divisions, menLost) => {
  const list = normalizeDivisions(divisions);
  const menBefore = list.reduce((sum, division) => sum + division.men, 0);
  const wanted = Math.min(menBefore, Math.max(0, Math.round(Number(menLost) || 0)));
  // Cap each division's loss at its own men, then take the rest off the
  // divisions with men left, in proportion to what they have.
  const shares = list.map((division) => division.men * (DIVISION_WEIGHT[division.type] ?? 1));
  const totalShare = shares.reduce((sum, share) => sum + share, 0) || 1;
  let lost = list.map((division, index) => Math.min(division.men, Math.floor((wanted * shares[index]) / totalShare)));
  let left = wanted - lost.reduce((sum, value) => sum + value, 0);
  const order = list.map((_, index) => index).sort((a, b) => shares[b] - shares[a]);
  // One man at a time off the divisions that still have men, heaviest first:
  // `left` shrinks every pass, so this ends.
  while (left > 0) {
    let moved = false;
    for (const index of order) {
      if (left <= 0) break;
      if (lost[index] < list[index].men) {
        lost[index] += 1;
        left -= 1;
        moved = true;
      }
    }
    if (!moved) break;
  }
  // Anything still over (impossible unless all fractions rounded high) is
  // trimmed from the smallest losses first.
  let over = lost.reduce((sum, value) => sum + value, 0) - wanted;
  while (over > 0) {
    const index = lost.reduce((best, value, at) => (value > lost[best] ? at : best), 0);
    if (lost[index] <= 0) break;
    lost[index] -= 1;
    over -= 1;
  }
  return list.map((division, index) => ({
    id: division.id,
    ...(division.name ? { name: division.name } : {}),
    type: division.type,
    menBefore: division.men,
    menLost: lost[index],
    menAfter: division.men - lost[index],
  }));
};

// The division list after a battle (what survives stays; a division with no men
// left is gone).
const divisionsAfterLosses = (divisions, battleDivisions) =>
  normalizeDivisions(divisions)
    .map((division) => {
      const fought = (battleDivisions ?? []).find((entry) => entry.id === division.id);
      return fought ? { ...division, men: Math.max(0, Math.round(fought.menAfter)) } : division;
    })
    .filter((division) => division.men > 0);

// Fights a battle between two enemy armies.
//
//   attacker, defender   army records (normalizeArmy)
//   regionName, placeName  where it was fought, for the name
//   regionId, lng, lat   where on the map (defaults to the attacker's)
//   date                 the game date, as the game keeps it
//   bonus                { attacker, defender }: multipliers (terrain, a dug-in
//                        defender, a surprise attack); default defender 1.10
//   reinforcements       { attacker, defender }: arrays of nearby friendly army
//                        records that join the battle; each takes the same share
//                        of loss as the side it joined
//   rng                  () => 0..1, default Math.random
//
// Returns the battle record to show on the battle screen and keep in
// world.armyBattles[]. Does not change either army: applyBattleToArmy does.
export const resolveBattle = ({ attacker, defender, regionName = "", placeName = "", regionId = "", lng = null, lat = null, date = "", bonus = {}, ground = {}, takenNames = [], reinforcements = {}, rng = Math.random } = {}) => {
  const random = typeof rng === "function" ? rng : Math.random;
  const a = normalizeArmy(attacker);
  const d = normalizeArmy(defender);
  if (!a || !d || !a.divisions.length || !d.divisions.length) return null;
  const helpersOf = (value) => (Array.isArray(value) ? value.map((entry) => normalizeArmy(entry)).filter((entry) => entry && entry.divisions.length) : []);
  const attackerHelpers = helpersOf(reinforcements?.attacker).slice(0, ARMY_REINFORCEMENTS_MOST);
  const defenderHelpers = helpersOf(reinforcements?.defender).slice(0, ARMY_REINFORCEMENTS_MOST);

  const attackerBonus = Number.isFinite(Number(bonus.attacker)) && Number(bonus.attacker) > 0 ? Number(bonus.attacker) : 1;
  const defenderBonus = Number.isFinite(Number(bonus.defender)) && Number(bonus.defender) > 0 ? Number(bonus.defender) : 1.10;
  // Each side's fighting value: its strength (size, quality, army experience,
  // commander experience), its ground, and a little luck: at most 4% each way,
  // so the rules above, not the dice, decide the fight. A routed army fights
  // weaker (ARMY_ROUTED_PENALTY).
  const roll = () => 0.96 + 0.08 * random();
  const strengthWith = (army, helpers) => (armyStrength(army) + helpers.reduce((sum, entry) => sum + armyStrength(entry), 0))
    * (army.status === "routed" ? 1 - ARMY_ROUTED_PENALTY : 1);
  const attackerPower = strengthWith(a, attackerHelpers) * attackerBonus * roll();
  const defenderPower = strengthWith(d, defenderHelpers) * defenderBonus * roll();
  const attackerWins = attackerPower > defenderPower;
  // An exact tie goes to the defender, as a tie on the field would.
  const winnerKey = attackerWins ? "attacker" : "defender";
  const winnerPower = attackerWins ? attackerPower : defenderPower;
  const loserPower = attackerWins ? defenderPower : attackerPower;
  const rates = lossShare(winnerPower, loserPower, random);
  const shares = attackerWins
    ? { attacker: rates.winner, defender: rates.loser }
    : { attacker: rates.loser, defender: rates.winner };

  const sideOf = (army, key, helpers) => {
    const ownBefore = armyMen(army);
    const ownLost = Math.round(ownBefore * shares[key]);
    const divisions = divisionLosses(army.divisions, ownLost);
    const ownLoss = divisions.reduce((sum, entry) => sum + entry.menLost, 0);
    // Reinforcements lose by the same share of their own men, on their own divisions.
    const joined = helpers.map((other) => {
      const before = armyMen(other);
      const lost = Math.min(before, Math.round(before * shares[key]));
      const rows = divisionLosses(other.divisions, lost);
      const gone = rows.reduce((sum, entry) => sum + entry.menLost, 0);
      return { armyId: other.id, armyName: other.name, country: other.owner, menBefore: before, menLost: gone, menAfter: before - gone, divisions: rows };
    });
    // The side's own figures count the army of the record; the reinforcements
    // keep theirs apart (each joined army takes its share on its own men).
    return {
      key,
      country: army.owner,
      armyId: army.id,
      armyName: army.name,
      commander: army.commander,
      objective: army.objective,
      menBefore: ownBefore,
      menLost: ownLoss,
      menAfter: ownBefore - ownLoss,
      divisions,
      ...(joined.length ? { reinforcements: joined } : {}),
      outcome: key === winnerKey ? "victory" : "defeat",
    };
  };

  const attackerSide = sideOf(a, "attacker", attackerHelpers);
  const defenderSide = sideOf(d, "defender", defenderHelpers);
  const winSide = attackerWins ? attackerSide : defenderSide;
  const loseSide = attackerWins ? defenderSide : attackerSide;
  const verdict = verdictForNumbers({ winnerPower, loserPower, winnerSide: winSide, loserSide: loseSide });
  // Whose ground the battle was fought on: the defender only has "the advantage
  // of fighting on its own ground" when the place is really its own country's.
  const groundOwner = text(ground?.owner, 80);
  const defenderOwnGround = ground?.defenderOwnGround === true;
  const where = {
    lng: lngOf(lng) ?? a.lng,
    lat: latOf(lat) ?? a.lat,
    regionId: text(regionId) || a.regionId || d.regionId,
    regionName: text(regionName) || a.regionName || d.regionName,
    ...(groundOwner ? { owner: groundOwner } : {}),
  };
  const name = battleNameFor({ regionName: where.regionName, placeName, takenNames, rng: random });
  const joinedOf = (side) => (Array.isArray(side?.reinforcements) ? side.reinforcements : []);
  const joinedBefore = [...joinedOf(attackerSide), ...joinedOf(defenderSide)].reduce((sum, entry) => sum + entry.menBefore, 0);
  const totalMenBefore = attackerSide.menBefore + defenderSide.menBefore + joinedBefore;
  const totalMenLost = attackerSide.menLost + defenderSide.menLost
    + [...joinedOf(attackerSide), ...joinedOf(defenderSide)].reduce((sum, entry) => sum + entry.menLost, 0);
  const why = battleReasons({ attacker: a, defender: d, winner: winnerKey, defenderBonus, defenderOwnGround });
  const summary = battleSummaryFor({
    name,
    date: text(date, 40),
    sides: { attacker: attackerSide, defender: defenderSide },
    winner: winnerKey,
    verdict,
    placeName: where.regionName,
    why,
  });

  return {
    version: ARMY_BATTLE_SCREEN_VERSION,
    id: `army-battle-${text(date, 20).replace(/[^A-Za-z0-9]+/g, "") || "day"}-${a.id}-${d.id}`,
    name,
    date: text(date, 40),
    location: where,
    // Where each army stood when the battle began, for the clash animation.
    started: {
      attacker: { lng: a.lng, lat: a.lat },
      defender: { lng: d.lng, lat: d.lat },
    },
    winner: winnerKey,
    sides: {
      attacker: { ...attackerSide, power: Math.round(attackerPower) },
      defender: { ...defenderSide, power: Math.round(defenderPower) },
    },
    totalMenBefore,
    totalMenLost,
    verdict,
    summary,
  };
};

// The army after it fought a battle: its surviving divisions, the battle it was
// in, its experience gained, and its status (routed when it lost, ready when it
// won, destroyed when no man is left). A destroyed army is returned so the
// caller can drop it from the world; normalizeArmy would not keep a list with no
// divisions, so this returns null for one with no men left.
export const applyBattleToArmy = (army, battle, key) => {
  const kept = normalizeArmy(army);
  const side = battle?.sides?.[key];
  if (!kept || !side) return kept;
  const divisions = divisionsAfterLosses(kept.divisions, side.divisions);
  if (!divisions.length) return null;
  const verdict = battle?.verdict;
  const label = side.outcome === "victory"
    ? (verdict?.label || "Victory")
    : (verdict?.loserLabel || "Defeat");
  const before = armyMen(kept);
  const after = divisions.reduce((sum, division) => sum + division.men, 0);
  // An army still mustering keeps its full strength in view; an army that was
  // at full strength does not refill its battle losses by itself.
  const wasMustering = kept.authorizedMen > before;
  return normalizeArmy({
    ...kept,
    divisions,
    ...(wasMustering ? {} : { authorizedMen: after }),
    lastBattleId: battle.id || kept.lastBattleId,
    ...(text(battle?.date, 40) ? { lastBattleDate: text(battle.date, 40) } : {}),
    xp: Math.min(ARMY_XP_MOST, kept.xp + battleExperience(label)),
    // A commander learns from every battle, more from a win.
    commanderXp: Math.min(COMMANDER_XP_MOST, kept.commanderXp + (side.outcome === "victory" ? COMMANDER_XP_WIN : COMMANDER_XP_LOSS)),
    // A winner is ready again; a beaten army is routed and must rest at its
    // rally point (restDays counts from zero again after a new defeat).
    status: side.outcome === "victory" ? "ready" : "routed",
    restDays: 0,
  });
};

// ---- sieges (world.armySieges) ------------------------------------------------------------
// An army that stands within ARMY_SIEGE_KM of an enemy capital or major city
// besieges it (Game/AI/armyTurn.js). A siege record keeps how far the siege has
// gone, 0 to 100. At 100 the city falls. A captured capital record stays in the
// list with `captured: true` so its story and its pull toward peace remain.
export const normalizeArmySiege = (value) => {
  if (!value || typeof value !== "object") return null;
  const city = text(value.city, 120);
  const besieger = text(value.besieger, 80);
  const lng = lngOf(value.lng);
  const lat = latOf(value.lat);
  if (!city || !besieger || lng === null || lat === null) return null;
  const progress = Math.min(100, Math.max(0, Math.round((Number(value.progress) || 0) * 10) / 10));
  const captured = value.captured === true || progress >= 100;
  const armyId = text(value.armyId, 120);
  const armyName = text(value.armyName, 120);
  // Every friendly army pressing this siege, the main besieger first. An old
  // save keeps only the main besieger, so it is made the one-entry list.
  const armies = [];
  const seen = new Set();
  const addArmy = (entryId, entryName) => {
    const id = text(entryId, 120);
    const name = text(entryName, 120);
    if (!id && !name) return;
    const key = id || `name:${name.toLowerCase()}`;
    if (seen.has(key) || armies.length >= 8) return;
    seen.add(key);
    armies.push({ armyId: id, armyName: name });
  };
  addArmy(armyId, armyName);
  for (const entry of Array.isArray(value.armies) ? value.armies : []) {
    if (entry && typeof entry === "object") addArmy(entry.armyId, entry.armyName);
  }
  return {
    id: text(value.id, 160) || `army-siege-${city.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${besieger.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    city,
    lng,
    lat,
    regionId: text(value.regionId, 80),
    regionName: text(value.regionName, 120),
    owner: text(value.owner, 80),
    besieger,
    armyId,
    armyName,
    armies,
    capital: value.capital === true,
    progress: captured ? 100 : progress,
    since: text(value.since, 40),
    lastDate: text(value.lastDate, 40),
    ...(captured ? { captured: true, capturedDate: text(value.capturedDate, 40) || text(value.lastDate, 40) } : {}),
  };
};

export const normalizeArmySieges = (value) => {
  const rows = Array.isArray(value) ? value : [];
  const kept = new Map();
  for (const row of rows) {
    const siege = normalizeArmySiege(row);
    if (siege) kept.set(siege.id, siege);
  }
  // Live sieges first, then captured cities; at most 60 rows kept.
  return [...kept.values()]
    .sort((a, b) => Number(a.captured === true) - Number(b.captured === true))
    .slice(0, 60);
};

const joinWords = (list) => {
  const items = list.filter(Boolean);
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
};

// Deterministic flavour pick: the same battle always reads the same way.
const storyPick = (seed, salt, options) => {
  if (!Array.isArray(options) || !options.length) return "";
  const value = `${seed}|${salt}`;
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return options[(hash >>> 0) % options.length];
};

// Why the battle went to the winner, from the rules that decide battles: more
// fighting men, better-trained troops, a battle-hardened army, a more
// experienced commander, the defending ground, or, when none stands out, the
// decisive moment in a close fight.
export const battleReasons = ({ attacker, defender, winner = "attacker", defenderBonus = 1, defenderOwnGround = false } = {}) => {
  const a = normalizeArmy(attacker);
  const d = normalizeArmy(defender);
  if (!a || !d) return "";
  const armed = (army) => army.divisions.reduce((sum, division) => sum + division.men * (DIVISION_WEIGHT[division.type] ?? 1), 0);
  const sideOf = (army) => ({
    men: armed(army),
    quality: army.quality,
    xp: armyLevel(army).bonus,
    command: commanderBonusOf(army),
  });
  const wonByAttacker = winner !== "defender";
  const winArmy = wonByAttacker ? a : d;
  const loseArmy = wonByAttacker ? d : a;
  const win = sideOf(winArmy);
  const lose = sideOf(loseArmy);
  const reasons = [];
  if (win.men >= lose.men * 1.08) reasons.push("more fighting men in the field");
  if (win.quality >= lose.quality + 6) reasons.push("better-trained troops");
  if (win.xp > lose.xp + 0.01) reasons.push("a battle-hardened army");
  if (win.command > lose.command + 0.02) reasons.push("a more experienced commander");
  if (!wonByAttacker && Number(defenderBonus) >= 1.3) reasons.push("a dug-in line the attacker could not break");
  else if (!wonByAttacker && Number(defenderBonus) > 1 && defenderOwnGround) reasons.push("the advantage of fighting on its own ground");
  if (!reasons.length) reasons.push("seizing the decisive moment in a close fight");
  return `${winArmy.owner} won the day through ${joinWords(reasons)}.`;
};

// How a battle took place, told as a story built from the battle itself: who
// marched on whom, the opening moves of the guns, horse and foot, where the
// line held and where it broke, the moment the fight turned, why the winner
// won, and what it cost. The turns of phrase vary from battle to battle, but
// the same battle always gives the same story. The AI's own account
// (armyAI.js) replaces it in the battle report when it answers.
export function battleSummaryFor({ name = "", date = "", sides = {}, winner = "", verdict = {}, placeName = "", why = "" } = {}) {
  const attacker = sides?.attacker;
  const defender = sides?.defender;
  if (!attacker || !defender) return "";
  const wonByAttacker = winner !== "defender";
  const win = wonByAttacker ? attacker : defender;
  const lose = wonByAttacker ? defender : attacker;
  const where = text(placeName, 120) || text(name, 120).replace(/^Battle of (the )?/i, "");
  const day = text(date, 40);
  const seed = `${name}|${date}|${attacker.armyId || attacker.armyName}|${defender.armyId || defender.armyName}`;
  const men = (value) => Math.max(0, Math.round(Number(value) || 0)).toLocaleString("en-US");
  const pct = (lost, before) => (before > 0 ? Math.round((lost / before) * 100) : 0);
  const named = (side) => `${side.armyName} of ${side.country}${text(side.commander) ? ` under ${text(side.commander, 80)}` : ""}`;
  const hasArm = (side, type) => (Array.isArray(side.divisions) ? side.divisions : []).some((division) => division?.type === type && (Number(division.menBefore) || 0) > 0);
  const worstOf = (side) => {
    const rows = (Array.isArray(side.divisions) ? [...side.divisions] : [])
      .filter((division) => (Number(division.menLost) || 0) > 0)
      .sort((x, y) => (Number(y.menLost) || 0) - (Number(x.menLost) || 0));
    return rows[0] ?? null;
  };
  const whereWords = where ? ` at ${where}` : "";
  const dayWords = day ? ` on ${day}` : "";

  // 1. The opening: who moved on whom.
  const opening = storyPick(seed, "open", [
    `${named(attacker)} marched on ${named(defender)}${whereWords}${dayWords}.`,
    `${named(attacker)} fell upon ${named(defender)}${whereWords}${dayWords}.`,
    `${named(attacker)} brought ${named(defender)} to battle${whereWords}${dayWords}.`,
  ]);

  // 2. The first moves: the arms the attacker brought to bear.
  const moves = [];
  if (hasArm(attacker, "artillery")) {
    moves.push(storyPick(seed, "guns", [
      `Its guns opened first, and the shot fell on ${defender.country}'s line before the foot went forward.`,
      `An opening barrage from ${attacker.country}'s batteries tore gaps in the defence.`,
      `The artillery thundered first to shake ${defender.armyName} before the advance.`,
    ]));
  }
  if (hasArm(attacker, "cavalry")) {
    moves.push(storyPick(seed, "horse", [
      `${attacker.country}'s cavalry swept wide to turn the flank.`,
      `Horse charged the enemy's wing to break its formation.`,
      `A charge of horse went in on the flank while the foot held the centre.`,
    ]));
  }
  if (hasArm(attacker, "infantry")) {
    moves.push(storyPick(seed, "foot", [
      `Then the infantry went in, line against line.`,
      `The foot pressed forward in close order.`,
      `The main body of foot closed on ${defender.armyName}.`,
    ]));
  }
  if (!moves.length) moves.push(`${attacker.country}'s men closed on the enemy line and the fight began in earnest.`);
  const openingText = `${opening} ${moves.slice(0, 3).join(" ")}`.trim();

  // 3. The hardest fighting: where the losses fell.
  const winWorst = worstOf(win);
  const loseWorst = worstOf(lose);
  const bothWorst = winWorst && loseWorst
    ? `The heaviest fighting fell on ${lose.country}'s ${loseWorst.type} (${men(loseWorst.menLost)} men lost) and ${win.country}'s ${winWorst.type} (${men(winWorst.menLost)} lost).`
    : loseWorst
      ? `${lose.country}'s ${loseWorst.type} took the heaviest blows, losing ${men(loseWorst.menLost)} men.`
      : winWorst
        ? `${win.country}'s ${winWorst.type} paid the highest price, losing ${men(winWorst.menLost)} men.`
        : "";
  const grind = storyPick(seed, "grind", [
    bothWorst,
    loseWorst
      ? `For a long time ${lose.country}'s ${loseWorst.type} stood against the attack; ${lose.country} lost ${men(loseWorst.menLost)} men there${winWorst ? `, ${win.country} ${men(winWorst.menLost)}` : ""}.`
      : "",
    winWorst
      ? `The fight cost ${win.country}'s ${winWorst.type} ${men(winWorst.menLost)} men${loseWorst ? `, and ${lose.country}'s ${loseWorst.type} ${men(loseWorst.menLost)}` : ""}.`
      : "",
  ]);

  // 4. The moment it turned, from the verdict.
  const label = text(verdict?.label, 40) || "Victory";
  const turningOptions = {
    "Decisive victory": [
      `The line of ${lose.country} buckled and then broke, and the army came apart.`,
      `Under the pressure the enemy centre gave way, and the men of ${lose.country} broke and ran.`,
      `The defence cracked open; ${lose.armyName} lost its order and was driven from the field.`,
    ],
    Victory: [
      `The issue hung in the balance until ${win.country}'s men pressed home, and the enemy began to give ground.`,
      `Step by step ${win.armyName} forced the line back until ${lose.country}'s men had enough and fell back.`,
      `${lose.country} held for a long time, then its line thinned, and it gave way before ${win.armyName}.`,
    ],
    "Pyrrhic victory": [
      `${win.armyName} kept the field, but the fight had bled it white.`,
      `The enemy was beaten back at last, yet the cost to ${win.country} was terrible.`,
      `The line held and the field was won, but ${win.country}'s army was shattered in the winning.`,
    ],
    Stalemate: [
      `Both lines reeled, and neither side had the strength left to break the other.`,
      `The fight wore on until both armies were spent, and the field lay still between them.`,
      `Neither commander could force a decision; both armies stood and bled.`,
    ],
  };
  const turning = storyPick(seed, `turn-${label}`, turningOptions[label] || turningOptions.Victory);

  // 5. Why the winner won, and what it cost.
  const reason = text(why, 260);
  const cost = `${win.country} lost ${men(win.menLost)} men (${pct(win.menLost, win.menBefore)}%) and ${lose.country} lost ${men(lose.menLost)} (${pct(lose.menLost, lose.menBefore)}%)${label === "Decisive victory" ? ", and the beaten army scattered" : label === "Stalemate" ? "" : ", and the beaten army fell back"}.`;

  return [openingText, grind, turning, reason, cost].filter(Boolean).join(" ").trim().replace(/\s+/g, " ");
}

// The description of a battle's timeline event, from its own record: who beat
// whom, the verdict for both sides, the story and the joined armies. `tail`
// carries the lines after the story (routed, destroyed, occupation), so a
// saved event whose battle verdict was corrected is rebuilt to match it.
export const armyBattleEventDescription = (battle, tail = "") => {
  const sides = battle?.sides || {};
  const attacker = sides.attacker;
  const defender = sides.defender;
  if (!attacker || !defender) return "";
  const attackerWon = battle?.winner !== "defender";
  const winner = attackerWon ? attacker : defender;
  const loser = attackerWon ? defender : attacker;
  const placeName = text(battle?.location?.regionName, 120);
  const verdict = text(battle?.verdict?.label, 40);
  const loserVerdict = text(battle?.verdict?.loserLabel, 40);
  const summary = text(battle?.summary, 1400);
  const opening = `The ${winner.armyName} of ${winner.country} beat the ${loser.armyName} of ${loser.country}${placeName ? ` at ${placeName}` : ""}.`;
  const outcome = verdict
    ? ` ${winner.country} won a ${verdict.toLowerCase()}${loserVerdict ? `, and ${loser.country} suffered a ${loserVerdict.toLowerCase()}` : ""}.`
    : "";
  const story = summary ? ` ${summary}` : ` ${winner.country} lost ${winner.menLost} men and ${loser.country} lost ${loser.menLost}.`;
  const joined = [...(attacker.reinforcements ?? []), ...(defender.reinforcements ?? [])]
    .map((entry) => `${entry.armyName} of ${entry.country}`)
    .filter(Boolean);
  const joinedLine = joined.length ? ` Reinforcements joined the battle: ${joined.join(", ")}.` : "";
  const extra = text(tail, 600);
  return `${opening}${joinedLine}${outcome}${story}${extra ? ` ${extra}` : ""}`;
};

// The beaten side's label that matches the winner's verdict.
const loserLabelFor = (label) => (label === "Decisive victory" ? "Decisive defeat" : label === "Stalemate" ? "Stalemate" : "Defeat");

// A battle's end read from its numbers alone, for when no AI has given one
// (or as the first answer before the AI's own comes in): { label, loserLabel,
// line, by: "numbers" }. The label is from the winner's side.
export const verdictForNumbers = ({ winnerPower, loserPower, winnerSide, loserSide } = {}) => {
  const ratio = Number(loserPower) > 0 ? Number(winnerPower) / Number(loserPower) : 10;
  const winnerShare = winnerSide?.menBefore > 0 ? winnerSide.menLost / winnerSide.menBefore : 0;
  const loserShare = loserSide?.menBefore > 0 ? loserSide.menLost / loserSide.menBefore : 0;
  // A Pyrrhic victory is a win that badly hurt the winner's own army: it lost
  // at least 25% of its men, or lost at least as many men in number as the
  // beaten side AND at least 15% of its own. A huge army that loses more men
  // in number than a tiny beaten army, but only a small share of its own men
  // (16% or less), has won a clear or decisive victory, not a Pyrrhic one.
  const winnerLost = Number(winnerSide?.menLost) || 0;
  const loserLost = Number(loserSide?.menLost) || 0;
  const costly = (loserLost > 0 && winnerLost >= loserLost && winnerShare >= 0.15) || winnerShare >= 0.25;
  let label = "Victory";
  // A Stalemate needs a near-even fight on both counts: near-even battle
  // power AND losses that are close. A beaten side that lost far more of its
  // men than the winner gave way, so the fight is a win, not a draw.
  if (ratio <= 1.12 && loserShare > 0.2 && loserShare <= winnerShare + 0.12) label = "Stalemate";
  else if (costly) label = "Pyrrhic victory";
  else if (ratio >= 1.55 && winnerShare <= 0.16) label = "Decisive victory";
  const loserLabel = loserLabelFor(label);
  const lines = {
    "Decisive victory": "The enemy line broke. The field and the dead are ours.",
    "Victory": "The field is ours. The enemy fell back.",
    "Pyrrhic victory": "We hold the field, but the army is badly hurt.",
    "Stalemate": "Both sides stood and bled, and neither gave way.",
    "Defeat": "We lost the field and fell back to reform.",
    "Decisive defeat": "The army was broken and driven from the field.",
  };
  return { label, loserLabel, line: lines[label], by: "numbers" };
};

// A side's battle power as the battle records it. An old saved battle may have
// lost its power fields: the men of its divisions, weighed by their arm, stand
// in for it, so the numbers still tell the real margin and never a false tie.
const sideBattlePower = (side) => {
  const given = Number(side?.power);
  if (Number.isFinite(given) && given > 0) return given;
  const weighted = (Array.isArray(side?.divisions) ? side.divisions : [])
    .reduce((sum, division) => sum + (Number(division?.menBefore) || 0) * (DIVISION_WEIGHT[division?.type] ?? 1), 0);
  return Math.max(1, weighted || Number(side?.menBefore) || 1);
};

// The verdict a battle's own numbers give it, using its power or, for an old
// save, the strength of its sides' divisions.
const numericVerdictForBattle = (battle) => {
  const sides = battle?.sides || {};
  const winnerKey = battle?.winner === "defender" ? "defender" : "attacker";
  const loserKey = winnerKey === "attacker" ? "defender" : "attacker";
  return verdictForNumbers({
    winnerPower: sideBattlePower(sides[winnerKey]),
    loserPower: sideBattlePower(sides[loserKey]),
    winnerSide: sides[winnerKey],
    loserSide: sides[loserKey],
  });
};

// The story must not claim a result the verdict does not give (it cannot say a
// victory was decisive when the verdict is Victory, or call a win Pyrrhic when
// it is not).
const summaryContradicts = (label, summary) => {
  const story = text(summary);
  if (!story) return false;
  if (label !== "Decisive victory" && /\bdecisive(ly)?\b/i.test(story)) return true;
  if (label !== "Pyrrhic victory" && /\bpyrrhic\b/i.test(story)) return true;
  if (label !== "Stalemate" && /\bstalemate\b/i.test(story)) return true;
  return false;
};

const verdictStoryFor = (battle, verdict) => battleSummaryFor({
  name: text(battle?.name, 120),
  date: text(battle?.date, 40),
  sides: battle?.sides,
  winner: battle?.winner,
  verdict,
  placeName: text(battle?.location?.regionName, 120),
});

// The label of a battle's verdict, kept true to its numbers. The AI may word a
// plain win, but it may not call a costly win decisive (or a plain or
// overwhelming win Pyrrhic): a winner that lost 25% of its own men, or lost
// as many men as the loser and at least 15% of its own, gets Pyrrhic victory;
// a Decisive victory needs the numbers' margin; a Stalemate stands only where
// the numbers give one.
const consistentVerdictLabel = (battle, label = "") => {
  const sides = battle?.sides;
  const a = sides?.attacker;
  const d = sides?.defender;
  if (!a || !d) return text(label) || "Victory";
  const numeric = numericVerdictForBattle(battle);
  const chosen = text(label);
  if (numeric.label === "Pyrrhic victory") return "Pyrrhic victory";
  if (numeric.label === "Stalemate") return "Stalemate";
  // A Pyrrhic or Stalemate label never stands when the numbers give a clear
  // win: the numbers' label is used instead.
  if (chosen === "Pyrrhic victory" || chosen === "Stalemate") return numeric.label === "Decisive victory" ? "Decisive victory" : "Victory";
  if (!["Decisive victory", "Victory"].includes(chosen)) return numeric.label === "Decisive victory" ? "Decisive victory" : "Victory";
  if (chosen === "Decisive victory" && numeric.label !== "Decisive victory") return "Victory";
  return chosen;
};

// A battle with a verdict given to it (by the AI, or by its numbers), kept true
// to the battle's own losses and ground: the label is checked against the
// numbers (consistentVerdictLabel), the loser's side gets its matching label,
// and when a label had to be changed the numbers' own line is used. The
// battle's summary is replaced by the given one when there is one.
export const applyBattleVerdict = (battle, verdict = {}) => {
  if (!battle || typeof battle !== "object" || !verdict || typeof verdict !== "object") return battle;
  const sides = battle.sides || {};
  const numeric = numericVerdictForBattle(battle);
  const asked = text(verdict.label);
  const label = consistentVerdictLabel(battle, asked);
  const loserLabel = loserLabelFor(label);
  const changed = label !== asked;
  const line = changed ? numeric.line : (text(verdict.line, 240) || numeric.line);
  const next = { label, loserLabel, line, by: verdict.by === "numbers" ? "numbers" : "ai" };
  const askedSummary = text(verdict.summary, 1200);
  // When the label had to be changed, or the story tells a different result
  // than the verdict, the story is rebuilt from the battle's numbers so the
  // card, the battle report and the timeline event all say the same thing.
  const story = changed || summaryContradicts(label, askedSummary)
    ? verdictStoryFor(battle, next)
    : askedSummary;
  return {
    ...battle,
    ...(story ? { summary: story } : {}),
    verdict: next,
  };
};

// A battle's verdict as the world keeps it, or null for none.
const normalizeVerdict = (value) => {
  if (!value || typeof value !== "object") return null;
  const label = text(value.label);
  if (!VERDICT_SET.has(label) || label === "Defeat" || label === "Decisive defeat") return null;
  const loserLabel = VERDICT_SET.has(text(value.loserLabel)) && ["Defeat", "Decisive defeat", "Stalemate"].includes(text(value.loserLabel))
    ? text(value.loserLabel)
    : loserLabelFor(label);
  return { label, loserLabel, line: text(value.line, 240), by: value.by === "ai" ? "ai" : "numbers" };
};

// The occupied provinces of the "army" war style: a region held by the winner
// of a battle there, not owned for good. `normalizeArmyOccupations` keeps them.
export const normalizeArmyOccupations = (value) => {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const out = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const regionId = text(entry.regionId, 120);
    const occupier = text(entry.occupier);
    const previousOwner = text(entry.previousOwner);
    if (!regionId || !occupier || !previousOwner || seen.has(regionId)) continue;
    seen.add(regionId);
    out.push({
      regionId,
      regionName: text(entry.regionName, 120),
      occupier,
      previousOwner,
      armyId: idText(entry.armyId),
      armyName: text(entry.armyName, 120),
      since: text(entry.since, 40),
      lng: lngOf(entry.lng),
      lat: latOf(entry.lat),
    });
  }
  return out;
};

// The battles kept in world.armyBattles: the newest MAX_ARMY_BATTLES, in the
// order they were fought. Shape-checked only — the game wrote them.
const normalizeBattleDivision = (value) => {
  if (!value || typeof value !== "object") return null;
  const type = text(value.type).toLowerCase();
  if (!ARMY_DIVISION_TYPES.includes(type)) return null;
  const menBefore = menOf(value.menBefore);
  const menLost = Math.min(menBefore, Math.max(0, Math.round(Number(value.menLost) || 0)));
  return {
    id: idText(value.id) || `${type}-1`,
    ...(text(value.name) ? { name: text(value.name) } : {}),
    type,
    menBefore,
    menLost,
    menAfter: Math.max(0, menBefore - menLost),
  };
};

// A { lng, lat } place, or null when it is not one.
const pointOf = (value) => {
  const lng = lngOf(value?.lng);
  const lat = latOf(value?.lat);
  return lng !== null && lat !== null ? { lng, lat } : null;
};

// One friendly army that joined a battle as a reinforcement: its own men and
// losses, kept apart from the side's main army.
const normalizeBattleReinforcement = (value) => {
  if (!value || typeof value !== "object") return null;
  const armyId = idText(value.armyId);
  const armyName = text(value.armyName);
  if (!armyId && !armyName) return null;
  const divisions = Array.isArray(value.divisions) ? value.divisions.map(normalizeBattleDivision).filter(Boolean) : [];
  const menBefore = menOf(value.menBefore);
  const menLost = Math.min(menBefore, Math.max(0, Math.round(Number(value.menLost) || 0)));
  return {
    armyId,
    armyName,
    country: text(value.country),
    menBefore,
    menLost,
    menAfter: Math.max(0, menBefore - menLost),
    ...(divisions.length ? { divisions } : {}),
  };
};

const normalizeBattleSide = (value, key) => {
  if (!value || typeof value !== "object") return null;
  const divisions = Array.isArray(value.divisions) ? value.divisions.map(normalizeBattleDivision).filter(Boolean) : [];
  const reinforcements = Array.isArray(value.reinforcements)
    ? value.reinforcements.map(normalizeBattleReinforcement).filter(Boolean).slice(0, ARMY_REINFORCEMENTS_MOST)
    : [];
  const power = Math.max(0, Math.round(Number(value.power) || 0));
  return {
    key,
    country: text(value.country),
    armyId: idText(value.armyId),
    armyName: text(value.armyName),
    commander: text(value.commander, 80),
    objective: text(value.objective, 160),
    menBefore: menOf(value.menBefore),
    menLost: Math.max(0, Math.round(Number(value.menLost) || 0)),
    menAfter: menOf(value.menAfter),
    // Battle power decides the verdict's margin; without it a saved battle
    // would read as an even fight (sideBattlePower falls back to its men).
    ...(power > 0 ? { power } : {}),
    divisions,
    // Nearby friendly armies that joined the fight, for the report and timeline.
    ...(reinforcements.length ? { reinforcements } : {}),
    outcome: value.outcome === "victory" ? "victory" : "defeat",
  };
};

export const normalizeArmyBattles = (value) => {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const id = idText(entry.id);
    const attacker = normalizeBattleSide(entry.sides?.attacker, "attacker");
    const defender = normalizeBattleSide(entry.sides?.defender, "defender");
    if (!id || !attacker || !defender) continue;
    const winner = entry.winner === "attacker" && attacker.outcome === "victory"
      ? "attacker"
      : entry.winner === "defender" && defender.outcome === "victory"
        ? "defender"
        : attacker.outcome === "victory" ? "attacker" : "defender";
    const startedAttacker = pointOf(entry.started?.attacker);
    const startedDefender = pointOf(entry.started?.defender);
    const built = {
      version: ARMY_BATTLE_SCREEN_VERSION,
      id,
      name: text(entry.name) || "A battle",
      date: text(entry.date, 40),
      ...(startedAttacker && startedDefender ? { started: { attacker: startedAttacker, defender: startedDefender } } : {}),
      winner,
      location: {
        lng: lngOf(entry.location?.lng),
        lat: latOf(entry.location?.lat),
        regionId: text(entry.location?.regionId, 120),
        regionName: text(entry.location?.regionName, 120),
        ...(text(entry.location?.owner, 80) ? { owner: text(entry.location?.owner, 80) } : {}),
      },
      sides: { attacker, defender },
      totalMenBefore: attacker.menBefore + defender.menBefore
        + [...(attacker.reinforcements ?? []), ...(defender.reinforcements ?? [])].reduce((sum, row) => sum + row.menBefore, 0),
      totalMenLost: attacker.menLost + defender.menLost
        + [...(attacker.reinforcements ?? []), ...(defender.reinforcements ?? [])].reduce((sum, row) => sum + row.menLost, 0),
      summary: text(entry.summary, 1200),
    };
    // A saved battle's verdict is kept true to its numbers (an old AI verdict
    // could be a false Stalemate after its power fields were lost), and when
    // the label changes or the story tells another result, the story is built
    // again from the battle's own numbers so card and timeline agree.
    const stored = normalizeVerdict(entry.verdict);
    const numeric = numericVerdictForBattle(built);
    const fixedLabel = consistentVerdictLabel(built, stored?.label || numeric.label);
    const verdict = !stored || fixedLabel !== stored.label
      ? { ...numeric, label: fixedLabel, loserLabel: loserLabelFor(fixedLabel), by: "numbers" }
      : stored;
    if (!stored || fixedLabel !== stored.label || summaryContradicts(verdict.label, built.summary)) {
      built.summary = verdictStoryFor(built, verdict);
    }
    built.verdict = verdict;
    out.push(built);
  }
  return out.slice(-MAX_ARMY_BATTLES);
};

