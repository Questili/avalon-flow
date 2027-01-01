import type { AvalonCardReceiptTone } from "@t3tools/client-runtime/avalon/avalonCardPresentation";
import { useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { cn } from "../../../lib/cn";
import { AvalonCardPresses } from "../widgets/AvalonCardPresses";
import { useAvalonTextGrows } from "./avalonTextGrows";

// Drawn as text, not a native symbol: each tone has its own shape as well as its colour.
const MARKS = {
  done: { mark: "✓", className: "text-adaptive-emerald-600-400" },
  declined: { mark: "✕", className: "text-foreground-muted" },
  failed: { mark: "!", className: "text-danger-foreground" },
  muted: { mark: "–", className: "text-foreground-muted" },
} as const satisfies Record<AvalonCardReceiptTone, unknown>;

const PILL =
  "max-w-full flex-row items-center gap-1.5 self-start border border-border-subtle bg-card-alt/70 px-3 py-1.5";

/**
 * A settled card as one quiet line: how it ended and what it was, with its one remaining tap
 * beside it. With `children`, a tap opens the card it stands for. Larger text wraps to six lines,
 * as "You answered:" alone can fill two and the question follows it.
 */
export function AvalonReceiptLine(props: {
  readonly tone: AvalonCardReceiptTone;
  readonly status: string;
  readonly summary?: string | null;
  /** The tap still open on a settled card, such as Undo or Start again. */
  readonly action?: ReactNode;
  /** A tap's outcome, shown under the line even while it is folded. */
  readonly notice?: ReactNode;
  readonly children?: ReactNode;
  readonly accessibilityLabel?: string | undefined;
}) {
  const [expanded, setExpanded] = useState(false);
  const grows = useAvalonTextGrows();
  const pill = cn(PILL, grows ? "rounded-3xl" : "rounded-full");
  const { mark, className } = MARKS[props.tone];
  const opens = props.children !== undefined && props.children !== null;
  const summary = props.summary == null || props.summary === props.status ? null : props.summary;
  // The tick and the arrow are shapes: only the words are read out.
  const spoken =
    props.accessibilityLabel ?? (summary ? `${props.status} · ${summary}` : props.status);
  const line = (
    <>
      <Text
        textRole="footnote"
        className={cn("font-t3-bold", className)}
        importantForAccessibility="no"
        accessibilityElementsHidden
      >
        {mark}
      </Text>
      <Text
        numberOfLines={grows ? 6 : 1}
        textRole="footnote"
        className="shrink text-foreground-muted"
      >
        <Text
          textRole="footnote"
          className={cn(
            "font-t3-medium",
            props.tone === "failed" ? "text-danger-foreground" : "text-foreground-secondary",
          )}
        >
          {props.status}
        </Text>
        {summary === null ? null : (
          <>
            {" · "}
            <Text textRole="footnote">{summary}</Text>
          </>
        )}
      </Text>
      {opens ? (
        <Text textRole="caption" className="text-foreground-muted/70">
          {expanded ? "▾" : "▸"}
        </Text>
      ) : null}
    </>
  );
  return (
    <View className="min-w-0 gap-1.5">
      <View className="flex-row flex-wrap items-center gap-2">
        {opens ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={spoken}
            accessibilityState={{ expanded }}
            onPress={() => setExpanded(!expanded)}
            className={cn(pill, "active:opacity-70")}
          >
            {line}
          </Pressable>
        ) : (
          <View accessible accessibilityLabel={spoken} className={pill}>
            {line}
          </View>
        )}
        {props.action == null ? null : (
          <AvalonCardPresses row={props.status} className="flex-row flex-wrap items-center gap-2">
            {props.action}
          </AvalonCardPresses>
        )}
      </View>
      {props.notice}
      {expanded && opens ? props.children : null}
    </View>
  );
}
