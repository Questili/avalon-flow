import type { KinChatOpensIn } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useMessages } from "gt-react";

import { useSearchableSetting } from "../../components/settings/settingsSearch";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useAtomCommand } from "../../state/use-atom-command";
import { kinClient } from "../kinClient";
import { useKinProfiles } from "../kinPictures";
import { useKinMe } from "../useKinMe";
import { KIN_CHAT_OPENS_IN } from "../kinChatOpensInCopy";
import { KinSettingsChoice, useKinSettingsSave } from "./KinSettingsControls";
import { KinSettingsLoading, KinSettingsRow, KinSettingsSection } from "./KinSettingsLayout";
import type { KinSettingsTarget } from "./kinSettingsTarget";

/**
 * Where a record or file opened from a chat shows, beside it or in its place, synced across this
 * person's devices on their own Kin profile.
 */
export function KinChatOpensSetting(props: KinSettingsTarget) {
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const me = useKinMe(props.environmentId, props.orgId);
  const result = useKinProfiles(props.environmentId, props.orgId);
  const update = useAtomCommand(kinClient.profileUpdate, { reportFailure: false });
  const saving = useKinSettingsSave();
  const held = result === null ? null : Option.getOrNull(AsyncResult.value(result));
  const profile = held?.profiles.find((one) => one.personId === me) ?? null;
  if (me === null || held === null || profile === null)
    return result !== null && AsyncResult.isFailure(result) ? null : (
      <KinSettingsSection>
        <KinSettingsLoading rows={1} />
      </KinSettingsSection>
    );
  const change = async (chatOpensIn: KinChatOpensIn) => {
    await saving.run("chat-opens-in", m(KIN_CHAT_OPENS_IN.failed), () =>
      update({
        environmentId: props.environmentId,
        input: { orgId: props.orgId, personId: me, chatOpensIn },
      }),
    );
    appAtomRegistry.refresh(
      kinClient.profiles({ environmentId: props.environmentId, input: { orgId: props.orgId } }),
    );
  };
  return (
    <KinSettingsSection
      searchId={searchableSetting("kin-chat-opens-in").id}
      problem={saving.problem}
    >
      <KinSettingsRow
        title={m(KIN_CHAT_OPENS_IN.label)}
        detail={m(KIN_CHAT_OPENS_IN.hint)}
        wrap
        stack
        control={
          <KinSettingsChoice
            label={m(KIN_CHAT_OPENS_IN.label)}
            value={profile.chatOpensIn ?? "side"}
            disabled={saving.busy !== null}
            options={KIN_CHAT_OPENS_IN.options.map((option) => ({
              value: option.value,
              label: m(option.label),
            }))}
            onChange={(next) => void change(next)}
          />
        }
      />
    </KinSettingsSection>
  );
}
