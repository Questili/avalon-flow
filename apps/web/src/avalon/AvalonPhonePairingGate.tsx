import {
  AVALON_INVITE_LOOK_COPY,
  AVALON_PAIRING_TITLE,
} from "@t3tools/client-runtime/avalon/avalonInviteLook";
import { avalonJoinOffersApp } from "@t3tools/client-runtime/avalon/avalonJoin";
import type { AvalonInviteAppResult } from "@t3tools/contracts/avalonPeople";
import { avalonPairOpenInAppLink } from "@t3tools/shared/avalonJoinLink";
import { T, useMessages } from "gt-react";
import { useEffect, useEffectEvent, useState } from "react";

import { Button } from "../components/ui/button";
import { StandalonePage, StandalonePageHeader } from "../components/ui/standalone-page";
import { inviteApp } from "./avalonInviteApp";

const pairLink = (origin: string, token: string) =>
  `${origin}/pair#token=${encodeURIComponent(token)}`;

/** Opens a pairing link in the phone app; null where it can only sign in here, as on a computer. */
export function avalonPhonePairLink(
  origin: string | null,
  token: string | null | undefined,
  appScheme = "kin",
): string | null {
  if (!origin || !token || !avalonJoinOffersApp(navigator.userAgent)) return null;
  return avalonPairOpenInAppLink(appScheme, pairLink(origin, token));
}

/**
 * The hosted page's way to the app: the workspace's own pairing page, which offers the app itself.
 * iOS keeps a link to the same domain in Safari (Apple TN3155), so app.avalonflow.app can't open it.
 */
export const avalonHostedPhonePairLink = (
  origin: string | null,
  token: string | null | undefined,
): string | null =>
  origin && token && avalonPhonePairLink(origin, token) !== null ? pairLink(origin, token) : null;

/** The two ways to use a pairing link on a phone. Neither has spent it yet. */
export function AvalonPhonePairingActions(props: {
  readonly href: string;
  readonly onBrowser: () => void;
}) {
  const [triedApp, setTriedApp] = useState(false);
  return (
    <div className="w-full">
      <div className="flex flex-col gap-2">
        <Button
          size="lg"
          render={<a href={props.href} rel="noreferrer" onClick={() => setTriedApp(true)} />}
        >
          <T>Open in the app</T>
        </Button>
        <Button size="sm" variant="ghost" onClick={props.onBrowser}>
          <T>Continue in the browser</T>
        </Button>
      </div>
      {triedApp ? (
        <p className="mt-4 text-sm text-muted-foreground">
          <T>Don't have the app? Continue in the browser. This link still works.</T>
        </p>
      ) : null}
    </div>
  );
}

/** Offered when the host couldn't be asked, so its code is never spent unasked. */
const UNKNOWN_APP: AvalonInviteAppResult = { appScheme: "kin" };

/**
 * Holds a phone's one-time pairing code until the person chooses the app or this browser. Only a
 * host that says it has no phone app goes straight on in the browser.
 */
export function AvalonPhonePairingGate(props: {
  readonly token: string;
  readonly onBrowser: () => void;
}) {
  const m = useMessages();
  const [app, setApp] = useState<AvalonInviteAppResult | null>(null);
  const href =
    app === null ? null : avalonPhonePairLink(window.location.origin, props.token, app.appScheme);
  const onBrowser = useEffectEvent(props.onBrowser);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the host for its phone app before the code may be spent
  useEffect(() => {
    let current = true;
    void inviteApp().then((answer) => {
      if (!current) return;
      if (answer._tag === "none") onBrowser();
      else setApp(answer._tag === "app" ? answer.app : UNKNOWN_APP);
    });
    return () => {
      current = false;
    };
  }, []);
  return (
    <StandalonePage>
      {app === null || href === null ? (
        <p className="text-sm text-muted-foreground">
          <T>One moment.</T>
        </p>
      ) : (
        <>
          <StandalonePageHeader
            context={app.companyName}
            title={m(AVALON_PAIRING_TITLE)}
            description={<T>This sign-in link works once. Use it in the app or in this browser.</T>}
          />
          <div className="mt-6">
            <AvalonPhonePairingActions href={href} onBrowser={props.onBrowser} />
          </div>
          <details className="mt-6 text-xs text-muted-foreground">
            <summary className="w-fit">{m(AVALON_INVITE_LOOK_COPY.details)}</summary>
            <p className="mt-1 wrap-anywhere">{window.location.host}</p>
          </details>
        </>
      )}
    </StandalonePage>
  );
}
