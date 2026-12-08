import {
  kinStopDialogCopy,
  type KinStopDialogRow,
  type KinStopDialogView,
} from "@t3tools/client-runtime/kin/kinStopDialog";
import { kinAgentAvatar } from "@t3tools/client-runtime/kin/kinScreenState";
import { useMessages } from "gt-react-native";
import { ScrollView, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { IconButton } from "../../../components/ui/IconButton";
import { KinAvatar } from "./KinAvatar";
import { KinPlainSheet } from "./KinPlainSheet";
import { kinLines, useKinTextGrows } from "./kinTextGrows";

/**
 * A group chat's Stop, as the web's dialog: first that it stops agents only, never people, then
 * which agents. Sized to its content up to the screen: the title, its close mark and the Stop
 * button stay put above the bottom inset, and the words and rows between them scroll.
 */
export function KinStopSheet(props: {
  readonly view: KinStopDialogView;
  readonly agentNames: ReadonlyMap<string, string>;
  /** The host's refusal: said in place of the choices. */
  readonly refused: string | null;
  readonly onStop: (wakeupId: string) => void;
  readonly onStopAll: (wakeupIds: ReadonlyArray<string>) => void;
  readonly onClose: () => void;
}) {
  const copy = kinStopDialogCopy(useMessages());
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const name = (agentId: string) => props.agentNames.get(agentId) ?? agentId;
  const view: KinStopDialogView = props.refused === null ? props.view : { kind: "none" };
  const rows = view.kind === "none" ? [] : view.kind === "one" ? [view.row] : view.rows;
  const failed = rows.filter((row) => row.stop === "failed");
  const [firstFailed] = failed;
  const problem =
    firstFailed === undefined
      ? null
      : failed.length === 1
        ? copy.failedOne(name(firstFailed.agentId))
        : copy.failedSome;
  const one = view.kind === "one" ? view.row : null;
  const stopAll = view.kind === "several" ? view.stopAll : null;
  const title =
    props.view.kind === "one" ? copy.titleOne(name(props.view.row.agentId)) : copy.title;
  const action =
    one !== null ? (
      <Button
        label={one.stop === "stopping" ? copy.stopping : copy.stopAgent(name(one.agentId))}
        tone="danger"
        fullWidth
        disabled={one.stop === "stopping"}
        onPress={() => props.onStop(one.wakeupId)}
      />
    ) : stopAll !== null ? (
      <Button
        label={copy.stopAll}
        tone="danger"
        fullWidth
        onPress={() => props.onStopAll(stopAll)}
      />
    ) : null;
  return (
    <KinPlainSheet title={title} onClose={props.onClose}>
      {/* Android sheet drags follow the first nested-scrolling view, so the scroll comes first in a reversed column. */}
      <View
        collapsable={false}
        className="flex-col-reverse"
        style={{ maxHeight: height - insets.top - 24 }}
      >
        <View className="shrink" style={{ paddingBottom: Math.max(insets.bottom, 16) + 8 }}>
          <ScrollView
            nestedScrollEnabled
            className="shrink grow-0"
            contentContainerClassName="gap-3 px-5 pb-3"
          >
            <Text className="text-sm text-foreground-muted">{copy.line}</Text>
            {props.refused !== null ? (
              <Text accessibilityRole="alert" className="text-sm text-foreground">
                {props.refused}
              </Text>
            ) : view.kind === "none" ? (
              <Text className="text-sm text-foreground-muted">{copy.noneLeft}</Text>
            ) : (
              <View accessibilityLabel={copy.listLabel} accessibilityRole="list">
                {rows.map((row) => (
                  <KinStopSheetRow
                    key={row.wakeupId}
                    copy={copy}
                    row={row}
                    name={name(row.agentId)}
                    // One agent's Stop is the sheet's button; several each carry their own.
                    onStop={view.kind === "several" ? () => props.onStop(row.wakeupId) : null}
                  />
                ))}
              </View>
            )}
            {problem === null ? null : (
              <Text accessibilityRole="alert" className="text-xs text-danger-foreground">
                {problem}
              </Text>
            )}
          </ScrollView>
          {action === null ? null : <View className="px-5 pt-2">{action}</View>}
        </View>
        <View className="flex-row items-center gap-2 pt-3 pr-3 pb-2 pl-5">
          <Text
            accessibilityRole="header"
            className="min-w-0 flex-1 font-t3-bold text-lg text-foreground"
          >
            {title}
          </Text>
          <IconButton icon="xmark" accessibilityLabel={copy.close} onPress={props.onClose} />
        </View>
      </View>
    </KinPlainSheet>
  );
}

function KinStopSheetRow(props: {
  readonly copy: ReturnType<typeof kinStopDialogCopy>;
  readonly row: KinStopDialogRow;
  readonly name: string;
  readonly onStop: (() => void) | null;
}) {
  const { copy, row } = props;
  const large = useKinTextGrows();
  const state =
    row.stop === "stopping" && props.onStop !== null
      ? copy.stopping
      : row.stop === "finished"
        ? copy.nothingWasRunning
        : null;
  return (
    <View className="flex-row items-center gap-3 border-b border-border py-3.5">
      <KinAvatar avatar={kinAgentAvatar(row.agentId)} size="small" />
      <View accessible className="min-w-0 flex-1 gap-1">
        <Text numberOfLines={kinLines(1, large)} className="font-t3-medium text-sm">
          {props.name}
        </Text>
        {row.doing === null ? null : (
          <Text numberOfLines={kinLines(2, large)} className="text-xs text-foreground-muted">
            {row.doing}
          </Text>
        )}
      </View>
      {state !== null ? (
        <Text className="shrink-0 text-xs text-foreground-muted">{state}</Text>
      ) : props.onStop === null ? null : (
        <IconButton
          icon="stop.fill"
          variant="danger"
          accessibilityLabel={copy.stopAgent(props.name)}
          onPress={props.onStop}
        />
      )}
    </View>
  );
}
