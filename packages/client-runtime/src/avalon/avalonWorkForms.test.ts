import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describe, expect, it } from "vite-plus/test";

import { avalonWorkListView, avalonWorkReadState, rebaseAvalonDraft } from "./avalonWorkForms.ts";

describe("avalonWorkReadState", () => {
  // A deal page or Deals tab read again after the Clients switch went off.
  it("shows nothing it held once a read again is refused; any other failure keeps it, stale", () => {
    const previousSuccess = Option.some(AsyncResult.success("DL-1 Invented pilot"));
    const after = (reason: AvalonChatError["reason"]) =>
      avalonWorkReadState(
        AsyncResult.failure(Cause.fail(new AvalonChatError({ reason, message: "Invented" })), {
          previousSuccess,
        }),
      );
    expect(after("not_allowed")).toEqual({ _tag: "refused" });
    expect(after("not_found")).toEqual({ _tag: "gone" });
    expect(after("unavailable")).toEqual({
      _tag: "ready",
      value: "DL-1 Invented pilot",
      stale: true,
    });
  });
});

describe("avalonWorkListView", () => {
  const ready = (stale: boolean) => ({ _tag: "ready", value: [], stale }) as const;
  const failed = { _tag: "failed", cause: "Invented" } as const;
  it.each([
    [ready(false), 2, false, { gap: null, stale: false }],
    [ready(false), 0, false, { gap: "empty", stale: false }],
    [ready(true), 0, false, { gap: "empty", stale: true }],
    [ready(false), 2, true, { gap: null, stale: true }],
    [{ _tag: "loading" }, 0, false, { gap: "loading", stale: false }],
    [{ _tag: "loading" }, 0, true, { gap: "offline", stale: false }],
    [failed, 0, false, { gap: "failed", stale: false }],
    [failed, 0, true, { gap: "offline", stale: false }],
    [{ _tag: "refused" }, 0, true, { gap: "refused", stale: false }],
    [{ _tag: "refused", device: true }, 0, false, { gap: "device", stale: false }],
    [{ _tag: "gone" }, 0, false, { gap: "gone", stale: false }],
  ] as const)(
    "never reads %j as an empty list (%i here, offline: %s)",
    (state, count, offline, view) =>
      expect(avalonWorkListView(state, { count, offline })).toEqual(view),
  );
});

describe("rebaseAvalonDraft", () => {
  it("reports unchanged when watched live fields match opened", () => {
    const opened = { name: "Acme", account: "1111", quiet: "22:00" };
    const mine = { name: "Acme Ltd", account: "1111", quiet: "22:00" };
    expect(rebaseAvalonDraft(opened, mine, opened)).toEqual({ changed: false });
    expect(
      rebaseAvalonDraft(opened, mine, { ...opened, quiet: "23:00" }, ["name", "account"]),
    ).toEqual({ changed: false });
  });

  it("takes live values for untouched fields, keeps typed fields, and treats grouped keys as one value", () => {
    const opened = { name: "Acme", days: [1, 2], start: "09:00", end: "18:00" };
    const mine = { name: "Acme", days: [1, 2], start: "08:00", end: "18:00" };
    const live = { name: "Acme Ltd", days: [], start: "09:00", end: "18:00" };
    expect(rebaseAvalonDraft(opened, mine, live, ["name", ["days", "start", "end"]])).toEqual({
      changed: true,
      draft: { name: "Acme Ltd", days: [1, 2], start: "08:00", end: "18:00" },
      opened: live,
    });
    // When nobody touched any key in the group, all three follow live.
    expect(
      rebaseAvalonDraft(opened, { ...opened, name: "Mine" }, live, [
        "name",
        ["days", "start", "end"],
      ]),
    ).toEqual({
      changed: true,
      draft: { name: "Mine", days: [], start: "09:00", end: "18:00" },
      opened: live,
    });
  });
});
