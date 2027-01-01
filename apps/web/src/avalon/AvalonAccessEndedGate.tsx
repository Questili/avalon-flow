import { useAtomValue } from "@effect/atom-react";
import { useRouteContext } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "../components/ui/button";
import { StandalonePage, StandalonePageHeader } from "../components/ui/standalone-page";
import { peekPairingTokenFromUrl } from "../environments/primary";
import { fetchSessionState } from "../environments/primary/auth";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { avalonPrimaryAccessEndedAtom, avalonPrimaryDroppedAtom } from "./avalonPrimaryAccessEnded";
import { AvalonRecoveryEntry } from "./AvalonRecoveryEntry";
import { onAvalonSignOutElsewhere } from "./avalonSignedOutHere";
import { leftAvalonTeam, wasAvalonTeammate } from "./avalonTeammateMark";
import { avalonCachedOrgs } from "./useAvalonHost";

// Lazy: the sweep reaches the outbox, which a host that never ends a session need not load.
const loadAvalonSessionEnd = () => import("./avalonSessionEnd");
const startAvalonSessionEnds = () =>
  void loadAvalonSessionEnd().then((ends) => ends.startAvalonSessionEnds());

/** An Avalon teammate whose session ended hears that, and whom to ask, before any pairing form. */
function AvalonAccessEndedGate(props: { readonly children: ReactNode }) {
  const [ended] = useState(() => wasAvalonTeammate() && peekPairingTokenFromUrl() === null);
  const [left] = useState(leftAvalonTeam);
  const [pairAnyway, setPairAnyway] = useState(false);
  if (!ended || pairAnyway) return props.children;
  return (
    <AvalonAccessEndedPage left={left}>
      <Button variant="ghost" size="sm" className="mt-6" onClick={() => setPairAnyway(true)}>
        <T>Sign in with a code instead</T>
      </Button>
    </AvalonAccessEndedPage>
  );
}

/** T3's pairing page, behind the gate wherever it would ask for a pairing token. */
export function withAvalonAccessEndedGate(PairPage: () => ReactNode) {
  return function AvalonGatedPairPage() {
    const { authGateState } = useRouteContext({ from: "/pair" });
    if (authGateState?.status !== "requires-auth") return <PairPage />;
    return (
      <AvalonRecoveryEntry>
        <AvalonAccessEndedGate>
          <PairPage />
        </AvalonAccessEndedGate>
      </AvalonRecoveryEntry>
    );
  };
}

/**
 * The owner's app until this browser's session on its host ends elsewhere: then nothing of the
 * company stays on screen, what the browser held of the session goes, and the pairing page opens.
 */
export function AvalonOwnerSessionGate(props: {
  readonly children: ReactNode;
  /** Where the browser goes once it ended; the pairing page unless a test says otherwise. */
  readonly onEnded?: () => void;
  /** Whether the host still has this browser signed in; T3 Code's session read unless a test says otherwise. */
  readonly signedIn?: () => Promise<boolean>;
}) {
  const environmentId = useAtomValue(avalonPrimaryAccessEndedAtom);
  const primary = useAtomValue(primaryEnvironmentIdAtom);
  const leaving = useRef(false);
  const dropped = useAtomValue(avalonPrimaryDroppedAtom);
  const [endedHere, setEndedHere] = useState(false);
  const ended = environmentId !== null || endedHere;
  const { onEnded, signedIn = stillSignedIn } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for another tab of this browser signing out, which clears the cookie this tab uses
  useEffect(() => {
    if (primary === null) return;
    return onAvalonSignOutElsewhere(() => setEndedHere(true));
  }, [primary]);
  // A browser removed from another device only loses its socket: ask the host once per drop.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the host whether this browser is still signed in when its connection drops
  useEffect(() => {
    if (dropped === null) return;
    let current = true;
    void signedIn().then(
      (yes) => {
        if (current && !yes) setEndedHere(true);
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [dropped, signedIn]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- leaves the page once this browser's session ended
  useEffect(() => {
    if (!ended || leaving.current) return;
    leaving.current = true;
    const leave = () => {
      if (onEnded === undefined) window.location.replace("/pair");
      else onEnded();
    };
    // A storage note or signed-out session read need not change the connection or inbox.
    if (environmentId === null && primary !== null) {
      void loadAvalonSessionEnd()
        .then(({ endAvalonSession }) => endAvalonSession(primary, "sign_out"))
        .then(leave, leave);
    } else {
      startAvalonSessionEnds();
      leave();
    }
  }, [ended, environmentId, primary, onEnded]);
  return ended ? null : props.children;
}

/** Whether the host still has this browser signed in; unknown (unreachable) throws. */
const stillSignedIn = async () => (await fetchSessionState()).authenticated;

/** Covers the authenticated teammate shell, so its chat, sheets and settings unmount together. */
export function AvalonLiveAccessEndedGate({ view }: { readonly view: ReactNode }) {
  const environmentId = useAtomValue(avalonPrimaryAccessEndedAtom);
  // A reload straight onto this page never mounts the chat that starts the sweep; this browser's
  // copy of the ended session must still go.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the app registry's session-end listener, which sweeps this browser's storage
  useEffect(() => {
    if (environmentId !== null) startAvalonSessionEnds();
  }, [environmentId]);
  if (environmentId === null) return view;
  const company = avalonCachedOrgs(environmentId)?.orgs[0]?.name;
  return <AvalonAccessEndedPage company={company} left={leftAvalonTeam()} />;
}

function AvalonAccessEndedPage(props: {
  readonly company?: string | undefined;
  readonly left?: boolean;
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const { left } = props;
  const company = props.company ?? "Avalon Flow";
  const title = left ? gt`You left this team` : gt`Your access to ${{ company }} has ended`;
  const description = left
    ? gt`This browser is signed out of your team's Avalon Flow. To come back, ask whoever runs it for a new invite link: opening it brings you back with your chats and tasks.`
    : gt`Whoever runs your team's Avalon Flow removed your access or signed this browser out. Ask them for a new invite link: opening it brings you back with your chats and tasks.`;
  return (
    <StandalonePage>
      <StandalonePageHeader title={title} description={description} />
      {props.children}
    </StandalonePage>
  );
}
