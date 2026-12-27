/*! Open Historia — the War panel's fleet orders in the "army" war style © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The named-armies war style's fleets are old-style world units (world.units,
// type "naval", runtime/naval/armyBlockade.js), not the forces engine's fleets
// (runtime/forces/fleets.js), so their orders go through fleetOps.js here
// instead of the forces engine's own seam (runtime/forcesWrites.js).
// Same shape as warRoomWrites.js sendFortifyOp: held to the map (readChart),
// refused while a turn is running, written through the world queue.

import { applyFleetOp, cleanFleetOp } from "./fleetOps.js";
import { mutateWorldState, readGameData } from "../gameState.js";
import { TURN_RUNNING_REFUSAL } from "../warRoomWrites.js";

export const sendFleetOp = async (op, { turnRunning = () => false, readChart = async () => null } = {}) => {
  const sent = cleanFleetOp(op);
  if (!sent) throw new Error("Nothing was asked.");
  if (turnRunning()) throw new Error(TURN_RUNNING_REFUSAL);
  const needsChart = ["station", "blockade", "escort"].includes(sent.op);
  const chart = needsChart ? await Promise.resolve().then(readChart).catch(() => null) : null;
  if (turnRunning()) throw new Error(TURN_RUNNING_REFUSAL);
  const game = await readGameData();
  let refusal = "";
  await mutateWorldState((world) => {
    const result = applyFleetOp(world, sent, { player: game?.country, date: game?.gameDate || game?.startDate, round: game?.round, chart });
    if (result.error) {
      refusal = result.error;
      return null;
    }
    return result.world;
  });
  if (refusal) throw new Error(refusal);
};
