import { expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";

import { ServerSettings, ServerSettingsPatch } from "./settings.ts";

const decodeServerSettings = Schema.decodeUnknownSync(ServerSettings);
const decodeServerSettingsPatch = Schema.decodeUnknownSync(ServerSettingsPatch);
const encodeServerSettings = Schema.encodeSync(ServerSettings);

it("kinSessionCarry is on when settings leave it out", () => {
  expect(decodeServerSettings({}).kinSessionCarry).toBe(true);
});

it("decodes a settings file written by earlier builds without dropping Avalon Flow fields", () => {
  const legacy = JSON.parse(`{
    "providerModelPreferences": {
      "claudeAgent": { "hiddenModels": ["test-refused"], "modelOrder": [], "refusedAt": { "test-refused": 1234567890000 } }
    },
    "kinNonClaudeAgents": true,
    "kinTriggerSendOnly": false,
    "kinClearUpdatesAfterReply": true,
    "kinInstructionPlacement": "system",
    "kinSessionCarry": false,
    "kinSessionFork": false,
    "kinForkShortCache": true,
    "kinSessionUpkeep": false,
    "kinSessionCompactAtTokens": 333333,
    "kinBackgroundModelSelection": { "instanceId": "claudeAgent", "model": "test-background", "options": [{ "id": "effort", "value": "medium" }] }
  }`);
  const decoded = decodeServerSettings(legacy);
  expect(decoded).toMatchObject(legacy);
  const saved = encodeServerSettings(decoded);
  expect(saved).toMatchObject(legacy);
  expect(decodeServerSettings(saved).kinSessionCarry).toBe(false);
});

it("keeps progress updates by default and round-trips the switch that clears them", () => {
  expect(decodeServerSettings({}).kinClearUpdatesAfterReply).toBe(false);
  expect(decodeServerSettingsPatch({ kinClearUpdatesAfterReply: true })).toEqual({
    kinClearUpdatesAfterReply: true,
  });
  const saved = encodeServerSettings(decodeServerSettings({ kinClearUpdatesAfterReply: true }));
  expect(decodeServerSettings(saved).kinClearUpdatesAfterReply).toBe(true);
});
