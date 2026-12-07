import { useAtomValue } from "@effect/atom-react";
import { useRouteContext } from "@tanstack/react-router";
import { AsyncResult, Atom } from "effect/reactivity";
import { T, useGT } from "gt-react";
import { type ReactNode, useState } from "react";
import { Button } from "../components/ui/button";
import { StandalonePage, StandalonePageHeader } from "../components/ui/standalone-page";
import { peekPairingTokenFromUrl } from "../environments/primary";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { kinClient } from "./kinClient";
import { leftKinTeam, wasKinTeammate } from "./kinTeammateMark";
import { kinCachedOrgs } from "./useKinHost";

/** A Kin teammate whose session ended hears that, and whom to ask, before any pairing form. */
function KinAccessEndedGate(props: { readonly children: ReactNode }) {
  const [ended] = useState(() => wasKinTeammate() && peekPairingTokenFromUrl() === null);
  const [left] = useState(leftKinTeam);
  const [pairAnyway, setPairAnyway] = useState(false);
  if (!ended || pairAnyway) return props.children;
  return (
    <KinAccessEndedPage left={left}>
      <Button variant="ghost" size="sm" className="mt-6" onClick={() => setPairAnyway(true)}>
        <T>Pair with a token instead</T>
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
      <KinAccessEndedGate>
        <PairPage />
      </KinAccessEndedGate>
    );
  };
}

const primaryAccessEnded = Atom.make((get) => {
  const environmentId = get(primaryEnvironmentIdAtom);
  if (environmentId === null) return null;
  const inbox = get(kinClient.inbox({ environmentId, input: {} }));
  return AsyncResult.getOrElse(inbox, () => null)?.access === "ended" ? environmentId : null;
});

/** Covers the authenticated teammate shell, so its chat, sheets and settings unmount together. */
export function KinLiveAccessEndedGate({ view }: { readonly view: ReactNode }) {
  const environmentId = useAtomValue(primaryAccessEnded);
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
  const { company, left } = props;
  const title = left
    ? gt`You left this team`
    : company === undefined
      ? gt`Your access to Avalon Flow has ended`
      : gt`Your access to ${{ company }} has ended`;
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
