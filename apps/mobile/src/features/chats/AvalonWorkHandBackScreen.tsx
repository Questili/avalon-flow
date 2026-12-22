import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { AVALON_WORK_HAND_BACK } from "@t3tools/client-runtime/avalon/avalonWork";
import { EnvironmentId, AvalonOrgId, AvalonRecordKey } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult } from "effect/reactivity";
import { useState, useRef, type ComponentRef } from "react";
import { TextInput, View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ListSection } from "../../components/ui/ListSection";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { AvalonScrollView } from "./components/AvalonScrollView";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAtomCommand } from "../../state/use-atom-command";
import { avalonClient } from "./state/avalonClient";
import {
  AvalonMissingLink,
  AvalonWorkFieldBox,
  useAvalonAskBeforeDiscard,
} from "./components/AvalonWorkPieces";

export type AvalonWorkHandBackParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly task: string;
  /** Who it goes back to, as the task shows them. */
  readonly to: string;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);
const decodeKey = Schema.decodeUnknownOption(AvalonRecordKey);

/** The holder gives a task back to whoever gave it, saying why if they like. */
export function AvalonWorkHandBackScreen({ route }: StaticScreenProps<AvalonWorkHandBackParams>) {
  const reasonField = useRef<ComponentRef<typeof TextInput>>(null);
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  const key = Option.getOrNull(decodeKey(route.params.task));
  const handBack = useAtomCommand(avalonClient.workHandBack, { reportFailure: false });
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  // Back, the ✕ or a swipe with a reason typed asks before it goes, as the app's other forms do.
  const leave = useAvalonAskBeforeDiscard(note.trim() !== "");
  const close = () => navigation.goBack();
  const send = async () => {
    if (environmentId === null || orgId === null || key === null || pending) return;
    setPending(true);
    setFailed(false);
    const trimmed = note.trim();
    const outcome = await handBack({
      environmentId,
      input: { orgId, key, ...(trimmed === "" ? {} : { note: trimmed }) },
    });
    setPending(false);
    if (AsyncResult.isFailure(outcome)) {
      setFailed(true);
      return;
    }
    appAtomRegistry.refresh(avalonClient.workItem({ environmentId, input: { orgId, key } }));
    leave();
    // Off the task too: once it is back, it may no longer be one they see.
    navigation.dispatch(StackActions.pop(2));
  };
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar title={AVALON_WORK_HAND_BACK.title} onClose={close} />
      <ScreenContent surface="screen">
        <AvalonScrollView
          automaticallyAdjustKeyboardInsets
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
        >
          {environmentId === null || orgId === null || key === null ? (
            <AvalonMissingLink
              title="This link doesn't name a task"
              kind="task"
              environmentId={environmentId}
              orgId={orgId}
              recordKey={key}
            />
          ) : (
            <>
              {failed ? <ErrorBanner message={AVALON_WORK_HAND_BACK.failed} /> : null}
              <Text textRole="body" className="px-2 text-foreground">
                {AVALON_WORK_HAND_BACK.detail(route.params.to)}
              </Text>
              <ListSection>
                <AvalonWorkFieldBox label={AVALON_WORK_HAND_BACK.reasonLabel} input={reasonField}>
                  <TextInput
                    ref={reasonField}
                    accessibilityLabel={AVALON_WORK_HAND_BACK.reasonLabel}
                    value={note}
                    editable={!pending}
                    autoFocus
                    multiline
                    maxLength={280}
                    onChangeText={setNote}
                    textAlignVertical="top"
                    placeholderTextColorClassName="accent-placeholder"
                    className="min-h-20 font-sans text-base text-foreground"
                  />
                </AvalonWorkFieldBox>
              </ListSection>
              <Button
                tone="primary"
                fullWidth
                label={AVALON_WORK_HAND_BACK.confirm}
                loading={pending}
                onPress={() => void send()}
              />
            </>
          )}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}
