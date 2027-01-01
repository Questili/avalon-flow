import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { AVALON_FILES, avalonFileMoreLabel } from "@t3tools/client-runtime/avalon/avalonFiles";
import { useGT, useMessages } from "gt-react-native";
import { AVALON_DOC_CHANGES } from "@t3tools/client-runtime/avalon/avalonDocChanges";
import {
  AVALON_DOCS,
  avalonDocDiffSummary,
  avalonDocIsGeneratedFile,
  avalonDocSameWords,
  avalonDocVersionView,
} from "@t3tools/client-runtime/avalon/avalonDocs";
import { avalonWorkReadState } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { useAvalonConnectionHelp } from "@t3tools/client-runtime/avalon/react/useAvalonConnectionWords";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonDocDetail } from "@t3tools/contracts/avalonDocs";
import { AvalonRecordKey } from "@t3tools/contracts/avalonWork";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListSection } from "../../components/ui/ListSection";
import { Menu } from "./components/AvalonMenu";
import { AVALON_ACTION_ICONS } from "./components/avalonMenus";
import { Notice } from "../../components/ui/Notice";
import { useNowMinuteMs } from "../../lib/clock";
import { appAtomRegistry } from "../../state/atom-registry";
import { PatchDiffView } from "../review/PatchDiffView";
import { AvalonMissingLink } from "./components/AvalonFormShell";
import { AvalonWorkFrame, AvalonWorkLoading } from "./components/AvalonWorkPieces";
import { AvalonDocChangesView } from "./AvalonDocChangesView";
import { resolveAvalonDocChangesView } from "./avalonDocChangesState";
import { avalonDocVersionOffers } from "./avalonDocFileLook";
import { avalonDocVersionParam, useAvalonDocRestore } from "./AvalonDocScreen";
import { avalonClient } from "./state/avalonClient";
import { useAvalonDoc, useAvalonDocHistory } from "./state/useAvalonDocs";
import { useAvalonWorkDirectory, type AvalonWorkTarget } from "./state/useAvalonWork";

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);
const decodeKey = Schema.decodeUnknownOption(AvalonRecordKey);

type DocRoute = { readonly environmentId: string; readonly orgId: string; readonly doc: string };

function docParams(params: DocRoute) {
  return {
    environmentId: Option.getOrNull(decodeEnvironmentId(params.environmentId)),
    orgId: Option.getOrNull(decodeOrgId(params.orgId)),
    docKey: Option.getOrNull(decodeKey(params.doc)),
  };
}

export type AvalonDocChangesParams = DocRoute & {
  /** The later version; the latest when absent. */
  readonly to?: string;
  /** The earlier one; the version before `to` when absent. */
  readonly from?: string;
};

/** What differs between two versions of a doc, in the app's own diff view. */
export function AvalonDocChangesScreen({ route }: StaticScreenProps<AvalonDocChangesParams>) {
  const navigation = useNavigation();
  const { environmentId, orgId, docKey } = docParams(route.params);
  if (environmentId === null || orgId === null || docKey === null)
    return (
      <AvalonWorkFrame title="Changes" onClose={() => navigation.goBack()}>
        <AvalonMissingLink />
      </AvalonWorkFrame>
    );
  return (
    <AvalonDocChanges
      environmentId={environmentId}
      orgId={orgId}
      docKey={docKey}
      to={avalonDocVersionParam(route.params.to)}
      from={avalonDocVersionParam(route.params.from)}
    />
  );
}

