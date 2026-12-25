/*! Open Historia — the named armies' battle clash animation plan © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Which new battles play the clash animation on the map, and how big it is:
//
//   full   a battle where the player's own country fought: the whole show,
//          with a verdict tag at the end;
//   small  another country's battle that is on screen: the clash burst and a
//          little smoke, no tag;
//   none   a battle off screen: no animation at all (its pin is on the map).
//
// At most ARMY_FX_MOST battles animate per look. Loading a game (every battle
// in the list is new) does not play the history back. Pure; loads under Node.
// Map/ArmyBattleFx.jsx draws what this plans.

export const ARMY_FX_FULL = "full";
export const ARMY_FX_SMALL = "small";
export const ARMY_FX_MOST = 3;

const fold = (value) => String(value ?? "").replace(/\s+/g, " ").trim().toLowerCase();

// Whether the player's country was one of the two sides.
export const isBattlePlayerRelated = (battle, player) => {
  const key = fold(player);
  if (!key) return false;
  return fold(battle?.sides?.attacker?.country) === key || fold(battle?.sides?.defender?.country) === key;
};

// The size of animation one battle gets: "full", "small" or "" (none).
export const battleFxMode = (battle, { player = "", onScreen = null } = {}) => {
  if (!battle?.id) return "";
  if (isBattlePlayerRelated(battle, player)) return ARMY_FX_FULL;
  if (typeof onScreen === "function" && onScreen(battle)) return ARMY_FX_SMALL;
  return "";
};

// The battles to animate now: { known, queue }. `knownIds` is the set of battle
// ids already seen (null on the first look: every battle is just history, so
// nothing plays). A whole new list of ids means another game was opened, not a
// turn's battles, so those only join `known`.
// `onScreen(battle)` says whether a battle is in the map's view.
export const newBattleFxQueue = (battles, knownIds, { player = "", onScreen = null, most = ARMY_FX_MOST } = {}) => {
  const list = (Array.isArray(battles) ? battles : []).filter((battle) => battle && typeof battle === "object" && battle.id);
  const ids = list.map((battle) => battle.id);
  const known = knownIds instanceof Set ? knownIds : new Set(Array.isArray(knownIds) ? knownIds : []);
  if (knownIds === null || knownIds === undefined) return { known: new Set(ids), queue: [] };
  const fresh = list.filter((battle) => !known.has(battle.id));
  const nextKnown = new Set([...known, ...ids]);
  // Another game's battles: none of today's ids were known before.
  if (known.size && list.length && fresh.length === list.length) return { known: nextKnown, queue: [] };
  const queue = [];
  const cap = Math.max(0, Math.round(Number(most) || 0));
  for (const battle of fresh) {
    if (queue.length >= cap) break;
    const mode = battleFxMode(battle, { player, onScreen });
    if (!mode) continue;
    queue.push({ battle, mode });
  }
  return { known: nextKnown, queue };
};

// Flat dust and smoke puffs for one clash, in screen pixels about the meeting
// point: [{ dx, dy, size, delay, rise, tone }]. The same battle always gives
// the same puffs. `men` (the men engaged) sets how many there are.
export const clashPuffs = (seedText = "", men = 0) => {
  const text = String(seedText ?? "");
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  let state = hash >>> 0;
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const count = Math.min(12, 5 + Math.floor(Math.min(1, Math.max(0, Number(men) || 0) / 220000) * 5));
  const puffs = [];
  for (let index = 0; index < count; index += 1) {
    const dust = index % 2 === 0;
    puffs.push({
      dx: Math.round((random() - 0.5) * (dust ? 64 : 46)),
      dy: Math.round((random() - 0.5) * (dust ? 26 : 18)),
      size: Math.round(dust ? 12 + random() * 12 : 18 + random() * 20),
      delay: Math.round(dust ? 60 + random() * 300 : 430 + random() * 380),
      rise: Math.round(dust ? 8 + random() * 10 : 28 + random() * 22),
      tone: dust ? "dust" : "smoke",
    });
  }
  return puffs;
};
