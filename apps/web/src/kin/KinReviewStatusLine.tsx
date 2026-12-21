import {
  kinReviewStatusLine,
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
  readonly outcome: string | null;
  readonly lesson: string | null;
  readonly undo: ReactNode;
  readonly notice: ReactNode;
  readonly children: ReactNode;
}

export function KinReviewStatusLine(props: KinReviewStatusLineProps) {
  const gt = useGT();
  const line = kinReviewStatusLine(props.choice, props.viewerPersonId, props.now);
  if (line === null) return props.children;
  const warning = props.choice.send?.answer?.warn === true ? props.choice.send.answer.text : null;
  const to = props.choice.send?.edit?.to;
  const summary = to ? gt`Email to ${{ to }}` : props.question;
  const status =
    warning ??
    props.outcome ??
    (props.choice.send !== null && line.tone === "declined"
      ? gt`Declined`
      : props.choice.send !== null &&
          line.tone === "done" &&
          props.choice.send.outcome?.tone !== "pending"
        ? gt`Confirmed`
        : line.text);
  return (
    <KinReceiptLine
      tone={kinReviewReceiptTone(line.tone, warning !== null)}
      status={status}
      summary={summary}
      lesson={props.lesson}
      action={props.undo}
      notice={props.notice}
    >
      <div className="rounded-xl border border-border/60 bg-card/60 p-3">{props.children}</div>
    </KinReceiptLine>
  );
}
