/*! Open Historia — same-day short army events as one card © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The named-armies war writes short events of its own: a province occupied, an
// army raised, ready, resting, routed, destroyed or disbanded. Several of them
// can fall on one day. When two or more of those short events share a date,
// they read as one event of that day instead of separate cards. Battles, sieges
// and blockades keep their own cards, and a short event alone on its date stays
// a card of its own.
//
// The Events panel shows a turn in the order of the turn's event list and
// reveals it one event at a time; these helpers keep the reveal on whole days.

const SHORT_ARMY_EVENT = /^army-(occupied|raised|mobilised|mobilized|ready|rested|resting|recovered|routed|destroyed|disbanded)-/i;

export const isShortArmyEvent = (event) => Boolean(event)
  && event.source === "army"
  && !event.battleId
  && SHORT_ARMY_EVENT.test(String(event.id ?? ""));

const dateOf = (event) => String(event?.date ?? "").trim();

// One entry per shown card, in the turn's order:
//   { key, date, events: [event...], start, end, merged }
// start is the index of its first event in `events`, end the index after its
// last. A merged group also spans any cards that stood between its members.
export const groupTurnEvents = (events) => {
  const list = Array.isArray(events) ? events : [];
  const shortByDate = new Map();
  for (const event of list) {
    if (!isShortArmyEvent(event)) continue;
    const date = dateOf(event);
    if (!date) continue;
    if (!shortByDate.has(date)) shortByDate.set(date, []);
    shortByDate.get(date).push(event);
  }
  const emitted = new Set();
  const groups = [];
  list.forEach((event, index) => {
    const date = dateOf(event);
    const sameDay = isShortArmyEvent(event) && (shortByDate.get(date)?.length ?? 0) >= 2 ? shortByDate.get(date) : null;
    if (!sameDay) {
      groups.push({ key: `event:${event?.id ?? index}`, date, events: [event], start: index, end: index + 1, merged: false });
      return;
    }
    if (emitted.has(date)) return;
    emitted.add(date);
    const members = list.filter((other) => sameDay.includes(other));
    const first = list.indexOf(members[0]);
    const last = list.indexOf(members[members.length - 1]);
    groups.push({
      key: `day:${date}:${members[0]?.id ?? index}`,
      date,
      events: members,
      start: first,
      end: last + 1,
      merged: true,
    });
  });
  return groups;
};

// A count of revealed events rounded up to the end of the day it lands in, so
// a merged day is shown whole and never in part.
export const visibleThrough = (events, count) => {
  const total = Array.isArray(events) ? events.length : 0;
  if (!total) return Math.max(0, Math.trunc(Number(count) || 0));
  const value = Math.max(1, Math.min(total, Math.trunc(Number(count) || 1)));
  const group = groupTurnEvents(events).find((entry) => entry.start < value && value < entry.end);
  return group ? Math.min(total, group.end) : value;
};

// The revealed count after "Next event": the next whole day when that day is a
// merged one, otherwise one more event.
export const nextRevealCount = (events, visibleCount) => {
  const list = Array.isArray(events) ? events : [];
  const total = list.length;
  if (!total) return 1;
  const count = Math.max(1, Math.min(total, Math.trunc(Number(visibleCount) || 1)));
  const group = groupTurnEvents(list).find((entry) => entry.end > count);
  if (!group) return total;
  return Math.min(total, Math.max(group.end, count + 1));
};
