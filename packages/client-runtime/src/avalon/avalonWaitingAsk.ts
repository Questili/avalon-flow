import {
  AVALON_CHOICE_DISMISS_ACTION,
  type AvalonAskId,
  type AvalonWaitingItem,
  type AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";

import { avalonChoiceActInput, avalonChoiceDismissInput } from "./avalonChoicePresentation.ts";

/** What a tap names: the card it answers, as `avalonChoiceActInput` takes it. */
export interface AvalonWaitingAskTarget {
  readonly widgetId: AvalonWidgetId;
  readonly revision: number;
}

/**
 * The ask a row on Home can read whole, by its id. Null for a card only its chat holds, such as a
 * draft sent up: the row's few words aren't enough to answer it, so it opens the chat.
 */
export const avalonWaitingAskId = (item: AvalonWaitingItem): AvalonAskId | null =>
  item.widgetId === null ? null : (item.askId ?? null);

/** A tap on Home: one of the question's answers, or its Dismiss. */
export const avalonWaitingAskInput = (
  target: AvalonWaitingAskTarget,
  optionId: string,
  clientActionId: string,
) =>
  optionId === AVALON_CHOICE_DISMISS_ACTION
    ? avalonChoiceDismissInput(target, false, clientActionId)
    : avalonChoiceActInput(target, optionId, clientActionId);
