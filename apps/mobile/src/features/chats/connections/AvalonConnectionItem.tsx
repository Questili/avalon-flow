import type { AvalonConnectionDot } from "@t3tools/client-runtime/avalon/avalonConnectionSegments";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { cn } from "../../../lib/cn";
import { Menu } from "../components/AvalonMenu";
import type { AvalonMenuActions } from "../components/avalonMenus";
import { AvalonBadge, AvalonMarkWithDot } from "../components/AvalonMarks";
import { AvalonServiceMark } from "./AvalonConnectionIcon";

/** A service's logo with how the connection is as a dot on its corner. */
export function AvalonConnectionMark(props: {
  readonly service: string | null | undefined;
  readonly label: string;
  readonly dot: AvalonConnectionDot;
}) {
  return (
    <AvalonMarkWithDot tone={props.dot}>
      <AvalonServiceMark service={props.service ?? ""} label={props.label} />
    </AvalonMarkWithDot>
  );
}

/** One person's own mailbox or connection: what it is, any problem, and what can be done to it. */
export function AvalonConnectionItem(props: {
  readonly service: string | null | undefined;
  readonly label: string;
  readonly description?: string;
  readonly dot: AvalonConnectionDot;
  readonly problem: string | null;
  readonly actions: AvalonMenuActions;
  readonly onAction: (id: string) => void;
  readonly separated: boolean;
}) {
  const gt = useGT();
  return (
    <View className={cn("bg-grouped-card", props.separated && "border-t border-border-subtle")}>
      <ListRowLayout
        leading={
          <AvalonConnectionMark service={props.service} label={props.label} dot={props.dot} />
        }
        label={props.label}
        {...(props.description === undefined ? {} : { description: props.description })}
        meta={
          props.problem === null ? null : (
            <View className="flex-row pt-1">
              <AvalonBadge tone="warning" icon="exclamationmark.triangle" label={props.problem} />
            </View>
          )
        }
        accessory={
          <Menu
            accessible
            accessibilityRole="button"
            accessibilityLabel={gt`More for ${{ name: props.label }}`}
            actions={props.actions}
            onPressAction={({ nativeEvent }) => props.onAction(nativeEvent.event)}
          >
            <View className="size-11 items-center justify-center android:size-12">
              <SymbolView
                name="ellipsis"
                size={18}
                tintColorClassName="accent-icon-muted"
                type="monochrome"
              />
            </View>
          </Menu>
        }
      />
    </View>
  );
}
