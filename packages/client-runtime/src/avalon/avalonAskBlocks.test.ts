import {
  AVALON_CHOICE_DISMISS_ACTION,
  AvalonChatError,
  type AvalonChoiceCardState,
  type AvalonPersonId,
  type AvalonWidget,
} from "@t3tools/contracts/avalonChat";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import {
  avalonAskEnded,
  avalonAskInPlace,
  avalonAskRefStatus,
  avalonAskTapInput,
  avalonAskView,
  avalonAskWidgetView,
  avalonChatDirect,
  avalonHomeAskBar,
  type AvalonAskCard,
  type AvalonAsksGetResult,
  type AvalonAskView,
  type AvalonAskViewer,
  avalonAskWordsTooLong,
} from "./avalonAskBlocks.ts";
import { readAvalonAskInPlace } from "./avalonAskRead.ts";

import {
  clearAvalonAsk,
  fillAvalonAsk,
  avalonAskAnswerAtom,
  avalonAskSend,
} from "./avalonAskAnswer.ts";

const rhea = { personId: "rhea", access: "owner" } as AvalonAskViewer;
const meera = { personId: "meera", access: "co_owner" } as AvalonAskViewer;
const zoya = { personId: "zoya", access: "member" } as AvalonAskViewer;
const arjun = { personId: "arjun", access: "member" } as AvalonAskViewer;

const card = (blocks: unknown, more: Partial<AvalonChoiceCardState> = {}) =>
  ({
    question: "Record Juniper Cold Chain's payment?",
    detail: "Received 25,000 of 40,000.",
    options: [
      { optionId: "record", label: "Record it" },
      { optionId: "not-now", label: "Not now" },
    ],
    answer: null,
    ...(blocks === undefined ? {} : { blocks }),
    ...more,
  }) as AvalonChoiceCardState;

const to = (personId: string): AvalonAskCard => ({
  addressedTo: { kind: "person", personIds: [personId as AvalonPersonId] },
  closed: false,
});
const toOwners: AvalonAskCard = { addressedTo: { kind: "owner_level" }, closed: false };

const payment = {
  v: 1,
  show: [
    { type: "text", text: "Juniper Cold Chain paid INV-7.", fallback: "Juniper paid INV-7." },
    {
      type: "table",
      rows: [{ label: "Received", value: "25,000", was: "20,000" }],
      fallback: "Received 25,000 (was 20,000)",
    },
  ],
  ask: [],
  buttons: [
    { id: "not-now", label: "Not now", does: "answer" },
    {
      id: "record",
      label: "Record it",
      main: true,
      does: { action: "money.correct_payment" },
      line: "Takes back 20,000 and records 25,000 in one step.",
      protected: true,
    },
  ],
  status: { text: "Owners" },
};

const blocksOf = (view: AvalonAskView) => {
  if (view.kind !== "blocks") throw new Error(`expected blocks, drew ${view.kind}`);
  return view;
};

