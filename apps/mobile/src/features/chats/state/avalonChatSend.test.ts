import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describe, expect, it } from "vite-plus/test";

import { avalonSendChats, createAvalonChatSend } from "./avalonChatSend";

describe("the chats a file can be sent to", () => {
  const cause = Cause.fail(new Error("cut off"));
  const read = AsyncResult.success("inbox");
  it.each([
    ["on their way", AsyncResult.initial(true), null, false, { _tag: "loading" }],
    ["never read", AsyncResult.failure(cause), null, false, { _tag: "failed", cause }],
    ["off the host", AsyncResult.initial(true), null, true, { _tag: "failed", cause: null }],
    ["read", read, ["Launch"], false, { _tag: "ready", chats: ["Launch"], stale: false }],
    ["read, then away", read, ["Launch"], true, { _tag: "ready", chats: ["Launch"], stale: true }],
    [
      "read, then not again",
      AsyncResult.failure(cause),
      ["Launch"],
      false,
      { _tag: "ready", chats: ["Launch"], stale: true },
    ],
  ])("%s", (_name, result, chats, offline, shown) => {
    expect(avalonSendChats(result, chats, offline)).toEqual(shown);
  });
});

describe("one send from the sheet", () => {
  it("is cancelled when the sheet closes, says nothing after, and leaves room for another", async () => {
    const send = createAvalonChatSend();
    const read = Promise.withResolvers<string>();
    let signal: AbortSignal | null = null;
    const first = send.run((given) => {
      signal = given;
      return read.promise;
    }, "failed");
    expect(send.busy()).toBe(true);
    expect(await send.run(async () => "a second tap", "failed")).toBeNull();
    send.end();
    expect(signal!.aborted).toBe(true);
    read.resolve("staged");
    expect(await first).toBeNull();
    expect(send.busy()).toBe(false);
    expect(await send.run(async () => "staged", "failed")).toBe("staged");
  });

  it("is a failed one when it throws, and can be tried again", async () => {
    const send = createAvalonChatSend();
    const broken = () => Promise.reject(new Error("cut off"));
    expect(await send.run(broken, "failed")).toBe("failed");
    expect(await send.run(async () => "staged", "failed")).toBe("staged");
  });
});
