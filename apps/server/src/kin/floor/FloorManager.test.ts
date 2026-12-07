import { assert, it } from "@effect/vitest";
import { noticeIntentAllowed } from "./FloorManager.ts";

it.each(["answer", "question", "evidence", "objection", "decision"] as const)(
  "notice intents: %s",
  (intent) => {
    assert.strictEqual(
      noticeIntentAllowed(intent),
      ["evidence", "decision", "question"].includes(intent),
    );
  },
);
