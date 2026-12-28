/*! Open Historia — Battle System: food capacity, supply states and cut-off tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/battleSystem/supply.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { BATTLE_SYSTEM_SETTINGS as S } from "./settings.js";
import { normalizeBattleSystemState } from "./state.js";
import { buildRegionGraph } from "./graph.js";
import { advanceBattleSystemDays } from "./movement.js";
import {
  applyDailySupply,
  armyHasSupplyRoute,
  armySupplyDemand,
  battleSystemSupplyState,
  regionIsFriendlyOrOccupied,
} from "./supply.js";

const square = (id, col, lat, owner) => ({
  type: "Feature",
  properties: { id, name: id, owner, typeId: "land" },
  geometry: {
    type: "Polygon",
    coordinates: [[
      [10 + col, lat],
      [11 + col, lat],
      [11 + col, lat + 1],
      [10 + col, lat + 1],
      [10 + col, lat],
    ]],
  },
});

const gridMap = () => ({
  type: "FeatureCollection",
  features: [
    ...Array.from({ length: 5 }, (_, col) => square(`F${col + 1}`, col, 50, "France")),
    ...Array.from({ length: 5 }, (_, col) => square(`A${col + 1}`, col, 49, "Austria")),
  ],
});

// One row of eight regions: F1-F2-A1-A2-A3-A4-A5-A6. France owns only F1 and
// F2, so an army at A3 has no friendly region within four march days.
const chainMap = () => ({
  type: "FeatureCollection",
  features: ["F1", "F2", "A1", "A2", "A3", "A4", "A5", "A6"].map((id, col) =>
    square(id, col, 50, id.startsWith("F") ? "France" : "Austria")),
});

const fullMix = { infantry: 22500, cavalry: 4500, artillery: 3000 };
const infantryOnly = { infantry: 22500, cavalry: 0, artillery: 0 };

const army = (extra = {}) => ({
  id: "fr-1",
  owner: "France",
  name: "Army of France",
  men: fullMix,
  morale: 80,
  supply: "fed",
  locationId: "F5",
  targetId: "",
  formation: "spread",
  stance: "normal",
  status: "ready",
  createdDate: "1740-05-01",
  ...extra,
});

const stateWith = (...armies) => normalizeBattleSystemState({
  version: 1,
  startedDate: "1740-05-01",
  ground: {},
  armies,
});

test("supply shares read as fed at 100%, short at 50-99% and starving below 50%", () => {
  assert.equal(battleSystemSupplyState(1), "fed");
  assert.equal(battleSystemSupplyState(1.2), "fed");
  assert.equal(battleSystemSupplyState(0.99), "short");
  assert.equal(battleSystemSupplyState(0.5), "short");
  assert.equal(battleSystemSupplyState(0.4999), "starving");
  assert.equal(battleSystemSupplyState(0), "starving");
  assert.equal(battleSystemSupplyState(Number.NaN), "starving");
  assert.equal(S.supply.regionCapacityMenPerDay, 30000);
});

test("a massed army goes short while a spread army of the same men eats from two regions", () => {
  const graph = buildRegionGraph(gridMap());
  const massed = advanceBattleSystemDays(
    stateWith(army({ formation: "massed" })),
    { days: 1, startDate: "1740-05-01", graph },
  ).armies[0];
  assert.equal(massed.formation, "massed");
  assert.equal(Number(massed.supplyRatio.toFixed(3)), 0.8, "30,000 men need 37,500 rations; the region gives 30,000");
  assert.equal(massed.supply, "short");

  const spread = advanceBattleSystemDays(
    stateWith(army({ formation: "spread" })),
    { days: 1, startDate: "1740-05-01", graph },
  ).armies[0];
  assert.equal(spread.supply, "fed");
  assert.equal(spread.supplyRatio, 1);
  assert.ok(new Set(spread.corps.map((corps) => corps.regionId)).size > 1, "spread corps draw on two regions");

  const demand = armySupplyDemand({ ...spread, locationId: "F5" });
  assert.equal(demand.totalNeed, 30000);
  assert.equal(demand.byRegion.size, 2);
  assert.equal([...demand.byRegion.values()].reduce((sum, need) => sum + need, 0), 30000);
});

test("armies sharing a region share its food, and the share sets every supply state", () => {
  const graph = buildRegionGraph(gridMap());
  const two = advanceBattleSystemDays(
    stateWith(
      army({ id: "fr-a", men: infantryOnly, locationId: "F1" }),
      army({ id: "fr-b", men: infantryOnly, locationId: "F1" }),
    ),
    { days: 1, startDate: "1740-05-01", graph },
  );
  for (const row of two.armies) {
    assert.equal(Number(row.supplyRatio.toFixed(3)), 0.667);
    assert.equal(row.supply, "short");
  }

  const three = advanceBattleSystemDays(
    stateWith(
      army({ id: "fr-a", men: infantryOnly, locationId: "F1" }),
      army({ id: "fr-b", men: infantryOnly, locationId: "F1" }),
      army({ id: "fr-c", men: infantryOnly, locationId: "F1" }),
    ),
    { days: 1, startDate: "1740-05-01", graph },
  );
  for (const row of three.armies) {
    assert.equal(Number(row.supplyRatio.toFixed(3)), 0.444);
    assert.equal(row.supply, "starving");
  }
});

test("an army with no friendly or occupied region within four march days is cut off", () => {
  const graph = buildRegionGraph(chainMap());
  const near = advanceBattleSystemDays(
    stateWith(army({ men: infantryOnly, locationId: "A2" })),
    { days: 1, startDate: "1740-05-01", graph },
  ).armies[0];
  assert.equal(near.supply, "fed");
  assert.equal(near.cutOffDays, 0);

  let far = advanceBattleSystemDays(
    stateWith(army({ men: infantryOnly, locationId: "A3" })),
    { days: 3, startDate: "1740-05-01", graph },
  );
  assert.equal(far.armies[0].supply, "cutOff");
  assert.equal(far.armies[0].supplyRatio, 0);
  assert.equal(far.armies[0].cutOffDays, 3);

  // A region occupied by the army's country supplies it.
  const occupied = normalizeBattleSystemState({
    ...far,
    occupations: [{ regionId: "A3", legalOwner: "Austria", occupier: "France", kind: "openTown" }],
  });
  const fed = advanceBattleSystemDays(occupied, { days: 1, startDate: "1740-05-04", graph });
  assert.equal(fed.armies[0].supply, "fed");
  assert.equal(fed.armies[0].cutOffDays, 0);
  assert.equal(armyHasSupplyRoute(army({ locationId: "A3" }), { graph }), false);
  assert.equal(armyHasSupplyRoute(army({ locationId: "A3" }), {
    graph,
    occupations: [{ regionId: "A3", legalOwner: "Austria", occupier: "France" }],
  }), true);

  // An occupied region belongs to its occupier, not its legal owner.
  assert.equal(regionIsFriendlyOrOccupied("France", "F1", graph, [
    { regionId: "F1", legalOwner: "France", occupier: "Austria" },
  ]), false);
  assert.equal(regionIsFriendlyOrOccupied("Austria", "F1", graph, [
    { regionId: "F1", legalOwner: "France", occupier: "Austria" },
  ]), true);
});

test("saved ownership overrides change which region can supply an army", () => {
  const map = chainMap();
  const plain = buildRegionGraph(map);
  assert.equal(plain.ownerOf("A3"), "Austria");
  const overridden = buildRegionGraph(map, { owners: { A3: "France" } });
  assert.equal(overridden.ownerOf("A3"), "France");
  const supplied = advanceBattleSystemDays(
    stateWith(army({ men: infantryOnly, locationId: "A3" })),
    { days: 1, startDate: "1740-05-01", graph: overridden },
  ).armies[0];
  assert.equal(supplied.supply, "fed");
  const cut = advanceBattleSystemDays(
    stateWith(army({ men: infantryOnly, locationId: "A3" })),
    { days: 1, startDate: "1740-05-01", graph: plain },
  ).armies[0];
  assert.equal(cut.supply, "cutOff");
});

test("without a map, a known cut-off is kept and food capacity still updates", () => {
  const known = normalizeBattleSystemState({
    armies: [army({ men: infantryOnly, locationId: "A3", supply: "cutOff", supplyRatio: 0, cutOffDays: 3 })],
  });
  const kept = advanceBattleSystemDays(known, { days: 2, startDate: "1740-05-04", graph: null });
  assert.equal(kept.armies[0].supply, "cutOff");
  assert.equal(kept.armies[0].cutOffDays, 5);

  const fedArmy = applyDailySupply([army({ formation: "massed", cutOffDays: 0 })], { graph: null });
  assert.equal(fedArmy[0].supply, "short");
  const wide = applyDailySupply([army({ men: { infantry: 70000, cavalry: 0, artillery: 0 } })], { graph: buildRegionGraph(gridMap()) });
  assert.equal(wide[0].supply, "starving");
});
