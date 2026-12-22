import { expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";

import { ServerSettings, ServerSettingsPatch } from "./settings.ts";

const decodeServerSettings = Schema.decodeUnknownSync(ServerSettings);
const decodeServerSettingsPatch = Schema.decodeUnknownSync(ServerSettingsPatch);
const encodeServerSettings = Schema.encodeSync(ServerSettings);

it("avalonSessionCarry is on when settings leave it out", () => {
  expect(decodeServerSettings({}).avalonSessionCarry).toBe(true);
});

it("decodes a settings file written by earlier builds without dropping Avalon Flow fields", () => {
  const legacy = JSON.parse(`{
    "providerModelPreferences": {
      "claudeAgent": { "hiddenModels": ["test-refused"], "modelOrder": [], "refusedAt": { "test-refused": 1234567890000 } }
    },
    "avalonNonClaudeAgents": true,
    "avalonTriggerSendOnly": false,
    "avalonClearUpdatesAfterReply": true,
    "avalonInstructionPlacement": "system",
    "avalonSessionCarry": false,
    "avalonSessionFork": false,
    "avalonForkShortCache": true,
    "avalonSessionUpkeep": false,
    "avalonSessionCompactAtTokens": 333333,
    "avalonBackgroundModelSelection": { "instanceId": "claudeAgent", "model": "test-background", "options": [{ "id": "effort", "value": "medium" }] }
  }`);
  const decoded = decodeServerSettings(legacy);
  expect(decoded).toMatchObject(legacy);
  const saved = encodeServerSettings(decoded);
  expect(saved).toMatchObject(legacy);
  expect(decodeServerSettings(saved).avalonSessionCarry).toBe(false);
});

it("defaults Claude instructions to the first block and round-trips explicit placement", () => {
  expect(decodeServerSettings({}).avalonInstructionPlacement).toBe("first_block");
  for (const avalonInstructionPlacement of ["first_block", "system"] as const) {
    const patch = decodeServerSettingsPatch({ avalonInstructionPlacement });
    expect(patch).toEqual({ avalonInstructionPlacement });
    const saved = encodeServerSettings(decodeServerSettings(patch));
    expect(decodeServerSettings(saved).avalonInstructionPlacement).toBe(avalonInstructionPlacement);
  }
});

it("defaults upkeep on and accepts bounded compaction patches", () => {
  expect(decodeServerSettings({})).toMatchObject({
    avalonSessionUpkeep: true,
    avalonSessionCompactAtTokens: 150_000,
  });
  expect(
    decodeServerSettingsPatch({
      avalonSessionCarry: true,
      avalonSessionUpkeep: true,
      avalonSessionCompactAtTokens: 1,
    }),
  ).toEqual({
    avalonSessionCarry: true,
    avalonSessionUpkeep: true,
    avalonSessionCompactAtTokens: 100_000,
  });
  expect(
    decodeServerSettings(encodeServerSettings(decodeServerSettings({ avalonSessionUpkeep: false })))
      .avalonSessionUpkeep,
  ).toBe(false);
  expect(
    decodeServerSettings({ avalonSessionCompactAtTokens: 900_000 }).avalonSessionCompactAtTokens,
  ).toBe(800_000);
});

it("keeps progress updates by default and round-trips the switch that clears them", () => {
  expect(decodeServerSettings({}).avalonClearUpdatesAfterReply).toBe(false);
  expect(decodeServerSettingsPatch({ avalonClearUpdatesAfterReply: true })).toEqual({
    avalonClearUpdatesAfterReply: true,
  });
  const saved = encodeServerSettings(decodeServerSettings({ avalonClearUpdatesAfterReply: true }));
  expect(decodeServerSettings(saved).avalonClearUpdatesAfterReply).toBe(true);
});
