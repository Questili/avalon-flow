import { AVALON_DEVICE_COPY } from "@t3tools/client-runtime/avalon/avalonDevice";
import type { EnvironmentId } from "@t3tools/contracts";
import { AVALON_PROFILE_COPY } from "@t3tools/client-runtime/avalon/avalonProfiles";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { hasDesktopWindowChrome } from "../avalonDesktopWindow";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { isChatOnlySession, signOutThisBrowser } from "../avalonChatOnlySession";
import { AvalonOwnerSignOut } from "../AvalonDevices";
import { endAvalonSession } from "../avalonSessionEnd";
import { AvalonBriefsSetting } from "../AvalonBriefs";
import { AvalonConfirm } from "../AvalonConfirm";
import { AvalonProfileBody } from "../AvalonProfileSheet";
import { useAvalonMe } from "../useAvalonMe";
import { announceAvalonSignOut } from "../avalonSignedOutHere";
import { rememberAvalonTeammate } from "../avalonTeammateMark";
import { avalonWaitingWatcher } from "../avalonWaitingWatcher";
import {
  AvalonSettingsLoading,
  AvalonSettingsPage,
  AvalonSettingsRow,
  AvalonSettingsSection,
} from "./AvalonSettingsLayout";
import type { AvalonSettingsTarget } from "./avalonSettingsTarget";

/**
 * Settings → Profile: your profile, your briefs, and last, Leave on a teammate's browser or Sign
 * out on the owner's.
 */
export function AvalonProfilePage(props: AvalonSettingsTarget) {
  const me = useAvalonMe(props.environmentId, props.orgId);
  // "This browser" is the session this page was served with; the desktop app owns sign-out in its menu.
  const here = usePrimaryEnvironmentId() === props.environmentId && !hasDesktopWindowChrome;
  return (
    <AvalonSettingsPage purpose={AVALON_PROFILE_COPY.purpose}>
      {me === null ? (
        <AvalonSettingsSection>
          <AvalonSettingsLoading rows={6} />
        </AvalonSettingsSection>
      ) : (
        <AvalonProfileBody
          {...props}
          personId={me}
          afterProfile={<AvalonBriefsSetting {...props} />}
        />
      )}
      {/* A teammate's browser is a chat-only session; the desktop app signs out via its own menu. */}
      {!hasDesktopWindowChrome && isChatOnlySession() ? (
        <AvalonLeaveTeam environmentId={props.environmentId} personId={me} />
      ) : me !== null && here ? (
        <AvalonOwnerSignOut
          environmentId={props.environmentId}
          orgId={props.orgId}
          personId={me}
          onSignOut={() => leaveThisBrowser(props.environmentId, me)}
        />
      ) : null}
    </AvalonSettingsPage>
  );
}

/**
 * The phone's Leave this team: this browser forgets the team. On the web that ends its own
 * session on the host, so a shared computer is left signed out, and shows the access-ended page.
 */
function AvalonLeaveTeam(props: {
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
      await leaveThisBrowser(props.environmentId, props.personId, () =>
        rememberAvalonTeammate("left"),
      )
    )
      return;
    setBusy(false);
    setFailed(true);
  };
  return (
    <AvalonSettingsSection problem={failed ? AVALON_LEAVE_TEAM.failed : null}>
      <AvalonSettingsRow
        title={AVALON_LEAVE_TEAM.button}
        wrap
        detail={AVALON_LEAVE_TEAM.rowDetail}
        control={
          <Button
            size="sm"
            variant="destructive-outline"
            disabled={busy}
            aria-busy={busy}
            onClick={() => setAsking(true)}
          >
            {AVALON_LEAVE_TEAM.confirm}
          </Button>
        }
      />
      <AvalonConfirm
        ask={
          asking
            ? {
                title: AVALON_LEAVE_TEAM.title,
                detail: AVALON_LEAVE_TEAM.detail,
                action: AVALON_LEAVE_TEAM.confirm,
                destructive: true,
              }
            : null
        }
        onConfirm={() => void leave()}
        onClose={() => setAsking(false)}
      />
    </AvalonSettingsSection>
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
    await avalonWaitingWatcher.leave(environmentId, personId, signOutThisBrowser);
  } catch {
    return false;
  }
  announceAvalonSignOut();
  beforeEnd?.();
  // Signed out: nothing of this session stays in the browser for whoever uses it next.
  await endAvalonSession(environmentId, "sign_out");
  // Replaced, so Back never returns to the signed-out company.
  window.location.replace("/pair");
  return true;
}

const AVALON_LEAVE_TEAM = {
  button: AVALON_DEVICE_COPY.leaveTeam,
  rowDetail: "This browser forgets the team and signs out.",
  title: AVALON_DEVICE_COPY.leaveTeamTitle,
  detail: AVALON_DEVICE_COPY.leave("browser"),
  confirm: "Leave",
  failed: "Couldn't sign this browser out. Nothing changed.",
} as const;
