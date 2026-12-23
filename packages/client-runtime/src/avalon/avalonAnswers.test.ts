import { EnvironmentAuthorizationError, AvalonChatError } from "@t3tools/contracts";
import { mSource, type M, type Msg } from "gt-i18n";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import {
  avalonFailure,
  avalonReadFirst,
  avalonReadPhase,
  avalonReadView,
  type AvalonReadPhase,
  type AvalonReadState,
} from "./avalonAnswers.ts";
import { avalonWorkReadState } from "./avalonWorkForms.ts";

const refusal = (reason: AvalonChatError["reason"], message: string) =>
  new AvalonChatError({ reason, message });

describe("avalonFailure", () => {
  it("translates the ZIP limit with a next step instead of offering a retry", () => {
    const message =
      "This export is too large for one file; ask whoever runs the host for a backup.";
    expect(
      avalonFailure(
        refusal("limit", message),
        "",
        {},
        ((words: string | Msg) => "translated: " + mSource(words)) as M,
      ),
    ).toEqual({
      kind: "invalid",
      text: "translated: " + message,
      retry: false,
    });
  });
  it("offers Retry only when the request never got an answer, or Avalon said it can't right now", () => {
    const what = "Couldn't load this list.";
    const cases = [
      [new Error("socket closed"), "offline", true],
      [refusal("unavailable", "Down."), "busy", true],
      [refusal("disabled", "Off."), "busy", true],
      // #2: a refusal is said plainly, never as the connection.
      [refusal("not_allowed", "Only the owner filters by that client."), "refused", false],
      [
        new EnvironmentAuthorizationError({
          message: "no scope",
          requiredScope: "orchestration:read",
        }),
        "refused",
        false,
      ],
      // #4: an attention item no longer current is gone, not a failure to save.
      [refusal("not_found", "No such fact."), "gone", false],
      // #3: the host's own reason, so it can be fixed.
      [refusal("invalid_state", "A milestone is open, done or dropped."), "invalid", false],
    ] as const;
    for (const [error, kind, retry] of cases) {
      const failure = avalonFailure(Cause.fail(error), what);
      expect([failure.kind, failure.retry], String(error)).toEqual([kind, retry]);
      expect(/connection/i.test(failure.text), String(error)).toBe(kind === "offline");
    }
    expect(
      avalonFailure(refusal("invalid_state", "A milestone is open, done or dropped."), what).text,
    ).toBe("A milestone is open, done or dropped.");
    expect(avalonFailure(refusal("not_found", "x"), what, { gone: "Already handled." }).text).toBe(
      "Already handled.",
    );
  });

  it("says a host's sentence that names a product as written, and hides words meant for a machine", () => {
    const shown = [
      "Only the owner can connect GitHub here.",
      "Only the owner can connect PostHog here.",
      "Ask the owner to connect LinkedIn first.",
      "QuickBooks isn't connected for this company.",
      "Only the owner can post to YouTube.",
      "WhatsApp is not set up here yet.",
      "TestFlight builds are the owner's to send.",
      "Only Meera can change MedTech's tasks.",
      "This iPhone isn't allowed to change Work.",
      "Only the owner filters by that client.",
    ];
    const conflict = "A Won rule is already on. Change “River_kickoff” instead.";
    expect(avalonFailure(refusal("invalid_state", conflict), "Couldn't save.").text).toBe(conflict);
    const hidden = [
      "There is no list x. A new list is proposed with list_define first.",
      "Give dueAt as a date.",
      "workUpdate failed",
      "AvalonChatError: not allowed",
      "SqlError",
      "TimeoutException while reading",
      "ParseFailure at revision 4",
      "WorkItemNotFound",
      "NotFound",
      "Avalon::Work refused it.",
      "Failed in run() here.",
      "at Object.run (src/avalon/work.ts:12:3)",
      'Refused with {"_tag":"NotAllowed"}',
      "Only the owner can connect GitHub; orgId was missing.",
    ];
    const text = (said: string) =>
      avalonFailure(refusal("not_allowed", said), "Couldn't save.").text;
    for (const said of shown) expect(text(said), said).toBe(said);
    for (const said of hidden) expect(text(said), said).toBe("You can't do that here.");
  });
});

