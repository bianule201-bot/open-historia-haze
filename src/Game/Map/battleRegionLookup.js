/*! Open Historia — the map regions the Battle System reads © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// One shared read of the map's own regions file: each region's marker point
// and its name. The army markers and the battle replay both use it, so the
// replay's retreat bearing comes from the same points the map draws from and
// the file is fetched once. A failed read leaves both maps empty rather than
// breaking the map.

import { JSON_URLS, readJson } from "../../runtime/assets.js";
import { regionPoints } from "../../runtime/battleSystem/graph.js";

const EMPTY = Object.freeze({ points: new Map(), names: new Map() });
let cache = { url: "", promise: null, value: EMPTY };

export const cachedBattleRegions = () => (cache.url === JSON_URLS.regionsGeojson ? cache.value : EMPTY);

export const loadBattleRegions = () => {
  const url = JSON_URLS.regionsGeojson;
  if (cache.url === url && cache.promise) return cache.promise;
  const entry = { url, promise: null, value: EMPTY };
  entry.promise = readJson(url, { defaultValue: null, clone: false })
    .then((source) => {
      const points = regionPoints(source);
      const names = new Map();
      const features = Array.isArray(source?.features) ? source.features : Array.isArray(source) ? source : [];
      for (const feature of features) {
        const props = feature?.properties && typeof feature.properties === "object" ? feature.properties : feature;
        const id = String(props?.id ?? props?.GID_1 ?? props?.gid_1 ?? props?.HASC_1 ?? feature?.id ?? "").trim();
        const name = String(props?.name ?? props?.NAME_1 ?? props?.name_en ?? "").trim();
        if (id && name && !names.has(id)) names.set(id, name);
      }
      entry.value = { points, names };
      return entry.value;
    })
    .catch(() => EMPTY);
  cache = entry;
  return entry.promise;
};
