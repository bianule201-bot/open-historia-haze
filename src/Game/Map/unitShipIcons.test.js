/*! Open Historia — ship icons on the map: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/Map/unitShipIcons.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { SHIP_ERA_IDS, shipEraOf, shipIconId, syncUnitShipIcons } from "./unitShipIcons.js";

test("the ship look follows the age, in the same four bands as the war at sea", () => {
  assert.equal(shipEraOf("1499-12-31"), 0);
  assert.equal(shipEraOf("1500-01-01"), 1);
  assert.equal(shipEraOf("1849-12-31"), 1);
  assert.equal(shipEraOf("1850-01-01"), 2);
  assert.equal(shipEraOf("1944-12-31"), 2);
  assert.equal(shipEraOf("1945-01-01"), 3);
  assert.equal(shipEraOf("2016-01-31"), 3);
  // An unreadable date falls back to the steam age, never to nothing.
  assert.equal(shipEraOf(""), 2);
});

test("each owner and age gets its own stable icon id", () => {
  assert.equal(shipIconId("Nigeria", 3), "unit-ship:modern:Nigeria");
  assert.equal(shipIconId("France", 1), "unit-ship:sail:France");
  assert.equal(shipIconId("France", 1), shipIconId("France", 1));
  assert.notEqual(shipIconId("France", 1), shipIconId("France", 2));
  assert.notEqual(shipIconId("France", 1), shipIconId("Nigeria", 1));
  assert.equal(SHIP_ERA_IDS.length, 4);
});

test("without a map the sync still names the ship icon for each fleet", () => {
  const icons = syncUnitShipIcons(null, [{ ownerCode: "Nigeria", era: 3, rgb: "rgb(1,2,3)" }]);
  assert.deepEqual(icons, { Nigeria: "unit-ship:modern:Nigeria" });
});
