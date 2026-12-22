import {
  avalonReviewStatusLine,
  type AvalonChoiceCardView,
} from "@t3tools/client-runtime/avalon/avalonChoicePresentation";
import type { AvalonPersonId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";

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
  const [expanded, setExpanded] = useState(false);
  const line = avalonReviewStatusLine(props.choice, props.viewerPersonId, props.now);
  if (line === null) return props.children;
  const warning = props.choice.send?.answer?.warn === true ? props.choice.send.answer.text : null;
  const mark =
    warning !== null
      ? "!"
      : line.tone === "done"
        ? "✓"
        : line.tone === "declined"
          ? "✕"
          : line.tone === "failed"
            ? "!"
            : "–";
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
    <View className="min-w-0 gap-1">
      <View className="flex-row items-center gap-1">
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => setExpanded(!expanded)}
          className="min-h-11 min-w-0 flex-1 flex-row items-center gap-2"
        >
          <SymbolView
            name={expanded ? "chevron.down" : "chevron.right"}
            size={13}
            tintColorClassName="accent-icon-muted"
          />
          <Text numberOfLines={1} textRole="footnote" className="flex-1 text-foreground-muted">
            <Text
              textRole="footnote"
              className={
                line.tone === "failed" || warning !== null
                  ? "text-danger-foreground"
                  : "font-t3-medium text-foreground-secondary"
              }
            >
              {mark} <Text textRole="footnote">{status}</Text>
            </Text>
            {summary === status ? null : (
              <>
                {" "}
                · <Text textRole="footnote">{summary}</Text>
              </>
            )}
          </Text>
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