describe("avalonAskView", () => {
  it("a card with blocks draws one main button first, with the protected line above it", () => {
    const view = blocksOf(avalonAskView(card(payment), rhea, to("rhea")));
    expect(view.buttons.map((button) => [button.id, button.main])).toEqual([
      ["record", true],
      ["not-now", false],
    ]);
    expect(view.buttons[0]).toMatchObject({
      does: "action",
      protected: true,
      line: "Takes back 20,000 and records 25,000 in one step.",
      mayTap: true,
    });
    expect(view.status).toBe("Owners");
    // An owner-level card already says so in its "For owner or co-owner" line.
    expect(blocksOf(avalonAskView(card(payment), rhea, toOwners)).status).toBeNull();
    expect(view.show[1]).toEqual({
      kind: "table",
      rows: [{ label: "Received", value: "25,000", was: "20,000" }],
    });

    // Unmarked, the only answer is the main one, and of several none is.
    const unmarked = {
      ...payment,
      buttons: payment.buttons.map(({ main: _main, ...button }) => button),
    };
    expect(blocksOf(avalonAskView(card(unmarked), rhea, to("rhea"))).buttons[0]?.id).toBe(
      "not-now",
    );
    // A host marks the first of several answers, which recommends nothing.
    const days = ["Monday", "Wednesday"].map((label, index) => ({
      id: label,
      label,
      does: "answer",
      ...(index === 0 ? { main: true } : {}),
    }));
    const level = blocksOf(avalonAskView(card({ ...payment, buttons: days }), rhea, to("rhea")));
    expect(level.buttons.map((button) => button.main)).toEqual([false, false]);
  });

  it("offers a personal ask to its person only, and an owner-level ask to any owner or co-owner", () => {
    const zoyas = blocksOf(avalonAskView(card(payment), zoya, to("zoya")));
    expect(zoyas.mayTap).toBe(true);
    // A protected button is the owner's or co-owner's own tap, even on their own card.
    expect(zoyas.buttons.map((button) => button.mayTap)).toEqual([false, true]);
    expect(avalonAskView(card(payment), meera, to("zoya")).mayTap).toBe(false);
    expect(avalonAskView(card(payment), rhea, to("zoya")).mayTap).toBe(false);

    expect(avalonAskView(card(payment), meera, toOwners).mayTap).toBe(true);
    expect(avalonAskView(card(payment), rhea, toOwners).mayTap).toBe(true);
    expect(avalonAskView(card(payment), zoya, toOwners).mayTap).toBe(false);

    const answered = card(payment, {
      answer: {
        optionId: "record",
        personId: "meera",
        via: "tap",
        emoji: null,
        answeredAt: "2026-11-30T08:00:00.000Z",
      },
      decidedBy: { personId: "meera", name: "Meera" },
    } as Partial<AvalonChoiceCardState>);
    expect(avalonAskView(answered, rhea, toOwners)).toMatchObject({
      mayTap: false,
      addressedTo: { kind: "owner_level" },
      answeredBy: { personId: "meera", name: "Meera" },
    });
  });

  it("an answer given elsewhere says who is told; the asking chat's line says only how it ended", () => {
    const answered = card(payment, {
      answer: {
        optionId: "record",
        personId: "zoya",
        via: "tap",
        emoji: null,
        answeredAt: "2026-11-30T08:00:00.000Z",
      },
      decidedBy: { personId: "zoya", name: "Zoya" },
      toldTo: "Dispatch",
    } as Partial<AvalonChoiceCardState>);
    expect(avalonAskView(answered, zoya, to("zoya")).told).toBe("Dispatch is told you answered.");
    expect(avalonAskView(answered, rhea, to("zoya")).told).toBe("Dispatch is told Zoya answered.");
    expect(avalonAskView(card(payment), zoya, to("zoya")).told).toBeNull();

    const line = (ended?: { ending: string; at: string; stale?: true }) =>
      ({
        askRef: { askId: "ASK-3", personId: "zoya", ...(ended === undefined ? {} : { ended }) },
      }) as Parameters<typeof avalonAskRefStatus>[0];
    expect(avalonAskRefStatus(line())).toBeNull();
    expect(avalonAskRefStatus({})).toBeNull();
    // A tap that found its record changed reads apart from a card no longer needed.
    expect(avalonAskRefStatus(line({ ending: "moot", at: "2026-11-30T08:00:00.000Z" }))).toBe(
      "No longer needed",
    );
    expect(
      avalonAskRefStatus(line({ ending: "moot", at: "2026-11-30T08:00:00.000Z", stale: true })),
    ).toBe("Nothing was done");
    expect(avalonAskRefStatus(line({ ending: "answered", at: "2026-11-30T08:00:00.000Z" }))).toBe(
      "Answered",
    );
    expect(avalonAskRefStatus(line({ ending: "withdrawn", at: "2026-11-30T08:00:00.000Z" }))).toBe(
      "Withdrawn",
    );
    expect(avalonAskRefStatus(line({ ending: "replaced", at: "2026-11-30T08:00:00.000Z" }))).toBe(
      "Replaced by a newer question",
    );
    expect(avalonAskRefStatus(line({ ending: "expired", at: "2026-12-09T23:00:00.000Z" }))).toMatch(
      /^No answer by .*(9.*Dec|Dec.*9)/,
    );
  });

  it("an ended card keeps what was asked and says what was answered, and by whom", () => {
    const tapped = card(payment, {
      answer: {
        optionId: "record",
        personId: "meera",
        via: "tap",
        emoji: null,
        answeredAt: "2026-11-30T08:00:00.000Z",
      },
      decidedBy: { personId: "meera", name: "Meera" },
      outcome: { title: "Answered", text: "Record it" },
    } as Partial<AvalonChoiceCardState>);
    const chose = (viewer: AvalonAskViewer) =>
      avalonAskEnded(blocksOf(avalonAskView(tapped, viewer, toOwners)), viewer.personId, {
        answer: { label: "Record it", personId: "meera" as AvalonPersonId },
        outcome: { text: "Record it" },
        closedLine: "Expired",
      });
    expect(chose(rhea)).toEqual({
      question: "Record Juniper Cold Chain's payment?",
      outcome: "Meera chose “Record it”.",
    });
    expect(chose(meera).outcome).toBe("You chose “Record it”.");

    // A plan's own outcome says it all; words are the person's own, as Avalon took them.
    const ran = avalonAskEnded(blocksOf(avalonAskView(tapped, rhea, toOwners)), rhea.personId, {
      answer: { label: "Record it", personId: "meera" as AvalonPersonId },
      outcome: { text: "Recorded 25,000 against INV-7." },
      closedLine: "Expired",
    });
    expect(ran.outcome).toBe("Recorded 25,000 against INV-7.");
    const words = card(payment, {
      decidedBy: { personId: "rhea", name: "Rhea" },
      answerWords: "Friday works, after the audit.",
      outcome: { title: "Answered", text: "Replied in words" },
    } as Partial<AvalonChoiceCardState>);
    expect(
      avalonAskEnded(blocksOf(avalonAskView(words, zoya, to("rhea"))), zoya.personId, {
        answer: null,
        outcome: null,
        closedLine: "Replied in words",
      }).outcome,
    ).toBe("Rhea replied: “Friday works, after the audit.”");

    // Dismiss and a filled-in submit say what the person did, never the button's id or label.
    const by = (optionId: string, more: Partial<AvalonChoiceCardState> = {}) =>
      card(payment, {
        answer: {
          optionId,
          personId: "rhea",
          via: "tap",
          emoji: null,
          answeredAt: "2026-11-30T08:00:00.000Z",
        },
        decidedBy: { personId: "rhea", name: "Rhea" },
        ...more,
      } as Partial<AvalonChoiceCardState>);
    const said = (state: AvalonChoiceCardState, label: string, viewer: AvalonAskViewer) =>
      avalonAskEnded(blocksOf(avalonAskView(state, viewer, to("rhea"))), viewer.personId, {
        answer: { label, personId: "rhea" as AvalonPersonId },
        outcome: { text: state.outcome?.text ?? label },
        closedLine: "Expired",
      }).outcome;
    const dismissed = by(AVALON_CHOICE_DISMISS_ACTION, {
      outcome: { title: "Answered", text: "Dismissed" },
    });
    expect(said(dismissed, AVALON_CHOICE_DISMISS_ACTION, rhea)).toBe("You dismissed this.");
    expect(said(dismissed, AVALON_CHOICE_DISMISS_ACTION, zoya)).toBe("Rhea dismissed this.");
    const filled = by("record", {
      answerWords: "Monday, 9 Dec",
      outcome: { title: "Answered", text: "Record it" },
    });
    expect(said(filled, "Record it", rhea)).toBe("You answered: “Monday, 9 Dec”");
    expect(said(filled, "Record it", zoya)).toBe("Rhea answered: “Monday, 9 Dec”");
    expect(
      avalonAskEnded(blocksOf(avalonAskView(card(payment), rhea, to("rhea"))), rhea.personId, {
        answer: null,
        outcome: null,
        closedLine: "Withdrawn by Finance.",
      }),
    ).toEqual({
      question: "Record Juniper Cold Chain's payment?",
      outcome: "Withdrawn by Finance.",
    });
  });

  it("a button whose blocks leave out its sealed line shows the option's line before the tap", () => {
    const view = avalonAskView(
      card(
        {
          v: 1,
          show: [],
          ask: [],
          buttons: [
            { id: "undo", label: "Undo", does: "answer" },
            { id: "keep", label: "Keep it", does: "answer" },
          ],
        },
        {
          options: [
            {
              optionId: "undo",
              label: "Undo",
              action: { line: "Undo BNK-4's repayment to Meera" },
            },
            { optionId: "keep", label: "Keep it" },
          ],
        },
      ),
      meera,
      toOwners,
    );
    if (view.kind !== "blocks") throw new Error("expected blocks");
    expect(view.buttons.find((button) => button.id === "undo")?.line).toBe(
      "Undo BNK-4's repayment to Meera",
    );
    expect(view.buttons.find((button) => button.id === "keep")?.line).toBeNull();
  });

  it("a malformed or future blocks value draws the legacy question and options", () => {
    for (const blocks of [
      undefined,
      { v: 1, show: "not a list", ask: [], buttons: [] },
      { ...payment, buttons: [] },
      { ...payment, v: 2 },
      "blocks",
    ]) {
      expect(avalonAskView(card(blocks), rhea, to("rhea")).kind).toBe("legacy");
    }
  });

  it("an unknown block draws its fallback line", () => {
    const view = blocksOf(
      avalonAskView(
        card({
          ...payment,
          show: [{ type: "chart", fallback: "Received 25,000 of 40,000" }],
          ask: [{ type: "signature", fallback: "Sign in the Avalon Flow app on your phone" }],
        }),
        rhea,
        to("rhea"),
      ),
    );
    expect(view.show).toEqual([{ kind: "fallback", text: "Received 25,000 of 40,000" }]);
    expect(view.ask).toEqual([
      { kind: "fallback", text: "Sign in the Avalon Flow app on your phone" },
    ]);
  });

  it("a fill ask submits the typed values; an untouched field submits the host's suggestion", () => {
    const fill = {
      v: 1,
      show: [],
      ask: [
        {
          type: "value",
          id: "gstin",
          label: "GSTIN",
          value: "29ABCDE1234F1Z5",
          fallback: "GSTIN: 29ABCDE1234F1Z5",
        },
        { type: "value", id: "pan", label: "PAN", fallback: "PAN" },
        { type: "value", id: "city", label: "City", fallback: "City" },
        { type: "words", id: "note", label: "Anything else", fallback: "Anything else" },
      ],
      buttons: [
        { id: "save", label: "Save these", does: "submit" },
        { id: "later", label: "Not now", does: "answer" },
      ],
    };
    const view = blocksOf(avalonAskView(card(fill), zoya, to("zoya")));
    const [save, later] = view.buttons;
    if (save === undefined || later === undefined) throw new Error("expected two buttons");
    expect(save.main).toBe(true);
    const target = { widgetId: "widget-1", revision: 3 } as Pick<
      AvalonWidget,
      "widgetId" | "revision"
    >;
    expect(
      avalonAskTapInput(target, view, save, { pan: "ABCDE1234F", note: "  " }, "tap-1"),
    ).toEqual({
      widgetId: "widget-1",
      revision: 3,
      actionId: "submit",
      value: { button: "save", values: { gstin: "29ABCDE1234F1Z5", pan: "ABCDE1234F" } },
      clientActionId: "tap-1",
    });
    expect(avalonAskTapInput(target, view, later, {}, "tap-2")).toMatchObject({
      actionId: "choose",
      value: "later",
    });
  });
});

