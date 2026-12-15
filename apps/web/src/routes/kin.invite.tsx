import { kinJoinStandingCopy, kinJoinSwitchCopy } from "@t3tools/client-runtime/kin/kinDevice";
import {
  KIN_JOIN_LINK_BROKEN,
  kinBrowserJoinStanding,
  kinJoinOffersApp,
  kinJoinReadProblem,
  type KinBrowserJoinStanding,
} from "@t3tools/client-runtime/kin/kinJoin";
import {
  AuthEnvironmentScopes,
  KIN_INVITE_APP_ROUTE,
  KinInviteAppResult,
} from "@t3tools/contracts";
import {
  kinJoinOpenInAppLink,
  inspectKinJoinLink,
  resolveKinInviteTarget,
} from "@t3tools/shared/kinJoinLink";
import { createFileRoute } from "@tanstack/react-router";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { getTranslationsSnapshot, GTProvider, T, useMessages } from "gt-react";
import { Suspense, use, useState } from "react";

import { readBrowserClientSettings } from "../clientPersistenceStorage";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../components/ui/alert-dialog";
import { Button } from "../components/ui/button";
import { StandalonePage, StandalonePageHeader } from "../components/ui/standalone-page";
import { acceptKinInvite, kinInviteMayRetry } from "../kin/kinInviteAccept";
import { KinLegalLinks } from "../kin/KinLegalLinks";
import { kinInviteLocale } from "../kin/kinInviteLanguage";

const SESSION_STATE_ROUTE = "/api/auth/session";
const BrowserSessionStanding = Schema.Struct({
  authenticated: Schema.Boolean,
  scopes: Schema.optional(AuthEnvironmentScopes),
  permissions: Schema.optional(AuthEnvironmentScopes),
  auth: Schema.optional(Schema.Struct({ serverUpdateScope: Schema.optional(Schema.String) })),
});
const decodeBrowserSession = Schema.decodeUnknownOption(BrowserSessionStanding);

