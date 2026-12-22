import { memo, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import {
  AVALON_MONEY_IN_COPY,
  avalonMoneyInShown,
  type AvalonMoneyInCheckView,
} from "@t3tools/client-runtime/avalon/avalonMoneyInCheck";

/** A check of money in against the bank: read-only, so a newer check only quiets it. */
export const AvalonMoneyInCheckCard = memo(function AvalonMoneyInCheckCard(props: {
  readonly check: AvalonMoneyInCheckView;
}) {
  const { check } = props;
  const [open, setOpen] = useState(false);
  const shown = avalonMoneyInShown(check, open);
  const tone = check.superseded ? "text-foreground-muted" : "text-foreground";
  return (
    <View className="gap-2.5 rounded-[20px] border border-border bg-card-alt p-4">
      {check.superseded ? (
        <Text textRole="caption" className="font-t3-medium text-foreground-muted">
          {AVALON_MONEY_IN_COPY.superseded}
        </Text>
      ) : null}
      <Text textRole="body" className={`font-t3-bold ${tone}`}>
        {check.title}
      </Text>
      {check.changes === null ? null : (
        <Text textRole="footnote" className="text-foreground-muted">
          {check.changes}
        </Text>
      )}
      {shown.rows.map((row) => (
        <View key={row.key} className="gap-0.5">
          {row.heading === null ? null : (
            <Text textRole="footnote" className="pt-1 font-t3-medium text-foreground-secondary">
              {row.heading}
            </Text>
          )}
          <Text textRole="footnote" className={tone}>
            {row.text}
          </Text>
        </View>
      ))}
      {shown.toggle === null ? null : (
        <View className="flex-row">
          <Button tone="text" size="compact" label={shown.toggle} onPress={() => setOpen(!open)} />
        </View>
      )}
    </View>
  );
});
