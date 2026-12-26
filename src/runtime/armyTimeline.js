/*! Open Historia — the named armies' turn timeline: where each army stood on each day © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The army turn (Game/AI/armyTurn.js -> Game/AI/armyField.js) follows the days
// of a skip one by one. It saves a few frames of that run in world.armyTimeline:
// compact army spots, sieges and occupied provinces at chosen dates. While the
// player reads the turn's events one at a time (Game/GameUI/time.jsx), the map
// shows the frame at the event's own date, so armies move toward where they
// were ordered to go instead of the map sitting still until the last event.
//
// Pure apart from nothing: no React, no map. Loads under plain Node.
//
//   frame   { date, day, armies: [armyFrame], sieges: [siege], occupations: [occupation] }
//   armyFrame { id, name, owner, lng, lat, men, status, regionId, regionName,
//               marchTo, marchToName, order, orderTargetArmyId, orderTargetName, route }
//
// normalizeArmyTimeline keeps a saved timeline bounded: at most
// ARMY_TIMELINE_FRAMES frames, each with at most ARMY_TIMELINE_ARMIES armies.

import { compareGameDates } from "./gameDates.js";

export const ARMY_TIMELINE_FRAMES = 120;
export const ARMY_TIMELINE_ARMIES = 80;

const clean = (value, most = 120) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
const finite = (value) => (value === null || value === undefined || value === "" || !Number.isFinite(Number(value)) ? null : Number(value));
const lngOf = (value) => {
  const number = finite(value);
  return number === null || number < -180 || number > 180 ? null : number;
};
const latOf = (value) => {
  const number = finite(value);
  return number === null || number < -90 || number > 90 ? null : number;
};
const pointOf = (value) => {
  const lng = lngOf(value?.lng);
  const lat = latOf(value?.lat);
  return lng !== null && lat !== null ? { lng, lat } : null;
};
const list = (value) => (Array.isArray(value) ? value : []);

const normalizeFrameArmy = (value) => {
  if (!value || typeof value !== "object") return null;
  const id = clean(value.id, 80);
  const owner = clean(value.owner, 80);
  const spot = pointOf(value);
  if (!id || !owner || !spot) return null;
  const marchTo = pointOf(value.marchTo);
  const route = list(value.route).map(pointOf).filter(Boolean).slice(0, 12);
  return {
    id,
    name: clean(value.name, 120) || `${owner} Army`,
    owner,
    lng: spot.lng,
    lat: spot.lat,
    men: Math.max(0, Math.round(Number(value.men) || 0)),
    status: clean(value.status, 20) || "ready",
    regionId: clean(value.regionId, 120),
    regionName: clean(value.regionName, 120),
    ...(marchTo ? { marchTo } : {}),
    marchToName: clean(value.marchToName, 120),
    order: clean(value.order, 20),
    orderTargetArmyId: clean(value.orderTargetArmyId, 120),
    orderTargetName: clean(value.orderTargetName, 120),
    ...(route.length ? { route } : {}),
  };
};

const normalizeFrameSiege = (value) => {
  if (!value || typeof value !== "object") return null;
  const city = clean(value.city, 120);
  const besieger = clean(value.besieger, 80);
  const lng = lngOf(value.lng);
  const lat = latOf(value.lat);
  if (!city || !besieger || lng === null || lat === null) return null;
  const progress = Math.min(100, Math.max(0, Math.round((Number(value.progress) || 0) * 10) / 10));
  const captured = value.captured === true || progress >= 100;
  return {
    id: clean(value.id, 160) || `army-siege-${city.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${besieger.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    city,
    lng,
    lat,
    regionId: clean(value.regionId, 80),
    regionName: clean(value.regionName, 120),
    owner: clean(value.owner, 80),
    besieger,
    armyId: clean(value.armyId, 120),
    armyName: clean(value.armyName, 120),
    capital: value.capital === true,
    progress: captured ? 100 : progress,
    since: clean(value.since, 40),
    lastDate: clean(value.lastDate, 40),
    ...(captured ? { captured: true, capturedDate: clean(value.capturedDate, 40) || clean(value.lastDate, 40) } : {}),
  };
};

const normalizeFrameOccupation = (value) => {
  if (!value || typeof value !== "object") return null;
  const regionId = clean(value.regionId, 120);
  const occupier = clean(value.occupier, 80);
  const previousOwner = clean(value.previousOwner, 80);
  if (!regionId || !occupier || !previousOwner) return null;
  return {
    regionId,
    regionName: clean(value.regionName, 120),
    occupier,
    previousOwner,
    armyId: clean(value.armyId, 120),
    armyName: clean(value.armyName, 120),
    since: clean(value.since, 40),
    lng: lngOf(value.lng),
    lat: latOf(value.lat),
  };
};

const normalizeFrame = (value) => {
  if (!value || typeof value !== "object") return null;
  const date = clean(value.date, 40);
  if (!date) return null;
  const day = Math.max(0, Math.round(Number(value.day) || 0));
  return {
    date,
    day,
    armies: list(value.armies).map(normalizeFrameArmy).filter(Boolean).slice(0, ARMY_TIMELINE_ARMIES),
    sieges: list(value.sieges).map(normalizeFrameSiege).filter(Boolean).slice(0, 60),
    occupations: list(value.occupations).map(normalizeFrameOccupation).filter(Boolean).slice(0, 200),
  };
};

// A saved timeline, bounded and sorted oldest first by date.
export const normalizeArmyTimeline = (value) => {
  if (!value || typeof value !== "object") return null;
  const fromDate = clean(value.fromDate, 40);
  const toDate = clean(value.toDate, 40);
  const frames = list(value.frames)
    .map(normalizeFrame)
    .filter(Boolean)
    .sort((a, b) => compareGameDates(a.date, b.date))
    .slice(-ARMY_TIMELINE_FRAMES);
  if (!frames.length) return null;
  return {
    fromDate: fromDate || frames[0].date,
    toDate: toDate || frames[frames.length - 1].date,
    frames,
  };
};

// The frame the map shows at `date`: the newest frame on or before that date,
// or the first frame when the date is earlier than all of them. null when the
// timeline is empty or the date cannot be placed.
export const timelineFrameAt = (timeline, date) => {
  const kept = normalizeArmyTimeline(timeline);
  if (!kept) return null;
  const wanted = clean(date, 40);
  if (!wanted) return kept.frames[kept.frames.length - 1];
  let chosen = null;
  for (const frame of kept.frames) {
    if (compareGameDates(frame.date, wanted) <= 0) chosen = frame;
    else break;
  }
  return chosen ?? kept.frames[0];
};

// The frame's army as the map and army code read it: its men sit in one
// infantry division so armyMen gives the frame's real count.
export const frameArmy = (army) => {
  const men = Math.max(1, Math.round(Number(army.men) || 0));
  return {
    id: army.id,
    name: army.name,
    owner: army.owner,
    lng: army.lng,
    lat: army.lat,
    divisions: [{ id: `${army.id}-frame`, type: "infantry", men }],
    authorizedMen: men,
    quality: 50,
    status: army.status === "routed" ? "routed" : (army.status === "marching" ? "marching" : "ready"),
    order: army.order || "",
    orderTargetArmyId: army.orderTargetArmyId || "",
    orderTargetName: army.orderTargetName || "",
    orderTarget: null,
    route: list(army.route),
    marchTo: army.marchTo ? { lng: army.marchTo.lng, lat: army.marchTo.lat } : null,
    marchToName: army.marchToName || "",
    regionId: army.regionId || "",
    regionName: army.regionName || "",
  };
};

// The world as the army timeline had it on `date`, laid over `world`: its
// armies, sieges and occupied provinces at that date. Other fields stay as
// `world` has them (the turn's staged world already holds its own changes).
// Returns `world` itself when there is nothing to lay over.
export const applyArmyTimeline = (world, timeline, date) => {
  if (!world || typeof world !== "object") return world;
  const frame = timelineFrameAt(timeline, date);
  if (!frame) return world;
  const ownership = { ...(world.regionOwnershipOverrides || {}) };
  const sovereignty = { ...(world.regionSovereigntyOverrides || {}) };
  const claimants = { ...(world.regionClaimants && typeof world.regionClaimants === "object" ? world.regionClaimants : {}) };
  for (const occupation of frame.occupations) {
    ownership[occupation.regionId] = occupation.occupier;
    sovereignty[occupation.regionId] = occupation.previousOwner;
    const kept = list(claimants[occupation.regionId]).filter((name) => clean(name).toLowerCase() !== occupation.occupier.toLowerCase());
    if (!kept.some((name) => clean(name).toLowerCase() === occupation.previousOwner.toLowerCase())) kept.push(occupation.previousOwner);
    claimants[occupation.regionId] = kept;
  }
  return {
    ...world,
    armies: frame.armies.map(frameArmy),
    armySieges: frame.sieges,
    armyOccupations: frame.occupations,
    regionOwnershipOverrides: ownership,
    regionSovereigntyOverrides: sovereignty,
    regionClaimants: claimants,
  };
};
