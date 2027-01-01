// oxlint-disable effecttsgo/global-date -- Fixtures build ISO times relative to a fixed clock.
import type { AvalonMessage, AvalonWidget } from "@t3tools/contracts/avalonChat";
import { describe, expect, it } from "vite-plus/test";

import { avalonGroupCardRows, avalonMailedPapers } from "./avalonCardGroups.ts";
import { avalonSettledRunLine } from "./avalonChoicePresentation.ts";
import {
  buildAvalonFeedRows,
  type AvalonFeedRow,
  type AvalonFeedViewer,
} from "./avalonChatFeed.ts";

const viewer: AvalonFeedViewer = {
  personId: "rhea" as never,
  agentNames: new Map([
    ["chief", "Chief of staff"],
    ["finance", "Finance"],
  ]),
};

const AT = Date.parse("2026-11-20T09:00:00.000Z");
let seq = 0;
const message = (
  widgetId: string | null,
  overrides: { readonly agent?: string; readonly body?: string; readonly human?: boolean } = {},
): AvalonMessage => {
  seq += 1;
  return {
    orgId: "org",
    chatId: "chat",
    messageId: `m${seq}`,
    seq,
    author: overrides.human
      ? { _tag: "human", personId: "rhea", memberId: "member-rhea" }
      : {
          _tag: "agent",
          agentId: overrides.agent ?? "chief",
          ownerPersonId: "rhea",
          threadId: "thread-chief",
          memberId: `member-${overrides.agent ?? "chief"}`,
        },
    authorRole: overrides.human ? "owner" : "member",
    kind: "text",
    intent: "answer",
    body: overrides.body ?? "",
    mentions: [],
    replyTo: null,
    widgetId,
    floorRunId: null,
    status: "posted",
    createdAt: new Date(AT + seq * 1000).toISOString(),
    editedAt: null,
  } as unknown as AvalonMessage;
};

const widget = (widgetId: string, type: string, state: unknown): AvalonWidget =>
  ({
    orgId: "org",
    chatId: "chat",
    widgetId,
    messageId: "m",
    widgetClass: "native",
    type,
    revision: 1,
    state,
    source: null,
    feed: null,
    awaiting: [],
    pinnedAt: null,
    closedAt: null,
    updatedAt: "2026-11-20T09:00:00.000Z",
  }) as unknown as AvalonWidget;

const task = (id: string, status = "working") =>
  widget(`task:${id}`, "task", {
    taskId: id,
    environmentId: "env-home",
    threadId: `thread-${id}`,
    remoteEnvironmentId: null,
    title: `Draft the ${id} invoice`,
    model: null,
    status,
    pullRequests: [],
    lastError: status === "failed" ? "The ledger was locked." : null,
    updatedAt: "2026-11-20T09:00:00.000Z",
  });

const question = (id: string, answered: boolean) =>
  widget(`choice:${id}`, "choice", {
    question: "Start both invoice drafts now?",
    detail: null,
    options: [
      { optionId: "both", label: "Start both", kind: "yes" },
      { optionId: "later", label: "Later", kind: "no" },
    ],
    answer: answered
      ? {
          optionId: "both",
          personId: "rhea",
          via: "tap",
          emoji: null,
          answeredAt: "2026-11-20T09:01:00.000Z",
        }
      : null,
  });

type Step =
  | { readonly card: AvalonWidget; readonly agent?: string; readonly body?: string }
  | { readonly text: string; readonly human?: boolean };

/** Builds the feed, groups it, and names each row: `Q+T+T` for a group, `msg`, `card`. */
function shape(steps: ReadonlyArray<Step>, reacted: ReadonlyArray<number> = []) {
  const widgets = new Map<string, AvalonWidget>();
  const messages = steps.map((step) => {
    if ("text" in step) return message(null, { body: step.text, human: step.human === true });
    widgets.set(step.card.widgetId, step.card);
    return message(step.card.widgetId, {
      ...(step.agent === undefined ? {} : { agent: step.agent }),
      ...(step.body === undefined ? {} : { body: step.body }),
    });
  });
  const rows = buildAvalonFeedRows(messages, viewer, new Date(AT)).filter(
    (row) => row.type !== "day",
  );
  const reactedIds = new Set(reacted.map((index) => messages[index]!.messageId));
  const grouped = avalonGroupCardRows(rows, widgets, reactedIds);
  return {
    rows,
    widgets,
    grouped,
    names: grouped.map((row) =>
      row.type === "cards"
        ? [
            row.question === null ? [] : ["Q"],
            row.cards.map((card) =>
              widgets.get(card.message.widgetId!)?.type === "task" ? "T" : "A",
            ),
          ]
            .flat()
            .join("+")
        : row.type === "message" && row.message.widgetId !== null
          ? "card"
          : "msg",
    ),
  };
}

