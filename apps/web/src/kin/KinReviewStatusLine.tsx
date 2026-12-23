import {
  kinReviewStatusLine,
  kinReviewStatusSaid,
  type KinChoiceCardView,
} from "@t3tools/client-runtime/kin/kinChoicePresentation";
import { kinReviewReceiptTone } from "@t3tools/client-runtime/kin/kinCardPresentation";
import type { KinPersonId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import type { ReactNode } from "react";

import { KinReceiptLine } from "./KinReceiptLine";

export interface KinReviewStatusLineProps {
  readonly choice: KinChoiceCardView;
  readonly viewerPersonId: KinPersonId | null;
  readonly now: Date;
  readonly question: string;
  /** How a card made of blocks ended. */
  readonly ended: string | null;
  readonly undone: string | null;
  readonly undo: ReactNode;
  readonly notice: ReactNode;
  readonly children: ReactNode;
}

export function KinReviewStatusLine(props: KinReviewStatusLineProps) {
  const gt = useGT();
  const line = kinReviewStatusLine(props.choice, props.viewerPersonId, props.now);
  if (line === null) return props.children;
  const to = props.choice.send?.edit?.to;
  const { status, summary } = kinReviewStatusSaid(props.choice, line, {
    question: to ? gt`Email to ${{ to }}` : props.question,
    ended: props.ended,
    undone: props.undone,
  });
  return (
    <KinReceiptLine
      tone={kinReviewReceiptTone(line.tone, props.choice.send?.answer?.warn === true)}
      status={status}
      summary={summary}
      action={props.undo}
      notice={props.notice}
    >
      <div className="rounded-xl border border-border/60 bg-card/60 p-3">{props.children}</div>
    </KinReceiptLine>
  );
}
