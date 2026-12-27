/*! Open Historia — tests for battle pins on the map © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { ARMY_PIN_GAP_KM, ARMY_PIN_MIN_ZOOM, ARMY_PIN_SPREAD_MOST_KM, battlePinAtWar, battlePinPlaces, pinPxAtZoom } from "./armyPins.js";

// Land only south of lat 40.4366: a slot to the north is in the sea.
const landSouth = (lng, lat) => lat < 40.4366;

const kmBetween = (a, b) => {
  const cos = Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180);
  return Math.hypot((a.lng - b.lng) * 111.32 * cos, (a.lat - b.lat) * 111.32);
};

const battleAt = (id, lng, lat, date = "2016-05-01", regionId = "ESP.4_1") => ({
  id,
  date,
  name: `Battle ${id}`,
  location: { lng, lat, regionId },
  sides: { attacker: { country: "France" }, defender: { country: "Spain" } },
});

const WAR = {
  id: "war-france-spain",
  title: "Franco-Spanish War",
  status: "active",
  sideA: ["France"],
  sideB: ["Spain"],
  startedDate: "2016-01-02",
  endedDate: "",
};

test("a pin stays while its war is not ended, and goes when the war ends", () => {
  const battle = battleAt("b1", -3.5, 40.4);
  assert.equal(battlePinAtWar(battle, [WAR]), true);
  assert.equal(battlePinAtWar(battle, [{ ...WAR, status: "ended", endedDate: "2016-06-01" }]), false);
  assert.equal(battlePinAtWar(battle, [{ ...WAR, status: "ceasefire" }]), true);
  assert.equal(battlePinAtWar(battle, [WAR, { ...WAR, id: "w2", status: "ended" }]), true, "one live war keeps it");
});

test("an old battle is hidden by a new war that began after it, and a battle with no war record stays", () => {
  const old = battleAt("old", -3.5, 40.4, "2015-05-01");
  const fresh = { ...WAR, startedDate: "2016-01-02" };
  assert.equal(battlePinAtWar(old, [fresh]), false);
  assert.equal(battlePinAtWar(battleAt("b", -3.5, 40.4), []), true);
  const other = battleAt("o", -3.5, 40.4);
  other.sides.defender.country = "Portugal";
  assert.equal(battlePinAtWar(other, [WAR]), true);
});

test("pins at the same battle place are spread apart, each near its own place", () => {
  const battle = battleAt("b1", -3.4714, 40.4366);
  const twin = { ...battle, id: "b2" };
  const places = battlePinPlaces([battle, twin]);
  assert.equal(places.length, 2);
  assert.equal(places[0].lng, battle.location.lng, "the first keeps the true place");
  assert.equal(places[0].lat, battle.location.lat);
  const gap = kmBetween(places[0], places[1]);
  assert.ok(gap >= ARMY_PIN_GAP_KM - 0.01, `spread ${gap} km`);
  for (const place of places) {
    assert.ok(kmBetween(place, battle.location) <= ARMY_PIN_SPREAD_MOST_KM + 0.01);
  }
});

test("a pin near an army counter is set apart from it, still near its battle place", () => {
  const battle = battleAt("b1", -3.4714, 40.4366);
  const places = battlePinPlaces([battle], { avoid: [{ lng: -3.4714, lat: 40.4366 }] });
  assert.equal(places.length, 1);
  const gap = kmBetween(places[0], { lng: -3.4714, lat: 40.4366 });
  assert.ok(gap >= ARMY_PIN_GAP_KM - 0.01, `apart ${gap} km from the counter`);
  assert.ok(gap <= ARMY_PIN_SPREAD_MOST_KM + 0.01);
});

test("a slot outside the battle's province is skipped", () => {
  const battle = battleAt("b1", -3.4714, 40.4366);
  const twin = { ...battle, id: "b2" };
  // Only the east half of the province counts as inside.
  const inRegion = (lng, lat, battle) => battle.location.regionId === "ESP.4_1" && lng >= -3.4714;
  const places = battlePinPlaces([battle, twin], { inRegion });
  assert.equal(places.length, 2);
  assert.ok(places[1].lng >= -3.4714 - 1e-9, "second pin stays in the province");
  assert.ok(kmBetween(places[0], places[1]) >= ARMY_PIN_GAP_KM - 0.01);
});

test("a pin is always narrower on screen than the gap between two pins, at every zoom where pins show", () => {
  // Worst case: the equator, where a pixel covers the most ground.
  for (let zoom = ARMY_PIN_MIN_ZOOM; zoom <= 12; zoom += 0.5) {
    const metersPerPixel = 156543.03392 / 2 ** zoom;
    const gapPx = (ARMY_PIN_GAP_KM * 1000) / metersPerPixel;
    const pinPx = pinPxAtZoom(zoom);
    assert.ok(pinPx < gapPx, `zoom ${zoom}: pin ${pinPx.toFixed(2)} px vs gap ${gapPx.toFixed(2)} px`);
  }
});

test("battles at one place inside a small province spread as far as the province allows, still apart", () => {
  const battle = battleAt("b1", -3.4714, 40.4366);
  const twin = { ...battle, id: "b2" };
  // A province only 70 km across: no slot on the first ring fits in it.
  const inRegion = (lng, lat, only) => kmBetween({ lng, lat }, only.location) <= 35;
  const places = battlePinPlaces([battle, twin], { inRegion, mostKm: 24 });
  assert.equal(places.length, 2);
  assert.ok(kmBetween(places[0], places[1]) >= ARMY_PIN_GAP_KM - 0.01);
});

test("pins always sit on land: a slot in the sea is skipped", () => {
  const battle = battleAt("b1", -3.4714, 40.4366);
  const twin = { ...battle, id: "b2" };
  const places = battlePinPlaces([battle, twin], { isLand: landSouth, avoid: [{ lng: -3.4714, lat: 40.0 }] });
  assert.equal(places.length, 2);
  for (const place of places) {
    assert.ok(place.lat < 40.4366, `pin at lat ${place.lat} is not on land`);
  }
  assert.ok(kmBetween(places[0], places[1]) >= ARMY_PIN_GAP_KM - 0.01);
});

test("battles of an ended war give no pins, and only the newest are kept", () => {
  const battle = battleAt("b1", -3.5, 40.4);
  assert.equal(battlePinPlaces([battle], { wars: [{ ...WAR, status: "ended" }] }).length, 0);
  const many = Array.from({ length: 30 }, (_, index) => battleAt(`b${index}`, -3.5 + index * 0.001, 40.4));
  const places = battlePinPlaces(many);
  assert.equal(places.length, 24);
  assert.equal(places[0].battle.id, "b6", "oldest battles beyond the cap are left out");
  assert.equal(places[23].battle.id, "b29");
});
