import {
  kinReviewStatusLine,
  type KinChoiceCardView,
} from "@t3tools/client-runtime/kin/kinChoicePresentation";
import type { KinPersonId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";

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
  const [expanded, setExpanded] = useState(false);
  const line = kinReviewStatusLine(props.choice, props.viewerPersonId, props.now);
  if (line === null) return props.children;
  const warning = props.choice.send?.answer?.warn === true ? props.choice.send.answer.text : null;
  const failed = line.tone === "failed" || warning !== null;
  const symbolName = failed
    ? "exclamationmark.circle.fill"
    : line.tone === "done"
      ? "checkmark.circle.fill"
      : line.tone === "declined"
        ? "xmark.circle.fill"
        : "clock";
  const symbolTint = failed
    ? "accent-danger"
    : line.tone === "done"
      ? "accent-success"
      : "accent-icon-muted";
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
    <View className="min-w-0 gap-1.5">
      <View className="flex-row flex-wrap items-center gap-2">
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => setExpanded(!expanded)}
          className="max-w-full flex-row items-center gap-1.5 self-start rounded-full border border-border-subtle bg-card-alt/70 px-3 py-1.5 active:opacity-70"
        >
          <SymbolView name={symbolName} size={14} tintColorClassName={symbolTint} />
          <Text numberOfLines={1} textRole="footnote" className="shrink text-foreground-muted">
            <Text
              textRole="footnote"
              className={
                failed
                  ? "font-t3-medium text-danger-foreground"
                  : "font-t3-medium text-foreground-secondary"
              }
            >
              {status}
            </Text>
            {summary === status ? null : (
              <>
                {" "}
                · <Text textRole="footnote">{summary}</Text>
              </>
            )}
          </Text>
          <SymbolView
            name={expanded ? "chevron.down" : "chevron.right"}
            size={11}
            tintColorClassName="accent-icon-muted"
          />
        </Pressable>
        {props.lesson === null ? null : (
          <Text textRole="caption" className="shrink text-foreground-muted">
            {props.lesson}
          </Text>
        )}
        {props.undo}
      </View>
      {props.notice}
      {expanded ? props.children : null}
    </View>
  );
}
