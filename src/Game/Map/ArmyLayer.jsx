/*! Open Historia — named field armies on the map © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The "army" war style's pieces on the map (runtime/armies.js through
// AI/armyTurn.js):
//
//   the tokens   one clean rounded counter per army (armyTokens.js), in its
//                country's colour: an arm mark on the face and a dashed rim
//                when routed. No cards, ring or pennant. Names show only from
//                ARMY_NAME_MIN_ZOOM in, on a rounded plate in the owning
//                country's colour; no men count
//                or result is written on the map. Tokens stay on land
//                (runtime/armyLand.js) and close armies are spread so they do
//                not cover each other (runtime/armyMap.js).
//   the arrows   an advance arrow with its head toward where the army marches.
//   selection    brackets round the selected army, a dotted circle of its march
//                reach (ARMY_REACH_KM), and a cross on enemy armies inside it.
//
// An occupied province is shown in stripes of the occupier's colour by the map's
// disputed-region fill (world.regionClaimants, set by AI/armyTurn.js). The
// records are world.armies, world.armyBattles and world.armyOccupations.
import React, { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Source, Layer, useMap } from "react-map-gl/maplibre";
import { getNationColors } from "../../runtime/assets.js";
import { armyMen } from "../../runtime/armies.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { eraOf } from "../../runtime/unitMotion.js";
import { eraSettingOf } from "../../runtime/warSettings.js";
import { ARMY_BLOCK_MIN_ZOOM, ARMY_ICON_SIZE_AT_ZOOM, ARMY_NAME_MIN_ZOOM, ARMY_REACH_KM, spreadArmyPositions } from "../../runtime/armyMap.js";
import { isLand, loadLandGrid, nearestLandPoint } from "../../runtime/armyLand.js";
import { useWorldState } from "./useWorldState.js";
import { createOwnerRgbResolver, ownerDisplayCss } from "./ownerColors.js";
import { useLayerOrder } from "./useLayerOrder.js";
import {
  ARMY_FALLBACK_COLOR,
  ARMY_SELECTED_ICON_ID,
  ARMY_TARGET_ICON_ID,
  armyArrowIconId,
  armyNameIconId,
  armyTokenIconId,
  drawArmyNamePlate,
  drawArmySelected,
  drawArmyTarget,
  drawArmyToken,
  drawArrowHead,
} from "./armyTokens.js";
import { getSelectedArmyId, subscribeArmySelection } from "./armySelection.js";

export const ARMY_BLOCK_LAYER_ID = "armies-block";
const LAYERS = [
  "armies-reach-casing",
  "armies-reach-line",
  "armies-arrow-casing",
  "armies-arrow-line",
  "armies-arrow-head",
  "armies-block",
  "armies-target-mark",
  "armies-selected",
  "armies-name",
];

const selectDate = (game) => String(game?.gameDate || game?.startDate || "");
const selectEraSetting = (world) => eraSettingOf(world);

const bearingOf = (from, to) => {
  const dLng = Number(to?.lng) - Number(from?.lng);
  const dLat = Number(to?.lat) - Number(from?.lat);
  const cos = Math.cos((Number(from?.lat) * Math.PI) / 180) || 1;
  return (Math.atan2(dLng * cos, dLat) * 180) / Math.PI;
};

const fold = (value) => String(value ?? "").trim().toLowerCase();

// The polygon of a circle of `km` around a place, as [lng, lat] points.
const reachRing = (place, km, steps = 48) => {
  const lat = Number(place?.lat);
  const lng = Number(place?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const cos = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  const ring = [];
  for (let index = 0; index <= steps; index += 1) {
    const angle = (Math.PI * 2 * index) / steps;
    ring.push([
      Math.max(-180, Math.min(180, lng + (Math.sin(angle) * km) / (111.32 * cos))),
      Math.max(-90, Math.min(90, lat + (Math.cos(angle) * km) / 111.32)),
    ]);
  }
  return ring;
};

const ArmiesLayer = () => {
  const { armies, wars = [], polityOverrides, armySieges = [] } = useWorldState();
  const date = useRuntimeState("game", selectDate);
  const eraSetting = useRuntimeState("world", selectEraSetting);
  // The soldier marker follows the game's age: ancient, black powder,
  // industrial or modern (armyTokens.js).
  const era = eraOf(date, eraSetting);
  const { current: mapRef } = useMap();
  const map = mapRef?.getMap?.() ?? mapRef ?? null;
  const [colorMap, setColorMap] = useState({});
  const [iconVersion, setIconVersion] = useState(0);
  const [landGrid, setLandGrid] = useState(null);
  const selectedId = useSyncExternalStore(subscribeArmySelection, getSelectedArmyId, getSelectedArmyId);

  // The small land grid (public/assets/land-grid.json): block places are kept
  // on land with it. Loaded once; if the file is missing nothing is snapped.
  useEffect(() => {
    let cancelled = false;
    loadLandGrid().then((grid) => {
      if (!cancelled && grid) setLandGrid(grid);
    });
    return () => { cancelled = true; };
  }, []);

  // Read the palette again when a polity is recoloured or another game opens,
  // exactly as MarkersLayer does: an army founded under a new colour used to
  // keep its old one until a reload.
  useEffect(() => {
    let cancelled = false;
    let generation = 0;
    const refreshColors = () => {
      const current = ++generation;
      getNationColors()
        .then((next) => {
          if (!cancelled && current === generation) setColorMap(next);
        })
        .catch((error) => console.error("Failed to load colors for armies:", error));
    };
    refreshColors();
    window.addEventListener("oh:colors-updated", refreshColors);
    window.addEventListener("oh:active-game-changed", refreshColors);
    return () => {
      cancelled = true;
      window.removeEventListener("oh:colors-updated", refreshColors);
      window.removeEventListener("oh:active-game-changed", refreshColors);
    };
  }, []);

  const resolveOwnerRgb = useMemo(
    () => createOwnerRgbResolver(colorMap, polityOverrides),
    [colorMap, polityOverrides],
  );

  // Armies that would cover each other are set around their spots so every
  // token keeps its own space (runtime/armyMap.js); places in the sea are moved
  // onto the nearest land.
  const positions = useMemo(() => {
    const raw = spreadArmyPositions(armies, {
      isLand: landGrid ? (lng, lat) => isLand(landGrid, lng, lat) : null,
    });
    if (!landGrid) return raw;
    const out = {};
    for (const [id, place] of Object.entries(raw)) {
      const spot = nearestLandPoint(landGrid, place);
      out[id] = Number.isFinite(spot?.lng) && Number.isFinite(spot?.lat) ? spot : place;
    }
    return out;
  }, [armies, landGrid]);

  const data = useMemo(() => {
    const features = [];
    for (const army of Array.isArray(armies) ? armies : []) {
      const place = positions[army?.id];
      const lng = Number(place?.lng);
      const lat = Number(place?.lat);
      if (!army?.id || !Number.isFinite(lng) || !Number.isFinite(lat)) continue;
      const men = armyMen(army);
      if (men <= 0) continue;
      const rgb = ownerDisplayCss(resolveOwnerRgb, army.owner, ARMY_FALLBACK_COLOR);
      const routed = army.status === "routed";
      const token = { rgb, routed, era };
      const name = army.name || "Army";
      features.push({
        type: "Feature",
        geometry: { type: "Point", coordinates: [lng, lat] },
        properties: {
          id: army.id,
          name,
          owner: army.owner || "",
          men,
          status: army.status || "ready",
          rgb,
          token,
          icon: armyTokenIconId(token),
          nameIcon: armyNameIconId(name, rgb),
          lng,
          lat,
        },
      });
    }
    return { type: "FeatureCollection", features };
    // iconVersion: repaint with the token images once they are on the map.
  }, [armies, positions, resolveOwnerRgb, iconVersion, era]);

  // Advance arrows: a dashed line from the army to where it is marching, with
  // an arrowhead at the far end.
  const arrowData = useMemo(() => {
    const features = [];
    for (const army of Array.isArray(armies) ? armies : []) {
      const place = positions[army?.id];
      const from = { lng: Number(place?.lng), lat: Number(place?.lat) };
      // An attack order points at the enemy army's own token on the map, even
      // when close armies are spread apart so their tokens do not cover each
      // other; otherwise the arrow ends at the spot the army is marching to.
      const targetPlace = army?.order === "attack" && army?.orderTargetArmyId ? positions[army.orderTargetArmyId] : null;
      const hasTargetPlace = Number.isFinite(Number(targetPlace?.lng)) && Number.isFinite(Number(targetPlace?.lat));
      const to = hasTargetPlace
        ? { lng: Number(targetPlace.lng), lat: Number(targetPlace.lat) }
        : { lng: Number(army?.marchTo?.lng), lat: Number(army?.marchTo?.lat) };
      if (!army?.id || !Number.isFinite(from.lng) || !Number.isFinite(from.lat)) continue;
      if (!Number.isFinite(to.lng) || !Number.isFinite(to.lat)) continue;
      // An old save may keep a heading equal to the army's own place (a retreat
      // set the arrow to where the block already stood): there is nowhere to
      // point, so draw no arrow from the spread block back to that place.
      const homeLng = Number(army?.lng);
      const homeLat = Number(army?.lat);
      if (!hasTargetPlace && Number.isFinite(homeLng) && Number.isFinite(homeLat)
        && Math.abs(to.lng - homeLng) < 1e-6 && Math.abs(to.lat - homeLat) < 1e-6) continue;
      if (Math.abs(to.lng - from.lng) < 1e-6 && Math.abs(to.lat - from.lat) < 1e-6) continue;
      const rgb = ownerDisplayCss(resolveOwnerRgb, army.owner, ARMY_FALLBACK_COLOR);
      // An advance with waypoints: the rest of its road, waypoint to waypoint,
      // is drawn dashed on the way to the last one.
      if (army?.order === "advance" && Array.isArray(army.route) && army.route.length > 1) {
        for (let step = 0; step < army.route.length - 1; step += 1) {
          const a = army.route[step];
          const b = army.route[step + 1];
          const aLng = Number(a?.lng);
          const aLat = Number(a?.lat);
          const bLng = Number(b?.lng);
          const bLat = Number(b?.lat);
          if (![aLng, aLat, bLng, bLat].every(Number.isFinite)) continue;
          features.push({
            type: "Feature",
            geometry: { type: "LineString", coordinates: [[aLng, aLat], [bLng, bLat]] },
            properties: { kind: "line", rgb },
          });
        }
      }
      // The arrow stops a little short of the target, so its head is seen and
      // not hidden under the token of the army it moves toward.
      const cos = Math.cos((from.lat * Math.PI) / 180) || 1;
      const km = Math.hypot((to.lng - from.lng) * 111.32 * cos, (to.lat - from.lat) * 111.32);
      const trim = km > 30 ? Math.min(55, km * 0.14) : 0;
      const f = km > 0 ? Math.max(0, km - trim) / km : 1;
      const end = { lng: from.lng + (to.lng - from.lng) * f, lat: from.lat + (to.lat - from.lat) * f };
      features.push({
        type: "Feature",
        geometry: { type: "LineString", coordinates: [[from.lng, from.lat], [end.lng, end.lat]] },
        properties: { kind: "line", rgb },
      });
      features.push({
        type: "Feature",
        geometry: { type: "Point", coordinates: [end.lng, end.lat] },
        properties: { kind: "head", rgb, icon: armyArrowIconId(rgb), bearing: bearingOf(from, to) },
      });
    }
    return features.length ? { type: "FeatureCollection", features } : null;
  }, [armies, positions, resolveOwnerRgb]);

  // The selected army: its brackets, its march reach and the enemy armies in it.
  const selectedArmy = selectedId ? (Array.isArray(armies) ? armies : []).find((army) => army?.id === selectedId && armyMen(army) > 0) : null;
  const selectedPlace = selectedArmy ? positions[selectedArmy.id] : null;
  const selectedData = useMemo(() => {
    const lng = Number(selectedPlace?.lng);
    const lat = Number(selectedPlace?.lat);
    if (!selectedArmy || !Number.isFinite(lng) || !Number.isFinite(lat)) return null;
    return {
      type: "FeatureCollection",
      features: [{
        type: "Feature",
        geometry: { type: "Point", coordinates: [lng, lat] },
        properties: { id: selectedArmy.id, icon: ARMY_SELECTED_ICON_ID },
      }],
    };
  }, [selectedArmy, selectedPlace]);
  const reachData = useMemo(() => {
    const features = [];
    const ring = selectedArmy && selectedPlace ? reachRing(selectedPlace, ARMY_REACH_KM) : null;
    if (ring) {
      features.push({ type: "Feature", geometry: { type: "Polygon", coordinates: [ring] }, properties: {} });
    }
    // A dotted ring round each city under siege (world.armySieges).
    for (const siege of Array.isArray(armySieges) ? armySieges : []) {
      if (!siege || siege.captured) continue;
      const siegeRing = reachRing({ lng: Number(siege.lng), lat: Number(siege.lat) }, 55);
      if (!siegeRing) continue;
      features.push({ type: "Feature", geometry: { type: "Polygon", coordinates: [siegeRing] }, properties: {} });
    }
    if (!features.length) return null;
    return { type: "FeatureCollection", features };
  }, [selectedArmy, selectedPlace, armySieges]);
  const targetData = useMemo(() => {
    const from = { lng: Number(selectedPlace?.lng), lat: Number(selectedPlace?.lat) };
    if (!selectedArmy || !Number.isFinite(from.lng) || !Number.isFinite(from.lat)) return null;
    // The countries the selected army's country is at war with.
    const enemies = new Set();
    for (const war of Array.isArray(wars) ? wars : []) {
      if (!war || String(war.status || "active").toLowerCase() !== "active") continue;
      const a = (Array.isArray(war.sideA) ? war.sideA : []).map(fold);
      const b = (Array.isArray(war.sideB) ? war.sideB : []).map(fold);
      if (a.includes(fold(selectedArmy.owner))) for (const name of b) enemies.add(name);
      if (b.includes(fold(selectedArmy.owner))) for (const name of a) enemies.add(name);
    }
    if (!enemies.size) return null;
    const cos = Math.max(0.2, Math.cos((from.lat * Math.PI) / 180));
    const features = [];
    for (const army of Array.isArray(armies) ? armies : []) {
      if (!army?.id || army.id === selectedArmy.id || armyMen(army) <= 0) continue;
      if (!enemies.has(fold(army.owner))) continue;
      const place = positions[army.id];
      const lng = Number(place?.lng);
      const lat = Number(place?.lat);
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
      const km = Math.hypot((lng - from.lng) * 111.32 * cos, (lat - from.lat) * 111.32);
      if (km > ARMY_REACH_KM) continue;
      features.push({
        type: "Feature",
        geometry: { type: "Point", coordinates: [lng, lat] },
        properties: { id: army.id, icon: ARMY_TARGET_ICON_ID },
      });
    }
    return features.length ? { type: "FeatureCollection", features } : null;
  }, [selectedArmy, selectedPlace, armies, positions, wars]);

  // The token images, the name plates, the arrowheads and the marks: added to
  // the map's image atlas. Re-added when the map rebuilds its style.
  useEffect(() => {
    const mapInstance = map;
    if (!mapInstance?.addImage) return undefined;
    const icons = [];
    const seen = new Set();
    const addIcon = (id, draw) => {
      if (!id || seen.has(id)) return;
      seen.add(id);
      icons.push({ id, draw });
    };
    for (const feature of data.features) {
      const props = feature.properties || {};
      if (props.icon && props.token) addIcon(props.icon, () => drawArmyToken(props.token));
      if (props.nameIcon) addIcon(props.nameIcon, () => drawArmyNamePlate(props.name, props.rgb));
    }
    if (arrowData) {
      for (const feature of arrowData.features) {
        const props = feature.properties || {};
        if (props.kind === "head" && props.icon) addIcon(props.icon, () => drawArrowHead(props.rgb || "#ffffff"));
      }
    }
    if (selectedData) addIcon(ARMY_SELECTED_ICON_ID, drawArmySelected);
    if (targetData) addIcon(ARMY_TARGET_ICON_ID, drawArmyTarget);
    const addAll = () => {
      let added = false;
      for (const icon of icons) {
        try {
          if (mapInstance.hasImage?.(icon.id)) continue;
          const picture = icon.draw();
          if (!picture) continue;
          mapInstance.addImage(icon.id, picture, { pixelRatio: 2 });
          added = true;
        } catch {
          // The map is between styles: ask again on the next styledata.
        }
      }
      if (added) setIconVersion((value) => value + 1);
    };
    addAll();
    mapInstance.on?.("styledata", addAll);
    return () => mapInstance.off?.("styledata", addAll);
  }, [map, data, arrowData, selectedData, targetData]);

  // Hold the army layers above the political fills in the map's canonical
  // stack (mapLayerOrder.js): a late fill or tint would otherwise paint over
  // the tokens and make them look transparent.
  useLayerOrder(map, LAYERS, data.features.length > 0 || Boolean(arrowData) || Boolean(selectedData));

  if (!data.features.length && !selectedData) return null;

  return (
    <>
      {data.features.length > 0 ? (
        <Source id="armies-source" type="geojson" data={data}>
          <Layer
            id={ARMY_BLOCK_LAYER_ID}
            type="symbol"
            // Hidden on a far view; from here in every block is one fixed size.
            minzoom={ARMY_BLOCK_MIN_ZOOM}
            layout={{
              "icon-image": ["get", "icon"],
              "icon-size": ARMY_ICON_SIZE_AT_ZOOM,
              "icon-allow-overlap": true,
              "icon-ignore-placement": true,
            }}
            paint={{ "icon-opacity": 1 }}
          />
          <Layer
            id="armies-name"
            type="symbol"
            // Name plates show only when zoomed in, so they do not crowd the map.
            minzoom={ARMY_NAME_MIN_ZOOM}
            layout={{
              "icon-image": ["get", "nameIcon"],
              "icon-anchor": "top",
              "icon-offset": [0, 26],
              "icon-allow-overlap": true,
              "icon-ignore-placement": true,
            }}
          />
        </Source>
      ) : null}

      {arrowData ? (
        <Source id="armies-arrows-source" type="geojson" data={arrowData}>
          <Layer
            id="armies-arrow-casing"
            type="line"
            minzoom={ARMY_BLOCK_MIN_ZOOM}
            filter={["==", ["get", "kind"], "line"]}
            layout={{ "line-cap": "round", "line-join": "round" }}
            paint={{
              "line-color": "rgba(5, 8, 12, 0.8)",
              "line-width": 6,
              "line-opacity": 0.9,
            }}
          />
          <Layer
            id="armies-arrow-line"
            type="line"
            minzoom={ARMY_BLOCK_MIN_ZOOM}
            filter={["==", ["get", "kind"], "line"]}
            layout={{ "line-cap": "round", "line-join": "round" }}
            paint={{
              "line-color": ["get", "rgb"],
              "line-width": 3.2,
              "line-dasharray": [2.6, 1.4],
              "line-opacity": 0.98,
            }}
          />
          <Layer
            id="armies-arrow-head"
            type="symbol"
            minzoom={ARMY_BLOCK_MIN_ZOOM}
            filter={["==", ["get", "kind"], "head"]}
            layout={{
              "icon-image": ["get", "icon"],
              "icon-size": 0.6,
              "icon-rotate": ["get", "bearing"],
              "icon-rotation-alignment": "map",
              "icon-allow-overlap": true,
              "icon-ignore-placement": true,
            }}
          />
        </Source>
      ) : null}

      {reachData ? (
        <Source id="armies-reach-source" type="geojson" data={reachData}>
          <Layer
            id="armies-reach-casing"
            type="line"
            layout={{ "line-cap": "round", "line-join": "round" }}
            paint={{
              "line-color": "rgba(5, 8, 12, 0.7)",
              "line-width": 3.2,
              "line-opacity": 0.75,
            }}
          />
          <Layer
            id="armies-reach-line"
            type="line"
            layout={{ "line-cap": "round", "line-join": "round" }}
            paint={{
              "line-color": "rgba(247, 246, 240, 0.95)",
              "line-width": 1.8,
              "line-dasharray": [1.2, 2.2],
              "line-opacity": 0.9,
            }}
          />
        </Source>
      ) : null}

      {selectedData ? (
        <Source id="armies-selected-source" type="geojson" data={selectedData}>
          <Layer
            id="armies-selected"
            type="symbol"
            minzoom={ARMY_BLOCK_MIN_ZOOM}
            layout={{
              "icon-image": ["get", "icon"],
              "icon-size": 1,
              "icon-allow-overlap": true,
              "icon-ignore-placement": true,
            }}
          />
        </Source>
      ) : null}

      {targetData ? (
        <Source id="armies-target-source" type="geojson" data={targetData}>
          <Layer
            id="armies-target-mark"
            type="symbol"
            minzoom={ARMY_BLOCK_MIN_ZOOM}
            layout={{
              "icon-image": ["get", "icon"],
              "icon-size": 0.65,
              "icon-allow-overlap": true,
              "icon-ignore-placement": true,
            }}
          />
        </Source>
      ) : null}
    </>
  );
};

export default ArmiesLayer;
