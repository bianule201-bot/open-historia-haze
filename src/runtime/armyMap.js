/*! Open Historia — spacing for army blocks on the map © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Army blocks are drawn one per army at the army's place. Two armies close
// together (two armies of one country at a muster point, enemies meeting, an
// army and a relieving army) used to cover each other. This gives every army a
// place on a small ring around its true spot. The ring is measured in ground
// kilometres, never in screen pixels, so a block sits at the same place on the
// map at every zoom: zooming in or out does not move it. Pure: no map, no
// React; the layer draws what this returns, and the arrow starts from the
// shifted block.

const ARMY_ICON_BASE_PX = 64; // the token image is 128px at pixelRatio 2
export const ARMY_ICON_SIZE = 0.65; // the icon's fixed size at every zoom: about 42 CSS px (the soldier rank is about 30 px)
export const ARMY_ICON_PX = ARMY_ICON_BASE_PX * ARMY_ICON_SIZE;
// Blocks show only from this zoom in. Zoomed farther out they are hidden, so
// they never crowd a far view of the map.
export const ARMY_BLOCK_MIN_ZOOM = 3.5;
export const ARMY_NAME_MIN_ZOOM = 5; // army names show only from this zoom in
// The map layer's icon size: one fixed size at every zoom, not tied to zoom.
export const ARMY_ICON_SIZE_AT_ZOOM = ARMY_ICON_SIZE;
// How far, at most, a token may be moved from its army's true place, in km.
export const ARMY_SPREAD_MOST_KM = 300;
// The free space kept between two tokens' places, in km (about one token and a
// half on the ground at the zoom the war style is usually played at).
export const ARMY_BLOCK_GAP_KM = 100;
// The rough distance an army can march in a turn: drawn as a dotted reach
// circle around the selected army, with a cross on enemy armies inside it.
export const ARMY_REACH_KM = 150;

// ---- campaign-map arrows and the glide of a moved block ------------------------
// Movement arrows are drawn like a commander's map: a solid inked stroke that
// bows a little on a long march, ending in a broad barbed head. The bow is in
// ground kilometres so it looks the same at every zoom.
//
// When the event reveal feeds new army places, a block glides from where it was
// drawn to where it now stands, over ARMY_GLIDE_MS, with an ease in and out.
export const ARMY_GLIDE_MS = 720;
// A move this small (in degrees, about 0.2 km) snaps instead of gliding.
export const ARMY_GLIDE_LEAST_DEG = 0.002;

// The drawn path of one movement arrow from `from` to `to`: the bow and the
// path points as [lng, lat], and the straight ground distance in km.
// `bowKm` null picks a gentle bow (none on a short march, up to 45 km on a long
// one), leaning to the left of the line of march. null for an unusable input.
export const campaignArrowShape = (from, to, { bowKm = null, steps = 16 } = {}) => {
  const lng1 = Number(from?.lng);
  const lat1 = Number(from?.lat);
  const lng2 = Number(to?.lng);
  const lat2 = Number(to?.lat);
  if (![lng1, lat1, lng2, lat2].every(Number.isFinite)) return null;
  const cos = Math.max(0.2, Math.cos((((lat1 + lat2) / 2) * Math.PI) / 180));
  const dx = (lng2 - lng1) * 111.32 * cos;
  const dy = (lat2 - lat1) * 111.32;
  const km = Math.hypot(dx, dy);
  if (km < 1e-6) return null;
  const bend = bowKm === null || bowKm === undefined
    ? (km >= 80 ? Math.min(45, km * 0.07) : 0)
    : Math.max(0, Number(bowKm) || 0);
  // The bow leans to the left of the line of march: the normal in km east/north.
  const nx = -dy / km;
  const ny = dx / km;
  const midLng = (lng1 + lng2) / 2 + (nx * bend) / (111.32 * cos);
  const midLat = (lat1 + lat2) / 2 + (ny * bend) / 111.32;
  // A quadratic curve through that middle point: B(0.5) = M fixes the control.
  const cLng = 2 * midLng - 0.5 * (lng1 + lng2);
  const cLat = 2 * midLat - 0.5 * (lat1 + lat2);
  const count = Math.max(2, Math.min(32, Math.round(Number(steps) || 16)));
  const points = [];
  for (let index = 0; index <= count; index += 1) {
    const t = index / count;
    const u = 1 - t;
    points.push([
      u * u * lng1 + 2 * u * t * cLng + t * t * lng2,
      u * u * lat1 + 2 * u * t * cLat + t * t * lat2,
    ]);
  }
  return { points, lengthKm: km };
};

// The ease of the glide: slow at the start and the end, quick in the middle.
export const glideEase = (p) => {
  const t = Math.min(1, Math.max(0, Number(p) || 0));
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
};

// Where a block drawn at `from` sits `p` of the way to `to` (0 to 1, already
// eased by the caller or not — this is plain straight-line blending).
export const glidePlace = (from, to, p) => {
  const t = Math.min(1, Math.max(0, Number(p) || 0));
  const aLng = Number(from?.lng);
  const aLat = Number(from?.lat);
  const bLng = Number(to?.lng);
  const bLat = Number(to?.lat);
  if (![aLng, aLat, bLng, bLat].every(Number.isFinite)) return to ?? from ?? null;
  return { lng: aLng + (bLng - aLng) * t, lat: aLat + (bLat - aLat) * t };
};

// Whether two drawn places are so close that a move between them should snap.
export const placesNeedGlide = (from, to, leastDeg = ARMY_GLIDE_LEAST_DEG) => {
  const aLng = Number(from?.lng);
  const aLat = Number(from?.lat);
  const bLng = Number(to?.lng);
  const bLat = Number(to?.lat);
  if (![aLng, aLat, bLng, bLat].every(Number.isFinite)) return false;
  return Math.abs(bLng - aLng) > leastDeg || Math.abs(bLat - aLat) > leastDeg;
};

// The block's drawn size in pixels at a given zoom: one fixed size whenever
// the block shows, and 0 (hidden) below ARMY_BLOCK_MIN_ZOOM.
export const armyBlockPxAtZoom = (zoom) => {
  const z = Number(zoom);
  if (!Number.isFinite(z) || z < ARMY_BLOCK_MIN_ZOOM) return 0;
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
