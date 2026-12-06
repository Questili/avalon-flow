import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { expect } from "vite-plus/test";

import { startedBy, voiceFor } from "./turnVoice.ts";

it.effect.each([
  { tags: ["pulse", "chat.message"], started: "person" },
  { tags: ["github", "pulse"], started: "trigger" },
] as const)("classifies $tags and keeps text voice with the switch off", ({ tags, started }) =>
  Effect.sync(() => {
    expect(startedBy(tags)).toBe(started);
    expect(voiceFor({ tags, sendOnly: false })).toBe("text");
    expect(voiceFor({ tags, sendOnly: DEFAULT_SERVER_SETTINGS.kinTriggerSendOnly })).toBe(
      started === "person" ? "text" : "send",
    );
  }),
);
