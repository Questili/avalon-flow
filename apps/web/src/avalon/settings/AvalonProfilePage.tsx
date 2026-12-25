import { AVALON_DEVICE_COPY } from "@t3tools/client-runtime/avalon/avalonDevice";
import {
  AVALON_OWNER_DEVICE_COPY,
  avalonOwnerSignOutCopy,
} from "@t3tools/client-runtime/avalon/avalonDevices";
import type { EnvironmentId } from "@t3tools/contracts";
import { msg, useMessages } from "gt-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { hasDesktopWindowChrome } from "../avalonDesktopWindow";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { isChatOnlySession, signOutThisBrowser } from "../avalonChatOnlySession";
import { AvalonOwnerSignOut } from "../AvalonDevices";
import { endAvalonSession } from "../avalonSessionEnd";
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
 * Settings → Profile: your profile, and last, Sign out of this browser.
 */
export function AvalonProfilePage(props: AvalonSettingsTarget) {
  const me = useAvalonMe(props.environmentId, props.orgId);
  // "This browser" is the session this page was served with; the desktop app owns sign-out in its menu.
  const here = usePrimaryEnvironmentId() === props.environmentId && !hasDesktopWindowChrome;
  return (
    <AvalonSettingsPage>
      {me === null ? (
        <AvalonSettingsSection>
          <AvalonSettingsLoading rows={6} />
        </AvalonSettingsSection>
      ) : (
        <AvalonProfileBody {...props} personId={me} />
      )}
      {/* A teammate's browser is a chat-only session; the desktop app signs out via its own menu. */}
      {!hasDesktopWindowChrome && isChatOnlySession() ? (
        <AvalonTeammateSignOut environmentId={props.environmentId} personId={me} />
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
 * A teammate's sign-out: this browser forgets the team and ends its own session on the host, so a
 * shared computer is left signed out. They stay on the team; only Team removes someone.
 */
function AvalonTeammateSignOut(props: {
  readonly environmentId: EnvironmentId;
  readonly personId: string | null;
}) {
  const m = useMessages();
  const copy = avalonOwnerSignOutCopy("browser", m);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const leave = async () => {
    setBusy(true);
    setFailed(false);
    // Noted before the host is asked: it drops this browser's connection as it answers, and what
    // shows then would tell someone who just left that they were removed.
    rememberAvalonTeammate("left");
    if (await leaveThisBrowser(props.environmentId, props.personId)) return;
    rememberAvalonTeammate(true);
    setBusy(false);
    setFailed(true);
  };
  return (
    <AvalonSettingsSection problem={failed ? m(AVALON_OWNER_DEVICE_COPY.signOutFailed) : null}>
      <AvalonSettingsRow
        title={copy.button}
        wrap
        detail={m(TEAMMATE_SIGN_OUT_ROW)}
        control={
          <Button
            size="sm"
            variant="destructive-outline"
            disabled={busy}
            aria-busy={busy}
            onClick={() => setAsking(true)}
          >
            {m(AVALON_OWNER_DEVICE_COPY.signOutAction)}
          </Button>
        }
      />
      <AvalonConfirm
        ask={
          asking
            ? {
                title: copy.title,
                detail: AVALON_DEVICE_COPY.leave("browser"),
                action: m(AVALON_OWNER_DEVICE_COPY.signOutAction),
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
): Promise<boolean> {
  try {
    // Nothing waiting sends on the way out, and this person's waiting messages go with the team.
    await avalonWaitingWatcher.leave(environmentId, personId, signOutThisBrowser);
  } catch {
    return false;
  }
  announceAvalonSignOut();
  // Signed out: nothing of this session stays in the browser for whoever uses it next.
  await endAvalonSession(environmentId, "sign_out");
  // Replaced, so Back never returns to the signed-out company.
  window.location.replace("/pair");
  return true;
}

const TEAMMATE_SIGN_OUT_ROW = msg("You stay on the team. To be removed from it, ask an owner.");
