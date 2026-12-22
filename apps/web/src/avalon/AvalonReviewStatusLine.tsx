import {
  avalonReviewStatusLine,
  type AvalonChoiceCardView,
} from "@t3tools/client-runtime/avalon/avalonChoicePresentation";
import { avalonReviewReceiptTone } from "@t3tools/client-runtime/avalon/avalonCardPresentation";
import type { AvalonPersonId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import type { ReactNode } from "react";

import { AvalonReceiptLine } from "./AvalonReceiptLine";

export interface AvalonReviewStatusLineProps {
  readonly choice: AvalonChoiceCardView;
  readonly viewerPersonId: AvalonPersonId | null;
  readonly now: Date;
  readonly question: string;
  readonly outcome: string | null;
  readonly lesson: string | null;
  readonly undo: ReactNode;
  readonly notice: ReactNode;
  readonly children: ReactNode;
}

export function AvalonReviewStatusLine(props: AvalonReviewStatusLineProps) {
  const gt = useGT();
  const line = avalonReviewStatusLine(props.choice, props.viewerPersonId, props.now);
  if (line === null) return props.children;
  const warning = props.choice.send?.answer?.warn === true ? props.choice.send.answer.text : null;
  const to = props.choice.send?.edit?.to;
  const summary = to ? gt`Email to ${{ to }}` : props.question;
  const status = warning ?? props.outcome ?? line.text;
  return (
    <AvalonReceiptLine
      tone={avalonReviewReceiptTone(line.tone, warning !== null)}
      status={status}
      summary={summary}
      lesson={props.lesson}
      action={props.undo}
      notice={props.notice}
    >
      <div className="rounded-xl border border-border/60 bg-card/60 p-3">{props.children}</div>
    </AvalonReceiptLine>
  );
}