async function browserStanding(): Promise<KinBrowserJoinStanding | "unreachable"> {
  try {
    const response = await fetch(SESSION_STATE_ROUTE, {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) return "unreachable";
    const session = Option.getOrNull(decodeBrowserSession(await response.json()));
    if (session === null) return "unreachable";
    return kinBrowserJoinStanding(session);
  } catch {
    return "unreachable";
  }
}

async function joinHere(
  link: string,
  options?: { readonly again?: boolean; readonly replace?: boolean },
): Promise<InviteStep> {
  const target = resolveKinInviteTarget(link);
  if (target === null) return "broken";
  const outcome = await acceptKinInvite(target.credential, options);
  if (outcome !== "joined") return outcome;
  // A full load, so the connection starts with the new session and the link leaves history.
  window.location.replace("/kin");
  return "accepted";
}

async function checkStandingAndJoin(
  link: string,
  options?: { readonly again?: boolean },
): Promise<InviteStep> {
  const standing = await browserStanding();
  if (standing !== "new") return standing;
  return joinHere(link, options);
}

const decodeAppResult = Schema.decodeUnknownOption(KinInviteAppResult);

async function inviteApp(): Promise<KinInviteAppResult | null> {
  try {
    const response = await fetch(KIN_INVITE_APP_ROUTE, { credentials: "same-origin" });
    if (!response.ok) return null;
    return Option.getOrNull(decodeAppResult(await response.json()));
  } catch {
    return null;
  }
}

// The web's own copies of `KIN_JOIN_UNREACHABLE` and `KIN_JOIN_FAILED`: those are plain strings
// that the phone app also shows, and wrapping them would change the phone app's catalogs too.
const kinJoinUnreachable = (
  <T>
    Couldn't reach your team's Avalon Flow. Check your connection and try again. If it still won't
    open, ask your team for a new link.
  </T>
);
const kinJoinFailed = (
  <T>Couldn't join. Try again, or ask your team for a new link if it keeps happening.</T>
);

type InviteStep =
  | "choose"
  | "fullAccess"
  | "member"
  | "conflict"
  | "accepted"
  | "spent"
  | "insecure"
  | "broken"
  | "unreachable"
  | "failed";

function inviteLocale(): string | null {
  // Unreadable settings count as saved: the page keeps its language and the join still runs.
  let hasSavedSettings = true;
  try {
    hasSavedSettings = readBrowserClientSettings() !== null;
  } catch {
    // Storage is blocked or holds something that no longer decodes.
  }
  return kinInviteLocale(hasSavedSettings, navigator.languages);
}

interface InviteStart {
  readonly step: InviteStep;
  readonly app: KinInviteAppResult | null;
}

export const Route = createFileRoute("/kin/invite")({
  // Decides nothing slow: the app draws only once this settles, and the page carries the wait.
  beforeLoad: async (): Promise<{
    readonly link: string;
    readonly start: Promise<InviteStart>;
    readonly app: Promise<KinInviteAppResult | null>;
    readonly locale: string | null;
  }> => {
    const link = window.location.href;
    const locale = inviteLocale();
    // Loaded before the page draws, so it opens in that language rather than switching from English.
    if (locale !== null) await getTranslationsSnapshot(locale).catch(() => undefined);
    const app = inviteApp();
    return { link, app, start: startInvite(link, app), locale };
  },
  component: KinInviteRoute,
});

async function startInvite(
  link: string,
  app: Promise<KinInviteAppResult | null>,
): Promise<InviteStart> {
  const read = inspectKinJoinLink(link, { exact: true });
  if (read._tag !== "Link") {
    // Read exactly, the page's own address is never ambiguous; any other refusal is a damaged link.
    return { step: read._tag === "Insecure" ? "insecure" : "broken", app: null };
  }
  // The phone app may be installed, and opening the link here would spend it before it got there.
  if (kinJoinOffersApp(navigator.userAgent)) {
    return { step: "choose", app: await app };
  }
  return { step: await checkStandingAndJoin(link), app: null };
}

function InviteCompany() {
  const { app } = Route.useRouteContext();
  const name = use(app)?.companyName;
  return name ? <span className="wrap-anywhere">{name}</span> : null;
}

// A slow host description must never delay a browser join.
const company = (
  <Suspense fallback={null}>
    <InviteCompany />
  </Suspense>
);

// In the page's language: GT shows the line once that catalog has loaded, never English first.
// A phone browser hasn't joined yet: it is still finding out whether to offer the app.
function KinInvitePending() {
  return (
    <StandalonePage>
      {kinJoinOffersApp(navigator.userAgent) ? null : company}
      <p className="text-sm text-muted-foreground">
        {kinJoinOffersApp(navigator.userAgent) ? <T>One moment.</T> : <T>Joining your team…</T>}
      </p>
    </StandalonePage>
  );
}

// A new link pasted into this tab changes only the fragment: it starts over, not with the old result.
// A visitor who never chose a language sees this page in the browser's; nothing is saved.
function KinInviteRoute() {
  const { link, locale } = Route.useRouteContext();
  const view = (
    <Suspense fallback={<KinInvitePending />}>
      <KinInviteView key={link} />
    </Suspense>
  );
  return locale === null ? view : <GTProvider locale={locale}>{view}</GTProvider>;
}

const standingCopy = kinJoinStandingCopy("browser");
const switchCopy = kinJoinSwitchCopy(null, "browser");

function KinInviteView() {
  const context = Route.useRouteContext();
  const start = use(context.start);
  const m = useMessages();
  const [step, setStep] = useState(start.step);
  const [joining, setJoining] = useState(false);
  const [triedApp, setTriedApp] = useState(false);
  const [confirmSwitch, setConfirmSwitch] = useState(false);
  const [confirmedReplace, setConfirmedReplace] = useState(false);
  return (
    <StandalonePage>
      {step === "accepted" ? (
        <StandalonePageHeader title={<T>Opening your chats</T>} description={<T>One moment.</T>} />
      ) : step === "fullAccess" ? (
        <>
          <StandalonePageHeader
            context={company}
            title={m(standingCopy.fullAccessTitle)}
            description={m(standingCopy.fullAccessDetail)}
          />
          <div className="mt-6 flex flex-wrap gap-2">
            <Button render={<a href="/kin" />}>{m(standingCopy.openChats)}</Button>
          </div>
        </>
      ) : step === "member" ? (
        <>
          <StandalonePageHeader
            context={company}
            title={m(standingCopy.alreadyInTitle)}
            description={m(switchCopy.already)}
          />
          <div className="mt-6 flex flex-wrap gap-2">
            <Button render={<a href="/kin" />}>{m(standingCopy.openChats)}</Button>
            <Button variant="outline" disabled={joining} onClick={() => setConfirmSwitch(true)}>
              {m(standingCopy.signInInstead)}
            </Button>
          </div>
          <AlertDialog open={confirmSwitch} onOpenChange={setConfirmSwitch}>
            <AlertDialogPopup>
              <AlertDialogHeader>
                <AlertDialogTitle>{m(switchCopy.title)}</AlertDialogTitle>
                <AlertDialogDescription>{m(switchCopy.detail)}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogClose render={<Button variant="outline" />}>
                  {m(standingCopy.cancel)}
                </AlertDialogClose>
                <Button
                  variant="destructive"
                  disabled={joining}
                  onClick={async () => {
                    setConfirmSwitch(false);
                    setConfirmedReplace(true);
                    setJoining(true);
                    setStep(await joinHere(window.location.href, { replace: true }));
                    setJoining(false);
                  }}
                >
                  {m(switchCopy.action)}
                </Button>
              </AlertDialogFooter>
            </AlertDialogPopup>
          </AlertDialog>
        </>
      ) : step === "conflict" ? (
        <>
          <StandalonePageHeader
            context={company}
            title={m(standingCopy.alreadyInTitle)}
            description={m(standingCopy.conflictDetail)}
          />
          <div className="mt-6 flex flex-wrap gap-2">
            <Button render={<a href="/kin" />}>{m(standingCopy.openChats)}</Button>
          </div>
        </>
      ) : step === "insecure" ||
        step === "broken" ||
        step === "unreachable" ||
        step === "failed" ? (
        <>
          <StandalonePageHeader
            title={<T>Can't open this join link</T>}
            description={
              step === "insecure"
                ? m(kinJoinReadProblem("Insecure"))
                : step === "broken"
                  ? m(KIN_JOIN_LINK_BROKEN)
                  : step === "unreachable"
                    ? kinJoinUnreachable
                    : kinJoinFailed
            }
          />
          {kinInviteMayRetry(step) ? (
            <div className="mt-6 flex flex-wrap gap-2">
              <Button
                disabled={joining}
                onClick={async () => {
                  setJoining(true);
                  setStep(
                    confirmedReplace
                      ? await joinHere(window.location.href, { again: true, replace: true })
                      : await checkStandingAndJoin(window.location.href, { again: true }),
                  );
                  setJoining(false);
                }}
              >
                <T>Try again</T>
              </Button>
            </div>
          ) : null}
        </>
      ) : step === "spent" ? (
        <StandalonePageHeader
          title={<T>This invite link no longer works</T>}
          description={
            <T>
              Invite links open once and stop working after a while. Ask the person who sent it for
              a new one.
            </T>
          }
        />
      ) : (
        <>
          <StandalonePageHeader
            context={company}
            title={<T>Join your team</T>}
            description={
              start.app === null ? (
                <T>This link works once.</T>
              ) : (
                <T>
                  This link works once. Open it in the app if it's on this phone, or carry on here
                  in the browser.
                </T>
              )
            }
          />
          <div className="mt-6 flex flex-wrap gap-2">
            {start.app === null ? null : (
              <Button
                render={
                  <a
                    href={kinJoinOpenInAppLink(start.app.appScheme, window.location.href)}
                    rel="noreferrer"
                    onClick={() => setTriedApp(true)}
                  />
                }
              >
                <T>Open in the app</T>
              </Button>
            )}
            <Button
              variant="outline"
              disabled={joining}
              onClick={async () => {
                setJoining(true);
                setStep(await checkStandingAndJoin(window.location.href));
                setJoining(false);
              }}
            >
              <T>Continue in the browser</T>
            </Button>
          </div>
          {triedApp ? (
            <p className="mt-4 text-sm text-muted-foreground">
              <T>
                Don't have the app? Ask whoever invited you for it, or continue in the browser. This
                link still works.
              </T>
            </p>
          ) : null}
        </>
      )}
      <div className="mt-8">
        <KinLegalLinks />
      </div>
    </StandalonePage>
  );
}
