import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import {
  KIN_TASK_SET,
  kinTaskSetComments,
  type KinTaskSet,
} from "@t3tools/client-runtime/kin/kinPushLanding";
import { kinTaskActivity, kinActivityTail } from "@t3tools/client-runtime/kin/kinTaskRecord";
import { kinWorkEntryKind, kinWorkItemState } from "@t3tools/client-runtime/kin/kinWork";
import type { KinRecordKey } from "@t3tools/contracts";
import { Pressable, View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useNowMinuteMs } from "../../lib/clock";
import { appAtomRegistry } from "../../state/atom-registry";
import { kinCardCorners } from "./components/KinWorkPieces";
import { KinWorkStateSymbol } from "./components/KinWorkStateSymbol";
import { kinLines, useKinTextGrows } from "./components/kinTextGrows";
import { kinClient } from "./state/kinClient";
import { useKinWorkLink } from "./state/kinWorkLink";
import type { KinWorkDirectory, KinWorkTarget } from "./state/useKinWork";

/**
 * "These N" from a notification: only the tasks it named, in its order, each with the comments it
 * was about under it. Show all tasks clears the set in place, so Back still leaves Tasks.
 */
export function KinWorkScreenSet(
  props: KinWorkTarget & {
    readonly set: KinTaskSet;
    readonly title: string;
    readonly directory: KinWorkDirectory;
    readonly onShowAll: () => void;
  },
) {
  const navigation = useNavigation();
  const { set } = props;
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar title={props.title} onBack={() => navigation.goBack()} />
      <ScreenContent surface="screen">
        <ScreenScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ paddingVertical: 16, paddingBottom: 48, gap: 12 }}
        >
          <View className="gap-1 px-5">
            <Text textRole="headline" accessibilityRole="header" className="text-foreground">
              {set.title}
            </Text>
          </View>
          <View>
            {set.keys.map((key, index) => (
              <KinSetRow
                key={key}
                {...props}
                itemKey={key}
                first={index === 0}
                last={index === set.keys.length - 1}
              />
            ))}
          </View>
          <View className="flex-row px-4">
            <Button
              tone="text"
              label={KIN_TASK_SET.showAll}
              accessibilityHint={KIN_TASK_SET.showAllHint}
              onPress={props.onShowAll}
            />
          </View>
        </ScreenScrollView>
      </ScreenContent>
    </View>
  );
}

function KinSetRow(
  props: KinWorkTarget & {
    readonly set: KinTaskSet;
    readonly directory: KinWorkDirectory;
    readonly itemKey: KinRecordKey;
    readonly first: boolean;
    readonly last: boolean;
  },
) {
  const { environmentId, orgId, itemKey, set } = props;
  const openRecord = useKinWorkLink();
  const grows = useKinTextGrows();
  const now = new Date(useNowMinuteMs());
  const itemAtom = kinClient.workItem({ environmentId, input: { orgId, key: itemKey } });
  const state = kinWorkItemState(useAtomValue(itemAtom), null);
  const kind = kinWorkEntryKind(itemKey);
  const open = () =>
    kind.noun === "project"
      ? openRecord("KinProject", { environmentId, orgId, project: itemKey })
      : openRecord("KinWorkItem", { environmentId, orgId, task: itemKey });
  const comments =
    state._tag === "ready"
      ? kinTaskActivity(
          { changes: [], comments: kinTaskSetComments(set, state.item.comments) },
          props.directory.names,
          now,
        )
      : [];
  return (
    <View
      className="mx-4 overflow-hidden border-continuous bg-grouped-card"
      style={kinCardCorners(props.first, props.last)}
    >
      {props.first ? null : <View className="ml-12 h-px bg-border-subtle" />}
      {state._tag === "ready" ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${state.item.title}, ${itemKey}`}
          accessibilityHint={`Opens the ${kind.noun}`}
          onPress={open}
          className="flex-row items-start active:opacity-60"
        >
          <View className="w-12 items-center pt-3">
            <KinWorkStateSymbol state={state.item.state} />
          </View>
          <View className="min-w-0 flex-1 gap-2 py-3 pr-4">
            <View className="gap-0.5">
              <Text textRole="body" numberOfLines={kinLines(2, grows)} className="text-foreground">
                {state.item.title}
              </Text>
              <Text textRole="footnote" className="text-foreground-muted">
                {itemKey}
              </Text>
            </View>
            {comments.map((line) => (
              <View key={line.key} className="gap-0.5 rounded-xl bg-screen px-3 py-2">
                <Text textRole="footnote" className="text-foreground-muted">
                  <Text className="font-t3-medium text-foreground">{line.who}</Text>{" "}
                  {kinActivityTail(line)}
                </Text>
                {line.comment === null || line.comment.removed ? null : (
                  <Text
                    textRole="body"
                    numberOfLines={kinLines(4, grows)}
                    className={
                      line.comment.body === "" ? "text-foreground-muted" : "text-foreground"
                    }
                  >
                    {line.comment.body === "" ? KIN_TASK_SET.moreComments : line.comment.body}
                  </Text>
                )}
              </View>
            ))}
          </View>
        </Pressable>
      ) : (
        <View className="min-h-11 flex-row items-center gap-3 py-3 pr-4 pl-12">
          <Text textRole="body" className="min-w-0 flex-1 text-foreground-muted">
            {state._tag === "gone"
              ? KIN_TASK_SET.gone(itemKey)
              : state._tag === "failed"
                ? KIN_TASK_SET.failed(itemKey)
                : KIN_TASK_SET.loading(itemKey)}
          </Text>
          {state._tag === "failed" ? (
            <Button
              tone="text"
              size="compact"
              label="Retry"
              onPress={() => appAtomRegistry.refresh(itemAtom)}
            />
          ) : null}
        </View>
      )}
    </View>
  );
}
