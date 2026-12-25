import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_CONNECTIONS_COPY,
  AVALON_MAIL_COPY,
  avalonConnectionAddCheck,
  avalonServiceChoices,
} from "@t3tools/client-runtime/avalon/avalonConnections";
import {
  AVALON_OWN_CONNECTIONS_COPY as COPY,
  avalonOwnConnectionDetail,
  avalonOwnConnectionRemoveTitle,
  avalonTheirConnectionDetail,
} from "@t3tools/client-runtime/avalon/avalonOwnConnections";
import {
  AvalonConnectionKey,
  type EnvironmentId,
  type AvalonOrgId,
  type AvalonOwnKeyConnection,
  type AvalonPersonKeyConnection,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { useMessages } from "gt-react";
import { PlusIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { useAtomCommand } from "../state/use-atom-command";
import { AvalonConfirm } from "./AvalonConfirm";
import { AddDialog } from "./AvalonConnections";
import { avalonClient } from "./avalonClient";
import { useAvalonMe } from "./useAvalonMe";
import {
  AvalonSettingsEmpty,
  AvalonSettingsLoadFailed,
  AvalonSettingsLoading,
  AvalonSettingsRow,
  AvalonSettingsSection,
} from "./settings/AvalonSettingsLayout";
import { AvalonSettingsField, AvalonSettingsFormDialog } from "./settings/AvalonSettingsControls";

type Target = { readonly environmentId: EnvironmentId; readonly orgId: AvalonOrgId };
const makeKey = Schema.decodeSync(AvalonConnectionKey);

/**
 * Settings → Connections › Your own connections, for everyone: a service connected as their own,
 * which only their agents use, in their own chat. Nobody else's is shown here.
 */
export function AvalonOwnConnections(props: Target) {
  const m = useMessages();
  const { environmentId, orgId } = props;
  const atom = avalonClient.myMailbox({ environmentId, input: { orgId } });
  const result = useAtomValue(atom);
  const reload = useAtomRefresh(atom);
  const view = Option.getOrNull(AsyncResult.value(result));
  const add = useAtomCommand(avalonClient.myConnectionAdd, { reportFailure: false });
  const setKey = useAtomCommand(avalonClient.myConnectionSetKey, { reportFailure: false });
  const remove = useAtomCommand(avalonClient.myMailboxRemove, { reportFailure: false });
  const [adding, setAdding] = useState(false);
  const [rekeying, setRekeying] = useState<AvalonOwnKeyConnection | null>(null);
  const [removing, setRemoving] = useState<AvalonOwnKeyConnection | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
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
    <AvalonSettingsSection
      title={title}
      description={connections.length === 0 ? undefined : m(COPY.reads)}
      problem={problem}
      action={
        services.length === 0 ? undefined : (
          <Button size="xs" variant="outline" disabled={busy} onClick={() => setAdding(true)}>
            <PlusIcon />
            {m(COPY.add)}
          </Button>
        )
      }
    >
      {connections.length === 0 ? (
        <AvalonSettingsEmpty>{m(COPY.none)}</AvalonSettingsEmpty>
      ) : (
        connections.map((connection) => (
          <AvalonSettingsRow
            key={connection.connectionId}
            stack
            title={connection.label}
            detail={avalonOwnConnectionDetail(connection, m)}
            control={
              <div className="flex flex-wrap items-center gap-2">
                {connection.keyed ? (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={busy}
                    onClick={() => setRekeying(connection)}
                  >
                    {m(COPY.replaceKey)}
                  </Button>
                ) : null}
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setRemoving(connection)}
                >
                  {m(COPY.remove)}
                </Button>
              </div>
            }
          />
        ))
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
      {rekeying === null ? null : (
        <ReplaceKey
          label={rekeying.label}
          onClose={() => setRekeying(null)}
          onSave={(key) =>
            change(
              setKey({
                environmentId,
                input: { orgId, connectionId: rekeying.connectionId, key: makeKey(key) },
              }),
              m(COPY.replaceKeyFailed),
            )
          }
        />
      )}
      <AvalonConfirm
        ask={
          removing === null
            ? null
            : {
                title: avalonOwnConnectionRemoveTitle(removing.label, m),
                detail: m(COPY.removeDetail),
                action: m(COPY.remove),
                destructive: true,
              }
        }
        onConfirm={() => {
          if (removing !== null)
            void change(
              remove({ environmentId, input: { orgId, connectionId: removing.connectionId } }),
              m(COPY.removeFailed),
            );
        }}
        onClose={() => setRemoving(null)}
      />
    </AvalonSettingsSection>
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
      notReady={key === "" ? AVALON_MAIL_COPY.keyNeeded : null}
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
  const teammates = props.connections.filter((connection) => connection.personId !== me);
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
      {teammates.map((connection) => (
        <AvalonSettingsRow
          key={connection.connectionId}
          stack
          title={connection.label}
          detail={avalonTheirConnectionDetail(
            connection,
            names.get(connection.personId) ?? connection.personId,
            m,
          )}
          control={
            <Button
              size="xs"
              variant="ghost"
              disabled={busy}
              onClick={() => setRemoving(connection)}
            >
              {m(COPY.remove)}
            </Button>
          }
        />
      ))}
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
