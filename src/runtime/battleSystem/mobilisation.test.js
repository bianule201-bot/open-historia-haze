/*! Open Historia — Battle System: mobilisation, recovery and war panel tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/battleSystem/mobilisation.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { BATTLE_SYSTEM_SETTINGS as S } from "./settings.js";
import { normalizeBattleSystemState } from "./state.js";
import { buildRegionGraph } from "./graph.js";
import { advanceBattleSystemDays } from "./movement.js";
import {
  advanceMobilisations,
  autoMobiliseForWars,
  cancelMobilisation,
  disbandArmy,
  mobilisationPlan,
  setMobilisationOrder,
  syncBattleSystemWars,
} from "./mobilisation.js";
import { warPanelModel } from "./panel.js";
import { applyBattleSystemOp } from "./ops.js";

const square = (id, col, lat, owner) => ({
  type: "Feature",
  properties: { id, name: id, owner, typeId: "land" },
  geometry: {
    type: "Polygon",
    coordinates: [[[10 + col, lat], [11 + col, lat], [11 + col, lat + 1], [10 + col, lat + 1], [10 + col, lat]]],
  },
});

const map = () => ({
  type: "FeatureCollection",
  features: [
    ...Array.from({ length: 5 }, (_, col) => square(`F${col + 1}`, col, 50, "France")),
    ...Array.from({ length: 5 }, (_, col) => square(`A${col + 1}`, col, 49, "Austria")),
  ],
});

const graph = buildRegionGraph(map());
const world = {
  countryStats: {
    France: { population: { total: 1000000 }, economy: { gdp: 12000000000 } },
    Austria: { population: { total: 2000000 }, economy: { gdp: 12000000000 } },
  },
};
const empty = () => normalizeBattleSystemState({});
const skip = (state, { days = 1, startDate = "1740-01-01", wars = [] } = {}) => advanceBattleSystemDays(state, {
  days, startDate, graph, wars, playerOwners: [],
});

test("a war starts with part of what each belligerent can call up already in the field", () => {
  const wars = [{ id: "war-1", title: "Austrian War", status: "active", sideA: ["France"], sideB: ["Austria"], startedDate: "1740-05-01" }];
  const warWorld = { ...world, wars };
  const raised = autoMobiliseForWars(empty(), { world: warWorld, wars, date: "1740-05-01", graph });
  assert.equal(raised.armies.length, 2, "France and Austria each raise an opening army");
  assert.equal(raised.mobilisations.length, 2);
  const france = raised.armies.find((army) => army.owner === "France");
  assert.equal(france.locationId, "F1");
  assert.equal(france.status, "ready");
  assert.equal(france.men.infantry + france.men.cavalry + france.men.artillery, 3000, "the gunpowder era raises 30% of the 10,000 limit");
  assert.equal(raised.mobilisations.find((order) => order.owner === "France").status, "done");
  const again = autoMobiliseForWars(raised, { world: warWorld, wars, date: "1740-05-02", graph });
  assert.equal(again.armies.length, 2, "an owner who already has an army is left alone");
  const modern = autoMobiliseForWars(empty(), { world: { ...warWorld, warSettings: { era: 3 } }, wars, date: "1740-05-01", graph });
  const modernFrance = modern.armies.find((army) => army.owner === "France");
  assert.equal(modernFrance.men.infantry + modernFrance.men.cavalry + modernFrance.men.artillery, 5000, "the modern era raises half the limit");

  const skipped = advanceBattleSystemDays(empty(), {
    days: 1, startDate: "1740-05-01", graph, wars, playerOwners: [], world: warWorld,
  });
  assert.equal(skipped.armies.length, 2, "a turn with an active war and no army still raises the opening armies");
});

test("the call-up limit is the lower of population x rate and what money can pay", () => {
  const state = empty();
  const professional = mobilisationPlan({ world, state, owner: "France", rate: "professional", graph });
  assert.equal(professional.populationLimit, 10000);
  assert.equal(professional.limit, 10000);
  assert.equal(professional.available, 10000);
  assert.equal(professional.moneyLimit, Math.floor((S.money.maxUpkeepShareOfMonthlyIncome / 0.0001785) * 1000));
  const conscription = mobilisationPlan({ world, state, owner: "France", rate: "conscription", graph });
  assert.equal(conscription.limit, 30000);
  const levy = mobilisationPlan({ world, state, owner: "France", rate: "massLevy", graph });
  assert.equal(levy.limit, 50000);

  // A huge population runs into the money ceiling instead.
  const rich = { countryStats: { France: { population: { total: 1000000000 }, economy: { gdp: 12000000000 } } } };
  const capped = mobilisationPlan({ world: rich, state, owner: "France", rate: "massLevy", graph });
  assert.equal(capped.populationLimit, 50000000);
  assert.equal(capped.limit, capped.moneyLimit);
  assert.ok(capped.limit < capped.populationLimit, "what money can pay holds the limit down");
});

test("completed occupation lowers the owner's recruits and adds income to the occupier, with no recruits for it", () => {
  const state = normalizeBattleSystemState({
    occupations: [{
      regionId: "A5", legalOwner: "Austria", occupier: "France", kind: "openTown",
      sinceDate: "1740-01-01", progressDays: 3, completed: true, completedDate: "1740-01-03",
    }],
  });
  const owner = mobilisationPlan({ world, state, owner: "Austria", rate: "professional", graph });
  assert.equal(owner.population, 1600000, "one fifth of Austria's people are under occupation");
  assert.equal(owner.populationLimit, 16000, "so its professional limit falls from 20,000");
  assert.equal(owner.lostRecruits, 400000);
  assert.equal(owner.monthlyIncome, 800000000);

  const occupier = mobilisationPlan({ world, state, owner: "France", rate: "professional", graph });
  assert.equal(occupier.population, 1000000, "the occupier gains no recruits from the region");
  assert.equal(occupier.populationLimit, 10000);
  assert.equal(occupier.monthlyIncome, 1000000000 + 100000000, "but it gets half the occupied region's income");
  assert.equal(occupier.gainedIncome, 100000000);
});

test("a call-up costs its share of monthly income and arrives 20% every 30 days at its city", () => {
  const ordered = setMobilisationOrder(empty(), {
    owner: "France", men: 4000, rate: "professional", mix: S.mobilisation.defaultMix,
    cityId: "F1", date: "1740-01-01", graph, world,
  });
  assert.equal(ordered.ok, true);
  assert.equal(ordered.order.orderedMen, 4000);
  assert.deepEqual(ordered.order.mix, { infantry: 3000, cavalry: 600, artillery: 400 });
  const cost = 4 * (0.75 * 0.01 + 0.15 * 0.016 + 0.1 * 0.02) * 1000000000;
  assert.ok(Math.abs(ordered.cost - cost) < 1, "cost is its share of monthly income");
  assert.equal(ordered.order.lastArrivalDate, "1740-01-01");

  let state = ordered.state;
  const day30 = skip(state, { days: 30, startDate: "1740-01-01" });
  assert.equal(day30.mobilisations[0].arrivedMen, 800);
  assert.equal(day30.mobilisations[0].status, "arriving");
  assert.equal(day30.armies.length, 1);
  assert.equal(day30.armies[0].owner, "France");
  assert.equal(day30.armies[0].locationId, "F1");
  assert.deepEqual(day30.armies[0].men, { infantry: 600, cavalry: 120, artillery: 80 });
  assert.equal(day30.armies[0].supply, "fed");
  assert.equal(day30.notices.filter((notice) => notice.type === "callUpArrived").length, 1);

  const all = skip(state, { days: 150, startDate: "1740-01-01" });
  assert.equal(all.mobilisations[0].arrivedMen, 4000);
  assert.equal(all.mobilisations[0].status, "done");
  assert.equal(all.armies.length, 1, "later arrivals join the army already at the city");
  const total = all.armies[0].men.infantry + all.armies[0].men.cavalry + all.armies[0].men.artillery;
  assert.equal(total, 4000);
  assert.equal(all.notices.filter((notice) => notice.type === "callUpArrived").length, 5);
});

test("a call-up over the limit, at another country's city, or with no men is refused", () => {
  const over = setMobilisationOrder(empty(), { owner: "France", men: 10001, cityId: "F1", graph, world });
  assert.equal(over.reason, "overLimit");
  assert.deepEqual(over.state, empty());
  const enemy = setMobilisationOrder(empty(), { owner: "France", men: 1000, cityId: "A1", graph, world });
  assert.equal(enemy.reason, "cityNotOwned");
  const nowhere = setMobilisationOrder(empty(), { owner: "France", men: 1000, cityId: "Z9", graph, world });
  assert.equal(nowhere.reason, "unknownCity");
  const none = setMobilisationOrder(empty(), { owner: "", men: 1000, cityId: "F1", graph, world });
  assert.equal(none.reason, "ownerMissing");
  const badRate = setMobilisationOrder(empty(), { owner: "France", men: 1000, cityId: "F1", rate: "total", graph, world });
  assert.equal(badRate.reason, "badRate");
});

test("an arriving call-up can be cancelled, and a live army can be disbanded", () => {
  const ordered = setMobilisationOrder(empty(), { owner: "France", men: 2000, cityId: "F1", date: "1740-01-01", graph, world });
  const after30 = skip(ordered.state, { days: 30, startDate: "1740-01-01" });
  assert.equal(after30.mobilisations[0].arrivedMen, 400);
  const cancelled = cancelMobilisation(after30, { orderId: ordered.order.id });
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.state.mobilisations[0].status, "cancelled");
  const later = skip(cancelled.state, { days: 60, startDate: "1740-01-31" });
  assert.equal(later.mobilisations[0].arrivedMen, 400, "no further men arrive after cancellation");

  const disbanded = disbandArmy(later, { armyId: later.armies[0].id });
  assert.equal(disbanded.ok, true);
  assert.equal(disbanded.army.status, "disbanded");
  assert.equal(disbanded.state.armies[0].status, "disbanded");
  assert.equal(disbandArmy(disbanded.state, { armyId: later.armies[0].id }).reason, "armyGone");
});

test("a fed resting army recovers losses slowly; a marching or starving one does not", () => {
  const army = (extra = {}) => ({
    id: "fr-1", owner: "France", locationId: "F1", status: "ready", supply: "fed",
    men: { infantry: 8000, cavalry: 0, artillery: 0 }, peakMen: 10000, lastRecoveryDate: "1740-01-01",
    ...extra,
  });
  const state = normalizeBattleSystemState({ armies: [army()] });
  const recovered = skip(state, { days: 30, startDate: "1740-01-01" });
  assert.equal(recovered.armies[0].men.infantry, 9000, "one tenth of peak strength returns after 30 days");

  const starving = advanceMobilisations({ mobilisations: [], armies: [army({ supply: "starving" })], date: "1740-01-31" });
  assert.equal(starving.armies[0].men.infantry, 8000, "a starving army does not recover");
  const marching = advanceMobilisations({ mobilisations: [], armies: [army({ status: "marching" })], date: "1740-01-31" });
  assert.equal(marching.armies[0].men.infantry, 8000, "a marching army does not recover");
  const waiting = advanceMobilisations({ mobilisations: [], armies: [army()], date: "1740-01-31" });
  assert.equal(waiting.armies[0].men.infantry, 9000, "a fed resting army recovers");
  assert.equal(waiting.recovered.length, 1);
});

test("war records take their start, support, goals and end from the world ledger", () => {
  const wars = [{ id: "war-1", title: "Austrian War", status: "active", sideA: ["France"], sideB: ["Austria"], startedDate: "1740-05-01", goals: { France: ["A5"] } }];
  const synced = syncBattleSystemWars(empty(), wars, { date: "1740-05-02" });
  assert.equal(synced.wars.length, 1);
  assert.equal(synced.wars[0].warId, "war-1");
  assert.equal(synced.wars[0].startedDate, "1740-05-01");
  assert.equal(synced.wars[0].support.France, S.warSupport.startAttacker);
  assert.equal(synced.wars[0].support.Austria, S.warSupport.startDefender);
  assert.deepEqual(synced.wars[0].goals.France, ["A5"]);
  const ended = syncBattleSystemWars(synced, [{ ...wars[0], status: "ended", endedDate: "1742-01-01" }], { date: "1742-01-02" });
  assert.equal(ended.wars[0].endedDate, "1742-01-01");
  const resumed = syncBattleSystemWars(ended, [{ ...wars[0], status: "ended", endedDate: "1742-01-01" }], { date: "1742-01-02" });
  assert.equal(resumed.wars[0].endedDate, "1742-01-01");
});

test("the war panel model carries goal, support, allies, armies, orders and manpower", () => {
  const warWorld = {
    ...world,
    wars: [{
      id: "war-1", title: "Austrian War", status: "active", sideA: ["France", "Spain"], sideB: ["Austria"],
      startedDate: "1740-05-01", goals: { France: ["A5"] },
    }],
  };
  const ordered = setMobilisationOrder(normalizeBattleSystemState({
    armies: [{ id: "fr-1", owner: "France", locationId: "F1", status: "ready", supply: "fed", men: { infantry: 5000 } }],
  }), { owner: "France", men: 2000, cityId: "F1", date: "1740-05-01", graph, world: warWorld });
  assert.equal(ordered.ok, true);
  const model = warPanelModel({
    world: warWorld, state: ordered.state, player: "France", date: "1740-05-01",
    graph, names: new Map([["A5", "Lombardy"]]),
  });
  assert.equal(model.hasWar, true);
  assert.equal(model.title, "Austrian War");
  assert.equal(model.support, S.warSupport.startAttacker);
  assert.deepEqual(model.goalNames, ["Lombardy"]);
  assert.deepEqual(model.allies, ["Spain"]);
  assert.deepEqual(model.enemies, ["Austria"]);
  assert.equal(model.armies.length, 1);
  assert.equal(model.mobilisations.length, 1);
  assert.equal(model.plan.mobilised, 5000);
  assert.equal(model.plan.arriving, 2000);
  assert.equal(model.plan.limit, 10000);
  assert.equal(model.plan.available, 3000);
  assert.equal(warPanelModel({ world, state: empty(), player: "France" }).hasWar, false);
});

test("panel ops write only the player's own armies and orders", () => {
  const baseWorld = {
    ...world,
    battleSystem: normalizeBattleSystemState({
      armies: [
        { id: "fr-1", owner: "France", locationId: "F1", status: "ready", supply: "fed", men: { infantry: 5000 } },
        { id: "at-1", owner: "Austria", locationId: "A1", status: "ready", supply: "fed", men: { infantry: 5000 } },
      ],
    }),
  };
  const game = { country: "France", gameDate: "1740-05-01" };
  const foreign = applyBattleSystemOp(baseWorld, game, { op: "disbandArmy", armyId: "at-1" });
  assert.equal(foreign.error, "notYourArmy");
  const own = applyBattleSystemOp(baseWorld, game, { op: "disbandArmy", armyId: "fr-1" });
  assert.equal(own.error, "");
  assert.equal(own.world.battleSystem.armies.find((army) => army.id === "fr-1").status, "disbanded");
  const ordered = applyBattleSystemOp(baseWorld, game, { op: "mobilise", men: 1000, rate: "professional", cityId: "F1", mix: S.mobilisation.defaultMix }, { graph });
  assert.equal(ordered.error, "");
  assert.equal(ordered.order.orderedMen, 1000);
  const moveWorld = {
    ...world,
    battleSystem: normalizeBattleSystemState({
      armies: [{ id: "fr-2", owner: "France", locationId: "F1", status: "ready", supply: "fed", men: { infantry: 5000 } }],
    }),
  };
  const moved = applyBattleSystemOp(moveWorld, game, { op: "armyOrder", armyId: "fr-2", targetId: "F3", stance: "cautious" }, { graph });
  assert.equal(moved.error, "");
  assert.equal(moved.world.battleSystem.armies.find((army) => army.id === "fr-2").targetId, "F3");
});

test("a war ended by the game's peace system disbands its armies unless another war goes on", () => {
  const withArmies = normalizeBattleSystemState({
    armies: [{ id: "fr-1", owner: "France", locationId: "F1", status: "ready", men: { infantry: 5000 } }],
    mobilisations: [{ id: "m1", owner: "France", cityId: "F1", orderedMen: 1000, arrivedMen: 0, status: "arriving" }],
  });
  const war = { id: "war-1", status: "active", sideA: ["France"], sideB: ["Austria"] };
  const synced = syncBattleSystemWars(withArmies, [war], { date: "1740-05-01" });
  const ended = syncBattleSystemWars(synced, [{ ...war, status: "ended" }], { date: "1740-06-01" });
  assert.equal(ended.wars[0].endedDate, "1740-06-01");
  assert.equal(ended.armies[0].status, "disbanded");
  assert.equal(ended.mobilisations[0].status, "cancelled");
  const otherWar = { id: "war-2", status: "active", sideA: ["France"], sideB: ["Spain"] };
  const stillFighting = syncBattleSystemWars(synced, [{ ...war, status: "ended" }, otherWar], { date: "1740-06-01" });
  assert.equal(stillFighting.armies[0].status, "ready", "France keeps its army while it fights Spain");
  assert.equal(stillFighting.mobilisations[0].status, "arriving");
});
