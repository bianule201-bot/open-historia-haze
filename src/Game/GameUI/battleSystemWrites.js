/*! Open Historia — Battle System: the war panel's writes © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Sends a panel order through the world store, with the map graph so an army
// route or a call-up city is checked against the real regions. A running turn
// is refused so the order is not written under a turn that will overwrite it.

import { readGameData, mutateWorldState } from "../../runtime/gameState.js";
import { buildRegionGraph } from "../../runtime/battleSystem/graph.js";
import { applyBattleSystemOp } from "../../runtime/battleSystem/ops.js";
import { JSON_URLS, readJson } from "../../runtime/assets.js";

const clean = (value, most = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
const list = (value) => (Array.isArray(value) ? value : []);

let mapCache = { url: "", promise: null };
export const loadBattleSystemMap = () => {
  const url = JSON_URLS.regionsGeojson;
  if (mapCache.url === url && mapCache.promise) return mapCache.promise;
  const entry = { url, promise: null };
  entry.promise = readJson(url, { defaultValue: null, clone: false }).catch(() => null);
  mapCache = entry;
  return entry.promise;
};
const loadMap = loadBattleSystemMap;

let citiesCache = { url: "", promise: null };
export const loadBattleSystemCities = () => {
  const url = JSON_URLS.citiesGeojson;
  if (citiesCache.url === url && citiesCache.promise) return citiesCache.promise;
  const entry = { url, promise: null };
  entry.promise = readJson(url, { defaultValue: null, clone: false }).catch(() => null);
  citiesCache = entry;
  return entry.promise;
};

export const sendBattleSystemOp = async (op, { turnRunning = () => false } = {}) => {
  if (typeof turnRunning === "function" && turnRunning()) {
    throw new Error("A turn is being resolved: the war panel takes orders once it has landed.");
  }
  const game = await readGameData();
  const [source, cities] = await Promise.all([loadMap(), loadBattleSystemCities()]);
  let refusal = "";
  let refusalDetail = null;
  let outcome = { error: "" };
  await mutateWorldState((world) => {
    const graph = source
      ? buildRegionGraph(source, {
        regionTypes: world?.regionTypes,
        ground: world?.battleSystem?.ground,
        owners: world?.regionOwnershipOverrides,
        cities,
      })
      : null;
    const result = applyBattleSystemOp(world, game, op, { graph });
    if (result.error) {
      refusal = result.error;
      refusalDetail = { accepted: result.accepted, cost: result.cost, earned: result.earned };
      return null;
    }
    const { world: changedWorld, ...info } = result;
    outcome = info;
    return changedWorld;
  });
  if (refusal) {
    const failure = new Error(refusal);
    failure.code = refusal;
    if (refusalDetail) {
      if (typeof refusalDetail.cost === "number") failure.cost = refusalDetail.cost;
      if (typeof refusalDetail.earned === "number") failure.earned = refusalDetail.earned;
    }
    throw failure;
  }
  return outcome;
};

export const battleSystemPanelRegions = async () => {
  const source = await loadMap();
  if (!source) return [];
  const features = Array.isArray(source?.features) ? source.features : Array.isArray(source) ? source : [];
  return features
    .map((feature) => {
      const props = feature?.properties && typeof feature.properties === "object" ? feature.properties : feature;
      const id = clean(props?.id ?? props?.GID_1 ?? props?.gid_1 ?? props?.HASC_1 ?? feature?.id);
      const name = clean(props?.name ?? props?.NAME_1 ?? props?.name_en ?? "") || id;
      const owner = clean(props?.owner ?? props?.country ?? "");
      return id ? { id, name, owner } : null;
    })
    .filter(Boolean)
    .sort((one, other) => one.name.localeCompare(other.name));
};