describe("whether a card's chat is someone's own", () => {
  it("is unknown until the chat is read, so the card shows neither form", () => {
    expect(avalonChatDirect(undefined)).toBeUndefined();
    expect(avalonChatDirect(null)).toBeUndefined();
    expect(avalonChatDirect({ kind: "direct" })).toBe(true);
    expect(avalonChatDirect({ kind: "team_group", teamId: "people:p1:p2" })).toBe(true);
    expect(avalonChatDirect({ kind: "team_group", teamId: "team-1" })).toBe(false);
    expect(avalonChatDirect({ kind: "team_group" })).toBe(false);
  });
});

describe("an ask line in a group chat", () => {
  const line = { askRef: { askId: "ask-14", personId: "zoya" } } as Parameters<
    typeof avalonAskInPlace
  >[0];
  const widget = (revision: number, closedAt: string | null = null) =>
    ({
      widgetId: "widget-14",
      type: "choice",
      revision,
      closedAt,
      awaiting: ["zoya"],
      state: card(payment),
    }) as unknown as AvalonWidget;
  const found = (revision: number) =>
    ({ askId: "ask-14", chatId: "zoya-finance", widget: widget(revision) }) as AvalonAsksGetResult;

  it.effect(
    "an askRef line is a line for Arjun and a card for Zoya; a not_found read is a line",
    () =>
      Effect.gen(function* () {
        expect(avalonAskInPlace(line, arjun)).toEqual({ kind: "line" });
        expect(avalonAskInPlace({}, zoya)).toEqual({ kind: "line" });
        expect(avalonAskInPlace(line, zoya)).toEqual({ kind: "card", askId: "ask-14" });
        // An owner-level ask's personId is its home, not a reader: it is read from Home.
        const owners = { askRef: { ...line.askRef, ownerLevel: true } } as typeof line;
        expect(avalonAskInPlace(owners, zoya)).toEqual({ kind: "line" });

        expect(yield* readAvalonAskInPlace(Effect.succeed(found(1)))).toEqual({
          kind: "card",
          ask: found(1),
        });
        const failing = (reason: "not_found" | "unavailable") =>
          readAvalonAskInPlace(Effect.fail(new AvalonChatError({ reason, message: "Not now." })));
        expect(yield* failing("not_found")).toEqual({ kind: "line" });
        expect((yield* Effect.flip(failing("unavailable"))).reason).toBe("unavailable");

        expect(avalonAskWidgetView(widget(1), zoya)?.kind).toBe("blocks");
        // The host's addressee wins over whom the card awaits.
        const toOwnerLevel = {
          ...widget(1),
          state: card(payment, { addressedTo: { kind: "owner_level" } }),
        } as AvalonWidget;
        expect(avalonAskWidgetView(toOwnerLevel, meera)).toMatchObject({
          addressedTo: { kind: "owner_level" },
          mayTap: true,
        });
        expect(avalonAskWidgetView(toOwnerLevel, zoya)?.mayTap).toBe(false);
      }),
  );
});

