/*! Open Historia — the battle view's watch request: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/Map/battleFxStore.test.js
import test from "node:test";
import assert from "node:assert/strict";

import {
  battleForRequest,
  forgetBattleFxRequests,
  getBattleFxRequest,
  replayBattleFx,
  subscribeBattleFxRequests,
  watchBattleFx,
} from "./battleFxStore.js";

const battle = (id) => ({ id, name: `Battle ${id}` });

test("a watch request carries the battle record itself", () => {
  forgetBattleFxRequests();
  assert.equal(getBattleFxRequest(), null);
  const record = battle("b1");
  watchBattleFx("b1", record);
  assert.equal(getBattleFxRequest().battleId, "b1");
  assert.equal(getBattleFxRequest().battle, record);
  forgetBattleFxRequests();
});

test("a watch request by id alone still works, and a record with another id is not carried", () => {
  forgetBattleFxRequests();
  replayBattleFx("b2");
  assert.equal(getBattleFxRequest().battle, null);
  watchBattleFx("b3", battle("other"));
  assert.equal(getBattleFxRequest().battleId, "b3");
  assert.equal(getBattleFxRequest().battle, null);
  watchBattleFx("", battle("b4"));
  assert.equal(getBattleFxRequest().battleId, "b3", "an empty id asks for nothing");
  forgetBattleFxRequests();
});

test("listeners are told once per request", () => {
  forgetBattleFxRequests();
  let calls = 0;
  const stop = subscribeBattleFxRequests(() => { calls += 1; });
  watchBattleFx("b5", battle("b5"));
  watchBattleFx("b6");
  stop();
  watchBattleFx("b7");
  assert.equal(calls, 2);
  forgetBattleFxRequests();
});

test("the requested battle is found in the map's list first, else in the request itself", () => {
  const listed = battle("b1");
  const older = { ...listed, name: "Staged copy" };
  assert.equal(battleForRequest({ battleId: "b1", battle: listed }, [older]), older, "the map's own record wins");
  assert.equal(battleForRequest({ battleId: "b1", battle: older }, [listed]), listed);
  assert.equal(battleForRequest({ battleId: "b1", battle: listed }, [older]), older);
  assert.equal(battleForRequest({ battleId: "b1", battle: listed }, []), listed, "not in the staged world yet");
  assert.equal(battleForRequest({ battleId: "b1", battle: null }, [older]), older, "by id alone still opens a battle the map holds");
  assert.equal(battleForRequest({ battleId: "b1", battle: null }, []), null, "and nothing when it holds none");
  assert.equal(battleForRequest({ battleId: "b1", battle: battle("x") }, []), null, "a different battle is not shown");
  assert.equal(battleForRequest(null, [listed]), null);
});
