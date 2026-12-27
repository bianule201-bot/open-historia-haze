/*! Open Historia — the player's marked regions: one shared list of objectives for the armies © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "Take marked regions": the player marks enemy provinces on the map, kept in
// one shared list (world.armyObjectives), and each army with the "objective"
// order takes the nearest free marked region, then the next
// (Game/AI/armyField.js). The list is the player's plan, not an order: an army
// only goes to a marked region while its country is at war with the country
// that holds it.
//
// Pure: imports nothing and loads under plain Node.

export const MAX_ARMY_OBJECTIVES = 18;

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const coordinate = (value, low, high) => {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= low && number <= high ? number : null;
};

// The marked regions as they are kept: one entry per region, in the order
// marked, at most MAX_ARMY_OBJECTIVES of them. Each entry is
// { regionId, regionName, lng, lat }; lng and lat are null when unknown (the
// region catalog supplies the place when the army marches).
export const normalizeArmyObjectives = (value) => {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const out = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const regionId = clean(entry.regionId);
    if (!regionId || seen.has(regionId)) continue;
    seen.add(regionId);
    out.push({
      regionId,
      regionName: clean(entry.regionName).slice(0, 120),
      lng: coordinate(entry.lng, -180, 180),
      lat: coordinate(entry.lat, -90, 90),
    });
    if (out.length >= MAX_ARMY_OBJECTIVES) break;
  }
  return out;
};

// Marks a region, or unmarks it when it is marked already. Returns the new
// normalized list; the same list back when it is full and the region is new.
export const toggleArmyObjective = (list, entry) => {
  const kept = normalizeArmyObjectives(list);
  const regionId = clean(entry?.regionId);
  if (!regionId) return kept;
  if (kept.some((item) => item.regionId === regionId)) {
    return kept.filter((item) => item.regionId !== regionId);
  }
  if (kept.length >= MAX_ARMY_OBJECTIVES) return kept;
  return normalizeArmyObjectives([...kept, entry]);
};

// Unmarks one region. Returns the new normalized list.
export const withoutArmyObjective = (list, regionId) => {
  const id = clean(regionId);
  const kept = normalizeArmyObjectives(list);
  return id ? kept.filter((item) => item.regionId !== id) : kept;
};
