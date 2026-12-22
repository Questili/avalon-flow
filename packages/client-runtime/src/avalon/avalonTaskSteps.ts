import type { AvalonWidgetsActInput, AvalonWorkMoveCard } from "@t3tools/contracts";

import { avalonFailureText } from "./avalonAnswers.ts";
import { avalonChoiceActInput, avalonChoiceFailureNotice } from "./avalonChoicePresentation.ts";
import { createAvalonCardActions } from "./avalonDeferralPresentation.ts";
import { AVALON_TASKS, type AvalonTaskStep } from "./avalonTasksList.ts";

/** What a row's step is doing: on its way, done in the host's words, or refused with its reason. */
export type AvalonTaskStepStatus =
  | { readonly kind: "busy"; readonly id: string }
  | { readonly kind: "done"; readonly text: string; readonly widgetId?: string }
  | { readonly kind: "failed"; readonly text: string; readonly widgetId?: string };

export interface AvalonTaskStepsState {
  readonly status: Readonly<Record<string, AvalonTaskStepStatus>>;
  readonly nudged: ReadonlySet<string>;
}

export const AVALON_TASK_STEPS_START: AvalonTaskStepsState = { status: {}, nudged: new Set() };

type Sent = Promise<{ readonly ok: true } | { readonly ok: false; readonly cause: unknown }>;

/**
 * A Tasks row's step: a draft's Confirm and a question's answer go through the chat card's own
 * action (`avalon.widgets.act`), a nudge through `avalon.work.nudge`. What each row's step is doing is
 * kept by task until the list reads it again. A row already nudged, or still busy, is not nudged
 * again.
 */
export function createAvalonTaskSteps(options: {
  readonly newId: () => string;
  readonly post: (input: AvalonWidgetsActInput) => Sent;
  readonly onChange: (state: AvalonTaskStepsState) => void;
}) {
  let state = AVALON_TASK_STEPS_START;
  const set = (next: AvalonTaskStepsState) => {
    state = next;
    options.onChange(next);
  };
  const mark = (key: string, next: AvalonTaskStepStatus | null) => {
    const rest = { ...state.status };
    delete rest[key];
    set({ ...state, status: next === null ? rest : { ...rest, [key]: next } });
  };
  const act = createAvalonCardActions<AvalonWorkMoveCard, string>({
    newId: options.newId,
    toInput: avalonChoiceActInput,
    failureNotice: avalonChoiceFailureNotice,
    post: options.post,
  });
  return {
    /** Answers the row's card with one of its options; a confirmed draft can't be taken back. */
    choose: async (
      key: string,
      step: Exclude<AvalonTaskStep, { readonly kind: "nudge" | "told" }>,
      optionId: string,
    ) => {
      const outcome = await act(step.card, optionId, () =>
        mark(key, { kind: "busy", id: optionId }),
      );
      if (outcome.status === "ignored") return;
      if (outcome.status === "failed")
        return mark(key, {
          kind: "failed",
          text: outcome.notice.text,
          widgetId: step.card.widgetId,
        });
      const label = step.card.options.find((option) => option.optionId === optionId)?.label;
      mark(key, {
        kind: "done",
        text:
          step.kind === "send"
            ? AVALON_TASKS.sent(step.to)
            : AVALON_TASKS.answered(label ?? optionId),
        widgetId: step.card.widgetId,
      });
    },
    nudge: async (key: string, send: () => Sent) => {
      if (state.nudged.has(key) || state.status[key]?.kind === "busy") return;
      mark(key, { kind: "busy", id: "nudge" });
      const result = await send();
      if (result.ok) {
        set({ ...state, nudged: new Set([...state.nudged, key]) });
        return mark(key, null);
      }
      mark(key, {
        kind: "failed",
        text: avalonFailureText(result.cause, AVALON_TASKS.nudgeFailed),
      });
    },
  };
}
