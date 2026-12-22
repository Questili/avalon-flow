// oxlint-disable effecttsgo/global-date -- Pure view helpers read the device's clock for React render, outside an Effect runtime.
import { formatAvalonWhen, AVALON_CHOICE_DISMISS_ACTION } from "@t3tools/contracts";
import type { AvalonWaitingItem, AvalonWidgetId } from "@t3tools/contracts";

import { avalonChoiceActInput, avalonChoiceDismissInput } from "./avalonChoicePresentation.ts";
import { avalonDaysBetween } from "./avalonDays.ts";

export interface AvalonWaitingAskView {
  /** What a tap names: the card it answers, as `avalonChoiceActInput` takes it. */
  readonly target: { readonly widgetId: AvalonWidgetId; readonly revision: number };
  /** "Finance goes with “Draft it” on Wednesday unless you say otherwise." */
  readonly line: string;
  readonly options: ReadonlyArray<{
    readonly optionId: string;
    readonly label: string;
    readonly isDefault: boolean;
  }>;
  /** The host's one status line for the ask, as sent. */
  readonly status: string | null;
}

/** "today", "tomorrow", "on Wednesday", "on Wed 3 Dec", on the device's clock. */
function avalonAskDay(atMs: number, nowMs: number): string {
  const days = avalonDaysBetween(new Date(nowMs), new Date(atMs));
  if (days <= 0) return "today";
  if (days === 1) return "tomorrow";
  const at = new Date(atMs);
  return days <= 6
    ? `on ${formatAvalonWhen(at, "weekday")}`
    : `on ${formatAvalonWhen(at, "day").replace(/,/g, "")}`;
}

/**
 * An agent's open question in Waiting on you: what it does on which day unless answered, and its
 * answers to tap in place. Null for any other waiting item, or one from a host without it.
 */
export function avalonWaitingAskView(
  item: AvalonWaitingItem,
  nowMs: number,
): AvalonWaitingAskView | null {
  const ask = item.ask;
  if (ask === undefined || item.widgetId === null) return null;
  const by = Date.parse(ask.by);
  const line =
    ask.default === null
      ? `${ask.agent} won't act on this without you.`
      : `${ask.agent} goes with “${ask.default}” ${avalonAskDay(by, nowMs)} unless you say otherwise.`;
  return {
    target: { widgetId: item.widgetId, revision: ask.revision },
    line,
    options: ask.options.map((option) => ({
      optionId: option.optionId,
      label: option.label,
      isDefault: option.label === ask.default,
    })),
    status: item.status ?? null,
  };
}

/** A tap in Waiting on you: one of the question's answers, or its Dismiss. */
export const avalonWaitingAskInput = (
  target: AvalonWaitingAskView["target"],
  optionId: string,
  clientActionId: string,
) =>
  optionId === AVALON_CHOICE_DISMISS_ACTION
    ? avalonChoiceDismissInput(target, false, clientActionId)
    : avalonChoiceActInput(target, optionId, clientActionId);
