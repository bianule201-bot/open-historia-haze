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

// The last battle asked for: { serial, battleId }, or null.
export const getBattleFxRequest = () => request;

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

// Open this battle's full-screen view again.
export const replayBattleFx = (battleId) => {
  const id = String(battleId ?? "").trim();
  if (!id) return;
  serial += 1;
  request = { serial, battleId: id };
  emit();
};

export const watchBattleFx = replayBattleFx;

// (For the tests: as if nothing had been asked.)
export const forgetBattleFxRequests = () => {
  request = null;
  setBattleFxPlaying(false);
};
