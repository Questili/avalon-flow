import { AVALON_NO_HOST } from "@t3tools/client-runtime/avalon/avalonScreenState";
import { useState } from "react";
import { useGT, useMessages } from "gt-react";

import { AddEnvironmentDialog } from "../components/settings/AddEnvironmentDialog";
import { Button } from "../components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "../components/ui/empty";
import { isHostedStaticApp } from "../hostedPairing";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { useAvalonSignedOutHost } from "./avalonSignedOutHostState";
import { AvalonRecoveryAddressEntry } from "./AvalonRecoveryCode";
import { avalonWebAcceptsPastedJoinLinks } from "./avalonWebOnly";
import { useEnvironments } from "../state/environments";

export { useAvalonSignedOutHost };

const COPY = AVALON_NO_HOST;

/**
 * No server with Avalon here, and the way to add one: the dialog Settings → Environments uses. Once
 * one is added the Avalon host finds it and this gives way to the chats. `inList`: the chat list,
 * which on a wide window sits beside the page that says the rest, so it keeps only the first lines.
 */
export function AvalonConnectServer(props: { readonly inList?: boolean }) {
  const m = useMessages();
  const wide = useMediaQuery("md");
  const full = props.inList !== true || !wide;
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
        <EmptyContent>
          <AvalonConnectServerButton />
        </EmptyContent>
      ) : null}
      {/* The host's own web app offers it on its sign-in page instead. */}
      {full && isHostedStaticApp() ? <AvalonRecoveryAddressEntry /> : null}
    </Empty>
  );
}

/** A host that signed this browser out: one line, and the two ways back in. */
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

/** "Connect a server", opening the add-environment dialog. */
export function AvalonConnectServerButton(props: { readonly label?: string }) {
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
      trigger={<Button size="sm">{props.label ?? m(COPY.action)}</Button>}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setError(null);
      }}
      onErrorChange={setError}
    />
  );
}
