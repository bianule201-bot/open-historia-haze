/*! Open Historia — army roles, groups and march ETA tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/armyCoordination.test.js
import test from "node:test";
import assert from "node:assert/strict";

import {
  ARMY_ROLES,
  armyEtaDays,
  createArmy,
  armyGroupMembers,
  armyGroupsOf,
  formArmyGroup,
  normalizeArmies,
  normalizeArmy,
  setArmiesOrder,
  setArmyGroup,
  setArmyOrder,
  setArmyRole,
  toggleArmyRole,
} from "./armies.js";
import { runArmyTurn, armiesPromptBlock } from "../Game/AI/armyTurn.js";

const fixedRng = () => 0.5;
const places = [
  { id: "REG_PRUSSIA", name: "Brandenburg", country: "Prussia", lng: 13.4, lat: 52.5 },
  { id: "REG_FRANCE", name: "Île-de-France", country: "France", lng: 2.35, lat: 48.85 },
];
const small = {
  Prussia: { population: { total: 5e6 }, military: { quality: 70, technology: 60, spending: 55, land: 70 } },
  France: { population: { total: 5e6 }, military: { quality: 60, technology: 60, spending: 60, land: 80 } },
};
const warWorld = (extra = {}) => ({
  wars: [{ id: "war-1", status: "active", sideA: ["Prussia"], sideB: ["France"] }],
  warSettings: { warfare: "army" },
  armies: [],
  armyBattles: [],
  armyOccupations: [],
  armySieges: [],
  regionOwnershipOverrides: { REG_PRUSSIA: "Prussia", REG_FRANCE: "France" },
  countryStats: small,
  polityOverrides: {},
  units: [],
  markers: [],
  ...extra,
});
const prussian = (id, extra = {}) => ({
  id, name: `1st Prussia Army ${id}`, owner: "Prussia", lng: 7, lat: 50,
  divisions: [{ id: `${id}-inf`, type: "infantry", men: 12000 }], quality: 70, ...extra,
});
const french = (id, extra = {}) => ({
  id, name: `1st France Army ${id}`, owner: "France", lng: 2, lat: 48,
  divisions: [{ id: `${id}-inf`, type: "infantry", men: 9000 }], quality: 60, ...extra,
});

test("a role and a group survive normalization, and an unknown role is dropped", () => {
  const kept = normalizeArmy(prussian("p-1", { role: "strike", groupId: "group-1", groupName: "Army Group A" }));
  assert.equal(kept.role, "strike");
  assert.equal(kept.groupId, "group-1");
  assert.equal(kept.groupName, "Army Group A");
  assert.equal(normalizeArmy(prussian("p-2", { role: "berserk" })).role, "");
  for (const role of ARMY_ROLES) assert.equal(normalizeArmy(prussian("p-3", { role })).role, role);
});

test("setting a role clears a direct order, and garrison holds its ground", () => {
  const marching = setArmyOrder(normalizeArmy(prussian("p-1", { lng: 7, lat: 50 })), "advance", { lng: 10, lat: 51 });
  assert.equal(marching.order, "advance");
  const striking = setArmyRole(marching, "strike");
  assert.equal(striking.role, "strike");
  assert.equal(striking.order, "");
  assert.equal(striking.marchTo, null);
  assert.equal(striking.route.length, 0);
  assert.match(striking.orderReply, /strike force/i);
  const garrison = setArmyRole(striking, "garrison");
  assert.equal(garrison.role, "garrison");
  assert.equal(garrison.order, "hold");
  const cleared = setArmyRole(garrison, "");
  assert.equal(cleared.role, "");
  assert.equal(cleared.order, "", "removing garrison frees the army for the staff");
  assert.equal(setArmyRole(striking, "not-a-role").role, "strike", "an unknown role changes nothing");
});

test("picking an overridden role resumes it, and picking an active role again clears it", () => {
  const active = normalizeArmy(prussian("p-1", { role: "strike" }));
  const overridden = setArmyOrder(active, "hold");
  assert.equal(overridden.role, "strike");
  assert.equal(overridden.order, "hold");
  const resumed = toggleArmyRole(overridden, "strike");
  assert.equal(resumed.role, "strike");
  assert.equal(resumed.order, "", "the direct order is cleared on resume");
  const cleared = toggleArmyRole(resumed, "strike");
  assert.equal(cleared.role, "", "an active role clears on the next pick");
  assert.equal(cleared.order, "");
  const garrison = toggleArmyRole(normalizeArmy(prussian("p-2")), "garrison");
  assert.equal(garrison.order, "hold");
  const free = toggleArmyRole(garrison, "garrison");
  assert.equal(free.role, "");
  assert.equal(free.order, "");
});

test("an army group forms from selected armies of one country and takes one order", () => {
  const list = [
    normalizeArmy(prussian("p-1")),
    normalizeArmy(prussian("p-2")),
    normalizeArmy(prussian("p-3")),
    normalizeArmy(french("f-1")),
  ];
  const grouped = formArmyGroup(list, ["p-1", "p-2", "f-1"], "Prussia");
  const byId = Object.fromEntries(grouped.map((army) => [army.id, army]));
  assert.equal(byId["p-1"].groupId, "group-1");
  assert.equal(byId["p-2"].groupId, "group-1");
  assert.equal(byId["p-1"].groupName, "Army Group A");
  assert.equal(byId["p-3"].groupId, "", "unselected armies stay out");
  assert.equal(byId["f-1"].groupId, "", "another country's army is never grouped");
  assert.equal(armyGroupMembers(grouped, "Prussia", "group-1").length, 2);
  assert.deepEqual(armyGroupsOf(grouped, "Prussia").map((group) => [group.id, group.count]), [["group-1", 2]]);
  const second = formArmyGroup(grouped, ["p-3"], "Prussia");
  assert.equal(second.find((army) => army.id === "p-3").groupName, "Army Group B");
  const ordered = setArmiesOrder(grouped, ["p-1", "p-2"], "Prussia", "advance", { lng: 10, lat: 51 });
  const after = Object.fromEntries(ordered.map((army) => [army.id, army]));
  assert.equal(after["p-1"].order, "advance");
  assert.equal(after["p-2"].order, "advance");
  assert.equal(after["p-3"].order, "", "an army outside the group keeps its orders");
  assert.equal(armyGroupMembers(ordered, "Prussia", "group-1").length, 2);
  const left = grouped.map((army) => (army.id === "p-1" ? setArmyGroup(army, "", "") : army));
  assert.equal(left.find((army) => army.id === "p-1").groupId, "");
  assert.equal(armyGroupMembers(left, "Prussia", "group-1").length, 1);
});

test("the ETA counts the days to the next waypoint or march target", () => {
  const idle = normalizeArmy(prussian("p-1", { order: "hold" }));
  assert.equal(armyEtaDays(idle), null);
  // One degree of longitude at latitude 50 is about 71.7 km: two days at 35 km/day.
  const marching = normalizeArmy(prussian("p-2", { lng: 7, lat: 50, order: "advance", orderTarget: { lng: 8, lat: 50 }, route: [{ lng: 8, lat: 50 }] }));
  assert.equal(armyEtaDays(marching), 3);
  const close = normalizeArmy(prussian("p-3", { lng: 7, lat: 50, order: "advance", orderTarget: { lng: 7.05, lat: 50 }, route: [{ lng: 7.05, lat: 50 }] }));
  assert.equal(armyEtaDays(close), 1);
  const there = normalizeArmy(prussian("p-4", { lng: 7, lat: 50, order: "advance", orderTarget: { lng: 7, lat: 50 }, route: [{ lng: 7, lat: 50 }] }));
  assert.equal(armyEtaDays(there), 0);
});

test("a garrison and a reserve hold their ground; a raider and a siege army march to enemy land", () => {
  const run = (id, extra) => {
    const world = warWorld({ armies: [prussian(id, { lng: 7, lat: 50, ...extra }), french("f-1", { lng: 2, lat: 48 })] });
    return runArmyTurn(world, { fromDate: "1900-01-01", toDate: "1900-01-02", places, rng: fixedRng() }).armies.find((army) => army.id === id);
  };
  const garrison = run("p-garrison", { role: "garrison" });
  assert.equal(garrison.lng, 7, "garrison does not move");
  assert.equal(garrison.order, "hold");
  const reserve = run("p-reserve", { role: "reserve" });
  assert.equal(reserve.lng, 7, "reserve rests when no friendly city is besieged");
  const raider = run("p-raider", { role: "raider" });
  assert.ok(raider.lng < 7, "raider marches toward the enemy province");
  const siege = run("p-siege", { role: "siege" });
  // No enemy city is in the places list, so the siege army falls back to the enemy capital/home at France.
  assert.ok(siege.lng < 7, "siege army marches toward enemy land");
});

test("a role army that finishes an advance resumes its role instead of holding", () => {
  const spot = { lng: 7.05, lat: 50 };
  const route = { lng: 7.05, lat: 50 };
  const world = (extra) => warWorld({
    armies: [
      prussian("p-role", { lng: 7, lat: 50, role: "strike", order: "advance", orderTarget: spot, route: [route], ...extra }),
      prussian("p-plain", { lng: 7, lat: 50, order: "advance", orderTarget: spot, route: [route], ...extra }),
    ],
  });
  const after = runArmyTurn(world(), { fromDate: "1900-01-01", toDate: "1900-01-02", places, rng: fixedRng() });
  const role = after.armies.find((army) => army.id === "p-role");
  const plain = after.armies.find((army) => army.id === "p-plain");
  assert.equal(role.role, "strike");
  assert.equal(role.order, "", "the role is free for the staff again");
  assert.equal(role.marchTo, null);
  assert.equal(plain.order, "hold", "an army with no role holds at the spot");
});

test("a direct attack order on a destroyed enemy is dropped and frees the army", () => {
  const world = warWorld({
    armies: [
      prussian("p-1", { lng: 7, lat: 50, order: "attack", orderTargetArmyId: "ghost", orderTargetName: "The Lost Army", orderReply: "We march on The Lost Army." }),
      french("f-1", { lng: 2, lat: 48 }),
    ],
  });
  const after = runArmyTurn(world, { fromDate: "1900-01-01", toDate: "1900-01-02", places, rng: fixedRng() });
  const army = after.armies.find((entry) => entry.id === "p-1");
  assert.ok(army);
  assert.equal(army.order, "", "the dead attack order is cleared");
  assert.equal(army.orderTargetArmyId, "");
  assert.equal(army.orderTargetName, "");
  assert.match(army.orderReply, /gone/i);
  assert.ok(army.lng < 7 || army.lat < 50, "the freed army takes a staff target on the same day");
});

test("a new army never takes a live army's number after losses", () => {
  const existing = normalizeArmies([
    ...Array.from({ length: 5 }, (_, index) => prussian(`army-${index + 1}`)),
  ]);
  // Drop the first three (as battle losses would); the next new army must be army-6, not army-3.
  const survivors = existing.filter((army) => Number(army.id.split("-")[1]) > 3);
  const fresh = createArmy(survivors, { owner: "Prussia", lng: 7, lat: 50, divisions: [{ type: "infantry", men: 5000 }] });
  assert.equal(fresh.id, "army-6");
});

test("the army prompt names each army's role and group", () => {
  const world = warWorld({
    armies: [
      prussian("p-1", { role: "strike", groupId: "group-1", groupName: "Army Group A" }),
      prussian("p-2", { role: "siege", groupId: "group-1", groupName: "Army Group A" }),
    ],
  });
  const prompt = armiesPromptBlock(world, { gameDate: "1900-01-05" }, places);
  assert.match(prompt, /role strike/);
  assert.match(prompt, /role siege/);
  assert.match(prompt, /group Army Group A/);
});
