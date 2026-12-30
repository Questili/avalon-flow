import { AVALON_DEVICE_COPY } from "@t3tools/client-runtime/avalon/avalonDevice";
import {
  AVALON_DEVICES_COPY,
  AVALON_OWNER_DEVICE_COPY,
  avalonOwnerSignOutCopy,
} from "@t3tools/client-runtime/avalon/avalonDevices";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg, useMessages } from "gt-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { environmentCatalog } from "../../connection/catalog";
import { isHostedStaticApp } from "../../hostedPairing";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentSessionState } from "../../state/session";
import { signOutThisBrowser } from "../avalonChatOnlySession";
import { avalonClient } from "../avalonClient";
import { AvalonConfirm } from "../AvalonConfirm";
import { hasDesktopWindowChrome } from "../avalonDesktopWindow";
import { AvalonMyDevices, AvalonOwnerSignOut } from "../AvalonDevices";
import { useAvalonProfiles } from "../avalonPictures";
import { isEnvironmentChatOnly } from "../avalonPlacesAtom";
import { AvalonRecoveryCode } from "../AvalonRecoveryCode";
import { endAvalonSession } from "../avalonSessionEnd";
import { avalonSignOutHere } from "../avalonSignOutHere";
import { announceAvalonSignOut } from "../avalonSignedOutHere";
import { AvalonTasksKeysSection } from "../AvalonTasksKeys";
import { rememberAvalonTeammate } from "../avalonTeammateMark";
import { avalonWaitingWatcher } from "../avalonWaitingWatcher";
import { useAvalonMe } from "../useAvalonMe";
import {
  AvalonSettingsLoadFailed,
  AvalonSettingsLoading,
  AvalonSettingsPage,
  AvalonSettingsRow,
  AvalonSettingsSection,
} from "./AvalonSettingsLayout";
import type { AvalonSettingsTarget } from "./avalonSettingsTarget";

/**
 * Settings → Devices & sign-in: what is signed in as you and the way to link one more, the code
 * that gets you back in, the keys your coding agents hold, and last, Sign out of this browser.
 */
export function AvalonDevicesPage(props: AvalonSettingsTarget) {
  const { environmentId, orgId } = props;
  const m = useMessages();
  const me = useAvalonMe(environmentId, orgId);
  // Whose devices are the computer's own pairings: the owner's link and Remove work differently.
  const result = useAvalonProfiles(environmentId, orgId);
  const people = Option.getOrNull(AsyncResult.value(result));
  // "This browser" is the primary session or a hosted web connection; desktop owns sign-out in its menu.
  const primary = usePrimaryEnvironmentId() === environmentId;
  const canSignOut = !hasDesktopWindowChrome && (primary || isHostedStaticApp());
  const session = useEnvironmentSessionState(environmentId).data;
  const chatOnlyHere = isEnvironmentChatOnly(session);
  return (
    <AvalonSettingsPage>
      {me === null || people === null ? (
        <AvalonSettingsSection>
          {AsyncResult.isFailure(result) ? (
            <AvalonSettingsLoadFailed
              onRetry={() =>
                appAtomRegistry.refresh(avalonClient.profiles({ environmentId, input: { orgId } }))
              }
            >
              {m(AVALON_DEVICES_COPY.loadFailed)}
            </AvalonSettingsLoadFailed>
          ) : (
            <AvalonSettingsLoading rows={4} />
          )}
        </AvalonSettingsSection>
      ) : (
        <>
          <AvalonMyDevices {...props} personId={me} owner={people.ownerPersonId === me} />
          <AvalonRecoveryCode {...props} />
          <AvalonTasksKeysSection
            {...props}
            personId={me}
            holder={null}
            searchId="avalon-coding-agent-keys"
          />
        </>
      )}
      {/* A teammate's browser is a chat-only session; the desktop app signs out via its own menu. */}
      {canSignOut && chatOnlyHere ? (
        <AvalonTeammateSignOut environmentId={environmentId} personId={me} primary={primary} />
      ) : canSignOut && me !== null ? (
        <AvalonOwnerSignOut
          {...props}
          personId={me}
          onSignOut={() => leaveThisBrowser(environmentId, me, primary)}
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
  readonly primary: boolean;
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
    if (props.primary) rememberAvalonTeammate("left");
    if (await leaveThisBrowser(props.environmentId, props.personId, props.primary)) return;
    if (props.primary) rememberAvalonTeammate(true);
    setBusy(false);
    setFailed(true);
  };
  return (
    <AvalonSettingsSection
      searchId="avalon-leave-team"
      problem={failed ? m(AVALON_OWNER_DEVICE_COPY.signOutFailed) : null}
    >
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
 * Ends this browser's own session on the host. On a host-served primary session, opens `/pair`;
 * on the hosted web app, revokes on that connected host and removes it from the catalog.
 * False when the host didn't sign it out, so nothing changed.
 */
async function leaveThisBrowser(
  environmentId: EnvironmentId,
  personId: string | null,
  primary: boolean,
): Promise<boolean> {
  const signOutRemote = async () => {
    const result = await runAtomCommand(
      appAtomRegistry,
      avalonSignOutHere,
      { environmentId, input: null },
      { reportFailure: false, reportDefect: false },
    );
    if (!AsyncResult.isSuccess(result)) throw new Error("Sign-out failed.");
  };
  try {
    // Nothing waiting sends on the way out, and this person's waiting messages go with the team.
    await avalonWaitingWatcher.leave(
      environmentId,
      personId,
      primary ? signOutThisBrowser : signOutRemote,
    );
  } catch {
    return false;
  }
  if (primary) announceAvalonSignOut();
  // Signed out: nothing of this session stays in the browser for whoever uses it next.
  await endAvalonSession(environmentId, "sign_out");
  if (primary) {
    // Replaced, so Back never returns to the signed-out company.
    window.location.replace("/pair");
  } else {
    await runAtomCommand(appAtomRegistry, environmentCatalog.remove, environmentId, {
      reportFailure: false,
      reportDefect: false,
    });
  }
  return true;
}

const TEAMMATE_SIGN_OUT_ROW = msg("You stay on the team. To be removed from it, ask an owner.");
