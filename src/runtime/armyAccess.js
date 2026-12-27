/*! Open Historia — military access: land an army may cross, and the way round © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The "army" war style lets an army walk only through land it may enter: its
// own land, its allies' land, the land of an enemy it is at war with, and the
// land of a country that gave it military access (world.agreements, active).
// Anywhere else is closed. An army that has to cross a closed country looks for
// the shortest way round through land it may enter, and the map bends its
// arrow along that way. Pure apart from the reads of world fields; loads under
// plain Node.

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => clean(value).toLowerCase();
const list = (value) => (Array.isArray(value) ? value : []);

const latLngOf = (entry) => {
  const lng = Number(entry?.lng);
  const lat = Number(entry?.lat);
  return Number.isFinite(lng) && Number.isFinite(lat) && lng >= -180 && lng <= 180 && lat >= -90 && lat <= 90
    ? { lng, lat }
    : null;
};

// Rough great-circle distance in kilometres.
export const accessKm = (a, b) => {
  const rad = Math.PI / 180;
  const dLat = ((Number(b?.lat) || 0) - (Number(a?.lat) || 0)) * rad;
  const dLng = ((Number(b?.lng) || 0) - (Number(a?.lng) || 0)) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos((Number(a?.lat) || 0) * rad) * Math.cos((Number(b?.lat) || 0) * rad) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
};

// The countries an army of `owner` may enter: its own, its allies' (an active
// alliance or mutual defence pact), the countries at war with it, and any
// country that gave it military access (active military_access agreement:
// grantee is `owner`, or a reciprocal pact between the two).
export const accessCountriesOf = (world, owner) => {
  const key = fold(owner);
  const out = new Set(key ? [key] : []);
  for (const agreement of list(world?.agreements)) {
    if (fold(agreement?.status) !== "active") continue;
    const type = fold(agreement?.type);
    const parties = list(agreement?.parties).map(fold).filter(Boolean);
    if (type === "alliance" || type === "mutual_defense") {
      if (parties.includes(key)) for (const party of parties) out.add(party);
    }
    if (type === "military_access") {
      if (agreement.reciprocalAccess === true) {
        if (parties.includes(key)) for (const party of parties) out.add(party);
      } else {
        const grantee = fold(agreement.grantee);
        const grantor = fold(agreement.grantor);
        if (grantee === key && grantor) out.add(grantor);
        if (grantor === key && grantee) out.add(grantee);
      }
    }
  }
  for (const war of list(world?.wars)) {
    if (fold(war?.status || "active") !== "active") continue;
    const a = list(war?.sideA).map(fold).filter(Boolean);
    const b = list(war?.sideB).map(fold).filter(Boolean);
    if (a.includes(key)) for (const enemy of b) out.add(enemy);
    if (b.includes(key)) for (const enemy of a) out.add(enemy);
  }
  return out;
};

// A lookup of the country that holds the land at a point: the nearest catalog
// place, with the live ownership map over it. A point with no place within
// 600 km (open sea) gives "". Built once per call; a small grid keeps it fast.
export const makeCountryLookup = (places = [], ownership = {}) => {
  const entries = [];
  for (const place of list(places)) {
    const at = latLngOf(place);
    if (!at) continue;
    const id = clean(place?.id);
    const country = clean(id && Object.prototype.hasOwnProperty.call(ownership, id) ? ownership[id] : place?.country);
    if (country) entries.push({ ...at, country });
  }
  const cell = 2;
  const grid = new Map();
  for (const entry of entries) {
    const key = `${Math.floor(entry.lng / cell)}:${Math.floor(entry.lat / cell)}`;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(entry);
  }
  return (point) => {
    const lng = Number(point?.lng);
    const lat = Number(point?.lat);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return "";
    let best = "";
    let bestKm = 600;
    const cx = Math.floor(lng / cell);
    const cy = Math.floor(lat / cell);
    for (let ring = 0; ring <= 3; ring += 1) {
      for (let dx = -ring; dx <= ring; dx += 1) {
        for (let dy = -ring; dy <= ring; dy += 1) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
          const bucket = grid.get(`${cx + dx}:${cy + dy}`);
          if (!bucket) continue;
          for (const entry of bucket) {
            const km = accessKm({ lng, lat }, entry);
            if (km < bestKm) {
              bestKm = km;
              best = entry.country;
            }
          }
        }
      }
      if (best) return best;
    }
    return best;
  };
};

// Whether the straight line from `from` to `to` stays inside allowed land: no
// point on it lies in a country outside `allowed`. Sampled about every 80 km.
export const segmentAllowed = (lookup, allowed, from, to) => {
  if (typeof lookup !== "function") return true;
  const total = accessKm(from, to);
  const steps = Math.max(1, Math.min(240, Math.ceil(total / 80)));
  for (let index = 0; index <= steps; index += 1) {
    const share = index / steps;
    const point = { lng: from.lng + (to.lng - from.lng) * share, lat: from.lat + (to.lat - from.lat) * share };
    const country = lookup(point);
    if (country && !allowed.has(fold(country))) return false;
  }
  return true;
};

// The way from `from` to `to` through land in `allowed`: [to] when the straight
// line is open, else the shortest way round as waypoints of catalog places and
// ending at `to`. null when the destination is closed, or no way round exists.
// `lookup` caches the country of a point when the caller has one.
export const routeWithAccess = ({ places = [], ownership = {}, allowed, from, to, lookup = null, maxNodes = 140 } = {}) => {
  const a = latLngOf(from);
  const b = latLngOf(to);
  if (!a || !b) return null;
  const catalog = list(places).filter((place) => latLngOf(place));
  if (!catalog.length || !(allowed instanceof Set)) return [{ lng: b.lng, lat: b.lat }];
  const countryAt = lookup || makeCountryLookup(catalog, ownership);
  if (segmentAllowed(countryAt, allowed, a, b)) return [{ lng: b.lng, lat: b.lat }];
  const destCountry = fold(countryAt(b));
  if (destCountry && !allowed.has(destCountry)) return null;
  const direct = accessKm(a, b);
  const reach = direct * 1.8 + 1200;
  const nodes = [];
  for (const place of catalog) {
    const at = latLngOf(place);
    const id = clean(place?.id);
    const country = fold(clean(id && Object.prototype.hasOwnProperty.call(ownership, id) ? ownership[id] : place?.country));
    if (!country || !allowed.has(country)) continue;
    const via = accessKm(a, at) + accessKm(at, b);
    if (via > reach) continue;
    nodes.push({ lng: at.lng, lat: at.lat, via });
  }
  nodes.sort((one, two) => one.via - two.via);
  const kept = nodes.slice(0, maxNodes);
  if (!kept.length) return null;
  // Edges: segmentAllowed between two nodes, or from the start / to the goal.
  const passes = (p, q) => segmentAllowed(countryAt, allowed, p, q);
  const n = kept.length;
  const dist = new Array(n).fill(Infinity);
  const prev = new Array(n).fill(-1);
  const done = new Array(n).fill(false);
  for (let index = 0; index < n; index += 1) {
    if (passes(a, kept[index])) dist[index] = accessKm(a, kept[index]);
    else dist[index] = Infinity;
  }
  // A path that starts off the graph: the start node is settled through `dist`.
  for (let round = 0; round < n; round += 1) {
    let pick = -1;
    let best = Infinity;
    for (let index = 0; index < n; index += 1) {
      if (!done[index] && dist[index] < best) {
        best = dist[index];
        pick = index;
      }
    }
    if (pick < 0) break;
    done[pick] = true;
    for (let next = 0; next < n; next += 1) {
      if (done[next] || next === pick) continue;
      const step = accessKm(kept[pick], kept[next]);
      if (dist[pick] + step >= dist[next]) continue;
      if (!passes(kept[pick], kept[next])) continue;
      dist[next] = dist[pick] + step;
      prev[next] = pick;
    }
  }
  // The best node that reaches the goal; then back along prev.
  let goal = -1;
  let goalCost = Infinity;
  for (let index = 0; index < n; index += 1) {
    if (!Number.isFinite(dist[index])) continue;
    const tail = accessKm(kept[index], b);
    if (dist[index] + tail >= goalCost) continue;
    if (!passes(kept[index], b)) continue;
    goal = index;
    goalCost = dist[index] + tail;
  }
  if (goal < 0) return null;
  const path = [];
  for (let at = goal; at >= 0; at = prev[at]) path.push({ lng: kept[at].lng, lat: kept[at].lat });
  path.reverse();
  // A last waypoint at the goal itself; drop a waypoint on the goal's spot.
  const last = path[path.length - 1];
  if (last && accessKm(last, b) < 5) path.pop();
  path.push({ lng: b.lng, lat: b.lat });
  return path;
};
