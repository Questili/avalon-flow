import {
  kinStopDialogCopy,
  type KinStopDialogRow,
  type KinStopDialogView,
} from "@t3tools/client-runtime/kin/kinStopDialog";
import { kinAgentAvatar } from "@t3tools/client-runtime/kin/kinScreenState";
import { useMessages } from "gt-react-native";
import { ScrollView, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { IconButton } from "../../../components/ui/IconButton";
import { Sheet } from "../../../components/ui/Sheet";
import { useUnadjustedBottomInset } from "../../../components/ui/useBarInset";
import { KinAvatar } from "./KinAvatar";
import { kinLines, useKinTextGrows } from "./kinTextGrows";

/**
 * A group chat's Stop, as the web's dialog: first that it stops agents only, never people, then
 * which agents. The sheet's own close is Cancel, and Close once a stop is asked.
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
  const bottomInset = useUnadjustedBottomInset();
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
  return (
    <Sheet
      title={props.view.kind === "one" ? copy.titleOne(name(props.view.row.agentId)) : copy.title}
      onClose={props.onClose}
    >
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-3 px-5"
        contentContainerStyle={{ paddingBottom: 40 + bottomInset }}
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
        {one !== null ? (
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
        ) : null}
      </ScrollView>
    </Sheet>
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
