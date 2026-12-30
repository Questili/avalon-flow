import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_CHATS_SETTLE,
  AVALON_CHATS_SETTLE_OPTIONS,
  avalonChatsSettleAfterHours,
} from "@t3tools/client-runtime/avalon/avalonChatListRows";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonChatsSettleAfterHours,
  AvalonPeopleProfilesResult,
} from "@t3tools/contracts/avalonPeople";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { Menu } from "./components/AvalonMenu";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "../settings/components/SettingsSection";
import { avalonClient } from "./state/avalonClient";

/**
 * How long a read chat stays up in Chats before moving under Settled, synced across this
 * person's devices on their own Avalon profile.
 */
export function AvalonChatsSettleRows(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly profiles: AvalonPeopleProfilesResult;
  readonly personId: AvalonPersonId;
}) {
  const m = useMessages();
  const update = useAtomCommand(avalonClient.profileUpdate, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const profile = props.profiles.profiles.find((one) => one.personId === props.personId);
  if (profile === undefined) return null;
  const selected = avalonChatsSettleAfterHours(profile);
  const selectedLabel =
    AVALON_CHATS_SETTLE_OPTIONS.find((option) => option.hours === selected)?.label ??
    AVALON_CHATS_SETTLE_OPTIONS[2]!.label;
  const change = async (chatsSettleAfterHours: AvalonChatsSettleAfterHours) => {
    setBusy(true);
    setProblem(null);
    const outcome = await update({
      environmentId: props.environmentId,
      input: { orgId: props.orgId, personId: profile.personId, chatsSettleAfterHours },
    });
    setBusy(false);
    if (!AsyncResult.isSuccess(outcome))
      setProblem(
        avalonFailureText(
          squashAtomCommandFailure(outcome),
          m(AVALON_CHATS_SETTLE.failed),
          undefined,
          m,
        ),
      );
    appAtomRegistry.refresh(
      avalonClient.profiles({ environmentId: props.environmentId, input: { orgId: props.orgId } }),
    );
  };
  return (
    <SettingsSection title={m(AVALON_CHATS_SETTLE.section)} footer={m(AVALON_CHATS_SETTLE.hint)}>
      <Menu
        accessible
        accessibilityRole="button"
        accessibilityLabel={`${m(AVALON_CHATS_SETTLE.label)}, ${m(selectedLabel)}`}
        title={m(AVALON_CHATS_SETTLE.label)}
        actions={AVALON_CHATS_SETTLE_OPTIONS.map((option) => ({
          id: String(option.hours),
          title: m(option.label),
          state: option.hours === selected ? "on" : "off",
        }))}
        onPressAction={({ nativeEvent: { event } }) => {
          const picked = AVALON_CHATS_SETTLE_OPTIONS.find(
            (option) => String(option.hours) === event,
          );
          if (picked !== undefined && picked.hours !== selected && !busy) {
            void change(picked.hours);
          }
        }}
      >
        <View pointerEvents="none">
          <ListRowLayout
            icon="clock"
            label={m(AVALON_CHATS_SETTLE.label)}
            detail={m(selectedLabel)}
            disabled={busy}
            accessory={
              <SymbolView
                name="chevron.down"
                size={13}
                tintColorClassName="accent-icon-muted"
                type="monochrome"
                weight="semibold"
              />
            }
          />
        </View>
      </Menu>
      {problem === null ? null : (
        <Text textRole="footnote" className="px-4 pb-3 text-danger-foreground">
          {problem}
        </Text>
      )}
    </SettingsSection>
  );
}