describe("avalonAskWordsTooLong", () => {
  it("says nothing of ordinary words and says so past a message's wire bound", () => {
    expect(avalonAskWordsTooLong("Keep the west bay free. ".repeat(2000))).toBeNull();
    expect(avalonAskWordsTooLong("x".repeat(1_000_001))).toMatch(/^Too long to send: /);
  });
});

it("an ask's answer sent again keeps its id, and changed words are a new answer", async () => {
  const registry = AtomRegistry.make();
  const view = blocksOf(
    avalonAskView(
      card({
        v: 1,
        show: [],
        ask: [{ type: "words", id: "words", label: "Reply", fallback: "Reply" }],
        buttons: [{ id: "send", label: "Send", does: "submit", main: true }],
      }),
      rhea,
      to("rhea"),
    ),
  );
  const sent: Array<{ readonly id: string; readonly value: unknown }> = [];
  let made = 0;
  let lost = true;
  const send = (row: string) => {
    const filled = registry.get(avalonAskAnswerAtom(row)).filled;
    return avalonAskSend(registry, row, filled, {
      newId: () => `try-${++made}`,
      post: async (input) => {
        sent.push({ id: input.clientActionId, value: input.value });
        return lost ? { ok: false, cause: new Error("connection lost") } : { ok: true };
      },
    })({ widgetId: "choice:a1" as never, revision: 1, view, button: view.buttons[0]! }, "send");
  };
  const words = (text: string) => ({ button: "send", words: text });

  fillAvalonAsk(registry, "a", "words", "Friday");
  expect((await send("a")).status).toBe("failed");
  expect((await send("a")).status).toBe("failed");
  fillAvalonAsk(registry, "a", "words", "Monday");
  lost = false;
  expect((await send("a")).status).toBe("sent");
  expect(sent).toEqual([
    { id: "try-1", value: words("Friday") },
    { id: "try-1", value: words("Friday") },
    { id: "try-2", value: words("Monday") },
  ]);
  expect(registry.get(avalonAskAnswerAtom("b")).filled).toEqual({});
  clearAvalonAsk(registry, "a");
  expect(registry.get(avalonAskAnswerAtom("a")).filled).toEqual({});
  registry.dispose();
});

