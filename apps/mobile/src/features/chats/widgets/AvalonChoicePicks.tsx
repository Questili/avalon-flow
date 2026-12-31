import type { AvalonChoiceCardView } from "@t3tools/client-runtime/avalon/avalonChoicePresentation";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { cn } from "../../../lib/cn";

/** What one yes does, line by line: each stays ticked unless its person takes it off first. */
export function AvalonChoicePicks(props: {
  readonly picks: NonNullable<AvalonChoiceCardView["picks"]>;
  readonly off: ReadonlyArray<string>;
  readonly disabled: boolean;
  readonly onPick: (id: string, keep: boolean) => void;
}) {
  const { picks, off, disabled } = props;
  return (
    <View className="gap-3">
      <Text textRole="footnote" className="text-foreground-secondary">
        {picks.before}
      </Text>
      <View className="rounded-xl border border-border">
        {picks.rows.map((row, at) => {
          const isOn = !off.includes(row.id);
          return (
            <Pressable
              key={row.id}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: isOn, disabled }}
              accessibilityLabel={[row.title, row.amount, ...row.lines].join("\n")}
              disabled={disabled}
              onPress={() => props.onPick(row.id, !isOn)}
              className={cn(
                "min-h-11 flex-row items-start gap-3 p-3 active:opacity-70",
                at > 0 && "border-t border-border",
              )}
            >
              <SymbolView
                name={isOn ? "checkmark.circle.fill" : "circle"}
                size={20}
                tintColorClassName={isOn ? "accent-primary" : "accent-icon-muted"}
                type="monochrome"
              />
              <View className="min-w-0 flex-1 gap-1">
                <Text
                  textRole="footnote"
                  className={cn("font-t3-medium text-foreground", !isOn && "line-through")}
                >
                  {row.title}
                </Text>
                <Text textRole="footnote" className="text-foreground">
                  {row.amount}
                </Text>
                {isOn
                  ? row.lines.map((line) => (
                      <Text key={line} textRole="footnote" className="text-foreground-secondary">
                        {line}
                      </Text>
                    ))
                  : null}
              </View>
            </Pressable>
          );
        })}
      </View>
      <Text textRole="footnote" className="text-foreground-secondary">
        {picks.after}
      </Text>
    </View>
  );
}