describe("avalonGroupCardRows", () => {
  it.each<[string, ReadonlyArray<Step>, ReadonlyArray<string>]>([
    [
      "an answered question and the two tasks it started",
      [{ card: question("a", true) }, { card: task("a") }, { card: task("b") }],
      ["Q+T+T"],
    ],
    [
      "a question asked on the agent's own reply, whose words stay above the card",
      [
        { card: question("a", true), body: "Both drafts are ready to start." },
        { card: task("a") },
        { card: task("b") },
      ],
      ["Q+T+T"],
    ],
    [
      "a task card with words of its own, which leads its own card",
      [{ card: task("a") }, { card: task("b"), body: "This one needs the ledger." }],
      ["T", "T"],
    ],
    ["tasks alone", [{ card: task("a") }, { card: task("b") }], ["T+T"]],
    ["one task", [{ card: task("a") }], ["T"]],
    [
      "a question still waiting, which stays as it is",
      [{ card: question("a", false) }, { card: task("a") }],
      ["card", "T"],
    ],
    [
      "an answered question with nothing after it",
      [{ card: question("a", true) }, { text: "Thanks", human: true }],
      ["card", "msg"],
    ],
    [
      "cards answered one after another",
      [{ card: question("a", true) }, { card: question("b", true) }, { card: question("c", true) }],
      ["A+A+A"],
    ],
    [
      "answered cards up to one still waiting",
      [
        { card: question("a", true) },
        { card: question("b", true) },
        { card: question("c", false) },
      ],
      ["A+A", "card"],
    ],
    [
      "answered cards, the last of which started a task",
      [
        { card: question("a", true) },
        { card: question("b", true) },
        { card: question("c", true) },
        { card: task("c") },
      ],
      ["A+A", "Q+T"],
    ],
    [
      "a message in between",
      [
        { card: question("a", true) },
        { card: task("a") },
        { text: "Starting the second one too." },
        { card: task("b") },
      ],
      ["Q+T", "msg", "T"],
    ],
    [
      "two agents",
      [{ card: question("a", true) }, { card: task("a", "done"), agent: "finance" }],
      ["card", "T"],
    ],
    [
      "a failed task among others",
      [
        { card: task("a", "failed") },
        { card: task("b", "done") },
        { card: task("c", "cancelled") },
      ],
      ["T+T+T"],
    ],
  ])("groups %s", (_name, steps, names) => {
    expect(shape(steps).names).toEqual(names);
  });

  it("keeps a card with reactions where its reactions show: only leading a group", () => {
    const steps: ReadonlyArray<Step> = [{ card: task("a") }, { card: task("b") }];
    expect(shape(steps, [0]).names).toEqual(["T+T"]);
    expect(shape(steps, [1]).names).toEqual(["T", "T"]);
  });

  it("says how many cards are done and what each was", () => {
    const paid = (id: string, title: string) => {
      const card = question(id, true);
      return {
        ...card,
        state: { ...(card.state as object), outcome: { title, text: `${title}.` } },
      };
    };
    const cards = [paid("a", "Marked paid: Rent, ₹900"), paid("b", "Marked paid: Desk, ₹400")];
    expect(avalonSettledRunLine(cards as ReadonlyArray<AvalonWidget>)).toEqual({
      tone: "done",
      status: "2 done",
      summary: "Marked paid: Rent, ₹900 · Desk, ₹400",
    });
  });

  it("names the questions of plain answers, not the answers", () => {
    const answered = (id: string, asked: string) => {
      const card = question(id, true);
      const state = card.state as {
        options: ReadonlyArray<{ optionId: string; label: string }>;
        answer: { optionId: string };
      };
      const text = state.options.find((one) => one.optionId === state.answer.optionId)!.label;
      return {
        ...card,
        state: { ...state, question: asked, outcome: { title: "Answered", text } },
      };
    };
    const cards = [answered("a", "Move the launch?"), answered("b", "Remind Anita?")];
    expect(avalonSettledRunLine(cards as ReadonlyArray<AvalonWidget>)?.summary).toBe(
      "Move the launch? · Remind Anita?",
    );
  });

  it("keeps the group's identity when a task changes state, so only that row redraws", () => {
    const first = shape([{ card: question("a", true) }, { card: task("a") }, { card: task("b") }]);
    const widgets = new Map(first.widgets);
    const done = task("b", "done");
    widgets.set(done.widgetId, done);
    const again = avalonGroupCardRows(first.rows as ReadonlyArray<AvalonFeedRow>, widgets);
    expect(again).toHaveLength(1);
    expect(again[0]).toBe(first.grouped[0]);
  });

  it("drops a receipt that only repeats the card over it", () => {
    const wake = { sourceWakeupId: "wake" };
    const doc = { ...message("doc"), ...wake } as AvalonMessage;
    const kinds = (keys: ReadonlyArray<string>) => {
      const turnChanges = { count: keys.length, more: 0, items: keys.map((key) => ({ key })) };
      const words = { ...message(null, { body: "Wrote it." }), ...wake, turnChanges };
      const feed = buildAvalonFeedRows(
        [doc, words as unknown as AvalonMessage],
        viewer,
        new Date(AT),
      );
      const rows = avalonGroupCardRows(
        feed,
        new Map([["doc", widget("doc", "doc", { key: "D-1" })]]),
      );
      return rows.map((row) => row.type).filter((type) => type !== "day");
    };
    expect(kinds(["D-1", "D-1"])).toEqual(["message", "message"]);
    expect(kinds(["D-1", "D-2"])).toEqual(["message", "message", "footer"]);
  });
});

