/*! Open Historia — Battle System: the test values every rule reads © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// One place for every number of the Battle System. The system works on every
// date; the date (or the scenario's Era setting) picks one of four era models
// and rule sets here. The engine reads the values and hard-codes none of them.
// All values are test values until play proves them.
//
// Shares are fractions of one thing: a share of monthly income is 0.01 for one
// percent. Times are in days unless the key says otherwise.

const deepFreeze = (value) => {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
};

export const BATTLE_SYSTEM_SETTINGS = deepFreeze({
  version: 1,

  // Era models and the rules that differ by era. The index is
  // runtime/unitMotion.js eraOf(date, eraSetting): 0 before 1500, 1 1500 to
  // 1850, 2 1850 to 1945, 3 from 1945. The key names the map marker model.
  era: {
    active: "all dates",
    eras: {
      0: {
        key: "medieval", label: "Before 1500", gdpPerCapita: 400,
        warStartShare: 0.2, arrivalIntervalDays: 45, arrivalShareEveryInterval: 0.2,
      },
      1: {
        key: "gunpowder", label: "1500 to 1850", gdpPerCapita: 700,
        warStartShare: 0.3, arrivalIntervalDays: 30, arrivalShareEveryInterval: 0.2,
      },
      2: {
        key: "laterGunpowder", label: "1850 to 1945", gdpPerCapita: 2000,
        warStartShare: 0.35, arrivalIntervalDays: 21, arrivalShareEveryInterval: 0.25,
      },
      3: {
        key: "modern", label: "From 1945", gdpPerCapita: 8000,
        warStartShare: 0.5, arrivalIntervalDays: 14, arrivalShareEveryInterval: 0.25,
      },
    },
  },

  money: {
    // Cost to raise 1,000 men, as a share of one month's national income.
    raiseCostPerThousand: { infantry: 0.01, cavalry: 0.016, artillery: 0.02 },
    // Cost each day to keep 1,000 men, as a share of one month's national income.
    dailyUpkeepPerThousand: { infantry: 0.00015, cavalry: 0.00024, artillery: 0.0003 },
    // "What money can pay": all armies' daily upkeep may use at most this share
    // of one month's national income.
    maxUpkeepShareOfMonthlyIncome: 0.5,
    // No refund on disbanding.
    disbandRefundShare: 0,
    // Replacements draw from the available pool and cost this share of a new man's cost.
    replacementRaiseCostShare: 0.5,
  },

  mobilisation: {
    rates: { professional: 0.01, conscription: 0.03, massLevy: 0.05 },
    defaultMix: { infantry: 0.75, cavalry: 0.15, artillery: 0.1 },
    arrivalShareEveryInterval: 0.2,
    arrivalIntervalDays: 30,
    // Losses come back slowly, only while an army is fed and not marching.
    recoveryShareEveryInterval: 0.1,
    recoveryIntervalDays: 30,
  },

  movement: {
    roadDaysPerRegion: 2,
    roughDaysPerRegion: 3,
    veryRoughDaysPerRegion: 4,
    // A spread army's corps stay this close in march days.
    spreadCorpsWithinMarchDays: 2,
    // A friendly army this close in march days joins a battle.
    joinBattleWithinMarchDays: 2,
    // At the default 10% artillery share. It scales with the share, capped at 0.5.
    artilleryExtraDaysPerRegionAtDefault: 0.25,
    artilleryExtraDaysMost: 0.5,
    // Map markers: at and above this zoom armies show blocks; below it, a badge.
    map: {
      zoomedInFromZoom: 5,
    },
  },

  supply: {
    regionCapacityMenPerDay: 30000,
    rationPerManPerDay: 1,
    massedRationFactor: 1.25,
    // Fed at or above 100% of need, short at 50-99%, starving below 50%.
    fedShare: 1,
    shortShare: 0.5,
    multipliers: { fed: 1, short: 0.8, starving: 0.6 },
    cutOffAfterMarchDaysWithoutSupply: 4,
    // What an occupied region gives its occupier and leaves its legal owner.
    occupierIncomeShare: 0.5,
    ownerIncomeShare: 0,
  },

  intel: {
    // Strength error either side of the estimate, as a share of the estimate.
    error: { unscouted: 0.4, cavalry: 0.15, spy: 0.05 },
    cavalryRangeRegions: 2,
    cavalryRangeRoughRegions: 1,
    roundMenTo: 500,
    freshDays: 3,
    staleExtraErrorPerDay: 0.1,
    staleErrorMost: 0.4,
    // Each stance reads the band differently; none reads the true strength.
    readByStance: { cautious: "high", normal: "middle", allOut: "low" },
  },

  combat: {
    randomSwing: 0.2,
    defendingGoodGroundMultiplier: 1.25,
    massedStrengthMultiplier: 1.1,
    spreadSurprisedStrengthMultiplier: 0.85,
    spreadNeedsCavalryShareToAvoidSurprise: 0.1,
    // Artillery adds 1% strength for each 1% of the army that is artillery, up to 10%.
    artilleryStrengthPerShare: 1,
    artilleryStrengthBonusMost: 0.1,
    // The same share speeds occupation, up to 30%.
    artilleryOccupationSpeedPerShare: 1,
    artilleryOccupationBonusMost: 0.3,
    cavalryPursuitShare: 0.15,
    enemyCavalryCoverShare: 0.15,
    pursuitExtraLoserLoss: 0.05,
    // Winner strength divided by loser strength, after all modifiers and the roll.
    ratioBands: [
      { from: 1, below: 1.25, winnerLoss: 0.12, loserLoss: 0.15, winnerMorale: 0, loserMorale: -10 },
      { from: 1.25, below: 2, winnerLoss: 0.08, loserLoss: 0.2, winnerMorale: 5, loserMorale: -20 },
      { from: 2, below: null, winnerLoss: 0.05, loserLoss: 0.35, winnerMorale: 10, loserMorale: -35 },
    ],
    // When the loser cannot get away in time.
    rearguardShareOfInfantry: 0.2,
    rearguardHoldsDays: 1,
    // A surrounded AI army fights unless it is starving or below this morale.
    surrenderBelowMorale: 20,
    // Small clashes in the same region and day make one battle; no second battle within this many regions.
    groupClashesWithinRegions: 1,
  },

  morale: {
    most: 100,
    start: 80,
    least: 0,
    recoverPerDayWhenFedAndResting: 2,
  },

  // Estimated enemy strength divided by ours. "call" sends the nearest
  // friendly army within four regions, or asks an ally; "hold" stays in place.
  stance: {
    cautious: { read: "high", underOnePointTwo: "pressOn", onePointTwoToTwo: "retreat", overTwo: "retreat" },
    normal: { read: "middle", underOnePointTwo: "pressOn", onePointTwoToTwo: "holdAndCall", overTwo: "retreat" },
    allOut: { read: "low", underOnePointTwo: "pressOn", onePointTwoToTwo: "pressOn", overTwo: "holdAndCall" },
    callWithinRegions: 4,
  },

  occupation: {
    days: { openTown: 3, garrisoned: 10, fortress: 30 },
    // A region's kind follows the map: a fortress tag or kind is a fortress, a
    // capital, garrison tag or this many people is garrisoned, the rest an open town.
    garrisonedFromPopulation: 250000,
    fortressFromPopulation: 750000,
    // A battle in the region pauses progress; an occupying army that leaves
    // before the work is done resets it.
  },

  revolt: {
    dailyChance: 0.005,
    supportHighThreshold: 60,
    supportHighFactor: 1.5,
    supportLowThreshold: 30,
    supportLowFactor: 0.5,
    immunityDaysAfterRevolt: 30,
    maxPerDay: 1,
  },

  warSupport: {
    min: 0,
    max: 100,
    startAttacker: 55,
    startDefender: 65,
    claimGoalBonus: 5,
    battleWin: 2,
    battleWinBig: 4,
    battleLoss: -3,
    battleLossBig: -6,
    bigBattleRatio: 1.25,
    regionFirstOccupiedLoss: -2,
    regionLossMostPer30Days: -6,
    regionLossPeriodDays: 30,
    capitalOccupiedExtraLoss: -8,
    capitalRetakenGain: 5,
    armySurrenderedLoss: -4,
    starvingPerDay: -1,
    cutOffPerDay: -1,
    longWarLoss: -5,
    longWarAfterMonths: 12,
    eventLossMostPer30Days: -15,
    eventLossPeriodDays: 30,
    seekTermsBelow: 30,
    mustAcceptAt: 0,
  },

  peace: {
    // "War points" are earned by what a side holds and has won.
    pointsPerOccupiedOrdinaryRegion: 1,
    pointsPerOccupiedCapital: 3,
    pointsPerBigVictory: 1,
    bigVictoryRatio: 1.25,
    // Cost of a demand, in war points. Occupied land is cheaper than land never taken.
    cost: {
      annexOccupied: 1,
      annexOccupiedCapital: 3,
      annexUnoccupiedClaimed: 4,
      annexUnoccupiedClaimedCapital: 6,
      annexUnoccupiedUnclaimed: 8,
      annexUnoccupiedUnclaimedCapital: 10,
      returnRegion: 0,
      tradeRebatePerOccupiedRegionGivenBack: 1,
    },
    // AI acceptance by its support. Demands above all earned points are always refused.
    noDemandsAtOrAboveSupport: 60,
    acceptHalfPointsBelowSupport: 60,
    acceptAllPointsBelowSupport: 30,
    forcedAcceptAtSupport: 0,
    // Every point of demand above this share of earned points angers other countries.
    greedyShareOfPoints: 0.5,
    greedyRelationLossPerPoint: 1,
    greedyRelationLossMost: -10,
    greedyUnoccupiedExtraLossPerRegion: -2,
  },

  replay: {
    // A steady replay: long enough to read the lines, the advance and the smoke.
    durationSeconds: 22,
    phases: ["deploy", "fireAndAdvance", "clashAndFlank", "lineBreaks", "loserRetreats"],
    // Share of the replay each phase takes, in the order above.
    phaseShares: {
      deploy: 0.14,
      fireAndAdvance: 0.26,
      clashAndFlank: 0.2,
      lineBreaks: 0.16,
      loserRetreats: 0.24,
    },
    maxArmiesPerSide: 8,
    // Blocks scale with the men on each side, within readable limits. More,
    // smaller blocks fill the field like a real order of battle. Each side
    // always has more infantry blocks than cavalry, and more cavalry than guns.
    menPerUnit: 850,
    minUnitsPerSide: 6,
    maxUnitsPerSide: 56,
    armsMostShare: { cavalry: 0.2, artillery: 0.1 },
    // Units start in their pre-arranged positions; the opening only dresses
    // the ranks a short step into line.
    prePositionStep: 16,
    // A large side with no recorded call-up holds some blocks as a reserve wave.
    reserveFromUnits: 14,
    reserveShare: 0.18,
    reserveMost: 5,
    maxArtilleryUnits: 6,
    reinforcementTravelSeconds: 2.2,
    reserveArriveShare: 0.35,
    mapWidth: 1200,
    mapHeight: 860,
    lineGapY: 168,
    lineDepth: 58,
    lineBendMost: 74,
    advanceDistance: 34,
    flankSwing: 170,
    retreatMargin: 90,
    shatterSeconds: 0.8,
    shatterPieces: 7,
    terrainKinds: ["plains", "riverValley", "hills", "forest", "marsh"],
    // Formations each arm can take, with how far that formation pushes in the
    // advance and how much its blocks tilt off the bent front.
    formations: {
      infantry: ["line", "column", "square", "echelon"],
      cavalry: ["wedge", "line"],
      artillery: ["battery"],
      advance: { line: 1, column: 1.16, square: 0.88, echelon: 1.08, wedge: 1.34, battery: 0.72 },
      angleJitter: 8,
      advanceDelayMost: 0.32,
    },
    // Lingering smoke clouds on the gunpowder battlefields, and how fast they
    // drift across the map.
    smokeClouds: { medieval: 0, gunpowder: 14, laterGunpowder: 20 },
    smokeCloudSpeed: 0.15,
    // Battle styles by date. The first two eras under 1500 are sword and
    // cavalry; 1500-1849 is Napoleonic gunpowder; 1850 and after is later
    // gunpowder with looser lines and longer-range rifle fire.
    eraStyles: {
      medieval: { lineSpread: 0.68, rankShare: 0.3, advanceDistance: 58, cavalryCharge: 1.9, cannon: false, musket: false, volleyRange: 0 },
      gunpowder: { lineSpread: 0.78, rankShare: 0.4, advanceDistance: 34, cavalryCharge: 1, cannon: true, musket: true, volleyRange: 26 },
      laterGunpowder: { lineSpread: 0.92, rankShare: 0.46, advanceDistance: 26, cavalryCharge: 1, cannon: true, musket: true, volleyRange: 66 },
    },
  },

  allies: {
    // Trust runs 0-100. Commitment follows trust: full, limited, wavering.
    trustStart: 60,
    trustMin: 0,
    trustMax: 100,
    fullFromTrust: 60,
    limitedFromTrust: 30,
    // A full ally joins; a limited ally holds and gives less; a wavering ally
    // refuses. Every refusal or hold costs trust.
    joinTrustGain: 5,
    holdTrustCost: 5,
    refuseTrustCost: 15,
    // A limited ally only defends its own ground and capital.
    limitedDefendsOwnGroundOnly: true,
  },

  ai: {
    priorities: ["defendCapital", "rescueCutOffArmy", "attackWeakerEnemy", "gatherAndFeed"],
    // An army is "weaker" only through the same estimated range the player sees.
    weakerRatio: 1.2,
    // The capital is threatened when an enemy is this many land borders away.
    capitalThreatRegions: 1,
    // A rescuing army may be this many land borders from the cut-off army.
    rescueWithinRegions: 4,
    // An attack is planned only against an enemy this many march days away.
    attackWithinMarchDays: 6,
    // Idle, fed armies gather on the largest friendly army within this distance.
    gatherWithinRegions: 3,
  },

  // Each pause type can be switched on or off by the player. A switched-off
  // threat becomes a notice instead of stopping the time skip.
  interrupts: {
    pauseOn: {
      aboutToEngage: true,
      siege: true,
      cutOff: true,
      newWar: true,
      allyCall: true,
      surrounded: true,
    },
  },
});