/** A row on Home as the host sends it: the card's question, and its first three lines. */
const rowOf = (widget: AvalonWidget) => {
  const state = widget.state as { question: string; detail: string | null };
  return {
    askId: "ask-1",
    question: state.question,
    excerpt: (state.detail ?? "").split("\n").filter(Boolean).slice(0, 3).join("\n"),
  } as never;
};

it("answers stand on Home only when the row says all the card does", () => {
  const bar = (
    state: Record<string, unknown>,
    row: Record<string, unknown> = {},
    show: ReadonlyArray<unknown> = [],
  ) => {
    const buttons = ["Go ahead", "No"].map((label, at) => ({
      id: `option-${at + 1}`,
      label,
      does: "answer",
    }));
    const widget = {
      type: "choice",
      closedAt: null,
      awaiting: [],
      state: card(
        { v: 1, show, ask: [], buttons },
        {
          addressedTo: { kind: "owner_level" },
          options: buttons.map(({ id, label }, at) => ({
            optionId: id,
            label,
            kind: at === 0 ? "yes" : "no",
          })),
          ...state,
        },
      ),
    } as unknown as AvalonWidget;
    return avalonHomeAskBar(widget, avalonAskWidgetView(widget, rhea)!, rhea.personId, {
      ...(rowOf(widget) as object),
      ...row,
    } as never);
  };
  const plan = "Design: Zoya\nBuild: Arjun\nLaunch: Dev";
  expect(bar({ detail: plan })).not.toBeNull();
  // A fourth line, a cut one, words the card changed since, or a fact only the card has.
  expect(bar({ detail: `${plan}\nPay Lumen ₹4,00,000` })).toBeNull();
  expect(bar({ detail: plan }, { excerpt: "Design: Zoya\nBuild: Ar…" })).toBeNull();
  expect(bar({ detail: plan }, { question: "Another question?" })).toBeNull();
  expect(
    bar({ detail: null }, {}, [
      { type: "table", rows: [{ label: "Amount", value: "₹25,000" }], fallback: "₹25,000" },
    ]),
  ).toBeNull();
  // A question too long for a row, or a card only its chat holds.
  expect(bar({ question: `${"Long ".repeat(80)}?`, detail: null })).toBeNull();
  expect(bar({ detail: plan }, { askId: undefined })).toBeNull();
});

