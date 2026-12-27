/*! Open Historia — which named army card is open © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// One small store shared by the map and the army card: the id of the army
// whose card is open ("" for none). ArmyLayer draws its selection brackets and
// march reach from it; Selection/Armies.jsx sets it when a card opens or
// closes. Kept apart from both so neither has to import the other.

let selectedId = "";
const listeners = new Set();

export const getSelectedArmyId = () => selectedId;

export const setSelectedArmyId = (id) => {
  const next = typeof id === "string" ? id : "";
  if (next === selectedId) return;
  selectedId = next;
  for (const listener of [...listeners]) listener();
};

export const subscribeArmySelection = (listener) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
