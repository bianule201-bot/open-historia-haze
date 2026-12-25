/*! Open Historia — tests for army block spacing © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { ARMY_BLOCK_GAP_KM, ARMY_ICON_PX, ARMY_ICON_SIZE_AT_ZOOM, ARMY_ICON_SIZE, ARMY_NAME_MIN_ZOOM, ARMY_SPREAD_MOST_KM, armyBlockPxAtZoom, spreadArmyPositions } from "./armyMap.js";

// Ground distance in km between two places.
const kmBetween = (a, b) => {
  const cos = Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180);
  return Math.hypot((a.lng - b.lng) * 111.32 * cos, (a.lat - b.lat) * 111.32);
};

const armyAt = (id, lng, lat) => ({ id, lng, lat });

test("a lone army keeps its true place", () => {
  const positions = spreadArmyPositions([armyAt("a", 2, 48)]);
  assert.equal(positions.a.lng, 2);
  assert.equal(positions.a.lat, 48);
});

test("two armies on the same spot are drawn apart, and the same at every zoom", () => {
  const armies = [armyAt("a", 2, 48), armyAt("b", 2, 48)];
  const positions = spreadArmyPositions(armies);
  const gap = kmBetween(positions.a, positions.b);
  assert.ok(gap >= ARMY_BLOCK_GAP_KM - 1e-6, `gap ${gap}km is too small`);
  // The first stays on its true spot; both remain near it.
  assert.equal(positions.a.lng, 2);
  assert.ok(Math.abs(positions.b.lng - 2) < 2);
  assert.ok(Math.abs(positions.b.lat - 48) < 2);
  // The place does not depend on the view: calling again gives the same spot.
  assert.deepEqual(spreadArmyPositions(armies), positions);
});

test("no block is moved farther than the cap from its army", () => {
  const armies = [armyAt("a", -3.7, 40.4), armyAt("b", -3.7, 40.4), armyAt("c", -3.7, 40.4)];
  const positions = spreadArmyPositions(armies);
  for (const army of armies) {
    const km = kmBetween(positions[army.id], army);
    assert.ok(km <= ARMY_SPREAD_MOST_KM + 1, `${army.id}: moved ${km.toFixed(1)} km, past the cap`);
  }
});

test("a crowd of armies is spread so no two blocks cover each other", () => {
  const armies = [
    armyAt("a", 2, 48),
    armyAt("b", 2.01, 48.01),
    armyAt("c", 2.02, 47.99),
    armyAt("d", 1.99, 48.02),
    armyAt("e", 2.0, 47.98),
  ];
  const positions = spreadArmyPositions(armies);
  const ids = Object.keys(positions);
  assert.equal(ids.length, 5);
  for (let i = 0; i < ids.length; i += 1) {
    for (let j = i + 1; j < ids.length; j += 1) {
      const gap = kmBetween(positions[ids[i]], positions[ids[j]]);
      assert.ok(gap >= ARMY_BLOCK_GAP_KM - 1e-6, `${ids[i]} and ${ids[j]} overlap: ${gap}km`);
    }
  }
});

test("slots in the sea are skipped when a land test is given", () => {
  // Land only to the east of lng 2 (the Atlantic is west, where a ring slot would fall).
  const isLand = (lng) => lng > 2.0;
  const armies = [armyAt("a", 2, 48), armyAt("b", 2, 48), armyAt("c", 2, 48)];
  const positions = spreadArmyPositions(armies, { isLand });
  for (const id of Object.keys(positions)) {
    const p = positions[id];
    // Either the army's own place (slot 0, also tested) or a land slot.
    assert.ok(p.lng > 2.0 || (p.lng === 2 && p.lat === 48), `${id} placed in the sea at ${p.lng}`);
  }
  // No two blocks cover each other on land either.
  const ids = Object.keys(positions);
  for (let i = 0; i < ids.length; i += 1) {
    for (let j = i + 1; j < ids.length; j += 1) {
      assert.ok(kmBetween(positions[ids[i]], positions[ids[j]]) >= ARMY_BLOCK_GAP_KM - 1e-6);
    }
  }
});

test("armies with room between them are not moved", () => {
  const armies = [armyAt("a", 2, 48), armyAt("b", 12, 48), armyAt("c", 2, 58)];
  const positions = spreadArmyPositions(armies);
  assert.deepEqual(positions, {
    a: { lng: 2, lat: 48 },
    b: { lng: 12, lat: 48 },
    c: { lng: 2, lat: 58 },
  });
});

test("a block keeps one size at play zoom, and gets smaller (never bigger) when zoomed far out", () => {
  assert.equal(armyBlockPxAtZoom(5), ARMY_ICON_PX);
  assert.equal(armyBlockPxAtZoom(12), ARMY_ICON_PX, "same fixed size when zoomed in");
  assert.ok(armyBlockPxAtZoom(3) < ARMY_ICON_PX, "smaller at low zoom");
  assert.ok(armyBlockPxAtZoom(1) <= armyBlockPxAtZoom(3), "still smaller farther out");
  for (const zoom of [0, 1, 2, 3, 4, 5, 8, 20]) {
    assert.ok(armyBlockPxAtZoom(zoom) > 0 && armyBlockPxAtZoom(zoom) <= ARMY_ICON_PX + 1e-9, `zoom ${zoom}`);
  }
  // The map layer's expression is a zoom interpolation that ends at the fixed size.
  assert.equal(ARMY_ICON_SIZE_AT_ZOOM[0], "interpolate");
  assert.equal(ARMY_ICON_SIZE_AT_ZOOM[ARMY_ICON_SIZE_AT_ZOOM.length - 1], ARMY_ICON_SIZE);
  assert.ok(ARMY_NAME_MIN_ZOOM >= 4, "names hide early when zoomed out");
});

test("empty and bad input give no places", () => {
  assert.deepEqual(spreadArmyPositions([]), {});
  assert.deepEqual(spreadArmyPositions(null), {});
  assert.deepEqual(spreadArmyPositions([{ id: "a", lng: "x", lat: 4 }]), {});
});
