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
import { normalizeArmyObjectives } from "../../runtime/armyObjectives.js";
import { frontForArmy, normalizeArmyFronts } from "../../runtime/armyFronts.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { eraOf } from "../../runtime/unitMotion.js";
import { eraSettingOf } from "../../runtime/warSettings.js";
import { ARMY_BLOCK_MIN_ZOOM, ARMY_GLIDE_MS, ARMY_ICON_SIZE_AT_ZOOM, ARMY_NAME_MIN_ZOOM, ARMY_REACH_KM, campaignArrowShape, glideEase, glidePlace, placesNeedGlide, spreadArmyPositions } from "../../runtime/armyMap.js";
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
  "armies-siege-casing",
  "armies-siege-line",
  "armies-siege-arc-casing",
  "armies-siege-arc-line",
  "armies-front-line",
  "armies-arrow-casing",
  "armies-arrow-line",
  "armies-arrow-head",
  "armies-block",
  "armies-target-mark",
  "armies-selected",
  "armies-name",
  "armies-siege-label",
  "armies-objective-mark",
  "armies-objective-label",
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
  const { armies, wars = [], polityOverrides, armySieges = [], armyObjectives = [], armyFronts = [] } = useWorldState();
  // A dashed front line links the armies of one group, in marching order, and
  // ends at the group's goal (runtime/armyFronts.js).
  const frontData = useMemo(() => {
    const fronts = normalizeArmyFronts(armyFronts);
    if (!fronts.length || !Array.isArray(armies) || !armies.length) return null;
    const features = [];
    for (const front of fronts) {
      const points = armies
        .filter((army) => army && army.status !== "routed" && frontForArmy(fronts, army)?.id === front.id && Number.isFinite(Number(army.lng)) && Number.isFinite(Number(army.lat)))
        .map((army) => [Number(army.lng), Number(army.lat)]);
      if (!points.length) continue;
      const chain = [points.shift()];
      while (points.length) {
        const last = chain[chain.length - 1];
        let best = 0;
        let bestKm = Infinity;
        points.forEach((point, index) => {
          const dx = (point[0] - last[0]) * Math.cos((last[1] * Math.PI) / 180) * 111.32;
          const dy = (point[1] - last[1]) * 110.57;
          const km = dx * dx + dy * dy;
          if (km < bestKm) { bestKm = km; best = index; }
        });
        chain.push(points.splice(best, 1)[0]);
      }
      if (front.goal && front.mode === "advance") chain.push([Number(front.goal.lng), Number(front.goal.lat)]);
      if (chain.length >= 2) {
        features.push({ type: "Feature", properties: { id: front.id }, geometry: { type: "LineString", coordinates: chain } });
      }
    }
    return features.length ? { type: "FeatureCollection", features } : null;
  }, [armies, armyFronts]);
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

  // When the drawn places change (the event reveal feeds the army positions of
  // a new date), each block glides from where it was drawn to where it now
  // stands. Reduce motion, a first draw, a move too small to see, or an unmount
  // snap instead. `shownPositions` is what the tokens and arrows are drawn at.
  const [shownPositions, setShownPositions] = useState(positions);
  const shownRef = React.useRef(positions);
  useEffect(() => {
    const from = shownRef.current || {};
    const to = positions;
    const ids = Object.keys(to);
    const reduced = (() => {
      try {
        return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
      } catch {
        return false;
      }
    })();
    const moving = ids.filter((id) => from[id] && placesNeedGlide(from[id], to[id]));
    if (reduced || !moving.length) {
      shownRef.current = to;
      setShownPositions(to);
      return undefined;
    }
    let raf = 0;
    const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
    const step = (now) => {
      const p = glideEase(Math.min(1, (now - startedAt) / ARMY_GLIDE_MS));
      const next = {};
      for (const id of ids) next[id] = from[id] ? glidePlace(from[id], to[id], p) : to[id];
      shownRef.current = next;
      setShownPositions(next);
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [positions]);

  const data = useMemo(() => {
    const features = [];
    for (const army of Array.isArray(armies) ? armies : []) {
      const place = shownPositions[army?.id];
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
  }, [armies, shownPositions, resolveOwnerRgb, iconVersion, era]);

  // Movement arrows, drawn like a commander's campaign map: a solid inked
  // shaft in the country's colour that bows gently on a long march, thickening
  // toward a broad barbed head. Advance waypoints are the rest of the road as
  // thinner solid strokes. The head stops a little short of the target, so it
  // is never hidden under the token of the army it moves toward.
  const arrowData = useMemo(() => {
    const features = [];
    for (const army of Array.isArray(armies) ? armies : []) {
      const place = shownPositions[army?.id];
      const from = { lng: Number(place?.lng), lat: Number(place?.lat) };
      // An attack order points at the enemy army's own token on the map, even
      // when close armies are spread apart so their tokens do not cover each
      // other; otherwise the arrow ends at the spot the army is marching to.
      const targetPlace = army?.order === "attack" && army?.orderTargetArmyId ? shownPositions[army.orderTargetArmyId] : null;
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
      // A road around closed land (armyAccess.js): the arrow bends from the army
      // through each waypoint, with one head at the end of the road.
      const way = Array.isArray(army?.route) && army.route.length > 1
        ? army.route
          .map((entry) => ({ lng: Number(entry?.lng), lat: Number(entry?.lat) }))
          .filter((entry) => Number.isFinite(entry.lng) && Number.isFinite(entry.lat))
        : [];
      if (way.length > 1) {
        const chain = [from, ...way];
        for (let step = 0; step < chain.length - 1; step += 1) {
          const a = chain[step];
          const b = chain[step + 1];
          features.push({
            type: "Feature",
            geometry: { type: "LineString", coordinates: [[a.lng, a.lat], [b.lng, b.lat]] },
            properties: { kind: step === 0 ? "shaft" : "route", rgb, w: step === 0 ? 3.8 : 3.0 },
          });
        }
        const a = chain[chain.length - 2];
        const b = chain[chain.length - 1];
        const cos = Math.cos((a.lat * Math.PI) / 180) || 1;
        const km = Math.hypot((b.lng - a.lng) * 111.32 * cos, (b.lat - a.lat) * 111.32);
        const trim = km > 30 ? Math.min(62, km * 0.15) : 0;
        const f = km > 0 ? Math.max(0, km - trim) / km : 1;
        const tip = [a.lng + (b.lng - a.lng) * f, a.lat + (b.lat - a.lat) * f];
        features.push({
          type: "Feature",
          geometry: { type: "Point", coordinates: tip },
          properties: {
            kind: "head",
            rgb,
            icon: armyArrowIconId(rgb),
            bearing: bearingOf(a, b),
          },
        });
        continue;
      }
      // An advance with waypoints: the rest of its road, waypoint to waypoint,
      // as thinner solid campaign strokes on the way to the last one.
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
            properties: { kind: "route", rgb, w: 2.2 },
          });
        }
      }
      // The head stops a little short of the target, clear of its token.
      const cos = Math.cos((from.lat * Math.PI) / 180) || 1;
      const km = Math.hypot((to.lng - from.lng) * 111.32 * cos, (to.lat - from.lat) * 111.32);
      const trim = km > 30 ? Math.min(62, km * 0.15) : 0;
      const f = km > 0 ? Math.max(0, km - trim) / km : 1;
      const end = { lng: from.lng + (to.lng - from.lng) * f, lat: from.lat + (to.lat - from.lat) * f };
      const shape = campaignArrowShape(from, end, { steps: 18 });
      if (!shape) continue;
      const points = shape.points;
      // A thinner tail and a bolder fore shaft, as a brush stroke narrows at the start.
      const split = Math.max(1, Math.round((points.length - 1) * 0.42));
      features.push({
        type: "Feature",
        geometry: { type: "LineString", coordinates: points.slice(0, split + 1) },
        properties: { kind: "shaft", rgb, w: 2.6 },
      });
      features.push({
        type: "Feature",
        geometry: { type: "LineString", coordinates: points.slice(split) },
        properties: { kind: "shaft", rgb, w: 4.6 },
      });
      const tip = points[points.length - 1];
      const behind = points[Math.max(0, points.length - 2)];
      features.push({
        type: "Feature",
        geometry: { type: "Point", coordinates: tip },
        properties: {
          kind: "head",
          rgb,
          icon: armyArrowIconId(rgb),
          bearing: bearingOf({ lng: behind[0], lat: behind[1] }, { lng: tip[0], lat: tip[1] }),
        },
      });
    }
    return features.length ? { type: "FeatureCollection", features } : null;
  }, [armies, shownPositions, resolveOwnerRgb]);

  // The selected army: its brackets, its march reach and the enemy armies in it.
  const selectedArmy = selectedId ? (Array.isArray(armies) ? armies : []).find((army) => army?.id === selectedId && armyMen(army) > 0) : null;
  const selectedPlace = selectedArmy ? shownPositions[selectedArmy.id] : null;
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
      features.push({ type: "Feature", geometry: { type: "Polygon", coordinates: [ring] }, properties: { kind: "reach" } });
    }
    // A ring round each city under siege (world.armySieges), coloured by how
    // far the siege has gone: gold when it has just begun, red near the fall.
    // The full ring is a faint track; a solid arc fills up to the share done,
    // and the percentage is written at the city, so the progress reads at once.
    for (const siege of Array.isArray(armySieges) ? armySieges : []) {
      if (!siege || siege.captured) continue;
      const centre = { lng: Number(siege.lng), lat: Number(siege.lat) };
      const siegeRing = reachRing(centre, 55);
      if (!siegeRing) continue;
      const progress = Math.max(0, Math.min(100, Number(siege.progress) || 0));
      features.push({ type: "Feature", geometry: { type: "Polygon", coordinates: [siegeRing] }, properties: { kind: "siege", progress } });
      if (progress > 0) {
        // The done share of the ring, drawn from the same points as the track.
        const total = siegeRing.length - 1;
        const count = Math.max(2, Math.min(total, Math.ceil((total * progress) / 100)));
        const arc = siegeRing.slice(0, count + 1);
        features.push({ type: "Feature", geometry: { type: "LineString", coordinates: arc }, properties: { kind: "siege-arc", progress } });
      }
      // The percentage sits on the ring's north point, clear of the armies
      // that stand at the city, and reads from any zoom.
      const top = siegeRing[0];
      features.push({ type: "Feature", geometry: { type: "Point", coordinates: [top[0], top[1]] }, properties: { kind: "siege-label", progress } });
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
      const place = shownPositions[army.id];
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
  }, [selectedArmy, selectedPlace, armies, shownPositions, wars]);

  // The player's marked regions (world.armyObjectives): a numbered gold disc
  // on each enemy province the armies are told to take. The disc is numbered
  // in the order the player marked them.
  const objectiveData = useMemo(() => {
    const marks = normalizeArmyObjectives(armyObjectives);
    const features = [];
    marks.forEach((entry, index) => {
      const lng = Number(entry?.lng);
      const lat = Number(entry?.lat);
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
      features.push({
        type: "Feature",
        geometry: { type: "Point", coordinates: [lng, lat] },
        properties: { kind: "objective", label: String(index + 1), regionId: entry.regionId || "" },
      });
    });
    return features.length ? { type: "FeatureCollection", features } : null;
  }, [armyObjectives]);

  // The token images, the name plates, the arrowheads and the marks: added to
  // the map's image atlas. Re-added when the map rebuilds its style.
  useEffect(() => {
    const mapInstance = map;
    if (!mapInstance?.addImage) return undefined;
    const icons = [];
    const seen = new Set();
    const addIcon = (id, draw, pixelRatio = 2) => {
      if (!id || seen.has(id)) return;
      seen.add(id);
      icons.push({ id, draw, pixelRatio });
    };
    for (const feature of data.features) {
      const props = feature.properties || {};
      // The token is drawn at 256 px: pixelRatio 4 keeps it the same size on
      // the map (256 / 4 = 64 CSS px at icon-size 1). Every other icon is 2x.
      if (props.icon && props.token) addIcon(props.icon, () => drawArmyToken(props.token), 4);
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
          mapInstance.addImage(icon.id, picture, { pixelRatio: icon.pixelRatio || 2 });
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
  useLayerOrder(map, LAYERS, data.features.length > 0 || Boolean(arrowData) || Boolean(selectedData) || Boolean(objectiveData));

  if (!data.features.length && !selectedData && !objectiveData) return null;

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

      {frontData ? (
        <Source id="armies-front-source" type="geojson" data={frontData}>
          <Layer
            id="armies-front-line"
            type="line"
            minzoom={ARMY_BLOCK_MIN_ZOOM}
            layout={{ "line-cap": "round", "line-join": "round" }}
            paint={{
              "line-color": "rgba(247, 246, 240, 0.8)",
              "line-width": 2,
              "line-dasharray": [1.6, 1.6],
              "line-opacity": 0.8,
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
            filter={["!=", ["get", "kind"], "head"]}
            layout={{ "line-cap": "round", "line-join": "round" }}
            paint={{
              "line-color": "rgba(5, 8, 12, 0.86)",
              "line-width": ["+", ["get", "w"], 3.4],
              "line-opacity": 0.92,
            }}
          />
          <Layer
            id="armies-arrow-line"
            type="line"
            minzoom={ARMY_BLOCK_MIN_ZOOM}
            filter={["!=", ["get", "kind"], "head"]}
            layout={{ "line-cap": "round", "line-join": "round" }}
            paint={{
              "line-color": ["get", "rgb"],
              "line-width": ["get", "w"],
              "line-opacity": ["case", ["==", ["get", "kind"], "route"], 0.82, 0.98],
            }}
          />
          <Layer
            id="armies-arrow-head"
            type="symbol"
            minzoom={ARMY_BLOCK_MIN_ZOOM}
            filter={["==", ["get", "kind"], "head"]}
            layout={{
              "icon-image": ["get", "icon"],
              "icon-size": 0.66,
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
            filter={["==", ["get", "kind"], "reach"]}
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
            filter={["==", ["get", "kind"], "reach"]}
            layout={{ "line-cap": "round", "line-join": "round" }}
            paint={{
              "line-color": "rgba(247, 246, 240, 0.95)",
              "line-width": 1.8,
              "line-dasharray": [1.2, 2.2],
              "line-opacity": 0.9,
            }}
          />
          <Layer
            id="armies-siege-casing"
            type="line"
            filter={["==", ["get", "kind"], "siege"]}
            layout={{ "line-cap": "round", "line-join": "round" }}
            paint={{
              "line-color": "rgba(5, 8, 12, 0.72)",
              "line-width": 4.6,
              "line-opacity": 0.8,
            }}
          />
          <Layer
            id="armies-siege-line"
            type="line"
            filter={["==", ["get", "kind"], "siege"]}
            layout={{ "line-cap": "round", "line-join": "round" }}
            paint={{
              "line-color": [
                "interpolate", ["linear"], ["get", "progress"],
                0, "#f5c451",
                50, "#f59e0b",
                100, "#ef4444",
              ],
              "line-width": 2.2,
              "line-dasharray": [1.2, 1.6],
              "line-opacity": 0.38,
            }}
          />
          <Layer
            id="armies-siege-arc-casing"
            type="line"
            filter={["==", ["get", "kind"], "siege-arc"]}
            layout={{ "line-cap": "round", "line-join": "round" }}
            paint={{
              "line-color": "rgba(5, 8, 12, 0.9)",
              "line-width": 5.4,
              "line-opacity": 0.9,
            }}
          />
          <Layer
            id="armies-siege-arc-line"
            type="line"
            filter={["==", ["get", "kind"], "siege-arc"]}
            layout={{ "line-cap": "round", "line-join": "round" }}
            paint={{
              "line-color": [
                "interpolate", ["linear"], ["get", "progress"],
                0, "#f5c451",
                50, "#f59e0b",
                100, "#ef4444",
              ],
              "line-width": 3.4,
              "line-opacity": 1,
            }}
          />
          <Layer
            id="armies-siege-label"
            type="symbol"
            minzoom={ARMY_BLOCK_MIN_ZOOM}
            filter={["==", ["get", "kind"], "siege-label"]}
            layout={{
              "text-field": ["concat", ["round", ["get", "progress"]], "%"],
              "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
              "text-size": 11,
              "text-anchor": "bottom",
              "text-offset": [0, -0.25],
              "text-allow-overlap": true,
              "text-ignore-placement": true,
            }}
            paint={{
              "text-color": "#ffffff",
              "text-halo-color": "rgba(5, 8, 12, 0.92)",
              "text-halo-width": 2,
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

      {objectiveData ? (
        <Source id="armies-objectives-source" type="geojson" data={objectiveData}>
          <Layer
            id="armies-objective-mark"
            type="circle"
            filter={["==", ["get", "kind"], "objective"]}
            paint={{
              "circle-radius": 10,
              "circle-color": "#f5c451",
              "circle-opacity": 0.95,
              "circle-stroke-color": "rgba(5, 8, 12, 0.9)",
              "circle-stroke-width": 2,
            }}
          />
          <Layer
            id="armies-objective-label"
            type="symbol"
            filter={["==", ["get", "kind"], "objective"]}
            layout={{
              "text-field": ["get", "label"],
              "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
              "text-size": 11,
              "text-allow-overlap": true,
              "text-ignore-placement": true,
            }}
            paint={{ "text-color": "#1c1917" }}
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
