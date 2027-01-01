import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { AVALON_OFFLINE_PAGE } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_CONNECTIONS_COPY as COPY,
  AVALON_OWNER_CLIENT_SETUP,
  avalonConnectionChange,
  avalonConnectionDraft,
  avalonConnectionDraftLeft,
  avalonConnectionDraftReady,
  avalonConnectionKeyCleared,
  avalonConnectionDraftTyped,
  avalonIsMailConnection,
  avalonIsOwnerClientService,
  avalonServiceChoices,
  avalonServiceLine,
  avalonServiceOwnerLine,
  avalonServicesFound,
  type AvalonConnectionDraft,
} from "@t3tools/client-runtime/avalon/avalonConnections";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { AVALON_KEY_CLEARED } from "@t3tools/client-runtime/avalon/avalonKeyAddress";
import { avalonFormTyped } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { AvalonConnectionKey, type AvalonConnectionId } from "@t3tools/contracts/avalonConnections";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState, type ComponentRef, type ReactNode, type RefObject } from "react";
import { TextInput, type TextInputInstance, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppBar } from "../../../components/ui/AppBar";
import { AppText as Text } from "../../../components/ui/AppText";
import * as Dialog from "../../../components/ui/Dialog";
import { EmptyState } from "../../../components/ui/EmptyState";
import { ErrorBanner } from "../../../components/ui/ErrorBanner";
import { ListChoiceRow } from "../../../components/ui/ListChoiceRow";
import { ListSection } from "../../../components/ui/ListSection";
import { ScreenContent } from "../../../components/ui/ScreenContent";
import { AvalonScrollView } from "../components/AvalonScrollView";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { SearchField } from "../../../components/ui/SearchField";
import { SecretTextInput } from "../../../components/ui/SecretTextInput";
import { tryCopyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import { useAtomCommand } from "../../../state/use-atom-command";
import { AvalonLoadFailed } from "../components/AvalonLoadFailed";
import {
  AvalonFoldSection,
  AvalonWorkFieldBox,
  useAvalonAskBeforeDiscard,
} from "../components/AvalonWorkPieces";
import { avalonClient } from "../state/avalonClient";
import { avalonConnectionRenameState, useAvalonFormLatch } from "../state/avalonFormLatch";
import { useAvalonConnectionSecrets } from "../state/useAvalonConnectionSecrets";
import { useAvalonHostAt } from "../state/useAvalonHost";
import { AvalonServiceMark } from "./AvalonConnectionIcon";
import {
  avalonSignInInApp,
  avalonSignInReturn,
  useAvalonConnectionActions,
} from "./avalonConnectionSignIn";
import {
  decodeConnectionId,
  decodeConnectionsTarget,
  AvalonConnectionsMissing,
  type AvalonConnectionParams,
  type AvalonConnectionsParams,
  type AvalonConnectionsTarget,
} from "./avalonConnectionTarget";

const makeKey = Schema.decodeSync(AvalonConnectionKey);
/** A list longer than about a screen gets a search. */
const SEARCH_FROM = 8;

/** The Add sheet: pick a service, paste its key (or a server's address), Connect. */
export function AvalonConnectionAddScreen({ route }: StaticScreenProps<AvalonConnectionsParams>) {
  const m = useMessages();
  const target = decodeConnectionsTarget(route.params);
  return target === null ? (
    <AvalonConnectionsMissing title={m(COPY.addTitle)} sheet />
  ) : (
    <AddForm params={route.params} target={target} />
  );
}

function AddForm(props: {
  readonly params: AvalonConnectionsParams;
  readonly target: AvalonConnectionsTarget;
}) {
  const m = useMessages();
  const gt = useGT();
  const urlInput = useRef<ComponentRef<typeof TextInput>>(null);
  const nameInput = useRef<ComponentRef<typeof TextInput>>(null);
  const orgInput = useRef<ComponentRef<typeof TextInput>>(null);
  const clientIdInput = useRef<ComponentRef<typeof TextInput>>(null);
  const ownClientIdInput = useRef<ComponentRef<typeof TextInput>>(null);
  const navigation = useNavigation();
  const { environmentId, orgId } = props.target;
  const listAtom = avalonClient.connections({ environmentId, input: { orgId } });
  const list = useAtomValue(listAtom);
  const view = Option.getOrNull(AsyncResult.value(list));
  const reload = useAtomRefresh(listAtom);
  const actions = useAvalonConnectionActions(environmentId, orgId, reload);
  const may = useAvalonConnectionSecrets(environmentId);
  const services = avalonServiceChoices(view?.services ?? [], view?.moreServices);
  const searchInput = useRef<TextInputInstance>(null);
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<AvalonConnectionDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // Nothing is picked for the person: a tap on Sign in would open a service they didn't choose.
  const shown = draft ?? avalonConnectionDraft("custom");
  const service =
    draft === null ? undefined : services.find((entry) => entry.service === draft.service);
  const custom = service?.service === "custom";
  const signIn = service?.connect === "sign_in";
  const [choosing, setChoosing] = useState(true);
  const [changingClient, setChangingClient] = useState(false);
  const [ownClient, setOwnClient] = useState(false);
  const ownerClient =
    service !== undefined && avalonIsOwnerClientService(service.service) ? service.service : null;
  const setup = signIn && !ownClient && (service?.needsSetup === true || changingClient);
  const clientSetup = ownerClient === null ? null : AVALON_OWNER_CLIENT_SETUP[ownerClient];
  const accountClient = signIn ? (clientSetup?.accountClient ?? null) : null;
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const leave = useAvalonAskBeforeDiscard(
    avalonConnectionDraftTyped(shown) || clientId.trim() !== "" || clientSecret.trim() !== "",
  );

  const gone = avalonConnectionKeyCleared(shown, may);
  const said = problem ?? (gone === null ? null : m(gone));

  const saveClient = async () => {
    if (busy || ownerClient === null) return;
    setBusy(true);
    setProblem(null);
    const saved = await actions.setOwnerClient(ownerClient, clientId, clientSecret);
    setBusy(false);
    if (!saved.ok) return setProblem(saved.problem);
    setClientId("");
    setClientSecret("");
    setChangingClient(false);
  };

  const connect = async (typed?: string, allowInside?: string) => {
    if (busy || view === null || service === undefined || setup) return;
    const ready = avalonConnectionDraftReady({ ...shown, key: typed ?? shown.key }, may);
    setDraft(ready.draft);
    if (ready.stopped) return setProblem(m(AVALON_KEY_CLEARED));
    setBusy(true);
    setProblem(null);
    const outcome = signIn
      ? await (async () => {
          const started = await actions.signInNew(ready.draft, services, avalonSignInReturn());
          if (!started.ok) return started;
          const response = await avalonSignInInApp(
            started.value.authorizationUrl,
            started.value.signInId,
          );
          if (response === null)
            return { ok: false as const, problem: "The sign-in was closed before it finished." };
          return actions.signInFinish(response);
        })()
      : await actions.add(ready.draft, services, allowInside, may);
    setBusy(false);
    if (!outcome.ok && "insideHost" in outcome)
      return Dialog.confirm({
        // iOS cuts an alert title after two lines, so the host goes in the message.
        title: `${m(COPY.insideAllow)}?`,
        message: COPY.insideAsk(outcome.insideHost, m),
        confirmText: m(COPY.insideAllow),
        onConfirm: () => void connect(typed, outcome.insideHost),
      });
    if (!outcome.ok) return setProblem(outcome.problem);
    leave();
    navigation.goBack();
    navigation.navigate("AvalonConnection", {
      ...props.params,
      connectionId: outcome.value satisfies AvalonConnectionId,
    });
  };

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={m(COPY.addTitle)}
        onClose={() => navigation.goBack()}
        confirm={{
          label: busy ? m(COPY.connecting) : signIn ? m(COPY.signIn) : m(COPY.connect),
          onPress: () => void connect(),
          loading: busy,
          disabled: busy || view === null || service === undefined || setup,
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
            AsyncResult.isFailure(list) ? (
              <AvalonLoadFailed title={m(COPY.loadFailed)} cause={list} onRetry={reload} />
            ) : (
              <AppActivityIndicator />
            )
          ) : (
            <>
              <Text textRole="body" className="px-2 text-foreground-muted">
                {m(COPY.intro)}
              </Text>
              {said === null ? null : <ErrorBanner message={said} />}
              <View className="gap-2">
                <AvalonFoldSection
                  title={m(COPY.serviceLabel)}
                  summary={choosing ? null : (service?.label ?? null)}
                  open={choosing}
                  onOpenChange={setChoosing}
                >
                  {services.length <= SEARCH_FROM ? null : (
                    <View className="px-3 py-2">
                      <SearchField
                        inputRef={searchInput}
                        autoFocus={false}
                        accessibilityLabel={m(COPY.searchServices)}
                        clearAccessibilityLabel={gt`Clear search`}
                        placeholder={m(COPY.searchServices)}
                        value={query}
                        onChangeText={setQuery}
                      />
                    </View>
                  )}
                  {avalonServicesFound(services, query).map((entry, index) => {
                    const line = avalonServiceLine(entry, may);
                    return (
                      <ListChoiceRow
                        key={entry.service}
                        label={entry.label}
                        leading={<AvalonServiceMark service={entry.service} label={entry.label} />}
                        description={line === undefined ? undefined : m(line)}
                        selected={entry.service === service?.service}
                        separated={index > 0}
                        disabled={
                          !entry.available || avalonServiceOwnerLine(entry, may) !== null || busy
                        }
                        onPress={() => {
                          setChoosing(false);
                          setQuery("");
                          if (entry.service === service?.service) return;
                          setProblem(null);
                          setChangingClient(false);
                          setOwnClient(false);
                          setClientId("");
                          setClientSecret("");
                          setDraft(avalonConnectionDraft(entry.service));
                        }}
                      />
                    );
                  })}
                </AvalonFoldSection>
                {service?.setup ? (
                  <Text textRole="footnote" className="px-4 text-foreground-muted">
                    {service.setup}
                  </Text>
                ) : null}
              </View>
              {custom ? (
                <Field input={urlInput} label={m(COPY.urlLabel)}>
                  <TextInput
                    ref={urlInput}
                    accessibilityLabel={m(COPY.urlLabel)}
                    value={shown.url}
                    editable={!busy}
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="url"
                    placeholder={m(COPY.urlPlaceholder)}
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
              ) : null}
              {service === undefined ? null : (
                <Field input={nameInput} label={m(COPY.nameOptional)}>
                  <TextInput
                    ref={nameInput}
                    accessibilityLabel={m(COPY.nameOptional)}
                    value={shown.label}
                    editable={!busy}
                    autoCorrect={false}
                    placeholder={custom ? m(COPY.namePlaceholder) : (service?.label ?? "")}
                    placeholderTextColorClassName="accent-placeholder"
                    onChangeText={(label) => setDraft({ ...shown, label })}
                    className="min-h-8 font-sans text-base text-foreground"
                  />
                </Field>
              )}
              {service === undefined || signIn ? null : !may.key ? (
                <Text textRole="footnote" className="px-4 text-foreground-muted">
                  {m(custom ? COPY.ownerAddsServerKey : COPY.ownerAdds)}
                </Text>
              ) : (
                <Field
                  label={m(COPY.keyLabel)}
                  hint={custom ? `${m(COPY.keyOptional)} ${m(COPY.keyHint)}` : m(COPY.keyHint)}
                >
                  <SecretTextInput
                    accessibilityLabel={m(COPY.keyLabel)}
                    placeholder={m(COPY.keyPlaceholder)}
                    value={shown.key}
                    editable={!busy}
                    onChangeText={(key) => setDraft({ ...shown, key })}
                    onSubmitEditing={(key) => void connect(key)}
                  />
                </Field>
              )}
              {custom && may.key ? (
                <Field label={m(COPY.headerLabel)} hint={m(COPY.headerHint)}>
                  <TextInput
                    accessibilityLabel={m(COPY.headerLabel)}
                    value={shown.header}
                    editable={!busy}
                    autoCapitalize="none"
                    autoCorrect={false}
                    placeholder={m(COPY.headerPlaceholder)}
                    placeholderTextColorClassName="accent-placeholder"
                    onChangeText={(header) => setDraft({ ...shown, header })}
                    className="min-h-8 font-sans text-base text-foreground"
                  />
                </Field>
              ) : null}
              {service?.fields.includes("org") === true ? (
                <Field input={orgInput} label={m(COPY.orgLabel)}>
                  <TextInput
                    ref={orgInput}
                    accessibilityLabel={m(COPY.orgLabel)}
                    value={shown.org}
                    editable={!busy}
                    autoCapitalize="none"
                    autoCorrect={false}
                    placeholder={m(COPY.orgPlaceholder)}
                    placeholderTextColorClassName="accent-placeholder"
                    onChangeText={(org) => setDraft({ ...shown, org })}
                    className="min-h-8 font-sans text-base text-foreground"
                  />
                </Field>
              ) : null}
              {service?.fields.includes("secretUrl") === true ? (
                <Field label={m(COPY.secretUrlLabel)} hint={m(COPY.secretUrlHint)}>
                  <SecretTextInput
                    accessibilityLabel={m(COPY.secretUrlLabel)}
                    placeholder={m(COPY.secretUrlPlaceholder)}
                    value={shown.secretUrl}
                    editable={!busy}
                    onChangeText={(secretUrl) => setDraft({ ...shown, secretUrl })}
                    onSubmitEditing={() => void connect()}
                  />
                </Field>
              ) : null}
              {setup && clientSetup !== null ? (
                <>
                  <ListSection title={m(clientSetup.title)} footer={m(clientSetup.detail)}>
                    {clientSetup.steps.map((step, index) => (
                      <View key={step.text} className="flex-row gap-3 px-4 py-3">
                        <Text className="text-foreground-muted">{index + 1}.</Text>
                        <Text className="flex-1 text-foreground">
                          {step.address ? `${m(step.text)} ${view.signInAddress}` : m(step.text)}
                        </Text>
                      </View>
                    ))}
                    <ListActionRow
                      tone="accent"
                      label={`${m(COPY.copy)}: ${m(COPY.redirectLabel)}`}
                      onPress={() =>
                        void tryCopyTextWithHaptic(view.signInAddress, { target: "address" })
                      }
                    />
                  </ListSection>
                  <Field input={clientIdInput} label={m(clientSetup.clientIdLabel)}>
                    <TextInput
                      ref={clientIdInput}
                      accessibilityLabel={m(clientSetup.clientIdLabel)}
                      value={clientId}
                      editable={!busy}
                      autoCapitalize="none"
                      autoCorrect={false}
                      placeholder={m(clientSetup.clientIdPlaceholder)}
                      placeholderTextColorClassName="accent-placeholder"
                      onChangeText={setClientId}
                      className="min-h-8 font-sans text-base text-foreground"
                    />
                  </Field>
                  <Field label={m(clientSetup.secretLabel)} hint={m(COPY.keyHint)}>
                    <SecretTextInput
                      accessibilityLabel={m(clientSetup.secretLabel)}
                      placeholder={m(clientSetup.secretLabel)}
                      value={clientSecret}
                      editable={!busy}
                      onChangeText={setClientSecret}
                      onSubmitEditing={() => void saveClient()}
                    />
                  </Field>
                  <ListSection>
                    <ListActionRow
                      tone="accent"
                      label={m(COPY.saveClient)}
                      loading={busy}
                      onPress={() => void saveClient()}
                    />
                    {changingClient && !service?.needsSetup ? (
                      <ListActionRow
                        label={m(COPY.usualClient)}
                        disabled={busy}
                        onPress={() => {
                          setClientId("");
                          setClientSecret("");
                          setChangingClient(false);
                          setProblem(null);
                        }}
                      />
                    ) : null}
                  </ListSection>
                </>
              ) : signIn &&
                clientSetup !== null &&
                !ownClient &&
                (may.signInApp || accountClient !== null) ? (
                <AvalonFoldSection title={gt`Other sign-in options`} summary={null}>
                  {may.signInApp ? (
                    <ListActionRow
                      tone="accent"
                      label={m(clientSetup.changeClient)}
                      disabled={busy}
                      onPress={() => setChangingClient(true)}
                    />
                  ) : null}
                  {accountClient === null ? null : (
                    <ListActionRow
                      tone="accent"
                      label={m(accountClient.label)}
                      disabled={busy}
                      onPress={() => setOwnClient(true)}
                    />
                  )}
                </AvalonFoldSection>
              ) : null}
              {accountClient !== null && clientSetup !== null && ownClient ? (
                <>
                  <Text textRole="body" className="px-2 text-foreground-muted">
                    {m(accountClient.detail)}
                  </Text>
                  <Field input={ownClientIdInput} label={m(clientSetup.clientIdLabel)}>
                    <TextInput
                      ref={ownClientIdInput}
                      accessibilityLabel={m(clientSetup.clientIdLabel)}
                      value={shown.clientId}
                      editable={!busy}
                      autoCapitalize="none"
                      autoCorrect={false}
                      placeholder={m(clientSetup.clientIdPlaceholder)}
                      placeholderTextColorClassName="accent-placeholder"
                      onChangeText={(clientId) => setDraft({ ...shown, clientId })}
                      className="min-h-8 font-sans text-base text-foreground"
                    />
                  </Field>
                  <Field label={m(clientSetup.secretLabel)} hint={m(COPY.keyHint)}>
                    <SecretTextInput
                      accessibilityLabel={m(clientSetup.secretLabel)}
                      placeholder={m(clientSetup.secretLabel)}
                      value={shown.clientSecret}
                      editable={!busy}
                      onChangeText={(clientSecret) => setDraft({ ...shown, clientSecret })}
                      onSubmitEditing={() => void connect()}
                    />
                  </Field>
                  <ListSection>
                    <ListActionRow
                      tone="accent"
                      label={m(COPY.usualClient)}
                      disabled={busy}
                      onPress={() => {
                        setOwnClient(false);
                        setDraft({ ...shown, clientId: "", clientSecret: "" });
                      }}
                    />
                  </ListSection>
                </>
              ) : null}
            </>
          )}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}

export type AvalonConnectionEditParams = AvalonConnectionParams & {
  readonly edit: "rename" | "key" | "note";
};

/** Rename, note what an account is for, or replace the key: one field, saved by the host. */
export function AvalonConnectionEditScreen({
  route,
}: StaticScreenProps<AvalonConnectionEditParams>) {
  const m = useMessages();
  const target = decodeConnectionsTarget(route.params);
  const connectionId = decodeConnectionId(route.params);
  const edit = route.params.edit;
  const title =
    edit === "rename"
      ? COPY.renameTitle(true, m)
      : edit === "note"
        ? m(COPY.noteTitle)
        : m(COPY.replaceKeyTitle);
  if (target === null || connectionId === null) {
    return <AvalonConnectionsMissing title={title} sheet />;
  }
  const formKey = `${target.environmentId}:${target.orgId}:${connectionId}:${edit}`;
  return edit === "note" ? (
    <NoteForm key={formKey} target={target} connectionId={connectionId} />
  ) : (
    <EditForm
      key={formKey}
      target={target}
      connectionId={connectionId}
      rename={edit === "rename"}
    />
  );
}

function NoteForm(props: {
  readonly target: AvalonConnectionsTarget;
  readonly connectionId: AvalonConnectionId;
}) {
  const m = useMessages();
  const noteInput = useRef<ComponentRef<typeof TextInput>>(null);
  const navigation = useNavigation();
  const { environmentId, orgId } = props.target;
  const ref = { orgId, connectionId: props.connectionId };
  const detailAtom = avalonClient.connection({ environmentId, input: ref });
  const read = useAtomValue(detailAtom);
  const reread = useAtomRefresh(detailAtom);
  const link = avalonHostLink(useAvalonHostAt(environmentId));
  const liveDetail = Option.getOrNull(AsyncResult.value(read));
  const detail = useAvalonFormLatch(
    `${environmentId}:${orgId}:${props.connectionId}:note`,
    liveDetail,
  );
  const update = useAtomCommand(avalonClient.connectionUpdate, { reportFailure: false });
  const [value, setValue] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const initial = detail?.connection.note ?? "";
  const shown = value ?? initial;
  const leave = useAvalonAskBeforeDiscard(
    avalonFormTyped({ note: initial }, { note: shown }),
    undefined,
    busy,
  );

  const save = async () => {
    // Until the note is read, saving would put an empty field over it.
    if (busy || detail === null) return;
    setBusy(true);
    setProblem(null);
    const note = shown.trim();
    const failed = await avalonConnectionChange<unknown>(
      update({ environmentId, input: { ...ref, note: note === "" ? null : note } }),
      "save the note",
      m,
    );
    setBusy(false);
    if (failed === null) {
      leave();
      navigation.goBack();
    } else setProblem(failed);
  };

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={m(COPY.noteTitle)}
        onClose={() => navigation.goBack()}
        guardBack={avalonFormTyped({ note: initial }, { note: shown }) || busy}
        confirm={{
          label: m(COPY.save),
          onPress: () => void save(),
          loading: busy,
          disabled: busy || detail === null || shown.trim().length > 200,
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
          {detail === null ? (
            AsyncResult.isFailure(read) ? (
              <AvalonLoadFailed
                variant="sheet"
                title="Couldn't load this connection"
                cause={read}
                onRetry={reread}
              />
            ) : link === "offline" ? (
              <EmptyState
                variant="plain"
                title={m(AVALON_OFFLINE_PAGE.title)}
                detail={m(AVALON_OFFLINE_PAGE.detail)}
              />
            ) : (
              <AppActivityIndicator />
            )
          ) : (
            <Field input={noteInput} label={m(COPY.noteLabel)} hint={m(COPY.noteHint)}>
              <TextInput
                ref={noteInput}
                accessibilityLabel={m(COPY.noteLabel)}
                value={shown}
                editable={!busy}
                autoFocus
                maxLength={200}
                returnKeyType="done"
                placeholder={m(COPY.notePlaceholder)}
                placeholderTextColorClassName="accent-placeholder"
                onChangeText={setValue}
                onSubmitEditing={() => void save()}
                className="min-h-8 font-sans text-base text-foreground"
              />
            </Field>
          )}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}

function EditForm(props: {
  readonly target: AvalonConnectionsTarget;
  readonly connectionId: AvalonConnectionId;
  readonly rename: boolean;
}) {
  const m = useMessages();
  const gt = useGT();
  const nameInput = useRef<ComponentRef<typeof TextInput>>(null);
  const navigation = useNavigation();
  const { environmentId, orgId } = props.target;
  const ref = { orgId, connectionId: props.connectionId };
  const detailAtom = avalonClient.connection({ environmentId, input: ref });
  const read = useAtomValue(detailAtom);
  const reread = useAtomRefresh(detailAtom);
  const link = avalonHostLink(useAvalonHostAt(environmentId));
  const liveDetail = Option.getOrNull(AsyncResult.value(read));
  const detail = useAvalonFormLatch(
    `${environmentId}:${orgId}:${props.connectionId}:edit`,
    liveDetail,
  );
  const update = useAtomCommand(avalonClient.connectionUpdate, { reportFailure: false });
  const setKey = useAtomCommand(avalonClient.connectionSetKey, { reportFailure: false });
  const [value, setValue] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const renameState = avalonConnectionRenameState({
    loadedLabel: detail?.connection.label ?? null,
    typed: value,
    failed: AsyncResult.isFailure(read),
    link,
    busy,
  });
  const initial = props.rename ? renameState.initial : "";
  const shown = props.rename ? renameState.shown : (value ?? "");
  const valid = props.rename ? renameState.canSave : shown.trim() !== "";
  const leave = useAvalonAskBeforeDiscard(
    avalonFormTyped({ value: initial }, { value: shown }),
    undefined,
    busy,
  );

  const save = async (typed?: string) => {
    const text = typed ?? shown;
    if (busy || (props.rename && detail === null) || text.trim() === "") return;
    setBusy(true);
    setProblem(null);
    const failed = await avalonConnectionChange<unknown>(
      props.rename
        ? update({ environmentId, input: { ...ref, label: text.trim() } })
        : setKey({ environmentId, input: { ...ref, key: makeKey(text.trim()) } }),
      props.rename ? "rename it" : "replace the key",
      m,
    );
    setBusy(false);
    if (failed === null) {
      leave();
      navigation.goBack();
    } else setProblem(failed);
  };

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={
          props.rename
            ? COPY.renameTitle(detail === null || avalonIsMailConnection(detail.connection), m)
            : m(COPY.replaceKeyTitle)
        }
        onClose={() => navigation.goBack()}
        guardBack={avalonFormTyped({ value: initial }, { value: shown }) || busy}
        confirm={{
          label: m(COPY.save),
          onPress: () => void save(),
          loading: busy,
          disabled: busy || !valid,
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
          {props.rename ? (
            renameState.phase === "failed" ? (
              <AvalonLoadFailed
                variant="sheet"
                title={gt`Couldn't load this connection`}
                cause={read}
                onRetry={reread}
              />
            ) : renameState.phase === "offline" ? (
              <EmptyState
                variant="plain"
                title={m(AVALON_OFFLINE_PAGE.title)}
                detail={m(AVALON_OFFLINE_PAGE.detail)}
              />
            ) : renameState.phase === "loading" ? (
              <AppActivityIndicator />
            ) : (
              <Field
                input={nameInput}
                label={m(COPY.nameLabel)}
                {...(detail !== null && avalonIsMailConnection(detail.connection)
                  ? { hint: m(COPY.renameHint) }
                  : {})}
              >
                <TextInput
                  ref={nameInput}
                  accessibilityLabel={m(COPY.nameLabel)}
                  value={shown}
                  editable={!busy}
                  autoFocus
                  autoCorrect={false}
                  returnKeyType="done"
                  placeholder={m(COPY.namePlaceholder)}
                  placeholderTextColorClassName="accent-placeholder"
                  onChangeText={setValue}
                  onSubmitEditing={() => void save()}
                  className="min-h-8 font-sans text-base text-foreground"
                />
              </Field>
            )
          ) : (
            <Field label={m(COPY.keyLabel)} hint={`${m(COPY.replaceKeyDetail)} ${m(COPY.keyHint)}`}>
              <SecretTextInput
                accessibilityLabel={m(COPY.keyLabel)}
                placeholder={m(COPY.keyPlaceholder)}
                value={shown}
                editable={!busy}
                onChangeText={setValue}
                onSubmitEditing={(text) => void save(text)}
              />
            </Field>
          )}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}

function Field(props: {
  readonly label: string;
  readonly hint?: string;
  /** The input a tap on the label's line focuses; a secret field has no handle to focus. */
  readonly input?: RefObject<ComponentRef<typeof TextInput> | null>;
  readonly children: ReactNode;
}) {
  return (
    <View className="gap-2">
      <ListSection>
        {props.input === undefined ? (
          <View className="gap-2 px-4 py-3">
            <Text className="text-sm text-foreground-muted">{props.label}</Text>
            {props.children}
          </View>
        ) : (
          <AvalonWorkFieldBox label={props.label} input={props.input}>
            {props.children}
          </AvalonWorkFieldBox>
        )}
      </ListSection>
      {props.hint === undefined ? null : (
        <Text textRole="footnote" className="px-4 text-foreground-muted">
          {props.hint}
        </Text>
      )}
    </View>
  );
}
