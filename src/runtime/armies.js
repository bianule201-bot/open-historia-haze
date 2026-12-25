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
export const ARMY_ORDER_TYPES = Object.freeze(["advance", "hold", "retreat", "dig", "attack"]);
export const ORDER_LABELS = Object.freeze({ advance: "Advance", hold: "Hold position", retreat: "Retreat", dig: "Dig in", attack: "Attack" });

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
  const order = ARMY_ORDER_TYPES.includes(orderText) ? orderText : "";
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
    orderReply: text(value.orderReply, 240),
    orderDate: text(value.orderDate, 40),
    // Where the army is marching this turn, for the arrow on the map; for a
    // routed army, the name of the place it falls back to.
    marchTo: marchLng !== null && marchLat !== null ? { lng: marchLng, lat: marchLat } : null,
    marchToName: text(value.marchToName, 120),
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
    let number = list.length + 1;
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
    orderReply: input.orderReply,
    orderDate: input.orderDate,
    marchTo: input.marchTo,
    lastBattleId: input.lastBattleId,
    xp: input.xp,
    commanderXp: input.commanderXp,
    authorizedMen: input.authorizedMen,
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
// stays occupied by its country (the occupation keeps no army name). Returns the
// world unchanged when the army is not there.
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
  const attackLng = lngOf(context.targetLng);
  const attackLat = latOf(context.targetLat);
  const marchTo = type === "advance"
    ? { lng: lngOf(context.lng), lat: latOf(context.lat) }
    : type === "attack" && attackLng !== null && attackLat !== null
      ? { lng: attackLng, lat: attackLat }
      : null;
  return normalizeArmy({
    ...kept,
    order: type,
    orderTarget: type === "advance" ? { lng: lngOf(context.lng), lat: latOf(context.lat) } : null,
    orderTargetArmyId: type === "attack" ? context.targetArmyId : "",
    orderTargetName: type === "attack" ? context.targetName : "",
    orderReply: commanderReply(type, kept, context),
    orderDate: context.date,
    marchTo,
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

// One turn of mustering: the army gains men toward its full strength, at
// MUSTER_DAILY_SHARE of that strength a day, and loses none. `days` is the
// number of days the turn covers. Returns the army unchanged when complete.
export const musterArmy = (army, days = 1) => {
  const kept = normalizeArmy(army);
  if (!kept) return kept;
  const now = armyMen(kept);
  const target = Math.max(now, kept.authorizedMen || 0);
  if (target <= now) {
    return kept.authorizedMen === now ? kept : normalizeArmy({ ...kept, authorizedMen: now });
  }
  const span = Number(days) > 0 ? Number(days) : 1;
  const add = Math.max(1, Math.min(target - now, Math.round(target * MUSTER_DAILY_SHARE * span)));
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

// The share of a side's men a battle costs: the winner loses less, the loser
// more, and a lopsided fight costs the weaker side more still. Kept between
// 5% and 55% so a battle never leaves both sides whole nor wipes one out.
export const lossShare = (winner, loser, rng = Math.random) => {
  const random = typeof rng === "function" ? rng : Math.random;
  const ratio = loser > 0 ? winner / loser : 10;
  const edge = Math.min(1, Math.max(0, (ratio - 1) / 3));
  const winnerShare = 0.10 + 0.05 * random() - 0.04 * edge;
  const loserShare = 0.42 - 0.07 * random() + 0.10 * edge;
  return {
    winner: Math.min(0.55, Math.max(0.05, winnerShare)),
    loser: Math.min(0.55, Math.max(0.15, loserShare)),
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
//                        defender, a surprise attack); default defender 1.15
//   rng                  () => 0..1, default Math.random
//
// Returns the battle record to show on the battle screen and keep in
// world.armyBattles[]. Does not change either army: applyBattleToArmy does.
export const resolveBattle = ({ attacker, defender, regionName = "", placeName = "", regionId = "", lng = null, lat = null, date = "", bonus = {}, ground = {}, takenNames = [], rng = Math.random } = {}) => {
  const random = typeof rng === "function" ? rng : Math.random;
  const a = normalizeArmy(attacker);
  const d = normalizeArmy(defender);
  if (!a || !d || !a.divisions.length || !d.divisions.length) return null;

  const attackerBonus = Number.isFinite(Number(bonus.attacker)) && Number(bonus.attacker) > 0 ? Number(bonus.attacker) : 1;
  const defenderBonus = Number.isFinite(Number(bonus.defender)) && Number(bonus.defender) > 0 ? Number(bonus.defender) : 1.15;
  // Each side's fighting value: its strength (size, quality, army experience,
  // commander experience), its ground, and a little luck: at most 4% each way,
  // so the rules above, not the dice, decide the fight.
  const roll = () => 0.96 + 0.08 * random();
  const attackerPower = armyStrength(a) * attackerBonus * roll();
  const defenderPower = armyStrength(d) * defenderBonus * roll();
  const attackerWins = attackerPower > defenderPower;
  // An exact tie goes to the defender, as a tie on the field would.
  const winnerKey = attackerWins ? "attacker" : "defender";
  const winnerPower = attackerWins ? attackerPower : defenderPower;
  const loserPower = attackerWins ? defenderPower : attackerPower;
  const rates = lossShare(winnerPower, loserPower, random);
  const shares = attackerWins
    ? { attacker: rates.winner, defender: rates.loser }
    : { attacker: rates.loser, defender: rates.winner };

  const sideOf = (army, key) => {
    const menBefore = armyMen(army);
    const menLost = Math.round(menBefore * shares[key]);
    const divisions = divisionLosses(army.divisions, menLost);
    const lost = divisions.reduce((sum, entry) => sum + entry.menLost, 0);
    return {
      key,
      country: army.owner,
      armyId: army.id,
      armyName: army.name,
      commander: army.commander,
      objective: army.objective,
      menBefore,
      menLost: lost,
      menAfter: menBefore - lost,
      divisions,
      outcome: key === winnerKey ? "victory" : "defeat",
    };
  };

  const attackerSide = sideOf(a, "attacker");
  const defenderSide = sideOf(d, "defender");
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
  const totalMenLost = attackerSide.menLost + defenderSide.menLost;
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
    totalMenBefore: attackerSide.menBefore + defenderSide.menBefore,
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
    xp: Math.min(ARMY_XP_MOST, kept.xp + battleExperience(label)),
    // A commander learns from every battle, more from a win.
    commanderXp: Math.min(COMMANDER_XP_MOST, kept.commanderXp + (side.outcome === "victory" ? COMMANDER_XP_WIN : COMMANDER_XP_LOSS)),
    status: side.outcome === "victory" ? "ready" : "routed",
  });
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
  if (ratio <= 1.12 && loserShare > 0.2) label = "Stalemate";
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

const normalizeBattleSide = (value, key) => {
  if (!value || typeof value !== "object") return null;
  const divisions = Array.isArray(value.divisions) ? value.divisions.map(normalizeBattleDivision).filter(Boolean) : [];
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
      totalMenBefore: attacker.menBefore + defender.menBefore,
      totalMenLost: attacker.menLost + defender.menLost,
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

