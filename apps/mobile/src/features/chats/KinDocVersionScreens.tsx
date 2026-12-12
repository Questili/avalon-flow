import { kinViewerScope } from "@t3tools/client-runtime/kin/kinViewerScope";
import { KIN_RETRY, KIN_CHECK_CONNECTION } from "@t3tools/client-runtime/kin/kinAnswers";
import { useAtomValue } from "@effect/atom-react";
import {
  StackActions,
  useIsFocused,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import { KIN_FILES, kinFileMoreLabel } from "@t3tools/client-runtime/kin/kinFiles";
import { useGT, useMessages } from "gt-react-native";
import { KIN_DOC_CHANGES } from "@t3tools/client-runtime/kin/kinDocChanges";
import {
  KIN_DOCS,
  KIN_SEARCH,
  kinDocDiffSummary,
  kinDocSameWords,
  kinDocVersionView,
} from "@t3tools/client-runtime/kin/kinDocs";
import { kinWorkReadState } from "@t3tools/client-runtime/kin/kinWorkForms";
import {
  EnvironmentId,
  KinOrgId,
  KinRecordKey,
  type KinDocDetail,
  type KinAccessMeResult,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useEffect, useRef, useState } from "react";
import { Pressable, type TextInputInstance, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListSection } from "../../components/ui/ListSection";
import { Menu } from "../../components/ui/Menu";
import { Notice } from "../../components/ui/Notice";
import { SearchField } from "../../components/ui/SearchField";
import { useAppForeground } from "../../lib/appState";
import { useNowMinuteMs } from "../../lib/clock";
import { appAtomRegistry } from "../../state/atom-registry";
import { PatchDiffView } from "../review/PatchDiffView";
import {
  KinMissingLink,
  KinWorkFrame,
  KinWorkLoading,
  KinWorkToggleRow,
} from "./components/KinWorkPieces";
import { useKinOpenHit } from "./state/kinWorkLink";
import { KinDocChangesView } from "./KinDocChangesView";
import { useKinResultReturn } from "./components/KinResultReturn";
import { KinResultGate } from "./components/KinResultGate";
import { KinSearchHits } from "./components/KinSearchHits";
import { KinTaskChatHits, useKinTaskChatHits } from "./components/KinTaskDiscuss";
import { kinDocVersionParam, useKinDocRestore } from "./KinDocScreen";
import { kinClient } from "./state/kinClient";
import { useKinDoc, useKinDocHistory, useKinSearch } from "./state/useKinDocs";
import { useKinWorkDirectory, type KinWorkTarget } from "./state/useKinWork";

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(KinOrgId);
const decodeKey = Schema.decodeUnknownOption(KinRecordKey);

type DocRoute = { readonly environmentId: string; readonly orgId: string; readonly doc: string };

function docParams(params: DocRoute) {
  return {
    environmentId: Option.getOrNull(decodeEnvironmentId(params.environmentId)),
    orgId: Option.getOrNull(decodeOrgId(params.orgId)),
    docKey: Option.getOrNull(decodeKey(params.doc)),
  };
}

export type KinDocChangesParams = DocRoute & {
  /** The later version; the latest when absent. */
  readonly to?: string;
  /** The earlier one; the version before `to` when absent. */
  readonly from?: string;
};

/** What differs between two versions of a doc, in the app's own diff view. */
export function KinDocChangesScreen({ route }: StaticScreenProps<KinDocChangesParams>) {
  const navigation = useNavigation();
  const { environmentId, orgId, docKey } = docParams(route.params);
  if (environmentId === null || orgId === null || docKey === null)
    return (
      <KinWorkFrame title="Changes" onClose={() => navigation.goBack()}>
        <KinMissingLink
          title="This link doesn't name a doc"
          kind="doc"
          environmentId={environmentId}
          orgId={orgId}
        />
      </KinWorkFrame>
    );
  return (
    <KinDocChanges
      environmentId={environmentId}
      orgId={orgId}
      docKey={docKey}
      to={kinDocVersionParam(route.params.to)}
      from={kinDocVersionParam(route.params.from)}
    />
  );
}

function KinDocChanges(
  props: KinWorkTarget & {
    readonly docKey: KinRecordKey;
    readonly to: number | null;
    readonly from: number | null;
  },
) {
  const m = useMessages();
  const navigation = useNavigation();
  const { environmentId, orgId, docKey: key, to, from } = props;
  const target = { environmentId, orgId };
  const { names } = useKinWorkDirectory(target, true);
  const now = new Date(useNowMinuteMs());
  const doc = useKinDoc(target, key, to);
  const restore = useKinDocRestore(
    target,
    key,
    doc.state._tag === "ready" ? doc.state.value : null,
  );
  const atom = kinClient.docDiff({
    environmentId,
    input: { orgId, key, ...(to === null ? {} : { to }), ...(from === null ? {} : { from }) },
  });
  const state = kinWorkReadState(useAtomValue(atom));
  const [source, setSource] = useState(false);
  const fromVersion = state._tag === "ready" ? state.value.from.version : null;
  // The earlier version's own words, to read the two as one document.
  const before = useKinDoc(target, key, fromVersion ?? to);
  const frame = (children: React.ReactNode) => (
    <KinWorkFrame title="Changes" onClose={() => navigation.goBack()}>
      {children}
    </KinWorkFrame>
  );
  if (to === 1 && from === null)
    return frame(<EmptyState variant="plain" {...KIN_DOCS.firstVersion} />);
  if (state._tag === "refused" || doc.state._tag === "refused")
    return frame(
      <EmptyState
        variant="plain"
        title={m(KIN_DOCS.unavailable.title)}
        detail={m(KIN_DOCS.unavailable.detail)}
      />,
    );
  if (state._tag === "gone")
    return frame(
      <EmptyState
        variant="plain"
        title={m(KIN_DOCS.gone.title)}
        detail={m(KIN_DOCS.gone.detail)}
      />,
    );
  if (state._tag === "failed")
    return frame(
      <EmptyState
        variant="plain"
        title={KIN_DOCS.changesFailed}
        detail={m(KIN_CHECK_CONNECTION)}
        action={
          <Button
            tone="secondary"
            label={m(KIN_RETRY)}
            onPress={() => appAtomRegistry.refresh(atom)}
          />
        }
      />,
    );
  if (state._tag === "loading" || doc.state._tag !== "ready")
    return frame(<KinWorkLoading label="Loading changes" />);
  const diff = state.value;
  const held = doc.state.value;
  const latest = held.latest.version;
  const view = kinDocVersionView(diff.to, latest, names, now);
  return frame(
    <>
      <View className="gap-1 px-2">
        <Text
          textRole="headline"
          accessibilityRole="header"
          className="font-t3-bold text-foreground"
        >
          {held.title}
        </Text>
        <Text textRole="footnote" className="text-foreground-muted">
          Version {diff.from.version} to {diff.to.version} · {view.line.lead}
          {view.asked === null ? "" : ` · ${view.asked}`}
        </Text>
        {view.line.summary === null ? null : (
          <Text textRole="body" className="text-foreground">
            “{view.line.summary}”
          </Text>
        )}
      </View>
      {restore.problem === null ? null : (
        <Notice tone="danger" message={restore.problem} onDismiss={restore.dismiss} />
      )}
      {diff.patch.trim() === "" ? (
        <EmptyState variant="plain" {...kinDocSameWords(diff)} />
      ) : !source && fromVersion !== null && before.state._tag === "loading" ? (
        <KinWorkLoading label="Loading changes" />
      ) : !source && before.state._tag === "ready" ? (
        <KinDocChangesView before={before.state.value.body} after={held.body} />
      ) : (
        <View className="overflow-hidden rounded-lg border border-border-subtle">
          <PatchDiffView
            bare
            patch={diff.patch}
            id={`kin-doc:${key}:${diff.from.version}:${diff.to.version}`}
          />
        </View>
      )}
      <Text textRole="footnote" className="px-2 text-foreground-muted">
        {kinDocDiffSummary(diff, held.outline.length)}
      </Text>
      {diff.patch.trim() === "" ? null : (
        <Button
          tone="secondary"
          label={source ? KIN_DOC_CHANGES.showDocument : KIN_DOC_CHANGES.showSource}
          onPress={() => setSource(!source)}
        />
      )}
      {!restore.allowed || diff.from.version === latest ? null : (
        <Button
          tone="secondary"
          label={restore.busy ? KIN_DOCS.restoring : `Restore version ${diff.from.version}`}
          loading={restore.busy}
          disabled={restore.busy}
          onPress={() =>
            restore.confirm(diff.from.version, latest, () =>
              navigation.dispatch(
                StackActions.popTo("KinDoc", {
                  environmentId,
                  orgId,
                  doc: key,
                  undo: String(latest),
                }),
              ),
            )
          }
        />
      )}
    </>,
  );
}

const VERSION_ACTIONS = {
  changes: { id: "changes", title: KIN_DOCS.changes, image: "plus.forwardslash.minus" },
  restore: { id: "restore", title: KIN_DOCS.restore, image: "arrow.uturn.backward" },
} as const;

/** Every version, newest first: tap to read it, compare beside it, restore only from More. */
export function KinDocHistoryScreen({ route }: StaticScreenProps<DocRoute>) {
  const navigation = useNavigation();
  const { environmentId, orgId, docKey } = docParams(route.params);
  if (environmentId === null || orgId === null || docKey === null)
    return (
      <KinWorkFrame title={KIN_DOCS.history} onClose={() => navigation.goBack()}>
        <KinMissingLink
          title="This link doesn't name a doc"
          kind="doc"
          environmentId={environmentId}
          orgId={orgId}
        />
      </KinWorkFrame>
    );
  return <KinDocHistory environmentId={environmentId} orgId={orgId} docKey={docKey} />;
}

function KinDocHistory(props: KinWorkTarget & { readonly docKey: KinRecordKey }) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const { environmentId, orgId, docKey: key } = props;
  const target = { environmentId, orgId };
  const { names } = useKinWorkDirectory(target, true);
  const now = new Date(useNowMinuteMs());
  const doc = useKinDoc(target, key, null);
  const held: KinDocDetail | null = doc.state._tag === "ready" ? doc.state.value : null;
  const { state, list } = useKinDocHistory(target, key, held?.seq ?? null);
  const restore = useKinDocRestore(target, key, held);
  const latest = held?.latest.version ?? state.records[0]?.version ?? 0;
  const go = (version: number, action: string) => {
    if (restore.busy) return;
    const base = { environmentId, orgId, doc: key };
    if (action === "open")
      navigation.navigate("KinDoc", version === latest ? base : { ...base, v: String(version) });
    else if (action === "changes")
      navigation.navigate("KinDocChanges", { ...base, to: String(version) });
    else if (action === "compare")
      navigation.navigate("KinDocChanges", {
        ...base,
        from: String(version),
        to: String(latest),
      });
    else if (action === "restore" && version !== latest && restore.allowed)
      restore.confirm(version, latest, () =>
        navigation.dispatch(StackActions.popTo("KinDoc", { ...base, undo: String(latest) })),
      );
  };
  return (
    <KinWorkFrame
      title={KIN_DOCS.history}
      onClose={() => navigation.goBack()}
      refresh={{ accessibilityLabel: "Refresh", onPress: list.refresh }}
    >
      {held === null ? null : (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {held.title}
        </Text>
      )}
      {restore.problem === null ? null : (
        <Notice tone="danger" message={restore.problem} onDismiss={restore.dismiss} />
      )}
      {doc.state._tag === "refused" ? (
        <EmptyState
          variant="plain"
          title={m(KIN_DOCS.unavailable.title)}
          detail={m(KIN_DOCS.unavailable.detail)}
        />
      ) : state.loading ? (
        <KinWorkLoading label="Loading history" />
      ) : state.failed !== null ? (
        <EmptyState
          variant="plain"
          title={KIN_DOCS.historyFailed}
          detail={m(KIN_CHECK_CONNECTION)}
          action={<Button tone="secondary" label={m(KIN_RETRY)} onPress={list.refresh} />}
        />
      ) : (
        <ListSection>
          {state.records.map((version) => {
            const view = kinDocVersionView(version, latest, names, now);
            const actions = [
              ...(view.current || view.previous === null ? [] : [VERSION_ACTIONS.changes]),
              ...(view.current || !restore.allowed ? [] : [VERSION_ACTIONS.restore]),
            ];
            return (
              <View key={view.version}>
                <View className="flex-row flex-wrap items-center pr-1">
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={view.accessibilityLabel}
                    accessibilityHint={gt`Open this version`}
                    disabled={restore.busy}
                    onPress={() => go(view.version, "open")}
                    className="min-h-12 min-w-0 basis-40 grow shrink gap-0.5 py-3 pl-4 active:opacity-60"
                  >
                    <View className="flex-row flex-wrap items-center gap-x-3">
                      <Text textRole="body" className="font-t3-medium text-foreground">
                        {view.label}
                      </Text>
                      {view.current ? (
                        <Text textRole="footnote" className="text-foreground-muted">
                          {gt`Current`}
                        </Text>
                      ) : null}
                    </View>
                    <Text textRole="footnote" className="text-foreground-muted">
                      {view.line.lead}
                      {view.asked === null ? "" : ` · ${view.asked}`}
                    </Text>
                    {view.afterReading === null ? null : (
                      <Text textRole="footnote" className="text-foreground-muted">
                        {m(KIN_FILES.savedAfterReading(view.afterReading))}
                      </Text>
                    )}
                    {view.line.summary === null ? null : (
                      <Text textRole="footnote" className="text-foreground">
                        {view.line.summary}
                      </Text>
                    )}
                  </Pressable>
                  {view.current && view.previous === null ? null : (
                    <View className="ml-auto min-w-0 shrink flex-row items-center">
                      <View className="min-w-0 shrink">
                        <Button
                          tone="text"
                          label={view.current ? KIN_DOCS.changes : gt`Compare`}
                          accessibilityLabel={
                            view.current
                              ? KIN_DOCS.changes
                              : gt`Compare ${{ version: view.label }} with the latest`
                          }
                          disabled={restore.busy}
                          onPress={() => go(view.version, view.current ? "changes" : "compare")}
                        />
                      </View>
                      {actions.length === 0 ? null : (
                        <Menu
                          accessible
                          title={view.label}
                          accessibilityRole="button"
                          accessibilityLabel={kinFileMoreLabel(view.label, m)}
                          actions={actions}
                          onPressAction={({ nativeEvent }) => go(view.version, nativeEvent.event)}
                        >
                          <View className="size-[44px] items-center justify-center android:size-[48px]">
                            <SymbolView
                              name="ellipsis"
                              size={17}
                              tintColorClassName="accent-icon-muted"
                              type="monochrome"
                            />
                          </View>
                        </Menu>
                      )}
                    </View>
                  )}
                </View>
                <View className="ml-4 h-px bg-border-subtle" />
              </View>
            );
          })}
        </ListSection>
      )}
      {!state.more ? null : (
        <Button
          tone="secondary"
          size="compact"
          label={state.moreFailed ? m(KIN_RETRY) : KIN_DOCS.earlierVersions}
          loading={state.loadingMore}
          disabled={state.loadingMore}
          onPress={() => void list.loadMore()}
        />
      )}
    </KinWorkFrame>
  );
}

