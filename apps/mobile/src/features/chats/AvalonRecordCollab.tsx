import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import {
  avalonSpaceRecordCollab,
  type AvalonSpaceRecordCollabTarget,
} from "@t3tools/client-runtime/avalon/avalonSpaceRecordActions";
import { AVALON_WORK_STEPS } from "@t3tools/client-runtime/avalon/avalonWork";
import { useAvalonSpaceRecordCollab } from "@t3tools/client-runtime/avalon/react/avalonSpaceRecordCollab";
import { useState } from "react";
import { Pressable, TextInput, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { IconButton } from "../../components/ui/IconButton";
import { avalonHookApp } from "./state/avalonHookApp";
import type { AvalonSpaceKit } from "./state/avalonSpaceKit";
import { avalonListsOf, useAvalonLists } from "./state/useAvalonMoney";
import { useAvalonOpenChat } from "./state/useAvalonOpenChat";

/** A custom record's Discuss and checklist, as its list turns them on. */
export default function AvalonRecordCollab({
  kit,
  record,
}: {
  kit: AvalonSpaceKit;
  record: AvalonSpaceRecordCollabTarget;
}) {
  const lists = useAvalonLists(kit.target, { enabled: true });
  const def = avalonListsOf(lists).find((one) => one.list === record.registerId);
  const openChat = useAvalonOpenChat();
  const collab = useAvalonSpaceRecordCollab(avalonHookApp, record, kit.m, (chatId) =>
    openChat(record.environmentId, record.orgId, chatId),
  );
  const shown = avalonSpaceRecordCollab(record, def);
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
            label={kit.m(AVALON_SPACE_COPY.discuss)}
            loading={collab.busy === "discuss"}
            disabled={busy}
            onPress={() => void collab.discuss()}
          />
          <Text textRole="footnote" className="text-foreground-muted">
            {kit.m(AVALON_SPACE_COPY.discussHint)}
          </Text>
        </View>
      ) : null}
      {steps ? (
        <View className="gap-1">
          <Text accessibilityRole="header" textRole="headline">
            {steps.count === null
              ? AVALON_WORK_STEPS.title
              : AVALON_WORK_STEPS.title + " · " + steps.count}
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
                  accessibilityLabel={AVALON_WORK_STEPS.remove + ": " + item.title}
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
                  placeholder={AVALON_WORK_STEPS.placeholder}
                  placeholderTextColorClassName="accent-placeholder"
                  accessibilityLabel={AVALON_WORK_STEPS.add}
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
                accessibilityLabel={AVALON_WORK_STEPS.add}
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
