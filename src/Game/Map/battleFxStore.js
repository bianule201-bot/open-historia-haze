/*! Open Historia — which army battle the map is asked to play again © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A battle's report or its event on the timeline asks for the battle's own
// full-screen view (Map/ArmyBattleFx.jsx) with its "See battle" pill. The
// view does not touch the map or its camera. One small request and whoever
// listens; it knows nothing of the map and loads anywhere.

let serial = 0;
let request = null;
let playing = false;
const listeners = new Set();
const playingListeners = new Set();

const emit = () => {
  for (const listener of [...listeners]) listener();
};

// The last battle asked for: { serial, battleId, battle }, or null. `battle`
// is the battle record itself when the caller had it at hand: while a turn's
// events are being read the map's staged world may not hold the new battle
// yet, so the view can still open the battle the event just named.
export const getBattleFxRequest = () => request;

const battleIdOf = (value) => String(value ?? "").trim();

// The battle a request asks for: the map's own live record when it holds one
// (freshest state), else the record the request carried, else null.
export const battleForRequest = (wanted, battles = []) => {
  const id = battleIdOf(wanted?.battleId);
  if (!id) return null;
  const list = Array.isArray(battles) ? battles : [];
  const found = list.find((entry) => entry && battleIdOf(entry.id) === id);
  if (found) return found;
  return wanted?.battle && battleIdOf(wanted.battle.id) === id ? wanted.battle : null;
};

export const subscribeBattleFxRequests = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

// Kept for older callers; the full-screen battle view no longer hides the
// Events panel, so nothing flickers when a battle is opened.
export const isBattleFxPlaying = () => playing;

export const subscribeBattleFxPlaying = (listener) => {
  playingListeners.add(listener);
  return () => playingListeners.delete(listener);
};

export const setBattleFxPlaying = (on) => {
  const next = Boolean(on);
  if (next === playing) return;
  playing = next;
  for (const listener of [...playingListeners]) listener(playing);
};

// Open this battle's full-screen view again. `battle` is optional: pass the
// record when you have it (a battle event on the timeline), so the view opens
// even before the map's world holds that battle.
export const replayBattleFx = (battleId, battle = null) => {
  const id = battleIdOf(battleId);
  if (!id) return;
  serial += 1;
  request = {
    serial,
    battleId: id,
    battle: battle && typeof battle === "object" && battleIdOf(battle.id) === id ? battle : null,
  };
  emit();
};

export const watchBattleFx = replayBattleFx;

// (For the tests: as if nothing had been asked.)
export const forgetBattleFxRequests = () => {
  request = null;
  setBattleFxPlaying(false);
};
