import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import {
  AVALON_MAIL_COPY as MAIL,
  AVALON_MY_MAILBOX_COPY as COPY,
  avalonMyMailboxes,
  avalonMyMailboxLine,
  avalonMyMailboxNote,
  avalonOwnMailboxReads,
} from "@t3tools/client-runtime/avalon/avalonConnections";
import { avalonAccessAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonConnectionId,
  AvalonConnectionPreset,
  AvalonOwnMailbox,
  AvalonPersonMailbox,
} from "@t3tools/contracts/avalonConnections";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PlusIcon } from "lucide-react";
import { useGT, useMessages } from "gt-react";
import { useRef, useState } from "react";

import { Button } from "../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { connectionAtomRuntime } from "../connection/runtime";
import { useAtomCommand } from "../state/use-atom-command";
import { AvalonConfirm } from "./AvalonConfirm";
import { avalonConnectionBrandKind } from "@t3tools/client-runtime/avalon/avalonConnectionBrand";
import {
  avalonBrokenFirst,
  avalonPersonalStatus,
} from "@t3tools/client-runtime/avalon/avalonConnectionSegments";
import { AvalonConnectionIcon, AvalonConnectionMark } from "./AvalonConnectionIcon";
import { AvalonMailWatchRow } from "./AvalonMailWatchRow";
import { AvalonTeammateMenu } from "./AvalonTeammateMenu";
import { openSignInWindow, SignInWaiting } from "./AvalonConnectionSignIn";
import { avalonClient } from "./avalonClient";
import { useAvalonMe } from "./useAvalonMe";
import {
  AvalonSettingsLoadFailed,
  AvalonSettingsLoading,
  AvalonSettingsPage,
  AvalonSettingsRow,
  AvalonSettingsSection,
  AvalonSettingsStatus,
} from "./settings/AvalonSettingsLayout";

type Target = { readonly environmentId: EnvironmentId; readonly orgId: AvalonOrgId };

interface Waiting {
  readonly host: string;
  readonly url: string;
  readonly signInId: string;
  readonly popup: Window | null;
}

/** The reader's own mailboxes and what they may do with one: sign in, give it away, disconnect. */
function useOwnMailboxes({ environmentId, orgId }: Target) {
  const m = useMessages();
  const atom = avalonClient.myMailbox({ environmentId, input: { orgId } });
  const result = useAtomValue(atom);
  const reload = useAtomRefresh(atom);
  const view = Option.getOrNull(AsyncResult.value(result));
  const start = useAtomCommand(avalonClient.myMailboxSignInStart, { reportFailure: false });
  const finish = useAtomCommand(avalonClient.myMailboxSignInFinish, { reportFailure: false });
  const remove = useAtomCommand(avalonClient.myMailboxRemove, { reportFailure: false });
  const move = useAtomCommand(avalonClient.mailboxMove, { reportFailure: false });
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const all = view === null ? [] : avalonMyMailboxes(view);
  /** A first mailbox, another beside those connected, or one of them again. */
  const signIn = async (service: AvalonConnectionPreset, again?: AvalonConnectionId) => {
    setBusy(true);
    setProblem(null);
    // Opened on the tap itself, so the browser lets it through; the address follows.
    const popup = openSignInWindow();
    const started = await start({
      environmentId,
      input: {
        orgId,
        service,
        returnTo: "web",
        ...(again !== undefined
          ? { connectionId: again }
          : all.length > 0
            ? { another: true }
            : {}),
      },
    });
    setBusy(false);
    if (!AsyncResult.isSuccess(started)) {
      popup?.close();
      setProblem(avalonFailureText(started, m(COPY.signInStartFailed), undefined, m));
      return;
    }
    if (popup !== null) popup.location.href = started.value.authorizationUrl;
    setWaiting({
      host: started.value.host,
      url: started.value.authorizationUrl,
      signInId: started.value.signInId,
      popup,
    });
  };
  const disconnect = async (connectionId: AvalonConnectionId) => {
    setBusy(true);
    setProblem(null);
    const done = await remove({ environmentId, input: { orgId, connectionId } });
    setBusy(false);
    if (!AsyncResult.isSuccess(done)) {
      setProblem(avalonFailureText(done, m(COPY.disconnectFailed), undefined, m));
      return false;
    }
    // A member's screen hears no "connections" refresh, so it reads its own list again.
    reload();
    return true;
  };
  const giveToCompany = async (connectionId: AvalonConnectionId) => {
    setBusy(true);
    setProblem(null);
    const done = await move({ environmentId, input: { orgId, connectionId, to: "company" } });
    setBusy(false);
    if (AsyncResult.isSuccess(done)) return true;
    setProblem(avalonFailureText(done, m(COPY.moveFailed), undefined, m));
    return false;
  };
  const signingIn =
    waiting === null || view === null ? null : (
      <div className="px-4 py-3">
        <SignInWaiting
          host={waiting.host}
          authorizationUrl={waiting.url}
          signInAddress={view.signInAddress}
          signInId={waiting.signInId}
          popup={waiting.popup}
          onFinish={async (response) => {
            const done = await finish({ environmentId, input: { orgId, response } });
            if (!AsyncResult.isSuccess(done))
              return avalonFailureText(done, m(COPY.signInFinishFailed), undefined, m);
            setWaiting(null);
            reload();
            return null;
          }}
        />
      </div>
    );
  return {
    view,
    all,
    /** The failed read, for its reason; null while it stands. */
    failed: AsyncResult.isFailure(result) ? result : null,
    reload,
    busy,
    problem,
    signIn,
    /** The open sign-in, drawn at the end of the section it was started from. */
    signingIn,
    disconnect,
    giveToCompany,
  };
}

