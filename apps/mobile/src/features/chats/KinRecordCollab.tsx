import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import {
  kinSpaceRecordCollab,
  type KinSpaceRecordCollabTarget,
} from "@t3tools/client-runtime/kin/kinSpaceRecordActions";
import { KIN_WORK_STEPS } from "@t3tools/client-runtime/kin/kinWork";
import { useKinSpaceRecordCollab } from "@t3tools/client-runtime/kin/react/kinSpaceRecordCollab";
import { useState } from "react";
import { Pressable, TextInput, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { IconButton } from "../../components/ui/IconButton";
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
    void collab.addStep(draft).then((problem) => {
      if (problem === undefined) return;
      setRefused(problem);
      if (problem === null) setDraft((text) => (text === draft ? "" : text));
    });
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
                <SymbolView
                  name={item.done ? "checkmark.circle.fill" : "circle"}
                  size={20}
                  tintColorClassName={item.done ? "accent-primary" : "accent-icon"}
                />
                <Text
                  className={
                    item.done
                      ? "min-w-0 flex-1 text-foreground-muted line-through"
                      : "min-w-0 flex-1 text-foreground"
                  }
                >
                  {item.title}
                </Text>
              </Pressable>
              {editable ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={KIN_WORK_STEPS.remove + ": " + item.title}
                  disabled={busy}
                  onPress={() => void collab.removeStep(item.index)}
                  className="min-h-11 min-w-11 items-center justify-center active:opacity-60"
                >
                  <SymbolView
                    name="xmark"
                    size={14}
                    tintColorClassName="accent-danger-foreground"
                  />
                </Pressable>
              ) : null}
            </View>
          ))}
          {editable ? (
            <View className="flex-row items-center gap-2 pt-1">
              <View className="min-h-11 min-w-0 flex-1 justify-center rounded-xl border border-border bg-input px-3">
                <TextInput
                  placeholder={KIN_WORK_STEPS.placeholder}
                  placeholderTextColorClassName="accent-placeholder"
                  accessibilityLabel={KIN_WORK_STEPS.add}
                  value={draft}
                  editable={!busy}
                  returnKeyType="done"
                  textAlignVertical="center"
                  onSubmitEditing={add}
                  onChangeText={(text) => {
                    setDraft(text);
                    setRefused(null);
                  }}
                  className="min-h-11 py-0 font-sans text-foreground"
                  style={{ fontSize: 16 }}
                />
              </View>
              <IconButton
                icon="plus"
                accessibilityLabel={KIN_WORK_STEPS.add}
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