describe("a file made and mailed in one turn", () => {
  const paper = (id: string, sha256 = "d".repeat(64)) =>
    widget(`doc:${id}`, "doc", {
      recordId: `rec_${id}`,
      key: "D-11",
      title: "Deposit note",
      version: 1,
      change: {
        at: "2026-11-20T09:00:00.000Z",
        by: { _tag: "agent", agentId: "finance" },
        kind: "created",
        summary: "Generated report",
      },
      previousVersion: null,
      file: {
        attachmentId: `att-${id}`,
        name: "Deposit note.pdf",
        mimeType: "application/pdf",
        bytes: 10_886,
        sha256,
        pages: 1,
        recipe: { name: "report", commit: "d4468e4" },
        inputsHash: "2137b34d",
        workerId: "rd-1",
        number: null,
        draft: false,
      },
    });
  const mail = (id: string, sha256: string, answered?: "yes" | "no") =>
    widget(`choice:${id}`, "choice", {
      question: "Send this email from Outlook?",
      detail: null,
      options: [
        { optionId: "yes", label: "Send", kind: "yes" },
        { optionId: "no", label: "Don't send", kind: "no" },
      ],
      answer:
        answered === undefined
          ? null
          : {
              optionId: answered,
              personId: "rhea",
              via: "tap",
              emoji: null,
              answeredAt: "2026-11-20T09:01:00.000Z",
            },
      send: {
        service: "Outlook",
        action: "email",
        from: "hello@ambermill.example",
        account: "hello@ambermill.example",
        to: ["anita@orbitdental.example"],
        cc: [],
        subject: "Your deposit",
        body: "The note is attached.",
        attachments: [{ name: "Deposit note.pdf", label: null, bytes: 10_886, sha256 }],
        outcome: null,
      },
    });
  const inside = (
    card: AvalonWidget,
    between: ReadonlyArray<AvalonMessage> = [],
    options: Parameters<typeof message>[1] = {},
  ) => {
    const doc = paper("a");
    const widgets = new Map([doc, card].map((one) => [one.widgetId, one] as const));
    const made = message(doc.widgetId, { agent: "finance", ...options });
    const asked = message(card.widgetId, { agent: "finance" });
    const found = avalonMailedPapers([made, ...between, asked], widgets);
    expect(found.papers.get(card.widgetId)?.length ?? 0).toBe(found.inside.size);
    return found.inside.get(made.messageId) === asked.messageId;
  };

  it("is opened from the mail's card, and keeps its own card wherever that would lose it", () => {
    expect(inside(mail("a", "d".repeat(64)))).toBe(true);
    expect(inside(mail("a", "d".repeat(64), "yes"))).toBe(true);
    // Not sent after all, another version of that name and size, words of its own, or an earlier turn's.
    expect(inside(mail("a", "d".repeat(64), "no"))).toBe(false);
    expect(inside(mail("a", "e".repeat(64)))).toBe(false);
    expect(inside(mail("a", "d".repeat(64)), [], { body: "Here is the note." })).toBe(false);
    expect(inside(mail("a", "d".repeat(64)), [message(null, { human: true })])).toBe(false);
  });

  it("opens the version that goes when an earlier one has the same name and size", () => {
    const [old, sent, card] = [paper("a", "a".repeat(64)), paper("b"), mail("c", "d".repeat(64))];
    const widgets = new Map([old, sent, card].map((one) => [one.widgetId, one] as const));
    const found = avalonMailedPapers(
      [old, sent, card].map((one) => message(one.widgetId, { agent: "finance" })),
      widgets,
    );
    expect(found.papers.get(card.widgetId)?.map((one) => one.attachmentId)).toEqual(["att-b"]);
    expect(found.inside.size).toBe(1);
  });
});
