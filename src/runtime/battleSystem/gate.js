/*! Open Historia — Battle System: its switch and when it may change © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The feature is off by default. Turning it on replaces the normal war
// machinery; turning it off must never strand an army or a war mid-move. These
// helpers are shared by the Features editor and the runtime gates, so both
// answer the same question with the same words.

import { battleSystemOn } from "../gameFeatures.js";
import { gameDateYear } from "../gameDates.js";
import { BATTLE_SYSTEM_SETTINGS } from "./settings.js";
import { hasLiveBattleSystemState, unresolvedWarsOf } from "./state.js";

export { battleSystemOn };

export const battleSystemDateAllowed = (date) => {
  const year = gameDateYear(date);
  if (!Number.isFinite(year)) return false;
  return year >= BATTLE_SYSTEM_SETTINGS.era.firstYear && year <= BATTLE_SYSTEM_SETTINGS.era.lastYear;
};

// "" when the switch may move to `target`; otherwise the reason a player reads.
// Turning it to the state it already has is never blocked. `current` is the
// state the game effectively has now, and `target` the state a button would set.
export const battleSystemToggleBlock = ({ world = null, currentDate = "", date = "", target = true, current = false } = {}) => {
  if (Boolean(target) === Boolean(current)) return "";
  if (target) {
    if (!battleSystemDateAllowed(date || currentDate)) {
      const when = String(date || currentDate || "").trim();
      return when
        ? "Battle System can be turned on only in a game dated 1500 to 1849."
        : "The game date is not known, so Battle System cannot be turned on.";
    }
    if (unresolvedWarsOf(world).length > 0) {
      return "Battle System cannot be turned on while a war is still active or under ceasefire.";
    }
    return "";
  }
  if (hasLiveBattleSystemState(world?.battleSystem)) {
    return "Battle System cannot be turned off while its armies, occupations, call-ups or a paused time skip remain.";
  }
  return "";
};
