import { useAtomValue } from "@effect/atom-react";
import { useRouteContext } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { type ReactNode, useEffect, useState } from "react";
import { Button } from "../components/ui/button";
import { StandalonePage, StandalonePageHeader } from "../components/ui/standalone-page";
import { peekPairingTokenFromUrl } from "../environments/primary";
import { kinPrimaryAccessEndedAtom } from "./kinPrimaryAccessEnded";
import { KinRecoveryEntry } from "./KinRecoveryCode";
import { leftKinTeam, wasKinTeammate } from "./kinTeammateMark";
import { kinCachedOrgs } from "./useKinHost";

// Lazy: the sweep reaches the outbox, which a host that never ends a session need not load.
const startKinSessionEnds = () =>
  void import("./kinSessionEnd").then((ends) => ends.startKinSessionEnds());

/** A Kin teammate whose session ended hears that, and whom to ask, before any pairing form. */
function KinAccessEndedGate(props: { readonly children: ReactNode }) {
  const [ended] = useState(() => wasKinTeammate() && peekPairingTokenFromUrl() === null);
  const [left] = useState(leftKinTeam);
  const [pairAnyway, setPairAnyway] = useState(false);
  if (!ended || pairAnyway) return props.children;
  return (
    <KinAccessEndedPage left={left}>
      <Button variant="ghost" size="sm" className="mt-6" onClick={() => setPairAnyway(true)}>
        <T>Sign in with a code instead</T>
      </Button>
    </KinAccessEndedPage>
  );
}

/** T3's pairing page, behind the gate wherever it would ask for a pairing token. */
export function withKinAccessEndedGate(PairPage: () => ReactNode) {
  return function KinGatedPairPage() {
    const { authGateState } = useRouteContext({ from: "/pair" });
    if (authGateState?.status !== "requires-auth") return <PairPage />;
    return (
      <KinRecoveryEntry>
        <KinAccessEndedGate>
          <PairPage />
        </KinAccessEndedGate>
      </KinRecoveryEntry>
    );
  };
}

/** Covers the authenticated teammate shell, so its chat, sheets and settings unmount together. */
export function KinLiveAccessEndedGate({ view }: { readonly view: ReactNode }) {
  const environmentId = useAtomValue(kinPrimaryAccessEndedAtom);
  // A reload straight onto this page never mounts the chat that starts the sweep; this browser's
  // copy of the ended session must still go.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the app registry's session-end listener, which sweeps this browser's storage
  useEffect(() => {
    if (environmentId !== null) startKinSessionEnds();
  }, [environmentId]);
  if (environmentId === null) return view;
  const company = kinCachedOrgs(environmentId)?.orgs[0]?.name;
  return <KinAccessEndedPage company={company} />;
}

function KinAccessEndedPage(props: {
  readonly company?: string | undefined;
  readonly left?: boolean;
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const { left } = props;
  const company = props.company ?? "Avalon Flow";
  const title = left ? gt`You left this team` : gt`Your access to ${{ company }} has ended`;
  const description = left
    ? gt`This browser is signed out of your team's Avalon Flow. To come back, ask whoever runs it for a new join link: opening it brings you back with your chats and tasks.`
    : gt`Whoever runs your team's Avalon Flow removed your access or signed this browser out. Ask them for a new join link: opening it brings you back with your chats and tasks.`;
  return (
    <StandalonePage>
      <StandalonePageHeader title={title} description={description} />
      {props.children}
    </StandalonePage>
  );
}
