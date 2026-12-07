import { useAtomValue } from "@effect/atom-react";
import { useRouteContext } from "@tanstack/react-router";
import { AsyncResult, Atom } from "effect/reactivity";
import { T, Var } from "gt-react";
import { type ReactNode, useState } from "react";
import { Button } from "../components/ui/button";
import { StandalonePage, StandalonePageHeader } from "../components/ui/standalone-page";
import { peekPairingTokenFromUrl } from "../environments/primary";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { kinClient } from "./kinClient";
import { kinAccessEnded, wasKinTeammate } from "./kinTeammateMark";
import { kinCachedOrgs } from "./useKinHost";

/** A Kin teammate whose session ended hears that, and whom to ask, before any pairing form. */
function KinAccessEndedGate(props: { readonly children: ReactNode }) {
  const [ended] = useState(() => wasKinTeammate() && peekPairingTokenFromUrl() === null);
  const [pairAnyway, setPairAnyway] = useState(false);
  if (!ended || pairAnyway) return props.children;
  return (
    <KinAccessEndedPage>
      <Button variant="ghost" size="sm" className="mt-6" onClick={() => setPairAnyway(true)}>
        Pair with a token instead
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
  readonly children?: ReactNode;
}) {
  const copy = kinAccessEnded();
  const title =
    props.company === undefined ? (
      copy.title
    ) : (
      <T>
        Your access to <Var>{props.company}</Var> has ended
      </T>
    );
  return (
    <StandalonePage>
      <StandalonePageHeader title={title} description={copy.detail} />
      {props.children}
    </StandalonePage>
  );
}
