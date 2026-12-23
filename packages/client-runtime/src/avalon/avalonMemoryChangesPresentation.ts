import { avalonFailureText } from "./avalonAnswers.ts";
import {
  AvalonChatError,
  AvalonMemoryChangeCard,
  type AvalonMemoryChangeKind,
  type AvalonMemoryUndoInput,
  type AvalonWidget,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { AVALON_SEND_FAILED_TEXT } from "./avalonDeferralPresentation.ts";

const decodeCard = Schema.decodeUnknownOption(AvalonMemoryChangeCard);
const isAvalonChatError = Schema.is(AvalonChatError);

const VERBS: Record<AvalonMemoryChangeKind, string> = {
  created: "Remembered",
  updated: "Updated",
  superseded: "Replaced",
  invalidated: "Forgot",
};

export interface AvalonMemoryChangeItemView {
  readonly itemId: AvalonMemoryUndoInput["itemId"];
  readonly line: string;
  /** `available` offers Undo; the others say what already happened. */
  readonly undo: "available" | "undone" | "stale";
  readonly accessibilityLabel: string;
}

export interface AvalonMemoryChangesCardView {
  readonly orgId: AvalonWidget["orgId"];
  readonly widgetId: AvalonWidget["widgetId"];
  readonly items: ReadonlyArray<AvalonMemoryChangeItemView>;
  readonly more: string | null;
}

/** Null when the state isn't a change card this build can read. */
export function avalonMemoryChangesView(widget: AvalonWidget): AvalonMemoryChangesCardView | null {
  const card = decodeCard(widget.state);
  if (Option.isNone(card)) return null;
  const { items, more } = card.value;
  return {
    orgId: widget.orgId,
    widgetId: widget.widgetId,
    items: items.map((item) => {
      const line = `${VERBS[item.change]}: ${item.title}`;
      const undo = item.undo ?? "available";
      return {
        itemId: item.itemId,
        line,
        undo,
        accessibilityLabel:
          undo === "undone"
            ? `${line}. Undone.`
            : undo === "stale"
              ? `${line}. Changed again since, so it can't be undone here.`
              : line,
      };
    }),
    more: more === 0 ? null : `And ${more} more ${more === 1 ? "change" : "changes"}.`,
  };
}

/** The server writes Undo refusals for the owner ("This changed again since…"), so they show. */
export function avalonMemoryUndoFailureText(cause: unknown): string {
  if (!isAvalonChatError(cause)) return avalonFailureText(cause, AVALON_SEND_FAILED_TEXT);
  switch (cause.reason) {
    case "conflict":
    case "invalid_state":
    case "not_allowed":
    case "not_found":
    case "unavailable":
      return cause.message.trim().slice(0, 280) || AVALON_SEND_FAILED_TEXT;
    default:
      return avalonFailureText(cause, AVALON_SEND_FAILED_TEXT);
  }
}
