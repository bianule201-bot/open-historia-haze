/*! Open Historia — Battle System: the era a game is fought in © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The Battle System works on every date. The date and the scenario's Era
// setting (world.warSettings.era, 0 to 3, or null to read the date) choose one
// of four eras. The era decides the army marker model on the map, the fallback
// economy when no country sheet gives a GDP, and the war-start call-up share
// and arrival pace. Pure and shared by the runtime, panel and map layers.

import { eraOf } from "../unitMotion.js";
import { eraSettingOf } from "../warSettings.js";
import { BATTLE_SYSTEM_SETTINGS } from "./settings.js";

const S = BATTLE_SYSTEM_SETTINGS;

// The era a game is fought in: { index, key, label, ...era settings }.
export const battleSystemEra = (world = null, date = "", eraOverride = null) => {
  const override = Number.isInteger(eraOverride) && eraOverride >= 0 && eraOverride <= 3 ? eraOverride : null;
  const index = override ?? eraOf(date, eraSettingOf(world ?? {}));
  const base = S.era.eras[index] ?? S.era.eras[1];
  return { index, ...base };
};

export const battleSystemEraKey = (world = null, date = "", eraOverride = null) => battleSystemEra(world, date, eraOverride).key;

// The mobilisation settings for an era: the shared settings with the era's
// arrival interval and interval share on top.
export const battleSystemEraMobilisation = (world = null, date = "", eraOverride = null) => {
  const era = battleSystemEra(world, date, eraOverride);
  return {
    ...S.mobilisation,
    arrivalIntervalDays: era.arrivalIntervalDays,
    arrivalShareEveryInterval: era.arrivalShareEveryInterval,
  };
};