describe("avalonReadFirst", () => {
  it("answers for the worst read of a screen, ready only when all are", () => {
    const failed = { _tag: "failed", cause: "x" } as const;
    expect(avalonReadFirst([{ _tag: "ready" }, { _tag: "loading" }, failed])).toBe(failed);
    expect(avalonReadFirst([failed, { _tag: "refused" }])).toEqual({ _tag: "refused" });
    expect(avalonReadFirst([{ _tag: "ready" }, { _tag: "loading" }])).toEqual({ _tag: "loading" });
    expect(avalonReadFirst([{ _tag: "ready" }, { _tag: "ready" }])).toEqual({ _tag: "ready" });
    expect(avalonReadFirst([])).toEqual({ _tag: "ready" });
  });
});

describe("avalonReadView", () => {
  const words = { what: "Couldn't load what needs attention." };
  const view = (state: AvalonReadState, phase: AvalonReadPhase = "words", offline = false) =>
    avalonReadView(state, { words, phase, offline });
  const failed = (error: unknown) => view({ _tag: "failed", cause: Cause.fail(error) });

  it("says a device's sign-in can't see it, without advice about a person's access", () => {
    const denied = new EnvironmentAuthorizationError({
      message: "no scope",
      requiredScope: "orchestration:read",
    });
    const device = { kind: "refused", text: "This device isn't allowed to see this.", help: null };
    expect(failed(denied)).toMatchObject(device);
    expect(view(avalonWorkReadState(AsyncResult.failure(Cause.fail(denied))))).toMatchObject(
      device,
    );
    expect(view({ _tag: "refused" })).toMatchObject({
      text: "You don't have access to this.",
      help: "An owner can change what you see.",
    });
  });

  it("never answers a read with the sentence a write conflict gets", () => {
    const changed = failed(refusal("conflict", "Changed since you read it."));
    expect(changed).toEqual({
      kind: "failed",
      text: "Couldn't load what needs attention. Try again.",
      retry: true,
    });
  });

  it("offers Try again for every failure that isn't a refusal or nothing there", () => {
    const cases = [
      [new Error("socket closed"), "failed", true],
      [refusal("unavailable", "Down."), "failed", true],
      [refusal("invalid_state", "The pulse is being rebuilt."), "failed", true],
      [refusal("not_allowed", "Only the owner sees money."), "refused", false],
      [refusal("not_found", "No such org."), "gone", false],
    ] as const;
    for (const [error, kind, retry] of cases) {
      const shown = failed(error);
      expect([shown?.kind, shown?.retry], String(error)).toEqual([kind, retry]);
    }
    expect(failed(new Error("socket closed"))?.text).toBe(
      "Couldn't load what needs attention. Check your connection to the server and try again.",
    );
    expect(failed(refusal("unavailable", "Down."))?.text).toBe(
      "Couldn't load what needs attention. Avalon Flow isn't answering right now. Try again in a moment.",
    );
    expect(failed(refusal("invalid_state", "The pulse is being rebuilt."))?.text).toBe(
      "Couldn't load what needs attention. The pulse is being rebuilt.",
    );
  });

  it("says a refusal with who can change it, keeping the host's own words for a person", () => {
    expect(view({ _tag: "refused" })).toEqual({
      kind: "refused",
      text: "You don't have access to this.",
      help: "An owner can change what you see.",
      retry: false,
    });
    expect(failed(refusal("not_allowed", "Only the owner sees money."))?.text).toBe(
      "Only the owner sees money.",
    );
    expect(failed(refusal("not_allowed", "workRead refused"))?.text).toBe(
      "You don't have access to this.",
    );
  });

  it("is quiet at first, then says it is loading, then slow with Try again", () => {
    expect(avalonReadPhase(1_499)).toBe("quiet");
    expect(avalonReadPhase(1_500)).toBe("words");
    expect(avalonReadPhase(10_000)).toBe("slow");
    expect(view({ _tag: "loading" }, "quiet")).toMatchObject({ text: null, retry: false });
    expect(view({ _tag: "loading" }, "words")).toMatchObject({ text: "Loading…", retry: false });
    expect(view({ _tag: "loading" }, "slow")).toEqual({
      kind: "loading",
      text: "This is taking longer than usual.",
      slow: true,
      retry: true,
    });
  });

  it("says offline, not failed, while this device has no connection, and nothing once read", () => {
    expect(view({ _tag: "failed" }, "words", true)?.kind).toBe("offline");
    expect(view({ _tag: "loading" }, "slow", true)?.kind).toBe("offline");
    expect(view({ _tag: "ready" })).toBeNull();
  });
});
