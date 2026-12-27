/*! Open Historia — the named armies' period, fought before the story is asked for © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// In the "army" war style the game itself fights the war on land (armyTurn.js).
// A time skip runs that fight for the period it covers BEFORE it asks the AI
// for the story, and hands the model a short block of what the armies did: the
// battles, the sieges laid and broken, the places occupied and the armies
// raised, with their dates and outcomes. So the story tells the war the map
// will show, and does not invent other ground battles in its place.
//
// The same run is made again when the turn is applied (the same seed, the same
// dates), so what the story was told is what lands on the map.

import { diffGameDays } from "../../runtime/gameDates.js";
import { warfareOf } from "../../runtime/warSettings.js";
import { armyTurnEvents, armyTurnRng, runArmyTurn } from "./armyTurn.js";

const clean = (value, most = 400) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
const list = (value) => (Array.isArray(value) ? value : []);

export const ARMY_FORECAST_LINES_MOST = 28;

// The [Armies] block of the prompt for a period already fought. "" when there
// is no forecast or nothing happened.
export const armyForecastBlock = (forecast) => {
  if (!forecast || !Array.isArray(forecast.events)) return "";
  const events = forecast.events.filter((event) => event && clean(event.title));
  if (!events.length) return "";
  const wars = list(forecast.events).filter((event) => event?.kind === "military" && event?.source === "army");
  const ordered = [...wars].sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")));
  const lines = [
    "[Armies — what the game's own armies did this period]",
    "The game has already fought this period's war on land and at sea for these named armies. These happenings are fixed: tell them in your events with these dates, places and outcomes, as the events describe them. Do not write any other battle, siege, capture, landing or named-army fight that is not listed here, and do not move these armies with unitOps.",
  ];
  for (const event of ordered.slice(0, ARMY_FORECAST_LINES_MOST)) {
    lines.push(`- ${clean(event.date) || clean(forecast.toDate) || "this period"}: ${clean(event.title, 200)} — ${clean(event.description, 420)}`);
  }
  if (ordered.length > ARMY_FORECAST_LINES_MOST) {
    lines.push(`- (${ordered.length - ARMY_FORECAST_LINES_MOST} more happenings of the armies this period.)`);
  }
  return lines.join("\n");
};

// Runs the army turn for the period [game.gameDate, toDate] on `world` and
// returns what it did, as events and as the prompt block. null in every other
// war style, on a skip of no whole day, or when nothing happened. Makes no AI
// request and writes nothing.
export const forecastArmyPeriod = ({
  world = null,
  game = null,
  campaignId = "",
  places = [],
  cities = [],
  landGrid = null,
  toDate = "",
} = {}) => {
  if (!world || typeof world !== "object" || !game) return null;
  const fromDate = clean(game?.gameDate || game?.startDate, 40);
  const date = clean(toDate || fromDate, 40);
  if (!fromDate || !date) return null;
  if (warfareOf(world, date) !== "army") return null;
  const days = diffGameDays(fromDate, date);
  if (!Number.isFinite(days) || days <= 0) return null;
  const playerCountry = clean(game?.country, 80);
  try {
    const after = runArmyTurn(world, {
      fromDate,
      toDate: date,
      playerCountry,
      places,
      cities,
      landGrid,
      eventDates: [],
      rng: armyTurnRng(`${campaignId}|${game?.round || 0}|${fromDate}`),
    });
    if (!after || after === world) return null;
    const events = armyTurnEvents(world, after, { date, playerCountry });
    const block = armyForecastBlock({ fromDate, toDate: date, events });
    if (!block) return null;
    return { fromDate, toDate: date, events, block };
  } catch (error) {
    console.warn("[armies] the period could not be foreseen for the story; the turn will still be asked for.", error);
    return null;
  }
};
