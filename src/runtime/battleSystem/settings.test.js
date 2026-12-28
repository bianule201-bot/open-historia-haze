/*! Open Historia — Battle System: settings tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/battleSystem/settings.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { BATTLE_SYSTEM_SETTINGS as S } from "./settings.js";

test("the Battle System has four era models for every date", () => {
  assert.equal(S.era.active, "all dates");
  assert.deepEqual(Object.keys(S.era.eras).map(Number), [0, 1, 2, 3]);
  assert.deepEqual(Object.values(S.era.eras).map((era) => era.key), ["medieval", "gunpowder", "laterGunpowder", "modern"]);
  for (const era of Object.values(S.era.eras)) {
    assert.ok(era.gdpPerCapita > 0);
    assert.ok(era.warStartShare > 0 && era.warStartShare <= 1);
    assert.ok(era.arrivalIntervalDays > 0);
    assert.ok(era.arrivalShareEveryInterval > 0 && era.arrivalShareEveryInterval <= 1);
  }
  assert.ok(S.era.eras[0].gdpPerCapita < S.era.eras[1].gdpPerCapita && S.era.eras[1].gdpPerCapita < S.era.eras[2].gdpPerCapita && S.era.eras[2].gdpPerCapita < S.era.eras[3].gdpPerCapita);
});

test("the approved army and mobilisation values are all in the one settings file", () => {
  assert.deepEqual(S.mobilisation.defaultMix, { infantry: 0.75, cavalry: 0.15, artillery: 0.1 });
  assert.deepEqual(S.money.raiseCostPerThousand, { infantry: 0.01, cavalry: 0.016, artillery: 0.02 });
  assert.deepEqual(S.money.dailyUpkeepPerThousand, { infantry: 0.00015, cavalry: 0.00024, artillery: 0.0003 });
  assert.equal(S.money.maxUpkeepShareOfMonthlyIncome, 0.5);
  assert.deepEqual(S.mobilisation.rates, { professional: 0.01, conscription: 0.03, massLevy: 0.05 });
  assert.equal(S.mobilisation.arrivalShareEveryInterval, 0.2);
  assert.equal(S.mobilisation.recoveryShareEveryInterval, 0.1);
});

test("the approved movement, supply, fog, battle, war support and peace values are present", () => {
  assert.equal(S.movement.roadDaysPerRegion, 2);
  assert.equal(S.movement.roughDaysPerRegion, 3);
  assert.equal(S.movement.veryRoughDaysPerRegion, 4);
  assert.equal(S.movement.map.zoomedInFromZoom, 5);
  assert.equal(S.supply.regionCapacityMenPerDay, 30000);
  assert.deepEqual(S.supply.multipliers, { fed: 1, short: 0.8, starving: 0.6 });
  assert.deepEqual(S.intel.error, { unscouted: 0.4, cavalry: 0.15, spy: 0.05 });
  assert.equal(S.combat.randomSwing, 0.2);
  assert.equal(S.combat.defendingGoodGroundMultiplier, 1.25);
  assert.deepEqual(S.combat.ratioBands.map((band) => [band.from, band.below, band.winnerLoss, band.loserLoss, band.winnerMorale, band.loserMorale]), [
    [1, 1.25, 0.12, 0.15, 0, -10],
    [1.25, 2, 0.08, 0.2, 5, -20],
    [2, null, 0.05, 0.35, 10, -35],
  ]);
  assert.equal(S.warSupport.startAttacker, 55);
  assert.equal(S.warSupport.startDefender, 65);
  assert.equal(S.warSupport.seekTermsBelow, 30);
  assert.equal(S.warSupport.mustAcceptAt, 0);
  assert.equal(S.revolt.dailyChance, 0.005);
  assert.equal(S.peace.cost.annexOccupied, 1);
  assert.equal(S.peace.cost.annexUnoccupiedClaimed, 4);
  assert.equal(S.peace.cost.annexUnoccupiedUnclaimed, 8);
  assert.equal(S.replay.durationSeconds, 22);
  assert.equal(S.allies.fullFromTrust, 60);
  assert.equal(S.allies.limitedFromTrust, 30);
  assert.equal(S.ai.weakerRatio, 1.2);
});

test("the approved step 4 battle, retreat, stance and interrupt values are in the settings file", () => {
  assert.equal(S.combat.massedStrengthMultiplier, 1.1);
  assert.equal(S.combat.spreadSurprisedStrengthMultiplier, 0.85);
  assert.equal(S.combat.spreadNeedsCavalryShareToAvoidSurprise, 0.1);
  assert.equal(S.combat.artilleryStrengthPerShare, 1);
  assert.equal(S.combat.artilleryStrengthBonusMost, 0.1);
  assert.equal(S.combat.cavalryPursuitShare, 0.15);
  assert.equal(S.combat.enemyCavalryCoverShare, 0.15);
  assert.equal(S.combat.pursuitExtraLoserLoss, 0.05);
  assert.equal(S.combat.rearguardShareOfInfantry, 0.2);
  assert.equal(S.combat.rearguardHoldsDays, 1);
  assert.equal(S.combat.surrenderBelowMorale, 20);
  assert.equal(S.combat.groupClashesWithinRegions, 1);
  assert.equal(S.movement.joinBattleWithinMarchDays, 2);
  assert.equal(S.stance.callWithinRegions, 4);
  assert.deepEqual(S.stance.cautious, { read: "high", underOnePointTwo: "pressOn", onePointTwoToTwo: "retreat", overTwo: "retreat" });
  assert.deepEqual(S.stance.normal, { read: "middle", underOnePointTwo: "pressOn", onePointTwoToTwo: "holdAndCall", overTwo: "retreat" });
  assert.deepEqual(S.stance.allOut, { read: "low", underOnePointTwo: "pressOn", onePointTwoToTwo: "pressOn", overTwo: "holdAndCall" });
  assert.deepEqual(S.interrupts.pauseOn, {
    aboutToEngage: true,
    siege: true,
    cutOff: true,
    newWar: true,
    allyCall: true,
    surrounded: true,
  });
  assert.equal(Object.isFrozen(S.interrupts.pauseOn), true);
});

test("the settings are frozen so no rule can quietly change a test value", () => {
  assert.equal(Object.isFrozen(S), true);
  assert.equal(Object.isFrozen(S.combat.ratioBands[0]), true);
  assert.equal(Object.isFrozen(S.peace.cost), true);
});
