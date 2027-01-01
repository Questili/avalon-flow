import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_CONNECTION_SEGMENTS_COPY,
  avalonBrokenFirst,
  avalonPersonalStatus,
} from "@t3tools/client-runtime/avalon/avalonConnectionSegments";
import {
  AVALON_CONNECTIONS_COPY,
  AVALON_MY_MAILBOX_COPY as MAILBOX,
  avalonConnectionAddCheck,
  avalonConnectionDraft,
  avalonConnectionDraftLeft,
  avalonConnectionDraftReady,
  avalonConnectionKeyCleared,
  avalonConnectionDraftTyped,
  avalonServiceChoices,
  type AvalonConnectionDraft,
} from "@t3tools/client-runtime/avalon/avalonConnections";
import { AVALON_KEY_CLEARED } from "@t3tools/client-runtime/avalon/avalonKeyAddress";
import {
  AVALON_OWN_CONNECTIONS_COPY as COPY,
  avalonOwnConnectionDetail,
  avalonOwnConnectionRemoveTitle,
  avalonTheirConnectionDetail,
} from "@t3tools/client-runtime/avalon/avalonOwnConnections";
import type { AvalonPersonId } from "@t3tools/contracts/avalonChat";
import {
  AvalonConnectionKey,
  type AvalonConnectionId,
  type AvalonConnectionsView,
  type AvalonMyMailbox,
  type AvalonOwnKeyConnection,
  type AvalonPersonKeyConnection,
} from "@t3tools/contracts/avalonConnections";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { useMessages } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { TextInput, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppBar } from "../../../components/ui/AppBar";
import { AppText as Text } from "../../../components/ui/AppText";
import * as Dialog from "../../../components/ui/Dialog";
import { ErrorBanner } from "../../../components/ui/ErrorBanner";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../../components/ui/ListChoiceRow";
import { ListSection } from "../../../components/ui/ListSection";
import { ScreenContent } from "../../../components/ui/ScreenContent";
import { SecretTextInput } from "../../../components/ui/SecretTextInput";
import { useAtomCommand } from "../../../state/use-atom-command";
import { AvalonLoadFailed } from "../components/AvalonLoadFailed";
import { AvalonScrollView } from "../components/AvalonScrollView";
import { useAvalonAskBeforeDiscard } from "../components/AvalonWorkPieces";
import { AVALON_ACTION_ICONS } from "../components/avalonMenus";
import { avalonClient } from "../state/avalonClient";
import { AvalonConnectionItem } from "./AvalonConnectionItem";
import { AvalonServiceMark } from "./AvalonConnectionIcon";
import {
  decodeConnectionId,
  decodeConnectionsTarget,
  AvalonConnectionsMissing,
  type AvalonConnectionParams,
  type AvalonConnectionsParams,
  type AvalonConnectionsTarget,
} from "./avalonConnectionTarget";

const makeKey = Schema.decodeSync(AvalonConnectionKey);
type Sent = Promise<AsyncResult.AsyncResult<unknown, unknown>>;

/**
 * Your own connections, under your own mail: each with Replace key (when it has one) and Remove in
 * its menu, and Add a connection. Only the person's own; a host from before them shows nothing.
 */