const lapsedMailbox = (mailbox: AvalonOwnMailbox) =>
  mailbox.state === "needs_sign_in" || mailbox.needsSignInToSend === true;

/** Asks before one of the reader's own mailboxes is disconnected. */
function DisconnectOwn(props: {
  readonly mailbox: AvalonOwnMailbox | null;
  readonly onConfirm: (connectionId: AvalonConnectionId) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { mailbox } = props;
  return (
    <AvalonConfirm
      ask={
        mailbox === null
          ? null
          : {
              title: gt`Disconnect ${{ account: mailbox.account ?? m(COPY.title) }}?`,
              detail: gt`Avalon Flow will stop reading and sending mail with this mailbox until you connect it again.`,
              action: m(COPY.disconnect),
              destructive: true,
            }
      }
      onConfirm={() => {
        if (mailbox !== null) props.onConfirm(mailbox.connectionId);
      }}
      onClose={props.onClose}
    />
  );
}

/**
 * Settings › Connections › Your mailbox, for everyone: connect your own Google or Microsoft mail,
 * see which address is connected, sign in again. Nobody else's is shown here.
 */
export function AvalonMyMailbox(
  props: Target & {
    readonly title?: string;
    /** What a first one is wanted for, where it is asked for. */
    readonly purpose?: string;
    /** Opens a mailbox's own page; without one, as beside a Space, its row disconnects it. */
    readonly onOpen?: (connectionId: AvalonConnectionId) => void;
  },
) {
  const m = useMessages();
  const title = props.title ?? m(COPY.title);
  const { environmentId, onOpen } = props;
  const own = useOwnMailboxes(props);
  const { view, all, busy, signIn } = own;
  const viewer = useAtomValue(avalonAccessAtom(connectionAtomRuntime, environmentId));
  const [disconnecting, setDisconnecting] = useState<AvalonOwnMailbox | null>(null);
  if (view === null)
    return (
      <AvalonSettingsSection title={title}>
        {own.failed !== null ? (
          <AvalonSettingsLoadFailed
            onRetry={own.reload}
            what={m(COPY.loadFailed)}
            cause={own.failed}
          />
        ) : (
          <AvalonSettingsLoading />
        )}
      </AvalonSettingsSection>
    );
  const line = avalonMyMailboxLine(view, m);
  return (
    <AvalonSettingsSection
      title={title}
      description={
        all.length === 0
          ? (props.purpose ?? line.text)
          : onOpen === undefined
            ? avalonMyMailboxNote(view, viewer, m)
            : line.text
      }
      problem={own.problem}
      action={
        all.length === 0 ? undefined : (
          <Menu>
            <MenuTrigger render={<Button size="xs" variant="outline" disabled={busy} />}>
              <PlusIcon />
              {m(COPY.connectAnother)}
            </MenuTrigger>
            <MenuPopup align="end">
              {view.services.map((service) => {
                const brand = avalonConnectionBrandKind(service.service);
                return (
                  <MenuItem
                    key={service.service}
                    disabled={!service.ready}
                    onClick={() => void signIn(service.service)}
                  >
                    {brand === null ? null : <AvalonConnectionIcon service={brand} />}
                    <span>
                      {service.ready ? service.label : COPY.notReady(service.label, undefined, m)}
                    </span>
                  </MenuItem>
                );
              })}
            </MenuPopup>
          </Menu>
        )
      }
    >
      {all.length === 0
        ? view.services.map((service) => {
            const brand = avalonConnectionBrandKind(service.service);
            return (
              <AvalonSettingsRow
                key={service.service}
                leading={brand === null ? undefined : <AvalonConnectionIcon service={brand} />}
                title={service.label}
                wrap
                detail={service.ready ? undefined : COPY.notReady(service.label, undefined, m)}
                control={
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={!service.ready || busy}
                    aria-label={COPY.connect(service.label, m)}
                    onClick={() => void signIn(service.service)}
                  >
                    {m(COPY.connectShort)}
                  </Button>
                }
              />
            );
          })
        : avalonBrokenFirst(all).map((mailbox) => {
            const address = mailbox.account ?? m(COPY.title);
            const { preset } = mailbox;
            return (
              <AvalonSettingsRow
                key={mailbox.connectionId}
                stack
                leading={
                  <AvalonConnectionMark
                    service={mailbox.preset}
                    label={address}
                    dot={avalonPersonalStatus(mailbox).dot}
                  />
                }
                title={address}
                detail={m(COPY.yours)}
                control={
                  lapsedMailbox(mailbox) && preset !== null ? (
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={busy}
                      onClick={() => void signIn(preset, mailbox.connectionId)}
                    >
                      {m(COPY.signInAgain)}
                    </Button>
                  ) : onOpen === undefined ? (
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => setDisconnecting(mailbox)}
                    >
                      {m(COPY.disconnect)}
                    </Button>
                  ) : null
                }
                {...(onOpen === undefined
                  ? {}
                  : {
                      openLabel: `${m(MAIL.open)}: ${address}`,
                      onOpen: () => onOpen(mailbox.connectionId),
                    })}
              />
            );
          })}
      {onOpen === undefined ? null : (
        <AvalonMailWatchRow
          environmentId={environmentId}
          orgId={props.orgId}
          view={view}
          mailboxes={all}
        />
      )}
      <DisconnectOwn
        mailbox={disconnecting}
        onConfirm={(connectionId) => void own.disconnect(connectionId)}
        onClose={() => setDisconnecting(null)}
      />
      {own.signingIn}
    </AvalonSettingsSection>
  );
}

