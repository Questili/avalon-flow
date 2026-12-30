import {
  AvalonTaskCardState,
  type AvalonMessage,
  type AvalonWidget,
} from "@t3tools/contracts/avalonChat";
import type { AvalonDocFile } from "@t3tools/contracts/avalonDocs";
import * as Schema from "effect/Schema";

import { deferredFooter, type AvalonFeedRow } from "./avalonChatFeed.ts";
import { avalonChoiceCardView, avalonSettledTone } from "./avalonChoicePresentation.ts";
import { avalonDocCardView } from "./avalonDocs.ts";

type MessageRow = Extract<AvalonFeedRow, { readonly type: "message" }>;

/**
 * Cards that read as one: an answered question and the tasks its answer started, tasks posted one
 * after another, or cards answered one after another. `key` is the first card's row key; `head` is
 * that row's own.
 */
export interface AvalonCardGroupRow {
  readonly type: "cards";
  readonly key: string;
  readonly first: MessageRow;
  readonly question: MessageRow | null;
  /** The tasks, or the answered cards. */
  readonly cards: ReadonlyArray<MessageRow>;
}

const isTaskState = Schema.is(AvalonTaskCardState);

const isCardAlone = (message: AvalonMessage) =>
  message.body.trim() === "" &&
  message.editedAt === null &&
  (message.attachments ?? []).length === 0 &&
  (message.refs ?? []).length === 0 &&
  (message.turnChanges?.count ?? 0) === 0;

/**
 * An agent's card. The group's first row is drawn whole, its words above the card; a card that
 * joins it must have nothing else on its row (words, files, refs, an edit, a receipt) to lose.
 */
function agentCard(row: AvalonFeedRow, widgets: ReadonlyMap<string, AvalonWidget>, joins: boolean) {
  if (row.type !== "message" || row.own) return null;
  const { message } = row;
  if (message.author._tag !== "agent" || message.status !== "posted" || message.widgetId === null)
    return null;
  if (joins && !isCardAlone(message)) return null;
  const widget = widgets.get(message.widgetId);
  return widget === undefined || widget.widgetClass !== "native" ? null : { row, widget };
}

const agentOf = (row: MessageRow) =>
  row.message.author._tag === "agent" ? row.message.author.agentId : null;

const isTask = (widget: AvalonWidget) => widget.type === "task" && isTaskState(widget.state);

// An answered plain question; a mail or a picture keeps its own card.
function answeredQuestion(widget: AvalonWidget) {
  if (widget.type !== "choice") return false;
  const view = avalonChoiceCardView(widget);
  return (
    view !== null &&
    (view.answer !== null || view.outcome !== null) &&
    view.send === null &&
    view.image === null
  );
}

const groups = new WeakMap<MessageRow, AvalonCardGroupRow>();

function groupRow(question: MessageRow | null, cards: ReadonlyArray<MessageRow>) {
  const first = question ?? cards[0]!;
  const held = groups.get(first);
  if (
    held !== undefined &&
    held.question === question &&
    held.cards.length === cards.length &&
    held.cards.every((card, index) => card === cards[index])
  )
    return held;
  const row: AvalonCardGroupRow = {
    type: "cards",
    key: `cards:${first.key}`,
    first,
    question,
    cards,
  };
  groups.set(first, row);
  return row;
}

const isKeyed = Schema.is(Schema.Struct({ key: Schema.String }));

/** The turn changed one thing and the card over its receipt is that thing's. */
function cardSaysChange(
  { turnChanges }: AvalonMessage,
  card: AvalonFeedRow | undefined,
  widgets: ReadonlyMap<string, AvalonWidget>,
) {
  if (!turnChanges?.items.length || turnChanges.more > 0 || card?.type !== "message") return false;
  const state = widgets.get(card.message.widgetId ?? "")?.state;
  return isKeyed(state) && turnChanges.items.every((item) => item.key === state.key);
}

/** The cards from `at` on that one agent asked and that ended the same way, one after another. */
function settledRun(
  rows: ReadonlyArray<AvalonFeedRow>,
  at: number,
  widgets: ReadonlyMap<string, AvalonWidget>,
  reacted: ReadonlySet<string>,
): ReadonlyArray<MessageRow> {
  const run: Array<MessageRow> = [];
  let tone: ReturnType<typeof avalonSettledTone> = null;
  for (let index = at; index < rows.length; index += 1) {
    const card = agentCard(rows[index]!, widgets, run.length > 0);
    if (card === null) break;
    const view = avalonChoiceCardView(card.widget);
    const ended = view === null ? null : avalonSettledTone(view);
    if (ended === null) break;
    if (run.length > 0) {
      const isSame = ended === tone && agentOf(card.row) === agentOf(run[0]!);
      if (!isSame || reacted.has(card.row.message.messageId)) break;
    }
    // One whose answer started a task reads with that task.
    const next = index + 1 < rows.length ? agentCard(rows[index + 1]!, widgets, true) : null;
    if (next !== null && isTask(next.widget)) break;
    tone = ended;
    run.push(card.row);
  }
  return run;
}

