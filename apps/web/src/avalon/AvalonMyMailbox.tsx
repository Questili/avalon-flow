import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import {
  AVALON_MY_MAILBOX_COPY as COPY,
  avalonMyMailboxes,
  avalonMyMailboxLine,
  avalonOwnMailboxReads,
} from "@t3tools/client-runtime/avalon/avalonConnections";
import { avalonAccessAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import type {
  EnvironmentId,
  AvalonConnectionId,
  AvalonConnectionPreset,
  AvalonOrgId,
  AvalonOwnMailbox,
  AvalonPersonMailbox,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { MailIcon, PlusIcon } from "lucide-react";
import { useGT, useMessages } from "gt-react";
import { useRef, useState } from "react";

import { Button } from "../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { connectionAtomRuntime } from "../connection/runtime";
import { useAtomCommand } from "../state/use-atom-command";
import { AvalonConfirm } from "./AvalonConfirm";
import { avalonConnectionBrandKind } from "@t3tools/client-runtime/avalon/avalonConnectionBrand";
import { AvalonConnectionIcon } from "./AvalonConnectionIcon";
import { openSignInWindow, SignInWaiting } from "./AvalonConnectionSignIn";
import { avalonClient } from "./avalonClient";
import { useAvalonMe } from "./useAvalonMe";
import {
  AvalonSettingsLoadFailed,
  AvalonSettingsLoading,
  AvalonSettingsRow,
  AvalonSettingsSection,
  AvalonSettingsStatus,
} from "./settings/AvalonSettingsLayout";

type Target = { readonly environmentId: EnvironmentId; readonly orgId: AvalonOrgId };

/**
 * Settings › Connections › Your mailbox, for everyone: connect your own Google or Microsoft mail,
 * see which address is connected, sign in again, disconnect. Nobody else's is shown here.
 */
export function AvalonMyMailbox(
  props: Target & {
    readonly title?: string;
    /** What a first one is wanted for, where it is asked for. */
    readonly purpose?: string;
  },
) {
  const gt = useGT();
  const m = useMessages();
  const title = props.title ?? m(COPY.title);
  const { environmentId, orgId } = props;
  const atom = avalonClient.myMailbox({ environmentId, input: { orgId } });
  const result = useAtomValue(atom);
  const reload = useAtomRefresh(atom);
  const view = Option.getOrNull(AsyncResult.value(result));
  const start = useAtomCommand(avalonClient.myMailboxSignInStart, { reportFailure: false });
  const finish = useAtomCommand(avalonClient.myMailboxSignInFinish, { reportFailure: false });
  const remove = useAtomCommand(avalonClient.myMailboxRemove, { reportFailure: false });
  const move = useAtomCommand(avalonClient.mailboxMove, { reportFailure: false });
  const canMove = useAtomValue(avalonClient.mailboxMove.permissionAtom(environmentId));
  const viewer = useAtomValue(avalonAccessAtom(connectionAtomRuntime, environmentId));
  const [moving, setMoving] = useState<AvalonOwnMailbox | null>(null);
  const [disconnecting, setDisconnecting] = useState<AvalonOwnMailbox | null>(null);
  const [waiting, setWaiting] = useState<{
    host: string;
    url: string;
    signInId: string;
    popup: Window | null;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (view === null)
    return (
      <AvalonSettingsSection title={title}>
        {AsyncResult.isFailure(result) ? (
          <AvalonSettingsLoadFailed onRetry={reload}>{m(COPY.loadFailed)}</AvalonSettingsLoadFailed>
        ) : (
          <AvalonSettingsLoading />
        )}
      </AvalonSettingsSection>
    );
  const line = avalonMyMailboxLine(view, m);
  const all = avalonMyMailboxes(view);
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
    if (!AsyncResult.isSuccess(done))
      setProblem(avalonFailureText(done, m(COPY.disconnectFailed), undefined, m));
    // A member's screen hears no "connections" refresh, so it reads its own list again.
    else reload();
  };
  const giveToCompany = async (connectionId: AvalonConnectionId) => {
    setBusy(true);
    setProblem(null);
    const done = await move({ environmentId, input: { orgId, connectionId, to: "company" } });
    setBusy(false);
    if (!AsyncResult.isSuccess(done))
      setProblem(avalonFailureText(done, m(COPY.moveFailed), undefined, m));
  };
  return (
    <AvalonSettingsSection
      title={title}
      description={
        all.length === 0
          ? (props.purpose ?? line.text)
          : `${line.text} ${avalonOwnMailboxReads(viewer, all.length, m)}`
      }
      problem={problem}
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
        : all.map((mailbox) => {
            const lapsed = mailbox.state === "needs_sign_in" || mailbox.needsSignInToSend === true;
            const brand = avalonConnectionBrandKind(mailbox.preset);
            return (
              <AvalonSettingsRow
                key={mailbox.connectionId}
                stack
                leading={brand === null ? undefined : <AvalonConnectionIcon service={brand} />}
                title={mailbox.account ?? m(COPY.title)}
                detail={m(COPY.yours)}
                status={
                  lapsed ? (
                    <AvalonSettingsStatus tone="attention">
                      {m(COPY.signInAgain)}
                    </AvalonSettingsStatus>
                  ) : null
                }
                control={
                  <div className="flex flex-wrap gap-1">
                    {lapsed && mailbox.preset !== null ? (
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void signIn(mailbox.preset!, mailbox.connectionId)}
                      >
                        {m(COPY.signInAgain)}
                      </Button>
                    ) : null}
                    {canMove ? (
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={busy}
                        onClick={() => setMoving(mailbox)}
                      >
                        {m(COPY.makeCompanys)}
                      </Button>
                    ) : null}
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => setDisconnecting(mailbox)}
                    >
                      {m(COPY.disconnect)}
                    </Button>
                  </div>
                }
              />
            );
          })}
      <AvalonConfirm
        ask={
          moving === null
            ? null
            : {
                title: COPY.makeCompanysTitle(moving.account ?? m(COPY.title), m),
                detail: m(COPY.makeCompanysDetail),
                action: m(COPY.makeCompanysAction),
              }
        }
        onConfirm={() => {
          if (moving !== null) void giveToCompany(moving.connectionId);
        }}
        onClose={() => setMoving(null)}
      />
      <AvalonConfirm
        ask={
          disconnecting === null
            ? null
            : {
                title: gt`Disconnect ${{ account: disconnecting.account ?? m(COPY.title) }}?`,
                detail: gt`Avalon Flow will stop reading and sending mail with this mailbox until you connect it again.`,
                action: m(COPY.disconnect),
                destructive: true,
              }
        }
        onConfirm={() => {
          if (disconnecting !== null) void disconnect(disconnecting.connectionId);
        }}
        onClose={() => setDisconnecting(null)}
      />
      {waiting === null ? null : (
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
      )}
    </AvalonSettingsSection>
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
  // The viewer's own are under Your mailboxes already.
  const teammates = props.mailboxes.filter((mailbox) => mailbox.personId !== me);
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
        const brand = avalonConnectionBrandKind(mailbox.preset);
        return (
          <AvalonSettingsRow
            key={mailbox.connectionId}
            stack
            leading={
              brand === null ? (
                <MailIcon aria-hidden="true" className="size-4" />
              ) : (
                <AvalonConnectionIcon service={brand} />
              )
            }
            title={names.get(mailbox.personId) ?? mailbox.account ?? m(COPY.title)}
            detail={mailbox.account ?? undefined}
            status={
              mailbox.state === "needs_sign_in" || mailbox.needsSignInToSend === true ? (
                <AvalonSettingsStatus tone="attention">
                  {m(COPY.teammateNeedsSignIn)}
                </AvalonSettingsStatus>
              ) : null
            }
            control={
              <Button
                size="xs"
                variant="ghost"
                disabled={busy}
                onClick={() =>
                  setAsking({ environmentId, orgId, connectionId: mailbox.connectionId })
                }
              >
                {m(COPY.disconnect)}
              </Button>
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
