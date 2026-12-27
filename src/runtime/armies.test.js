/*! Open Historia — named field armies and their battles: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/armies.test.js
import test from "node:test";
import assert from "node:assert/strict";

import {
  ARMY_DIVISION_TYPES,
  ARMY_ORDER_TYPES,
  COMMANDER_XP_MOST,
  MUSTER_DAILY_SHARE,
  MUSTER_START_SHARE,
  applyBattleToArmy,
  armyDivisionSummary,
  armyLevel,
  armyMuster,
  armyLevelMark,
  armyMen,
  armyStrength,
  armyWithChatMessage,
  battleExperience,
  battleNameFor,
  battleReasons,
  battleSummaryFor,
  applyBattleVerdict,
  mergedArmyName,
  armyMergeOptions,
  changeArmyCommander,
  commanderBonusOf,
  commanderCandidates,
  commanderReply,
  createArmy,
  dedupeBattleNames,
  disbandArmy,
  mergeArmies,
  defaultArmyName,
  divisionLosses,
  musterArmy,
  normalizeArmies,
  normalizeArmyBattles,
  normalizeArmyOccupations,
  nextArmyNumber,
  ordinal,
  resolveBattle,
  setArmyOrder,
  verdictForNumbers,
} from "./armies.js";
import { normalizeWarSettings, warfareOf } from "./warSettings.js";

const fixedRng = (value = 0.5) => () => value;
const prussian = (extra = {}) => ({
  id: "prussia-1",
  name: "1st Prussian Army",
  owner: "Prussia",
  commander: "General von Stein",
  objective: "Take the ridge",
  regionName: "Königgrätz",
  lng: 15.6,
  lat: 50.3,
  divisions: [
    { id: "inf-1", type: "infantry", men: 12000 },
    { id: "cav-1", type: "cavalry", men: 3000 },
    { id: "art-1", type: "artillery", men: 1500 },
  ],
  ...extra,
});
const french = (extra = {}) => ({
  id: "france-11",
  name: "11th French Army",
  owner: "France",
  commander: "Maréchal Foch",
  objective: "Hold the ridge",
  regionName: "Königgrätz",
  lng: 15.7,
  lat: 50.4,
  divisions: [
    { id: "f-inf-1", type: "infantry", men: 9000 },
    { id: "f-cav-1", type: "cavalry", men: 2000 },
  ],
  ...extra,
});

test("ordinals read as English ordinals", () => {
  assert.equal(ordinal(1), "1st");
  assert.equal(ordinal(2), "2nd");
  assert.equal(ordinal(3), "3rd");
  assert.equal(ordinal(4), "4th");
  assert.equal(ordinal(11), "11th");
  assert.equal(ordinal(12), "12th");
  assert.equal(ordinal(13), "13th");
  assert.equal(ordinal(21), "21st");
  assert.equal(ordinal(22), "22nd");
  assert.equal(ordinal(101), "101st");
  assert.equal(ordinal(111), "111th");
});

test("a new army takes the next free number and a default name", () => {
  const first = createArmy([], { owner: "Prussia", lng: 13.4, lat: 52.5, divisions: [{ type: "infantry", men: 10000 }] });
  assert.equal(first.name, "1st Prussia Army");
  assert.equal(first.id, "army-1");
  const list = [first];
  const fourth = createArmy(list, { owner: "Prussia", name: "4th Prussia Army", lng: 14, lat: 52, divisions: [{ type: "cavalry", men: 2000 }] });
  assert.equal(nextArmyNumber([...list, fourth], "Prussia"), 5);
  assert.equal(defaultArmyName([...list, fourth], "Prussia"), "5th Prussia Army");
  // Another country has its own numbering.
  assert.equal(nextArmyNumber([...list, fourth], "France"), 1);
});

test("creating an army needs an owner, a place, and refuses a used id", () => {
  assert.equal(createArmy([], { owner: "", lng: 1, lat: 1 }), null);
  assert.equal(createArmy([], { owner: "Prussia", lng: null, lat: 1 }), null);
  const one = createArmy([], { owner: "Prussia", id: "army-1", lng: 1, lat: 1 });
  assert.equal(createArmy([one], { owner: "Prussia", id: "army-1", lng: 2, lat: 2 }), null);
});

test("army records are cleaned on the way in", () => {
  const [army] = normalizeArmies([
    prussian({ divisions: [{ type: "infantry", men: "-5" }, { type: "infantry", men: 12000 }, { type: "unknown", men: 500 }, { type: "cavalry", men: "3000" }] }),
    prussian({ id: "prussia-1", name: "Duplicate id" }),
    { id: "", owner: "Prussia", lng: 1, lat: 1 },
    { id: "no-place", owner: "Prussia", lng: 999, lat: 1 },
  ]);
  assert.equal(army.id, "prussia-1");
  assert.deepEqual(army.divisions.map((division) => [division.type, division.men]), [["infantry", 12000], ["cavalry", 3000]]);
  assert.equal(normalizeArmies("nonsense").length, 0);
});

test("men, strength and the division summary come from the divisions", () => {
  const army = prussian();
  assert.equal(armyMen(army), 16500);
  assert.deepEqual(armyDivisionSummary(army), { infantry: 12000, cavalry: 3000, artillery: 1500 });
  assert.equal(armyStrength(army), 12000 * 1 + 3000 * 1.1 + 1500 * 1.35);
});

test("division types are the ones the battle screen knows", () => {
  assert.ok(ARMY_DIVISION_TYPES.includes("infantry"));
  assert.ok(ARMY_DIVISION_TYPES.includes("cavalry"));
  assert.ok(ARMY_DIVISION_TYPES.includes("artillery"));
});

test("a battle is named after its place, or from the list where there is none", () => {
  assert.equal(battleNameFor({ regionName: "Königgrätz" }), "Battle of Königgrätz");
  assert.equal(battleNameFor({ placeName: "Waterloo", regionName: "Brabant" }), "Battle of Waterloo");
  const made = battleNameFor({ rng: fixedRng(0) });
  assert.match(made, /^Battle of the \w+ \w+$/);
  assert.equal(made, "Battle of the Red Field");
  const later = battleNameFor({ rng: fixedRng(0.99) });
  assert.match(later, /^Battle of the \w+ \w+$/);
});

test("a second battle in the same region gets a random name of its own", () => {
  const first = battleNameFor({ regionName: "Castilla-La Mancha" });
  assert.equal(first, "Battle of Castilla-La Mancha");
  const second = battleNameFor({ regionName: "Castilla-La Mancha", takenNames: [first], rng: fixedRng(0) });
  assert.equal(second, "Battle of the Red Field");
  // A random name already used is skipped for another.
  const third = battleNameFor({ regionName: "Castilla-La Mancha", takenNames: [first, second], rng: fixedRng(0) });
  assert.notEqual(third, second);
  assert.match(third, /^Battle of the \w+ \w+$/);
});

test("battles kept in a save with the same name are renamed one by one, the first keeps its name", () => {
  const battle = (id, name) => ({ id, name, location: { regionName: "Castilla-La Mancha", lng: -3, lat: 39.5 } });
  const out = dedupeBattleNames([
    battle("b1", "Battle of Castilla-La Mancha"),
    battle("b2", "Battle of Castilla-La Mancha"),
    battle("b3", "Battle of Castilla-La Mancha"),
    battle("b4", "Battle of Toledo"),
  ], fixedRng(0.5));
  assert.equal(out[0].name, "Battle of Castilla-La Mancha");
  assert.equal(out[3].name, "Battle of Toledo");
  assert.match(out[1].name, /^Battle of the \w+ \w+$/);
  assert.match(out[2].name, /^Battle of the \w+ \w+$/);
  assert.notEqual(out[1].name, out[2].name);
  assert.equal(new Set(out.map((entry) => entry.name)).size, out.length);
});

test("a battle fought in a region that already has a battle there is not named after the region again", () => {
  const battle = resolveBattle({
    attacker: prussian(), defender: french(), date: "1866-07-03", regionName: "Königgrätz",
    takenNames: ["Battle of Königgrätz"], rng: fixedRng(0.5),
  });
  assert.match(battle.name, /^Battle of the \w+ \w+$/);
  assert.notEqual(battle.name, "Battle of Königgrätz");
  assert.equal(battle.location.regionName, "Königgrätz", "the place is still the region");
});

test("a division's losses never pass its men and add up to the wanted figure", () => {
  const divisions = prussian().divisions;
  const losses = divisionLosses(divisions, 4000);
  assert.equal(losses.reduce((sum, entry) => sum + entry.menLost, 0), 4000);
  for (const entry of losses) {
    assert.ok(entry.menLost >= 0 && entry.menLost <= entry.menBefore);
    assert.equal(entry.menBefore - entry.menLost, entry.menAfter);
  }
  // Asking for more than there are takes all of them, no more.
  const wiped = divisionLosses(divisions, 999999);
  assert.equal(wiped.reduce((sum, entry) => sum + entry.menLost, 0), 16500);
  assert.ok(wiped.every((entry) => entry.menAfter === 0));
});

test("two enemy armies fight: the stronger wins, both take losses by division, the record is kept", () => {
  const attacker = prussian();
  const defender = french();
  const battle = resolveBattle({ attacker, defender, date: "1866-07-03", regionName: "Königgrätz", rng: fixedRng(0.5) });
  assert.equal(battle.name, "Battle of Königgrätz");
  assert.equal(battle.date, "1866-07-03");
  assert.equal(battle.winner, "attacker");
  assert.equal(battle.sides.attacker.outcome, "victory");
  assert.equal(battle.sides.defender.outcome, "defeat");
  assert.equal(battle.sides.attacker.armyName, "1st Prussian Army");
  assert.equal(battle.sides.attacker.commander, "General von Stein");
  assert.equal(battle.sides.defender.armyName, "11th French Army");
  assert.equal(battle.sides.attacker.menBefore, 16500);
  assert.equal(battle.sides.defender.menBefore, 11000);
  // The battle keeps where each army stood when it began, for the clash animation.
  assert.deepEqual(battle.started, {
    attacker: { lng: attacker.lng, lat: attacker.lat },
    defender: { lng: defender.lng, lat: defender.lat },
  });
  const keptBattle = normalizeArmyBattles([battle])[0];
  assert.deepEqual(keptBattle.started, battle.started);
  // Every side's division losses add up to its men lost, and none exceeds its men.
  for (const side of Object.values(battle.sides)) {
    assert.equal(side.divisions.reduce((sum, entry) => sum + entry.menLost, 0), side.menLost);
    assert.equal(side.menAfter, side.menBefore - side.menLost);
    assert.ok(side.divisions.every((entry) => entry.menLost <= entry.menBefore && entry.menAfter >= 0));
  }
  // The winner lost fewer than the loser.
  assert.ok(battle.sides.attacker.menLost < battle.sides.defender.menLost);
  assert.equal(battle.totalMenLost, battle.sides.attacker.menLost + battle.sides.defender.menLost);

  // The record survives the world's normalizer unchanged in the parts the screen reads.
  const [kept] = normalizeArmyBattles([battle]);
  assert.equal(kept.name, battle.name);
  assert.equal(kept.winner, battle.winner);
  assert.deepEqual(kept.sides.attacker.divisions, battle.sides.attacker.divisions);
  assert.deepEqual(kept.location, battle.location);
});

test("a stronger defender wins on its default ground bonus, and the sides are still complete", () => {
  const attacker = french();
  const defender = prussian({ divisions: [{ type: "infantry", men: 12000 }, { type: "cavalry", men: 3000 }, { type: "artillery", men: 1500 }] });
  const battle = resolveBattle({ attacker, defender, rng: fixedRng(0.5) });
  assert.equal(battle.winner, "defender");
  assert.equal(battle.sides.attacker.outcome, "defeat");
  assert.equal(battle.sides.defender.outcome, "victory");
  assert.equal(battle.name, "Battle of Königgrätz");
});

test("a battle needs two armies with divisions", () => {
  assert.equal(resolveBattle({ attacker: prussian(), defender: null }), null);
  assert.equal(resolveBattle({ attacker: prussian(), defender: french({ divisions: [] }) }), null);
});

test("after a battle an army keeps its survivors, is routed if it lost, and is gone if wiped out", () => {
  const attacker = prussian();
  const battle = resolveBattle({ attacker, defender: french(), date: "1866-07-03", rng: fixedRng(0.5) });
  const winner = applyBattleToArmy(attacker, battle, "attacker");
  assert.equal(winner.status, "ready");
  assert.equal(armyMen(winner), battle.sides.attacker.menAfter);
  const loser = applyBattleToArmy(french(), battle, "defender");
  assert.equal(loser.status, "routed");
  assert.equal(armyMen(loser), battle.sides.defender.menAfter);
  const gone = applyBattleToArmy(attacker, {
    sides: { attacker: { outcome: "defeat", divisions: attacker.divisions.map((division) => ({ id: division.id, type: division.type, menBefore: division.men, menLost: division.men, menAfter: 0 })) } },
  }, "attacker");
  assert.equal(gone, null);
});

test("the world's battle list keeps only its newest records", () => {
  const battle = resolveBattle({ attacker: prussian(), defender: french(), date: "1866-07-03", rng: fixedRng(0.5) });
  const many = Array.from({ length: 80 }, (_, index) => ({ ...battle, id: `battle-${index}`, date: `1866-07-${String((index % 28) + 1).padStart(2, "0")}` }));
  const kept = normalizeArmyBattles(many);
  assert.equal(kept.length, 60);
  assert.equal(kept[0].id, "battle-20");
  assert.equal(kept.at(-1).id, "battle-79");
});

test("orders are kept on the army, with the commander's reply, and survive the normalizer", () => {
  assert.deepEqual([...ARMY_ORDER_TYPES].sort(), ["advance", "attack", "dig", "hold", "objective", "retreat", "seize"]);
  const army = prussian();
  const advancing = setArmyOrder(army, "advance", { lng: 8.5, lat: 50.1, placeName: "Reims" });
  assert.equal(advancing.order, "advance");
  assert.deepEqual(advancing.orderTarget, { lng: 8.5, lat: 50.1 });
  assert.match(advancing.orderReply, /Reims/);
  // Advance with no spot, attack with no target, an unknown order: left as it was.
  assert.equal(setArmyOrder(advancing, "advance", {}).order, "advance");
  assert.equal(setArmyOrder(advancing, "advance", {}).orderTarget.lng, 8.5);
  assert.equal(setArmyOrder(advancing, "attack", {}).order, "advance");
  assert.equal(setArmyOrder(advancing, "dance").order, "advance");
  const holding = setArmyOrder(advancing, "hold");
  assert.equal(holding.order, "hold");
  assert.equal(holding.orderTarget, null);
  assert.match(holding.orderReply, /hold/i);
  const digging = setArmyOrder(holding, "dig");
  assert.equal(digging.order, "dig");
  assert.match(digging.orderReply, /dig in/i);
  const retreating = setArmyOrder(digging, "retreat");
  assert.match(retreating.orderReply, /fall back/i);
  assert.deepEqual(advancing.marchTo, { lng: 8.5, lat: 50.1 }, "an advance points the arrow at the chosen spot");
  // A second spot replaces the first: one road, one arrow.
  const rerouted = setArmyOrder(advancing, "advance", { lng: 9.25, lat: 49.5, placeName: "Metz" });
  assert.equal(rerouted.route.length, 1, "the old spot is not kept as a waypoint");
  assert.deepEqual(rerouted.route[0], { lng: 9.25, lat: 49.5 });
  assert.deepEqual(rerouted.orderTarget, { lng: 9.25, lat: 49.5 });
  assert.deepEqual(rerouted.marchTo, { lng: 9.25, lat: 49.5 }, "the arrow turns to the new spot");
  const attacking = setArmyOrder(retreating, "attack", { targetArmyId: "france-11", targetName: "11th French Army", targetLng: 2.35, targetLat: 48.85 });
  assert.equal(attacking.orderTargetArmyId, "france-11");
  assert.equal(attacking.orderTargetName, "11th French Army");
  assert.match(attacking.orderReply, /11th French Army/);
  assert.deepEqual(attacking.marchTo, { lng: 2.35, lat: 48.85 }, "an attack points the arrow at the enemy army");
  assert.equal(holding.marchTo, null, "hold clears the arrow");
  // Seize needs no target and clears the arrow; its commander answers.
  const seizing = setArmyOrder(attacking, "seize");
  assert.equal(seizing.order, "seize");
  assert.equal(seizing.marchTo, null);
  assert.equal(seizing.orderTarget, null);
  assert.equal(seizing.orderTargetArmyId, "");
  assert.match(seizing.orderReply, /seize/i);
  // Take marked regions needs no target either; its commander answers.
  const marking = setArmyOrder(seizing, "objective");
  assert.equal(marking.order, "objective");
  assert.equal(marking.marchTo, null);
  assert.equal(marking.orderTarget, null);
  assert.deepEqual(marking.route, []);
  assert.match(marking.orderReply, /marked regions/i);
  // A routed army still answers, with a warning first.
  assert.match(commanderReply("hold", { status: "routed" }), /shaken/);
  assert.equal(commanderReply("dance", army), "");
  // The order survives the normalizer unchanged.
  const [kept] = normalizeArmies([attacking]);
  assert.equal(kept.order, "attack");
  assert.equal(kept.orderTargetArmyId, "france-11");
  assert.equal(kept.orderReply, attacking.orderReply);
  const [keptAdvance] = normalizeArmies([advancing]);
  assert.deepEqual(keptAdvance.orderTarget, { lng: 8.5, lat: 50.1 });
});

test("a routed army stays routed when it is given an order", () => {
  const routed = prussian({ status: "routed", restDays: 7 });
  const orders = [
    ["hold", {}],
    ["dig", {}],
    ["advance", { lng: 8.5, lat: 50.1 }],
    ["attack", { targetArmyId: "france-11", targetName: "11th French Army", targetLng: 2.35, targetLat: 48.85 }],
  ];
  for (const [type, context] of orders) {
    const ordered = setArmyOrder(routed, type, context);
    assert.equal(ordered.status, "routed", `${type}: the army stays routed`);
    assert.equal(ordered.restDays, 7, `${type}: its rest days are kept`);
    assert.match(ordered.orderReply, /shaken/, `${type}: the commander still answers`);
  }
});

test("experience levels raise strength and battles give experience", () => {
  const base = prussian();
  const seasoned = prussian({ xp: 30 });
  const elite = prussian({ xp: 130 });
  assert.equal(armyLevel(base).name, "Green");
  assert.equal(armyLevel(seasoned).name, "Seasoned");
  assert.equal(armyLevel(elite).name, "Elite");
  assert.ok(armyStrength(seasoned) > armyStrength(base));
  assert.ok(armyStrength(elite) > armyStrength(seasoned));
  assert.equal(armyLevelMark(elite), "★★");
  assert.equal(armyLevelMark(base), "");
  assert.ok(battleExperience("Decisive victory") > battleExperience("Defeat"));
  const battle = resolveBattle({ attacker: base, defender: french(), date: "1866-07-03", regionName: "Königgrätz", rng: fixedRng(0.5) });
  assert.ok(battle.verdict && battle.verdict.label);
  assert.ok(["Decisive victory", "Victory", "Pyrrhic victory", "Stalemate"].includes(battle.verdict.label));
  const winner = applyBattleToArmy(base, battle, "attacker");
  assert.ok(winner.xp >= 12);
  const loser = applyBattleToArmy(french(), battle, "defender");
  // An army at full strength does not refill its battle losses on its own.
  const full = createArmy([], { owner: "Prussia", lng: 13.4, lat: 52.5, divisions: [{ id: "inf", type: "infantry", men: 12000 }], quality: 70 });
  const fullBattle = resolveBattle({ attacker: full, defender: french(), date: "1866-07-03", regionName: "Königgrätz", rng: fixedRng(0.5) });
  const afterBattle = applyBattleToArmy(full, fullBattle, "attacker");
  assert.equal(afterBattle.authorizedMen, armyMen(afterBattle));
  assert.equal(armyMuster(afterBattle).complete, true);
  // A mustering army keeps its full strength target after a battle.
  const raising = createArmy([], { owner: "Prussia", lng: 13.4, lat: 52.5, divisions: [{ id: "inf", type: "infantry", men: 5000 }], authorizedMen: 20000, quality: 70 });
  const raisingBattle = resolveBattle({ attacker: raising, defender: french(), date: "1866-07-03", regionName: "Königgrätz", rng: fixedRng(0.5) });
  const afterRaising = applyBattleToArmy(raising, raisingBattle, "attacker");
  assert.equal(afterRaising.authorizedMen, 20000);
  assert.ok(armyMen(afterRaising) < 20000);
  // Experience survives the normalizer and the verdict the battle list's.
  assert.equal(normalizeArmies([winner])[0].xp, winner.xp);
  const [keptBattle] = normalizeArmyBattles([battle]);
  assert.equal(keptBattle.verdict.label, battle.verdict.label);
});

test("verdicts read from numbers: strong win, stalemate, costly win and plain victory", () => {
  const strong = verdictForNumbers({ winnerPower: 20000, loserPower: 9000, winnerSide: { menBefore: 10000, menLost: 800 }, loserSide: { menBefore: 9000, menLost: 3000 } });
  assert.equal(strong.label, "Decisive victory");
  assert.equal(strong.loserLabel, "Decisive defeat");
  const even = verdictForNumbers({ winnerPower: 10100, loserPower: 10000, winnerSide: { menBefore: 10000, menLost: 2000 }, loserSide: { menBefore: 10000, menLost: 3000 } });
  assert.equal(even.label, "Stalemate");
  const pyrrhic = verdictForNumbers({ winnerPower: 20000, loserPower: 9000, winnerSide: { menBefore: 10000, menLost: 3500 }, loserSide: { menBefore: 9000, menLost: 3000 } });
  assert.equal(pyrrhic.label, "Pyrrhic victory");
  const normal = verdictForNumbers({ winnerPower: 13000, loserPower: 10000, winnerSide: { menBefore: 10000, menLost: 1200 }, loserSide: { menBefore: 10000, menLost: 2500 } });
  assert.equal(normal.label, "Victory");
  assert.equal(normal.loserLabel, "Defeat");
  // A huge army that loses more men in number than a tiny beaten army, but
  // only 8% of its own men, still wins a Decisive victory.
  const overwhelming = verdictForNumbers({ winnerPower: 121038, loserPower: 3407, winnerSide: { menBefore: 121038, menLost: 9755 }, loserSide: { menBefore: 3407, menLost: 1620 } });
  assert.equal(overwhelming.label, "Decisive victory");
  assert.equal(overwhelming.loserLabel, "Decisive defeat");
  // Losing as many men as the beaten side AND at least 15% of its own is costly.
  const costly = verdictForNumbers({ winnerPower: 20000, loserPower: 9000, winnerSide: { menBefore: 20000, menLost: 4000 }, loserSide: { menBefore: 9000, menLost: 3500 } });
  assert.equal(costly.label, "Pyrrhic victory");
  assert.equal(costly.loserLabel, "Defeat");
  // No ground bonus is claimed for a defender on another country's ground.
  const invaderWins = battleReasons({ attacker: french(), defender: prussian(), winner: "defender", defenderBonus: 1.15, defenderOwnGround: false });
  assert.doesNotMatch(invaderWins, /own ground/);
  const homeWins = battleReasons({ attacker: french(), defender: prussian(), winner: "defender", defenderBonus: 1.15, defenderOwnGround: true });
  assert.match(homeWins, /own ground/);
});

test("a beaten side that lost far more men than the winner gave way: a win, not a stalemate", () => {
  const clear = verdictForNumbers({
    winnerPower: 10500,
    loserPower: 10000,
    winnerSide: { menBefore: 103256, menLost: 13512 },
    loserSide: { menBefore: 86150, menLost: 31100 },
  });
  assert.equal(clear.label, "Victory");
  assert.equal(clear.loserLabel, "Defeat");
  // An old saved battle with the false Stalemate verdict and story is corrected.
  const [kept] = normalizeArmyBattles([{
    id: "army-battle-delhi",
    name: "Battle of Delhi",
    date: "2016-01-31",
    winner: "attacker",
    location: { regionId: "x", regionName: "Delhi" },
    sides: {
      attacker: { country: "India", armyName: "2nd India Army", menBefore: 103256, menLost: 13512, menAfter: 89744, power: 10500, outcome: "victory", divisions: [{ id: "i", type: "infantry", menBefore: 72279, menLost: 8966, menAfter: 63313 }] },
      defender: { country: "Pakistan", armyName: "3rd Pakistan Army", menBefore: 86150, menLost: 31100, menAfter: 55050, power: 10000, outcome: "defeat", divisions: [{ id: "j", type: "infantry", menBefore: 60286, menLost: 20636, menAfter: 39650 }] },
    },
    verdict: { label: "Stalemate", loserLabel: "Stalemate", line: "Both sides stood and bled, and neither gave way.", by: "numbers" },
    summary: "Both sides stood and bled, and neither gave way.",
  }]);
  assert.equal(kept.verdict.label, "Victory");
  assert.equal(kept.verdict.loserLabel, "Defeat");
  assert.doesNotMatch(kept.summary, /stalemate/i);
});

test("an AI verdict is kept true to the battle's losses and ground", () => {
  const battle = resolveBattle({ attacker: prussian({ divisions: [{ type: "infantry", men: 60000 }, { type: "artillery", men: 5000 }], quality: 80 }), defender: french({ divisions: [{ type: "infantry", men: 7000 }], quality: 40 }), date: "1866-07-03", regionName: "Königgrätz", ground: { owner: "France", defenderOwnGround: true }, rng: fixedRng(0.5) });
  assert.equal(battle.winner, "attacker", "the much bigger army won");
  assert.equal(battle.location.owner, "France");
  // Overwhelming force with light losses: France lost more men in number than
  // the tiny beaten army (9,755 to 1,620), but only 8% of its own men. That is
  // a Decisive victory, and an AI that calls it Pyrrhic is brought back to it.
  const bigWin = {
    id: "army-battle-1",
    name: "Battle of Castilla-La Mancha",
    date: "2016-05-01",
    winner: "attacker",
    location: { regionId: "ESP.6", regionName: "Castilla-La Mancha", owner: "Spain" },
    sides: {
      attacker: { country: "France", armyName: "5th France Army", menBefore: 121038, menLost: 9755, menAfter: 111283, power: 150000, divisions: [{ type: "infantry", menBefore: 80691, menLost: 5985, menAfter: 74686 }] },
      defender: { country: "Spain", armyName: "1st Spain Army", menBefore: 3407, menLost: 1620, menAfter: 1787, power: 4000, divisions: [{ type: "infantry", menBefore: 2488, menLost: 1111, menAfter: 1377 }] },
    },
  };
  const wrongPyrrhic = applyBattleVerdict(bigWin, { label: "Pyrrhic victory", line: "We held, at a price.", summary: "The battle raged to a stalemate.", by: "ai" });
  assert.equal(wrongPyrrhic.verdict.label, "Decisive victory");
  assert.equal(wrongPyrrhic.verdict.loserLabel, "Decisive defeat");
  assert.notEqual(wrongPyrrhic.verdict.line, "We held, at a price.");
  assert.notEqual(wrongPyrrhic.summary, "The battle raged to a stalemate.", "a story written for another verdict is replaced from the numbers");
  // A win that truly cost heavily: the winner lost 35% of its own men. An AI
  // that calls it a decisive victory is brought back to a Pyrrhic victory.
  const costlyBattle = {
    ...bigWin,
    id: "army-battle-2",
    sides: {
      attacker: { ...bigWin.sides.attacker, menBefore: 10000, menLost: 3500, menAfter: 6500, power: 20000 },
      defender: { ...bigWin.sides.defender, menBefore: 9000, menLost: 3000, menAfter: 6000, power: 9000 },
    },
  };
  const costly = applyBattleVerdict(costlyBattle, { label: "Decisive victory", line: "A famous win.", summary: "The battle raged.", by: "ai" });
  assert.equal(costly.verdict.label, "Pyrrhic victory");
  assert.equal(costly.verdict.loserLabel, "Defeat");
  assert.notEqual(costly.verdict.line, "A famous win.");
  assert.notEqual(costly.summary, "The battle raged.", "a story written for another verdict is replaced from the numbers");
  assert.doesNotMatch(costly.summary, /decisive/i, "the rebuilt story does not claim a decisive win");
  assert.match(costly.summary, /bled it white|terrible|shattered|paid/i, "the rebuilt story tells the costly win");
  // A verdict that already fits is kept as the AI wrote it.
  const kept = applyBattleVerdict(costlyBattle, { label: "Pyrrhic victory", line: "We held, at a price.", by: "ai" });
  assert.equal(kept.verdict.label, "Pyrrhic victory");
  assert.equal(kept.verdict.line, "We held, at a price.");
  // The summary tells of the battle's own ground only when it really was.
  const homeDefence = resolveBattle({ attacker: french(), defender: prussian(), date: "1866-07-03", regionName: "Königgrätz", ground: { owner: "Prussia", defenderOwnGround: true }, rng: fixedRng(0.5) });
  assert.equal(homeDefence.winner, "defender");
  assert.match(homeDefence.summary, /own ground/, "the Prussian defender stood on Prussian ground");
  const abroad = resolveBattle({ attacker: french(), defender: prussian(), date: "1866-07-03", regionName: "Königgrätz", ground: { owner: "France", defenderOwnGround: false }, rng: fixedRng(0.5) });
  assert.equal(abroad.winner, "defender");
  assert.doesNotMatch(abroad.summary, /own ground/, "a defender on foreign ground gets no own-ground reason");
});

test("a saved battle's verdict and story are kept true to its numbers, even without power fields", () => {
  const sides = {
    attacker: { armyId: "a", armyName: "5th France Army", country: "France", menBefore: 162000, menLost: 16387, menAfter: 145613, divisions: [{ id: "i", type: "infantry", menBefore: 105300, menLost: 9750, menAfter: 95550 }, { id: "a", type: "artillery", menBefore: 37260, menLost: 4658, menAfter: 32602 }], outcome: "victory", power: 90000 },
    defender: { armyId: "d", armyName: "2nd Spain Army", country: "Spain", menBefore: 42524, menLost: 21304, menAfter: 21220, divisions: [{ id: "i", type: "infantry", menBefore: 28171, menLost: 12970, menAfter: 15201 }], outcome: "defeat", power: 20000 },
  };
  const saved = {
    id: "army-battle-1",
    name: "Battle of Cataluña",
    date: "2016-03-18",
    winner: "attacker",
    location: { regionId: "ESP.6_1", regionName: "Cataluña", owner: "Spain" },
    sides,
    // An old AI verdict turned into a false Stalemate by lost power fields.
    verdict: { label: "Stalemate", loserLabel: "Stalemate", line: "Both sides stood and bled, and neither gave way.", by: "ai" },
    summary: "The battle raged to a stalemate.",
  };
  const [kept] = normalizeArmyBattles([saved]);
  assert.equal(kept.verdict.label, "Decisive victory");
  assert.equal(kept.verdict.loserLabel, "Decisive defeat");
  assert.notEqual(kept.summary, saved.summary);
  assert.doesNotMatch(kept.summary, /stalemate/i);
  assert.equal(kept.sides.attacker.power, 90000, "battle power survives the normalizer");
  // Without stored power fields the divisions' weighted men still give the
  // real margin, never an even fight.
  const noPower = { ...saved, sides: { attacker: { ...sides.attacker, power: undefined }, defender: { ...sides.defender, power: undefined } } };
  delete noPower.sides.attacker.power;
  delete noPower.sides.defender.power;
  const [repaired] = normalizeArmyBattles([noPower]);
  assert.equal(repaired.verdict.label, "Decisive victory");
  // A saved battle whose verdict and story already agree is left as it is.
  const good = resolveBattle({ attacker: prussian(), defender: french(), date: "1866-07-03", regionName: "Königgrätz", rng: fixedRng(0.5) });
  const [same] = normalizeArmyBattles([good]);
  assert.equal(same.verdict.label, good.verdict.label);
  assert.equal(same.summary, good.summary);
});

test("the commander's talk and occupied land are kept on the records", () => {
  const said = armyWithChatMessage(prussian(), "you", "Hold the ridge.");
  const answered = armyWithChatMessage(said, "commander", "We hold it.");
  assert.equal(answered.chat.length, 2);
  assert.deepEqual(answered.chat.map((entry) => entry.role), ["you", "commander"]);
  const [kept] = normalizeArmies([answered]);
  assert.equal(kept.chat[1].text, "We hold it.");
  // The talk keeps its newest lines only.
  let long = prussian();
  for (let i = 0; i < 20; i += 1) long = armyWithChatMessage(long, "you", `line ${i}`);
  assert.equal(long.chat.length, 12);
  const occupations = normalizeArmyOccupations([
    { regionId: "FRA.1_1", regionName: "Auvergne", occupier: "Spain", previousOwner: "France", armyId: "army-1", lng: 3, lat: 45 },
    { regionId: "FRA.1_1", occupier: "Spain", previousOwner: "France" },
    { regionId: "", occupier: "Spain", previousOwner: "France" },
  ]);
  assert.equal(occupations.length, 1);
  assert.equal(occupations[0].occupier, "Spain");
  assert.equal(normalizeArmyOccupations("no").length, 0);
});

test("commander experience adds to an army's strength and grows in battle", () => {
  const green = prussian();
  assert.equal(commanderBonusOf(green), 1);
  const veteran = prussian({ commanderXp: COMMANDER_XP_MOST });
  assert.ok(Math.abs(commanderBonusOf(veteran) - 1.25) < 1e-9);
  assert.ok(armyStrength(veteran) > armyStrength(green));
  const half = prussian({ commanderXp: COMMANDER_XP_MOST / 2 });
  assert.ok(armyStrength(half) > armyStrength(green) && armyStrength(half) < armyStrength(veteran));
  // A battle adds to the commander's own experience, more for a win than a loss.
  const battle = resolveBattle({ attacker: green, defender: french(), date: "1866-07-03", regionName: "Königgrätz", rng: fixedRng(0.5) });
  const winner = applyBattleToArmy(green, battle, battle.winner);
  const loserKey = battle.winner === "attacker" ? "defender" : "attacker";
  const loser = applyBattleToArmy(loserKey === "attacker" ? green : french(), battle, loserKey);
  assert.ok(winner.commanderXp > 0);
  if (loser) assert.ok(winner.commanderXp > loser.commanderXp);
});

test("a stronger, better-led side wins regardless of small luck", () => {
  // Same men and quality; the attacker has a veteran commander and the
  // defender only the usual ground bonus. The attacker wins even on the worst
  // roll for it and the best for the defender.
  const attacker = prussian({ commanderXp: COMMANDER_XP_MOST, lng: 15, lat: 50 });
  const defender = french({ lng: 15.02, lat: 50 });
  const weakDefender = { ...defender, divisions: [{ id: "f-inf", type: "infantry", men: 6000 }, { id: "f-cav", type: "cavalry", men: 1500 }] };
  const best = resolveBattle({ attacker, defender: weakDefender, rng: () => 0 });
  const worst = resolveBattle({ attacker, defender: weakDefender, rng: () => 1 });
  assert.equal(best.winner, "attacker", "stronger side wins on an unlucky roll");
  assert.equal(worst.winner, "attacker", "stronger side wins on a lucky enemy roll");
  // Quality and army experience also decide a fight at equal numbers.
  const poor = prussian({ id: "poor", quality: 20, divisions: [{ id: "inf", type: "infantry", men: 10000 }] });
  const good = french({ id: "good", quality: 85, divisions: [{ id: "inf", type: "infantry", men: 10000 }], lng: 15 });
  const fight = resolveBattle({ attacker: poor, defender: good, bonus: { defender: 1 }, rng: () => 0 });
  assert.equal(fight.winner, "defender", "the better-trained army wins at equal size");
});

test("mustering fills an army toward its full strength and never past it", () => {
  const target = 40000;
  const start = Math.round(target * MUSTER_START_SHARE);
  let army = createArmy([], { owner: "Prussia", lng: 13.4, lat: 52.5, divisions: [{ id: "inf", type: "infantry", men: start }], authorizedMen: target });
  assert.equal(army.authorizedMen, target);
  assert.equal(armyMuster(army).complete, false);
  assert.equal(armyMuster(army).men, start);
  const afterOneDay = musterArmy(army, 1);
  assert.equal(armyMen(afterOneDay), Math.min(target, start + Math.round(target * MUSTER_DAILY_SHARE)));
  const afterAWeek = musterArmy(army, 7);
  assert.equal(armyMen(afterAWeek), target, "a week fills the army");
  assert.equal(armyMuster(afterAWeek).complete, true);
  assert.equal(armyMen(musterArmy(afterAWeek, 7)), target, "a full army does not grow");
  // An army with no authorized strength stays as it is.
  const plain = createArmy([], { owner: "Prussia", lng: 13.4, lat: 52.5, divisions: [{ id: "inf", type: "infantry", men: 16500 }] });
  assert.equal(plain.authorizedMen, armyMen(plain));
  assert.deepEqual(musterArmy(plain, 7), plain);
});

test("the numbers' battle summary is a story of how the fight went, with phases and reasons", () => {
  const battle = resolveBattle({ attacker: prussian(), defender: french(), date: "1866-07-03", regionName: "Königgrätz", rng: fixedRng(0.5) });
  const summary = battle.summary;
  assert.ok(summary.length > 80);
  assert.match(summary, /marched on|fell upon|brought .* to battle/);
  assert.match(summary, /guns opened|barrage|artillery thundered/);
  assert.match(summary, /infantry went in|foot pressed|main body of foot/);
  assert.match(summary, /won the day through/);
  assert.match(summary, /lost [\d,]+ men \(\d+%\)/);
  // The same battle gives the same story; the reason names a rule.
  const again = resolveBattle({ attacker: prussian(), defender: french(), date: "1866-07-03", regionName: "Königgrätz", rng: fixedRng(0.5) });
  assert.equal(again.summary, summary);
  assert.match(battleReasons({ attacker: prussian(), defender: french(), winner: "attacker" }), /^Prussia won the day through .+\.$/);
  assert.match(battleReasons({ attacker: prussian(), defender: french(), winner: "defender", defenderBonus: 1.35 }), /dug-in line/);
  // A battle with no place still reads as a story.
  const field = battleSummaryFor({ name: "Battle of the Red Field", sides: battle.sides, winner: battle.winner, verdict: battle.verdict });
  assert.match(field, /Red Field/);
});

test("a general can be replaced by another, who starts with no battle experience", () => {
  const army = normalizeArmies([prussian({ commanderXp: 48, chat: [{ role: "commander", text: "Ready." }] })])[0];
  const other = prussian({ id: "prussia-2", name: "2nd Prussian Army", commander: "General Moreau" });
  const names = commanderCandidates(army, [army, other]);
  assert.equal(names.length, 5);
  assert.ok(!names.includes("General Moreau"), "a commander already in the field is not offered");
  assert.ok(!names.includes("General von Stein"), "the current commander is not offered");
  assert.equal(new Set(names).size, names.length);
  const changed = changeArmyCommander(army, names[0]);
  assert.equal(changed.commander, names[0]);
  assert.equal(changed.commanderXp, 0, "a new commander has no experience of his own");
  assert.deepEqual(changed.chat, []);
  assert.equal(changeArmyCommander(army, "General von Stein").commanderXp, 48, "same name keeps the commander");
});

test("a friendly army in reach can be merged into another, and an army can be disbanded", () => {
  const world = {
    armies: [
      prussian(),
      prussian({
        id: "prussia-2",
        name: "2nd Prussian Army",
        commander: "General Moreau",
        lng: 15.8,
        lat: 50.2,
        xp: 60,
        commanderXp: 40,
        authorizedMen: 21000,
        divisions: [
          { id: "inf-2", type: "infantry", men: 7000 },
          { id: "eng-1", type: "engineer", men: 1000 },
        ],
      }),
      prussian({ id: "prussia-3", name: "3rd Prussian Army", lng: 2.35, lat: 48.85 }),
      french({ lng: 15.75, lat: 50.35 }),
    ],
    armyOccupations: [{
      regionId: "REG_1", regionName: "Bohemia", occupier: "Prussia", previousOwner: "France",
      armyId: "prussia-2", armyName: "2nd Prussian Army",
    }],
  };
  // Only friendly armies within ARMY_MERGE_KM are offered; the far one is not.
  const options = armyMergeOptions(world.armies[0], world.armies);
  assert.deepEqual(options.map((entry) => entry.id), ["prussia-2"]);
  // Merging gives the bigger army a new grand name, keeps its commander and
  // place, and adds the men.
  const merged = mergeArmies(world, "prussia-1", "prussia-2");
  assert.equal(merged.armies.length, 3);
  const army = merged.armies.find((entry) => entry.id === "prussia-1");
  assert.notEqual(army.name, "1st Prussian Army", "a merged army takes a new name");
  assert.match(army.name, /^Army of the |^Grand Army|^\d+[a-z]{2} (Army of the |Grand Army)/);
  assert.equal(army.commander, "General von Stein");
  assert.equal(armyMen(army), 16500 + 8000);
  assert.equal(army.divisions.find((division) => division.type === "infantry").men, 19000);
  assert.equal(army.divisions.find((division) => division.type === "engineer").men, 1000);
  assert.equal(army.authorizedMen, 16500 + 21000);
  assert.equal(army.xp, Math.round((60 * 8000) / 24500));
  assert.equal(merged.armyOccupations[0].armyId, "prussia-1");
  // A foreign army cannot be merged in, and a missing one changes nothing.
  assert.equal(mergeArmies(world, "prussia-1", "france-11"), world);
  assert.equal(mergeArmies(world, "prussia-1", "no-such-army"), world);
  // Disbanding removes the army; its occupied land stays with its country.
  const gone = disbandArmy(world, "prussia-1");
  assert.deepEqual(gone.armies.map((entry) => entry.id), ["prussia-2", "prussia-3", "france-11"]);
  assert.equal(gone.armyOccupations[0].occupier, "Prussia");
  assert.equal(disbandArmy(world, "no-such-army"), world);
});

test("armies are a warfare form a scenario can choose beside fronts and swarms", () => {
  assert.equal(normalizeWarSettings({ warfare: "army" }).warfare, "army");
  assert.equal(warfareOf({ warSettings: { warfare: "army" } }, "1800-01-01"), "army");
  // Unchanged defaults: swarms before 1900, fronts from then on.
  assert.equal(warfareOf({ warSettings: null }, "1800-01-01"), "swarm");
  assert.equal(warfareOf({ warSettings: null }, "1950-01-01"), "front");
});
