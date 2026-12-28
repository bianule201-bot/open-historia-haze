/*! Open Historia — Battle System: asking the map to show a battle replay © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// One small request and whoever listens (GameUI/BattleReplay.jsx). A battle's
// card on the map asks by battle id; the replay reads that battle's stored
// record and nothing else. It knows nothing of the map and loads anywhere.

export const OPEN_BATTLE_REPLAY_EVENT = "oh:bs-battle-replay-open";

export const openBattleReplay = (battleId) => {
  const id = String(battleId ?? "").trim();
  if (!id || typeof window === "undefined") return false;
  window.dispatchEvent(new CustomEvent(OPEN_BATTLE_REPLAY_EVENT, { detail: { battleId: id } }));
  return true;
};
