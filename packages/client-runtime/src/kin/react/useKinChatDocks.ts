// oxlint-disable effecttsgo/global-date -- A card's view reads the render clock the app passes in, outside an Effect runtime.
import type { KinMessage, KinPersonId, KinWidget } from "@t3tools/contracts";
import { msg, mSource, type M } from "gt-i18n";
import { useState } from "react";

import {
  KIN_CHOICE_INLINE_COPY,
  kinChoiceCardView,
  kinChoiceInlineDirty,
  kinChoiceInlineView,
  kinChoicePhase,
  type KinChoiceCardView,
  type KinChoiceInlineView,
  type KinSendEditDraft,
} from "../kinChoicePresentation.ts";

/** A send card (something leaving the company) docks as an approval; any other card as a question. */
export type KinDockKind = "approval" | "question";

export interface KinDockItem {
  readonly kind: KinDockKind;
  readonly widget: KinWidget;
  readonly view: KinChoiceCardView;
  readonly inline: KinChoiceInlineView;
}

/**
 * The cards in this chat waiting on the viewer that the bottom dock steps through: open choice
 * cards that ask them, oldest first by where their message sits in the chat. The dock never
 * blocks the chat; the cards stay in the feed too.
 */
export function kinChatDocks(input: {
  readonly widgets: Iterable<KinWidget>;
  readonly messages: ReadonlyArray<Pick<KinMessage, "messageId" | "seq">>;
  readonly viewerPersonId: KinPersonId | null;
  readonly nowMs: number;
  readonly resolve?: M;
}): ReadonlyArray<KinDockItem> {
  const { viewerPersonId } = input;
  if (viewerPersonId === null) return [];
  const seqOf = new Map(input.messages.map((message) => [message.messageId, message.seq]));
  const now = new Date(input.nowMs);
  const items: Array<KinDockItem & { readonly seq: number }> = [];
  for (const widget of input.widgets) {
    if (widget.type !== "choice" || widget.closedAt !== null) continue;
    if (!widget.awaiting.includes(viewerPersonId)) continue;
    const view = kinChoiceCardView(widget, now, input.resolve ?? mSource);
    if (view === null || kinChoicePhase(view, input.nowMs) !== "open") continue;
    items.push({
      kind: view.send === null ? "question" : "approval",
      widget,
      view,
      inline: kinChoiceInlineView(view),
      seq: seqOf.get(widget.messageId) ?? Number.MAX_SAFE_INTEGER,
    });
  }
  return items
    .sort(
      (a, b) =>
        a.seq - b.seq ||
        a.widget.updatedAt.localeCompare(b.widget.updatedAt) ||
        a.widget.widgetId.localeCompare(b.widget.widgetId),
    )
    .map(({ seq: _seq, ...item }) => item);
}

/** The dock's place in the queue: the card shown, its index, and "1 of 3" when more than one. */
export function kinDockPosition(
  items: ReadonlyArray<KinDockItem>,
  current: string | null,
  resolve: M = mSource,
): { readonly index: number; readonly item: KinDockItem | null; readonly label: string | null } {
  if (items.length === 0) return { index: -1, item: null, label: null };
  const found = current === null ? -1 : items.findIndex((one) => one.widget.widgetId === current);
  // An answered card leaves the queue: the dock moves on to the oldest still waiting.
  const index = Math.max(0, found);
  const position = index + 1;
  const count = items.length;
  return {
    index,
    item: items[index]!,
    label: count > 1 ? resolve(msg`${{ position }} of ${{ count }}`) : null,
  };
}

/**
 * The bottom dock for one chat: which waiting card shows, stepping through them, the mail words a
 * person changed in place (Confirm then reads "Confirm edits"), and the optional "Why?" a Decline
 * asks so the agent learns. Answering still goes through the card's own actions.
 */
export function useKinChatDocks(input: Parameters<typeof kinChatDocks>[0]) {
  const resolve = input.resolve ?? mSource;
  const items = kinChatDocks(input);
  const [current, setCurrent] = useState<string | null>(null);
  const [edits, setEdits] = useState<ReadonlyMap<string, KinSendEditDraft>>(new Map());
  const [why, setWhy] = useState<{ readonly widgetId: string; readonly text: string } | null>(null);
  const position = kinDockPosition(items, current, resolve);
  const { item, index } = position;
  const widgetId = item?.widget.widgetId ?? null;
  const original = item?.inline.content.editable ?? null;
  const draft = widgetId === null ? null : (edits.get(widgetId) ?? original);
  const dirty = kinChoiceInlineDirty(original, draft);
  const confirm = item?.inline.actions.confirm ?? null;
  const step = (by: number) => {
    const next = items[index + by];
    if (next !== undefined) setCurrent(next.widget.widgetId);
  };
  const clearFor = (id: string) => {
    setEdits((held) => {
      if (!held.has(id)) return held;
      const next = new Map(held);
      next.delete(id);
      return next;
    });
    setWhy((held) => (held?.widgetId === id ? null : held));
  };
  return {
    items,
    item,
    index,
    count: items.length,
    /** "2 of 3"; null with one card or none. */
    positionLabel: position.label,
    canPrevious: index > 0,
    canNext: index >= 0 && index < items.length - 1,
    previous: () => step(-1),
    next: () => step(1),
    show: (id: string) => setCurrent(id),
    /** The mail's words as the person has them now; null on a card without editable words. */
    draft,
    dirty,
    edit: (next: KinSendEditDraft) => {
      if (widgetId !== null) setEdits((held) => new Map(held).set(widgetId, next));
    },
    resetEdits: () => {
      if (widgetId !== null) clearFor(widgetId);
    },
    /** Confirm's label, which says when it sends the person's own words. */
    confirmLabel:
      confirm === null
        ? null
        : dirty
          ? resolve(KIN_CHOICE_INLINE_COPY.confirmEdits)
          : confirm.label,
    /** Decline asked "Why?" for this card; the text is the lesson, empty when skipped. */
    why: why !== null && why.widgetId === widgetId ? why.text : null,
    whyPrompt: resolve(KIN_CHOICE_INLINE_COPY.why),
    whyHint: resolve(KIN_CHOICE_INLINE_COPY.whyHint),
    askWhy: () => {
      if (widgetId !== null) setWhy({ widgetId, text: "" });
    },
    setWhy: (text: string) => {
      if (widgetId !== null) setWhy({ widgetId, text });
    },
    cancelWhy: () => setWhy(null),
    /** Call once the host took the answer: what this dock held for the card goes. */
    settled: clearFor,
  };
}

export type KinChatDocks = ReturnType<typeof useKinChatDocks>;
