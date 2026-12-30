import {
  AVALON_CHATS_SETTLE,
  AVALON_CHATS_SETTLE_OPTIONS,
  avalonChatsSettleAfterHours,
} from "@t3tools/client-runtime/avalon/avalonChatListRows";
import type { AvalonChatsSettleAfterHours } from "@t3tools/contracts/avalonPeople";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMessages } from "gt-react";

import { useSearchableSetting } from "../../components/settings/settingsSearch";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useAtomCommand } from "../../state/use-atom-command";
import { avalonClient } from "../avalonClient";
import { useAvalonProfiles } from "../avalonPictures";
import { useAvalonMe } from "../useAvalonMe";
import { AvalonSettingsChoice, useAvalonSettingsSave } from "./AvalonSettingsControls";
import {
  AvalonSettingsLoading,
  AvalonSettingsRow,
  AvalonSettingsSection,
} from "./AvalonSettingsLayout";
import type { AvalonSettingsTarget } from "./avalonSettingsTarget";

/**
 * How long a read chat stays up in Chats before moving under Settled, synced across this
 * person's devices on their own Avalon profile.
 */
export function AvalonChatsSettleSetting(props: AvalonSettingsTarget) {
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const me = useAvalonMe(props.environmentId, props.orgId);
  const result = useAvalonProfiles(props.environmentId, props.orgId);
  const update = useAtomCommand(avalonClient.profileUpdate, { reportFailure: false });
  const saving = useAvalonSettingsSave();
  const held = result === null ? null : Option.getOrNull(AsyncResult.value(result));
  const profile = held?.profiles.find((one) => one.personId === me) ?? null;
  if (me === null || held === null || profile === null)
    return result !== null && AsyncResult.isFailure(result) ? null : (
      <AvalonSettingsSection title={m(AVALON_CHATS_SETTLE.section)}>
        <AvalonSettingsLoading rows={1} />
      </AvalonSettingsSection>
    );
  const hours = avalonChatsSettleAfterHours(profile);
  const change = async (chatsSettleAfterHours: AvalonChatsSettleAfterHours) => {
    await saving.run("settle-after", m(AVALON_CHATS_SETTLE.failed), () =>
      update({
        environmentId: props.environmentId,
        input: { orgId: props.orgId, personId: me, chatsSettleAfterHours },
      }),
    );
    appAtomRegistry.refresh(
      avalonClient.profiles({ environmentId: props.environmentId, input: { orgId: props.orgId } }),
    );
  };
  return (
    <AvalonSettingsSection
      searchId={searchableSetting("avalon-settle-read-chats").id}
      title={m(AVALON_CHATS_SETTLE.section)}
      problem={saving.problem}
    >
      <AvalonSettingsRow
        title={m(AVALON_CHATS_SETTLE.label)}
        detail={m(AVALON_CHATS_SETTLE.hint)}
        wrap
        stack
        control={
          <AvalonSettingsChoice
            label={m(AVALON_CHATS_SETTLE.label)}
            value={String(hours)}
            disabled={saving.busy !== null}
            options={AVALON_CHATS_SETTLE_OPTIONS.map((option) => ({
              value: String(option.hours),
              label: m(option.label),
            }))}
            onChange={(next) => {
              const picked = AVALON_CHATS_SETTLE_OPTIONS.find(
                (option) => String(option.hours) === next,
              );
              if (picked !== undefined) void change(picked.hours);
            }}
          />
        }
      />
    </AvalonSettingsSection>
  );
}
