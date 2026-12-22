import { avalonJoinReadProblem } from "@t3tools/client-runtime/avalon/avalonJoin";
import { AVALON_NO_HOST } from "@t3tools/client-runtime/avalon/avalonScreenState";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { inspectAvalonJoinLink } from "@t3tools/shared/avalonJoinLink";
import { useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { useGT, useMessages } from "gt-react";

import { AddEnvironmentDialog } from "../components/settings/AddEnvironmentDialog";
import { Alert, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "../components/ui/empty";
import { Input } from "../components/ui/input";
import { connectPairing as connectPairingAtom } from "../connection/onboarding";
import { isHostedStaticApp } from "../hostedPairing";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { useEnvironments } from "../state/environments";
import { useAtomCommand } from "../state/use-atom-command";
import { useAvalonSignedOutHost } from "./avalonSignedOutHostState";
import { AvalonRecoveryAddressEntry } from "./AvalonRecoveryCode";
import { avalonWebAcceptsPastedJoinLinks } from "./avalonWebOnly";
import { chooseAvalonHost } from "./useAvalonHost";

export { useAvalonSignedOutHost };

const COPY = AVALON_NO_HOST;

/**
 * No workspace connected here: offers the three clean ways in (Join a team link, Enter pairing
 * code, and Use a recovery code on the hosted app). `inList`: the chat list, which on a wide
 * window sits beside the page that shows the actions, so it keeps only the first lines.
 */
export function AvalonConnectServer(props: { readonly inList?: boolean }) {
  const m = useMessages();
  const wide = useMediaQuery("md");
  const full = props.inList !== true || !wide;
  const [joining, setJoining] = useState(false);
  return (
    <Empty size="compact">
      <EmptyHeader>
        <EmptyTitle>{m(COPY.title)}</EmptyTitle>
        <EmptyDescription>{m(COPY.detail)}</EmptyDescription>
        {full ? (
          <EmptyDescription>
            {m(avalonWebAcceptsPastedJoinLinks() ? COPY.linkFrom : COPY.linkFromBrowser)}
          </EmptyDescription>
        ) : null}
      </EmptyHeader>
      {full ? (
        joining ? (
          <EmptyContent>
            <AvalonJoinTeamForm onBack={() => setJoining(false)} />
          </EmptyContent>
        ) : (
          <EmptyContent>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button size="sm" onClick={() => setJoining(true)}>
                {m(COPY.joinAction)}
              </Button>
              <AvalonConnectServerButton variant="outline" />
            </div>
          </EmptyContent>
        )
      ) : null}
      {/* The host's own web app offers it on its sign-in page instead (`AvalonRecoveryEntry`). */}
      {full && !joining && isHostedStaticApp() ? <AvalonRecoveryAddressEntry /> : null}
    </Empty>
  );
}

function AvalonJoinTeamForm(props: { readonly onBack: () => void }) {
  const m = useMessages();
  const router = useRouter();
  const connectPairing = useAtomCommand(connectPairingAtom, { reportFailure: false });
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const submit = async (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const read = inspectAvalonJoinLink(link);
    if (read._tag === "NotALink") {
      setProblem(m(COPY.joinInvalid));
      return;
    }
    if (read._tag !== "Link") {
      setProblem(m(avalonJoinReadProblem(read._tag)));
      return;
    }
    if (!avalonWebAcceptsPastedJoinLinks()) {
      window.location.assign(read.url);
      return;
    }
    setBusy(true);
    setProblem(null);
    const result = await connectPairing({
      host: read.url,
      pairingCode: "",
      pairingUrl: read.url,
      newEnvironmentOnly: true,
    });
    setBusy(false);
    if (result._tag === "Success") {
      chooseAvalonHost(result.value);
      void router.navigate({ to: "/avalon" });
      return;
    }
    const detail = errorDisplayMessage(squashAtomCommandFailure(result), m);
    setProblem(detail ?? m(COPY.joinFailed));
  };

  return (
    <form className="w-full max-w-sm space-y-3 text-left" onSubmit={(event) => void submit(event)}>
      <div className="space-y-1.5">
        <label className="text-sm font-medium" htmlFor="avalon-join-link">
          {m(COPY.joinField)}
        </label>
        <Input
          id="avalon-join-link"
          autoCapitalize="none"
          autoComplete="url"
          autoCorrect="off"
          disabled={busy}
          inputMode="url"
          nativeInput
          placeholder="https://"
          spellCheck={false}
          value={link}
          onChange={(event) => {
            setLink(event.currentTarget.value);
            setProblem(null);
          }}
        />
      </div>
      {problem === null ? null : (
        <Alert variant="error">
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" type="submit" disabled={busy || link.trim() === ""} aria-busy={busy}>
          {m(COPY.joinSubmit)}
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={props.onBack}>
          {m(COPY.joinBack)}
        </Button>
      </div>
    </form>
  );
}

/** A workspace that signed this browser out: one line, and the two ways back in. */
export function AvalonSignedOutHost(props: {
  readonly host: NonNullable<ReturnType<typeof useAvalonSignedOutHost>>;
  readonly inList?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const wide = useMediaQuery("md");
  const full = props.inList !== true || !wide;
  const { name, address } = props.host;
  return (
    <Empty size="compact">
      <EmptyHeader>
        <EmptyTitle>{gt`This browser was signed out of ${{ name }}`}</EmptyTitle>
      </EmptyHeader>
      {full ? (
        <EmptyContent>
          <AvalonConnectServerButton label={m(COPY.signInAgain)} />
        </EmptyContent>
      ) : null}
      {full && isHostedStaticApp() ? (
        <AvalonRecoveryAddressEntry {...(address === null ? {} : { address })} />
      ) : null}
    </Empty>
  );
}

/** "Enter pairing code", opening the pairing dialog. */
export function AvalonConnectServerButton(props: {
  readonly label?: string;
  readonly variant?: "default" | "outline";
}) {
  const m = useMessages();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const savedEnvironments = useEnvironments().environments.filter(
    (environment) => environment.entry.target._tag !== "PrimaryConnectionTarget",
  );
  return (
    <AddEnvironmentDialog
      open={open}
      routeTarget={null}
      error={error}
      savedEnvironments={savedEnvironments}
      trigger={
        <Button size="sm" variant={props.variant ?? "default"}>
          {props.label ?? m(COPY.action)}
        </Button>
      }
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setError(null);
      }}
      onErrorChange={setError}
    />
  );
}
