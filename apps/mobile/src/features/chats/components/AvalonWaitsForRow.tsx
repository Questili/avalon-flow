import type { AvalonWaitingRowView } from "@t3tools/client-runtime/avalon/avalonScreenState";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { RowPressable } from "../../../components/ui/RowPressable";
import { AvalonUnfold } from "./avalonRowMotion";

/**
 * Something that waits on someone else, to look at only: a tap opens what it asks, its answers
 * as words and whose it is. It has no answer buttons; the host refuses any answer from here.
 */
export function AvalonWaitsForRow(props: {
  readonly row: AvalonWaitingRowView;
  readonly detail: ReadonlyArray<string>;
  readonly when: string;
  /** Absent where the chat isn't open to this reader. */
  readonly onOpenChat?: () => void;
}) {
  const { row } = props;
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const label = `${row.label} · ${row.chatTitle}`;
  return (
    <View className="bg-grouped-card">
      <RowPressable
        accessibilityRole="button"
        accessibilityLabel={[label, row.text, row.asking, row.waitsFor].filter(Boolean).join(", ")}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        className="bg-grouped-card"
      >
        <ListRowLayout
          icon="eye"
          label={label}
          {...(row.text === null ? {} : { description: row.text })}
          detail={props.when}
          meta={
            row.waitsFor === null ? undefined : (
              <Text textRole="footnote" className="text-foreground-muted">
                {row.asking === null ? row.waitsFor : `${row.asking} ${row.waitsFor}`}
              </Text>
            )
          }
          accessory={
            <SymbolView
              name={open ? "chevron.up" : "chevron.down"}
              size={13}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
          }
        />
      </RowPressable>
      <AvalonUnfold open={open}>
        <View className="gap-1 px-4 pb-3">
          {props.detail.map((line) => (
            <Text key={line} textRole="footnote" className="text-foreground-secondary">
              {line}
            </Text>
          ))}
          {props.onOpenChat === undefined ? null : (
            <View className="self-start pt-1">
              <Button
                tone="outline"
                size="compact"
                label={gt`Open chat`}
                onPress={props.onOpenChat}
              />
            </View>
          )}
        </View>
      </AvalonUnfold>
    </View>
  );
}
