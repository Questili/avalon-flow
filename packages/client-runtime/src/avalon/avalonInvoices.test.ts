import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describe, expect, it } from "vite-plus/test";

import { avalonListSend } from "./avalonLists.ts";

describe("avalonListSend refusals", () => {
  const refused = (reason: AvalonChatError["reason"], message: string) =>
    avalonListSend({
      online: () => true,
      send: async () =>
        AsyncResult.failure(Cause.fail(new AvalonChatError({ reason, message }))) as never,
    });

  it("distinguishes a temporary failure from a refusal without guessing from the words", async () => {
    expect(await refused("unavailable", "Unavailable")).toMatchObject({ ok: false, retry: true });
    expect(await refused("not_allowed", "Unavailable")).toMatchObject({ ok: false, retry: false });
  });

  it.each([
    [
      "not_allowed",
      "That retry key already created a different entry.",
      "This was already sent once with different details. Close it and start again.",
    ],
    ["not_allowed", "Only the owner can see Work yet.", "Only the owner can see Work yet."],
    [
      "limit",
      "Too many chats are open on this device. Close some and try again.",
      "Too many chats are open on this device. Close some and try again.",
    ],
    ["limit", "avalon_work over cap", "That didn't go through. Check the details."],
  ] as const)("shows %s (%s) in plain words", async (reason, message, shown) => {
    expect(await refused(reason, message)).toMatchObject({ ok: false, problem: shown });
  });
});
