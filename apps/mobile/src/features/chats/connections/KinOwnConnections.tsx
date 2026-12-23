import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import { kinFeedViewer } from "@t3tools/client-runtime/kin/kinChatFeed";
import {
  KIN_CONNECTIONS_COPY,
  kinConnectionAddCheck,
  kinConnectionDraft,
  kinConnectionDraftTyped,
  kinServiceChoices,
  type KinConnectionDraft,
} from "@t3tools/client-runtime/kin/kinConnections";
import {
  KIN_OWN_CONNECTIONS_COPY as COPY,
  kinOwnConnectionDetail,
  kinOwnConnectionRemoveTitle,
  kinTheirConnectionDetail,
} from "@t3tools/client-runtime/kin/kinOwnConnections";
import {
  KinConnectionKey,
  type KinMyMailbox,
  type KinOwnKeyConnection,
  type KinPersonKeyConnection,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react-native";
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
import { KinLoadFailed } from "../components/KinLoadFailed";
import { KinScrollView } from "../components/KinScrollView";
import { useKinAskBeforeDiscard } from "../components/KinWorkPieces";
import { kinClient } from "../state/kinClient";
import { KinServiceMark } from "./KinConnectionIcon";
import { useKinHostAt } from "../state/useKinHost";
import {
  decodeConnectionId,
  decodeConnectionsTarget,
  KinConnectionsMissing,
  type KinConnectionParams,
  type KinConnectionsParams,
  type KinConnectionsTarget,
} from "./kinConnectionTarget";

const makeKey = Schema.decodeSync(KinConnectionKey);
type Sent = Promise<AsyncResult.AsyncResult<unknown, unknown>>;

/**
 * Your own connections, under Your mailboxes: each with Replace key (when it has one) and Remove,
 * and Add a connection. Only the person's own; a host from before them shows nothing.
 */
export function KinOwnConnectionsSection(props: {
  readonly params: KinConnectionsParams;
  readonly target: KinConnectionsTarget;
  readonly view: KinMyMailbox;
  readonly reload: () => void;
}) {
  const m = useMessages();
  const navigation = useNavigation();
  const { environmentId, orgId } = props.target;
  const remove = useAtomCommand(kinClient.myMailboxRemove, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (props.view.keyConnections === undefined) return null;
  const connections = props.view.keyConnections;
  const run = async (sent: Sent, doing: string) => {
    setBusy(true);
    setProblem(null);
    const done = await sent;
    setBusy(false);
    // A teammate's screen hears no "connections" refresh, so it reads its list again.
    props.reload();
    if (!AsyncResult.isSuccess(done)) setProblem(kinFailureText(done, doing, undefined, m));
  };
  const confirmRemove = (connection: KinOwnKeyConnection) =>
    Dialog.alert(
      kinOwnConnectionRemoveTitle(connection.label, m),
      m(COPY.removeDetail),
      [
        { text: m(COPY.cancel), style: "cancel" },
        {
          text: m(COPY.remove),
          style: "destructive",
          onPress: () =>
            void run(
              remove({ environmentId, input: { orgId, connectionId: connection.connectionId } }),
              "remove it",
            ),
        },
      ],
      { cancelable: true },
    );
  return (
    <>
      {problem === null ? null : <ErrorBanner message={problem} />}
      {connections.map((connection) => (
        <ListSection
          key={connection.connectionId}
          title={connection.label}
          footer={kinOwnConnectionDetail(connection, m)}
        >
          {connection.keyed ? (
            <ListActionRow
              tone="accent"
              label={m(COPY.replaceKey)}
              loading={busy}
              onPress={() =>
                navigation.navigate("KinOwnConnectionKey", {
                  ...props.params,
                  connectionId: connection.connectionId,
                })
              }
            />
          ) : null}
          <ListActionRow
            tone="danger"
            label={m(COPY.remove)}
            loading={busy}
            onPress={() => confirmRemove(connection)}
          />
        </ListSection>
      ))}
      <ListSection
        title={m(COPY.title)}
        footer={connections.length === 0 ? m(COPY.none) : m(COPY.reads)}
      >
        <ListActionRow
          tone="accent"
          icon="plus"
          label={m(COPY.add)}
          disabled={(props.view.keyServices ?? []).length === 0}
          onPress={() => navigation.navigate("KinOwnConnectionAdd", props.params)}
        />
      </ListSection>
    </>
  );
}

/** The owner level's look at teammates' own connections: whose and which, and Remove. */
export function KinTeammatesConnectionsSection(props: {
  readonly target: KinConnectionsTarget;
  readonly connections: ReadonlyArray<KinPersonKeyConnection>;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, orgId } = props.target;
  const people = useAtomValue(kinClient.people({ environmentId, input: { orgId } }));
  const names = new Map(
    (Option.getOrNull(AsyncResult.value(people))?.people ?? []).map((person) => [
      person.personId,
      person.displayName,
    ]),
  );
  const remove = useAtomCommand(kinClient.connectionRemove, { reportFailure: false });
  const [problem, setProblem] = useState<string | null>(null);
  const host = useKinHostAt(environmentId);
  const me = kinFeedViewer(
    host._tag === "host" && host.probe._tag === "ready" ? host.probe.orgs : null,
    orgId,
  ).personId;
  const teammates = props.connections.filter((connection) => connection.personId !== me);
  if (teammates.length === 0) return null;
  const run = async (sent: Sent, doing: string) => {
    const done = await sent;
    setProblem(AsyncResult.isSuccess(done) ? null : kinFailureText(done, doing, undefined, m));
  };
  const choose = (connection: KinPersonKeyConnection) => {
    const ref = { orgId, connectionId: connection.connectionId };
    Dialog.alert(
      kinOwnConnectionRemoveTitle(connection.label, m),
      m(COPY.theirsRemoveDetail),
      [
        { text: m(COPY.cancel), style: "cancel" },
        {
          text: m(COPY.remove),
          style: "destructive" as const,
          onPress: () => void run(remove({ environmentId, input: ref }), "remove it"),
        },
      ],
      { cancelable: true },
    );
  };
  return (
    <>
      {problem === null ? null : <ErrorBanner message={problem} />}
      <ListSection title={m(COPY.teammatesTitle)} footer={m(COPY.teammatesDetail)}>
        {teammates.map((connection, index) => (
          <View
            key={connection.connectionId}
            className={index === 0 ? undefined : "border-t border-border-subtle"}
          >
            <ListActionRow
              tone="danger"
              label={gt`Remove ${{ name: connection.label }}`}
              description={kinTheirConnectionDetail(
                connection,
                names.get(connection.personId) ?? connection.personId,
                m,
              )}
              onPress={() => choose(connection)}
            />
          </View>
        ))}
      </ListSection>
    </>
  );
}

function useOwnView(target: KinConnectionsTarget) {
  const atom = kinClient.myMailbox({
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
export function KinOwnConnectionAddScreen({ route }: StaticScreenProps<KinConnectionsParams>) {
  const m = useMessages();
  const target = decodeConnectionsTarget(route.params);
  return target === null ? (
    <KinConnectionsMissing title={m(COPY.addTitle)} sheet />
  ) : (
    <AddOwn target={target} />
  );
}

function AddOwn(props: { readonly target: KinConnectionsTarget }) {
  const m = useMessages();
  const navigation = useNavigation();
  const { environmentId, orgId } = props.target;
  const { view, result, reload } = useOwnView(props.target);
  const add = useAtomCommand(kinClient.myConnectionAdd, { reportFailure: false });
  const services = kinServiceChoices(view?.keyServices ?? [], view?.moreServices);
  const [draft, setDraft] = useState<KinConnectionDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const shown = draft ?? kinConnectionDraft(services[0]?.service ?? "custom");
  const leave = useKinAskBeforeDiscard(kinConnectionDraftTyped(shown));
  const custom = shown.service === "custom";
  const service = services.find((entry) => entry.service === shown.service);
  const connect = async (typed?: string) => {
    const filled = { ...shown, key: typed ?? shown.key };
    if (busy) return;
    const checked = kinConnectionAddCheck(orgId, filled, services, m);
    if (!checked.ok) return setProblem(checked.problem);
    setBusy(true);
    setProblem(null);
    const done = await add({ environmentId, input: checked.input });
    setBusy(false);
    reload();
    if (!AsyncResult.isSuccess(done))
      return setProblem(kinFailureText(done, "connect it", undefined, m));
    leave();
    navigation.goBack();
  };
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={m(COPY.addTitle)}
        onClose={() => navigation.goBack()}
        confirm={{
          label: busy ? m(KIN_CONNECTIONS_COPY.connecting) : m(KIN_CONNECTIONS_COPY.connect),
          onPress: () => void connect(),
          loading: busy,
          disabled: busy || view === null || (!custom && shown.key.trim() === ""),
        }}
      />
      <ScreenContent surface="screen">
        <KinScrollView
          automaticallyAdjustKeyboardInsets
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
        >
          {view === null ? (
            AsyncResult.isFailure(result) ? (
              <KinLoadFailed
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
              {problem === null ? null : <ErrorBanner message={problem} />}
              <ListSection
                title={m(KIN_CONNECTIONS_COPY.serviceLabel)}
                footer={service?.setup ?? undefined}
              >
                {services.map((entry, index) => (
                  <ListChoiceRow
                    key={entry.service}
                    label={entry.label}
                    leading={<KinServiceMark service={entry.service} label={entry.label} />}
                    {...(entry.purpose === undefined ? {} : { description: entry.purpose })}
                    selected={entry.service === shown.service}
                    separated={index > 0}
                    disabled={busy}
                    onPress={() => {
                      if (entry.service === shown.service) return;
                      setProblem(null);
                      setDraft({ ...kinConnectionDraft(entry.service), key: shown.key });
                    }}
                  />
                ))}
              </ListSection>
              {custom ? (
                <>
                  <Field label={m(KIN_CONNECTIONS_COPY.urlLabel)}>
                    <TextInput
                      accessibilityLabel={m(KIN_CONNECTIONS_COPY.urlLabel)}
                      value={shown.url}
                      editable={!busy}
                      autoCapitalize="none"
                      autoCorrect={false}
                      keyboardType="url"
                      placeholder={m(KIN_CONNECTIONS_COPY.urlPlaceholder)}
                      placeholderTextColorClassName="accent-placeholder"
                      onChangeText={(url) => setDraft({ ...shown, url })}
                      className="min-h-8 font-sans text-base text-foreground"
                    />
                  </Field>
                  <Field label={m(KIN_CONNECTIONS_COPY.nameOptional)}>
                    <TextInput
                      accessibilityLabel={m(KIN_CONNECTIONS_COPY.nameOptional)}
                      value={shown.label}
                      editable={!busy}
                      autoCorrect={false}
                      placeholder={m(KIN_CONNECTIONS_COPY.namePlaceholder)}
                      placeholderTextColorClassName="accent-placeholder"
                      onChangeText={(label) => setDraft({ ...shown, label })}
                      className="min-h-8 font-sans text-base text-foreground"
                    />
                  </Field>
                </>
              ) : null}
              <Field
                label={m(KIN_CONNECTIONS_COPY.keyLabel)}
                hint={
                  custom
                    ? `${m(KIN_CONNECTIONS_COPY.keyOptional)} ${m(KIN_CONNECTIONS_COPY.keyHint)}`
                    : m(KIN_CONNECTIONS_COPY.keyHint)
                }
              >
                <SecretTextInput
                  accessibilityLabel={m(KIN_CONNECTIONS_COPY.keyLabel)}
                  placeholder={m(KIN_CONNECTIONS_COPY.keyPlaceholder)}
                  value={shown.key}
                  editable={!busy}
                  onChangeText={(key) => setDraft({ ...shown, key })}
                  onSubmitEditing={(key) => void connect(key)}
                />
              </Field>
            </>
          )}
        </KinScrollView>
      </ScreenContent>
    </View>
  );
}

/** Replace the key of one of your own connections. */
export function KinOwnConnectionKeyScreen({ route }: StaticScreenProps<KinConnectionParams>) {
  const m = useMessages();
  const target = decodeConnectionsTarget(route.params);
  const connectionId = decodeConnectionId(route.params);
  return target === null || connectionId === null ? (
    <KinConnectionsMissing title={m(COPY.replaceKey)} sheet />
  ) : (
    <ReplaceOwnKey target={target} connectionId={connectionId} />
  );
}

function ReplaceOwnKey(props: {
  readonly target: KinConnectionsTarget;
  readonly connectionId: KinOwnKeyConnection["connectionId"];
}) {
  const m = useMessages();
  const navigation = useNavigation();
  const { environmentId, orgId } = props.target;
  const { view, reload } = useOwnView(props.target);
  const setKey = useAtomCommand(kinClient.myConnectionSetKey, { reportFailure: false });
  const connection = view?.keyConnections?.find((one) => one.connectionId === props.connectionId);
  const [value, setValue] = useState("");
  const leave = useKinAskBeforeDiscard(value.trim() !== "");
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
      return setProblem(kinFailureText(done, "replace the key", undefined, m));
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
          label: m(KIN_CONNECTIONS_COPY.save),
          onPress: () => void save(),
          loading: busy,
          disabled: busy || value.trim() === "",
        }}
      />
      <ScreenContent surface="screen">
        <KinScrollView
          automaticallyAdjustKeyboardInsets
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
        >
          {problem === null ? null : <ErrorBanner message={problem} />}
          <Field
            label={m(KIN_CONNECTIONS_COPY.keyLabel)}
            hint={`${m(KIN_CONNECTIONS_COPY.replaceKeyDetail)} ${m(KIN_CONNECTIONS_COPY.keyHint)}`}
          >
            <SecretTextInput
              accessibilityLabel={m(KIN_CONNECTIONS_COPY.keyLabel)}
              placeholder={m(KIN_CONNECTIONS_COPY.keyPlaceholder)}
              value={value}
              editable={!busy}
              onChangeText={setValue}
              onSubmitEditing={(text) => void save(text)}
            />
          </Field>
        </KinScrollView>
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
