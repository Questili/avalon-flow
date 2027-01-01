import { memo } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import type {
  AvalonDigestCardView,
  AvalonDigestRow,
} from "@t3tools/client-runtime/avalon/avalonCardPresentation";
import { avalonLines, useAvalonTextGrows } from "../components/avalonTextGrows";

/** A server-drawn list: a routine. Plain text only; a row with a link opens it on a tap. */
export const AvalonDigestCard = memo(function AvalonDigestCard(props: {
  readonly digest: AvalonDigestCardView;
  /** The screen's safe link handler. */
  readonly onOpenLink: (url: string) => void;
}) {
  const grows = useAvalonTextGrows();
  const { digest } = props;
  const links = digest.rows.flatMap((row) => (row.link === null ? [] : [row.link]));
  const openRow = (row: AvalonDigestRow) => {
    if (row.link !== null) props.onOpenLink(row.link.url);
  };

  return (
    <View
      accessible
      accessibilityLabel={digest.accessibilityLabel}
      accessibilityActions={links.map((link, index) => ({
        name: `link-${index}`,
        label: `Open ${link.label}`,
      }))}
      onAccessibilityAction={(event) => {
        const link = links[Number(event.nativeEvent.actionName.slice("link-".length))];
        if (link !== undefined) props.onOpenLink(link.url);
      }}
      className="gap-2.5 rounded-[20px] border border-border bg-card-alt p-4"
    >
      <Text textRole="caption" className="font-t3-medium text-foreground-muted">
        {digest.eyebrow}
      </Text>
      <Text textRole="body" className="font-t3-bold text-foreground">
        {digest.title}
      </Text>
      {digest.rows.map((row) => (
        <View key={row.key} className="gap-0.5">
          {row.heading === null ? null : (
            <Text textRole="footnote" className="pt-1 font-t3-medium text-foreground-secondary">
              {row.heading}
            </Text>
          )}
          {/* A row with a link opens it from the row itself, and names the site it goes to. */}
          <Pressable
            disabled={row.link === null}
            onPress={() => openRow(row)}
            className="gap-0.5 active:opacity-60"
          >
            <Text textRole="footnote" className="text-foreground">
              {row.text}
            </Text>
            {row.note === null ? null : (
              <Text textRole="caption" className="text-foreground-muted">
                {row.note}
              </Text>
            )}
            {row.link === null ? null : (
              <Text
                textRole="caption"
                numberOfLines={avalonLines(1, grows)}
                className="text-primary-text"
              >
                {new URL(row.link.url).hostname}
              </Text>
            )}
          </Pressable>
        </View>
      ))}
      {digest.more === null ? null : (
        <Text textRole="caption" className="text-foreground-muted">
          {digest.more}
        </Text>
      )}
    </View>
  );
});
