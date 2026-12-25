/*! Open Historia — spacing for army blocks on the map © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Army blocks are drawn one per army at the army's place. Two armies close
// together (two armies of one country at a muster point, enemies meeting, an
// army and a relieving army) used to cover each other. This gives every army a
// place on a small ring around its true spot. The ring is measured in ground
// kilometres, never in screen pixels, so a block sits at the same place on the
// map at every zoom: zooming in or out does not move it. Pure: no map, no
// React; the layer draws what this returns, and the arrow starts from the
// shifted block.

const ARMY_ICON_BASE_PX = 48; // the counter image is 96px at pixelRatio 2
export const ARMY_ICON_SIZE = 0.7; // the icon's size at play zoom: about 34 CSS px (the counter face is about 22 px)
export const ARMY_ICON_PX = ARMY_ICON_BASE_PX * ARMY_ICON_SIZE;
// Zoomed far out, tokens get smaller, never bigger, so they do not crowd the
// map. From ARMY_ICON_HOLD_ZOOM outward a token keeps one fixed size.
const ARMY_ICON_HOLD_ZOOM = 5;
export const ARMY_NAME_MIN_ZOOM = 5; // army names show only from this zoom in
const ICON_STOPS = Object.freeze([[1, 0.32], [3, 0.46], [ARMY_ICON_HOLD_ZOOM, ARMY_ICON_SIZE]]);
export const ARMY_ICON_SIZE_AT_ZOOM = [
  "interpolate", ["linear"], ["zoom"],
  ...ICON_STOPS.flat(),
  24, ARMY_ICON_SIZE,
];
// How far, at most, a token may be moved from its army's true place, in km.
export const ARMY_SPREAD_MOST_KM = 300;
// The free space kept between two tokens' places, in km (about one token and a
// half on the ground at the zoom the war style is usually played at).
export const ARMY_BLOCK_GAP_KM = 100;
// The rough distance an army can march in a turn: drawn as a dotted reach
// circle around the selected army, with a cross on enemy armies inside it.
export const ARMY_REACH_KM = 150;

// The block's drawn size in pixels at a given zoom, from ICON_STOPS:
// never larger than ARMY_ICON_PX, and smaller when zoomed far out.
export const armyBlockPxAtZoom = (zoom) => {
  const z = Number(zoom);
  if (!Number.isFinite(z) || z >= ARMY_ICON_HOLD_ZOOM) return ARMY_ICON_PX;
  if (z <= ICON_STOPS[0][0]) return ARMY_ICON_BASE_PX * ICON_STOPS[0][1];
  for (let index = 1; index < ICON_STOPS.length; index += 1) {
    const [z1, s1] = ICON_STOPS[index];
    const [z0, s0] = ICON_STOPS[index - 1];
    if (z <= z1) {
      const share = (z - z0) / (z1 - z0);
      return ARMY_ICON_BASE_PX * (s0 + (s1 - s0) * share);
    }
  }
  return ARMY_ICON_PX;
};

// A spot `dx` km east and `dy` km south of a place.
const spotAt = (lng, lat, dx, dy) => {
  const cos = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  return {
    lng: Math.max(-180, Math.min(180, lng + dx / (111.32 * cos))),
    lat: Math.max(-90, Math.min(90, lat - dy / 111.32)),
  };
};

const kmBetween = (a, b) => {
  const cos = Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180);
  return Math.hypot((a.lng - b.lng) * 111.32 * cos, (a.lat - b.lat) * 111.32);
};

// Each army's drawn place: { [armyId]: { lng, lat } }. Armies whose blocks
// would come nearer than one gap get a free slot on a ring around where they
// stand; an army with room keeps its true place. `isLand(lng, lat)` (optional)
// keeps every slot on land: a slot in the sea is skipped, and when no slot on
// the rings is on land the army keeps its true place.
export const spreadArmyPositions = (armies, { isLand = null, mostKm = ARMY_SPREAD_MOST_KM } = {}) => {
  const out = {};
  const list = (Array.isArray(armies) ? armies : []).filter((army) => (
    army && army.id
    && Number.isFinite(Number(army.lng))
    && Number.isFinite(Number(army.lat))
  ));
  if (!list.length) return out;
  const land = typeof isLand === "function" ? isLand : null;
  const gapKm = ARMY_BLOCK_GAP_KM;
  const rings = Math.max(1, Math.floor(Number(mostKm) / gapKm)) || 1;
  const capKm = Math.max(gapKm, Number(mostKm) || ARMY_SPREAD_MOST_KM);

  // Slots around the true spot, in km: the spot itself, then rings of 6, 12, 18.
  const slots = [{ dx: 0, dy: 0 }];
  for (let ring = 1; ring <= rings; ring += 1) {
    const count = 6 * ring;
    const radius = gapKm * ring;
    for (let index = 0; index < count; index += 1) {
      const angle = (Math.PI * 2 * index) / count - Math.PI / 2;
      slots.push({ dx: Math.cos(angle) * radius, dy: Math.sin(angle) * radius });
    }
  }

  const placed = [];
  for (const army of list) {
    const lng = Number(army.lng);
    const lat = Number(army.lat);
    let chosen = null;
    for (const slot of slots) {
      if (Math.hypot(slot.dx, slot.dy) > capKm + 1e-6) continue;
      const spot = spotAt(lng, lat, slot.dx, slot.dy);
      if (land && !land(spot.lng, spot.lat)) continue;
      const free = placed.every((other) => kmBetween(other, spot) >= gapKm - 1e-6);
      if (free) {
        chosen = spot;
        break;
      }
    }
    // No free slot (or none on land): the block stays at the army's true place.
    const spot = chosen ?? { lng, lat };
    placed.push(spot);
    out[army.id] = spot;
  }
  return out;
};
