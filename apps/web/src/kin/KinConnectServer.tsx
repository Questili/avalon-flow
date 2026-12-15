import { useAtomValue } from "@effect/atom-react";
import { connectionRoutes, routeHttpBaseUrl } from "@t3tools/client-runtime/connection";
import { kinHostSignedOut, type KinHost } from "@t3tools/client-runtime/kin/kinHost";
import { KIN_NO_HOST } from "@t3tools/client-runtime/kin/kinScreenState";
import * as Option from "effect/Option";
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
import { environmentPresentations } from "../state/presentation";
import { kinEndedEnvironmentsAtom } from "./kinPrimaryAccessEnded";
import { KinRecoveryAddressEntry } from "./KinRecoveryCode";
import { kinWebAcceptsPastedJoinLinks } from "./kinWebOnly";
import { useEnvironments } from "../state/environments";

const COPY = KIN_NO_HOST;

/**
 * No server with Kin here, and the way to add one: the dialog Settings → Environments uses. Once
 * one is added the Kin host finds it and this gives way to the chats. `inList`: the chat list,
 * which on a wide window sits beside the page that says the rest, so it keeps only the first lines.
 */
export function KinConnectServer(props: { readonly inList?: boolean }) {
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
            {m(kinWebAcceptsPastedJoinLinks() ? COPY.linkFrom : COPY.linkFromBrowser)}
          </EmptyDescription>
        ) : null}
      </EmptyHeader>
      {full ? (
        <EmptyContent>
          <KinConnectServerButton />
        </EmptyContent>
      ) : null}
      {/* The host's own web app offers it on its sign-in page instead. */}
      {full && isHostedStaticApp() ? <KinRecoveryAddressEntry /> : null}
    </Empty>
  );
}

/** The team whose host signed this browser out, while Kin has nothing else to show; else null. */
export function useKinSignedOutHost(host: KinHost) {
  const ended = [...useAtomValue(kinEndedEnvironmentsAtom)];
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  if (!kinHostSignedOut(host, ended)) return null;
  const environmentId = host._tag === "host" ? host.environmentId : ended[0];
  const entry = environmentId === undefined ? undefined : presentations.get(environmentId)?.entry;
  const base = entry === undefined ? null : connectionRoutes(entry).map(routeHttpBaseUrl)[0];
  const address = base !== null && base !== undefined && URL.canParse(base) ? new URL(base) : null;
  const label = entry === undefined ? "" : (Option.getOrNull(entry.profile)?.label ?? "");
  return {
    name: label.trim() || address?.host || "Avalon Flow",
    address: address?.origin ?? null,
  };
}

/** A host that signed this browser out: one line, and the two ways back in. */
export function KinSignedOutHost(props: {
  readonly host: NonNullable<ReturnType<typeof useKinSignedOutHost>>;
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
          <KinConnectServerButton label={m(COPY.signInAgain)} />
        </EmptyContent>
      ) : null}
      {full && isHostedStaticApp() ? (
        <KinRecoveryAddressEntry {...(address === null ? {} : { address })} />
      ) : null}
    </Empty>
  );
}

/** "Connect a server", opening the add-environment dialog. */
export function KinConnectServerButton(props: { readonly label?: string }) {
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