function AvalonDocChanges(
  props: AvalonWorkTarget & {
    readonly docKey: AvalonRecordKey;
    readonly to: number | null;
    readonly from: number | null;
  },
) {
  const gt = useGT();
  const m = useMessages();
  const help = useAvalonConnectionHelp();
  const navigation = useNavigation();
  const { environmentId, orgId, docKey: key, to, from } = props;
  const target = { environmentId, orgId };
  const { names } = useAvalonWorkDirectory(target, true);
  const now = new Date(useNowMinuteMs());
  const doc = useAvalonDoc(target, key, to);
  const restore = useAvalonDocRestore(
    target,
    key,
    doc.state._tag === "ready" ? doc.state.value : null,
  );
  const atom = avalonClient.docDiff({
    environmentId,
    input: { orgId, key, ...(to === null ? {} : { to }), ...(from === null ? {} : { from }) },
  });
  const state = avalonWorkReadState(useAtomValue(atom));
  const [source, setSource] = useState(false);
  const fromVersion = state._tag === "ready" ? state.value.from.version : null;
  // The earlier version's own words, to read the two as one document.
  const before = useAvalonDoc(target, key, fromVersion ?? to);
  const frame = (children: React.ReactNode) => (
    <AvalonWorkFrame title="Changes" onClose={() => navigation.goBack()}>
      {children}
    </AvalonWorkFrame>
  );
  const resolved = resolveAvalonDocChangesView({
    to,
    from,
    diffState: state,
    docState: doc.state,
    beforeState: before.state,
    preferSource: source,
  });
  if (resolved.kind === "firstVersion")
    return frame(<EmptyState variant="plain" {...AVALON_DOCS.firstVersion} />);
  if (resolved.kind === "refused")
    return frame(
      <EmptyState
        variant="plain"
        title={m(AVALON_DOCS.unavailable.title)}
        detail={m(AVALON_DOCS.unavailable.detail)}
      />,
    );
  if (resolved.kind === "private")
    return frame(<EmptyState variant="plain" {...AVALON_DOCS.privateNow(resolved.by)} />);
  if (resolved.kind === "gone")
    return frame(
      <EmptyState
        variant="plain"
        title={m(AVALON_DOCS.gone.title)}
        detail={m(AVALON_DOCS.gone.detail)}
      />,
    );
  if (resolved.kind === "failed")
    return frame(
      <EmptyState
        variant="plain"
        title={resolved.title}
        detail={m(help)}
        action={
          <Button
            tone="secondary"
            label={m(AVALON_RETRY)}
            onPress={() => {
              if (resolved.retryDiff) appAtomRegistry.refresh(atom);
              if (resolved.retryDoc) doc.refresh();
              if (resolved.retryBefore) before.refresh();
            }}
          />
        }
      />,
    );
  if (resolved.kind === "loading") return frame(<AvalonWorkLoading label="Loading changes" />);
  const { diff, doc: held, body } = resolved;
  const latest = held.latest.version;
  const view = avalonDocVersionView(diff.to, latest, names, now);
  const beforeNotice =
    body.kind !== "source" || body.notice === null ? null : body.notice.kind === "beforeFailed" ? (
      <Notice
        tone="danger"
        message={gt`Couldn't load the earlier version for document view. Showing the source diff instead.`}
        action={{ label: m(AVALON_RETRY), onPress: before.refresh }}
      />
    ) : body.notice.kind === "beforeGone" ? (
      <Notice
        message={gt`The earlier version isn't here any more, so only the source diff is available.`}
      />
    ) : body.notice.kind === "beforePrivate" ? (
      <Notice
        message={gt`${{ by: body.notice.by }} kept the earlier version to owners only, so only the source diff is available.`}
      />
    ) : (
      <Notice
        message={gt`You don't have access to the earlier version, so only the source diff is available.`}
      />
    );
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
      {beforeNotice}
      {body.kind === "sameWords" ? (
        <EmptyState variant="plain" {...avalonDocSameWords(diff)} />
      ) : body.kind === "loadingDocument" ? (
        <AvalonWorkLoading label="Loading changes" />
      ) : body.kind === "document" ? (
        <AvalonDocChangesView before={body.beforeBody} after={held.body} />
      ) : (
        <View className="overflow-hidden rounded-lg border border-border-subtle">
          <PatchDiffView
            bare
            patch={diff.patch}
            id={`avalon-doc:${key}:${diff.from.version}:${diff.to.version}`}
          />
        </View>
      )}
      <Text textRole="footnote" className="px-2 text-foreground-muted">
        {avalonDocDiffSummary(diff, held.outline.length)}
      </Text>
      {body.kind === "sameWords" || !body.canToggle ? null : (
        <Button
          tone="secondary"
          label={source ? AVALON_DOC_CHANGES.showDocument : AVALON_DOC_CHANGES.showSource}
          onPress={() => setSource(!source)}
        />
      )}
      {!restore.allowed || diff.from.version === latest ? null : (
        <Button
          tone="secondary"
          label={restore.busy ? AVALON_DOCS.restoring : `Restore version ${diff.from.version}`}
          loading={restore.busy}
          disabled={restore.busy}
          onPress={() =>
            restore.confirm(diff.from.version, latest, () =>
              navigation.dispatch(
                StackActions.popTo("AvalonDoc", {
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
  changes: { id: "changes", title: AVALON_DOCS.changes, image: "plus.forwardslash.minus" },
  restore: { id: "restore", title: AVALON_DOCS.restore, image: AVALON_ACTION_ICONS.back },
} as const;

/**
 * Every version, newest first: tap to read it, compare beside it, restore only from More. A file's
 * versions (an invoice's PDFs) only open: their words can't be compared or restored.
 */
export function AvalonDocHistoryScreen({ route }: StaticScreenProps<DocRoute>) {
  const navigation = useNavigation();
  const { environmentId, orgId, docKey } = docParams(route.params);
  if (environmentId === null || orgId === null || docKey === null)
    return (
      <AvalonWorkFrame title={AVALON_DOCS.history} onClose={() => navigation.goBack()}>
        <AvalonMissingLink />
      </AvalonWorkFrame>
    );
  return <AvalonDocHistory environmentId={environmentId} orgId={orgId} docKey={docKey} />;
}

function AvalonDocHistory(props: AvalonWorkTarget & { readonly docKey: AvalonRecordKey }) {
  const gt = useGT();
  const m = useMessages();
  const help = useAvalonConnectionHelp();
  const navigation = useNavigation();
  const { environmentId, orgId, docKey: key } = props;
  const target = { environmentId, orgId };
  const { names } = useAvalonWorkDirectory(target, true);
  const now = new Date(useNowMinuteMs());
  const doc = useAvalonDoc(target, key, null);
  const held: AvalonDocDetail | null = doc.state._tag === "ready" ? doc.state.value : null;
  const { state, list } = useAvalonDocHistory(target, key, held?.seq ?? null);
  const restore = useAvalonDocRestore(target, key, held);
  const latest = held?.latest.version ?? state.records[0]?.version ?? 0;
  const generated = avalonDocIsGeneratedFile(held);
  const go = (version: number, action: string) => {
    if (restore.busy) return;
    const base = { environmentId, orgId, doc: key };
    if (action === "open")
      navigation.navigate("AvalonDoc", version === latest ? base : { ...base, v: String(version) });
    else if (action === "changes")
      navigation.navigate("AvalonDocChanges", { ...base, to: String(version) });
    else if (action === "compare")
      navigation.navigate("AvalonDocChanges", {
        ...base,
        from: String(version),
        to: String(latest),
      });
    else if (action === "restore" && version !== latest && restore.allowed)
      restore.confirm(version, latest, () =>
        navigation.dispatch(StackActions.popTo("AvalonDoc", { ...base, undo: String(latest) })),
      );
  };
  return (
    <AvalonWorkFrame
      title={AVALON_DOCS.history}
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
          title={m(AVALON_DOCS.unavailable.title)}
          detail={m(AVALON_DOCS.unavailable.detail)}
        />
      ) : state.loading ? (
        <AvalonWorkLoading label="Loading history" />
      ) : state.failed !== null ? (
        <EmptyState
          variant="plain"
          title={AVALON_DOCS.historyFailed}
          detail={m(help)}
          action={<Button tone="secondary" label={m(AVALON_RETRY)} onPress={list.refresh} />}
        />
      ) : (
        <ListSection>
          {state.records.map((version) => {
            const view = avalonDocVersionView(version, latest, names, now);
            const offers = avalonDocVersionOffers({
              current: view.current,
              previous: view.previous,
              file: generated || version.file !== undefined,
              restorable: restore.allowed,
            });
            const actions = offers.more.map((id) => VERSION_ACTIONS[id]);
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
                        {m(AVALON_FILES.savedAfterReading(view.afterReading))}
                      </Text>
                    )}
                    {view.line.summary === null ? null : (
                      <Text textRole="footnote" className="text-foreground">
                        {view.line.summary}
                      </Text>
                    )}
                  </Pressable>
                  {offers.side === null ? null : (
                    <View className="ml-auto min-w-0 shrink flex-row items-center">
                      <View className="min-w-0 shrink">
                        <Button
                          tone="text"
                          label={offers.side === "changes" ? AVALON_DOCS.changes : gt`Compare`}
                          accessibilityLabel={
                            offers.side === "changes"
                              ? AVALON_DOCS.changes
                              : gt`Compare ${{ version: view.label }} with the latest`
                          }
                          disabled={restore.busy}
                          onPress={() => go(view.version, offers.side ?? "open")}
                        />
                      </View>
                      {actions.length === 0 ? null : (
                        <Menu
                          accessible
                          title={view.label}
                          accessibilityRole="button"
                          accessibilityLabel={avalonFileMoreLabel(view.label, m)}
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
          label={state.moreFailed ? m(AVALON_RETRY) : AVALON_DOCS.earlierVersions}
          loading={state.loadingMore}
          disabled={state.loadingMore}
          onPress={() => void list.loadMore()}
        />
      )}
    </AvalonWorkFrame>
  );
}
