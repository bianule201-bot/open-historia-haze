/*! Open Historia — Battle System: allies, shared targets and commitment © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// An ally fights beside you on a shared target, but you never command its
// armies. Trust sets its commitment: full allies join and take every AI
// priority; limited allies hold and defend only their own ground; wavering
// allies refuse the call. A refusal costs trust, and a hold costs a little.
// Calling an ally changes the war ledger only by adding a joining ally to the
// caller's side or taking a refusing ally off it.
//
// Pure. No map file, feature switch or model is read here.

import { BATTLE_SYSTEM_SETTINGS } from "./settings.js";
import { normalizeBattleSystemState, BATTLE_SYSTEM_ALLY_COMMITMENTS } from "./state.js";

const S = BATTLE_SYSTEM_SETTINGS.allies;
const clean = (value, most = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
const fold = (value) => clean(value).toLowerCase();
const sameName = (one, other) => fold(one) === fold(other);
const finite = (value, fallback = 0) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};
const list = (value) => (Array.isArray(value) ? value : []);
const uniqueNames = (values) => {
  const seen = new Set();
  const out = [];
  for (const raw of list(values)) {
    const name = clean(raw);
    const key = fold(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
};

const clampTrust = (trust, settings = S) => Math.max(
  finite(settings?.trustMin, S.trustMin),
  Math.min(finite(settings?.trustMax, S.trustMax), trust),
);

export const commitmentForTrust = (trust, settings = S) => {
  const value = finite(trust, finite(settings?.trustStart, S.trustStart));
  if (value >= finite(settings?.fullFromTrust, S.fullFromTrust)) return "full";
  if (value >= finite(settings?.limitedFromTrust, S.limitedFromTrust)) return "limited";
  return "wavering";
};

const TRUST_DELTA = {
  join: () => finite(S.joinTrustGain, 5),
  hold: (settings) => -Math.abs(finite(settings?.holdTrustCost, S.holdTrustCost)),
  refuse: (settings) => -Math.abs(finite(settings?.refuseTrustCost, S.refuseTrustCost)),
};

const decisionFor = (commitment) => (commitment === "full" ? "join" : commitment === "limited" ? "hold" : "refuse");

const sideOf = (war, owner) => {
  const who = fold(owner);
  if (!who) return "";
  if (uniqueNames(war?.sideA).some((name) => sameName(name, owner))) return "A";
  if (uniqueNames(war?.sideB).some((name) => sameName(name, owner))) return "B";
  return "";
};

const sideNames = (war, side) => uniqueNames(side === "A" ? war?.sideA : war?.sideB);
const activeWorldWars = (worldWars) => list(worldWars).filter((war) => war && clean(war.id) && fold(war.status || "active") !== "ended");

const firstGoalOf = (state, war, side) => {
  const row = state.wars.find((entry) => entry.warId === clean(war?.id));
  const goals = row?.goals ?? {};
  for (const name of sideNames(war, side)) {
    const key = Object.keys(goals).find((candidate) => sameName(candidate, name));
    const first = list(key ? goals[key] : null).map((name) => clean(name)).find(Boolean);
    if (first) return first;
  }
  const rawGoals = war?.goals && typeof war.goals === "object" && !Array.isArray(war.goals) ? war.goals : {};
  for (const name of sideNames(war, side)) {
    const key = Object.keys(rawGoals).find((candidate) => sameName(candidate, name));
    const first = list(key ? rawGoals[key] : null).map((name) => clean(name)).find(Boolean);
    if (first) return first;
  }
  return "";
};

// Add or refresh one ally row. Existing trust and status are kept; commitment
// follows trust. A row for a country no longer on that war's side is kept as
// the record of its refusal or hold, so a later call does not forget it.
const upsertAlly = (allies, row) => {
  const index = allies.findIndex((entry) => entry.warId === row.warId && sameName(entry.owner, row.owner));
  if (index < 0) return [...allies, row];
  return allies.map((entry, at) => (at === index ? { ...entry, ...row } : entry));
};

// Read every live war in the world ledger and make sure each country on a
// side with an ally has a row: commitment from its trust, shared target from
// the side's war goal.
export const syncBattleSystemAllies = (state, worldWars = [], { settings = S } = {}) => {
  const current = normalizeBattleSystemState(state);
  if (!current) return current;
  let allies = [...current.allies];
  for (const war of activeWorldWars(worldWars)) {
    const warId = clean(war.id);
    for (const side of ["A", "B"]) {
      const names = sideNames(war, side);
      if (names.length < 2) continue;
      const sharedTarget = firstGoalOf(current, war, side);
      for (const owner of names) {
        const existing = allies.find((entry) => entry.warId === warId && sameName(entry.owner, owner));
        const trust = clampTrust(existing ? existing.trust : finite(settings?.trustStart, S.trustStart), settings);
        allies = upsertAlly(allies, {
          warId,
          owner,
          commitment: commitmentForTrust(trust, settings),
          trust,
          status: existing?.status ?? "joined",
          sharedTarget: existing?.sharedTarget || sharedTarget,
          calledDate: existing?.calledDate ?? "",
          answeredDate: existing?.answeredDate ?? "",
        });
      }
    }
  }
  return normalizeBattleSystemState({ ...current, allies });
};

const withWarSides = (world, warId, mutate) => {
  const wars = list(world?.wars);
  let changed = false;
  const next = wars.map((war) => {
    if (!war || clean(war.id) !== warId) return war;
    const sideA = uniqueNames(war.sideA);
    const sideB = uniqueNames(war.sideB);
    const updated = mutate({ sideA, sideB });
    if (!updated) return war;
    if (updated.sideA.length === sideA.length && updated.sideB.length === sideB.length
      && updated.sideA.every((name, at) => sideA[at] === name)
      && updated.sideB.every((name, at) => sideB[at] === name)) return war;
    changed = true;
    return { ...war, sideA: updated.sideA, sideB: updated.sideB };
  });
  return changed ? { ...world, wars: next } : world;
};

const addToSide = (side, owner) => (side.some((name) => sameName(name, owner)) ? side : [...side, owner]);
const removeFromSide = (side, owner) => side.filter((name) => !sameName(name, owner));

// Answer a call for one ally. `decision` is join, hold or refuse; empty picks
// the decision its commitment allows. Returns the next state, world and the
// trust change. The war's other side is untouched.
export const answerAllyCall = (world, state, {
  warId = "",
  owner = "",
  decision = "",
  caller = "",
  date = "",
  settings = S,
} = {}) => {
  const current = normalizeBattleSystemState(state);
  const id = clean(warId);
  const who = clean(owner);
  if (!current || !id || !who) return { ok: false, reason: "badCall", state, world, response: null };
  const war = activeWorldWars(world?.wars).find((entry) => clean(entry.id) === id);
  if (!war) return { ok: false, reason: "warMissing", state, world, response: null };
  const side = sideOf(war, caller) || sideOf(war, who);
  if (!side) return { ok: false, reason: "notInWar", state, world, response: null };
  const existing = current.allies.find((entry) => entry.warId === id && sameName(entry.owner, who));
  const trustBefore = clampTrust(existing ? existing.trust : finite(settings?.trustStart, S.trustStart), settings);
  const commitment = commitmentForTrust(trustBefore, settings);
  const choice = ["join", "hold", "refuse"].includes(decision) ? decision : decisionFor(commitment);
  const alreadyJoined = choice === "join" && existing?.status === "joined";
  const delta = alreadyJoined ? 0 : TRUST_DELTA[choice](settings);
  const trustAfter = clampTrust(trustBefore + delta, settings);
  const response = {
    warId: id,
    owner: who,
    commitment,
    decision: choice,
    trustBefore,
    trustAfter,
    sharedTarget: existing?.sharedTarget || firstGoalOf(current, war, side),
  };
  const row = {
    warId: id,
    owner: who,
    commitment: commitmentForTrust(trustAfter, settings),
    trust: trustAfter,
    status: choice === "join" ? "joined" : choice === "hold" ? "holding" : "refused",
    sharedTarget: response.sharedTarget,
    calledDate: toDate(date),
    answeredDate: toDate(date),
  };
  const allies = upsertAlly([...current.allies], row);
  let nextWorld = world;
  if (choice === "join") {
    nextWorld = withWarSides(world, id, ({ sideA, sideB }) => (side === "A"
      ? { sideA: addToSide(sideA, who), sideB }
      : { sideA, sideB: addToSide(sideB, who) }));
  } else if (choice === "refuse") {
    nextWorld = withWarSides(world, id, ({ sideA, sideB }) => (side === "A"
      ? { sideA: removeFromSide(sideA, who), sideB }
      : { sideA, sideB: removeFromSide(sideB, who) }));
  }
  return {
    ok: true,
    reason: "",
    state: normalizeBattleSystemState({ ...current, allies }),
    world: nextWorld,
    response,
  };
};

const toDate = (value) => clean(value, 40);

// Invite one country that is not yet on either side of the war. A country
// already asked this war is not asked again; an enemy is never invited.
export const inviteAlly = (world, state, {
  warId = "",
  caller = "",
  country = "",
  date = "",
  settings = S,
} = {}) => {
  const current = normalizeBattleSystemState(state);
  const id = clean(warId);
  const who = clean(caller);
  const invited = clean(country);
  if (!current || !id || !who || !invited) return { ok: false, reason: "badCall", state, world, response: null };
  const war = activeWorldWars(world?.wars).find((entry) => clean(entry.id) === id);
  if (!war) return { ok: false, reason: "warMissing", state, world, response: null };
  const side = sideOf(war, who);
  if (!side) return { ok: false, reason: "notInWar", state, world, response: null };
  if (sameName(invited, who)) return { ok: false, reason: "badCall", state, world, response: null };
  const theirSide = sideOf(war, invited);
  if (theirSide && theirSide !== side) return { ok: false, reason: "enemyAlly", state, world, response: null };
  if (theirSide === side) return { ok: false, reason: "alreadyAlly", state, world, response: null };
  const existing = current.allies.find((entry) => entry.warId === id && sameName(entry.owner, invited));
  if (existing && (clean(existing.calledDate) || clean(existing.answeredDate))) {
    return { ok: false, reason: "alreadyAsked", state, world, response: null };
  }
  return answerAllyCall(world, current, {
    warId: id,
    owner: invited,
    caller: who,
    date,
    settings,
  });
};

// Call every ally on the caller's side of a war. Full allies join, limited
// allies hold, wavering allies refuse; every answer changes trust by the
// settings and one shared result is returned with each ally's answer. An ally
// that already answered this war's call is not asked again, so repeated calls
// cannot drain its trust or take it off the side a second time.
export const callAllies = (world, state, {
  warId = "",
  caller = "",
  date = "",
  settings = S,
} = {}) => {
  const current = normalizeBattleSystemState(state);
  const id = clean(warId);
  const who = clean(caller);
  if (!current || !id || !who) return { ok: false, reason: "badCall", state, world, responses: [] };
  const war = activeWorldWars(world?.wars).find((entry) => clean(entry.id) === id);
  if (!war) return { ok: false, reason: "warMissing", state, world, responses: [] };
  const side = sideOf(war, who);
  if (!side) return { ok: false, reason: "notInWar", state, world, responses: [] };
  const sideMembers = sideNames(war, side);
  const allyNames = uniqueNames([
    ...sideMembers.filter((name) => !sameName(name, who)),
    ...current.allies.filter((row) => row.warId === id && !sameName(row.owner, who)).map((row) => row.owner),
  ]).filter((name) => sideOf(war, name) === side || !sideOf(war, name));
  let nextWorld = world;
  let nextState = current;
  const responses = [];
  for (const ally of allyNames) {
    if (sameName(ally, who)) continue;
    const existing = current.allies.find((row) => row.warId === id && sameName(row.owner, ally));
    if (existing && (clean(existing.calledDate) || clean(existing.answeredDate))) {
      const trust = clampTrust(existing.trust, settings);
      const decision = existing.status === "joined" ? "join" : existing.status === "holding" ? "hold" : "refuse";
      responses.push({
        warId: id,
        owner: ally,
        commitment: existing.commitment || commitmentForTrust(trust, settings),
        decision,
        trustBefore: trust,
        trustAfter: trust,
        sharedTarget: existing.sharedTarget || firstGoalOf(current, war, side),
        repeated: true,
      });
      continue;
    }
    const answer = answerAllyCall(nextWorld, nextState, {
      warId: id,
      owner: ally,
      caller: who,
      date,
      settings,
    });
    if (!answer.ok) continue;
    nextWorld = answer.world;
    nextState = answer.state;
    responses.push(answer.response);
  }
  return { ok: true, reason: "", state: nextState, world: nextWorld, responses };
};

// True when an ally may only defend its own ground (limited or holding), and
// false when it has refused the war altogether.
export const allyPolicyFor = (state, { warId = "", owner = "", settings = S } = {}) => {
  const current = normalizeBattleSystemState(state);
  const row = current?.allies.find((entry) => entry.warId === clean(warId) && sameName(entry.owner, owner));
  if (!row) return { known: false, commitment: "full", status: "joined", defensiveOnly: false, refused: false, trust: finite(settings?.trustStart, S.trustStart) };
  const commitment = BATTLE_SYSTEM_ALLY_COMMITMENTS.includes(row.commitment) ? row.commitment : commitmentForTrust(row.trust, settings);
  return {
    known: true,
    commitment,
    status: row.status,
    defensiveOnly: row.status === "refused" || row.status === "holding" || commitment !== "full",
    refused: row.status === "refused",
    trust: row.trust,
  };
};