/** One of the reader's own mailboxes: who reads it, then signing in again, giving it to the company, and Disconnect. */
export function AvalonOwnMailboxPage(
  props: Target & {
    readonly mailbox: AvalonOwnMailbox;
    /** It is no longer the reader's own: disconnected, or the company's now. */
    readonly onGone: () => void;
  },
) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, mailbox, onGone } = props;
  const { connectionId, preset } = mailbox;
  const own = useOwnMailboxes(props);
  const canMove = useAtomValue(avalonClient.mailboxMove.permissionAtom(environmentId));
  const viewer = useAtomValue(avalonAccessAtom(connectionAtomRuntime, environmentId));
  const [asking, setAsking] = useState<"move" | "disconnect" | null>(null);
  const settle = async (done: Promise<boolean>) => {
    if (await done) onGone();
  };
  return (
    <AvalonSettingsPage purpose={avalonOwnMailboxReads(viewer, 1, m)}>
      <AvalonSettingsSection problem={own.problem}>
        {lapsedMailbox(mailbox) && preset !== null ? (
          <AvalonSettingsRow
            title={m(MAIL.signInTitle)}
            wrap
            detail={m(MAIL.signInLapsed)}
            control={
              <Button
                size="sm"
                disabled={own.busy}
                onClick={() => void own.signIn(preset, connectionId)}
              >
                {m(COPY.signInAgain)}
              </Button>
            }
          />
        ) : null}
        {own.signingIn}
        <AvalonMailWatchRow
          environmentId={environmentId}
          orgId={props.orgId}
          view={own.view}
          mailboxes={[mailbox]}
        />
        {canMove ? (
          <AvalonSettingsRow
            title={m(COPY.makeCompanys)}
            wrap
            detail={gt`The company's agents can read it, and an owner confirms what goes from it.`}
            control={
              <Button
                size="sm"
                variant="outline"
                disabled={own.busy}
                onClick={() => setAsking("move")}
              >
                {m(COPY.makeCompanysAction)}
              </Button>
            }
          />
        ) : null}
        <AvalonSettingsRow
          title={gt`Disconnect this mailbox`}
          wrap
          detail={gt`Avalon Flow stops reading and sending mail with it.`}
          control={
            <Button
              size="sm"
              variant="destructive-outline"
              disabled={own.busy}
              onClick={() => setAsking("disconnect")}
            >
              {m(COPY.disconnect)}
            </Button>
          }
        />
      </AvalonSettingsSection>
      <AvalonConfirm
        ask={
          asking !== "move"
            ? null
            : {
                title: COPY.makeCompanysTitle(mailbox.account ?? m(COPY.title), m),
                detail: m(COPY.makeCompanysDetail),
                action: m(COPY.makeCompanysAction),
              }
        }
        onConfirm={() => void settle(own.giveToCompany(connectionId))}
        onClose={() => setAsking(null)}
      />
      <DisconnectOwn
        mailbox={asking === "disconnect" ? mailbox : null}
        onConfirm={() => void settle(own.disconnect(connectionId))}
        onClose={() => setAsking(null)}
      />
    </AvalonSettingsPage>
  );
}

