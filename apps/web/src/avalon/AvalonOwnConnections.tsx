import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_CONNECTIONS_COPY,
  AVALON_MAIL_COPY as MAIL,
  avalonConnectionAddCheck,
  avalonServiceChoices,
} from "@t3tools/client-runtime/avalon/avalonConnections";
import {
  avalonBrokenFirst,
  avalonPersonalStatus,
} from "@t3tools/client-runtime/avalon/avalonConnectionSegments";
import {
  AVALON_OWN_CONNECTIONS_COPY as COPY,
  avalonOwnConnectionDetail,
  avalonOwnConnectionRemoveTitle,
  avalonTheirConnectionDetail,
} from "@t3tools/client-runtime/avalon/avalonOwnConnections";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import {
  AvalonConnectionKey,
  type AvalonConnectionId,
  type AvalonOwnKeyConnection,
  type AvalonPersonKeyConnection,
} from "@t3tools/contracts/avalonConnections";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { useMessages } from "gt-react";
import { PlusIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { useAtomCommand } from "../state/use-atom-command";
import { AvalonConfirm } from "./AvalonConfirm";
import { AvalonConnectionMark } from "./AvalonConnectionIcon";
import { AddDialog } from "./AvalonConnections";
import { AvalonTeammateMenu } from "./AvalonTeammateMenu";
import { avalonClient } from "./avalonClient";
import { useAvalonMe } from "./useAvalonMe";
import {
  AvalonSettingsEmpty,
  AvalonSettingsLoadFailed,
  AvalonSettingsLoading,
  AvalonSettingsPage,
  AvalonSettingsRow,
  AvalonSettingsSection,
  AvalonSettingsStatus,
} from "./settings/AvalonSettingsLayout";
import { AvalonSettingsField, AvalonSettingsFormDialog } from "./settings/AvalonSettingsControls";

type Target = { readonly environmentId: EnvironmentId; readonly orgId: AvalonOrgId };
const makeKey = Schema.decodeSync(AvalonConnectionKey);

/**
 * Settings → Connections › Your own connections, for everyone: a service connected as their own,
 * which only their agents use, in their own chat. Nobody else's is shown here.
 */
export function AvalonOwnConnections(
  props: Target & {
    /** Opens a connection's own page, which holds its key and Remove. */
    readonly onOpen: (connectionId: AvalonConnectionId) => void;
  },
) {
  const m = useMessages();
  const { environmentId, orgId } = props;
  const atom = avalonClient.myMailbox({ environmentId, input: { orgId } });
  const result = useAtomValue(atom);
  const reload = useAtomRefresh(atom);
  const view = Option.getOrNull(AsyncResult.value(result));
  const add = useAtomCommand(avalonClient.myConnectionAdd, { reportFailure: false });
  const [adding, setAdding] = useState(false);
  const title = m(COPY.title);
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
  // A host from before own connections says nothing about them.
  if (view.keyConnections === undefined) return null;
  const connections = view.keyConnections;
  const services = avalonServiceChoices(view.keyServices ?? [], view.moreServices);
  return (
    <AvalonSettingsSection
      title={title}
      action={
        services.length === 0 ? undefined : (
          <Button size="xs" variant="outline" onClick={() => setAdding(true)}>
            <PlusIcon />
            {m(COPY.add)}
          </Button>
        )
      }
    >
      {connections.length === 0 ? (
        <AvalonSettingsEmpty>{m(COPY.none)}</AvalonSettingsEmpty>
      ) : (
        avalonBrokenFirst(connections).map((connection) => {
          const { dot, problem } = avalonPersonalStatus(connection, m);
          return (
            <AvalonSettingsRow
              key={connection.connectionId}
              leading={
                <AvalonConnectionMark
                  service={connection.preset}
                  label={connection.label}
                  dot={dot}
                />
              }
              title={connection.label}
              detail={avalonOwnConnectionDetail(connection, m)}
              status={
                problem === null ? null : (
                  <AvalonSettingsStatus tone={dot === "danger" ? "error" : "attention"}>
                    {problem}
                  </AvalonSettingsStatus>
                )
              }
              openLabel={`${m(MAIL.open)}: ${connection.label}`}
              onOpen={() => props.onOpen(connection.connectionId)}
            />
          );
        })
      )}
      {adding ? (
        <AddDialog
          title={m(COPY.addTitle)}
          offered={services}
          services={services}
          signInAddress={view.signInAddress}
          actions={null}
          own={{
            add: async (draft) => {
              const checked = avalonConnectionAddCheck(orgId, draft, services);
              if (!checked.ok) return checked.problem;
              const done = await add({ environmentId, input: checked.input });
              reload();
              return AsyncResult.isSuccess(done)
                ? null
                : avalonFailureText(done, m(COPY.addFailed), undefined, m);
            },
          }}
          onClose={() => setAdding(false)}
          onAdded={() => setAdding(false)}
        />
      ) : null}
    </AvalonSettingsSection>
  );
}

/** One of the reader's own connections: who uses it, its key to replace, and Remove last. */
export function AvalonOwnConnectionPage(
  props: Target & {
    readonly connection: AvalonOwnKeyConnection;
    readonly onRemoved: () => void;
  },
) {
  const m = useMessages();
  const { environmentId, orgId, connection } = props;
  const { connectionId } = connection;
  const reload = useAtomRefresh(avalonClient.myMailbox({ environmentId, input: { orgId } }));
  const setKey = useAtomCommand(avalonClient.myConnectionSetKey, { reportFailure: false });
  const remove = useAtomCommand(avalonClient.myMailboxRemove, { reportFailure: false });
  const [open, setOpen] = useState<"key" | "remove" | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** One change, then the list again: a teammate's screen hears no "connections" refresh. */
  const change = async (
    sent: Promise<AsyncResult.AsyncResult<unknown, unknown>>,
    failed: string,
  ) => {
    setBusy(true);
    setProblem(null);
    const done = await sent;
    setBusy(false);
    reload();
    if (AsyncResult.isSuccess(done)) return null;
    const text = avalonFailureText(done, failed, undefined, m);
    setProblem(text);
    return text;
  };
  return (
    <AvalonSettingsPage purpose={m(COPY.reads)}>
      <AvalonSettingsSection problem={problem}>
        {connection.keyed ? (
          <AvalonSettingsRow
            title={m(AVALON_CONNECTIONS_COPY.keyLabel)}
            wrap
            detail={m(MAIL.keyDetail)}
            openLabel={m(COPY.replaceKey)}
            onOpen={() => {
              if (!busy) setOpen("key");
            }}
          />
        ) : null}
        <AvalonSettingsRow
          title={m(MAIL.removeService)}
          wrap
          detail={m(MAIL.removeRowDetail)}
          control={
            <Button
              size="sm"
              variant="destructive-outline"
              disabled={busy}
              onClick={() => setOpen("remove")}
            >
              {m(COPY.remove)}
            </Button>
          }
        />
      </AvalonSettingsSection>
      {open === "key" ? (
        <ReplaceKey
          label={connection.label}
          onClose={() => setOpen(null)}
          onSave={(key) =>
            change(
              setKey({ environmentId, input: { orgId, connectionId, key: makeKey(key) } }),
              m(COPY.replaceKeyFailed),
            )
          }
        />
      ) : null}
      <AvalonConfirm
        ask={
          open !== "remove"
            ? null
            : {
                title: avalonOwnConnectionRemoveTitle(connection.label, m),
                detail: m(COPY.removeDetail),
                action: m(COPY.remove),
                destructive: true,
              }
        }
        onConfirm={() =>
          void change(
            remove({ environmentId, input: { orgId, connectionId } }),
            m(COPY.removeFailed),
          ).then((failed) => {
            if (failed === null) props.onRemoved();
          })
        }
        onClose={() => setOpen(null)}
      />
    </AvalonSettingsPage>
  );
}

function ReplaceKey(props: {
  readonly label: string;
  readonly onSave: (key: string) => Promise<string | null>;
  readonly onClose: () => void;
}) {
  const m = useMessages();
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const key = value.trim();
  return (
    <AvalonSettingsFormDialog
      title={`${m(COPY.replaceKey)}: ${props.label}`}
      description={AVALON_CONNECTIONS_COPY.replaceKeyDetail}
      submitLabel={m(COPY.replaceKey)}
      busy={busy}
      notReady={key === "" ? MAIL.keyNeeded : null}
      problem={problem}
      typed={key !== ""}
      onSubmit={() => {
        setBusy(true);
        void props.onSave(key).then((failed) => {
          setBusy(false);
          setProblem(failed);
          if (failed === null) props.onClose();
        });
      }}
      onClose={props.onClose}
    >
      <AvalonSettingsField label={AVALON_CONNECTIONS_COPY.keyLabel}>
        {(ids) => (
          <Input
            id={ids.control}
            type="password"
            value={value}
            placeholder={AVALON_CONNECTIONS_COPY.keyPlaceholder}
            autoComplete="off"
            spellCheck={false}
            autoFocus
            onChange={(event) => setValue(event.target.value)}
          />
        )}
      </AvalonSettingsField>
    </AvalonSettingsFormDialog>
  );
}

/**
 * The owner level's view of each teammate's own connections: whose and which service, with Remove.
 * Never its key, its tools or what it did.
 */
export function AvalonTeammatesConnections(
  props: Target & { readonly connections: ReadonlyArray<AvalonPersonKeyConnection> },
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
  const [removing, setRemoving] = useState<AvalonPersonKeyConnection | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const me = useAvalonMe(environmentId, orgId);
  // The viewer's own are under Your own connections already.
  const teammates = avalonBrokenFirst(
    props.connections.filter((connection) => connection.personId !== me),
  );
  if (teammates.length === 0) return null;
  const run = async (sent: Promise<AsyncResult.AsyncResult<unknown, unknown>>, failed: string) => {
    setBusy(true);
    const done = await sent;
    setBusy(false);
    setProblem(AsyncResult.isSuccess(done) ? null : avalonFailureText(done, failed, undefined, m));
  };
  return (
    <AvalonSettingsSection
      title={m(COPY.teammatesTitle)}
      description={m(COPY.teammatesDetail)}
      problem={problem}
    >
      {teammates.map((connection) => {
        const { dot, problem: wrong } = avalonPersonalStatus(connection, m);
        return (
          <AvalonSettingsRow
            key={connection.connectionId}
            leading={
              <AvalonConnectionMark
                service={connection.preset}
                label={connection.label}
                dot={dot}
              />
            }
            title={connection.label}
            detail={avalonTheirConnectionDetail(
              connection,
              names.get(connection.personId) ?? connection.personId,
              m,
            )}
            status={
              wrong === null ? null : (
                <AvalonSettingsStatus tone={dot === "danger" ? "error" : "attention"}>
                  {wrong}
                </AvalonSettingsStatus>
              )
            }
            control={
              <AvalonTeammateMenu
                name={connection.label}
                action={m(COPY.remove)}
                disabled={busy}
                onAction={() => setRemoving(connection)}
              />
            }
          />
        );
      })}
      <AvalonConfirm
        ask={
          removing === null
            ? null
            : {
                title: avalonOwnConnectionRemoveTitle(removing.label, m),
                detail: m(COPY.theirsRemoveDetail),
                action: m(COPY.remove),
                destructive: true,
              }
        }
        onConfirm={() => {
          if (removing !== null)
            void run(
              remove({
                environmentId,
                input: { orgId, connectionId: removing.connectionId },
              }),
              m(COPY.removeFailed),
            );
        }}
        onClose={() => setRemoving(null)}
      />
    </AvalonSettingsSection>
  );
}
