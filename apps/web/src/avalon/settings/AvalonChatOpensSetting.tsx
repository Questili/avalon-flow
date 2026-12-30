import type { AvalonChatOpensIn } from "@t3tools/contracts/avalonPeople";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMessages } from "gt-react";

import { useSearchableSetting } from "../../components/settings/settingsSearch";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useAtomCommand } from "../../state/use-atom-command";
import { avalonClient } from "../avalonClient";
import { useAvalonProfiles } from "../avalonPictures";
import { useAvalonMe } from "../useAvalonMe";
import { AVALON_CHAT_OPENS_IN } from "../avalonChatOpensInCopy";
import { AvalonSettingsChoice, useAvalonSettingsSave } from "./AvalonSettingsControls";
import {
  AvalonSettingsLoading,
  AvalonSettingsRow,
  AvalonSettingsSection,
} from "./AvalonSettingsLayout";
import type { AvalonSettingsTarget } from "./avalonSettingsTarget";

/**
 * Where records and files open from chats and Spaces, synced across this
 * person's devices on their own Avalon profile.
 */
export function AvalonChatOpensSetting(props: AvalonSettingsTarget) {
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
      <AvalonSettingsSection>
        <AvalonSettingsLoading rows={1} />
      </AvalonSettingsSection>
    );
  const change = async (chatOpensIn: AvalonChatOpensIn) => {
    await saving.run("chat-opens-in", m(AVALON_CHAT_OPENS_IN.failed), () =>
      update({
        environmentId: props.environmentId,
        input: { orgId: props.orgId, personId: me, chatOpensIn },
      }),
    );
    appAtomRegistry.refresh(
      avalonClient.profiles({ environmentId: props.environmentId, input: { orgId: props.orgId } }),
    );
  };
  return (
    <AvalonSettingsSection
      searchId={searchableSetting("avalon-chat-opens-in").id}
      problem={saving.problem}
    >
      <AvalonSettingsRow
        title={m(AVALON_CHAT_OPENS_IN.label)}
        detail={m(AVALON_CHAT_OPENS_IN.hint)}
        wrap
        stack
        control={
          <AvalonSettingsChoice
            label={m(AVALON_CHAT_OPENS_IN.label)}
            value={profile.chatOpensIn ?? "side"}
            disabled={saving.busy !== null}
            options={AVALON_CHAT_OPENS_IN.options.map((option) => ({
              value: option.value,
              label: m(option.label),
            }))}
            onChange={(next) => void change(next)}
          />
        }
      />
    </AvalonSettingsSection>
  );
}
