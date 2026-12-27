/*! Open Historia — what the advisor knows of the named armies © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The "army" war style fights wars with named armies on the map (runtime/armies.js,
// AI/armyTurn.js): each one stands for a real force of the country, marches each
// turn, fights when it meets an enemy army, and occupies the ground it wins
// until peace. The advisor was told of units and fronts only, so it did not
// know the armies or the system at all. This gives the advisor, as the
// government's general staff would have it:
//
//   the system      what the named armies are and how they march, fight and
//                   hold ground
//   our armies      each army of the player's country: name, men, experience,
//                   commander, place, order, goal and divisions
//   other armies    every other named army on the map, a line each
//   occupations     the provinces held by a battle's winner until peace
//   recent battles  the last battles: winner, losses and the verdict
//
// "" in every other war style. Names only: no id is shown. Pure, loads in Node.

import {
  ORDER_LABELS,
  armyCompositionText,
  armyLevel,
  armyMen,
  normalizeArmies,
  normalizeArmyBattles,
  normalizeArmyOccupations,
  normalizeArmySieges,
} from "../../runtime/armies.js";
import { warfareOf } from "../../runtime/warSettings.js";

export const ADVISOR_ARMIES_HEADING = "[Our Armies]";
const ADVISOR_ARMIES_MAX = 7000;
const ADVISOR_ARMIES_OTHER_MOST = 18;
const ADVISOR_BATTLES_MOST = 6;

const ADVISOR_ARMIES_RULE = "This world's wars are fought by named armies. Each army (its name, its men and their experience: Green, Seasoned, Veteran or Elite) stands on the map and is moved and fought by the game every turn: it marches toward the enemy, follows its order (advance, hold, dig in, retreat, attack) or follows the waypoints of its advance, and the turn is followed day by day, so a marching army can cut off or catch an enemy. Two enemy armies that come within reach fight a battle; nearby friendly armies of either side join in (at most three a side) and take the same share of loss, and an army that is wiped out or loses decisively as the beaten side is destroyed. The winner occupies the loser's province until peace, when the occupier keeps it. An army that loses a battle is routed: it falls back to its rally point in its own country or an ally's, does not fight or take ground while routed, can be caught and beaten again by an enemy army on the march, rests there for 14 days and recovers its men before it is ready again. An army that stands within reach of an enemy capital or a major city besieges it; the siege grows day by day, guns of the age speed it, a relieving army breaks it, and a city at 100% falls, its province passing to the besieger. A captured capital pushes its country hard toward peace. You know all of this and speak of these armies by name whenever the conversation turns to the war, the fighting, the ground taken or what to do next: say where each army stands, how strong and how experienced it is, what it is ordered to do, what the last battles cost, what is occupied and how each siege goes. Never say you do not know the armies, and never contradict these figures. A player who owns an army changes its orders from the army's card on the map.";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => clean(value).toLowerCase();
const list = (value) => (Array.isArray(value) ? value : []);

const armyLine = (army) => {
  const level = armyLevel(army).name;
  const status = army.status === "routed" ? `, routed (falling back to regroup${clean(army.marchToName) ? ` toward ${clean(army.marchToName)}` : ""}, cannot fight or take ground)` : army.status === "marching" ? ", marching" : "";
  const where = clean(army.regionName) || "in the field";
  const commander = clean(army.commander) ? `, commander ${clean(army.commander)}` : "";
  const order = ORDER_LABELS[army.order] ? `, order: ${ORDER_LABELS[army.order]}` : ", no order (seeks the enemy)";
  const composition = armyCompositionText(army);
  const goal = clean(army.objective) ? `; goal: ${clean(army.objective)}` : "";
  return `- ${army.name}: ${armyMen(army)} men, ${level}${status}, at ${where}${commander}${order}${composition ? `; divisions: ${composition}` : ""}${goal}`;
};

// The block. `player` is the government's country; `date` the game's date, for
// the heading's "as of".
export const describeArmiesForAdvisor = ({ world = {}, player = "", date = "", max = ADVISOR_ARMIES_MAX } = {}) => {
  if (warfareOf(world, date) !== "army") return "";
  const me = clean(player);
  const armies = normalizeArmies(world?.armies).filter((army) => armyMen(army) > 0);
  const battles = normalizeArmyBattles(world?.armyBattles);
  const occupations = normalizeArmyOccupations(world?.armyOccupations);
  const lines = [`${ADVISOR_ARMIES_HEADING}${me ? ` — ${me}` : ""}${clean(date) ? ` (as of ${clean(date)})` : ""}`, ADVISOR_ARMIES_RULE];
  const room = () => max - lines.join("\n").length;
  const add = (text) => {
    const value = String(text ?? "");
    if (!value || value.length + 1 > room()) return false;
    lines.push(value);
    return true;
  };

  if (!armies.length) {
    add(me ? `${me} has no army in the field yet.` : "No army stands in the field yet.");
  } else {
    const ours = armies.filter((army) => fold(army.owner) === fold(me));
    const theirs = armies.filter((army) => fold(army.owner) !== fold(me));
    if (me) {
      add(ours.length ? `${me}'s armies:` : `${me} has no army in the field.`);
      for (const army of ours) if (!add(armyLine(army))) break;
    }
    if (theirs.length) {
      const groups = new Map();
      for (const army of theirs) {
        const key = fold(army.owner) || "unknown";
        if (!groups.has(key)) groups.set(key, { owner: clean(army.owner) || "Unknown", armies: [] });
        groups.get(key).armies.push(army);
      }
      const rows = [];
      let listed = 0;
      for (const { owner, armies: mine } of [...groups.values()].sort((a, b) => b.armies.length - a.armies.length)) {
        for (const army of mine.slice(0, 8)) {
          if (listed >= ADVISOR_ARMIES_OTHER_MOST) break;
          const level = armyLevel(army).name;
          const where = clean(army.regionName) || "in the field";
          rows.push(`- ${army.name} (${owner}): ${armyMen(army)} men, ${level}, at ${where}${army.status === "routed" ? `, routed (falling back to regroup${clean(army.marchToName) ? ` toward ${clean(army.marchToName)}` : ""}, cannot fight or take ground)` : ""}`);
          listed += 1;
        }
      }
      if (listed < theirs.length) rows.push(`- and ${theirs.length - listed} more enemy armies.`);
      add("Other armies in the field:");
      for (const row of rows) if (!add(row)) break;
    }
  }

  const sieges = normalizeArmySieges(world?.armySieges);
  const liveSieges = sieges.filter((siege) => !siege.captured);
  const fallenCapitals = sieges.filter((siege) => siege.captured && siege.capital);
  if (liveSieges.length || fallenCapitals.length) {
    add("Sieges:");
    for (const siege of liveSieges.slice(0, 12)) {
      if (!add(`- ${siege.city}${siege.capital ? " (capital)" : ""}, held by ${siege.owner}: besieged by ${siege.besieger} (the ${siege.armyName || "besieging army"}), at ${Math.round(siege.progress)}%. A relieving army breaks a siege.`)) break;
    }
    for (const siege of fallenCapitals.slice(0, 8)) {
      if (!add(`- ${siege.city}, the capital of ${siege.owner}, has fallen to ${siege.besieger}${clean(siege.capturedDate) ? ` (${clean(siege.capturedDate)})` : ""}: ${siege.owner} is pushed hard toward peace.`)) break;
    }
  }

  if (occupations.length) {
    add("Occupied provinces (held by the winner until peace):");
    for (const occupation of occupations.slice(0, 12)) {
      const held = clean(occupation.armyName) ? ` by the ${clean(occupation.armyName)}` : "";
      if (!add(`- ${clean(occupation.regionName) || "A province"}: occupied by ${clean(occupation.occupier)} (taken from ${clean(occupation.previousOwner)})${held}${clean(occupation.since) ? `, since ${clean(occupation.since)}` : ""}`)) break;
    }
  }

  if (battles.length) {
    add("Recent battles:");
    for (const battle of battles.slice(-ADVISOR_BATTLES_MOST).reverse()) {
      const attacker = battle.sides?.attacker;
      const defender = battle.sides?.defender;
      if (!attacker || !defender) continue;
      const attackerWon = battle.winner === "attacker";
      const winner = attackerWon ? attacker : defender;
      const loser = attackerWon ? defender : attacker;
      const where = clean(battle.location?.regionName);
      const verdict = clean(battle.verdict?.label);
      const line = clean(battle.verdict?.line);
      if (!add(`- ${battle.name}${where ? ` (${where})` : ""}${clean(battle.date) ? `, ${clean(battle.date)}` : ""}: the ${winner.armyName} of ${winner.country} beat the ${loser.armyName} of ${loser.country}. ${winner.country} lost ${winner.menLost} men, ${loser.country} lost ${loser.menLost}.${verdict ? ` Verdict: ${verdict}.` : ""}${line ? ` ${line}` : ""}`)) break;
    }
  }

  return lines.join("\n");
};
