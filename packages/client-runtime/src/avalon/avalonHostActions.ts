import type { AvalonHostStatusRow, AvalonTroubleAction } from "@t3tools/contracts/avalonHostCare";

import {
  avalonHostTroubleCardView,
  avalonHostWhen,
  type AvalonHostPageView,
} from "./avalonHostCare.ts";
import {
  avalonHostStatusView,
  type AvalonHostStatusAbilities,
  type AvalonHostStatusControl,
} from "./avalonHostStatus.ts";

const CARD_CONTROLS: Partial<Record<AvalonTroubleAction, AvalonHostStatusControl>> = {
  free_space: "free_space",
  retry: "retry",
  back_up: "back_up",
  open_connection: "open_connections",
};

export interface AvalonHostButtons {
  /** What a Status row leaves out, as a card or a section below it already has the button. */
  readonly offered: ReadonlySet<AvalonHostStatusControl>;
  /** Whether a section draws its own button. */
  readonly inSection: (control: AvalonHostStatusControl) => boolean;
}

/**
 * Where each button of the computer's page goes: one problem, one button. A trouble's card has it
 * first, then its Status row, then its section. Space always keeps its own, as that section draws
 * the problem itself. `cards` is how many of a card's buttons show at once: web folds all but the
 * first.
 */
export function avalonHostButtons(props: {
  readonly view: Pick<AvalonHostPageView, "failing" | "space">;
  readonly rows: ReadonlyArray<AvalonHostStatusRow>;
  readonly now: number;
  /** Null for a reader, who gets no buttons at all. */
  readonly can: AvalonHostStatusAbilities | null;
  readonly cards: "first" | "all";
}): AvalonHostButtons {
  const { view, now, can } = props;
  const byCard = new Set<AvalonHostStatusControl>();
  for (const { widget } of can === null ? [] : view.failing) {
    const actions = (avalonHostTroubleCardView(widget, avalonHostWhen(now))?.actions ?? []).filter(
      ({ action }) => action !== "copy_details",
    );
    for (const { action } of props.cards === "first" ? actions.slice(0, 1) : actions) {
      const control = CARD_CONTROLS[action];
      if (control !== undefined) byCard.add(control);
    }
  }
  const offered = new Set(byCard).add("free_space");
  // An open trouble says what to do next, so nothing else on the page adds its own Try again.
  if (view.failing.length > 0) offered.add("retry");
  const spaceShown = view.space !== null && view.space.level !== "ok";
  const byStatus = new Set(
    avalonHostStatusView(props.rows, now, can, undefined, spaceShown).rows.flatMap((row) =>
      row.control === null || offered.has(row.control) ? [] : [row.control],
    ),
  );
  return {
    offered,
    inSection: (control) =>
      !byCard.has(control) &&
      !byStatus.has(control) &&
      !(control === "retry" && view.failing.length > 0),
  };
}
