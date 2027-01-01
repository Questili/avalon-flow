import {
  avalonJoinStandingCopy,
  avalonJoinSwitchCopy,
  avalonSwitchEndsCopy,
} from "@t3tools/client-runtime/avalon/avalonDevice";
import {
  AVALON_INVITE_LOOK_COPY,
  lookAtAvalonInvite,
} from "@t3tools/client-runtime/avalon/avalonInviteLook";
import {
  AVALON_JOIN_LINK_BROKEN,
  avalonBrowserJoinStanding,
  avalonJoinOffersApp,
  avalonJoinReadProblem,
  type AvalonBrowserJoinStanding,
} from "@t3tools/client-runtime/avalon/avalonJoin";
import { AuthEnvironmentScopes } from "@t3tools/contracts/auth";
import type {
  AvalonInviteAppResult,
  AvalonInviteLookResult,
} from "@t3tools/contracts/avalonPeople";
import {
  avalonJoinOpenInAppLink,
  inspectAvalonJoinLink,
  resolveAvalonInviteTarget,
} from "@t3tools/shared/avalonJoinLink";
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
import {
  acceptAvalonInvite,
  avalonInviteMayRetry,
  avalonJoinUnanswered,
} from "../avalon/avalonInviteAccept";
import { inviteApp } from "../avalon/avalonInviteApp";
import { announceAvalonSwitch } from "../avalon/avalonSignedOutHere";
import { AvalonLegalLinks } from "../avalon/AvalonLegalLinks";
import { avalonInviteLocale } from "../avalon/avalonInviteLanguage";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";

const SESSION_STATE_ROUTE = "/api/auth/session";
// The installed desktop app knows only this address as the chats, and holds downloads until it sees it.
const OPEN_CHATS = "/kin";
const BrowserSessionStanding = Schema.Struct({
  authenticated: Schema.Boolean,
  scopes: Schema.optional(AuthEnvironmentScopes),
  permissions: Schema.optional(AuthEnvironmentScopes),
  auth: Schema.optional(Schema.Struct({ serverUpdateScope: Schema.optional(Schema.String) })),
});
const decodeBrowserSession = Schema.decodeUnknownOption(BrowserSessionStanding);

