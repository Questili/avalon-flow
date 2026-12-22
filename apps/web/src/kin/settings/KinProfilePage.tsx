import { KIN_DEVICE_COPY } from "@t3tools/client-runtime/kin/kinDevice";
import type { EnvironmentId } from "@t3tools/contracts";
import { KIN_PROFILE_COPY } from "@t3tools/client-runtime/kin/kinProfiles";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { hasDesktopWindowChrome } from "../kinDesktopWindow";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { isChatOnlySession, signOutThisBrowser } from "../kinChatOnlySession";
import { KinOwnerSignOut } from "../KinDevices";
import { endKinSession } from "../kinSessionEnd";
import { KinBriefsSetting } from "../KinBriefs";
import { KinConfirm } from "../KinConfirm";
import { KinProfileBody } from "../KinProfileSheet";
import { useKinMe } from "../useKinMe";
import { announceKinSignOut } from "../kinSignedOutHere";
import { rememberKinTeammate } from "../kinTeammateMark";
import { kinWaitingWatcher } from "../kinWaitingWatcher";
import {
  KinSettingsLoading,
  KinSettingsPage,
  KinSettingsRow,
  KinSettingsSection,
} from "./KinSettingsLayout";
import type { KinSettingsTarget } from "./kinSettingsTarget";

/**
 * Settings → Profile: your profile, your briefs, and last, Leave on a teammate's browser or Sign
 * out on the owner's.
 */
export function KinProfilePage(props: KinSettingsTarget) {
  const me = useKinMe(props.environmentId, props.orgId);
  // "This browser" is the session this page was served with; the desktop app owns sign-out in its menu.
  const here = usePrimaryEnvironmentId() === props.environmentId && !hasDesktopWindowChrome;
  return (
    <KinSettingsPage purpose={KIN_PROFILE_COPY.purpose}>
      {me === null ? (
        <KinSettingsSection>
          <KinSettingsLoading rows={6} />
        </KinSettingsSection>
      ) : (
        <KinProfileBody {...props} personId={me} afterProfile={<KinBriefsSetting {...props} />} />
      )}
      {/* A teammate's browser is a chat-only session; the desktop app signs out via its own menu. */}
      {!hasDesktopWindowChrome && isChatOnlySession() ? (
        <KinLeaveTeam environmentId={props.environmentId} personId={me} />
      ) : me !== null && here ? (
        <KinOwnerSignOut
          environmentId={props.environmentId}
          orgId={props.orgId}
          personId={me}
          onSignOut={() => leaveThisBrowser(props.environmentId, me)}
        />
      ) : null}
    </KinSettingsPage>
  );
}

/**
 * The phone's Leave this team: this browser forgets the team. On the web that ends its own
 * session on the host, so a shared computer is left signed out, and shows the access-ended page.
 */
function KinLeaveTeam(props: {
  readonly environmentId: EnvironmentId;
  readonly personId: string | null;
}) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const leave = async () => {
    setBusy(true);
    setFailed(false);
    // Noted first, so the access-ended page never flashes before "You left this team".
    if (
      await leaveThisBrowser(props.environmentId, props.personId, () => rememberKinTeammate("left"))
    )
      return;
    setBusy(false);
    setFailed(true);
  };
  return (
    <KinSettingsSection problem={failed ? KIN_LEAVE_TEAM.failed : null}>
      <KinSettingsRow
        title={KIN_LEAVE_TEAM.button}
        wrap
        detail={KIN_LEAVE_TEAM.rowDetail}
        control={
          <Button
            size="sm"
            variant="destructive-outline"
            disabled={busy}
            aria-busy={busy}
            onClick={() => setAsking(true)}
          >
            {KIN_LEAVE_TEAM.confirm}
          </Button>
        }
      />
      <KinConfirm
        ask={
          asking
            ? {
                title: KIN_LEAVE_TEAM.title,
                detail: KIN_LEAVE_TEAM.detail,
                action: KIN_LEAVE_TEAM.confirm,
                destructive: true,
              }
            : null
        }
        onConfirm={() => void leave()}
        onClose={() => setAsking(false)}
      />
    </KinSettingsSection>
  );
}

/**
 * Ends this browser's own session on the host and opens the pairing page. False when the host
 * didn't sign it out, so nothing changed.
 */
async function leaveThisBrowser(
  environmentId: EnvironmentId,
  personId: string | null,
  beforeEnd?: () => void,
): Promise<boolean> {
  try {
    // Nothing waiting sends on the way out, and this person's waiting messages go with the team.
    await kinWaitingWatcher.leave(environmentId, personId, signOutThisBrowser);
  } catch {
    return false;
  }
  announceKinSignOut();
  beforeEnd?.();
  // Signed out: nothing of this session stays in the browser for whoever uses it next.
  await endKinSession(environmentId, "sign_out");
  // Replaced, so Back never returns to the signed-out company.
  window.location.replace("/pair");
  return true;
}

const KIN_LEAVE_TEAM = {
  button: KIN_DEVICE_COPY.leaveTeam,
  rowDetail: "This browser forgets the team and signs out.",
  title: KIN_DEVICE_COPY.leaveTeamTitle,
  detail: KIN_DEVICE_COPY.leave("browser"),
  confirm: "Leave",
  failed: "Couldn't sign this browser out. Nothing changed.",
} as const;
