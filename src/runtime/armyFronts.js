/*! Open Historia — army groups: several armies with one plan, one goal and one route © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The "army" war style's fronts. A group (front) belongs to one country and
// holds a list of its armies. It has a goal point and a mode:
//
//   advance  the group marches on the goal together: the strongest army leads,
//            the rest march on the same goal, and a straggler further than
//            ARMY_FRONT_SUPPORT_KM behind the lead closes up on it first.
//   hold     every army of the group keeps the ground it stands on.
//   screen   the lead holds; the rest stay within support distance of it.
//
// The strongest ready army of the group is its lead. A defeated lead is routed
// and falls back on its own; the next strongest takes over, and while no army
// of the group is ready the group stands fast. `auto` groups take in every new
// army of their country that is not in another group.
//
// Pure apart from the records handed in; loads under plain Node.

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => clean(value).toLowerCase();
const number = (value) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : NaN;
};

export const ARMY_FRONT_MODES = Object.freeze(["advance", "hold", "screen"]);
export const ARMY_FRONT_MODE_LABELS = Object.freeze({ advance: "Advance", hold: "Hold", screen: "Screen" });
// How far behind its lead an army of a group may be before it closes up.
export const ARMY_FRONT_SUPPORT_KM = 240;
// An army within this distance of the goal has arrived and holds there.
export const ARMY_FRONT_ARRIVED_KM = 25;

const normalizeGoal = (value) => {
  if (!value || typeof value !== "object") return null;
  const lng = number(value.lng);
  const lat = number(value.lat);
  if (!Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lng) > 180 || Math.abs(lat) > 90) return null;
  return {
    lng,
    lat,
    regionId: clean(value.regionId),
    regionName: clean(value.regionName),
  };
};

export const normalizeArmyFront = (value) => {
  if (!value || typeof value !== "object") return null;
  const id = clean(value.id);
  const owner = clean(value.owner);
  if (!id || !owner) return null;
  const mode = ARMY_FRONT_MODES.includes(clean(value.mode).toLowerCase()) ? clean(value.mode).toLowerCase() : "advance";
  const armyIds = Array.isArray(value.armyIds)
    ? [...new Set(value.armyIds.map((entry) => clean(entry)).filter(Boolean))]
    : [];
  const goal = normalizeGoal(value.goal);
  return {
    id,
    name: clean(value.name) || `${owner} army group`,
    owner,
    mode,
    goal,
    auto: value.auto === true,
    armyIds,
  };
};

export const normalizeArmyFronts = (value) => {
  if (!Array.isArray(value)) return [];
  const out = [];
  const seen = new Set();
  for (const entry of value) {
    const front = normalizeArmyFront(entry);
    if (!front || seen.has(front.id)) continue;
    seen.add(front.id);
    out.push(front);
  }
  return out;
};

// A new group record. `goal` may be null; an advance group with no goal stands.
export const makeArmyFront = ({ id, name = "", owner, mode = "advance", goal = null, auto = false, armyIds = [] } = {}) => normalizeArmyFront({
  id: clean(id) || `front-${fold(owner)}-${Date.now()}`,
  name,
  owner,
  mode,
  goal,
  auto,
  armyIds,
});

export const frontsOf = (fronts, country) => normalizeArmyFronts(fronts).filter((front) => fold(front.owner) === fold(country));

// The group an army belongs to: a group that names it, else an automatic group
// of its own country.
export const frontForArmy = (fronts, army) => {
  const owner = fold(army?.owner);
  if (!owner) return null;
  const list = normalizeArmyFronts(fronts);
  const named = list.find((front) => front.armyIds.includes(clean(army?.id)));
  if (named) return named;
  return list.find((front) => front.auto && fold(front.owner) === owner) || null;
};

// The group's lead: its strongest ready army (strength is handed in, so this
// file stays free of the battle rules). null while every army is routed.
export const frontLeadOf = (front, armies, strengthOf = () => 0) => {
  let best = null;
  let bestPower = -Infinity;
  for (const army of Array.isArray(armies) ? armies : []) {
    if (!army || army.status === "routed") continue;
    const power = Number(strengthOf(army)) || 0;
    if (power > bestPower) {
      bestPower = power;
      best = army;
    }
  }
  return best;
};

// Whether an army of `front` is a follower that must close up on its lead:
// it stands further than ARMY_FRONT_SUPPORT_KM from the lead's point.
export const frontNeedsCatchUp = (army, lead, km) => {
  if (!army || !lead || army.id === lead.id) return false;
  const distance = Number(km);
  return Number.isFinite(distance) && distance > ARMY_FRONT_SUPPORT_KM;
};

// A front goal under a point: the nearest named place gives the region name.
export const frontGoalAt = (point, places = []) => {
  const lng = number(point?.lng);
  const lat = number(point?.lat);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  let best = null;
  let bestKm = Infinity;
  for (const entry of Array.isArray(places) ? places : []) {
    const ex = number(entry?.lng ?? entry?.latitude);
    const ey = number(entry?.lat ?? entry?.longitude);
    if (!Number.isFinite(ex) || !Number.isFinite(ey)) continue;
    const dx = (ex - lng) * Math.cos(((lat + ey) / 2) * (Math.PI / 180)) * 111.32;
    const dy = (ey - lat) * 110.57;
    const km = Math.sqrt(dx * dx + dy * dy);
    if (km < bestKm) {
      bestKm = km;
      best = { lng, lat, regionId: clean(entry.id), regionName: clean(entry.name) };
    }
  }
  return best || { lng, lat, regionId: "", regionName: "" };
};
