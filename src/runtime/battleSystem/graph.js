/*! Open Historia — Battle System: the land graph armies march on © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The map read as the Battle System needs it: one node per land region, one
// edge where two regions share a land border (the map's own shapes, through
// the shared atlas reader), and how many days it takes to enter a region.
//
// Ground is road by default. A scenario's region type can make its regions
// rough or very rough through its existing Pathfinding Speed rule, or
// impassable when the type is impassable or water. A saved ground override on
// world.battleSystem.ground wins over the type rule. No names are matched to
// guess terrain.
//
// No model, feature switch or browser is imported here. Pure, and runs under
// bare Node.

import { buildAtlas } from "../forces/atlas.js";
import { isWaterType, normalizeRegionTypes, waterTypeIds } from "../regionTypes.js";
import { BATTLE_SYSTEM_SETTINGS } from "./settings.js";

const S = BATTLE_SYSTEM_SETTINGS.movement;
const GROUND_KINDS = new Set(["road", "rough", "veryRough", "impassable"]);
const GROUND_DAYS = Object.freeze({
  road: S.roadDaysPerRegion,
  rough: S.roughDaysPerRegion,
  veryRough: S.veryRoughDaysPerRegion,
  impassable: Infinity,
});

const clean = (value, most = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
const number = (value, fallback = 0) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

// The runtime regions file, or a list of engine rows, as rows the atlas reads:
// { id, name, typeId, geometry }. Features without a polygon are skipped.
export const regionsFromMap = (source) => {
  const features = Array.isArray(source?.features)
    ? source.features
    : Array.isArray(source) ? source : [];
  const rows = [];
  const seen = new Set();
  for (const feature of features) {
    if (!feature || typeof feature !== "object") continue;
    const props = feature.properties && typeof feature.properties === "object" ? feature.properties : feature;
    const id = clean(
      props.id ?? props.GID_1 ?? props.gid_1 ?? props.HASC_1 ?? feature.id ?? "",
    );
    const geometry = feature.geometry;
    if (!id || seen.has(id)) continue;
    if (!geometry || (geometry.type !== "Polygon" && geometry.type !== "MultiPolygon")) continue;
    const row = {
      id,
      name: clean(props.name ?? props.NAME_1 ?? props.name_1 ?? "") || id,
      owner: clean(props.owner ?? props.OWNER ?? props.country ?? ""),
      geometry,
    };
    const typeId = clean(props.typeId ?? props.TYPE_ID ?? "");
    if (typeId) row.typeId = typeId;
    const population = Number(props.population);
    if (Number.isFinite(population) && population > 0) row.population = population;
    if (props.capital === true || props.capital === "primary" || props.capital === "true") row.capital = true;
    const kind = clean(props.kind ?? props.KIND ?? "");
    if (kind) row.kind = kind;
    if (props.tags !== undefined) row.tags = props.tags;
    seen.add(id);
    rows.push(row);
  }
  return rows;
};

const typeGround = (type) => {
  if (!type) return "road";
  const speed = number(type.pathfindingSpeed, 1);
  if (isWaterType(type) || type.passable === false || speed <= 0) return "impassable";
  if (speed < 0.5) return "veryRough";
  if (speed < 1) return "rough";
  return "road";
};

// The extra days artillery adds to each region entered. It is the default
// extra at the default artillery share, scaled with the army's share, capped.
export const artilleryExtraDays = (share = 0) => {
  const normalShare = number(BATTLE_SYSTEM_SETTINGS.mobilisation?.defaultMix?.artillery, 0.1);
  const own = Math.max(0, Math.min(1, number(share, 0)));
  if (own <= 0 || normalShare <= 0) return 0;
  return Math.min(S.artilleryExtraDaysMost, S.artilleryExtraDaysPerRegionAtDefault * (own / normalShare));
};

export const artilleryShareOfMen = (men) => {
  const infantry = Math.max(0, number(men?.infantry, 0));
  const cavalry = Math.max(0, number(men?.cavalry, 0));
  const artillery = Math.max(0, number(men?.artillery, 0));
  const total = infantry + cavalry + artillery;
  return total > 0 ? artillery / total : 0;
};

// Read a map into a region graph.
//   source       GeoJSON FeatureCollection or engine rows with geometry
//   regionTypes  world.regionTypes (runtime/regionTypes.js)
//   ground       saved overrides { regionId: kind }
//   owners       saved ownership overrides { regionId: country }
//   map          optional map measure for non-default projections
// City marks for the graph's built-in map: the map's cities file names the
// capitals (and how many people live in each town) by point, with no region id.
// Each mark is placed in its region by the atlas below.
const cityMarksFrom = (cities) => {
  const features = Array.isArray(cities?.features) ? cities.features : Array.isArray(cities) ? cities : [];
  const marks = [];
  for (const feature of features) {
    if (!feature || typeof feature !== "object") continue;
    const props = feature.properties && typeof feature.properties === "object" ? feature.properties : feature;
    const point = feature.geometry?.type === "Point" ? feature.geometry.coordinates : [props.lng ?? props.lon, props.lat];
    const lng = Number(point?.[0]);
    const lat = Number(point?.[1]);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    const flag = props.capital;
    const capital = flag === true || ["primary", "capital", "true"].includes(clean(flag).toLowerCase());
    const population = Number(props.population);
    marks.push({ lng, lat, capital, population: Number.isFinite(population) && population > 0 ? population : 0 });
  }
  return marks;
};

export const buildRegionGraph = (source, { regionTypes = [], ground = null, owners = null, map = null, cities = null } = {}) => {
  const rows = regionsFromMap(source);
  const types = normalizeRegionTypes(regionTypes);
  const byType = new Map(types.map((type) => [clean(type.id), type]));
  const overrides = ground && typeof ground === "object" && !Array.isArray(ground) ? ground : {};
  const ownerOverrides = owners && typeof owners === "object" && !Array.isArray(owners) ? owners : {};
  const ownersById = new Map(rows.map((row) => [row.id, clean(row.owner)]));
  const rowsById = new Map(rows.map((row) => [row.id, row]));
  const atlas = buildAtlas(rows, { water: waterTypeIds(types), map });
  const regions = new Map();
  const ids = [];
  for (const record of atlas.regions) {
    const override = clean(overrides[record.id]);
    const groundKind = GROUND_KINDS.has(override)
      ? override
      : typeGround(byType.get(clean(record.typeId)));
    const point = Array.isArray(record.at) && record.at.length >= 2
      ? [number(record.at[0], 0), number(record.at[1], 0)]
      : null;
    const sourceRow = rowsById.get(record.id) ?? {};
    regions.set(record.id, {
      id: record.id,
      name: record.name || record.id,
      typeId: record.typeId,
      owner: clean(ownerOverrides[record.id] ?? ownersById.get(record.id)),
      ground: groundKind,
      days: GROUND_DAYS[groundKind],
      at: point,
      neighbours: [],
      ...(sourceRow.population ? { population: sourceRow.population } : null),
      ...(sourceRow.capital ? { capital: true } : null),
      ...(sourceRow.kind ? { kind: sourceRow.kind } : null),
      ...(sourceRow.tags !== undefined ? { tags: sourceRow.tags } : null),
    });
    ids.push(record.id);
  }

  // A built-in map's regions have no capital or population of their own, so
  // read both from its cities: a region's population is its towns' people,
  // and each owner's largest capital town marks its capital region (a map
  // whose regions already name their capitals keeps them).
  const cityMarks = cityMarksFrom(cities);
  if (cityMarks.length > 0) {
    const explicitCapitalOwners = new Set();
    for (const region of regions.values()) {
      if (region.capital && region.owner) explicitCapitalOwners.add(clean(region.owner).toLowerCase());
    }
    const populationByRegion = new Map();
    const capitalByOwner = new Map();
    for (const mark of cityMarks) {
      const index = atlas.regionAt(mark.lng, mark.lat);
      const record = index >= 0 ? atlas.regions[index] : null;
      if (!record) continue;
      const region = regions.get(record.id);
      if (!region) continue;
      if (mark.population > 0) {
        populationByRegion.set(record.id, (populationByRegion.get(record.id) ?? 0) + mark.population);
      }
      if (!mark.capital || !region.owner) continue;
      const ownerKey = clean(region.owner).toLowerCase();
      if (explicitCapitalOwners.has(ownerKey)) continue;
      const prior = capitalByOwner.get(ownerKey);
      if (!prior || mark.population > prior.population) {
        capitalByOwner.set(ownerKey, { regionId: record.id, population: mark.population });
      }
    }
    for (const [regionId, population] of populationByRegion) {
      const region = regions.get(regionId);
      if (region && !region.population) region.population = population;
    }
    for (const entry of capitalByOwner.values()) {
      const region = regions.get(entry.regionId);
      if (region) region.capital = true;
    }
  }

  const linked = new Set();
  for (const link of atlas.links) {
    if (link.kind !== "land") continue;
    const a = atlas.regions[link.a]?.id;
    const b = atlas.regions[link.b]?.id;
    if (!a || !b || a === b) continue;
    const ra = regions.get(a);
    const rb = regions.get(b);
    if (!ra || !rb) continue;
    const key = a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
    if (linked.has(key)) continue;
    linked.add(key);
    ra.neighbours.push(b);
    rb.neighbours.push(a);
  }
  for (const region of regions.values()) region.neighbours.sort();

  return {
    ids,
    regions,
    size: regions.size,
    has: (regionId) => regions.has(clean(regionId)),
    regionOf: (regionId) => regions.get(clean(regionId)) ?? null,
    groundOf: (regionId) => regions.get(clean(regionId))?.ground ?? "impassable",
    baseDaysOf: (regionId) => regions.get(clean(regionId))?.days ?? Infinity,
    neighboursOf: (regionId) => [...(regions.get(clean(regionId))?.neighbours ?? [])],
    centreOf: (regionId) => regions.get(clean(regionId))?.at?.slice() ?? null,
    nameOf: (regionId) => regions.get(clean(regionId))?.name || clean(regionId),
    ownerOf: (regionId) => regions.get(clean(regionId))?.owner ?? "",
  };
};

// How many days an army with this artillery share takes to enter a region.
export const marchDaysForRegion = (graph, regionId, artilleryShare = 0) => {
  const region = graph?.regionOf?.(regionId);
  if (!region || region.ground === "impassable") return Infinity;
  return region.days + artilleryExtraDays(artilleryShare);
};

class MinHeap {
  constructor() {
    this.items = [];
  }

  get size() {
    return this.items.length;
  }

  push(days, id) {
    const items = this.items;
    items.push([days, id]);
    let at = items.length - 1;
    while (at > 0) {
      const parent = (at - 1) >> 1;
      if (!this.before(items[at], items[parent])) break;
      [items[at], items[parent]] = [items[parent], items[at]];
      at = parent;
    }
  }

  pop() {
    const items = this.items;
    if (items.length === 0) return null;
    const first = items[0];
    const last = items.pop();
    if (items.length > 0) {
      items[0] = last;
      let at = 0;
      for (;;) {
        const left = at * 2 + 1;
        const right = left + 1;
        let best = at;
        if (left < items.length && this.before(items[left], items[best])) best = left;
        if (right < items.length && this.before(items[right], items[best])) best = right;
        if (best === at) break;
        [items[at], items[best]] = [items[best], items[at]];
        at = best;
      }
    }
    return first;
  }

  before(one, other) {
    return one[0] < other[0] - 1e-12 || (Math.abs(one[0] - other[0]) <= 1e-12 && one[1] < other[1]);
  }
}

// Shortest path by march days, entering each region with this army's artillery
// pace. Returns { ok, path, days, reason }, where path lists the regions
// entered after the start, ending at the target. Never enters an impassable
// region. A target equal to the start has an empty path and 0 days.
export const findMarchPath = (graph, fromId, toId, { artilleryShare = 0 } = {}) => {
  const from = clean(fromId);
  const to = clean(toId);
  const start = graph?.regionOf?.(from);
  const target = graph?.regionOf?.(to);
  if (!start || !target) return { ok: false, path: [], days: Infinity, reason: "unknownRegion" };
  if (from === to) return { ok: true, path: [], days: 0, reason: "" };
  if (target.ground === "impassable") return { ok: false, path: [], days: Infinity, reason: "impassable" };

  const best = new Map([[from, 0]]);
  const previous = new Map();
  const visited = new Set();
  const heap = new MinHeap();
  heap.push(0, from);
  while (heap.size > 0) {
    const [days, at] = heap.pop();
    if (visited.has(at)) continue;
    visited.add(at);
    if (at === to) break;
    for (const next of graph.neighboursOf(at)) {
      if (visited.has(next)) continue;
      const region = graph.regionOf(next);
      if (!region || region.ground === "impassable") continue;
      const cost = marchDaysForRegion(graph, next, artilleryShare);
      if (!Number.isFinite(cost)) continue;
      const total = days + cost;
      const known = best.get(next);
      if (known === undefined || total < known - 1e-12) {
        best.set(next, total);
        previous.set(next, at);
        heap.push(total, next);
      }
    }
  }
  if (!best.has(to)) return { ok: false, path: [], days: Infinity, reason: "unreachable" };
  const path = [];
  for (let at = to; at !== from; at = previous.get(at)) {
    if (!at) return { ok: false, path: [], days: Infinity, reason: "unreachable" };
    path.push(at);
  }
  path.reverse();
  return { ok: true, path, days: best.get(to), reason: "" };
};

// The least march days from one region to another, or Infinity.
export const marchDistanceDays = (graph, fromId, toId, { artilleryShare = 0 } = {}) => {
  const found = findMarchPath(graph, fromId, toId, { artilleryShare });
  return found.ok ? found.days : Infinity;
};

// Every region within a given number of march days of one, nearest first:
// [{ id, days }], including the starting region at 0 days. A region the army
// may not enter (impassable) is left out; the starting region is always kept
// so a caller can see where it stands.
export const regionsWithinMarchDays = (graph, fromId, withinDays, { artilleryShare = 0 } = {}) => {
  const from = clean(fromId);
  const start = graph?.regionOf?.(from);
  if (!start) return [];
  const limit = Math.max(0, number(withinDays, 0));
  const best = new Map([[from, 0]]);
  const visited = new Set();
  const heap = new MinHeap();
  heap.push(0, from);
  while (heap.size > 0) {
    const [days, at] = heap.pop();
    if (visited.has(at)) continue;
    if (days > limit + 1e-12) break;
    visited.add(at);
    for (const next of graph.neighboursOf(at)) {
      if (visited.has(next)) continue;
      const region = graph.regionOf(next);
      if (!region || region.ground === "impassable") continue;
      const cost = marchDaysForRegion(graph, next, artilleryShare);
      const total = days + cost;
      if (!Number.isFinite(cost) || total > limit + 1e-12) continue;
      const known = best.get(next);
      if (known === undefined || total < known - 1e-12) {
        best.set(next, total);
        heap.push(total, next);
      }
    }
  }
  return [...visited]
    .map((id) => ({ id, days: best.get(id) ?? Infinity }))
    .filter((row) => Number.isFinite(row.days))
    .sort((one, other) => one.days - other.days || one.id.localeCompare(other.id));
};

// A midpoint for each region's marker on the map: the box middle of its
// largest polygon, without building the whole atlas. Returns a Map of
// region id -> [lng, lat]. Used by the map layer, not by movement.
export const regionPoints = (source) => {
  const points = new Map();
  const features = Array.isArray(source?.features) ? source.features : Array.isArray(source) ? source : [];
  for (const feature of features) {
    const props = feature?.properties && typeof feature.properties === "object" ? feature.properties : feature;
    const id = clean(props?.id ?? props?.GID_1 ?? props?.gid_1 ?? props?.HASC_1 ?? feature?.id ?? "");
    const geometry = feature?.geometry;
    if (!id || !geometry) continue;
    const polygons = geometry.type === "Polygon"
      ? [geometry.coordinates]
      : geometry.type === "MultiPolygon" ? geometry.coordinates : [];
    let best = null;
    let bestSize = -1;
    for (const polygon of Array.isArray(polygons) ? polygons : []) {
      const ring = Array.isArray(polygon?.[0]) ? polygon[0] : [];
      let west = Infinity;
      let east = -Infinity;
      let south = Infinity;
      let north = -Infinity;
      for (const point of ring) {
        const lng = Number(point?.[0]);
        const lat = Number(point?.[1]);
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
        if (lng < west) west = lng;
        if (lng > east) east = lng;
        if (lat < south) south = lat;
        if (lat > north) north = lat;
      }
      if (!(east >= west && north >= south)) continue;
      const size = (east - west) * (north - south);
      if (size > bestSize) {
        bestSize = size;
        best = [(west + east) / 2, (south + north) / 2];
      }
    }
    if (best) points.set(id, best);
  }
  return points;
};