export type KinSearchParams = { readonly environmentId: string; readonly orgId: string };

/** One search box over tasks, clients, contacts, projects, docs, money and, for the owner level, memory. */
export function KinSearchScreen({ route }: StaticScreenProps<KinSearchParams>) {
  const navigation = useNavigation();
  const gt = useGT();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  if (environmentId === null || orgId === null)
    return (
      <KinWorkFrame title={KIN_SEARCH.title} onBack={() => navigation.goBack()}>
        <KinMissingLink
          title="This link doesn't open anything"
          kind={null}
          environmentId={environmentId}
          orgId={orgId}
        />
      </KinWorkFrame>
    );
  return (
    <KinResultGate
      environmentId={environmentId}
      orgId={orgId}
      method="search"
      title={KIN_SEARCH.title}
      refused={{
        title: gt`Search isn't available`,
        detail: gt`This account can't search this team's work.`,
      }}
    >
      {(me) => <KinSearch environmentId={environmentId} orgId={orgId} me={me} />}
    </KinResultGate>
  );
}

function KinSearch(props: KinWorkTarget & { readonly me: KinAccessMeResult }) {
  const navigation = useNavigation();
  const { state, search } = useKinSearch(props, null);
  const scope = kinViewerScope(props.me);
  const shell = props.me.shell;
  const gt = useGT();
  const placeholder = gt`Name or ID`;
  const focused = useIsFocused();
  const foreground = useAppForeground();
  const place = useKinResultReturn(state.hits !== null && !state.loading);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the host must authorize fresh hits whenever the search becomes visible again
  useEffect(() => {
    if (focused && foreground) search.retry();
    else search.suspend();
  }, [focused, foreground, search]);
  const input = useRef<TextInputInstance>(null);
  const open = useKinOpenHit(props);
  const taskChats = useKinTaskChatHits(props.environmentId, props.orgId, state.text, state.closed);
  return (
    <KinWorkFrame
      form
      scrollRef={place.scrollRef}
      title={KIN_SEARCH.title}
      onBack={() => navigation.goBack()}
    >
      <View className="flex-row">
        <SearchField
          inputRef={input}
          accessibilityLabel={placeholder}
          clearAccessibilityLabel={gt`Clear search`}
          placeholder={placeholder}
          value={state.text}
          onChangeText={(text) => {
            place.clear();
            search.setText(text);
          }}
        />
      </View>
      <ListSection>
        <KinWorkToggleRow
          label={KIN_SEARCH.includeClosed}
          value={state.closed}
          onValueChange={(closed) => {
            place.clear();
            search.setClosed(closed);
          }}
        />
      </ListSection>
      {state.text.trim() === "" ? (
        <Text textRole="footnote" className="px-1 text-foreground-muted">
          {gt`Try a name or ID, like W-12. Chat messages aren’t included.`}
        </Text>
      ) : (
        <View className="-mx-4">
          <View className="px-4 pb-2">
            <KinTaskChatHits {...props} hits={taskChats} place={place} />
          </View>
          <KinSearchHits
            place={place}
            state={state}
            scope={scope}
            shell={shell}
            onRetry={search.retry}
            onOpen={open}
            quietWhenNone={taskChats.length > 0}
          />
        </View>
      )}
    </KinWorkFrame>
  );
}
