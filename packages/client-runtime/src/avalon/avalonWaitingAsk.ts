import {
  AVALON_CHOICE_DISMISS_ACTION,
  type AvalonWaitingItem,
  type AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";

import { avalonChoiceActInput, avalonChoiceDismissInput } from "./avalonChoicePresentation.ts";

export interface AvalonWaitingAskView {
  /** What a tap names: the card it answers, as `avalonChoiceActInput` takes it. */
  readonly target: { readonly widgetId: AvalonWidgetId; readonly revision: number };
  /** "Finance won't act on this without you." */
  readonly line: string;
  readonly options: ReadonlyArray<{
    readonly optionId: string;
    readonly label: string;
  }>;
  /** The host's one status line for the ask, as sent. */
  readonly status: string | null;
}

/**
 * An agent's open question on Home: that it waits for this person, and its answers to tap in place. Null for any other waiting item, or one from a host without it.
 */
export function avalonWaitingAskView(item: AvalonWaitingItem): AvalonWaitingAskView | null {
  const ask = item.ask;
  if (ask === undefined || item.widgetId === null) return null;
  return {
    target: { widgetId: item.widgetId, revision: ask.revision },
    line: `${ask.agent} won't act on this without you.`,
    options: ask.options,
    status: item.status ?? null,
  };
}

/** A tap on Home: one of the question's answers, or its Dismiss. */
export const avalonWaitingAskInput = (
  target: AvalonWaitingAskView["target"],
  optionId: string,
  clientActionId: string,
) =>
  optionId === AVALON_CHOICE_DISMISS_ACTION
    ? avalonChoiceDismissInput(target, false, clientActionId)
    : avalonChoiceActInput(target, optionId, clientActionId);
