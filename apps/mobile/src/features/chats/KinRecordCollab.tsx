import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import {
  kinSpaceRecordCollab,
  type KinSpaceRecordCollabTarget,
} from "@t3tools/client-runtime/kin/kinSpaceRecordActions";
import { KIN_WORK_STEPS } from "@t3tools/client-runtime/kin/kinWork";
import { useKinSpaceRecordCollab } from "@t3tools/client-runtime/kin/react/kinSpaceRecordCollab";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { KinWorkTextField } from "./components/KinWorkPieces";
import { kinHookApp } from "./state/kinHookApp";
import type { KinSpaceKit } from "./state/kinSpaceKit";
import { kinListsOf, useKinLists } from "./state/useKinMoney";
import { useKinOpenChat } from "./state/useKinOpenChat";

/** A custom record's Discuss and checklist, as its list turns them on. */
export default function KinRecordCollab({
  kit,
  record,
}: {
  kit: KinSpaceKit;
  record: KinSpaceRecordCollabTarget;
}) {
  const lists = useKinLists(kit.target, { enabled: true });
  const def = kinListsOf(lists).find((one) => one.list === record.registerId);
  const openChat = useKinOpenChat();
  const collab = useKinSpaceRecordCollab(kinHookApp, record, kit.m, (chatId) =>
    openChat(record.environmentId, record.orgId, chatId),
  );
  const shown = kinSpaceRecordCollab(record, def);
  const [draft, setDraft] = useState("");
  const [refused, setRefused] = useState<string | null>(null);
  const discuss = shown.discuss && collab.canDiscuss;
  const steps = shown.steps;
  if (!discuss && !steps) return null;
  const editable = steps?.editable === true && collab.canChangeSteps;
  const busy = collab.busy !== null;
  const add = () => {
    const problem = collab.addStep(draft);
    setRefused(problem);
    if (problem === null) setDraft("");
  };
  return (
    <View className="gap-3 px-4 py-3">
      {discuss ? (
        <View className="gap-1">
          <Button
            fullWidth
            tone="outline"
            icon="bubble.left.and.bubble.right"
            label={kit.m(KIN_SPACE_COPY.discuss)}
            loading={collab.busy === "discuss"}
            disabled={busy}
            onPress={() => void collab.discuss()}
          />
          <Text textRole="footnote" className="text-foreground-muted">
            {kit.m(KIN_SPACE_COPY.discussHint)}
          </Text>
        </View>
      ) : null}
      {steps ? (
        <View className="gap-1">
          <Text accessibilityRole="header" textRole="headline">
            {steps.count === null
              ? KIN_WORK_STEPS.title
              : KIN_WORK_STEPS.title + " · " + steps.count}
          </Text>
          {steps.items.map((item) => (
            <View key={item.index + ":" + item.title} className="min-h-12 flex-row items-center">
              <Pressable
                accessibilityRole="checkbox"
                accessibilityState={{ checked: item.done, disabled: !editable || busy }}
                accessibilityLabel={editable ? item.label : item.title}
                disabled={!editable || busy}
                onPress={() => void collab.tick(item.index)}
                className="min-h-12 min-w-0 flex-1 flex-row items-center gap-3 active:opacity-60"
              >
                <Text className={item.done ? "text-foreground-muted line-through" : undefined}>
                  {(item.done ? "✓ " : "○ ") + item.title}
                </Text>
              </Pressable>
              {editable ? (
                <Button
                  tone="text"
                  size="compact"
                  icon="xmark"
                  label={KIN_WORK_STEPS.remove}
                  accessibilityLabel={KIN_WORK_STEPS.remove + ": " + item.title}
                  disabled={busy}
                  onPress={() => void collab.removeStep(item.index)}
                />
              ) : null}
            </View>
          ))}
          {editable ? (
            <View className="gap-2">
              <KinWorkTextField
                label={KIN_WORK_STEPS.add}
                placeholder={KIN_WORK_STEPS.placeholder}
                value={draft}
                disabled={busy}
                onChangeText={(text) => {
                  setDraft(text);
                  setRefused(null);
                }}
              />
              <Button
                tone="outline"
                label={KIN_WORK_STEPS.add}
                disabled={busy || !draft.trim()}
                onPress={add}
              />
            </View>
          ) : null}
          {refused ? (
            <Text accessibilityRole="alert" className="text-danger-foreground">
              {refused}
            </Text>
          ) : null}
        </View>
      ) : null}
      {collab.problem ? (
        <Text accessibilityRole="alert" className="text-danger-foreground">
          {collab.problem}
        </Text>
      ) : null}
    </View>
  );
}
