/*! Open Historia — Battle System: the story tool is offered no old war operation © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/AI/gameplaySchemas.battleSystem.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { withoutBattleSystemWarOps } from "./gameplaySchemas.js";

const tool = {
  name: "jumpForward",
  schema: {
    type: "object",
    properties: {
      events: {
        type: "array",
        items: {
          type: "object",
          properties: {
            impacts: {
              type: "object",
              properties: {
                forces: { type: "array" },
                regionControlOps: { type: "array" },
                regionTransfers: { type: "array" },
                strikes: { type: "array" },
                unitOps: { type: "array" },
                regionClaims: { type: "array" },
                reports: { type: "array" },
                unitOpsOutsideImpacts: { type: "array" },
              },
              required: ["forces", "regionClaims"],
            },
          },
        },
      },
    },
    required: ["events"],
  },
};

test("the tool offered with the Battle System on drops the old war fields from impacts only", () => {
  const pruned = withoutBattleSystemWarOps(tool).schema.properties.events.items.properties.impacts;
  assert.deepEqual(Object.keys(pruned.properties).sort(), ["regionClaims", "reports", "unitOpsOutsideImpacts"]);
  assert.deepEqual(pruned.required, ["regionClaims"]);
  assert.ok(tool.schema.properties.events.items.properties.impacts.properties.forces, "the input tool is not changed");
  assert.equal(withoutBattleSystemWarOps(null), null);
});