/**
 * The owner level's view of each person's own mailbox: whose, and which address, with Disconnect.
 * Never what is in it.
 */
export function AvalonPeopleMailboxes(
  props: Target & {
    readonly mailboxes: ReadonlyArray<
      AvalonPersonMailbox & { readonly preset?: AvalonConnectionPreset | null }
    >;
  },
) {
  const m = useMessages();
  const { environmentId, orgId } = props;
  const people = useAtomValue(avalonClient.people({ environmentId, input: { orgId } }));
  const names = new Map(
    (Option.getOrNull(AsyncResult.value(people))?.people ?? []).map((person) => [
      person.personId,
      person.displayName,
    ]),
  );
  const remove = useAtomCommand(avalonClient.connectionRemove, { reportFailure: false });
  const [asking, setAsking] = useState<
    (Target & { readonly connectionId: AvalonConnectionId }) | null
  >(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<(Target & { readonly text: string }) | null>(null);
  const sending = useRef(false);
  const me = useAvalonMe(environmentId, orgId);
  // The viewer's own are under Your own mail already.
  const teammates = avalonBrokenFirst(props.mailboxes.filter((mailbox) => mailbox.personId !== me));
  const here = (at: Target) => at.environmentId === environmentId && at.orgId === orgId;
  const disconnecting =
    asking !== null && here(asking)
      ? (teammates.find((mailbox) => mailbox.connectionId === asking.connectionId) ?? null)
      : null;
  // Its mailbox went or another company is on screen: forgotten, so it never asks again by itself.
  if (asking !== null && disconnecting === null) setAsking(null);
  if (teammates.length === 0) return null;
  const disconnect = async (connectionId: AvalonConnectionId) => {
    // Two presses can land before the closing question is drawn again.
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setProblem(null);
    const done = await remove({ environmentId, input: { orgId, connectionId } }).finally(() => {
      sending.current = false;
      setBusy(false);
    });
    if (!AsyncResult.isSuccess(done))
      setProblem({
        environmentId,
        orgId,
        text: avalonFailureText(done, m(COPY.disconnectFailed), undefined, m),
      });
  };
  return (
    <AvalonSettingsSection
      title={m(COPY.teammatesTitle)}
      description={m(COPY.teammatesFooter)}
      problem={problem !== null && here(problem) ? problem.text : null}
    >
      {teammates.map((mailbox) => {
        const name = names.get(mailbox.personId) ?? mailbox.account ?? m(COPY.title);
        const { dot, problem: wrong } = avalonPersonalStatus(mailbox, m);
        return (
          <AvalonSettingsRow
            key={mailbox.connectionId}
            leading={<AvalonConnectionMark service={mailbox.preset} label={name} dot={dot} />}
            title={name}
            detail={mailbox.account ?? undefined}
            status={
              wrong === null ? null : (
                <AvalonSettingsStatus tone={dot === "danger" ? "error" : "attention"}>
                  {wrong}
                </AvalonSettingsStatus>
              )
            }
            control={
              <AvalonTeammateMenu
                name={name}
                action={m(COPY.disconnect)}
                disabled={busy}
                onAction={() =>
                  setAsking({ environmentId, orgId, connectionId: mailbox.connectionId })
                }
              />
            }
          />
        );
      })}
      <AvalonConfirm
        ask={
          disconnecting === null
            ? null
            : {
                title: COPY.disconnectTheirsTitle(
                  disconnecting.account,
                  names.get(disconnecting.personId) ?? null,
                  m,
                ),
                detail: m(COPY.disconnectTheirsDetail),
                action: m(COPY.disconnect),
                destructive: true,
              }
        }
        onConfirm={() => {
          if (disconnecting !== null) void disconnect(disconnecting.connectionId);
        }}
        onClose={() => setAsking(null)}
      />
    </AvalonSettingsSection>
  );
}