it("answers for access stand on Home only with all they give beside them", () => {
  const bar = (yes: ReadonlyArray<{ readonly label: string; readonly line?: string }>) => {
    const buttons = [...yes, { label: "No" }].map((one, at) => ({
      id: `option-${at + 1}`,
      does: { action: "space.open" },
      protected: true,
      ...one,
    }));
    const widget = {
      type: "choice",
      closedAt: null,
      awaiting: [],
      state: card(
        { v: 1, show: [], ask: [], buttons },
        {
          addressedTo: { kind: "owner_level" },
          options: buttons.map(({ id, label }, at) => ({
            optionId: id,
            label,
            kind: at < yes.length ? "yes" : "no",
          })),
        },
      ),
    } as unknown as AvalonWidget;
    return avalonHomeAskBar(
      widget,
      avalonAskWidgetView(widget, rhea)!,
      rhea.personId,
      rowOf(widget),
    );
  };
  expect(bar([{ label: "Let them in", line: "Sees all deals, with amounts." }])).toMatchObject({
    lines: ["Sees all deals, with amounts."],
  });
  // Two roles, or one too long for its button: the whole card says it, so that is where it is tapped.
  expect(bar([{ label: "As Project lead" }, { label: "As Bookkeeper" }])).toBeNull();
  expect(bar([{ label: "Let them in" }])).toBeNull();
});