/**
 * Feed rows with cards that belong together drawn as one, and no receipt under a card that says it. An answered question followed only by
 * task cards from the same agent becomes one card; so do consecutive task cards, and a lone task
 * card is a group of one. Cards answered the same way in a row fold together. `reacted` names messages with reactions: one of those never joins a
 * group it would not lead, so its reactions stay in sight. Unchanged groups keep their identity.
 */
export function avalonGroupCardRows(
  rows: ReadonlyArray<AvalonFeedRow>,
  widgets: ReadonlyMap<string, AvalonWidget>,
  reacted: ReadonlySet<string> = new Set(),
): ReadonlyArray<AvalonFeedRow | AvalonCardGroupRow> {
  const out: Array<AvalonFeedRow | AvalonCardGroupRow> = [];
  for (let index = 0; index < rows.length;) {
    const row = rows[index]!;
    if (row.type === "footer" && cardSaysChange(row.message, rows[index - 1], widgets)) {
      index += 1;
      continue;
    }
    const lead = agentCard(rows[index]!, widgets, false);
    const question = lead !== null && answeredQuestion(lead.widget) ? lead.row : null;
    const settled = lead === null ? [] : settledRun(rows, index, widgets, reacted);
    if (settled.length > 1) {
      out.push(groupRow(null, settled));
      index += settled.length;
      continue;
    }
    if (lead === null || (question === null && !isTask(lead.widget))) {
      out.push(
        row.type === "message" && cardSaysChange(row.message, row, widgets)
          ? deferredFooter(row).body
          : row,
      );
      index += 1;
      continue;
    }
    const agent = agentOf(lead.row);
    const tasks: Array<MessageRow> = question === null ? [lead.row] : [];
    let end = index + 1;
    while (end < rows.length) {
      const next = agentCard(rows[end]!, widgets, true);
      if (
        next === null ||
        !isTask(next.widget) ||
        agentOf(next.row) !== agent ||
        reacted.has(next.row.message.messageId)
      )
        break;
      tasks.push(next.row);
      end += 1;
    }
    if (tasks.length === 0) {
      out.push(rows[index]!);
      index += 1;
      continue;
    }
    out.push(groupRow(question, tasks));
    index = end;
  }
  return out;
}

/** What a mail that is still to go, going or gone attaches; null once it was turned down. */
function mailAttachments(widget: AvalonWidget) {
  if (widget.type !== "choice") return null;
  const view = avalonChoiceCardView(widget);
  if (view === null || view.send === null || view.dismissed !== null) return null;
  const { answer } = view;
  const isRefused =
    answer !== null && view.options.some((one) => one.id === answer.optionId && one.kind === "no");
  return isRefused ? null : view.send.attachments;
}

const heldPapers = new WeakMap<AvalonWidget, ReadonlyArray<AvalonDocFile>>();

/**
 * Files an agent made and mails in the same turn: the mail's card opens them, so their own cards
 * step aside (`inside`: each one's message, to the mail's). `papers` are a mail card's files by its
 * widget id; the array keeps its identity while the files are the same.
 */
export function avalonMailedPapers(
  messages: ReadonlyArray<AvalonMessage>,
  widgets: ReadonlyMap<string, AvalonWidget>,
  reacted: ReadonlySet<string> = new Set(),
) {
  const inside = new Map<string, string>();
  const papers = new Map<string, ReadonlyArray<AvalonDocFile>>();
  let made: Array<{ readonly message: AvalonMessage; readonly file: AvalonDocFile }> = [];
  for (const message of messages) {
    if (message.author._tag === "human") made = [];
    const widget = widgets.get(message.widgetId ?? "");
    const { author } = message;
    if (author._tag !== "agent" || message.status !== "posted" || widget === undefined) continue;
    if (widget.type === "doc") {
      const file = avalonDocCardView(widget)?.file ?? null;
      if (file !== null && isCardAlone(message) && !reacted.has(message.messageId))
        made.push({ message, file });
      continue;
    }
    const attached = made.length === 0 ? null : mailAttachments(widget);
    if (attached === null) continue;
    const mine = made.filter(
      ({ message: one, file }) =>
        one.author._tag === "agent" &&
        one.author.agentId === author.agentId &&
        attached.some(({ sha256 }) => sha256 === file.sha256),
    );
    if (mine.length === 0) continue;
    for (const one of mine) inside.set(one.message.messageId, message.messageId);
    const files = mine.map(({ file }) => file);
    const held = heldPapers.get(widget);
    const isSame =
      held?.length === files.length && held.every((one, at) => one.sha256 === files[at]!.sha256);
    if (!isSame) heldPapers.set(widget, files);
    papers.set(widget.widgetId, isSame ? held : files);
  }
  return { inside, papers };
}
