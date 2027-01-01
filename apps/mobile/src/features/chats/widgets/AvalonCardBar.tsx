import {
  type AvalonCardBar as AvalonCardBarView,
  avalonCardBarRow,
} from "@t3tools/client-runtime/avalon/avalonCardBar";
import type { ReactNode } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { avalonHaptics } from "../avalonHaptics";
import { AvalonMoreMenu } from "../components/AvalonMoreMenu";
import { AVALON_ACTION_ICONS } from "../components/avalonMenus";
import { AvalonCardPresses } from "./AvalonCardPresses";

const TONES = { main: "primary", plain: "outline", quiet: "quiet" } as const;

/** A card's buttons, the act first, and everything else under "…". */
export function AvalonCardBar(props: {
  readonly bar: AvalonCardBarView;
  /**
   * Names what the card shows: its revision, and any state of its own that changes what a press
   * does. Another name, and the buttons wait again before they take a press.
   */
  readonly shows: string;
  /** The tap on its way, which holds the rest. */
  readonly pending: string | null;
  readonly disabled?: boolean;
  /** Who asked, as the last row under "…". */
  readonly askedBy?: string | null;
  readonly onPress: (id: string) => void;
  /** A link beside the buttons. */
  readonly children?: ReactNode;
}) {
  const { bar, pending } = props;
  const askedBy = props.askedBy ?? null;
  const held = props.disabled === true || pending !== null;
  return (
    <View className="gap-2 pt-1">
      {bar.lines.map((line) => (
        <Text key={line} textRole="footnote" className="text-foreground-muted">
          {line}
        </Text>
      ))}
      <AvalonCardPresses
        row={avalonCardBarRow(bar, props.shows)}
        className="flex-row flex-wrap items-center gap-2"
      >
        {bar.buttons.map((button) => (
          <View key={button.id} className={button.apart === true ? "ml-auto" : undefined}>
            <Button
              label={button.label}
              accessibilityLabel={button.name ?? button.label}
              {...(button.hint === undefined ? {} : { accessibilityHint: button.hint })}
              tone={TONES[button.tone]}
              size="compact"
              loading={pending === button.id}
              disabled={held || button.disabled === true}
              onPress={() => {
                if (button.tone === "main") avalonHaptics.confirm();
                else avalonHaptics.selection();
                props.onPress(button.id);
              }}
            />
          </View>
        ))}
        {props.children}
        {bar.rows.length === 0 && askedBy === null ? null : (
          <AvalonMoreMenu
            actions={[
              ...bar.rows.map((row) => ({
                id: row.id,
                title: row.label,
                image: AVALON_ACTION_ICONS[row.icon],
                attributes: { disabled: held || row.disabled === true },
              })),
              ...(askedBy === null
                ? []
                : [
                    {
                      id: "asked-by",
                      title: askedBy,
                      image: AVALON_ACTION_ICONS.askedBy,
                      attributes: { disabled: true },
                    },
                  ]),
            ]}
            onPress={(id) => {
              avalonHaptics.selection();
              props.onPress(id);
            }}
          />
        )}
      </AvalonCardPresses>
    </View>
  );
}
