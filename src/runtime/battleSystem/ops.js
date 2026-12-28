/*! Open Historia — Battle System: panel orders applied to a world © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Pure writes from the war panel: an army's order, resuming a paused skip, a
// call-up, cancelling a call-up, disbanding an army, calling allies and
// making peace. Returns { error, world }; the world is null when refused.
// Resuming, calling allies and a peace that is accepted also update the world
// ledger (ownership, war sides, relations, peace treaties and the war's end),
// which is merged into `world`.

import { resumeBattleSystemSkip, setArmyOrder } from "./movement.js";
import { disbandArmy, setMobilisationOrder, cancelMobilisation } from "./mobilisation.js";
import { normalizeBattleSystemState } from "./state.js";
import { callAllies, inviteAlly as inviteAllyCall } from "./allies.js";
import { makePeaceOffer } from "./peace.js";
import { battleSystemOccupationWorldPatch } from "./occupation.js";

const clean = (value, most = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
const sameName = (one, other) => clean(one).toLowerCase() === clean(other).toLowerCase();

export const applyBattleSystemOp = (world, game, op, { graph = null } = {}) => {
  const action = op && typeof op === "object" ? op : null;
  if (!action || !clean(action.op)) return { error: "badOp", world: null };
  const player = clean(game?.country);
  if (!player) return { error: "badPlayer", world: null };
  const date = clean(game?.gameDate || game?.startDate, 40);
  const current = normalizeBattleSystemState(world?.battleSystem) ?? normalizeBattleSystemState({});
  const finish = (next, extra = {}, baseWorld = world) => ({
    error: "",
    ...extra,
    world: { ...baseWorld, battleSystem: normalizeBattleSystemState(next) },
  });

  if (action.op === "resumeSkip") {
    if (!current.pendingSkip) return { error: "noPause", world: null };
    const spies = Array.isArray(world?.spies) ? world.spies : [];
    const wars = Array.isArray(world?.wars) ? world.wars : [];
    const viewers = [...new Set([player, ...current.armies.map((army) => clean(army.owner))].filter(Boolean))];
    const resumed = resumeBattleSystemSkip(current, {
      graph,
      spies,
      viewers,
      wars,
      playerOwners: [player],
      choices: action.choices && typeof action.choices === "object" ? action.choices : {},
      world,
    });
    if (!resumed) return { error: "resumeFailed", world: null };
    const patch = battleSystemOccupationWorldPatch(world, resumed);
    return finish(resumed, { paused: Boolean(resumed.pendingSkip) }, patch ? { ...world, ...patch } : world);
  }

  if (action.op === "armyOrder") {
    const army = current.armies.find((row) => row.id === clean(action.armyId));
    if (!army) return { error: "armyMissing", world: null };
    if (!sameName(army.owner, player)) return { error: "notYourArmy", world: null };
    const result = setArmyOrder(current, {
      armyId: army.id,
      targetId: action.targetId ?? "",
      stance: action.stance,
      formation: action.formation,
      graph,
    });
    if (!result.ok) return { error: result.reason, world: null };
    return finish(result.state);
  }

  if (action.op === "mobilise") {
    const result = setMobilisationOrder(current, {
      owner: player,
      men: action.men,
      rate: action.rate,
      mix: action.mix,
      cityId: action.cityId,
      date,
      graph,
      world,
    });
    if (!result.ok) return { error: result.reason, world: null };
    return finish(result.state, { order: result.order, cost: result.cost });
  }

  if (action.op === "cancelMobilisation") {
    const order = current.mobilisations.find((row) => row.id === clean(action.orderId));
    if (!order) return { error: "orderMissing", world: null };
    if (!sameName(order.owner, player)) return { error: "notYourOrder", world: null };
    const result = cancelMobilisation(current, { orderId: order.id });
    if (!result.ok) return { error: result.reason, world: null };
    return finish(result.state);
  }

  if (action.op === "disbandArmy") {
    const army = current.armies.find((row) => row.id === clean(action.armyId));
    if (!army) return { error: "armyMissing", world: null };
    if (!sameName(army.owner, player)) return { error: "notYourArmy", world: null };
    const result = disbandArmy(current, { armyId: army.id });
    if (!result.ok) return { error: result.reason, world: null };
    return finish(result.state);
  }

  if (action.op === "callAlly") {
    const result = callAllies(world, current, {
      warId: action.warId,
      caller: player,
      date,
    });
    if (!result.ok) return { error: result.reason, world: null };
    return finish(result.state, { responses: result.responses }, result.world);
  }

  if (action.op === "inviteAlly") {
    const result = inviteAllyCall(world, current, {
      warId: action.warId,
      caller: player,
      country: action.country,
      date,
    });
    if (!result.ok) return { error: result.reason, world: null };
    return finish(result.state, { responses: [result.response], invited: result.response.owner }, result.world);
  }

  if (action.op === "offerPeace") {
    const demands = (Array.isArray(action.demands) ? action.demands : []).map((row) => ({
      regionId: row?.regionId,
      kind: ["annex", "return", "trade"].includes(row?.kind) ? row.kind : "annex",
      giveBack: Array.isArray(row?.giveBack) ? row.giveBack : [],
    }));
    const result = makePeaceOffer(world, current, {
      warId: action.warId,
      from: player,
      demands,
      date,
      graph,
    });
    if (!result.ok) return { error: result.reason, world: null };
    if (!result.accepted) {
      return {
        error: result.reason || "peaceRefused",
        world: null,
        accepted: false,
        cost: result.cost,
        earned: result.earned,
      };
    }
    return finish(result.state, {
      accepted: true,
      treaty: result.treaty,
      cost: result.cost,
      earned: result.earned,
      forced: result.forced,
      anger: result.anger,
      returned: result.returned,
      transferred: result.transferred,
    }, result.world);
  }

  return { error: "badOp", world: null };
};
