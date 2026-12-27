/*! Open Historia — battle pins on the map: which wars keep them, and where they sit © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Battle pins are the crossed-swords marks left where armies fought
// (Map/ArmyLayer.jsx). Two rules live here:
//
//   battlePinAtWar   a pin belongs to its war. A battle is kept while a war
//                    between its two countries that covers its date is not
//                    ended; when the war ends its pins leave the map.
//   battlePinPlaces  pins of one province are spread around their battle
//                    places so they never cover each other: at least
//                    ARMY_PIN_GAP_KM apart on the ground, on every zoom where
//                    the pin layer shows (ARMY_PIN_ICON_SIZE_AT_ZOOM shrinks
//                    the pin when zoomed out, so its drawn width stays smaller
//                    than the gap). Every pin stays inside the province its
//                    battle was fought in and on land, never in the sea.
//
// Pure: no map, no React; loads under Node.

export const ARMY_PIN_GAP_KM = 32; // least ground distance between two pins (or a pin and a counter)
export const ARMY_PIN_SPREAD_MOST_KM = 96; // usual spread: up to 3 rings around the battle place
export const ARMY_PIN_MOST = 24; // newest battles kept
export const ARMY_PIN_MIN_ZOOM = 4;
// The pin image is 64 canvas px at pixelRatio 2; the drawn circle is 46 canvas
// px across, so 23 CSS px at icon-size 1.
export const ARMY_PIN_INK_PX = 23;
// The pin's icon size by zoom. It shrinks when zoomed out so the drawn pin is
// always narrower than the ground gap between two pins, at any latitude.
const PIN_ICON_STOPS = Object.freeze([[4, 0.12], [5, 0.2], [6, 0.34], [7, 0.5]]);
export const ARMY_PIN_ICON_SIZE_AT_ZOOM = [
  "interpolate", ["linear"], ["zoom"],
  ...PIN_ICON_STOPS.flat(),
];

// The pin's drawn circle diameter in CSS px at a given zoom, from the stops.
export const pinPxAtZoom = (zoom) => {
  const z = Number(zoom);
  const stops = PIN_ICON_STOPS;
  if (!Number.isFinite(z) || z >= stops[stops.length - 1][0]) return ARMY_PIN_INK_PX * stops[stops.length - 1][1];
  if (z <= stops[0][0]) return ARMY_PIN_INK_PX * stops[0][1];
  for (let index = 1; index < stops.length; index += 1) {
    const [z1, s1] = stops[index];
    const [z0, s0] = stops[index - 1];
    if (z <= z1) {
      const share = (z - z0) / (z1 - z0);
      return ARMY_PIN_INK_PX * (s0 + (s1 - s0) * share);
    }
  }
  return ARMY_PIN_INK_PX * stops[stops.length - 1][1];
};

const fold = (value) => String(value ?? "").replace(/\s+/g, " ").trim().toLowerCase();
const list = (value) => (Array.isArray(value) ? value : []);

// Whether a war joins these two countries on opposite sides.
const warBetween = (war, first, second) => {
  const a = list(war?.sideA).map(fold);
  const b = list(war?.sideB).map(fold);
  return (a.includes(first) && b.includes(second)) || (b.includes(first) && a.includes(second));
};

// Whether a battle's pin shows: true while a not-ended war between the battle's
// two countries covers its date. With no wars given, or no war record between
// the two sides, the pin stays (old saves and worlds without war records).
export const battlePinAtWar = (battle, wars) => {
  const first = fold(battle?.sides?.attacker?.country);
  const second = fold(battle?.sides?.defender?.country);
  if (!first || !second || first === second) return false;
  const all = list(wars).filter((war) => war && typeof war === "object");
  if (!all.length) return true;
  const matching = all.filter((war) => warBetween(war, first, second));
  if (!matching.length) return true;
  const date = String(battle?.date ?? "");
  return matching.some((war) => {
    if (fold(war.status || "active") === "ended") return false;
    const start = String(war.startedDate ?? "");
    const end = String(war.endedDate ?? "");
    if (start && date && date < start) return false;
    if (end && date && date > end) return false;
    return true;
  });
};

// Ground distance in km between two places.
const kmBetween = (a, b) => {
  const cos = Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180);
  return Math.hypot((a.lng - b.lng) * 111.32 * cos, (a.lat - b.lat) * 111.32);
};

// A spot `dx` km east and `dy` km south of a place.
const spotAt = (lng, lat, dx, dy) => {
  const cos = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  return {
    lng: Math.max(-180, Math.min(180, lng + dx / (111.32 * cos))),
    lat: Math.max(-90, Math.min(90, lat - dy / 111.32)),
  };
};

// The pins to draw, oldest first: [{ battle, lng, lat }]. Battles of a war
// that has ended are left out. Pins whose places are nearer than `gapKm` to
// another pin or to an `avoid` place (the army counters) get a free slot on a
// small ring around their own battle place (at most `mostKm` away, and further
// if no free slot is inside the province yet); `inRegion(lng, lat, battle)`
// (optional) says whether a spot is in the province of the battle, and a slot
// outside it is skipped; `isLand(lng, lat)` (optional) says whether a spot is
// on land, and a slot in the sea is skipped. All places are on the ground, so
// a pin never moves when the map is zoomed.
export const battlePinPlaces = (battles, {
  wars = null,
  inRegion = null,
  isLand = null,
  avoid = [],
  most = ARMY_PIN_MOST,
  gapKm = ARMY_PIN_GAP_KM,
  mostKm = ARMY_PIN_SPREAD_MOST_KM,
} = {}) => {
  const list0 = list(battles).filter((battle) => (
    battle && typeof battle === "object" && battle.id
    && (wars === null || battlePinAtWar(battle, wars))
  ));
  const kept = list0.slice(-Math.max(1, Math.round(Number(most) || ARMY_PIN_MOST)));
  const gap = Math.max(1, Number(gapKm) || ARMY_PIN_GAP_KM);
  const capKm = Math.max(gap, Number(mostKm) || ARMY_PIN_SPREAD_MOST_KM);
  // Rings up to four times the usual spread: a crowded small province still
  // gets its pins apart before the true place is used as a last resort.
  const searchKm = capKm * 4;
  const rings = Math.max(1, Math.floor(searchKm / gap));
  const slots = [{ dx: 0, dy: 0 }];
  for (let ring = 1; ring <= rings; ring += 1) {
    const count = 6 * ring;
    const radius = gap * ring;
    for (let index = 0; index < count; index += 1) {
      const angle = (Math.PI * 2 * index) / count - Math.PI / 2;
      slots.push({
        dx: Math.round(Math.cos(angle) * radius * 100) / 100,
        dy: Math.round(Math.sin(angle) * radius * 100) / 100,
      });
    }
  }
  const land = typeof isLand === "function" ? isLand : null;
  const placed = list(avoid)
    .map((place) => ({ lng: Number(place?.lng), lat: Number(place?.lat) }))
    .filter((place) => Number.isFinite(place.lng) && Number.isFinite(place.lat));
  const out = [];
  for (const battle of kept) {
    const lng = Number(battle?.location?.lng);
    const lat = Number(battle?.location?.lat);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    const inside = typeof inRegion === "function"
      ? (spot) => inRegion(spot.lng, spot.lat, battle)
      : () => true;
    let chosen = null;
    for (const slot of slots) {
      if (Math.hypot(slot.dx, slot.dy) > searchKm + 1e-6) continue;
      const spot = spotAt(lng, lat, slot.dx, slot.dy);
      if (!inside(spot)) continue;
      if (land && !land(spot.lng, spot.lat)) continue;
      if (placed.every((other) => kmBetween(other, spot) >= gap - 1e-6)) {
        chosen = spot;
        break;
      }
    }
    // No free slot inside the province (or too many pins in one spot): keep
    // the battle's true place.
    const spot = chosen ?? { lng, lat };
    placed.push(spot);
    out.push({ battle, lng: spot.lng, lat: spot.lat });
  }
  return out;
};
