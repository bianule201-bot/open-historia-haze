/*! Open Historia — tests for army block spacing © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { ARMY_BLOCK_GAP_KM, ARMY_BLOCK_MIN_ZOOM, ARMY_ICON_PX, ARMY_ICON_SIZE_AT_ZOOM, ARMY_ICON_SIZE, ARMY_NAME_MIN_ZOOM, ARMY_SPREAD_MOST_KM, armyBlockPxAtZoom, campaignArrowShape, glideEase, glidePlace, placesNeedGlide, spreadArmyPositions } from "./armyMap.js";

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

test("a block keeps one fixed size at every zoom where it shows, and is hidden below its min zoom", () => {
  for (const zoom of [ARMY_BLOCK_MIN_ZOOM, 5, 8, 12, 20]) {
    assert.equal(armyBlockPxAtZoom(zoom), ARMY_ICON_PX, `fixed size at zoom ${zoom}`);
  }
  for (const zoom of [0, 1, 2, 3, ARMY_BLOCK_MIN_ZOOM - 0.01]) {
    assert.equal(armyBlockPxAtZoom(zoom), 0, `hidden at zoom ${zoom}`);
  }
  // The map layer's icon size is a plain fixed number, not a zoom expression.
  assert.equal(ARMY_ICON_SIZE_AT_ZOOM, ARMY_ICON_SIZE);
  assert.ok(ARMY_NAME_MIN_ZOOM >= ARMY_BLOCK_MIN_ZOOM, "names do not show before the blocks do");
});

test("empty and bad input give no places", () => {
  assert.deepEqual(spreadArmyPositions([]), {});
  assert.deepEqual(spreadArmyPositions(null), {});
  assert.deepEqual(spreadArmyPositions([{ id: "a", lng: "x", lat: 4 }]), {});
});

// ---- campaign-map arrows and the glide ------------------------------------------------

test("a movement arrow is one smooth bowed path from start to end", () => {
  const shape = campaignArrowShape({ lng: 2, lat: 48 }, { lng: 12, lat: 48 });
  assert.ok(shape && shape.points.length >= 3, "a path is drawn");
  assert.deepEqual(shape.points[0], [2, 48], "it starts at the army");
  assert.deepEqual(shape.points[shape.points.length - 1], [12, 48], "it ends at the target");
  assert.ok(shape.lengthKm > 700 && shape.lengthKm < 800);
  // The middle of a long arrow bows off the straight line.
  const middle = shape.points[Math.floor(shape.points.length / 2)];
  assert.ok(Math.abs(middle[1] - 48) > 0.01, "the shaft bows like a drawn campaign stroke");
  // A short move stays straight.
  const short = campaignArrowShape({ lng: 2, lat: 48 }, { lng: 2.2, lat: 48 });
  assert.ok(short.points.every((point) => Math.abs(point[1] - 48) < 1e-9));
  // A fixed bow is used as given; bad input gives nothing.
  const fixed = campaignArrowShape({ lng: 2, lat: 48 }, { lng: 2, lat: 50 }, { bowKm: 0 });
  assert.ok(fixed.points.every((point) => Math.abs(point[0] - 2) < 1e-9));
  assert.equal(campaignArrowShape({ lng: 2, lat: 48 }, { lng: 2, lat: 48 }), null);
  assert.equal(campaignArrowShape(null, { lng: 2, lat: 48 }), null);
});

test("a moved block glides with an ease and small moves snap", () => {
  assert.equal(glideEase(0), 0);
  assert.equal(glideEase(1), 1);
  assert.ok(glideEase(0.5) > 0.49 && glideEase(0.5) < 0.51);
  assert.ok(glideEase(0.25) < 0.25, "slow start");
  const from = { lng: 2, lat: 48 };
  const to = { lng: 4, lat: 50 };
  assert.deepEqual(glidePlace(from, to, 0), from);
  assert.deepEqual(glidePlace(from, to, 1), to);
  assert.deepEqual(glidePlace(from, to, 0.5), { lng: 3, lat: 49 });
  assert.equal(placesNeedGlide({ lng: 2, lat: 48 }, { lng: 2.001, lat: 48 }), false);
  assert.equal(placesNeedGlide({ lng: 2, lat: 48 }, { lng: 3, lat: 48 }), true);
  assert.equal(placesNeedGlide(null, to), false);
});
