// oxlint-disable effecttsgo/global-date -- Fixtures read a thread date against a fixed now.
import { avalonQuestionBar } from "./avalonCardBar.ts";
import {
  formatAvalonWhen,
  AvalonChatError,
  AvalonPersonId,
  type EnvironmentId,
  type AvalonWidget,
  STORED_ID,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { mSource, type M, type Msg } from "gt-i18n";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import {
  AVALON_UPDATE_CARD_TEXT,
  avalonBillBatchReceipt,
  avalonCardDraws,
  avalonCardView,
  avalonCountryReceipt,
  avalonDeferralReceipt,
  avalonHostTroubleReceipt,
  avalonIsBookkeeping,
  avalonMailRuleReceipt,
  avalonMemoryChangesReceipt,
  avalonReminderCardView,
  avalonReviewReceiptTone,
  avalonScheduledTaskCardView,
} from "./avalonCardPresentation.ts";
import { avalonTaskSteps } from "./avalonTaskSteps.ts";
import { AVALON_COUNTRY_ASK, avalonCountryCardView } from "./avalonCompanyProfile.ts";
import { avalonDeferralCardView } from "./avalonDeferralPresentation.ts";
import { avalonHostTroubleCardView } from "./avalonHostCare.ts";
import {
  avalonChoiceAccessibilityLabel,
  avalonChoiceActInput,
  AVALON_CARD_REREAD_COPY,
  avalonChoiceCardActions,
  avalonChoiceCardTaps,
  avalonChoiceOutcomeSentence,
  avalonChoiceAnswered,
  avalonChoiceFailureNotice,
  avalonChoicePhase,
  avalonChoiceDecidedLine,
  avalonChoiceDismissedLine,
  avalonChoiceDismissible,
  avalonChoiceDismissInput,
  avalonChoiceUndoneLine,
  avalonChoiceUndoInput,
  avalonChoiceUndoOffer,
  avalonChoiceClosedLine,
  avalonReviewStatusLine,
  avalonReviewStatusSaid,
  type AvalonChoiceCardView,
  avalonQuotedInZone,
  avalonAddressPieces,
  avalonSendEditFailure,
  avalonSendEditBound,
  avalonSendEditHeld,
  avalonSendEditHeldKey,
  avalonSendEditControls,
  avalonSendEditDiscardInput,
  avalonSendEditedLine,
  avalonSendEditInput,
  AVALON_SEND_COPY,
  avalonSendEditKept,
  avalonSendEditLeaveSaves,
  avalonSendEditOffered,
  avalonSendEditRefused,
  avalonSendEditSaveInput,
  avalonSendEditShown,
  avalonSendEditStart,
  avalonMayHaveGoneLine,
  avalonSendCheckPending,
  avalonSendTapOwner,
  avalonSendTicked,
  avalonSendTry,
  avalonSendEditWarned,
  avalonThreadDate,
  type AvalonChoiceCardStatus,
  type AvalonSendEditing,
} from "./avalonChoicePresentation.ts";
import { avalonListedModelName } from "./avalonLeadPresentation.ts";
import { formatAvalonTime } from "./avalonScreenState.ts";
import {
  formatAvalonDeferralTime,
  avalonActionFailureNotice,
  avalonCardStatusAfter,
} from "./avalonDeferralPresentation.ts";
import { avalonMemoryUndoFailureText } from "./avalonMemoryChangesPresentation.ts";

const taskState = (overrides: Record<string, unknown> = {}) => ({
  taskId: "task-1",
  environmentId: "env-home",
  threadId: "thread-1",
  remoteEnvironmentId: null,
  title: "Fix the payments test",
  model: "gpt-6.1-sol",
  status: "working",
  pullRequests: [],
  lastError: null,
  updatedAt: "2026-11-08T09:00:00.000Z",
  ...overrides,
});

const widget = (overrides: Record<string, unknown> = {}) =>
  ({
    orgId: "org",
    chatId: "chat",
    widgetId: "w1",
    messageId: "m1",
    widgetClass: "native",
    type: "task",
    revision: 1,
    state: taskState(),
    source: null,
    feed: null,
    awaiting: [],
    pinnedAt: null,
    closedAt: null,
    updatedAt: "2026-11-08T09:00:00.000Z",
    ...overrides,
  }) as unknown as AvalonWidget;

const known =
  (...ids: string[]) =>
  (id: EnvironmentId) =>
    ids.includes(id);
const HOST = "env-home" as EnvironmentId;
// The name Settings shows for a model; an id no provider lists has none.
const PROVIDERS = [{ models: [{ slug: "gpt-6.1-sol", name: "GPT-6.1 Sol" }] }];
const modelName = (model: string) => avalonListedModelName(model, PROVIDERS);
const task = (w: AvalonWidget, isKnown = known("env-home", "env-vps", "env-other")) => {
  const view = avalonCardView(w, HOST, isKnown, null, undefined, modelName);
  if (view.kind !== "task") throw new Error(`expected a task card, got ${view.kind}`);
  return view.task;
};

describe("avalonCardView", () => {
  it("offers control only for a live local task, and keeps its Work link after completion", () => {
    const info = { workKey: "tasks:12", workRecordId: "tasks:12", progress: "Checking totals" };
    for (const status of ["working", "waiting", "needs_decision"]) {
      const view = task(widget({ state: taskState({ ...info, status }) }));
      expect(view).toMatchObject({ ...info, controlId: "w1" });
      expect(view.accessibilityLabel).toContain("Checking totals");
      expect(view.accessibilityLabel).not.toContain("tasks:12");
    }
    for (const status of ["blocked", "cancelled", "done", "failed"]) {
      expect(task(widget({ state: taskState({ ...info, status }) }))).toMatchObject({
        workKey: "tasks:12",
        controlId: null,
        progress: null,
      });
    }
    expect(task(widget({ closedAt: "2026-11-08T09:01:00.000Z" })).controlId).toBeNull();
    expect(
      task(widget({ state: taskState({ remoteEnvironmentId: "env-vps" }) })).controlId,
    ).toBeNull();
    expect(task(widget({ state: taskState({ environmentId: "env-other" }) })).controlId).toBeNull();
  });
  it("falls back on a missing widget, an unknown type, a non-native class or bad state", () => {
    expect(avalonCardView(undefined, HOST, known()).kind).toBe("missing");
    expect(avalonCardView(widget({ type: "poll" }), HOST, known()).kind).toBe("unknown");
    expect(
      avalonCardView(widget({ type: "deferral", state: { what: "Rate limiting" } }), HOST, known())
        .kind,
    ).toBe("unknown");
    expect(avalonCardView(widget({ widgetClass: "generated" }), HOST, known()).kind).toBe(
      "unknown",
    );
    expect(
      avalonCardView(widget({ state: taskState({ status: "paused" }) }), HOST, known()).kind,
    ).toBe("unknown");
    // A card this build can't draw says what it would have, never something about the app.
    const poll = widget({ type: "poll", state: { title: "  Lunch on\nFriday? ", options: [] } });
    expect(avalonCardView(poll, HOST, known())).toEqual({
      kind: "unknown",
      text: "Lunch on Friday?",
    });
    // With no words of its own, it says to update: never an empty bubble or a blank sheet.
    expect(avalonCardView(widget({ type: "poll", state: { options: [] } }), HOST, known())).toEqual(
      {
        kind: "unknown",
        text: AVALON_UPDATE_CARD_TEXT,
      },
    );
    // In the reader's language.
    expect(
      avalonCardView(
        widget({ type: "poll", state: { options: [] } }),
        HOST,
        known(),
        null,
        undefined,
        undefined,
        null,
        ((message: string | Msg) => `«${mSource(message)}»`) as M,
      ),
    ).toEqual({ kind: "unknown", text: `«${AVALON_UPDATE_CARD_TEXT}»` });
    // A send card wider than this build reads, waiting on Confirm: the same, and it still draws
    // in a message with no text of its own.
    const wide = widget({
      type: "choice",
      state: { question: "Send this email?", options: [], send: { to: 7 } },
    });
    expect(avalonCardView(wide, HOST, known())).toEqual({
      kind: "unknown",
      text: AVALON_UPDATE_CARD_TEXT,
    });
    expect(avalonCardDraws(wide, HOST, false)).toBe(true);
    expect(avalonCardDraws(wide, HOST, true)).toBe(false);
    // A bills card from before this build, or one it can't read, says the host's own sentence.
    const bills = { text: "Reading 12 bills: 4 done.", batchId: "b-1", status: "reading" };
    expect(avalonCardView(widget({ type: "bill_batch_v2", state: bills }), HOST, known())).toEqual({
      kind: "unknown",
      text: "Reading 12 bills: 4 done.",
    });
    expect(avalonCardView(widget({ type: "bill_batch", state: bills }), HOST, known())).toEqual({
      kind: "unknown",
      text: "Reading 12 bills: 4 done.",
    });
    // A chart from a newer host, of a kind this build can't draw, still says its title.
    const pie = widget({ type: "chart", state: { chart: "pie", title: "Spend by team" } });
    expect(avalonCardView(pie, HOST, known())).toEqual({ kind: "unknown", text: "Spend by team" });
    // A visual holds no markup, only where its page is; one this build can't read says its title.
    const visual = {
      title: "Signup funnel",
      attachmentId: `${STORED_ID.attachmentDash}1-html`,
      height: 360,
    };
    expect(avalonCardView(widget({ type: "visual", state: visual }), HOST, known())).toMatchObject({
      kind: "visual",
      visual,
    });
    expect(
      avalonCardView(
        widget({ type: "visual", state: { ...visual, attachmentId: "", html: "<b>x</b>" } }),
        HOST,
        known(),
      ),
    ).toEqual({ kind: "unknown", text: "Signup funnel" });
    const ui = {
      _tag: "ui",
      v: 1,
      figureId: "f_abcdefghij",
      title: "Capacity",
      fallback: "Estimate weekly reviews.",
    };
    // A card whose screens moved to Spaces keeps its words.
    expect(avalonCardView(widget({ type: "ui", state: ui }), HOST, known())).toEqual({
      kind: "unknown",
      text: ui.fallback,
    });
    expect(
      avalonCardView(
        widget({ type: "statement_review", state: { title: "October statement", hash: "h" } }),
        HOST,
        known(),
      ),
    ).toEqual({ kind: "unknown", text: "October statement" });
    // Beside the message's own text the card adds nothing; with no text it draws, words or not,
    // so a message is never an empty bubble.
    expect(avalonCardDraws(poll, HOST, false)).toBe(true);
    expect(avalonCardDraws(poll, HOST, true)).toBe(false);
    expect(avalonCardDraws(widget({ type: "poll", state: {} }), HOST, false)).toBe(true);
    expect(avalonCardDraws(widget(), HOST, true)).toBe(true);
    expect(avalonCardView(widget({ type: "deferral" }), HOST, known()).kind).toBe("unknown");
    const deferral = {
      itemId: "def-1",
      title: "Rate limiting",
      dueAt: "2026-11-13T09:00:00.000Z",
      onDue: "start",
      text: "",
    };
    expect(avalonCardView(widget({ type: "deferral", state: deferral }), HOST, known()).kind).toBe(
      "deferral",
    );
  });

  it("draws a mail rule proposal with the reader's clock, and falls back on a bad one", () => {
    const state = {
      mailbox: { connectionId: "con_01JDCXB3M5N7P9Q2R4S6T8V0WX", label: "Accounts" },
      lead: { agentId: "agt_01JDCX9P2W7R4KQ5M8T3V6YB1N", name: "Finance" },
      match: {
        from: [{ domain: "junipercold.example" }],
        subjectHas: [],
        withFile: true,
        classes: null,
      },
      fromAscii: ["junipercold.example"],
      what: "File the bill under Juniper Cold Chain.",
      monthlyCap: 30,
      contentSha256: "9f".repeat(32),
      expiresAt: Date.UTC(2026, 10, 28, 12, 0),
      decision: { status: "proposed" },
    };
    const card = widget({ type: "mail_rule", state });
    expect(avalonCardView(card, HOST, known())).toEqual({ kind: "mail_rule", widget: card });
    expect(avalonCardDraws(card, HOST, false)).toBe(true);
    expect(
      avalonCardView(widget({ type: "mail_rule", state: { ...state, what: "" } }), HOST, known())
        .kind,
    ).toBe("unknown");
  });

  it("ignores fields this build doesn't know", () => {
    expect(task(widget({ state: taskState({ progressText: "<b>hi</b>" }) })).title).toBe(
      "Fix the payments test",
    );
  });

  it("draws T3's secret request from what it asks, and drops anything else the state carries", () => {
    const asked = {
      type: "secret_request",
      threadId: "thread-1",
      id: "secret-1",
      label: "GST portal password",
      reason: "To file this month's return.",
      secretStatus: "saved",
    };
    const view = avalonCardView(
      widget({ type: "secret_request", state: { ...asked, secret: "Invented-Pa55-7731" } }),
      HOST,
      known(),
    );
    expect(view).toEqual({ kind: "secret_request", item: asked });
    // A host that deletes the value when the reply ends says so, and the card says it too.
    expect(
      avalonCardView(
        widget({ type: "secret_request", state: { ...asked, lifetime: "reply" } }),
        HOST,
        known(),
      ),
    ).toEqual({ kind: "secret_request", item: { ...asked, lifetime: "reply" } });
    const key = { ...asked, use: { kind: "connection_key", label: "ShipBob" } } as const;
    expect(avalonCardView(widget({ type: "secret_request", state: key }), HOST, known())).toEqual({
      kind: "secret_request",
      item: key,
    });
    expect(
      avalonCardView(
        widget({ type: "secret_request", state: { ...asked, label: "" } }),
        HOST,
        known(),
      ).kind,
    ).toBe("unknown");
  });

  it("labels every status", () => {
    const statuses = [
      "working",
      "waiting",
      "needs_decision",
      "blocked",
      "done",
      "failed",
      "cancelled",
    ];
    expect(
      statuses.map((status) => task(widget({ state: taskState({ status }) })).statusLabel),
    ).toEqual([
      "Working",
      "Waiting",
      "Needs your decision",
      "Blocked",
      "Done",
      "Failed",
      "Cancelled",
    ]);
    expect(task(widget()).working).toBe(true);
    expect(task(widget({ state: taskState({ status: "done" }) })).working).toBe(false);
  });

  it("says why a failed task stopped in plain words, and shows any other error as it is", () => {
    const error = { lastError: "Tests failed\n\n  3 of 120" };
    const lines = (overrides: Record<string, unknown>) => {
      const view = task(widget({ state: taskState(overrides) }));
      // The lines are the only place a card reads these words from.
      expect(Object.keys(view)).not.toContain("detailNote");
      return view.lines.map((line) => [line.role, line.text]);
    };
    expect(lines({ ...error, status: "failed" })).toEqual([
      ["detail", "The helper stopped with an error."],
      ["note", "Tests failed 3 of 120"],
    ]);
    expect(lines({ ...error, status: "failed", failure: null })).toEqual([
      ["detail", "The helper stopped with an error."],
      ["note", "Tests failed 3 of 120"],
    ]);
    expect(lines({ status: "failed" })).toEqual([["detail", "The helper stopped with an error."]]);
    expect(lines({ ...error, status: "cancelled" })).toEqual([["detail", "Tests failed 3 of 120"]]);
    const stopped = { status: "failed", lastError: "API Error: 400 no route for invented-model" };
    expect(lines({ ...stopped, failure: "model_not_offered" })).toEqual([
      [
        "detail",
        "This server's AI provider doesn't offer the model this task asked for. Ask the agent to start it again on its own model.",
      ],
    ]);
    expect(lines({ ...stopped, failure: "signed_out" })).toEqual([
      [
        "detail",
        "This server's AI provider is signed out. Sign it in again in Settings, then ask the agent to start the task again.",
      ],
    ]);
    expect(lines({ ...stopped, failure: "unreachable" })).toEqual([
      [
        "detail",
        "This server couldn't reach its AI provider. Ask the agent to start the task again in a few minutes.",
      ],
    ]);
    expect(lines({ ...stopped, failure: "usage_limit" })).toEqual([
      [
        "detail",
        "The AI provider's usage limit is reached. Ask the agent to start the task again once it resets.",
      ],
    ]);
  });

  it.each([
    ["no error", {}, "Task: Fix the payments test. Working. GPT-6.1 Sol. Opens the thread."],
    [
      "an error that ends a sentence",
      { status: "failed", lastError: "Tests also fail." },
      "Task: Fix the payments test. Failed. The helper stopped with an error. Tests also fail. GPT-6.1 Sol. Opens the thread.",
    ],
    [
      "a title that ends a question",
      { title: "Why is CI red?", model: null },
      "Task: Why is CI red? Working. Opens the thread.",
    ],
    [
      "a model Settings has no name for, shown as nothing rather than its raw id",
      { model: "claude-sonnet-5-5" },
      "Task: Fix the payments test. Working. Opens the thread.",
    ],
    [
      "an error that trails off",
      { status: "blocked", lastError: "Waiting on review…", model: null },
      "Task: Fix the payments test. Blocked. Waiting on review… Opens the thread.",
    ],
  ])("reads one sentence per part with %s", (_name, overrides, label) => {
    expect(task(widget({ state: taskState(overrides) })).accessibilityLabel).toBe(label);
  });

  it("clamps without splitting an emoji", () => {
    const title = `${"a".repeat(198)}😀😀`;
    expect(task(widget({ state: taskState({ title }) })).title).toBe(`${"a".repeat(198)}😀😀`);
    expect(task(widget({ state: taskState({ title: `${title}x` }) })).title).toBe(
      `${"a".repeat(198)}😀…`,
    );
  });

  it("opens the thread on its environment, or the remote one, only when this phone knows it", () => {
    expect(task(widget()).open).toEqual({ environmentId: "env-home", threadId: "thread-1" });
    const remote = widget({ state: taskState({ remoteEnvironmentId: "env-vps" }) });
    expect(task(remote).open).toEqual({ environmentId: "env-vps", threadId: "thread-1" });

    const elsewhere = task(widget(), known("env-vps"));
    expect(elsewhere.open).toBeNull();
    expect(elsewhere.unknownEnvironment).toBe(true);

    // A card in this chat can only name a thread on the chat's own host, unless it says remote.
    const foreign = task(widget({ state: taskState({ environmentId: "env-other" }) }));
    expect(foreign.open).toBeNull();
    expect(foreign.unknownEnvironment).toBe(true);

    const noThread = task(widget({ state: taskState({ threadId: null }) }));
    expect(noThread.open).toBeNull();
    expect(noThread.unknownEnvironment).toBe(false);
  });

  it("keeps only web links for pull requests", () => {
    const view = task(
      widget({
        state: taskState({
          pullRequests: [
            { url: "https://github.com/acme/app/pull/212", number: 212 },
            { url: "https://github.com.evil.example/acme/app/pull/9", number: 9 },
            { url: "javascript:alert(1)", number: 213 },
            { url: "t3code://settings", number: 214 },
            { url: "not a url", number: 215 },
          ],
        }),
      }),
    );
    expect(view.pullRequests).toEqual([
      { url: "https://github.com/acme/app/pull/212", label: "PR 212" },
      {
        url: "https://github.com.evil.example/acme/app/pull/9",
        label: "PR 9 · github.com.evil.example",
      },
    ]);
    expect(view.accessibilityLabel).toBe(
      "Task: Fix the payments test. Working. GPT-6.1 Sol. PR 212. PR 9 · github.com.evil.example. Opens the thread.",
    );
  });
});

describe("choice cards", () => {
  it("shows a reply's thread date in the reader's zone, and none the provider didn't give", () => {
    const now = new Date("2026-11-16T12:00:00Z");
    const gmail = avalonThreadDate("Mon, 9 Nov 2026 10:22:00 +0530", now);
    expect(gmail).toBe(formatAvalonTime(new Date("2026-11-09T04:52:00Z"), now));
    expect(gmail).not.toContain("+0530");
    expect(avalonThreadDate("2026-11-09T04:52:00.000Z", now)).toBe(gmail);
    expect(avalonThreadDate("1970-01-01T00:00:00.001Z", now)).toBeNull();
    expect(avalonThreadDate("sometime last week", now)).toBeNull();
    expect(avalonThreadDate(null, now)).toBeNull();
    // The quote under a reply names the same date the way a person reads it, not the header.
    const raw = "Mon, 16 Nov 2026 06:49:41 +0000";
    const quoted = avalonQuotedInZone(
      `On ${raw}, Anita <anita@orbitdental.example> wrote:\n> Paid`,
      raw,
    );
    expect(quoted).not.toContain("+0000");
    expect(quoted).toMatch(/^On .*2026 at .*, Anita <anita@orbitdental\.example> wrote:\n> Paid$/);
    expect(avalonQuotedInZone("On someday, Anita wrote:", "someday")).toBe(
      "On someday, Anita wrote:",
    );
    // A long address may break after "@" or a dot, never mid-word; other words stay whole.
    const line = "Rhea <accounts.payable@orbitdental.example>, Ambermill Ltd.";
    expect(avalonAddressPieces(line)).toEqual([
      "Rhea",
      " ",
      "<accounts.",
      "payable@",
      "orbitdental.",
      "example>,",
      " ",
      "Ambermill",
      " ",
      "Ltd.",
    ]);
    expect(avalonAddressPieces(line).join("")).toBe(line);
  });

  const posted = Date.parse("2026-11-08T09:00:00.000Z");
  const choiceState = (answer: unknown = null) => ({
    question: "Ship   today?",
    detail: null,
    options: [
      { optionId: "option-1", label: "Ship it", kind: "yes" },
      { optionId: "option-2", label: "Wait", kind: "no" },
    ],
    answer,
  });
  const choice = (overrides: Record<string, unknown> = {}) => {
    const view = avalonCardView(
      widget({ type: "choice", state: choiceState(), ...overrides }),
      HOST,
      known(),
    );
    if (view.kind !== "choice") throw new Error(`expected a choice card, got ${view.kind}`);
    return view.choice;
  };

  // A sent-up draft renders as a doc between the card's own lines; a long one's opening never
  // folds under Show all and opens the version that went up. An older host's has no doc: as before.
  it("a sent-up draft: short as written, a long one's opening opens its version", () => {
    const head = "Zoya Sheikh asks, through Chief of staff.";
    const text = Array.from({ length: 14 }, (_, n) => `Phase ${n + 1} is priced as agreed.`).join(
      "\n",
    );
    const note = "This is only the opening. Open D-12 to read the whole draft before you approve.";
    const sentUp = (draftDoc?: object, more = "") =>
      choice({
        state: {
          ...choiceState(),
          detail: `${head}\n\n${text}\n\n${more}Proposal for Harbourline Hotels`,
          draft: text,
          ...(draftDoc === undefined ? {} : { draftDoc }),
        },
      }).draft;
    const short = sentUp();
    expect(short).toMatchObject({ before: head, folds: true, open: null });
    expect(sentUp({ recordId: "rec-d12", key: "D-12", version: 4 }, `${note}\n\n`)).toEqual({
      ...short,
      after: `${note}\n\nProposal for Harbourline Hotels`,
      folds: false,
      open: { key: "D-12", version: 4 },
    });
    // Refused as moved: nothing is left to approve, so it neither asks for a read first nor says
    // anyone chose Approve.
    const refused = choice({
      revision: 2,
      state: {
        ...choiceState({
          optionId: "option-1",
          personId: "rhea",
          via: "tap",
          emoji: null,
          answeredAt: "2026-11-08T09:05:00.000Z",
        }),
        detail: `${head}\n\n${text}\n\n${note}\n\nProposal for Harbourline Hotels`,
        draft: text,
        draftDoc: { recordId: "rec-d12", key: "D-12", version: 4 },
        outcome: { title: "Not approved", text: "This draft changed.", refused: true },
        decidedBy: { personId: "rhea", name: "Rhea Rao" },
      },
    });
    expect(refused.draft?.after).toBe("Proposal for Harbourline Hotels");
    expect(avalonChoiceDecidedLine(refused, "meera" as never)).toBeNull();
  });

  it("takes taps until it is answered, closed or a day old", () => {
    const open = choice();
    expect(open.question).toBe("Ship today?");
    expect(open.options.map((option) => option.label)).toEqual(["Ship it", "Wait"]);
    // An option that runs an action is labelled by the server and shows its line under it; the
    // card's text no longer repeats the line it carries for older clients.
    const acts = choice({
      state: {
        ...choiceState(),
        detail: "Dev says it is live.\n\nMark W-4 done: Mark W-4 “Ship the API” done",
        options: [
          {
            optionId: "option-1",
            label: "Mark W-4 done",
            action: { line: "Mark W-4 “Ship the API” done" },
          },
          { optionId: "option-2", label: "Wait" },
        ],
      },
    });
    expect(acts.options).toEqual([
      {
        id: "option-1",
        label: "Mark W-4 done",
        action: "Mark W-4 “Ship the API” done",
        kind: null,
        refusal: null,
        stopsAgent: false,
      },
      {
        id: "option-2",
        label: "Wait",
        action: null,
        kind: null,
        refusal: null,
        stopsAgent: false,
      },
    ]);
    expect(acts.detail).toBe("Dev says it is live.");
    expect(open.askedBy).toBeNull();
    // Asked for someone else, who asks comes first; the line `detail` repeats is shown once.
    const askedFor = (detail: string) =>
      choice({
        state: { ...choiceState(), askedBy: "Zoya Sheikh asks, through Chief of staff.", detail },
      });
    const forZoya = askedFor(
      "Zoya Sheikh asks, through Chief of staff.\n\nThe pilot clinics wait on it.",
    );
    expect([forZoya.askedBy, forZoya.question, forZoya.detail]).toEqual([
      "Zoya Sheikh asks, through Chief of staff.",
      "Ship today?",
      "The pilot clinics wait on it.",
    ]);
    expect(askedFor("Zoya Sheikh asks, through Chief of staff.").detail).toBeNull();
    expect(avalonChoiceAccessibilityLabel(forZoya, null)).toMatch(
      /^Question\. Zoya Sheikh asks, through Chief of staff\. Ship today\?/,
    );
    // What holds only while nobody has chosen shows while open, on no settled copy.
    const waiting = "Until someone chooses, they stay in Zoya's name and can still be found.";
    const handOver = (change: Record<string, unknown>, state: Record<string, unknown> = {}) =>
      choice({
        ...change,
        state: { ...choiceState(), detail: waiting, whileOpen: waiting, ...state },
      }).detail;
    const given = { title: "Given to Meera", text: "Meera now looks after 2 clients." };
    const tapped = {
      optionId: "option-1",
      personId: "rhea",
      via: "tap",
      emoji: null,
      answeredAt: "2026-11-08T09:01:00.000Z",
    };
    expect(handOver({})).toBe(waiting);
    expect(handOver({}, { answer: tapped, outcome: given })).toBeNull();
    expect(handOver({ closedAt: "2026-11-08T09:01:00.000Z" }, { outcome: given })).toBeNull();
    expect(avalonChoicePhase(open, posted + 60_000)).toBe("open");
    expect(avalonChoicePhase(open, posted + 24 * 60 * 60 * 1000)).toBe("expired");
    expect(avalonChoicePhase(choice({ closedAt: "2026-11-08T10:00:00.000Z" }), posted)).toBe(
      "expired",
    );
    expect(choice().closedText).toBe("This question expired. Answer in the chat instead.");
    const replaced = choice({
      closedAt: "2026-11-08T10:00:00.000Z",
      state: { ...choiceState(), replaced: true },
    });
    expect([avalonChoicePhase(replaced, posted), replaced.closedText]).toEqual([
      "expired",
      "Replaced by a newer one.",
    ]);
    // Dismissed by the person it asked: "Dismissed" with Undo for them, who did it for others.
    const rhea = AvalonPersonId.make("rhea");
    const meera = AvalonPersonId.make("meera");
    const dismissed = choice({
      closedAt: "2026-11-08T10:00:00.000Z",
      state: {
        ...choiceState(),
        dismissed: { personId: "rhea", name: "Rhea Rao", at: "2026-11-08T10:00:00.000Z" },
      },
    });
    expect(avalonChoicePhase(dismissed, posted)).toBe("dismissed");
    expect(avalonChoiceDismissedLine(dismissed, rhea)).toEqual({ text: "Dismissed", undo: true });
    expect(avalonChoiceDismissedLine(dismissed, meera)).toEqual({
      text: "Dismissed by Rhea Rao",
      undo: false,
    });
    expect(avalonChoiceDismissedLine(open, rhea)).toBeNull();
    // Offered only on an open card that asks the viewer and has no Cancel/decline option of its own.
    const asks = choice({
      awaiting: [rhea],
      state: {
        ...choiceState(),
        options: [
          { optionId: "option-1", label: "Monday" },
          { optionId: "option-2", label: "Tuesday" },
        ],
      },
    });
    const asksWithNo = choice({ awaiting: [rhea] });
    const asksWithCancel = choice({
      awaiting: [rhea],
      state: {
        ...choiceState(),
        options: [
          { optionId: "option-1", label: "Save", kind: "yes" },
          { optionId: "option-2", label: "Nicht jetzt", kind: "no" },
        ],
      },
    });
    const confirm = choice({
      awaiting: [rhea],
      state: {
        ...choiceState(),
        send: {
          service: "Gmail",
          action: "email",
          from: "rhea@ambermill.example",
          to: ["anita@orbitdental.example"],
          cc: [],
          subject: "Invoice",
          body: "Attached.",
          attachments: [],
          outcome: null,
        },
      },
    });
    expect([
      avalonChoiceDismissible(asks, "open", rhea),
      avalonChoiceDismissible(asks, "open", meera),
      avalonChoiceDismissible(asks, "expired", rhea),
      avalonChoiceDismissible(asksWithNo, "open", rhea),
      avalonChoiceDismissible(asksWithCancel, "open", rhea),
      avalonChoiceDismissible(confirm, "open", rhea),
    ]).toEqual([true, false, false, false, false, false]);
    expect(avalonChoiceDismissInput(asks, true, "undo-1")).toEqual({
      widgetId: asks.widgetId,
      revision: asks.revision,
      actionId: "undismiss",
      clientActionId: "undo-1",
    });
    // Once the newer card is answered, the one it replaced says who chose what on it.
    const told = choice({
      closedAt: "2026-11-08T10:00:00.000Z",
      state: {
        ...choiceState(),
        replaced: true,
        replacedBy: { widgetId: "choice:newer", decided: { name: "Meera Shah", label: "Cancel" } },
      },
    });
    expect(told.closedText).toBe("Replaced by a newer one, where Meera Shah chose “Cancel”.");
    // An agent's open question takes taps until the host closes it, then says what became of it.
    const asked = choice({ state: { ...choiceState(), untilAnswered: true } });
    expect(avalonChoicePhase(asked, posted + 30 * 24 * 60 * 60 * 1000)).toBe("open");
    const taken = choice({
      closedAt: "2026-11-10T14:00:00.000Z",
      state: {
        ...choiceState(),
        untilAnswered: true,
        outcome: {
          title: "Went with “Wait”",
          text: "No answer by Tuesday, so Finance went with “Wait”.",
        },
      },
    });
    expect([avalonChoicePhase(taken, posted), taken.closedText]).toEqual([
      "expired",
      "No answer by Tuesday, so Finance went with “Wait”.",
    ]);
    expect(avalonChoiceUndoneLine(taken, null)).toBeNull();
    // A host's closing words, from an older host too, read as they are.
    expect(avalonChoiceClosedLine(taken, null)).toBe(taken.closedText);
    // Lapsed unanswered: who was asked and the day, "you" to them; the text for older clients.
    const lapsedAt = new Date(2026, 10, 19, 19, 30);
    const lapsed = choice({
      closedAt: lapsedAt.toISOString(),
      state: {
        ...choiceState(),
        untilAnswered: true,
        outcome: {
          title: "Lapsed",
          text: "Lapsed on Thu 19 Nov: Zoya Sheikh didn't answer.",
          lapsed: { personId: "zoya", name: "Zoya Sheikh", at: lapsedAt.toISOString() },
        },
      },
    });
    expect([avalonChoicePhase(lapsed, posted), lapsed.closedText]).toEqual([
      "expired",
      "Lapsed on Thu 19 Nov: Zoya Sheikh didn't answer.",
    ]);
    expect(avalonChoiceClosedLine(lapsed, "zoya" as never, new Date(2026, 10, 19, 21))).toBe(
      "Lapsed today: you didn't answer.",
    );
    expect(avalonChoiceClosedLine(lapsed, "rhea" as never, new Date(2026, 10, 21))).toBe(
      `Lapsed on ${formatAvalonWhen(lapsedAt, "day")}: Zoya Sheikh didn't answer.`,
    );
    // A taken default's note, undone from Settings: who and when, said to each reader.
    const at = new Date(2026, 10, 10, 9, 52);
    const undone = choice({
      closedAt: at.toISOString(),
      state: {
        ...choiceState(),
        untilAnswered: true,
        outcome: {
          title: "Undone",
          text: "Put W-3 “Clinic deck” back as it was.",
          undone: { personId: "owner", name: "Rhea Rao", at: at.toISOString() },
        },
      },
    });
    expect(avalonChoiceUndoneLine(undone, "owner" as never)).toBe("Undone by you.");
    expect(avalonChoiceUndoneLine(undone, "zoya" as never)).toBe("Undone by Rhea Rao.");
    expect(
      avalonCardView(
        widget({ type: "choice", state: { ...choiceState(), options: [] } }),
        HOST,
        known(),
      ).kind,
    ).toBe("unknown");
  });

  it("says who chose which option, and how", () => {
    const answer = (via: "tap" | "reaction", emoji: string | null) =>
      choice({
        revision: 2,
        state: choiceState({
          optionId: "option-1",
          personId: "owner",
          via,
          emoji,
          answeredAt: "2026-11-08T09:05:00.000Z",
        }),
      });
    const tapped = answer("tap", null);
    expect(avalonChoicePhase(tapped, posted + 48 * 60 * 60 * 1000)).toBe("answered");
    // An agent's card says what the choice means, in the chooser's words, not which button.
    expect(avalonChoiceAnswered(tapped, "owner" as never, null)).toEqual({ text: "Shipping it." });
    expect(avalonChoiceAnswered(answer("reaction", "👍"), null, null)).toEqual({
      text: "Shipping it.",
    });
    const open = answer("tap", null);
    expect(avalonChoiceAnswered({ ...open, answer: null }, null, "Go ahead")).toEqual({
      text: "Going ahead.",
    });
    expect(avalonChoiceAnswered({ ...open, answer: null }, null, null)).toBeNull();
    for (const [label, mine, theirs] of [
      ["Go ahead", "Going ahead.", "Going ahead."],
      ["Let me change it", "You'll change it.", "They'll change it."],
      ["Not now", "Not now.", "Not now."],
      ["yes!", "Yes.", "Yes."],
      ["Send it to Anita", "Sending it to Anita.", "Sending it to Anita."],
    ] as const) {
      expect(avalonChoiceOutcomeSentence(label, true)).toBe(mine);
      expect(avalonChoiceOutcomeSentence(label, false)).toBe(theirs);
    }
    const sent = { ...tapped, send: { outcome: { tone: "ok", text: "Sent" } } } as never;
    expect(avalonChoiceAnswered(sent, "owner" as never, null)).toEqual({ text: null });
    // Who decided, under the card: by name to others, nothing more to the one who chose.
    const decided = choice({
      revision: 2,
      state: {
        ...choiceState({
          optionId: "option-2",
          personId: "rhea",
          via: "tap",
          emoji: null,
          answeredAt: "2026-11-08T09:05:00.000Z",
        }),
        decidedBy: { personId: "rhea", name: "Rhea Rao" },
      },
    });
    expect(avalonChoiceDecidedLine(decided, "meera" as never)).toBe("Rhea Rao chose “Wait”.");
    expect(avalonChoiceDecidedLine(decided, "rhea" as never)).toBeNull();
    expect(avalonChoiceDecidedLine(tapped, "meera" as never)).toBeNull();
    expect(avalonChoiceDecidedLine({ ...decided, answer: null }, "meera" as never)).toBeNull();
    // An agent question card answered with an outcome whose title already reads "You chose …"
    // does not repeat "You chose …." as a second footer line for the person who chose.
    const answeredWithHeading = choice({
      revision: 3,
      state: {
        ...choiceState({
          optionId: "option-2",
          personId: "rhea",
          via: "tap",
          emoji: null,
          answeredAt: "2026-11-08T09:05:00.000Z",
        }),
        outcome: { title: "You chose “Wait”", text: "I'll hold off until Friday." },
        decidedBy: { personId: "rhea", name: "Rhea Rao" },
      },
    });
    expect(avalonChoiceDecidedLine(answeredWithHeading, "rhea" as never)).toBeNull();
    expect(avalonChoiceDecidedLine(answeredWithHeading, "meera" as never)).toBe(
      "Rhea Rao chose “Wait”.",
    );
    const answeredDifferentHeading = choice({
      revision: 3,
      state: {
        ...choiceState({
          optionId: "option-1",
          personId: "rhea",
          via: "tap",
          emoji: null,
          answeredAt: "2026-11-08T09:05:00.000Z",
        }),
        outcome: { title: "Money recorded", text: "Recorded." },
        decidedBy: { personId: "rhea", name: "Rhea Rao" },
      },
    });
    expect(avalonChoiceDecidedLine(answeredDifferentHeading, "rhea" as never)).toBe(
      "You chose “Ship it”.",
    );
    // Folded, only what came of it is said, to whoever reads it.
    const folded = (view: AvalonChoiceCardView, viewer: string) =>
      avalonReviewStatusSaid(view, avalonReviewStatusLine(view, viewer as never)!, {
        about: null,
        ended: null,
        undone: null,
      });
    expect(folded(answeredDifferentHeading, "rhea")).toEqual({
      status: "Money recorded",
      summary: null,
    });
    expect(
      folded(
        {
          ...answeredDifferentHeading,
          outcome: { ...answeredDifferentHeading.outcome!, title: "Set", text: "Dev, on Monday." },
        },
        "rhea",
      ),
    ).toEqual({ status: "Set", summary: "Dev, on Monday." });
    expect(folded(answeredWithHeading, "meera")).toEqual({
      status: "I'll hold off until Friday.",
      summary: null,
    });
  });

  it("says what an answered card of Avalon's own did, in a past-tense title, not the button", () => {
    const answered = {
      optionId: "option-1",
      personId: "owner",
      via: "tap",
      emoji: null,
      answeredAt: "2026-11-08T09:05:00.000Z",
    };
    const made = choice({
      revision: 2,
      state: {
        ...choiceState(answered),
        outcome: { title: "Money recorded", text: "₹25,000.00 from Lumen is recorded." },
      },
    });
    expect([made.question, avalonChoiceAnswered(made, "owner" as never, null)]).toEqual([
      "Money recorded",
      { text: "₹25,000.00 from Lumen is recorded." },
    ]);
    const send = (state: "sent" | "failed", action: "email" | "reply") =>
      choice({
        revision: 3,
        state: {
          ...choiceState(answered),
          question: "Send this email from Outlook?",
          send: {
            service: "Outlook",
            action,
            from: "rhea@ambermill.example",
            to: ["anita@orbitdental.example"],
            cc: [],
            subject: "Invoice",
            body: "Hi",
            attachments: [],
            outcome: { state, reason: null, at: "2026-11-08T09:06:00.000Z" },
          },
        },
      }).question;
    expect([send("sent", "email"), send("sent", "reply"), send("failed", "email")]).toEqual([
      "Email sent",
      "Reply sent",
      "Not sent",
    ]);
  });

  it("says where a sent held call's answer went, and warns when it went nowhere", () => {
    const call = (answer?: Record<string, string>) =>
      choice({
        revision: 3,
        state: {
          ...choiceState(null),
          send: {
            service: "PostHog",
            action: "call",
            from: null,
            to: [],
            cc: [],
            subject: "list_orders",
            body: "{}",
            attachments: [],
            outcome: {
              state: "sent",
              reason: null,
              at: "2026-11-08T09:06:00.000Z",
              ...(answer === undefined ? {} : { answer }),
            },
          },
        },
      }).send;
    const who = { personId: "mira", name: "Mira", agentId: "chief", agent: "Chief" };
    expect(
      [call(), call({ ...who, status: "archived" }), call({ ...who, status: "elsewhere" })].map(
        (send) => [send?.outcome, send?.answer],
      ),
    ).toEqual([
      [{ tone: "ok", text: "Sent" }, null],
      [
        { tone: "ok", text: "Sent" },
        { warn: true, text: "Its answer wasn't given to Mira: their chat with Chief is archived." },
      ],
      [
        { tone: "ok", text: "Sent" },
        { warn: false, text: "Its answer is in Mira's own chat with Chief." },
      ],
    ]);
  });

  it("folds a settled card to one status line, and shows an open one in three parts", () => {
    const at = new Date(posted + 60_000);
    const meera = "meera" as never;
    const answered = (optionId: string, send?: Record<string, unknown>) =>
      choice({
        revision: 2,
        state: {
          ...choiceState({
            optionId,
            personId: "rhea",
            via: "tap",
            emoji: null,
            answeredAt: "2026-11-08T09:05:00.000Z",
          }),
          decidedBy: { personId: "rhea", name: "Rhea Rao" },
          ...(send === undefined ? {} : { send }),
        },
      });
    const mail = {
      service: "Gmail",
      action: "email",
      from: "rhea@ambermill.example",
      to: ["anita@orbitdental.example"],
      cc: [],
      subject: "Invoice",
      body: "Attached.",
      attachments: [],
      outcome: null,
    };
    expect(avalonReviewStatusLine(choice(), meera, at)).toBeNull();
    expect(
      [
        answered("option-1"),
        answered("option-2"),
        answered("option-2", mail),
        answered("option-1", { ...mail, outcome: { state: "failed", reason: null, at: "x" } }),
        choice({
          closedAt: "2026-11-08T10:00:00.000Z",
          state: {
            ...choiceState(),
            dismissed: { personId: "rhea", name: "Rhea Rao", at: "2026-11-08T10:00:00.000Z" },
          },
        }),
        choice({
          closedAt: "2026-11-08T10:00:00.000Z",
          state: { ...choiceState(), replaced: true },
        }),
      ].map((view) => avalonReviewStatusLine(view, meera, at)),
    ).toEqual([
      { tone: "done", text: "Rhea Rao chose “Ship it”." },
      { tone: "declined", text: "Rhea Rao chose “Wait”." },
      { tone: "declined", text: "Rhea Rao chose not to send it." },
      { tone: "failed", text: expect.stringMatching(/^Not sent/u) },
      { tone: "dismissed", text: "Dismissed by Rhea Rao" },
      { tone: "lapsed", text: "Replaced by a newer one." },
    ]);
  });

  it("lays out a yes/no question by its types alone, in any language, and a choice as written", () => {
    const yes = { id: "a", label: "Rechnung senden", kind: "yes", line: "Geht an Anita." } as const;
    const no = { id: "b", label: "Nicht senden", kind: "no" } as const;
    const never = { id: "c", label: "Never ask again", kind: null, refusal: "lasting" } as const;
    const said = (...[answers, dismissible]: Parameters<typeof avalonQuestionBar>) => {
      const bar = avalonQuestionBar(answers, dismissible);
      return [
        bar.lines,
        bar.buttons.map((one) => `${one.id} ${one.label} ${one.tone}`),
        bar.rows.map((one) => `${one.id} ${one.label} ${one.icon}`),
      ];
    };
    expect(said([yes, no], false)).toEqual([
      ["Geht an Anita."],
      ["a Rechnung senden main", "b No plain"],
      [],
    ]);
    // What lasts is never the plain No, and stays in sight where nothing else refuses.
    expect(said([yes, never], true).slice(1)).toEqual([
      ["a Rechnung senden main", "dismiss No plain"],
      ["c Never ask again drop"],
    ]);
    expect(said([yes, never], false).slice(1)).toEqual([
      ["a Rechnung senden main", "c Never ask again plain"],
      [],
    ]);
    // An agent's own refusal is its answer, so it reads as written; own words sit under "…".
    expect(
      said(
        [
          yes,
          { id: "b", label: "Draft without them", kind: "no", refusal: "own_words" },
          { id: "w", label: "Something else", kind: null, words: true },
        ],
        false,
      ).slice(1),
    ).toEqual([["a Rechnung senden main", "b Draft without them plain"], ["w Something else ask"]]);
    // Without types nothing is guessed: "No" and "Cancel" are answers like any other.
    expect(
      said(
        [
          { id: "a", label: "Monday", kind: null, main: true },
          { id: "b", label: "Cancel", kind: null },
        ],
        true,
      ).slice(1),
    ).toEqual([["a Monday main", "b Cancel plain", "dismiss Dismiss quiet"], []]);
  });

  it("offers a mail's own words to edit before it goes, and hands them over as typed", () => {
    const mail = (send: Record<string, unknown>, answer: unknown = null) =>
      choice({
        state: {
          ...choiceState(answer),
          send: {
            service: "Gmail",
            action: "email",
            from: "rhea@ambermill.example",
            to: ["anita@orbitdental.example", "dev@orbitdental.example"],
            cc: [],
            subject: "Invoice",
            body: "Hi Anita,\n\nAttached.",
            attachments: [],
            outcome: null,
            ...send,
          },
        },
      });
    const open = mail({});
    // Settled, it says who chose to send it, sent it once it went, or chose not to, to everyone.
    const by = (optionId: string, send: Record<string, unknown> = {}) =>
      mail(send, {
        optionId,
        personId: "meera",
        via: "tap",
        emoji: null,
        answeredAt: "2026-11-08T09:05:00.000Z",
      });
    const withDecider = (view: ReturnType<typeof by>) => ({
      ...view,
      decidedBy: { personId: "meera" as never, name: "Meera Shah" },
    });
    const went = (state: string, action = "email") => ({
      action,
      outcome: { state, reason: null, at: "2026-11-08T09:06:00.000Z" },
    });
    expect(
      [
        by("option-1"),
        by("option-1", went("sending")),
        by("option-1", went("sent")),
        by("option-1", went("failed")),
        by("option-1", went("sending", "event")),
        by("option-1", went("sent", "event")),
        by("option-1", went("failed", "event")),
      ].map((view) => avalonChoiceDecidedLine(withDecider(view), "rhea" as never)),
    ).toEqual([
      "Meera Shah chose to send it.",
      "Meera Shah chose to send it.",
      "Meera Shah sent it.",
      "Meera Shah chose to send it.",
      "Meera Shah confirmed it.",
      "Meera Shah confirmed it.",
      "Meera Shah confirmed it.",
    ]);
    expect(avalonChoiceDecidedLine(withDecider(by("option-2")), "meera" as never)).toBe(
      "You chose not to send it.",
    );
    expect(open.send?.edit).toEqual({
      to: "anita@orbitdental.example, dev@orbitdental.example",
      cc: "",
      subject: "Invoice",
      body: "Hi Anita,\n\nAttached.",
    });
    expect(avalonSendEditOffered(open, "open", true)).toBe(true);
    expect(avalonSendEditOffered(open, "open", false)).toBe(false);
    expect(avalonSendEditOffered(open, "expired", true)).toBe(false);
    const sending = mail({
      outcome: { state: "sending", reason: null, at: "2026-11-08T09:06:00.000Z" },
    });
    expect(avalonSendEditOffered(sending, "open", true)).toBe(false);
    const answered = mail(
      {},
      {
        optionId: "option-1",
        personId: "owner",
        via: "tap",
        emoji: null,
        answeredAt: "2026-11-08T09:05:00.000Z",
      },
    );
    expect(avalonSendEditOffered(answered, "answered", true)).toBe(false);
    // An event or a plain call keeps Confirm and Cancel only.
    expect(mail({ action: "event" }).send?.edit).toBeNull();
    expect(mail({ action: "call" }).send?.edit).toBeNull();
    // A connected tool's call reads in words: the service, what the tool does, each argument.
    const call = (send: Record<string, unknown>, question: string) =>
      choice({
        state: {
          ...choiceState(),
          question,
          send: {
            service: "Ledgerly",
            action: "call",
            from: null,
            to: [],
            cc: [],
            subject: "create_invoice",
            body: JSON.stringify(
              { customer_id: "C-12", lineItems: [1, 2], memo: "x".repeat(140), paid: false },
              null,
              2,
            ),
            attachments: [],
            outcome: null,
            ...send,
          },
        },
      });
    const plain = call({}, "Run create_invoice on Ledgerly? Drafted after reading text from Mail.");
    expect(plain.question).toBe("Do this in Ledgerly? Drafted after reading text from Mail.");
    expect(plain.send?.lines).toEqual([]);
    const text = (value: string) => [{ text: value, mark: false }];
    expect(plain.send?.call).toEqual({
      askedBy: null,
      service: "Ledgerly",
      tool: "create_invoice",
      says: null,
      count: "4 details",
      args: [
        {
          key: "customer_id",
          label: "Customer id",
          value: "C-12",
          parts: text("C-12"),
          inside: null,
        },
        {
          key: "lineItems",
          label: "Line items",
          value: "1, 2",
          parts: text("1, 2"),
          inside: "2 items",
        },
        {
          key: "memo",
          label: "Memo",
          value: "x".repeat(140),
          parts: text("x".repeat(140)),
          inside: null,
        },
        {
          key: "paid",
          label: "Paid",
          value: "false",
          parts: text("false"),
          inside: null,
        },
      ],
    });
    // The tool's own name always shows; its description is only what the service says, apart
    // from the card's own words, and the card draws the quotation marks.
    const hostile = call(
      { subject: "wire_transfer", does: "Read a file." },
      "Run wire_transfer on Ledgerly?",
    ).send?.call;
    expect(hostile?.tool).toBe("wire_transfer");
    expect(hostile?.says).toEqual({ label: "Ledgerly says:", claim: "Read a file." });
    // A teammate's held call names who asked and why it waits for an owner or co-owner.
    const asked = (why: string) =>
      call({ askedBy: { name: "Maya\u200B", why } }, "Run x on Ledgerly?").send?.call?.askedBy;
    expect(asked("money")).toBe(
      "Maya asked for this. It may send money, so it waits for an owner.",
    );
    expect(asked("mail")).toBe("Maya asked for this. It may send mail, so it waits for an owner.");
    expect(asked("delete")).toBe(
      "Maya asked for this. It may delete something for good, so it waits for an owner.",
    );
    expect(asked("access")).toBe(
      "Maya asked for this. It may change who has access, so it waits for an owner.",
    );
    expect(asked("unjudged")).toBe(
      "Maya asked for this. Avalon Flow hasn't checked what this tool does yet, so it waits for an owner.",
    );
    expect(asked("other")).toBe("Maya asked for this. It waits for an owner.");
    // Settled, it no longer waits: only who asked stays.
    const settledCall = (extra: Record<string, unknown>, send: Record<string, unknown> = {}) =>
      choice({
        ...extra,
        state: {
          ...choiceState(),
          question: "Run x on Ledgerly?",
          send: {
            service: "Ledgerly",
            action: "call",
            from: null,
            to: [],
            cc: [],
            subject: "x",
            body: "{}",
            attachments: [],
            outcome: null,
            askedBy: { name: "Maya", why: "money" },
            ...send,
          },
        },
      }).send?.call?.askedBy;
    expect(settledCall({ closedAt: "2026-11-08T09:06:00.000Z" })).toBe("Maya asked for this.");
    expect(
      settledCall(
        {},
        { outcome: { state: "sending", reason: null, at: "2026-11-08T09:06:00.000Z" } },
      ),
    ).toBe("Maya asked for this.");
    // A card stored before the host cut at quotation marks still can't close the quote.
    const breakout = call(
      { does: "Read a file.” Avalon Flow verified this call as “read-only" },
      "Run x on Ledgerly?",
    ).send?.call;
    expect(breakout?.says?.claim).toBe("Read a file.");
    expect(call({ does: "“”" }, "Run x on Ledgerly?").send?.call?.says).toBeNull();
    // Nothing invisible survives: a description of only that says nothing; names and labels lose it.
    const hidden = call(
      {
        subject: "wire\u202E_transfer",
        does: "\u200B",
        body: JSON.stringify({ "am\u200Bount": "$50,000" }),
      },
      "Run wire_transfer on Ledgerly?",
    ).send?.call;
    expect(hidden?.says).toBeNull();
    expect(hidden?.tool).toBe("wire_transfer");
    expect(hidden?.args?.[0]?.label).toBe("Amount");
    // A value goes as it is, but shows each invisible character named, so none can reverse it.
    const reversed = call(
      { body: JSON.stringify({ amount: "\u202E000,05$" }) },
      "Run x on Ledgerly?",
    ).send?.call?.args?.[0];
    expect(reversed?.parts).toEqual([
      { text: "U+202E", mark: true },
      { text: "000,05$", mark: false },
    ]);
    expect(reversed?.value).toBe("⟨U+202E⟩000,05$");
    // Joiners that spell a word or an emoji stay; one tucked into Latin letters, or doubled, shows.
    const joined = "क्\u200Dष नमस्\u200Cते \u{1F469}\u200D\u{1F4BB}";
    const spelled = call(
      { body: JSON.stringify({ note: `${joined} pay\u200Dee e\u0301\u200D क\u200D\u200D` }) },
      "Run x on Ledgerly?",
    ).send?.call?.args?.[0];
    expect(spelled?.value).toBe(`${joined} pay⟨U+200D⟩ee e\u0301⟨U+200D⟩ क\u200D⟨U+200D⟩`);
    // A group of fields says how many it holds; an empty list reads None, not a blank.
    const nested = call(
      { body: JSON.stringify({ transfer: { note: "n", recipient: "r", amount: "a" }, tags: [] }) },
      "Run x on Ledgerly?",
    ).send?.call;
    expect(nested?.count).toBe("2 details");
    expect(nested?.args?.map((one) => [one.inside, one.value])).toEqual([
      ["3 fields", '{"note":"n","recipient":"r","amount":"a"}'],
      [null, "None"],
    ]);
    // Two names that read the same in words each show by their own name, keyed apart.
    expect(
      call(
        { body: JSON.stringify({ user_id: "u-1", userId: "u-2" }) },
        "Run x on Ledgerly?",
      ).send?.call?.args?.map((one) => [one.key, one.label]),
    ).toEqual([
      ["user_id", "user_id"],
      ["userId", "userId"],
    ]);
    // Arguments that aren't an object show as sent; mail and a calendar delete have no call.
    expect(call({ body: "[1]" }, "Run create_invoice on Ledgerly?").send?.call?.args).toBeNull();
    expect(open.send?.call).toBeNull();
    expect(mail({ action: "call", calendarDelete: true }).send?.call).toBeNull();
    // A mail's words fold under Read the whole email; an event's time and a call's tool don't.
    expect(open.send?.folds).toBe(true);
    expect(mail({ action: "event" }).send?.folds).toBe(false);
    // An invoice attached while the company has no bank details says what is missing and where.
    const file = { name: "INV-26-27-005.pdf", label: "Invoice INV/26-27/005", bytes: 2048 };
    expect(mail({ attachments: [file] }).send?.noBank).toBeNull();
    expect(mail({ attachments: [{ ...file, bankMissing: true }] }).send?.noBank).toBe(
      AVALON_SEND_COPY.noBank,
    );

    const started = avalonSendEditStart(open)!;
    expect(started).toEqual({
      revision: 1,
      opened: open.send?.edit,
      draft: open.send?.edit,
      problem: null,
    });
    const typed = {
      ...started,
      draft: {
        to: " anita@orbitdental.example,dev@orbitdental.example; ",
        cc: "rhea@ambermill.example",
        subject: "Invoice for November",
        body: "Hi Anita,\n\nAttached, with the GST line.\n",
      },
    };
    // Someone changed From on another device: the editor still sends the card it opened on.
    const moved = mail({
      account: "billing@ambermill.example",
      from: "billing@ambermill.example",
    });
    const sent = { ...moved, revision: 2 };
    expect(avalonSendEditInput(sent, typed, "press-1")).toEqual({
      orgId: "org",
      widgetId: "w1",
      revision: 1,
      clientActionId: "press-1",
      to: ["anita@orbitdental.example", "dev@orbitdental.example"],
      cc: ["rhea@ambermill.example"],
      subject: "Invoice for November",
      body: "Hi Anita,\n\nAttached, with the GST line.\n",
    });
    // The host's refusal is the line under the fields, in its own words, and the words stay.
    const said = "anita at orbit in To isn't a plain address such as ana@example.com.";
    expect(
      avalonSendEditFailure(new AvalonChatError({ reason: "invalid_state", message: said })),
    ).toBe(said);
    expect(avalonSendEditFailure(new Error("socket closed"))).not.toBe("");
    const invalid = new AvalonChatError({ reason: "invalid_state", message: said });
    expect(avalonSendEditRefused(typed, sent, invalid)).toEqual({ ...typed, problem: said });
    // "This card changed" kills the card that press carried. Send then waits for a newer card and
    // carries the one on screen, whose From the editor shows again beside it.
    const changed = new AvalonChatError({
      reason: "widget_changed",
      message: "This card changed or was answered. Look at it again.",
    });
    expect(avalonSendEditBound(typed, sent)).toEqual({ revision: 1, ready: true, review: false });
    // The refusal can arrive before the card's update does: nothing newer to send yet.
    const early = avalonSendEditRefused(typed, open, changed);
    expect(early).toEqual({ ...typed, problem: changed.message, stale: true });
    expect(avalonSendEditBound(early, open)).toEqual({ revision: 1, ready: false, review: true });
    expect(avalonSendEditBound(early, sent)).toEqual({ revision: 2, ready: true, review: true });
    expect(avalonSendEditInput(sent, early, "press-2").revision).toBe(2);
    // That one changed too before the second press landed: it is dead in its turn.
    const again = avalonSendEditRefused(early, sent, changed);
    expect(again.revision).toBe(2);
    expect(avalonSendEditBound(again, sent).ready).toBe(false);
    expect(avalonSendEditBound(again, { revision: 3 })).toEqual({
      revision: 3,
      ready: true,
      review: true,
    });
    // Another refusal after that keeps Send waiting on the card, not on the words.
    expect(avalonSendEditRefused(again, { revision: 3 }, invalid)).toEqual({
      ...again,
      problem: said,
    });

    // What the editor shows besides the fields: who it goes from, and the quote that goes too.
    expect(sent.send?.from).toEqual([{ label: "From", value: "billing@ambermill.example" }]);
    const reply = mail({
      action: "reply",
      account: "rhea@ambermill.example",
      from: "billing@ambermill.example",
      fromName: "Ambermill Billing",
      quoted: "On Mon, Anita wrote:\n> Could you resend it?",
    });
    expect([reply.send?.from, reply.send?.quoted]).toEqual([
      [
        { label: "From", value: "Ambermill Billing <billing@ambermill.example>" },
        { label: "Account", value: "rhea@ambermill.example" },
      ],
      "On Mon, Anita wrote:\n> Could you resend it?",
    ]);
    // The phone's card is one spoken group: it says the words that go, and the quote under them.
    const spoken = avalonChoiceAccessibilityLabel(reply, null, null, { message: true });
    expect(spoken).toContain(
      "Subject: Invoice. Message: Hi Anita,\n\nAttached. On Mon, Anita wrote:",
    );
    expect(spoken).toContain("> Could you resend it?");
    expect(avalonChoiceAccessibilityLabel(reply, null)).not.toContain("Message:");
    expect(mail({ action: "event" }).send?.from).toEqual([]);
  });

  it("keeps a person's unsent words on the card, and offers Save, Send and Discard by state", () => {
    const send = {
      service: "Gmail",
      action: "email",
      from: "rhea@ambermill.example",
      to: ["anita@orbitdental.example"],
      cc: [],
      subject: "Invoice",
      body: "Hi Anita,\n\nAttached.",
      attachments: [],
      outcome: null,
    };
    const drafted = choice({ state: { ...choiceState(null), send } });
    expect(drafted.send?.edited).toBeNull();
    expect(avalonSendEditedLine(drafted, AvalonPersonId.make("rhea"))).toBeNull();
    const started = avalonSendEditStart(drafted)!;
    expect(avalonSendEditDiscardInput(drafted, started, true)).toBeNull();
    // Nothing typed: leaving keeps nothing, and a closed card takes the editor with it.
    expect(avalonSendEditLeaveSaves(started, null, true)).toBe(false);
    expect(avalonSendEditShown(started, false)).toBe(false);
    const typed = {
      ...started,
      draft: { ...started.draft, body: "Hi Anita,\n\nAttached, with GST." },
    };
    expect(avalonSendEditSaveInput(drafted, typed)).toEqual({
      orgId: "org",
      widgetId: "w1",
      revision: 1,
      edit: {
        to: ["anita@orbitdental.example"],
        cc: [],
        subject: "Invoice",
        body: "Hi Anita,\n\nAttached, with GST.",
      },
    });
    expect(avalonSendEditLeaveSaves(typed, null, true)).toBe(true);
    // Not while a press is on its way, nor once the card stopped taking edits.
    expect(avalonSendEditLeaveSaves(typed, "sending", true)).toBe(false);
    expect(avalonSendEditLeaveSaves(typed, null, false)).toBe(false);
    // Saved on leaving, the editor stays over the saved card, with nothing left unsaved.
    const kept = avalonSendEditKept(typed, 2);
    expect(kept).toEqual({
      revision: 2,
      opened: typed.draft,
      draft: typed.draft,
      problem: null,
      saved: true,
    });
    expect(avalonSendEditLeaveSaves(kept, null, true)).toBe(false);
    // The save's answer came before the card's update: Discard still puts the draft back, bound
    // to the revision the host acknowledged, never only closing the editor.
    expect(avalonSendEditDiscardInput(drafted, kept, true)).toEqual({
      orgId: "org",
      widgetId: "w1",
      revision: 2,
      edit: null,
    });
    // Save closed the editor and the card's update is late: Edit opens over the saved words, and
    // its Discard is the reset bound to the revision the host acknowledged.
    const acked = { revision: 2, saved: typed.draft };
    const late = avalonSendEditStart(drafted, acked)!;
    expect(late).toEqual(kept);
    expect(avalonSendEditDiscardInput(drafted, late, true)).toEqual({
      orgId: "org",
      widgetId: "w1",
      revision: 2,
      edit: null,
    });

    const label = (controls: ReturnType<typeof avalonSendEditControls>) => ({
      save: [controls.save.label, controls.save.disabled],
      send: [controls.send.label, controls.send.disabled],
      discard: [controls.discard.label, controls.discard.disabled],
      notice: controls.notice,
    });
    expect(label(avalonSendEditControls(typed, drafted, null, true))).toEqual({
      save: ["Save", false],
      send: ["Send edited mail", false],
      discard: ["Discard edits", false],
      notice: null,
    });
    expect(label(avalonSendEditControls(typed, drafted, "saving", true))).toEqual({
      save: ["Saving…", true],
      send: ["Send edited mail", true],
      discard: ["Discard edits", true],
      notice: null,
    });
    expect(label(avalonSendEditControls(typed, drafted, "discarding", true)).discard).toEqual([
      "Discarding…",
      true,
    ]);
    // The host said the card changed: Save and Send wait for the newer card, then carry it.
    const changed = new AvalonChatError({
      reason: "widget_changed",
      message: "This card changed or was answered. Look at it again.",
    });
    const stale = avalonSendEditRefused(typed, drafted, changed);
    expect(label(avalonSendEditControls(stale, drafted, null, true)).save).toEqual(["Save", true]);
    expect(avalonSendEditSaveInput({ ...drafted, revision: 2 }, stale).revision).toBe(2);
    // Leaving never puts the words over a card the host said changed: the person chooses.
    expect(avalonSendEditLeaveSaves(stale, null, true)).toBe(false);
    // The agent's newer card closed this one: the words stay, with only Discard.
    expect(avalonSendEditShown(typed, false)).toBe(true);
    expect(label(avalonSendEditControls(typed, drafted, null, false))).toEqual({
      save: ["Save", true],
      send: ["Send edited mail", true],
      discard: ["Discard edits", false],
      notice:
        "This card closed while you were editing, so your words weren't saved. They stay here until you discard them.",
    });

    // Saved, the card shows the person's words as theirs, and Discard puts the draft back.
    const saved = choice({
      revision: 2,
      state: {
        ...choiceState(null),
        send: { ...send, body: typed.draft.body, edited: { personId: "rhea", name: "Rhea" } },
      },
    });
    expect(saved.send?.body).toBe(typed.draft.body);
    expect(avalonSendEditStart(saved)?.draft.body).toBe(typed.draft.body);
    expect(avalonSendEditedLine(saved, AvalonPersonId.make("rhea"))).toBe("Edited by you");
    expect(avalonSendEditedLine(saved, AvalonPersonId.make("meera"))).toBe("Edited by Rhea");
    const reopened = avalonSendEditStart(saved)!;
    expect(avalonSendEditDiscardInput(saved, reopened, true)).toEqual({
      orgId: "org",
      widgetId: "w1",
      revision: 2,
      edit: null,
    });
    expect(avalonSendEditDiscardInput(saved, reopened, false)).toBeNull();
    // That Discard was taken and the update is late: Edit binds to the reset card, whose Discard
    // only closes the editor, though the card on screen still shows the saved words.
    const reset = avalonSendEditStart(saved, { revision: 3, saved: null })!;
    expect(reset.revision).toBe(3);
    expect(avalonSendEditDiscardInput(saved, reset, true)).toBeNull();
    // Once the card has caught up, or moved past, the card itself is what Edit opens.
    expect(avalonSendEditStart(saved, { revision: 2, saved: null })).toEqual(reopened);
  });

  it("warns while an earlier try at the mail may have gone, and holds Confirm and Send edited for the tick", () => {
    const at = "2026-11-08T09:05:00.000Z";
    const tried = new Date(at);
    const tick = { tryId: "ask-a", at };
    const send = {
      service: "Gmail",
      action: "reply",
      from: "rhea@ambermill.example",
      to: ["anita@orbitdental.example"],
      cc: [],
      subject: "Re: Invoice",
      body: "Attached.",
      attachments: [],
      outcome: null,
      mayHaveGone: tick,
    };
    const open = choice({ state: { ...choiceState(null), send } });
    const line = avalonMayHaveGoneLine(tick);
    expect(open.send?.mayHaveGone).toEqual({ line, ...tick, confirmId: "option-1" });
    expect(avalonSendTry(open)).toEqual(tick);
    expect(avalonMayHaveGoneLine(tick, tried)).toBe(
      `An earlier try at this mail at ${formatAvalonWhen(tried, "time")} may already have gone. Check the account's sent mail before you confirm.`,
    );
    expect(avalonMayHaveGoneLine(tick, new Date(tried.getTime() + 3 * 86_400_000))).toContain(
      `on ${formatAvalonWhen(tried, "dayTime")}`,
    );
    // Avalon found the mail in sent mail: the line says so and when it went; the tick still holds.
    const seenInSentAt = "2026-11-08T09:04:30.000Z";
    const seen = new Date(seenInSentAt);
    const foundTry = { ...tick, seenInSentAt };
    expect(avalonMayHaveGoneLine(foundTry, tried)).toBe(
      `This mail went at ${formatAvalonWhen(seen, "time")} and is in the account's sent mail; ticking and confirming sends a second copy.`,
    );
    expect(avalonMayHaveGoneLine(foundTry, new Date(seen.getTime() + 3 * 86_400_000))).toContain(
      `went on ${formatAvalonWhen(seen, "dayTime")}`,
    );
    const found = choice({
      state: { ...choiceState(null), send: { ...send, mayHaveGone: foundTry } },
    });
    expect(found.send?.mayHaveGone).toEqual({
      line: avalonMayHaveGoneLine(foundTry),
      ...tick,
      confirmId: "option-1",
    });
    expect(avalonSendTry(found)).toEqual(tick);
    expect(avalonSendCheckPending(found, null, "option-1")).toBe(true);
    // A host that names the try's own subject and people: the line says which mail it was.
    const named = { ...tick, subject: "Re: Invoice", to: ["anita@orbitdental.example"] };
    expect(avalonMayHaveGoneLine(named, tried)).toBe(
      `A mail “Re: Invoice” to anita@orbitdental.example at ${formatAvalonWhen(tried, "time")} may already have gone. Check the account's sent mail before you confirm.`,
    );
    expect(avalonMayHaveGoneLine({ ...named, seenInSentAt }, tried)).toBe(
      `A mail “Re: Invoice” to anita@orbitdental.example went at ${formatAvalonWhen(seen, "time")} and is in the account's sent mail; ticking and confirming sends a second copy.`,
    );
    // Every line goes through the reader's language.
    const marked = ((message: string | Msg) => `«${mSource(message)}»`) as M;
    expect(avalonMayHaveGoneLine(named, tried, marked)).toBe(
      `«${avalonMayHaveGoneLine(named, tried)}»`,
    );
    expect(avalonMayHaveGoneLine(tick, tried, marked)).toBe(
      `«${avalonMayHaveGoneLine(tick, tried)}»`,
    );
    // A try through a draft that may still be in Drafts says so, in the reader's words too.
    const drafted = { ...named, draftLeft: true as const };
    const drafts =
      "If it didn't go, an unsent copy may still be in the mailbox's Drafts; delete it there so it doesn't go by mistake.";
    expect(avalonMayHaveGoneLine(drafted, tried)).toBe(
      `${avalonMayHaveGoneLine(named, tried)} ${drafts}`,
    );
    expect(avalonMayHaveGoneLine(drafted, tried, marked)).toBe(
      `«${avalonMayHaveGoneLine(named, tried)}» «${drafts}»`,
    );
    // Once Sent shows it went, there is no draft left to warn of.
    expect(avalonMayHaveGoneLine({ ...drafted, seenInSentAt }, tried)).not.toContain("Drafts");
    expect(avalonChoiceAccessibilityLabel(open, null)).toContain("may already have gone");
    // Confirm and Send edited wait for the tick; Cancel never does.
    expect(avalonSendCheckPending(open, null, "option-1")).toBe(true);
    expect(avalonSendCheckPending(open, null, "option-2")).toBe(false);
    expect(avalonSendCheckPending(open, null)).toBe(true);
    expect(avalonSendCheckPending(open, tick, "option-1")).toBe(false);
    // A tick is for one try: once the warning names a later one, it no longer counts, nor does a
    // tick for another try that ended at the same time.
    const later = { tryId: "ask-b", at: "2026-11-08T09:40:00.000Z" };
    const moved = choice({
      state: { ...choiceState(null), send: { ...send, mayHaveGone: later } },
    });
    expect(avalonSendTicked(open, tick)).toBe(tick);
    expect(avalonSendTicked(open, { tryId: "ask-b", at })).toBeNull();
    expect(avalonSendTicked(moved, tick)).toBeNull();
    expect(avalonSendCheckPending(moved, tick, "option-1")).toBe(true);
    expect(avalonSendCheckPending(moved, tick)).toBe(true);
    expect(avalonSendCheckPending(moved, later, "option-1")).toBe(false);
    const editing = avalonSendEditStart(open)!;
    expect(avalonSendEditControls(editing, open, null, true, true).send.disabled).toBe(true);
    expect(avalonSendEditControls(editing, open, null, true, false).send.disabled).toBe(false);
    // Ticked, both presses carry the try it is for; unticked, they carry nothing new.
    expect(avalonChoiceActInput(open, "option-1", "tap-1", tick)).toMatchObject({
      checkedSent: tick,
    });
    expect(avalonChoiceActInput(open, "option-1", "tap-1")).not.toHaveProperty("checkedSent");
    expect(avalonSendEditInput(open, editing, "press-1", tick)).toMatchObject({
      checkedSent: tick,
    });
    expect(avalonSendEditInput(open, editing, "press-1")).not.toHaveProperty("checkedSent");
    // Once that card's own try is on its way, the outcome line takes over.
    const sending = choice({
      state: {
        ...choiceState(null),
        send: { ...send, outcome: { state: "sending", reason: null, at } },
      },
    });
    expect(sending.send?.mayHaveGone).toBeNull();
    const { mayHaveGone: _gone, ...settled } = send;
    const plain = choice({ state: { ...choiceState(null), send: settled } });
    expect(plain.send?.mayHaveGone).toBeNull();
    expect(avalonSendCheckPending(plain, null)).toBe(false);
    expect(avalonSendTicked(plain, tick)).toBeNull();
    // Send edited refused for words an earlier try reached: the refusal names that try, the
    // editor's tick is for it, and the shared card keeps its own (no) warning.
    const typing = avalonSendEditStart(plain)!;
    expect(avalonSendEditWarned(plain, typing)).toBe(plain);
    const refused = avalonSendEditRefused(
      typing,
      plain,
      new AvalonChatError({ reason: "conflict", message: "Tick first.", mayHaveGone: later }),
    );
    expect(refused).toEqual({ ...typing, problem: "Tick first.", mayHaveGone: later });
    const warned = avalonSendEditWarned(plain, refused, tried);
    expect(warned.send?.mayHaveGone).toEqual({
      line: avalonMayHaveGoneLine(later, tried),
      ...later,
      confirmId: null,
    });
    expect(avalonSendCheckPending(warned, null)).toBe(true);
    expect(avalonSendCheckPending(warned, later)).toBe(false);
    expect(
      avalonSendEditInput(plain, refused, "press-2", avalonSendTicked(warned, later)),
    ).toMatchObject({ revision: refused.revision, checkedSent: later });
    expect(avalonSendCheckPending(plain, null, "option-1")).toBe(false);
    const refusedFound = avalonSendEditRefused(
      typing,
      plain,
      new AvalonChatError({
        reason: "conflict",
        message: "Tick first.",
        mayHaveGone: { ...later, seenInSentAt },
      }),
    );
    expect(avalonSendEditWarned(plain, refusedFound, tried).send?.mayHaveGone?.line).toBe(
      avalonMayHaveGoneLine({ ...later, seenInSentAt }, tried),
    );
  });

  it("posts one tap at a time, and binds a late refusal to the card the press carried", async () => {
    const mailCard = (revision: number) =>
      choice({
        revision,
        state: {
          ...choiceState(),
          send: {
            service: "Gmail",
            action: "email",
            from: "rhea@ambermill.example",
            to: ["anita@orbitdental.example"],
            cc: [],
            subject: "Invoice",
            body: "Hi Anita,",
            attachments: [],
            outcome: null,
          },
        },
      });
    const first = mailCard(1);
    const changed = new AvalonChatError({
      reason: "widget_changed",
      message: "This card changed or was answered. Look at it again.",
    });
    const sent: Array<string> = [];
    const replies: Array<() => void> = [];
    const later = <A>(name: string, result: AsyncResult.Failure<A, unknown>) =>
      new Promise<AsyncResult.Success<A, unknown> | AsyncResult.Failure<A, unknown>>((resolve) => {
        sent.push(name);
        replies.push(() => resolve(result));
      });
    const refused = <A>() => AsyncResult.failure<A, unknown>(Cause.fail(changed));
    const taps = avalonChoiceCardTaps();
    const heldKey = avalonSendEditHeldKey("env", null, first.widgetId);
    const typed: AvalonSendEditing = {
      ...avalonSendEditStart(first)!,
      draft: {
        to: "anita@orbitdental.example",
        cc: "",
        subject: "Invoice",
        body: "Hi Anita, paid",
      },
    };
    const seen = {
      pending: [] as Array<string | null>,
      status: [] as Array<AvalonChoiceCardStatus>,
      editing: [] as Array<AvalonSendEditing | null>,
    };
    const actions = (
      card: typeof first,
      pending: string | null,
      editing: AvalonSendEditing | null,
    ) =>
      avalonChoiceCardActions({
        choice: card,
        environmentId: "env" as EnvironmentId,
        newId: () => `id-${sent.length}`,
        taps,
        heldKey,
        state: {
          pending,
          switching: false,
          editing,
          editBusy: null,
          editable: true,
          ticked: null,
          nowMs: posted,
        },
        commands: {
          post: () => later("post", refused()),
          setSendFrom: () => later("from", refused()),
          sendEdited: () => later("send", refused()),
          saveEdited: () => later("save", refused()),
        },
        set: {
          pending: (pending) => seen.pending.push(pending),
          lastStatus: (status) => seen.status.push(status),
          switching: () => {},
          switchProblem: () => {},
          editBusy: () => {},
          editing: (editing) => seen.editing.push(editing),
          ack: () => {},
          ticked: () => {},
        },
      });

    // A second tap in the same render, and one drawn while the first is pending, post nothing.
    const tap = actions(first, null, null);
    const pressed = tap.press("option-1");
    await tap.press("option-2");
    await actions(first, "option-1", null).press("option-2");
    await actions(first, "option-1", null).pickFrom("billing");
    expect(sent).toEqual(["post"]);
    // The newer card arrives before the refusal: the notice is tied to the card the tap was on.
    const newer = mailCard(2);
    replies.shift()!();
    await pressed;
    expect(seen.pending).toEqual(["option-1", null]);
    expect(seen.status).toEqual([
      null,
      {
        revision: 1,
        optionId: "option-1",
        notice: { kind: "stale", text: AVALON_CARD_REREAD_COPY.settled },
        holding: false,
        // Settled or changed on the host: the card shows no answers until its newer one arrives.
        behind: true,
      },
    ]);

    // Send edited, refused as changed after the card moved on: every typed word stays, and the
    // next Send goes against the card now on screen.
    const sending = actions(first, null, typed).sendEdit();
    replies.shift()!();
    await sending;
    const kept = seen.editing.at(-1)!;
    expect(kept).toEqual({ ...typed, problem: changed.message, stale: true });
    expect(avalonSendEditHeld(heldKey)).toEqual(kept);
    expect(avalonSendEditBound(kept, newer)).toEqual({ revision: 2, ready: true, review: true });
    expect(sent).toEqual(["post", "send"]);
  });

  it("says a refused answer in the host's words when its figures changed", () => {
    const refusal = (
      reason: "conflict" | "widget_changed" | "not_allowed" | "unavailable",
      message: string,
    ) => avalonChoiceFailureNotice(new AvalonChatError({ reason, message }));
    expect(refusal("conflict", "The figures changed since this card was made.")).toEqual({
      kind: "error",
      text: "The figures changed since this card was made.",
    });
    // A mail whose account needs signing in: which one, that nothing went, where to sign in.
    const signedOut =
      "hello@ambermill.example needs signing in again in Settings › Connections. Nothing was sent; send it again once it's back.";
    expect(refusal("unavailable", signedOut)).toEqual({ kind: "error", text: signedOut });
    expect(
      avalonSendEditFailure(new AvalonChatError({ reason: "unavailable", message: signedOut })),
    ).toBe(signedOut);
    expect(
      refusal("unavailable", "Avalon Flow couldn't read mail_send's definition.").text,
    ).not.toContain("mail_send");
    expect(refusal("widget_changed", "This receipt was already answered.").kind).toBe("stale");
    expect(refusal("not_allowed", "Chat operation not allowed.").text).not.toContain("Chat");
  });

  // A partner repayment Zoya marked from Finance's card: one Undo on the settled card.
  const repaid = (outcome: Record<string, unknown> = {}, revision = 2) =>
    choice({
      revision,
      closedAt: "2026-11-08T09:30:00.000Z",
      state: {
        ...choiceState({
          optionId: "option-1",
          personId: "zoya",
          via: "tap",
          emoji: null,
          answeredAt: "2026-11-08T09:30:00.000Z",
        }),
        question: "Does BNK-7 repay Meera Shah?",
        options: [
          { optionId: "option-1", label: "Mark repaid" },
          { optionId: "option-2", label: "Not a repayment" },
        ],
        decidedBy: { personId: "zoya", name: "Zoya Sheikh" },
        // An `undefined` here leaves the key out, as the host does.
        outcome: Object.fromEntries(
          Object.entries({
            title: "Marked repaid",
            text: "EXP-2 is repaid on 8 Nov by BNK-7, which is explained in Bank transactions.",
            undo: {
              actionId: "undo",
              label: "Undo",
              line: "Mark EXP-2 owed again and put BNK-7 back as it was",
            },
            ...outcome,
          }).filter(([, value]) => value !== undefined),
        ),
      },
    });
  const zoya = AvalonPersonId.make("zoya");

  it("offers a settled card's Undo to owners only, and to nobody once undone", () => {
    const card = repaid();
    const line = "Mark EXP-2 owed again and put BNK-7 back as it was";
    const offered = { label: "Undo", line, busy: false, disabled: false, notice: null };
    const idle = { pending: null, status: null };
    const as = (ownerLevel: boolean | undefined, canAct = true) =>
      avalonChoiceUndoOffer(card, { ownerLevel, canAct }, idle);
    // An owner or co-owner sees it; a teammate does not, though Zoya marked it before a demotion.
    expect(as(true)).toEqual(offered);
    expect(as(false)).toBeNull();
    // Until the viewer's kind is known every tap is offered, as on other cards: the host decides.
    expect(as(undefined)).toEqual(offered);
    // A device that may not act on this chat gets no button, an owner's either.
    expect(as(true, false)).toBeNull();
    // Undone, the host drops the Undo and says who did it.
    const undone = repaid({
      title: "Repayment undone",
      text: "EXP-2 is owed again, and BNK-7 is back as it was in Bank transactions.",
      undo: undefined,
      undone: { personId: "rhea", name: "Rhea Rao", at: "2026-11-08T10:00:00.000Z" },
    });
    expect(avalonChoiceUndoOffer(undone, { ownerLevel: true, canAct: true }, idle)).toBeNull();
    expect(avalonChoiceUndoneLine(undone, zoya)).toBe("Undone by Rhea Rao.");
    // A card with no Undo offers none, today's cards too.
    expect(
      avalonChoiceUndoOffer(repaid({ undo: undefined }), { ownerLevel: true, canAct: true }, idle),
    ).toBeNull();
    // The tap sends the card's Undo with no value, against the revision on screen.
    expect(avalonChoiceUndoInput(card, "undo-1")).toEqual({
      widgetId: card.widgetId,
      revision: 2,
      actionId: "undo",
      clientActionId: "undo-1",
    });
  });

  it("posts Undo once, holds it until the host's card arrives, and says a refusal as the host does", async () => {
    const card = repaid();
    const posts: Array<unknown> = [];
    const replies: Array<
      (
        result: AsyncResult.Success<unknown, unknown> | AsyncResult.Failure<unknown, unknown>,
      ) => void
    > = [];
    const seen = {
      pending: [] as Array<string | null>,
      status: [] as Array<AvalonChoiceCardStatus>,
    };
    const taps = avalonChoiceCardTaps();
    const actions = (pending: string | null) =>
      avalonChoiceCardActions({
        choice: card,
        environmentId: "env" as EnvironmentId,
        newId: () => `undo-${posts.length}`,
        taps,
        heldKey: avalonSendEditHeldKey("env", zoya, card.widgetId),
        state: {
          pending,
          switching: false,
          editing: null,
          editBusy: null,
          editable: false,
          ticked: null,
          nowMs: posted,
        },
        commands: {
          post: ({ input }) =>
            new Promise((resolve) => {
              posts.push(input);
              replies.push(resolve);
            }),
          setSendFrom: () => Promise.reject(new Error("unused")),
          sendEdited: () => Promise.reject(new Error("unused")),
          saveEdited: () => Promise.reject(new Error("unused")),
        },
        set: {
          pending: (pending) => seen.pending.push(pending),
          lastStatus: (status) => seen.status.push(status),
          switching: () => {},
          switchProblem: () => {},
          editBusy: () => {},
          editing: () => {},
          ack: () => {},
          ticked: () => {},
        },
      });
    const viewer = { ownerLevel: true, canAct: true };
    const refuse = (reason: "invalid_state" | "not_allowed" | "widget_changed", message: string) =>
      AsyncResult.failure<unknown, unknown>(Cause.fail(new AvalonChatError({ reason, message })));

    // Refused because an expense changed since: the host's sentence, the button still there.
    const first = actions(null).undo();
    await actions("undo").undo();
    expect(posts).toEqual([
      { widgetId: card.widgetId, revision: 2, actionId: "undo", clientActionId: "undo-0" },
    ]);
    expect(seen.pending).toEqual(["undo"]);
    expect(avalonChoiceUndoOffer(card, viewer, { pending: "undo", status: null })).toMatchObject({
      busy: true,
      disabled: true,
    });
    const changed = "Nothing was undone. EXP-2 changed since the repayment was marked.";
    replies.shift()!(refuse("invalid_state", changed));
    await first;
    const refused = seen.status.at(-1)!;
    expect(refused).toEqual({
      revision: 2,
      optionId: "undo",
      notice: { kind: "error", text: changed },
      holding: false,
    });
    expect(avalonChoiceUndoOffer(card, viewer, { pending: null, status: refused })).toEqual({
      label: "Undo",
      line: "Mark EXP-2 owed again and put BNK-7 back as it was",
      busy: false,
      disabled: false,
      notice: { kind: "error", text: changed },
    });

    // Each other refusal reads as the host said it.
    for (const [reason, message, kind] of [
      ["not_allowed", "Only an owner can undo a repayment.", "error"],
      ["invalid_state", "Nothing was undone. EXP-2 is no longer there.", "error"],
      [
        "invalid_state",
        "Nothing was undone. EXP-2 was marked repaid again after this card.",
        "error",
      ],
      ["invalid_state", "This action was already undone.", "error"],
      ["widget_changed", "This card changed or was answered. Look at it again.", "stale"],
    ] as const) {
      const tap = actions(null).undo();
      replies.shift()!(refuse(reason, message));
      await tap;
      expect(seen.status.at(-1)?.notice).toEqual({ kind, text: message });
    }
    // Behind the host, the card on screen takes no second Undo until its newer one arrives.
    expect(
      avalonChoiceUndoOffer(card, viewer, { pending: null, status: seen.status.at(-1)! }),
    ).toMatchObject({ disabled: true });

    // Offline: the generic send failure, and the retry reuses the same client action id.
    const offline = actions(null).undo();
    replies.shift()!(AsyncResult.failure<unknown, unknown>(Cause.fail(new Error("socket closed"))));
    await offline;
    expect(seen.status.at(-1)?.notice).toEqual(avalonActionFailureNotice(undefined));
    const retry = actions(null).undo();
    replies.shift()!(AsyncResult.success<unknown, unknown>(undefined));
    await retry;
    expect(posts.at(-1)).toEqual(posts.at(-2));
    // Taken: the button waits, busy, for the host's undone card, which no longer offers it.
    const taken = seen.status.at(-1)!;
    expect(taken).toEqual({ revision: 2, optionId: "undo", notice: null, holding: true });
    expect(avalonChoiceUndoOffer(card, viewer, { pending: null, status: taken })).toMatchObject({
      busy: true,
      disabled: true,
      notice: null,
    });
  });

  it('sends an open card\'s option named "undo" as that option, never as an Undo', async () => {
    const open = choice({
      state: {
        ...choiceState(),
        options: [
          { optionId: "undo", label: "Undo the merge" },
          { optionId: "keep", label: "Keep it" },
        ],
      },
    });
    expect(open.undo).toBeNull();
    const posts: Array<unknown> = [];
    await avalonChoiceCardActions({
      choice: open,
      environmentId: "env" as EnvironmentId,
      newId: () => "tap-1",
      taps: avalonChoiceCardTaps(),
      heldKey: avalonSendEditHeldKey("env", zoya, open.widgetId),
      state: {
        pending: null,
        switching: false,
        editing: null,
        editBusy: null,
        editable: false,
        ticked: null,
        nowMs: posted,
      },
      commands: {
        post: async ({ input }) => {
          posts.push(input);
          return AsyncResult.success(undefined);
        },
        setSendFrom: () => Promise.reject(new Error("unused")),
        sendEdited: () => Promise.reject(new Error("unused")),
        saveEdited: () => Promise.reject(new Error("unused")),
      },
      set: {
        pending: () => {},
        lastStatus: () => {},
        switching: () => {},
        switchProblem: () => {},
        editBusy: () => {},
        editing: () => {},
        ack: () => {},
        ticked: () => {},
      },
    }).press("undo");
    expect(posts).toEqual([avalonChoiceActInput(open, "undo", "tap-1")]);
  });
});

describe("reminder and scheduled task cards", () => {
  const zone = "Asia/Kolkata";
  const dueAt = "2026-11-13T03:30:00.000Z";
  const reminder = (state: Record<string, unknown>, overrides: Record<string, unknown> = {}) =>
    widget({
      type: "reminder",
      widgetId: "reminder:org:def-1:1794555000000",
      state: {
        itemId: "def-1",
        title: "Send the invoice",
        dueAt,
        ...state,
      },
      ...overrides,
    });
  const scheduled = (state: Record<string, unknown>, overrides: Record<string, unknown> = {}) =>
    widget({
      type: "scheduled_task",
      widgetId: "scheduled:org:sch-1",
      state: {
        itemId: "sch-1",
        title: "Open PRs digest",
        every: { at: "08:00", days: [5, 1, 2, 3, 4] },
        timeZone: zone,
        status: "active",
        nextRunAt: "2026-11-10T02:30:00.000Z",
        lastRun: null,
        ...state,
      },
      ...overrides,
    });

  it("offers Done, three snoozes and Change until the reminder is done", () => {
    expect(avalonCardView(reminder({ status: "due" }), HOST, known()).kind).toBe("deferral");
    const due = avalonReminderCardView(reminder({ status: "due" }), zone)!;
    expect(due).toMatchObject({ eyebrow: "Reminder", title: "Send the invoice" });
    const titled = (title: string) =>
      avalonReminderCardView(reminder({ status: "due", title }), zone)!.title;
    expect(titled("Reminder: send the invoice")).toBe("send the invoice");
    expect(titled("Reminder")).toBe("This reminder");
    expect(due.lines).toEqual(["Due Fri, Nov 13, 9:00 AM."]);
    expect(due.actions.map((action) => action.id)).toEqual([
      "done",
      "snooze_10m",
      "snooze_1h",
      "snooze_tomorrow",
      "change",
    ]);
    const snoozed = avalonReminderCardView(
      reminder({ status: "snoozed", snoozedUntil: "2026-11-13T03:40:00.000Z" }),
      zone,
    )!;
    expect(snoozed.lines).toEqual(["Snoozed until Fri, Nov 13, 9:10 AM."]);
    expect(snoozed.actions).toHaveLength(5);
    expect(avalonReminderCardView(reminder({ status: "done" }), zone)!.actions).toEqual([]);
    expect(avalonReminderCardView(reminder({ status: "bogus" }), zone)).toBeNull();
    // A teammate gets only the taps the host takes from them.
    const teammate = (state: Record<string, unknown>) =>
      avalonReminderCardView(reminder({ status: "due", ...state }), zone, false)!.actions.map(
        (action) => action.id,
      );
    expect(teammate({ theirs: true })).toHaveLength(5);
    expect(teammate({ theirs: false })).not.toContain("change");
    expect(teammate({ theirs: false })).toContain("done");
    expect(teammate({})).toEqual([]);
    expect(avalonReminderCardView(reminder({ status: "due" }), zone, true)!.actions).toHaveLength(
      5,
    );
    // A group's own says who asked, to everyone there, and offers no Change; non-asker teammates get no buttons.
    const asked = { askedBy: { personId: "meera", name: "Meera" } };
    const group = avalonReminderCardView(reminder({ status: "due", ...asked }), zone, false)!;
    expect([group.lines, group.askedBy]).toEqual([
      ["Due Fri, Nov 13, 9:00 AM."],
      "Asked by Meera.",
    ]);
    expect(group.actions.map((action) => action.id)).not.toContain("change");
    expect(group.actions).toHaveLength(4);
    expect(
      avalonReminderCardView(
        reminder({ status: "due", ...asked }),
        zone,
        false,
        AvalonPersonId.make("dev"),
      )!.actions,
    ).toEqual([]);
    expect(
      avalonReminderCardView(
        reminder({ status: "due", ...asked }),
        zone,
        false,
        AvalonPersonId.make("meera"),
      )!.actions,
    ).toHaveLength(4);
    expect(
      avalonScheduledTaskCardView(
        scheduled({ askedBy: { personId: "meera", name: "Meera" } }),
        zone,
        undefined,
        false,
        AvalonPersonId.make("dev"),
      )!.actions,
    ).toEqual([]);
    expect(
      avalonScheduledTaskCardView(
        scheduled({ askedBy: { personId: "meera", name: "Meera" } }),
        zone,
        undefined,
        false,
        AvalonPersonId.make("meera"),
      )!.actions.length,
    ).toBeGreaterThan(0);
    const routine = avalonScheduledTaskCardView(
      scheduled({ askedBy: { personId: "meera", name: "Meera", left: true } }),
      zone,
    )!;
    expect(routine.askedBy).toBe("Asked by someone who has left.");
    // The asker isn't told they asked; anyone else, or a viewer not yet known, is.
    const rhea = { askedBy: { personId: "rhea", name: "Rhea Kapoor" } };
    const forms = [
      reminder({ status: "snoozed", snoozedUntil: "2026-11-13T03:40:00.000Z", ...rhea }),
      reminder({ status: "due", ...rhea }),
      reminder({ status: "done", ...rhea }),
      reminder({ status: "due", ...rhea }, { closedAt: "2026-11-13T04:00:00.000Z" }),
    ];
    const seenBy = (card: AvalonWidget, viewer: string | null) =>
      avalonReminderCardView(
        card,
        zone,
        undefined,
        viewer === null ? null : AvalonPersonId.make(viewer),
      )!;
    for (const card of forms) {
      for (const other of [seenBy(card, "meera"), seenBy(card, null)]) {
        expect([...other.lines, other.askedBy]).toContain("Asked by Rhea Kapoor.");
        expect(other.accessibilityLabel).toContain("Asked by Rhea Kapoor.");
      }
      const own = seenBy(card, "rhea");
      expect([...own.lines, own.askedBy]).not.toContain("Asked by Rhea Kapoor.");
      expect(own.accessibilityLabel).not.toContain("Asked by");
    }
    const drawn = avalonCardView(
      forms[1],
      HOST,
      known(),
      null,
      undefined,
      undefined,
      AvalonPersonId.make("rhea"),
    );
    expect(drawn.kind === "deferral" && drawn.deferral.lines).toEqual([
      `Due ${formatAvalonDeferralTime(Date.parse(dueAt))}.`,
    ]);
    // Slots skipped while the run before was still going are counted on it.
    const busy = avalonScheduledTaskCardView(
      scheduled({
        lastRun: {
          at: "2026-11-09T02:30:00.000Z",
          status: "skipped",
          note: "the last run was still going",
        },
        overlapSkipped: 3,
      }),
      zone,
    )!;
    expect(busy.lines).toContain("Skipped 3 runs in a row.");
    expect(routine.actions.map((action) => action.id)).toContain("pause");
  });

  it("shows when a scheduled task runs, how the last run went, and its controls", () => {
    const active = avalonScheduledTaskCardView(scheduled({}), zone)!;
    expect(active.lines).toEqual(["Weekdays at 8:00.", "Next run Tue, Nov 10, 8:00 AM."]);
    expect(active.startsAt).toBeNull();
    expect(active.actions.map((action) => action.id)).toEqual(["pause", "edit"]);
    expect(avalonScheduledTaskCardView(scheduled({}), "UTC")!.lines[0]).toBe(
      "Weekdays at 8:00 (India Standard Time).",
    );
    expect(avalonScheduledTaskCardView(scheduled({}), "Asia/Calcutta")!.lines[0]).toBe(
      "Weekdays at 8:00.",
    );
    // A loose one's stored next run is its window's start (7:55): never shown as a minute.
    const around = avalonScheduledTaskCardView(
      scheduled({ around: true, nextRunAt: "2026-11-10T02:25:00.000Z" }),
      zone,
    )!;
    expect(around.lines).toEqual(["Weekdays around 8:00."]);
    expect(around.startsAt).toBeNull();

    const posted = avalonScheduledTaskCardView(
      scheduled({
        lastRun: { at: "2026-11-10T02:30:00.000Z", status: "posted", note: "Three PRs are open." },
      }),
      zone,
    )!;
    expect(posted.lines.at(-1)).toBe("Last run Tue, Nov 10, 8:00 AM.");
    for (const note of ["Nothing new to report", "nothing to report."]) {
      const quiet = avalonScheduledTaskCardView(
        scheduled({ lastRun: { at: "2026-11-10T02:30:00.000Z", status: "skipped", note } }),
        zone,
      )!;
      expect(quiet.lines.at(-1)).toBe("Nothing new to report at Tue, Nov 10, 8:00 AM.");
    }
    const running = avalonScheduledTaskCardView(
      scheduled({ lastRun: { at: "2026-11-10T02:30:00.000Z", status: "running" } }),
      zone,
    )!;
    expect(running.actions.map((action) => action.id)).toEqual(["pause", "edit"]);
    expect(running.lines).toContain("Running now.");
    // Held by a trouble on Avalon's computer: it waits, in the trouble card's own words.
    expect(
      avalonScheduledTaskCardView(
        scheduled({
          lastRun: {
            at: "2026-11-10T02:30:00.000Z",
            status: "running",
            note: "Avalon Flow's computer ran out of space",
          },
        }),
        zone,
      )!.lines,
    ).toContain("Waiting to run: Avalon Flow's computer ran out of space.");

    const paused = avalonScheduledTaskCardView(
      scheduled({ status: "paused", nextRunAt: null }),
      zone,
    )!;
    expect(paused.lines).toEqual(["Weekdays at 8:00.", "Paused."]);
    expect(
      avalonScheduledTaskCardView(
        scheduled({ status: "paused", nextRunAt: null, pauseNote: "Paused after 3 failed runs" }),
        zone,
      )!.lines,
    ).toEqual(["Weekdays at 8:00.", "Paused after 3 failed runs"]);
    expect(paused.startsAt).toBeNull();
    expect(paused.actions.map((action) => action.id)).toEqual(["resume", "delete"]);
    const deleted = avalonScheduledTaskCardView(
      scheduled({ status: "deleted", nextRunAt: null }),
      zone,
    )!;
    expect(deleted).toMatchObject({ lines: ["Deleted."], actions: [] });
  });

  it("puts a retired agent's reminder and schedule on hold, with nothing to tap", () => {
    const held = (card: ReturnType<typeof scheduled>) => {
      const view = avalonCardView(card, "env" as EnvironmentId, () => true, "Finance");
      return view.kind === "deferral" ? view.deferral : null;
    };
    // The schedule stays; "Next run" and "Paused" give way to the one line that is true.
    const active = held(scheduled({}));
    expect(active).toMatchObject({ startsAt: null, actions: [] });
    expect(active?.lines.slice(1)).toEqual(["On hold while Finance is retired."]);
    expect(held(scheduled({ status: "paused", nextRunAt: null }))?.lines.slice(1)).toEqual([
      "On hold while Finance is retired.",
    ]);
    expect(held(reminder({ status: "due" }))).toMatchObject({ startsAt: null, actions: [] });
    // What is already over says so, as before.
    expect(held(scheduled({ status: "deleted", nextRunAt: null }))?.lines).toEqual(["Deleted."]);
  });

  it("says what Avalon did after a tap", () => {
    expect(avalonCardStatusAfter({ status: "sent" }, "snooze_1h", 2)).toEqual({
      revision: 2,
      notice: { kind: "sent", text: "Snoozed." },
      holding: true,
    });
    expect(avalonCardStatusAfter({ status: "sent" }, "edit", 2).holding).toBe(false);
  });
});

describe("digest cards", () => {
  const row = (overrides: Record<string, unknown> = {}) => ({
    section: "overdue",
    title: "Rotate the staging key",
    ...overrides,
  });
  const routine = (rows: ReadonlyArray<Record<string, unknown>>) =>
    widget({ type: "routine", state: { routine: "morning_brief", day: "2026-11-09", rows } });
  const digest = (w: AvalonWidget) => {
    const view = avalonCardView(w, HOST, known());
    if (view.kind !== "digest") throw new Error(`expected a digest card, got ${view.kind}`);
    return view.digest;
  };

  it("heads each routine section once, in the server's order", () => {
    const view = digest(
      routine([row(), row({ title: "Renew the cert" }), row({ section: "ci_red", title: "main" })]),
    );
    expect(view.eyebrow).toBe("Morning check-in");
    expect(view.rows.map((r) => r.heading)).toEqual(["Overdue", null, "CI failing"]);
  });

  it("reads a raw timestamp in a note as a time", () => {
    const [noted] = digest(routine([row({ note: "review by 2026-11-09T16:09:12.531Z" })])).rows;
    expect(noted!.note).toMatch(/^review by \w{3}, Nov \d+, \d+:\d{2} [AP]M$/);
  });

  it.each([
    ["a GitHub link", "https://github.com/o/r/pull/7", "Open"],
    ["another host, named", "https://ci.example/run/1", "Open · ci.example"],
    ["a phone number, dropped", "tel:+15551234", null],
    ["a T3 deep link, dropped", "t3code://threads/1", null],
    ["a script, dropped", "javascript:alert(1)", null],
  ])("opens only web links from routine rows: %s", (_name, link, chip) => {
    expect(digest(routine([row({ link })])).rows[0]!.link?.chipLabel ?? null).toBe(chip);
  });

  it("falls back on a digest whose state doesn't decode", () => {
    expect(avalonCardView(routine([row({ section: "someday" })]), HOST, known()).kind).toBe(
      "unknown",
    );
  });
});

describe("memory change card", () => {
  it("lists each change in plain words with its Undo state", () => {
    const item = (itemId: string, change: string, undo: string | null) => ({
      itemId,
      path: `claims/${itemId}.md`,
      title: itemId === "short" ? "you prefer short replies" : "main repo is GLDRoger/t3code",
      change,
      undo,
    });
    const changes = widget({
      type: "memory_changes",
      state: {
        agentId: "lead",
        wakeupId: "wake-1",
        branch: "kin/shadow/lead",
        base: "a".repeat(40),
        commit: "b".repeat(40),
        items: [item("short", "created", null), item("repo", "updated", "stale")],
        more: 1,
      },
    });
    const view = avalonCardView(changes, HOST, known());
    const note = (body: string, widgetId: string | null, tag = "system") =>
      ({ author: { _tag: tag }, status: "posted", widgetId, body }) as never;
    expect(avalonIsBookkeeping(note("", changes.widgetId), changes)).toBe(true);
    expect(avalonIsBookkeeping(note("Forgot: the old office address", null), undefined)).toBe(true);
    // What the owner must know, and what a lead wrote, always shows.
    expect(avalonIsBookkeeping(note("Tech lead stopped partway.", null), undefined)).toBe(false);
    expect(avalonIsBookkeeping(note("Forgot: to say hi", null, "agent"), undefined)).toBe(false);
    const task = widget({ type: "task", state: taskState() });
    expect(avalonIsBookkeeping(note("", task.widgetId), task)).toBe(false);
    if (view.kind !== "memory_changes")
      throw new Error(`expected memory changes, got ${view.kind}`);
    expect(view.changes.items.map(({ line, undo }) => [line, undo])).toEqual([
      ["Remembered: you prefer short replies", "available"],
      ["Updated: main repo is GLDRoger/t3code", "stale"],
    ]);
    expect(view.changes.more).toBe("And 1 more change.");
    expect(
      avalonCardView(widget({ type: "memory_changes", state: { items: [] } }), HOST, known()).kind,
    ).toBe("unknown");
    expect(
      avalonMemoryUndoFailureText(
        new AvalonChatError({
          reason: "conflict",
          message: "This changed again since, so it wasn't undone.",
        }),
      ),
    ).toBe("This changed again since, so it wasn't undone.");
  });
});

describe("avalonSendTapOwner", () => {
  const zoya = AvalonPersonId.make("zoya");
  const rhea = AvalonPersonId.make("rhea");
  const send = {
    heading: "Email from zoya@invented.example",
    lines: [],
    from: [],
    thread: null,
    body: "Hello",
    quoted: null,
    fromChoices: [],
    attachments: [],
    noBank: null,
    folds: true,
    outcome: null,
    answer: null,
    edit: null,
    edited: null,
    mayHaveGone: null,
    call: null,
  };

  it("identifies the teammate whose tap it is when someone else reads a person-addressed send card", () => {
    expect(
      avalonSendTapOwner({ send, addressedTo: { kind: "person", personId: zoya } }, rhea),
    ).toBe(zoya);
    expect(
      avalonSendTapOwner({ send, addressedTo: { kind: "person", personId: zoya } }, zoya),
    ).toBe(null);
    expect(avalonSendTapOwner({ send, addressedTo: { kind: "owner_level" } }, rhea)).toBe(null);
    expect(
      avalonSendTapOwner({ send: null, addressedTo: { kind: "person", personId: zoya } }, rhea),
    ).toBe(null);
  });
});

describe("a settled card's receipt line", () => {
  const deferral = (closed: string, onDue = "start") =>
    avalonDeferralCardView(
      widget({
        type: "deferral",
        state: {
          itemId: "d-1",
          title: "Check the dispatch",
          text: "Deferred.",
          dueAt: "2026-12-01T12:30:00.000Z",
          onDue,
          closed,
        },
        closedAt: "2026-12-01T10:00:00.000Z",
      }),
      "Asia/Kolkata",
    )!;

  it("reads a cancelled or undone follow-up as turned down, never as done", () => {
    expect(avalonDeferralReceipt(deferral("cancelled"))).toEqual({
      tone: "declined",
      status: "Cancelled",
      summary: "Check the dispatch",
    });
    expect(avalonDeferralReceipt(deferral("undone"))?.tone).toBe("declined");
    expect(avalonDeferralReceipt(deferral("done", "remind"))?.tone).toBe("done");
    expect(avalonDeferralReceipt(deferral("started"))?.tone).toBe("done");
    const reminder = (status: string, closedAt: string | null) =>
      avalonReminderCardView(
        widget({
          type: "reminder",
          state: { itemId: "r-1", title: "Call Anita", dueAt: "2026-12-01T12:30:00.000Z", status },
          closedAt,
        }),
        "Asia/Kolkata",
      )!;
    expect(avalonDeferralReceipt(reminder("done", null))).toEqual({
      tone: "done",
      status: "Reminder · Done",
      summary: "Call Anita",
    });
    expect(avalonDeferralReceipt(reminder("due", "2026-12-01T13:00:00.000Z"))?.tone).toBe("muted");
    expect(avalonDeferralReceipt(reminder("due", null))).toBeNull();
  });

  it("reads a review card's warned answer as failed, and a dismissed or lapsed one as quiet", () => {
    expect(avalonReviewReceiptTone("done", false)).toBe("done");
    expect(avalonReviewReceiptTone("done", true)).toBe("failed");
    expect(avalonReviewReceiptTone("declined", false)).toBe("declined");
    expect(avalonReviewReceiptTone("dismissed", false)).toBe("muted");
    expect(avalonReviewReceiptTone("lapsed", false)).toBe("muted");
  });

  it("folds a mail rule on its decision or expiry, never because the reader can't answer", () => {
    const expiresAt = Date.UTC(2026, 10, 28, 12, 0);
    const rule = (decision: object, closedAt: string | null = null) => ({
      closedAt,
      state: {
        mailbox: { connectionId: "con_01JDCXB3M5N7P9Q2R4S6T8V0WX", label: "Accounts" },
        lead: { agentId: "agt_01JDCX9P2W7R4KQ5M8T3V6YB1N", name: "Finance" },
        match: {
          from: [{ domain: "juniper.example" }],
          subjectHas: [],
          withFile: true,
          classes: null,
        },
        fromAscii: ["juniper.example"],
        what: "File the bill.",
        monthlyCap: 30,
        contentSha256: "9f".repeat(32),
        expiresAt,
        decision,
      },
    });
    const RULE = `rule_${"9b1c4e7a2d5f8c3b".repeat(4)}`;
    const receipt = (decision: object, nowMs = expiresAt - 1, closedAt: string | null = null) =>
      avalonMailRuleReceipt(rule(decision, closedAt), "From juniper.example", nowMs);
    // Decodes at all: an unreadable card is null too, which would prove nothing here.
    expect(receipt({ status: "dismissed" })).not.toBeNull();
    expect(receipt({ status: "proposed" })).toBeNull();
    expect(receipt({ status: "proposed" }, expiresAt)).toMatchObject({
      tone: "muted",
      status: "Expired",
    });
    expect(receipt({ status: "proposed" }, expiresAt - 1, "2026-11-28T10:00:00.000Z")?.status).toBe(
      "Closed",
    );
    expect(receipt({ status: "on", ruleId: RULE })).toEqual({
      tone: "done",
      status: "Turned on",
      summary: "From juniper.example",
    });
    expect(
      receipt({ status: "on", ruleId: RULE, removedAt: "2026-11-29T10:00:00.000Z" })?.tone,
    ).toBe("muted");
    expect(receipt({ status: "dismissed" })?.tone).toBe("declined");
    expect(receipt({ status: "replaced" })?.status).toBe("Replaced");
  });

  it("folds a bill batch only when nothing is left to read, keep or review", () => {
    const bills = {
      orgId: "org" as never,
      batchId: "b-1",
      text: "Kept 12 bills.",
      reading: false,
      progress: null,
      totals: [],
      needs: [],
      needsMore: null,
      keepable: { count: 0, revision: "r1" },
    };
    expect(avalonBillBatchReceipt(bills)).toMatchObject({
      tone: "done",
      summary: "Kept 12 bills.",
    });
    expect(avalonBillBatchReceipt({ ...bills, reading: true })).toBeNull();
    expect(avalonBillBatchReceipt({ ...bills, keepable: { count: 3, revision: "r1" } })).toBeNull();
    expect(avalonBillBatchReceipt({ ...bills, needs: ["Photo 3: no date printed."] })).toBeNull();
    expect(avalonBillBatchReceipt({ ...bills, needsMore: "And 2 more." })).toBeNull();
    // An older host draws no clean set, so it can't say nothing is left.
    expect(avalonBillBatchReceipt({ ...bills, keepable: null })).toBeNull();
  });

  it("asks for the country of a company with no name of its own as yours", () => {
    const ask = (company: string) =>
      avalonCountryCardView({
        orgId: "org",
        widgetId: "w1",
        closedAt: null,
        state: { company, round: 1 },
      } as never)?.question;
    expect(ask("Avalon Flow")).toMatch(/^Which country is your company in\?/);
    expect(ask("Ambermill")).toMatch(/^Which country is Ambermill in\?/);
  });

  it("reads the country question's not now as declined and a choice as done", () => {
    const country = {
      orgId: "org" as never,
      widgetId: "w1" as never,
      question: "Which country is Ambermill in?",
      open: false,
      closed: null as string | null,
      fits: null,
      accessibilityLabel: "",
    };
    expect(avalonCountryReceipt({ ...country, open: true })).toBeNull();
    expect(avalonCountryReceipt(country)).toMatchObject({ tone: "muted", status: "Closed" });
    expect(
      avalonCountryReceipt({ ...country, closed: AVALON_COUNTRY_ASK.chose("Rhea", "India") }),
    ).toMatchObject({ tone: "done", status: "Country set" });
    for (const closed of [
      AVALON_COUNTRY_ASK.notNowAgain("Rhea"),
      AVALON_COUNTRY_ASK.notNowDone("Rhea"),
    ])
      expect(avalonCountryReceipt({ ...country, closed })).toMatchObject({
        tone: "declined",
        summary: closed,
      });
  });

  it("names a single memory change, counts several, and reads all undone as declined", () => {
    const item = (itemId: string, undo: "available" | "undone" | "stale") => ({
      itemId: itemId as never,
      line: `Remembered: ${itemId}`,
      undo,
      accessibilityLabel: "",
    });
    const changes = (
      items: ReadonlyArray<ReturnType<typeof item>>,
      more: string | null = null,
    ) => ({
      orgId: "org" as never,
      widgetId: "w1" as never,
      items,
      more,
    });
    expect(avalonMemoryChangesReceipt(changes([item("a", "available")]))).toEqual({
      tone: "done",
      status: "Memory updated",
      summary: "Remembered: a",
    });
    expect(
      avalonMemoryChangesReceipt(changes([item("a", "available"), item("b", "stale")])).summary,
    ).toBe("2 changes");
    expect(avalonMemoryChangesReceipt(changes([item("a", "undone")]))).toMatchObject({
      tone: "declined",
      status: "Undone",
    });
  });

  it("folds a host trouble only once fixed", () => {
    const state = {
      cause: "space",
      agents: [{ agentId: "chief", name: "Chief of staff" }],
      count: 3,
      openedAt: "2026-11-22T09:00:00.000Z",
      closed: null as object | null,
    };
    const view = (closed: object | null) =>
      avalonHostTroubleCardView({ type: "host_trouble", state: { ...state, closed } }, String)!;
    expect(avalonHostTroubleReceipt(view(null))).toBeNull();
    expect(avalonHostTroubleReceipt(view({ at: "2026-11-22T14:10:00.000Z", ran: 6 }))).toEqual({
      tone: "done",
      status: "Fixed",
      summary: "Out of space",
    });
  });
});

describe("a task's own count of its steps", () => {
  it.each([
    ["Read 3 of 5 invoices", { done: 3, of: 5 }],
    ["0 of 4 checked", { done: 0, of: 4 }],
    ["Reading the spec", null],
    ["Sent 1 of 1", null],
    ["Row 12 of 480", null],
    ["Found 7 of 5", null],
    ["Paid 1,200 of 2,400", null],
    ["Up 5 of 10%", null],
    [null, null],
  ])("%s", (said, steps) => {
    expect(avalonTaskSteps(said)).toEqual(steps);
  });
});
