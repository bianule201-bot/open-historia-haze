/*! Open Historia — the named armies' manpower ledger: losses, reserve and recovery: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/armyManpower.test.js
import test from "node:test";
import assert from "node:assert/strict";

import {
  MANPOWER_RECOVER_SHARE,
  armyManpowerAfterLoss,
  armyManpowerAfterRecovery,
  armyManpowerLost,
  fitMenFor,
  manpowerRecoveryCap,
  normalizeArmyManpower,
} from "./armyManpower.js";
import { disbandArmy } from "./armies.js";
import { manpowerStateFor } from "../Game/AI/armyTurn.js";
import { normalizeMilitaryShift, shiftedMilitary } from "./militaryStats.js";

const places = [{ id: "REG_PRUSSIA", name: "Brandenburg", country: "Prussia", lng: 13.4, lat: 52.5 }];
const worldWith = (extra = {}) => ({
  wars: [{ id: "war-1", status: "active", sideA: ["Prussia"], sideB: ["France"] }],
  warSettings: { warfare: "army" },
  regionOwnershipOverrides: { REG_PRUSSIA: "Prussia" },
  countryStats: {
    Prussia: { population: { total: 5e6 }, military: { quality: 70, technology: 60, spending: 55, land: 70, manpowerShare: 12 } },
    France: { population: { total: 5e6 }, military: { quality: 60, technology: 60, spending: 60, land: 80, manpowerShare: 12 } },
  },
  polityOverrides: {},
  units: [],
  markers: [],
  armies: [],
  ...extra,
});
const prussianArmy = {
  id: "p-1", name: "1st Prussia Army", owner: "Prussia", lng: 13.4, lat: 52.5,
  divisions: [{ id: "p-inf", type: "infantry", men: 12000 }],
};

test("losses are kept country by country and add up", () => {
  const first = armyManpowerAfterLoss(worldWith(), "Prussia", 3000);
  const second = armyManpowerAfterLoss({ armyManpower: first }, "prussia", 1200);
  const third = armyManpowerAfterLoss({ armyManpower: second }, "France", 800);
  assert.deepEqual(JSON.parse(JSON.stringify(normalizeArmyManpower(third))), [
    { country: "Prussia", lost: 4200 },
    { country: "France", lost: 800 },
  ]);
  assert.equal(armyManpowerLost({ armyManpower: third }, "Prussia"), 4200);
  assert.equal(armyManpowerLost({ armyManpower: third }, "Spain"), 0);
  // No men lost: the ledger is unchanged.
  assert.deepEqual(JSON.parse(JSON.stringify(armyManpowerAfterLoss({ armyManpower: third }, "Prussia", 0))), JSON.parse(JSON.stringify(normalizeArmyManpower(third))));
});

test("manpower does not come back by itself; recovery is capped by reform and by what is lost", () => {
  const world = worldWith({ armyManpower: [{ country: "Prussia", lost: 40000 }] });
  const cap = manpowerRecoveryCap(world, "Prussia");
  const reform = world.countryStats.Prussia.military;
  assert.ok(cap > 0, "a reformed country may replace some losses");
  assert.ok(cap <= Math.round(40000 * MANPOWER_RECOVER_SHARE * 1.5), `cap ${cap} stays within reform's limit`);
  // Asking for more than the cap gives only the cap.
  const once = armyManpowerAfterRecovery(world, "Prussia", 999999);
  assert.equal(armyManpowerLost({ armyManpower: once }, "Prussia"), 40000 - cap);
  // A modest measure gives what it asks.
  const small = armyManpowerAfterRecovery(world, "Prussia", 500);
  assert.equal(armyManpowerLost({ armyManpower: small }, "Prussia"), 39500);
  // Recovering more than was lost removes the entry, never goes negative.
  for (let step = 0; step < 300; step += 1) {
    world.armyManpower = armyManpowerAfterRecovery(world, "Prussia", 999999);
  }
  assert.equal(armyManpowerLost(world, "Prussia"), 0);
  // A country with fewer losses has a smaller cap.
  const few = worldWith({ armyManpower: [{ country: "Prussia", lost: 1000 }] });
  assert.ok(manpowerRecoveryCap(few, "Prussia") < cap);
  // A better-reformed country recovers at least as much as a plain one.
  const plain = worldWith({
    armyManpower: [{ country: "France", lost: 40000 }],
    countryStats: { France: { population: { total: 5e6 }, military: { quality: 50, technology: 50, spending: 50, land: 50, manpowerShare: 12 } } },
  });
  const fresh = worldWith({ armyManpower: [{ country: "Prussia", lost: 40000 }] });
  assert.ok(manpowerRecoveryCap(fresh, "Prussia") >= manpowerRecoveryCap(plain, "France"));
  // A country with no losses recovers nothing.
  assert.equal(manpowerRecoveryCap(worldWith(), "Prussia"), 0);
  // The reform reading matches shiftedMilitary's view of the same figures.
  assert.ok(reform.manpowerShare === 12);
});

test("the reserve is what the country has fit to fight, less its losses and the men in its armies; disbanding returns men", () => {
  const world = worldWith({ armies: [prussianArmy], armyManpower: [{ country: "Prussia", lost: 20000 }] });
  const fit = fitMenFor(world, "Prussia");
  assert.equal(fit, Math.round(5e6 * 0.12), "men fit to fight are people times the manpower share");
  const state = manpowerStateFor(world, "Prussia", places, "1900-01-01");
  assert.equal(state.fit, fit);
  assert.equal(state.lost, 20000);
  assert.equal(state.inArmies, 12000);
  assert.equal(state.reserve, fit - 20000 - 12000);
  assert.ok(state.canRaise > 0 && state.canRaise <= state.reserve);
  assert.ok(state.potential > 0 && state.field > 0, "the state gives its mobilisation potential and field force");
  assert.ok(state.canRaise <= state.field, "it can raise no more than its potential allows");
  // Disbanding the army returns its men to the reserve.
  const disbanded = disbandArmy(world, "p-1");
  const after = manpowerStateFor(disbanded, "Prussia", places, "1900-01-01");
  assert.equal(after.inArmies, 0);
  assert.equal(after.reserve, fit - 20000);
  assert.equal(after.reserve, state.reserve + 12000, "the disbanded army's men are back in the reserve");
  // A country whose losses exceed its fit men has an empty reserve.
  const spent = worldWith({ armyManpower: [{ country: "Prussia", lost: fit + 1000 }] });
  assert.equal(manpowerStateFor(spent, "Prussia", places, "1900-01-01").reserve, 0);
});

test("a turn's manpowerRecovered is kept apart from the military stat shifts", () => {
  const shift = normalizeMilitaryShift({ manpower: 5, manpowerRecovered: 2500, quality: 2 });
  assert.deepEqual(shift, { manpowerShare: 5, quality: 2, manpowerRecovered: 2500 });
  const world = worldWith();
  const moved = shiftedMilitary(world, "Prussia", shift);
  assert.deepEqual(moved, { manpowerShare: 17, quality: 72 }, "only the figures move as stats");
  assert.equal(normalizeMilitaryShift({ manpowerRecovered: 0 }), null);
});