export function AvalonOwnConnectionsSection(props: {
  readonly params: AvalonConnectionsParams;
  readonly target: AvalonConnectionsTarget;
  readonly view: AvalonMyMailbox;
  readonly reload: () => void;
}) {
  const m = useMessages();
  const navigation = useNavigation();
  const { environmentId, orgId } = props.target;
  const remove = useAtomCommand(avalonClient.myMailboxRemove, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (props.view.keyConnections === undefined) return null;
  const connections = props.view.keyConnections;
  const run = async (sent: Sent, failed: string) => {
    setBusy(true);
    setProblem(null);
    const done = await sent;
    setBusy(false);
    // A teammate's screen hears no "connections" refresh, so it reads its list again.
    props.reload();
    if (!AsyncResult.isSuccess(done)) setProblem(avalonFailureText(done, failed, undefined, m));
  };
  const confirmRemove = (connection: AvalonOwnKeyConnection) =>
    Dialog.alert(
      avalonOwnConnectionRemoveTitle(connection.label, m),
      m(COPY.removeDetail),
      [
        { text: m(COPY.cancel), style: "cancel" },
        {
          text: m(COPY.remove),
          style: "destructive",
          onPress: () =>
            void run(
              remove({ environmentId, input: { orgId, connectionId: connection.connectionId } }),
              m(COPY.removeFailed),
            ),
        },
      ],
      { cancelable: true },
    );
  return (
    <>
      {problem === null ? null : <ErrorBanner message={problem} />}
      <ListSection
        title={m(COPY.title)}
        footer={connections.length === 0 ? m(COPY.none) : m(COPY.reads)}
      >
        {avalonBrokenFirst(connections).map((connection, index) => (
          <AvalonConnectionItem
            key={connection.connectionId}
            service={connection.preset}
            label={connection.label}
            description={avalonOwnConnectionDetail(connection, m)}
            {...avalonPersonalStatus(connection, m)}
            separated={index > 0}
            actions={[
              ...(connection.keyed
                ? [
                    {
                      id: "key",
                      title: m(COPY.replaceKey),
                      image: AVALON_ACTION_ICONS.edit,
                      attributes: { disabled: busy },
                    },
                  ]
                : []),
              {
                id: "remove",
                title: m(COPY.remove),
                image: AVALON_ACTION_ICONS.remove,
                attributes: { destructive: true, disabled: busy },
              },
            ]}
            onAction={(action) =>
              action === "key"
                ? navigation.navigate("AvalonOwnConnectionKey", {
                    ...props.params,
                    connectionId: connection.connectionId,
                  })
                : confirmRemove(connection)
            }
          />
        ))}
        <ListActionRow
          tone="accent"
          icon="plus"
          label={m(COPY.add)}
          disabled={(props.view.keyServices ?? []).length === 0}
          onPress={() => navigation.navigate("AvalonOwnConnectionAdd", props.params)}
        />
      </ListSection>
    </>
  );
}

/** Teammates' own mailboxes and connections: whose, which and how each is, and taking one away. */
export function AvalonTeammatesConnectionsSection(props: {
  readonly target: AvalonConnectionsTarget;
  readonly mailboxes: NonNullable<AvalonConnectionsView["mailboxes"]>;
  readonly connections: ReadonlyArray<AvalonPersonKeyConnection>;
  readonly me: AvalonPersonId | null;
}) {
  const m = useMessages();
  const { environmentId, orgId } = props.target;
  const people = useAtomValue(avalonClient.people({ environmentId, input: { orgId } }));
  const names = new Map(
    (Option.getOrNull(AsyncResult.value(people))?.people ?? []).map((person) => [
      person.personId,
      person.displayName,
    ]),
  );
  const remove = useAtomCommand(avalonClient.connectionRemove, { reportFailure: false });
  const [problem, setProblem] = useState<string | null>(null);
  const theirs = <A extends { readonly personId: AvalonPersonId }>(all: ReadonlyArray<A>) =>
    all.filter((one) => one.personId !== props.me);
  const mailboxes = avalonBrokenFirst(theirs(props.mailboxes));
  const connections = avalonBrokenFirst(theirs(props.connections));
  if (mailboxes.length + connections.length === 0)
    return (
      <Text textRole="body" className="px-4 py-6 text-center text-foreground-muted">
        {m(AVALON_CONNECTION_SEGMENTS_COPY.teamEmpty)}
      </Text>
    );
  const askRemove = (ask: {
    readonly connectionId: AvalonConnectionId;
    readonly title: string;
    readonly detail: string;
    readonly action: string;
    readonly failed: string;
  }) =>
    Dialog.alert(
      ask.title,
      ask.detail,
      [
        { text: m(COPY.cancel), style: "cancel" },
        {
          text: ask.action,
          style: "destructive" as const,
          onPress: () => {
            setProblem(null);
            void remove({ environmentId, input: { orgId, connectionId: ask.connectionId } }).then(
              (done) =>
                setProblem(
                  AsyncResult.isSuccess(done)
                    ? null
                    : avalonFailureText(done, ask.failed, undefined, m),
                ),
            );
          },
        },
      ],
      { cancelable: true },
    );
  const taking = (title: string) => [
    {
      id: "remove",
      title,
      image: AVALON_ACTION_ICONS.remove,
      attributes: { destructive: true },
    },
  ];
  return (
    <>
      {problem === null ? null : <ErrorBanner message={problem} />}
      {mailboxes.length === 0 ? null : (
        <ListSection title={m(MAILBOX.teammatesTitle)} footer={m(MAILBOX.teammatesFooter)}>
          {mailboxes.map((mailbox, index) => {
            const name = names.get(mailbox.personId) ?? null;
            return (
              <AvalonConnectionItem
                key={mailbox.connectionId}
                service={null}
                label={name ?? mailbox.account ?? m(MAILBOX.title)}
                {...(name === null || mailbox.account === null
                  ? {}
                  : { description: mailbox.account })}
                {...avalonPersonalStatus(mailbox, m)}
                separated={index > 0}
                actions={taking(m(MAILBOX.disconnect))}
                onAction={() =>
                  askRemove({
                    connectionId: mailbox.connectionId,
                    title: MAILBOX.disconnectTheirsTitle(null, name, m),
                    // iOS cuts an alert title after two lines, so the address goes in the message.
                    detail: [mailbox.account, m(MAILBOX.disconnectTheirsDetail)]
                      .filter((part) => part !== null)
                      .join("\n\n"),
                    action: m(MAILBOX.disconnect),
                    failed: m(MAILBOX.disconnectFailed),
                  })
                }
              />
            );
          })}
        </ListSection>
      )}
      {connections.length === 0 ? null : (
        <ListSection title={m(COPY.teammatesTitle)} footer={m(COPY.teammatesDetail)}>
          {connections.map((connection, index) => (
            <AvalonConnectionItem
              key={connection.connectionId}
              service={connection.preset}
              label={connection.label}
              description={avalonTheirConnectionDetail(
                connection,
                names.get(connection.personId) ?? connection.personId,
                m,
              )}
              {...avalonPersonalStatus(connection, m)}
              separated={index > 0}
              actions={taking(m(COPY.remove))}
              onAction={() =>
                askRemove({
                  connectionId: connection.connectionId,
                  title: avalonOwnConnectionRemoveTitle(connection.label, m),
                  detail: m(COPY.theirsRemoveDetail),
                  action: m(COPY.remove),
                  failed: m(COPY.removeFailed),
                })
              }
            />
          ))}
        </ListSection>
      )}
    </>
  );
}

function useOwnView(target: AvalonConnectionsTarget) {
  const atom = avalonClient.myMailbox({
    environmentId: target.environmentId,
    input: { orgId: target.orgId },
  });
  const result = useAtomValue(atom);
  return {
    result,
    reload: useAtomRefresh(atom),
    view: Option.getOrNull(AsyncResult.value(result)),
  };
}

/** Add a connection of your own: a service, its key, and for another service its address. */
export function AvalonOwnConnectionAddScreen({
  route,
}: StaticScreenProps<AvalonConnectionsParams>) {
  const m = useMessages();
  const target = decodeConnectionsTarget(route.params);
  return target === null ? (
    <AvalonConnectionsMissing title={m(COPY.addTitle)} sheet />
  ) : (
    <AddOwn target={target} />
  );
}

function AddOwn(props: { readonly target: AvalonConnectionsTarget }) {
  const m = useMessages();
  const navigation = useNavigation();
  const { environmentId, orgId } = props.target;
  const { view, result, reload } = useOwnView(props.target);
  const add = useAtomCommand(avalonClient.myConnectionAdd, { reportFailure: false });
  const services = avalonServiceChoices(view?.keyServices ?? [], view?.moreServices);
  const [draft, setDraft] = useState<AvalonConnectionDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const shown = draft ?? avalonConnectionDraft(services[0]?.service ?? "custom");
  const leave = useAvalonAskBeforeDiscard(avalonConnectionDraftTyped(shown));
  const custom = shown.service === "custom";
  const service = services.find((entry) => entry.service === shown.service);
  const gone = avalonConnectionKeyCleared(shown);
  const said = problem ?? (gone === null ? null : m(gone));
  const connect = async (typed?: string) => {
    if (busy) return;
    const ready = avalonConnectionDraftReady({ ...shown, key: typed ?? shown.key });
    setDraft(ready.draft);
    if (ready.stopped) return setProblem(m(AVALON_KEY_CLEARED));
    const checked = avalonConnectionAddCheck(orgId, ready.draft, services, m);
    if (!checked.ok) return setProblem(checked.problem);
    setBusy(true);
    setProblem(null);
    const done = await add({ environmentId, input: checked.input });
    setBusy(false);
    reload();
    if (!AsyncResult.isSuccess(done))
      return setProblem(avalonFailureText(done, m(COPY.addFailed), undefined, m));
    leave();
    navigation.goBack();
  };
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={m(COPY.addTitle)}
        onClose={() => navigation.goBack()}
        confirm={{
          label: busy ? m(AVALON_CONNECTIONS_COPY.connecting) : m(AVALON_CONNECTIONS_COPY.connect),
          onPress: () => void connect(),
          loading: busy,
          disabled: busy || view === null || (!custom && shown.key.trim() === ""),
        }}
      />
      <ScreenContent surface="screen">
        <AvalonScrollView
          automaticallyAdjustKeyboardInsets
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
        >
          {view === null ? (
            AsyncResult.isFailure(result) ? (
              <AvalonLoadFailed
                title={m(COPY.loadFailed)}
                cause={result}
                onRetry={reload}
                variant="sheet"
              />
            ) : (
              <AppActivityIndicator />
            )
          ) : (
            <>
              <Text textRole="body" className="px-2 text-foreground-muted">
                {m(COPY.none)}
              </Text>
              {said === null ? null : <ErrorBanner message={said} />}
              <ListSection
                title={m(AVALON_CONNECTIONS_COPY.serviceLabel)}
                footer={service?.setup ?? undefined}
              >
                {services.map((entry, index) => (
                  <ListChoiceRow
                    key={entry.service}
                    label={entry.label}
                    leading={<AvalonServiceMark service={entry.service} label={entry.label} />}
                    {...(entry.purpose === undefined ? {} : { description: entry.purpose })}
                    selected={entry.service === shown.service}
                    separated={index > 0}
                    disabled={busy}
                    onPress={() => {
                      if (entry.service === shown.service) return;
                      setProblem(null);
                      setDraft(avalonConnectionDraft(entry.service));
                    }}
                  />
                ))}
              </ListSection>
              {custom ? (
                <>
                  <Field label={m(AVALON_CONNECTIONS_COPY.urlLabel)}>
                    <TextInput
                      accessibilityLabel={m(AVALON_CONNECTIONS_COPY.urlLabel)}
                      value={shown.url}
                      editable={!busy}
                      autoCapitalize="none"
                      autoCorrect={false}
                      keyboardType="url"
                      placeholder={m(AVALON_CONNECTIONS_COPY.urlPlaceholder)}
                      placeholderTextColorClassName="accent-placeholder"
                      onChangeText={(url) => setDraft({ ...shown, url })}
                      onBlur={() => {
                        setDraft((now) => now && avalonConnectionDraftLeft(now));
                        if (avalonConnectionKeyCleared(avalonConnectionDraftLeft(shown)))
                          setProblem(null);
                      }}
                      className="min-h-8 font-sans text-base text-foreground"
                    />
                  </Field>
                  <Field label={m(AVALON_CONNECTIONS_COPY.nameOptional)}>
                    <TextInput
                      accessibilityLabel={m(AVALON_CONNECTIONS_COPY.nameOptional)}
                      value={shown.label}
                      editable={!busy}
                      autoCorrect={false}
                      placeholder={m(AVALON_CONNECTIONS_COPY.namePlaceholder)}
                      placeholderTextColorClassName="accent-placeholder"
                      onChangeText={(label) => setDraft({ ...shown, label })}
                      className="min-h-8 font-sans text-base text-foreground"
                    />
                  </Field>
                </>
              ) : null}
              <Field
                label={m(AVALON_CONNECTIONS_COPY.keyLabel)}
                hint={
                  custom
                    ? `${m(AVALON_CONNECTIONS_COPY.keyOptional)} ${m(AVALON_CONNECTIONS_COPY.keyHint)}`
                    : m(AVALON_CONNECTIONS_COPY.keyHint)
                }
              >
                <SecretTextInput
                  accessibilityLabel={m(AVALON_CONNECTIONS_COPY.keyLabel)}
                  placeholder={m(AVALON_CONNECTIONS_COPY.keyPlaceholder)}
                  value={shown.key}
                  editable={!busy}
                  onChangeText={(key) => setDraft({ ...shown, key })}
                  onSubmitEditing={(key) => void connect(key)}
                />
              </Field>
              {custom ? (
                <Field
                  label={m(AVALON_CONNECTIONS_COPY.headerLabel)}
                  hint={m(AVALON_CONNECTIONS_COPY.headerHint)}
                >
                  <TextInput
                    accessibilityLabel={m(AVALON_CONNECTIONS_COPY.headerLabel)}
                    value={shown.header}
                    editable={!busy}
                    autoCapitalize="none"
                    autoCorrect={false}
                    placeholder={m(AVALON_CONNECTIONS_COPY.headerPlaceholder)}
                    placeholderTextColorClassName="accent-placeholder"
                    onChangeText={(header) => setDraft({ ...shown, header })}
                    className="min-h-8 font-sans text-base text-foreground"
                  />
                </Field>
              ) : null}
            </>
          )}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}

/** Replace the key of one of your own connections. */
export function AvalonOwnConnectionKeyScreen({ route }: StaticScreenProps<AvalonConnectionParams>) {
  const m = useMessages();
  const target = decodeConnectionsTarget(route.params);
  const connectionId = decodeConnectionId(route.params);
  return target === null || connectionId === null ? (
    <AvalonConnectionsMissing title={m(COPY.replaceKey)} sheet />
  ) : (
    <ReplaceOwnKey key={connectionId} target={target} connectionId={connectionId} />
  );
}

function ReplaceOwnKey(props: {
  readonly target: AvalonConnectionsTarget;
  readonly connectionId: AvalonOwnKeyConnection["connectionId"];
}) {
  const m = useMessages();
  const navigation = useNavigation();
  const { environmentId, orgId } = props.target;
  const { view, reload } = useOwnView(props.target);
  const setKey = useAtomCommand(avalonClient.myConnectionSetKey, { reportFailure: false });
  const connection = view?.keyConnections?.find((one) => one.connectionId === props.connectionId);
  const [value, setValue] = useState("");
  const leave = useAvalonAskBeforeDiscard(value.trim() !== "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const save = async (typed?: string) => {
    const key = (typed ?? value).trim();
    if (busy || key === "") return;
    setBusy(true);
    setProblem(null);
    const done = await setKey({
      environmentId,
      input: { orgId, connectionId: props.connectionId, key: makeKey(key) },
    });
    setBusy(false);
    reload();
    if (!AsyncResult.isSuccess(done))
      return setProblem(avalonFailureText(done, m(COPY.replaceKeyFailed), undefined, m));
    leave();
    navigation.goBack();
  };
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={
          connection === undefined
            ? m(COPY.replaceKey)
            : `${m(COPY.replaceKey)}: ${connection.label}`
        }
        onClose={() => navigation.goBack()}
        confirm={{
          label: m(AVALON_CONNECTIONS_COPY.save),
          onPress: () => void save(),
          loading: busy,
          disabled: busy || value.trim() === "",
        }}
      />
      <ScreenContent surface="screen">
        <AvalonScrollView
          automaticallyAdjustKeyboardInsets
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
        >
          {problem === null ? null : <ErrorBanner message={problem} />}
          <Field
            label={m(AVALON_CONNECTIONS_COPY.keyLabel)}
            hint={`${m(AVALON_CONNECTIONS_COPY.replaceKeyDetail)} ${m(AVALON_CONNECTIONS_COPY.keyHint)}`}
          >
            <SecretTextInput
              accessibilityLabel={m(AVALON_CONNECTIONS_COPY.keyLabel)}
              placeholder={m(AVALON_CONNECTIONS_COPY.keyPlaceholder)}
              value={value}
              editable={!busy}
              onChangeText={setValue}
              onSubmitEditing={(text) => void save(text)}
            />
          </Field>
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}

function Field(props: {
  readonly label: string;
  readonly hint?: string;
  readonly children: ReactNode;
}) {
  return (
    <View className="gap-2">
      <ListSection>
        <View className="gap-2 px-4 py-3">
          <Text className="text-sm text-foreground-muted">{props.label}</Text>
          {props.children}
        </View>
      </ListSection>
      {props.hint === undefined ? null : (
        <Text textRole="footnote" className="px-4 text-foreground-muted">
          {props.hint}
        </Text>
      )}
    </View>
  );
}