async function browserStanding(): Promise<AvalonBrowserJoinStanding | "unreachable"> {
  try {
    const response = await fetch(SESSION_STATE_ROUTE, {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) return "unreachable";
    const session = Option.getOrNull(decodeBrowserSession(await response.json()));
    if (session === null) return "unreachable";
    return avalonBrowserJoinStanding(session);
  } catch {
    return "unreachable";
  }
}

/** What the last person left unsent goes before the next one's page opens, however slow it is. */
async function forgetPreviousPerson(): Promise<void> {
  const environmentId = appAtomRegistry.get(primaryEnvironmentIdAtom);
  if (environmentId === null) return;
  const { endAvalonSession } = await import("../avalon/avalonSessionEnd");
  await endAvalonSession(environmentId, "sign_out");
}

async function joinHere(
  link: string,
  options?: { readonly again?: boolean; readonly replace?: boolean },
): Promise<InviteStep> {
  const target = resolveAvalonInviteTarget(link);
  if (target === null) return "broken";
  const outcome = await acceptAvalonInvite(target.credential, options);
  if (outcome !== "joined") return outcome;
  if (options?.replace === true) {
    // First: another tab is on the new session already, still showing the last person.
    announceAvalonSwitch();
    await forgetPreviousPerson();
  }
  // A full load, so the connection starts with the new session and the link leaves history.
  window.location.replace("/avalon");
  return "accepted";
}

/** Asked again before the link is spent: another tab may have signed in since the page opened. */
async function checkStandingAndJoin(
  link: string,
  options?: { readonly again?: boolean },
): Promise<InviteStep> {
  const standing = await browserStanding();
  if (standing !== "new") return standing;
  return joinHere(link, options);
}

// The web's own copies of `AVALON_JOIN_UNREACHABLE` and `AVALON_JOIN_FAILED`: those are plain strings
// that the phone app also shows, and wrapping them would change the phone app's catalogs too.
const avalonJoinUnreachable = (
  <T>
    Couldn't reach your team's Avalon Flow. Check your connection and try again. If it still won't
    open, ask your team for a new link.
  </T>
);
const avalonJoinFailed = (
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
  return avalonInviteLocale(hasSavedSettings, navigator.languages);
}

interface InviteStart {
  readonly step: InviteStep;
  /** Set where the phone app may be installed. */
  readonly app: AvalonInviteAppResult | null;
  readonly company: string | null;
  readonly inviter: string | null;
  /** Who is signed in here now and whom the link is for; null where the host didn't say. */
  readonly switching: AvalonInviteLookResult["switching"] | null;
}

export const Route = createFileRoute("/avalon/invite")({
  // Decides nothing slow: the app draws only once this settles, and the page carries the wait.
  beforeLoad: async (): Promise<{
    readonly link: string;
    readonly start: Promise<InviteStart>;
    readonly locale: string | null;
  }> => {
    const link = window.location.href;
    const locale = inviteLocale();
    // Loaded before the page draws, so it opens in that language rather than switching from English.
    if (locale !== null) await getTranslationsSnapshot(locale).catch(() => undefined);
    return { link, start: startInvite(link), locale };
  },
  component: AvalonInviteRoute,
});

/** Opening the page spends nothing: whose invite it is stands here until the person joins. */
async function startInvite(link: string): Promise<InviteStart> {
  const read = inspectAvalonJoinLink(link, { exact: true });
  if (read._tag !== "Link") {
    // Read exactly, the page's own address is never ambiguous; any other refusal is a damaged link.
    const step = read._tag === "Insecure" ? "insecure" : "broken";
    return { step, app: null, company: null, inviter: null, switching: null };
  }
  const [standing, seen, app] = await Promise.all([
    browserStanding(),
    lookAtAvalonInvite(link, (url, init) => fetch(url, init)),
    inviteApp().then((answer) => (answer._tag === "app" ? answer.app : null)),
  ]);
  const target = resolveAvalonInviteTarget(link);
  const unanswered = target !== null && avalonJoinUnanswered(target.credential);
  return {
    // Someone already in is told that, whether or not the link still works. A link this tab took
    // without hearing back can still be finished.
    step:
      standing !== "new"
        ? standing
        : seen._tag !== "spent"
          ? "choose"
          : unanswered
            ? "unreachable"
            : "spent",
    app: avalonJoinOffersApp(navigator.userAgent) ? app : null,
    company: (seen._tag === "seen" ? seen.company : null) ?? app?.companyName ?? null,
    inviter: seen._tag === "seen" ? seen.inviter : null,
    switching: seen._tag === "seen" ? (seen.switching ?? null) : null,
  };
}

// In the page's language: GT shows the line once that catalog has loaded, never English first.
function AvalonInvitePending() {
  return (
    <StandalonePage>
      <p className="text-sm text-muted-foreground">
        <T>One moment.</T>
      </p>
    </StandalonePage>
  );
}

// A new link pasted into this tab changes only the fragment: it starts over, not with the old result.
// A visitor who never chose a language sees this page in the browser's; nothing is saved.
function AvalonInviteRoute() {
  const { link, locale } = Route.useRouteContext();
  const view = (
    <Suspense fallback={<AvalonInvitePending />}>
      <AvalonInviteView key={link} />
    </Suspense>
  );
  return locale === null ? view : <GTProvider locale={locale}>{view}</GTProvider>;
}

const standingCopy = avalonJoinStandingCopy("browser");

function AvalonInviteView() {
  const context = Route.useRouteContext();
  const start = use(context.start);
  const m = useMessages();
  const { app, company, inviter, switching } = start;
  const switchCopy = avalonJoinSwitchCopy(switching?.from ?? null, "browser", switching?.to);
  const switchEnds = avalonSwitchEndsCopy(switching ?? null);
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
            <Button render={<a href={OPEN_CHATS} />}>{m(standingCopy.openChats)}</Button>
          </div>
        </>
      ) : step === "member" ? (
        <>
          <StandalonePageHeader
            context={company}
            title={m(standingCopy.alreadyInTitle)}
            description={m(
              switching?.same === true ? switchCopy.own(switching.from) : switchCopy.already,
            )}
          />
          <div className="mt-6 flex flex-wrap gap-2">
            <Button render={<a href={OPEN_CHATS} />}>{m(standingCopy.openChats)}</Button>
            {switching?.same === true ? null : (
              <Button variant="outline" disabled={joining} onClick={() => setConfirmSwitch(true)}>
                {m(standingCopy.signInInstead)}
              </Button>
            )}
          </div>
          <AlertDialog open={confirmSwitch} onOpenChange={setConfirmSwitch}>
            <AlertDialogPopup>
              <AlertDialogHeader>
                <AlertDialogTitle>{m(switchCopy.title)}</AlertDialogTitle>
                <AlertDialogDescription>
                  {m(switchCopy.detail)}
                  {switchEnds === null ? null : ` ${m(switchEnds)}`}
                </AlertDialogDescription>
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
            <Button render={<a href={OPEN_CHATS} />}>{m(standingCopy.openChats)}</Button>
          </div>
        </>
      ) : step === "insecure" ||
        step === "broken" ||
        step === "unreachable" ||
        step === "failed" ? (
        <>
          <StandalonePageHeader
            title={<T>Can't open this invite link</T>}
            description={
              step === "insecure"
                ? m(avalonJoinReadProblem("Insecure"))
                : step === "broken"
                  ? m(AVALON_JOIN_LINK_BROKEN)
                  : step === "unreachable"
                    ? avalonJoinUnreachable
                    : avalonJoinFailed
            }
          />
          {avalonInviteMayRetry(step) ? (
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
            title={m(AVALON_INVITE_LOOK_COPY.join(company))}
            description={inviter === null ? null : m(AVALON_INVITE_LOOK_COPY.invitedBy(inviter))}
          />
          <div className="mt-6 flex flex-col gap-2">
            {app === null ? null : (
              <Button
                size="lg"
                render={
                  <a
                    href={avalonJoinOpenInAppLink(app.appScheme, window.location.href)}
                    rel="noreferrer"
                    onClick={() => setTriedApp(true)}
                  />
                }
              >
                <T>Open in the app</T>
              </Button>
            )}
            <Button
              size={app === null ? "lg" : "sm"}
              variant={app === null ? "default" : "ghost"}
              disabled={joining}
              aria-busy={joining}
              onClick={async () => {
                setJoining(true);
                setStep(await checkStandingAndJoin(window.location.href));
                setJoining(false);
              }}
            >
              {app === null ? m(AVALON_INVITE_LOOK_COPY.action) : <T>Continue in the browser</T>}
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
      {step === "choose" ? (
        <details className="mt-6 text-xs text-muted-foreground">
          <summary className="w-fit">{m(AVALON_INVITE_LOOK_COPY.details)}</summary>
          <p className="mt-1 wrap-anywhere">{window.location.host}</p>
        </details>
      ) : null}
      <div className="mt-8">
        <AvalonLegalLinks />
      </div>
    </StandalonePage>
  );
}
