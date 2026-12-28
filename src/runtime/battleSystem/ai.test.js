/*! Open Historia — Battle System: the AI's army priority tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/battleSystem/ai.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { normalizeBattleSystemState } from "./state.js";
import { buildRegionGraph } from "./graph.js";
import { planAiOrders } from "./ai.js";

const square = (id, col, lat, owner, extra = {}) => ({
  type: "Feature",
  properties: { id, name: id, owner, typeId: "land", ...extra },
  geometry: {
    type: "Polygon",
    coordinates: [[
      [10 + col, lat], [11 + col, lat], [11 + col, lat + 1], [10 + col, lat + 1], [10 + col, lat],
    ]],
  },
});

const map = (extra = {}) => ({
  type: "FeatureCollection",
  features: [
    ...Array.from({ length: 5 }, (_, col) => square(`F${col + 1}`, col, 50, "France", extra[`F${col + 1}`] ?? {})),
    ...Array.from({ length: 5 }, (_, col) => square(`A${col + 1}`, col, 49, "Austria", extra[`A${col + 1}`] ?? {})),
  ],
});
const graphFor = (extra = {}) => buildRegionGraph(map(extra));

const WAR = { id: "war-1", title: "Austrian War", status: "active", sideA: ["France"], sideB: ["Austria"] };
const DATE = "1740-06-01";
const MEN = (total) => ({ infantry: Math.round(total * 0.75), cavalry: Math.round(total * 0.15), artillery: Math.round(total * 0.1) });

const army = (id, owner, locationId, extra = {}) => ({
  id, owner, name: id, men: MEN(30000), morale: 80, supply: "fed", locationId, targetId: "", path: [],
  formation: "spread", stance: "normal", status: "ready", ...extra,
});

const stateOf = ({ armies = [], intel = [], allies = [] } = {}) => normalizeBattleSystemState({
  version: 1,
  startedDate: "1740-05-01",
  armies,
  intel,
  allies,
  wars: [{
    warId: "war-1",
    startedDate: "1740-05-01",
    goals: { France: ["A5"], Austria: ["F5"] },
    support: { France: 55, Austria: 65 },
  }],
});

const spy = (viewer, armyId, seenMen, atDate = DATE) => ({
  id: `${viewer}::${armyId}`, viewer, armyId, subjectOwner: viewer === "Austria" ? "France" : "Austria", source: "spy", seenMen, atDate,
});

test("the AI first defends its capital when an enemy comes close", () => {
  const state = stateOf({
    armies: [
      army("at-1", "Austria", "A1"),
      army("at-2", "Austria", "A2"),
      army("fr-1", "France", "F5"),
    ],
  });
  const orders = planAiOrders({
    state, graph: graphFor({ A5: { capital: true } }), wars: [WAR], playerOwners: ["France"], date: DATE,
  });
  const defend = orders.find((order) => order.owner === "Austria" && order.reason === "defendCapital");
  assert.ok(defend, "an Austrian army is sent to defend the capital");
  assert.equal(defend.targetId, "A5");
  assert.equal(orders.filter((order) => order.armyId === defend.armyId).length, 1, "one army gets one order");
  assert.equal(orders.some((order) => order.owner === "France"), false, "the player's armies are never ordered by the AI");
});

test("the AI rescues a cut-off army with a fed army within reach", () => {
  const state = stateOf({
    armies: [
      army("at-1", "Austria", "A3", { supply: "cutOff", cutOffDays: 5 }),
      army("at-2", "Austria", "A1"),
    ],
  });
  const orders = planAiOrders({ state, graph: graphFor(), wars: [WAR], playerOwners: ["France"], date: DATE });
  const rescue = orders.find((order) => order.armyId === "at-2");
  assert.ok(rescue);
  assert.equal(rescue.reason, "rescueCutOffArmy");
  assert.equal(rescue.targetId, "A3");
});

test("the AI attacks an enemy it knows through intel to be weaker, and never a stronger one", () => {
  const base = {
    armies: [
      army("at-1", "Austria", "A1", { men: MEN(30000) }),
      army("fr-1", "France", "A3", { men: MEN(10000) }),
    ],
  };
  const weak = stateOf({ ...base, intel: [spy("Austria", "fr-1", 10000)] });
  const orders = planAiOrders({ state: weak, graph: graphFor(), wars: [WAR], playerOwners: ["France"], date: DATE });
  const attack = orders.find((order) => order.owner === "Austria");
  assert.ok(attack, "Austria attacks a weaker enemy it has scouted");
  assert.equal(attack.reason, "attackWeakerEnemy");
  assert.equal(attack.targetId, "A3");

  const strong = stateOf({ ...base, intel: [spy("Austria", "fr-1", 40000)] });
  const none = planAiOrders({ state: strong, graph: graphFor(), wars: [WAR], playerOwners: ["France"], date: DATE });
  assert.equal(none.some((order) => order.reason === "attackWeakerEnemy"), false, "the same army does not attack a stronger enemy");

  const unscouted = stateOf({ ...base, intel: [] });
  const blind = planAiOrders({ state: unscouted, graph: graphFor(), wars: [WAR], playerOwners: ["France"], date: DATE });
  assert.equal(blind.some((order) => order.reason === "attackWeakerEnemy"), false, "without intel the AI does not know the enemy is weaker");
});

test("otherwise the AI gathers with a larger friendly army and feeds on friendly ground", () => {
  const gatherState = stateOf({
    armies: [
      army("at-1", "Austria", "A1", { men: MEN(5000) }),
      army("at-2", "Austria", "A3", { men: MEN(30000) }),
    ],
  });
  const gather = planAiOrders({ state: gatherState, graph: graphFor(), wars: [WAR], playerOwners: ["France"], date: DATE });
  const gatherOrder = gather.find((order) => order.armyId === "at-1");
  assert.ok(gatherOrder);
  assert.equal(gatherOrder.reason, "gatherAndFeed");
  assert.equal(gatherOrder.targetId, "A3");

  const hungryState = stateOf({
    armies: [
      army("at-1", "Austria", "A2", { supply: "short" }),
      army("fr-1", "France", "F1"),
    ],
  });
  const hungry = planAiOrders({ state: hungryState, graph: graphFor({ A5: { capital: true } }), wars: [WAR], playerOwners: ["France"], date: DATE });
  const feed = hungry.find((order) => order.armyId === "at-1");
  assert.ok(feed);
  assert.equal(feed.reason, "gatherAndFeed");
  assert.equal(feed.targetId, "A5", "a hungry army goes to the friendly capital to feed");
});

test("a limited or holding ally only defends its own ground; a refused ally does nothing", () => {
  const base = stateOf({
    armies: [
      army("at-1", "Austria", "A1", { men: MEN(30000) }),
      army("fr-1", "France", "F2", { men: MEN(10000) }),
    ],
    intel: [spy("Austria", "fr-1", 10000)],
  });
  const full = planAiOrders({ state: base, graph: graphFor(), wars: [WAR], playerOwners: ["France"], date: DATE });
  assert.ok(full.some((order) => order.reason === "attackWeakerEnemy" && order.targetId === "F2"), "a full ally attacks outside its own ground");

  const limitedState = stateOf({
    armies: base.armies,
    intel: base.intel,
    allies: [{ warId: "war-1", owner: "Austria", commitment: "limited", trust: 40, status: "holding", sharedTarget: "F5" }],
  });
  const limited = planAiOrders({ state: limitedState, graph: graphFor(), wars: [WAR], playerOwners: ["France"], date: DATE });
  assert.equal(limited.some((order) => order.owner === "Austria"), false, "a limited ally does not march on the enemy's homeland");

  const refusedState = stateOf({
    armies: [
      army("at-1", "Austria", "A1", { men: MEN(30000) }),
      army("fr-1", "France", "F5", { men: MEN(30000) }),
    ],
    allies: [{ warId: "war-1", owner: "Austria", commitment: "wavering", trust: 0, status: "refused", sharedTarget: "F5" }],
  });
  const refused = planAiOrders({ state: refusedState, graph: graphFor({ A5: { capital: true } }), wars: [WAR], playerOwners: ["France"], date: DATE });
  assert.equal(refused.length, 0, "a refusing ally gives no orders, even to defend its capital");
});
