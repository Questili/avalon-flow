import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import {
  KIN_CONNECTIONS_COPY,
  KIN_MAIL_COPY,
  kinConnectionAddCheck,
  kinServiceChoices,
} from "@t3tools/client-runtime/kin/kinConnections";
import {
  KIN_OWN_CONNECTIONS_COPY as COPY,
  kinOwnConnectionDetail,
  kinOwnConnectionRemoveTitle,
  kinTheirConnectionDetail,
} from "@t3tools/client-runtime/kin/kinOwnConnections";
import {
  KinConnectionKey,
  type EnvironmentId,
  type KinOrgId,
  type KinOwnKeyConnection,
  type KinPersonKeyConnection,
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
import { KinConfirm } from "./KinConfirm";
import { AddDialog } from "./KinConnections";
import { kinClient } from "./kinClient";
import { useKinMe } from "./useKinMe";
import {
  KinSettingsEmpty,
  KinSettingsLoadFailed,
  KinSettingsLoading,
  KinSettingsRow,
  KinSettingsSection,
} from "./settings/KinSettingsLayout";
import { KinSettingsField, KinSettingsFormDialog } from "./settings/KinSettingsControls";

type Target = { readonly environmentId: EnvironmentId; readonly orgId: KinOrgId };
const makeKey = Schema.decodeSync(KinConnectionKey);

/**
 * Settings → Connections › Your own connections, for everyone: a service connected as their own,
 * which only their agents use, in their own chat. Nobody else's is shown here.
 */
export function KinOwnConnections(props: Target) {
  const m = useMessages();
  const { environmentId, orgId } = props;
  const atom = kinClient.myMailbox({ environmentId, input: { orgId } });
  const result = useAtomValue(atom);
  const reload = useAtomRefresh(atom);
  const view = Option.getOrNull(AsyncResult.value(result));
  const add = useAtomCommand(kinClient.myConnectionAdd, { reportFailure: false });
  const setKey = useAtomCommand(kinClient.myConnectionSetKey, { reportFailure: false });
  const remove = useAtomCommand(kinClient.myMailboxRemove, { reportFailure: false });
  const [adding, setAdding] = useState(false);
  const [rekeying, setRekeying] = useState<KinOwnKeyConnection | null>(null);
  const [removing, setRemoving] = useState<KinOwnKeyConnection | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const title = m(COPY.title);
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
  // A host from before own connections says nothing about them.
  if (view.keyConnections === undefined) return null;
  const connections = view.keyConnections;
  const services = kinServiceChoices(view.keyServices ?? [], view.moreServices);
  /** One change, then the list again: a teammate's screen hears no "connections" refresh. */
  const change = async (
    sent: Promise<AsyncResult.AsyncResult<unknown, unknown>>,
    doing: string,
  ) => {
    setBusy(true);
    setProblem(null);
    const done = await sent;
    setBusy(false);
    reload();
    if (AsyncResult.isSuccess(done)) return null;
    const text = kinFailureText(done, doing, undefined, m);
    setProblem(text);
    return text;
  };
  return (
    <KinSettingsSection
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
        <KinSettingsEmpty>{m(COPY.none)}</KinSettingsEmpty>
      ) : (
        connections.map((connection) => (
          <KinSettingsRow
            key={connection.connectionId}
            stack
            title={connection.label}
            detail={kinOwnConnectionDetail(connection, m)}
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
              const checked = kinConnectionAddCheck(orgId, draft, services);
              if (!checked.ok) return checked.problem;
              const done = await add({ environmentId, input: checked.input });
              reload();
              return AsyncResult.isSuccess(done)
                ? null
                : kinFailureText(done, "connect it", undefined, m);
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
              "replace the key",
            )
          }
        />
      )}
      <KinConfirm
        ask={
          removing === null
            ? null
            : {
                title: kinOwnConnectionRemoveTitle(removing.label, m),
                detail: m(COPY.removeDetail),
                action: m(COPY.remove),
                destructive: true,
              }
        }
        onConfirm={() => {
          if (removing !== null)
            void change(
              remove({ environmentId, input: { orgId, connectionId: removing.connectionId } }),
              "remove it",
            );
        }}
        onClose={() => setRemoving(null)}
      />
    </KinSettingsSection>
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
    <KinSettingsFormDialog
      title={`${m(COPY.replaceKey)}: ${props.label}`}
      description={KIN_CONNECTIONS_COPY.replaceKeyDetail}
      submitLabel={m(COPY.replaceKey)}
      busy={busy}
      notReady={key === "" ? KIN_MAIL_COPY.keyNeeded : null}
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
      <KinSettingsField label={KIN_CONNECTIONS_COPY.keyLabel}>
        {(ids) => (
          <Input
            id={ids.control}
            type="password"
            value={value}
            placeholder={KIN_CONNECTIONS_COPY.keyPlaceholder}
            autoComplete="off"
            spellCheck={false}
            autoFocus
            onChange={(event) => setValue(event.target.value)}
          />
        )}
      </KinSettingsField>
    </KinSettingsFormDialog>
  );
}

/**
 * The owner level's view of each teammate's own connections: whose and which service, with Remove.
 * Never its key, its tools or what it did.
 */
export function KinTeammatesConnections(
  props: Target & { readonly connections: ReadonlyArray<KinPersonKeyConnection> },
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
  const [removing, setRemoving] = useState<KinPersonKeyConnection | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const me = useKinMe(environmentId, orgId);
  // The viewer's own are under Your own connections already.
  const teammates = props.connections.filter((connection) => connection.personId !== me);
  if (teammates.length === 0) return null;
  const run = async (sent: Promise<AsyncResult.AsyncResult<unknown, unknown>>, doing: string) => {
    setBusy(true);
    const done = await sent;
    setBusy(false);
    setProblem(AsyncResult.isSuccess(done) ? null : kinFailureText(done, doing, undefined, m));
  };
  return (
    <KinSettingsSection
      title={m(COPY.teammatesTitle)}
      description={m(COPY.teammatesDetail)}
      problem={problem}
    >
      {teammates.map((connection) => (
        <KinSettingsRow
          key={connection.connectionId}
          stack
          title={connection.label}
          detail={kinTheirConnectionDetail(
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
      <KinConfirm
        ask={
          removing === null
            ? null
            : {
                title: kinOwnConnectionRemoveTitle(removing.label, m),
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
              "remove it",
            );
        }}
        onClose={() => setRemoving(null)}
      />
    </KinSettingsSection>
  );
}
