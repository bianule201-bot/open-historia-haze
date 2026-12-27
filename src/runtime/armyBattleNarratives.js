/*! Open Historia — one card per named-army battle on the timeline © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The army turn writes a battle event of its own (id "army-<battleId>", source
// "army"), which the Events panel shows as the battle's own card. The turn's
// story also writes a plain event about the same battle, because the army
// forecast asks it to tell what the armies did. That plain copy stays off the
// timeline while the battle's own event is on it, so a battle is never shown
// twice, once as a plain paragraph card.

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => clean(value)
  .toLowerCase()
  .normalize("NFD")
  .replace(/[\u0300-\u036f]/g, "")
  .replace(/[^a-z0-9]+/g, " ")
  .trim();
const hasPhrase = (text, phrase) => Boolean(phrase) && ` ${text} `.includes(` ${phrase} `);

// Whether `event` is a plain (not the army turn's own) telling of `battle`:
// same date, and it names the battle or names its place and both sides.
export const isNarratedBattleOf = (event, battle) => {
  if (!event || !battle) return false;
  if (event.source === "army" || event.battleId) return false;
  const date = clean(event.date);
  if (!date || date !== clean(battle.date)) return false;
  const text = fold(`${event.title || ""} ${event.description || ""}`);
  if (!text) return false;
  const battleName = fold(battle.name);
  if (battleName && hasPhrase(text, battleName)) return true;
  const regionName = fold(battle.location?.regionName);
  const sides = [battle.sides?.attacker?.country, battle.sides?.defender?.country].map(fold).filter(Boolean);
  const bothSides = sides.length === 2 && sides.every((name) => hasPhrase(text, name));
  return bothSides && Boolean(regionName) && hasPhrase(text, regionName);
};

// `events` without the plain copies of any battle whose own event (source
// "army", with a battleId) is on the list too. Battles are `world.armyBattles`.
export const dropNarratedBattleEvents = (events, battles = []) => {
  const list = Array.isArray(events) ? events : [];
  const records = new Map(
    (Array.isArray(battles) ? battles : [])
      .map((battle) => [clean(battle?.id), battle])
      .filter(([id, battle]) => id && battle),
  );
  const own = [];
  for (const event of list) {
    if (event?.source !== "army" || !event?.battleId) continue;
    const battle = records.get(clean(event.battleId));
    if (battle) own.push(battle);
  }
  if (!own.length) return list;
  return list.filter((event) => {
    if (event?.source === "army") return true;
    return !own.some((battle) => isNarratedBattleOf(event, battle));
  });
};
