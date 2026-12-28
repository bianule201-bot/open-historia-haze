/*! Open Historia — Battle System: switch rules and old war gates tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/battleSystem/gate.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { setActiveFeatures, activeTransportMedia, activeWars } from "../gameFeatures.js";
import { airOn, forcesAllowed, forcesOn, frontsOn, naviesOn, warPartsOffBlock } from "../../Game/AI/frontsGate.js";
import { battleSystemOn, battleSystemDateAllowed, battleSystemToggleBlock } from "./gate.js";

const liveArmy = {
  armies: [{ id: "a1", owner: "France", locationId: "r1", men: { infantry: 5000 }, status: "ready" }],
};
const withState = (extra = {}) => ({ wars: [], battleSystem: { ...liveArmy, ...extra } });

test("the Battle System is off unless explicitly enabled, and when on switches every old war part off", () => {
  try {
    setActiveFeatures(null, null);
    assert.equal(battleSystemOn(), false, "the built-in default is off");
    assert.deepEqual(activeWars(), { battlefields: true, air: true, navies: true });
    assert.deepEqual(activeTransportMedia(), ["sea", "land", "air"]);
    assert.equal(frontsOn(), true);

    setActiveFeatures({ battleSystem: { enabled: true } }, null);
    assert.equal(battleSystemOn(), true);
    assert.deepEqual(activeWars(), { battlefields: false, air: false, navies: false });
    assert.deepEqual(activeTransportMedia(), []);
    assert.deepEqual([frontsOn(), airOn(), naviesOn()], [false, false, false], "no old land, air or sea war runs beside it");
    assert.equal(forcesAllowed(), false);
    assert.equal(forcesOn({}), false);
    assert.equal(warPartsOffBlock(), "", "the old wars-off prompt line cannot contradict the Battle System block");

    setActiveFeatures({ battleSystem: { enabled: true } }, { battleSystem: { enabled: false } });
    assert.equal(battleSystemOn(), false, "a game's off overrides its scenario's on");
    assert.equal(frontsOn(), true);
  } finally {
    setActiveFeatures(null, null);
  }
});

test("turning it on is allowed only in 1500-1849 and only when no war is unresolved", () => {
  assert.equal(battleSystemDateAllowed("1500-01-01"), true);
  assert.equal(battleSystemDateAllowed("1849-12-31"), true);
  assert.equal(battleSystemDateAllowed("1499-12-31"), false);
  assert.equal(battleSystemDateAllowed("1850-01-01"), false);
  assert.equal(battleSystemDateAllowed(""), false);

  assert.equal(battleSystemToggleBlock({ date: "1740-05-01", world: { wars: [] } }), "");
  assert.match(battleSystemToggleBlock({ date: "1499-12-31", world: { wars: [] } }), /1500 to 1849/);
  assert.match(battleSystemToggleBlock({ date: "1850-01-01", world: { wars: [] } }), /1500 to 1849/);
  assert.match(battleSystemToggleBlock({ date: "", world: { wars: [] } }), /date is not known/);
  assert.match(battleSystemToggleBlock({ date: "1740-05-01", world: { wars: [{ id: "w1", status: "active" }] } }), /war is still active/);
  assert.match(battleSystemToggleBlock({ date: "1740-05-01", world: { wars: [{ id: "w1", status: "ceasefire" }] } }), /ceasefire/);
  assert.equal(battleSystemToggleBlock({ date: "1740-05-01", world: { wars: [{ id: "w1", status: "ended" }] } }), "", "an ended war is history");
  assert.equal(battleSystemToggleBlock({ date: "1850-01-01", world: { wars: [] }, target: true, current: true }), "", "a state already held is never blocked");
});

test("turning it off is blocked only while Battle System work is alive", () => {
  assert.equal(battleSystemToggleBlock({ date: "1900-01-01", world: withState({ wars: [{ warId: "w1", endedDate: "1742-01-01" }], armies: [] }), target: false, current: true }), "", "the era limit is only for turning it on");
  assert.match(battleSystemToggleBlock({ date: "1740-05-01", world: withState(), target: false, current: true }), /cannot be turned off/);
  assert.equal(battleSystemToggleBlock({ date: "1740-05-01", world: { battleSystem: null }, target: false, current: true }), "");
  assert.equal(battleSystemToggleBlock({ date: "1740-05-01", world: withState({ wars: [{ warId: "w1", endedDate: "1742-01-01" }], armies: [] }), target: false, current: true }), "", "nothing live is left to strand");
  assert.equal(battleSystemToggleBlock({ date: "1740-05-01", world: withState(), target: false, current: false }), "", "already off is never blocked");
});
