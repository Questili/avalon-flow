import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import {
  KIN_MY_MAILBOX_COPY as COPY,
  kinMyMailboxes,
  kinMyMailboxLine,
  kinOwnMailboxReads,
} from "@t3tools/client-runtime/kin/kinConnections";
import { kinAccessAtom } from "@t3tools/client-runtime/kin/kinAccess";
import { kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import type {
  EnvironmentId,
  KinConnectionId,
  KinConnectionPreset,
  KinOrgId,
  KinOwnMailbox,
  KinPersonMailbox,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { MailIcon, PlusIcon } from "lucide-react";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { Button } from "../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { connectionAtomRuntime } from "../connection/runtime";
import { useAtomCommand } from "../state/use-atom-command";
import { KinConfirm } from "./KinConfirm";
import { kinConnectionBrandKind } from "@t3tools/client-runtime/kin/kinConnectionBrand";
import { KinConnectionIcon } from "./KinConnectionIcon";
import { openSignInWindow, SignInWaiting } from "./KinConnectionSignIn";
import { kinClient } from "./kinClient";
import { useKinMe } from "./useKinMe";
import {
  KinSettingsLoadFailed,
  KinSettingsLoading,
  KinSettingsRow,
  KinSettingsSection,
  KinSettingsStatus,
} from "./settings/KinSettingsLayout";

type Target = { readonly environmentId: EnvironmentId; readonly orgId: KinOrgId };

/**
 * Settings › Connections › Your mailbox, for everyone: connect your own Google or Microsoft mail,
 * see which address is connected, sign in again, disconnect. Nobody else's is shown here.
 */
export function KinMyMailbox(props: Target & { readonly title?: string }) {
  const gt = useGT();
  const m = useMessages();
  const title = props.title ?? m(COPY.title);
  const { environmentId, orgId } = props;
  const atom = kinClient.myMailbox({ environmentId, input: { orgId } });
  const result = useAtomValue(atom);
  const reload = useAtomRefresh(atom);
  const view = Option.getOrNull(AsyncResult.value(result));
  const start = useAtomCommand(kinClient.myMailboxSignInStart, { reportFailure: false });
  const finish = useAtomCommand(kinClient.myMailboxSignInFinish, { reportFailure: false });
  const remove = useAtomCommand(kinClient.myMailboxRemove, { reportFailure: false });
  const move = useAtomCommand(kinClient.mailboxMove, { reportFailure: false });
  const canMove = useAtomValue(kinClient.mailboxMove.permissionAtom(environmentId));
  const viewer = useAtomValue(kinAccessAtom(connectionAtomRuntime, environmentId));
  const [moving, setMoving] = useState<KinOwnMailbox | null>(null);
  const [disconnecting, setDisconnecting] = useState<KinOwnMailbox | null>(null);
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
      <KinSettingsSection title={title}>
        {AsyncResult.isFailure(result) ? (
          <KinSettingsLoadFailed onRetry={reload}>{m(COPY.loadFailed)}</KinSettingsLoadFailed>
        ) : (
          <KinSettingsLoading />
        )}
      </KinSettingsSection>
    );
  const line = kinMyMailboxLine(view, m);
  const all = kinMyMailboxes(view);
  /** A first mailbox, another beside those connected, or one of them again. */
  const signIn = async (service: KinConnectionPreset, again?: KinConnectionId) => {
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
      setProblem(kinFailureText(started, "start the sign-in", undefined, m));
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
  const disconnect = async (connectionId: KinConnectionId) => {
    setBusy(true);
    setProblem(null);
    const done = await remove({ environmentId, input: { orgId, connectionId } });
    setBusy(false);
    if (!AsyncResult.isSuccess(done))
      setProblem(kinFailureText(done, "disconnect your mailbox", undefined, m));
    // A member's screen hears no "connections" refresh, so it reads its own list again.
    else reload();
  };
  const giveToCompany = async (connectionId: KinConnectionId) => {
    setBusy(true);
    setProblem(null);
    const done = await move({ environmentId, input: { orgId, connectionId, to: "company" } });
    setBusy(false);
    if (!AsyncResult.isSuccess(done))
      setProblem(kinFailureText(done, m(COPY.moving), undefined, m));
  };
  return (
    <KinSettingsSection
      title={title}
      description={
        all.length === 0 ? line.text : `${line.text} ${kinOwnMailboxReads(viewer, all.length, m)}`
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
                const brand = kinConnectionBrandKind(service.service);
                return (
                  <MenuItem
                    key={service.service}
                    disabled={!service.ready}
                    onClick={() => void signIn(service.service)}
                  >
                    {brand === null ? null : <KinConnectionIcon service={brand} />}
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
            const brand = kinConnectionBrandKind(service.service);
            return (
              <KinSettingsRow
                key={service.service}
                leading={brand === null ? undefined : <KinConnectionIcon service={brand} />}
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
            const brand = kinConnectionBrandKind(mailbox.preset);
            return (
              <KinSettingsRow
                key={mailbox.connectionId}
                stack
                leading={brand === null ? undefined : <KinConnectionIcon service={brand} />}
                title={mailbox.account ?? m(COPY.title)}
                detail={m(COPY.yours)}
                status={
                  lapsed ? (
                    <KinSettingsStatus tone="attention">{m(COPY.signInAgain)}</KinSettingsStatus>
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
      <KinConfirm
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
      <KinConfirm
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
                return kinFailureText(done, "finish the sign-in", undefined, m);
              setWaiting(null);
              reload();
              return null;
            }}
          />
        </div>
      )}
    </KinSettingsSection>
  );
}

/**
 * The owner level's view of each person's own mailbox: whose, and which address, with Disconnect.
 * Never what is in it.
 */
export function KinPeopleMailboxes(
  props: Target & {
    readonly mailboxes: ReadonlyArray<
      KinPersonMailbox & { readonly preset?: KinConnectionPreset | null }
    >;
  },
) {
  const m = useMessages();
  const { environmentId, orgId } = props;
  const people = useAtomValue(kinClient.people({ environmentId, input: { orgId } }));
  const names = new Map(
    (Option.getOrNull(AsyncResult.value(people))?.people ?? []).map((person) => [
      person.personId,
      person.displayName,
    ]),
  );
  const remove = useAtomCommand(kinClient.connectionRemove, { reportFailure: false });
  const [problem, setProblem] = useState<string | null>(null);
  const me = useKinMe(environmentId, orgId);
  // The viewer's own are under Your mailboxes already.
  const teammates = props.mailboxes.filter((mailbox) => mailbox.personId !== me);
  if (teammates.length === 0) return null;
  return (
    <KinSettingsSection
      title={m(COPY.teammatesTitle)}
      description={m(COPY.teammatesFooter)}
      problem={problem}
    >
      {teammates.map((mailbox) => {
        const brand = kinConnectionBrandKind(mailbox.preset);
        return (
          <KinSettingsRow
            key={mailbox.connectionId}
            stack
            leading={
              brand === null ? (
                <MailIcon aria-hidden="true" className="size-4" />
              ) : (
                <KinConnectionIcon service={brand} />
              )
            }
            title={names.get(mailbox.personId) ?? mailbox.account ?? m(COPY.title)}
            detail={mailbox.account ?? undefined}
            status={
              mailbox.state === "needs_sign_in" || mailbox.needsSignInToSend === true ? (
                <KinSettingsStatus tone="attention">
                  {m(COPY.teammateNeedsSignIn)}
                </KinSettingsStatus>
              ) : null
            }
            control={
              <Button
                size="xs"
                variant="ghost"
                onClick={() =>
                  void remove({
                    environmentId,
                    input: { orgId, connectionId: mailbox.connectionId },
                  }).then((done) =>
                    setProblem(
                      AsyncResult.isSuccess(done)
                        ? null
                        : kinFailureText(done, "disconnect it", undefined, m),
                    ),
                  )
                }
              >
                {m(COPY.disconnect)}
              </Button>
            }
          />
        );
      })}
    </KinSettingsSection>
  );
}
