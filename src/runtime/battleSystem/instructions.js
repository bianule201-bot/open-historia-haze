/*! Open Historia — Battle System: what the story may not decide, and the guard that removes it © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// With the Battle System on, the game owns armies and occupied ground. The
// model still writes diplomacy, economy and story, but it does not move troops,
// choose battles or hand regions over. The prompt says so, and this guard
// removes those operations even when the model writes them anyway. Keeping the
// guard in a pure module lets the same list be tested and reused by every path.

export const BATTLE_SYSTEM_PROMPT_BLOCK = `[Battle System]
This game's land wars are fought by the game's Battle System. The engine decides armies, movement, supply, scouting, battles, retreats, occupation and peace terms.
Do not narrate a battle, capture, siege, army movement, supply state or transfer of land that happened in this period as an established fact, and do not decide who won or what ground changed hands. Tell only the outcomes the engine gives you, or leave the military outcome out.
Do not write forces, unitOps, regionControlOps, regionTransfers or strikes for this war. They are removed and change nothing. Declarations of war, alliances, peace offers, economy and the wider story are still yours to write.`;

const WAR_IMPACT_KEYS = Object.freeze([
  "forces",
  "regionControlOps",
  "regionTransfers",
  "strikes",
  "unitOps",
]);

// Empty every impact family that would let the story move an old army, strike
// with old aircraft or change who holds land. Other impacts (diplomacy, claims,
// reports, projects, structures, economy) stay on the event.
export const stripBattleSystemEventWarOps = (events = []) => {
  const removed = [];
  const guarded = (Array.isArray(events) ? events : []).map((event) => {
    const impacts = event?.impacts;
    if (!impacts || typeof impacts !== "object" || Array.isArray(impacts)) return event;
    let nextImpacts = null;
    for (const key of WAR_IMPACT_KEYS) {
      const count = Array.isArray(impacts[key]) ? impacts[key].length : 0;
      if (count === 0) continue;
      nextImpacts ??= { ...impacts };
      nextImpacts[key] = [];
      removed.push(`${key}: ${count}`);
    }
    return nextImpacts ? { ...event, impacts: nextImpacts } : event;
  });
  return { events: guarded, changed: removed.length > 0, removed };
};
