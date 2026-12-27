/*! Open Historia — the men a country can call up, and the losses it cannot get back © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The "army" war style's manpower ledger (world.armyManpower). A country's men
// fit to fight are its people times its manpower share. Battle losses are
// permanent: they are kept here, country by country, and do not come back by
// themselves. Men returned when an army is disbanded stay part of what the
// country can call up again, because the reserve is worked out from what it
// has and what its field armies now hold:
//
//   fit       people times the manpower share (militaryPower.js)
//   lost      men lost in battle and not yet replaced (world.armyManpower)
//   inArmies  men now in its field armies
//   reserve   fit - lost - inArmies (never below zero)
//
// Men come back only through real measures — a recruiting drive, conscription,
// calling up reservists — ordered in the Actions panel and judged by the AI in
// a time skip. The AI records the men it recovers as
// polityChanges[].military.manpowerRecovered, and how many it may recover in
// one period is set by the country's military reform (armyReformFactor): a
// country that has reformed its army can replace more of its losses each
// period than one that has not. Normally the figure only falls.
//
// Pure apart from the reads of world fields; loads under plain Node.

import { MANPOWER_PERCENT, militaryProfile, peopleFor } from "./militaryPower.js";
import { warSettingsOf } from "./warSettings.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => clean(value).toLowerCase();
const clamp = (value, least, most) => Math.min(most, Math.max(least, value));

// The share of a country's lost men it may recover in one period, at reform 1.
// Its military reform lifts this up to ARMY_REFORM_BOOST_MOST times as much.
export const MANPOWER_RECOVER_SHARE = 0.2;
export const ARMY_REFORM_BOOST_MOST = 1.5;
// The most men kept for one country in the ledger (a sanity cap, not a rule).
const LOST_MOST = 2000000000;
const LEDGER_MOST = 200;

// The ledger as the world keeps it: [{ country, lost }], country by country,
// losses rounded to whole men.
export const normalizeArmyManpower = (value) => {
  if (!Array.isArray(value)) return [];
  const byCountry = new Map();
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const country = clean(entry.country);
    const lost = Math.round(Number(entry.lost));
    if (!country || !Number.isFinite(lost) || lost <= 0) continue;
    const key = fold(country);
    byCountry.set(key, { country, lost: Math.min(LOST_MOST, Math.max(0, Math.round((byCountry.get(key)?.lost ?? 0) + lost))) });
  }
  return [...byCountry.values()].slice(0, LEDGER_MOST);
};

// The men of `country` lost in battle and not yet replaced.
export const armyManpowerLost = (world, country) => {
  const key = fold(country);
  if (!key) return 0;
  return normalizeArmyManpower(world?.armyManpower).find((entry) => fold(entry.country) === key)?.lost ?? 0;
};

// The ledger after `men` of `country` are lost in battle.
export const armyManpowerAfterLoss = (world, country, men) => {
  const name = clean(country);
  const lost = Math.round(Number(men));
  const ledger = normalizeArmyManpower(world?.armyManpower);
  if (!name || !Number.isFinite(lost) || lost <= 0) return ledger;
  const key = fold(name);
  const found = ledger.find((entry) => fold(entry.country) === key);
  if (found) return ledger.map((entry) => (fold(entry.country) === key ? { ...entry, lost: Math.min(LOST_MOST, entry.lost + lost) } : entry));
  return [...ledger, { country: name, lost: Math.min(LOST_MOST, lost) }].slice(-LEDGER_MOST);
};

// How far a country's military reforms lift its age's ceiling: up to half
// again (ARMY_REFORM_BOOST_MOST). Its military figures say how far it has
// reformed, against its age's norm:
//   manpower  its manpower share above the usual share of its people (the
//             world's own, else 12): conscription, a reserve and a mass
//             call-up are what let a nation raise armies beyond its age's norm;
//   army      its land arm, technology, quality and spending above the middle
//             (50): a larger standing army, a general staff, better arms and
//             the money to keep men in the field.
// The boost climbs from 1 with each gain, never falls below 1, and is held at
// ARMY_REFORM_BOOST_MOST. A small state stays small: its own people, manpower
// and land still set what it actually raises.
export const reformFactorFor = (world, country, figures = null) => {
  const counted = figures ?? militaryProfile(world, country)?.figures ?? {};
  const settings = warSettingsOf(world);
  const usualShare = Number(settings?.manpowerShare) > 0 ? Number(settings.manpowerShare) : MANPOWER_PERCENT;
  const share = Number(counted.manpowerShare);
  const shareGain = Number.isFinite(share) && usualShare > 0
    ? clamp((share - usualShare) / usualShare, 0, 2)
    : 0;
  const armGain = ["land", "quality", "technology", "spending"].reduce((sum, field) => {
    const value = Number(counted[field]);
    return sum + (Number.isFinite(value) ? clamp((value - 50) / 50, 0, 1) : 0);
  }, 0) / 4;
  return clamp(1 + 0.35 * shareGain + 0.3 * armGain, 1, ARMY_REFORM_BOOST_MOST);
};

// The most men `country` may recover in one period through real measures:
// MANPOWER_RECOVER_SHARE of its unrecovered losses, lifted by its reform.
export const manpowerRecoveryCap = (world, country, lost = null) => {
  const missing = lost === null || lost === undefined ? armyManpowerLost(world, country) : Number(lost);
  if (!Number.isFinite(missing) || missing <= 0) return 0;
  return Math.max(1, Math.round(missing * MANPOWER_RECOVER_SHARE * reformFactorFor(world, country)));
};

// The ledger after `country` recovers up to `men` of its lost men: never more
// than it has lost, nor more than its recovery cap for one period.
export const armyManpowerAfterRecovery = (world, country, men) => {
  const name = clean(country);
  const wanted = Math.round(Number(men));
  const ledger = normalizeArmyManpower(world?.armyManpower);
  if (!name || !Number.isFinite(wanted) || wanted <= 0) return ledger;
  const key = fold(name);
  const found = ledger.find((entry) => fold(entry.country) === key);
  if (!found) return ledger;
  const allowed = Math.min(wanted, found.lost, manpowerRecoveryCap(world, name, found.lost));
  if (allowed <= 0) return ledger;
  const left = found.lost - allowed;
  if (left <= 0) return ledger.filter((entry) => fold(entry.country) !== key);
  return ledger.map((entry) => (fold(entry.country) === key ? { ...entry, lost: left } : entry));
};

// The men fit to fight for a country: its people times its manpower share.
export const fitMenFor = (world, country) => {
  const people = Number(peopleFor(world, country)) || 0;
  const profile = militaryProfile(world, country);
  const share = Number(profile?.figures?.manpowerShare);
  if (!(people > 0) || !Number.isFinite(share) || share <= 0) return 0;
  return Math.round((people * share) / 100);
};
