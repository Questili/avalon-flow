import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { avalonManagedAgents } from "@t3tools/client-runtime/avalon/avalonAgentRetire";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { LegendList } from "@legendapp/list/react-native";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { AVALON_FILES } from "@t3tools/client-runtime/avalon/avalonFiles";
import { AVALON_SCREEN_COPY } from "@t3tools/client-runtime/avalon/avalonScreenCopy";
import { useGT, useMessages } from "gt-react-native";
import {
  AVALON_MEMORY_EMPTY,
  AVALON_MEMORY_FORGOTTEN,
  AVALON_MEMORY_LOAD_FAILED,
  AVALON_MEMORY_NO_EDITS,
  AVALON_MEMORY_SEARCH_PLACEHOLDER,
  AVALON_MEMORY_TITLE,
  createAvalonMemoryActions,
  useAvalonMemoryReview,
  avalonMemoryCompactRows,
  AVALON_MEMORY_ENTRY_SUMMARY,
  avalonMemoryView,
  avalonTeamMemoryView,
  type AvalonMemoryActions,
  type AvalonMemoryCompactRow,
  type AvalonMemoryOriginView,
  type AvalonMemoryRow,
  AVALON_MEMORY_COPY,
} from "@t3tools/client-runtime/avalon/avalonMemoryScreen";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonMemoryItemId, AvalonLeadsListResult } from "@t3tools/contracts/avalonLead";
import type {
  AvalonMemoryVisibility,
  AvalonMemoryListResult,
} from "@t3tools/contracts/avalonMemory";
import type { AvalonPeopleListResult } from "@t3tools/contracts/avalonPeople";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { AvalonScrollView, useAvalonBottomInset } from "./components/AvalonScrollView";
import { useAvalonListPull } from "./components/useAvalonListPull";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAtomCommand } from "../../state/use-atom-command";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { AvalonListBanner } from "./components/AvalonListBanner";
import {
  AvalonFoldSection,
  AvalonGateView,
  AvalonWorkStaleNotice,
  AvalonWorkToggleRow,
} from "./components/AvalonWorkPieces";
import { avalonClient } from "./state/avalonClient";
import { avalonReadDisplay } from "./state/avalonFormLatch";
import { AvalonLoadFailed, AvalonLoadFailedRow } from "./components/AvalonLoadFailed";
import { useAvalonGate, useAvalonHostAt } from "./state/useAvalonHost";

export type AvalonMemoryParams = {
  readonly environmentId: string;
  readonly orgId: string;
  /** What the list opens filtered to, from a search result. */
  readonly find?: string;
};

interface AvalonMemoryTarget {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
}

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);

type MemoryResult = AsyncResult.AsyncResult<AvalonMemoryListResult, unknown>;
// Read only by a session that may change this; others ask the host nothing.
const noMemoryAtom: Atom.Atom<MemoryResult> = Atom.make(AsyncResult.initial());
const noPeopleAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonPeopleListResult, unknown>> = Atom.make(
  AsyncResult.initial(),
);
const noAgentsAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonLeadsListResult, unknown>> = Atom.make(
  AsyncResult.initial(),
);

/**
 * The way in from the chat list, for the owner only.
 */
export function AvalonMemoryEntry({ environmentId, orgId }: AvalonMemoryTarget) {
  const navigation = useNavigation();
  const allowed = useAtomValue(avalonClient.memorySetVisibility.permissionAtom(environmentId));
  const result = useAtomValue(
    allowed ? avalonClient.memory({ environmentId, input: { orgId } }) : noMemoryAtom,
  );
  const list = Option.getOrNull(AsyncResult.value(result));
  // A failure with nothing read: the host refused, or is away and the page couldn't load either.
  if (!allowed || (list === null && AsyncResult.isFailure(result))) return null;
  return (
    <AvalonMemoryEntryRow
      summary={AVALON_MEMORY_ENTRY_SUMMARY}
      onPress={() => navigation.navigate("AvalonMemory", { environmentId, orgId })}
    />
  );
}

/** Also drawn from fixtures in the component catalog. */
export function AvalonMemoryEntryRow(props: {
  readonly summary: string;
  readonly onPress: () => void;
}) {
  return (
    <>
      <AvalonListBanner
        title={AVALON_MEMORY_TITLE}
        summary={props.summary}
        symbol="brain"
        accessibilityLabel={`${AVALON_MEMORY_TITLE}. ${props.summary}`}
        accessibilityHint="Opens what your agents remember"
        onPress={props.onPress}
      />
      <View className="ml-5 h-px bg-border-subtle" />
    </>
  );
}

/** What the owner's leads remember, and who may know each thing. */
export function AvalonMemoryScreen({ route }: StaticScreenProps<AvalonMemoryParams>) {
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  if (environmentId === null || orgId === null) {
    return (
      <View collapsable={false} className="flex-1 bg-screen">
        <AppBar title={AVALON_MEMORY_TITLE} onBack={() => navigation.goBack()} />
        <ScreenContent surface="screen">
          <AvalonScrollView
            className="flex-1"
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={{ padding: 16 }}
          >
            <EmptyState
              variant="plain"
              title="This link doesn't open anything"
              detail="Open Memory from your Avalon Flow chats."
            />
          </AvalonScrollView>
        </ScreenContent>
      </View>
    );
  }
  return (
    <AvalonMemoryBody
      key={JSON.stringify([environmentId, orgId, route.params.find])}
      environmentId={environmentId}
      orgId={orgId}
      {...(route.params.find === undefined ? {} : { find: route.params.find })}
    />
  );
}

function AvalonMemoryBody({
  environmentId,
  orgId,
  find,
}: AvalonMemoryTarget & { readonly find?: string }) {
  const gt = useGT();
  const m = useMessages();
  const bottomInset = useAvalonBottomInset();
  const navigation = useNavigation();
  const gate = useAvalonGate(
    avalonClient.memorySetVisibility.permissionStateAtom(environmentId),
    environmentId,
  );
  const allowed = gate === null;
  const listAtom = avalonClient.memory({ environmentId, input: { orgId } });
  const result = useAtomValue(allowed ? listAtom : noMemoryAtom);
  const refresh = () => appAtomRegistry.refresh(listAtom);
  const pull = useAvalonListPull(result.waiting, refresh);
  const refreshControl = allowed ? <RefreshControl {...pull} /> : undefined;
  const setVisibility = useAtomCommand(avalonClient.memorySetVisibility, { reportFailure: false });
  const forget = useAtomCommand(avalonClient.memoryForget, { reportFailure: false });
  const setTeamMemory = useAtomCommand(avalonClient.memorySetTeamMemory, { reportFailure: false });
  const canSetTeamMemory = useAtomValue(
    avalonClient.memorySetTeamMemory.permissionAtom(environmentId),
  );
  const [edits, setEdits] = useState(AVALON_MEMORY_NO_EDITS);
  const [search, setSearch] = useState(find ?? "");
  // Whose words and which agent an item names; until these arrive a row says "a teammate" or "an agent".
  const people = useAtomValue(
    allowed ? avalonClient.people({ environmentId, input: { orgId } }) : noPeopleAtom,
  );
  const agents = useAtomValue(
    allowed
      ? avalonClient.leads({ environmentId, input: { orgId, includeRetired: true } })
      : noAgentsAtom,
  );
  // Quotes and compact items/sections expanded by the owner, kept here because the list recycles rows.
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const [collapsedSections, setCollapsedSections] = useState<ReadonlySet<AvalonMemoryVisibility>>(
    new Set(),
  );
  const [expandedSections, setExpandedSections] = useState<ReadonlySet<AvalonMemoryVisibility>>(
    new Set(),
  );
  const [expandedItems, setExpandedItems] = useState<ReadonlySet<string>>(new Set());
  const [actions] = useState(() =>
    createAvalonMemoryActions({
      orgId,
      setVisibility: (input) => setVisibility({ environmentId, input }),
      forget: (input) => forget({ environmentId, input }),
      setTeamMemory: (input) => setTeamMemory({ environmentId, input }),
      update: setEdits,
      refresh,
    }),
  );
  const inspect = useAtomCommand(avalonClient.inspectMemory, { reportFailure: false });
  // What was last read stays up while it is read again.
  const list = Option.getOrNull(AsyncResult.value(result));
  const review = useAvalonMemoryReview(
    orgId,
    list,
    edits,
    (input) => inspect({ environmentId, input }),
    actions,
  );
  const link = avalonHostLink(useAvalonHostAt(environmentId));
  const display = avalonReadDisplay({
    hasData: list !== null,
    failed: AsyncResult.isFailure(result),
    link,
  });
  const staleNotice =
    display.kind === "ready" && display.stale ? (
      <AvalonWorkStaleNotice environmentId={environmentId} onRetry={refresh} />
    ) : null;
  const view =
    list === null
      ? null
      : avalonMemoryView(list, edits, search, {
          people: Option.getOrNull(AsyncResult.value(people))?.people ?? [],
          agents: avalonManagedAgents(
            Option.getOrElse(AsyncResult.value(agents), () => ({ leads: [] })),
          ),
        });
  const team = list === null ? null : avalonTeamMemoryView(list, edits);
  const teamSwitch =
    list === null || team === null ? null : (
      <ListSection>
        <AvalonWorkToggleRow
          label={team.label}
          description={team.detail}
          value={team.on}
          disabled={!canSetTeamMemory || team.busy}
          onValueChange={(on) => void actions.setTeamMemory(list, on)}
        />
      </ListSection>
    );
  const message =
    gate !== null ? (
      <AvalonGateView
        gate={gate}
        refused={{
          title: AVALON_MEMORY_COPY.ownerOnly,
          detail: AVALON_MEMORY_COPY.ownerOnlyDetail,
        }}
        label="Memory"
      />
    ) : list === null || view === null ? (
      AsyncResult.isFailure(result) ? (
        <AvalonLoadFailed title={AVALON_MEMORY_LOAD_FAILED} cause={result} onRetry={refresh} />
      ) : display.kind === "offline" ? (
        <AvalonGateView
          gate="offline"
          refused={{
            title: AVALON_MEMORY_COPY.ownerOnly,
            detail: AVALON_MEMORY_COPY.ownerOnlyDetail,
          }}
          label={AVALON_MEMORY_TITLE}
        />
      ) : (
        <View
          className="items-center py-6"
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel={AVALON_MEMORY_COPY.loading}
        >
          <AppActivityIndicator />
        </View>
      )
    ) : view.total === 0 ? (
      <EmptyState variant="plain" {...AVALON_MEMORY_EMPTY} />
    ) : view.noMatch !== null ? (
      <EmptyState variant="plain" title={view.noMatch} detail="Try another word." />
    ) : null;
  const compactRows: ReadonlyArray<AvalonMemoryCompactRow> =
    view === null
      ? []
      : avalonMemoryCompactRows(view.rows, {
          collapsed: collapsedSections,
          expandedAll: expandedSections,
          searching: search.trim() !== "",
        });
  const toggleSet = <T extends string>(
    setter: (update: (current: ReadonlySet<T>) => ReadonlySet<T>) => void,
    id: T,
  ) =>
    setter((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={AVALON_MEMORY_TITLE}
        onBack={() => navigation.goBack()}
        {...(list === null
          ? {}
          : {
              refresh: {
                accessibilityLabel: "Refresh",
                onPress: refresh,
              },
            })}
        {...(view?.searchable
          ? {
              search: {
                placement: "top",
                compactToolbar: false,
                value: search,
                onChangeText: setSearch,
                placeholder: AVALON_MEMORY_SEARCH_PLACEHOLDER,
                closeAccessibilityLabel: "Close search",
                clearAccessibilityLabel: "Clear search",
              },
            }
          : {})}
      />
      <ScreenContent surface="screen">
        {message !== null || list === null || view === null ? (
          <AvalonScrollView
            className="flex-1"
            contentInsetAdjustmentBehavior="automatic"
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
            refreshControl={refreshControl}
            contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
          >
            {staleNotice}
            {view?.total === 0 ? teamSwitch : null}
            {view?.total === 0 && edits.problem !== null ? (
              <ErrorBanner message={edits.problem} />
            ) : null}
            {message}
            {view?.total === 0 ? (
              <AvalonMemoryForgotten
                environmentId={environmentId}
                orgId={orgId}
                onRestored={refresh}
              />
            ) : null}
          </AvalonScrollView>
        ) : (
          <LegendList
            renderScrollComponent={NativeScrollView}
            className="flex-1"
            contentInsetAdjustmentBehavior="automatic"
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
            refreshControl={refreshControl}
            contentContainerStyle={{ paddingBottom: 32 + bottomInset }}
            data={compactRows}
            keyExtractor={(row) => row.key}
            getItemType={(row) => row.type}
            extraData={[opened, collapsedSections, expandedSections, expandedItems, review]}
            estimatedItemSize={72}
            recycleItems
            ListHeaderComponent={
              review.count === 0 &&
              edits.problem === null &&
              teamSwitch === null &&
              staleNotice === null ? null : (
                <View className="gap-3 px-4 pt-3">
                  {staleNotice}
                  {teamSwitch}
                  {review.count > 0 ? (
                    <>
                      <Button
                        label={m(AVALON_SCREEN_COPY.letTeamKnowCount(review.count))}
                        disabled={review.sharing}
                        onPress={() => void review.share()}
                      />
                      <Button
                        tone="text"
                        disabled={review.sharing}
                        label={gt`Clear selection`}
                        onPress={review.clear}
                      />
                    </>
                  ) : null}
                  {edits.problem === null ? null : <ErrorBanner message={edits.problem} />}
                </View>
              )
            }
            ListFooterComponent={
              <View className="px-4 pt-6">
                <AvalonMemoryForgotten
                  environmentId={environmentId}
                  orgId={orgId}
                  onRestored={refresh}
                />
              </View>
            }
            renderItem={({ item: row }) =>
              row.type === "section" ? (
                <AvalonMemorySection
                  row={row}
                  collapsed={collapsedSections.has(row.state)}
                  onToggleCollapse={() => toggleSet(setCollapsedSections, row.state)}
                />
              ) : row.type === "more" ? (
                <View className="ml-5 border-t border-border-subtle py-2 pr-5">
                  <Button
                    tone="text"
                    size="compact"
                    label={gt`Show ${row.remaining} more`}
                    onPress={() => toggleSet(setExpandedSections, row.state)}
                  />
                </View>
              ) : (
                <AvalonMemoryItem
                  row={row}
                  list={list}
                  actions={actions}
                  review={review.item(row.item.itemId)}
                  compact={view.total > 1}
                  expanded={expandedItems.has(row.item.itemId)}
                  onToggleExpand={() => toggleSet(setExpandedItems, row.item.itemId)}
                  quoteOpen={opened.has(row.item.itemId)}
                  onOpenMessage={(opens) =>
                    navigation.navigate("AvalonChat", {
                      environmentId,
                      orgId,
                      chatId: opens.chatId,
                      message: opens.messageId,
                    })
                  }
                  onToggleQuote={() => toggleSet(setOpened, row.item.itemId)}
                />
              )
            }
          />
        )}
      </ScreenContent>
    </View>
  );
}

/** What the owner forgot, one folded row; a tap on one brings it back. */
function AvalonMemoryForgotten(props: AvalonMemoryTarget & { readonly onRestored: () => void }) {
  const m = useMessages();
  const { environmentId, orgId } = props;
  const forgottenAtom = avalonClient.memory({ environmentId, input: { orgId, forgotten: true } });
  const result = useAtomValue(forgottenAtom);
  const restore = useAtomCommand(avalonClient.memoryRestore, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const items = Option.getOrNull(AsyncResult.value(result))?.items ?? null;
  if (items === null && AsyncResult.isFailure(result)) {
    return (
      <ListSection title={AVALON_MEMORY_FORGOTTEN.title}>
        <AvalonLoadFailedRow
          title={AVALON_MEMORY_LOAD_FAILED}
          cause={result}
          onRetry={() => appAtomRegistry.refresh(forgottenAtom)}
        />
      </ListSection>
    );
  }
  // Nothing forgotten: no fold with nothing in it.
  if (items === null || items.length === 0) return null;
  const bringBack = async (itemId: AvalonMemoryItemId) => {
    setBusy(true);
    setFailed(null);
    const outcome = await restore({ environmentId, input: { orgId, itemId } });
    setBusy(false);
    if (AsyncResult.isSuccess(outcome)) {
      appAtomRegistry.refresh(forgottenAtom);
      props.onRestored();
    } else
      setFailed(
        avalonFailureText(
          squashAtomCommandFailure(outcome),
          AVALON_MEMORY_FORGOTTEN.failed,
          undefined,
          m,
        ),
      );
  };
  return (
    <View className="gap-2">
      {failed ? <ErrorBanner message={failed} /> : null}
      <AvalonFoldSection
        title={AVALON_MEMORY_FORGOTTEN.title}
        summary={AVALON_MEMORY_FORGOTTEN.count(items.length)}
      >
        {[...items].reverse().map((item) => (
          <ListRow
            key={item.itemId}
            label={item.title}
            {...(item.preview === undefined ? {} : { description: item.preview })}
            detail={AVALON_MEMORY_FORGOTTEN.restore}
            disabled={busy}
            onPress={() => void bringBack(item.itemId)}
          />
        ))}
      </AvalonFoldSection>
    </View>
  );
}

function AvalonMemorySection(props: {
  readonly row: Extract<AvalonMemoryRow, { readonly type: "section" }>;
  readonly collapsed: boolean;
  readonly onToggleCollapse: () => void;
}) {
  const { row, collapsed } = props;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${row.title}, ${row.count}`}
      accessibilityState={{ expanded: !collapsed }}
      onPress={props.onToggleCollapse}
      className="px-5 pb-2 pt-6 active:opacity-60"
    >
      <View className="flex-row items-center justify-between gap-2">
        <Text
          textRole="headline"
          accessibilityRole="header"
          className="flex-1 font-t3-bold text-foreground"
        >
          {row.title}
          <Text textRole="headline" className="font-sans text-foreground-muted">
            {`  ${row.count}`}
          </Text>
        </Text>
        <SymbolView
          name={collapsed ? "chevron.right" : "chevron.down"}
          size={14}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
          weight="semibold"
        />
      </View>
    </Pressable>
  );
}

function AvalonMemoryItem(props: {
  readonly row: Extract<AvalonMemoryRow, { readonly type: "item" }>;
  readonly list: AvalonMemoryListResult;
  readonly actions: AvalonMemoryActions;
  readonly review: ReturnType<ReturnType<typeof useAvalonMemoryReview>["item"]>;
  readonly compact: boolean;
  readonly expanded: boolean;
  readonly onToggleExpand: () => void;
  readonly quoteOpen: boolean;
  readonly onToggleQuote: () => void;
  readonly onOpenMessage: (opens: NonNullable<AvalonMemoryOriginView["opens"]>) => void;
}) {
  const m = useMessages();
  const { item } = props.row;
  const { review } = props;
  const gt = useGT();
  // What came from outside says so in one line, wherever it is read.
  const outside =
    item.afterReading === null ? null : (
      <Text textRole="footnote" className="text-warning-foreground">
        {`${m(AVALON_FILES.fromOutside)} · ${item.afterReading}`}
      </Text>
    );
  if (props.compact && !props.expanded) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={item.preview === null ? item.title : `${item.title}. ${item.preview}`}
        accessibilityState={{ expanded: false, selected: review.selected }}
        onPress={props.onToggleExpand}
        className="ml-5 flex-row items-center gap-2 border-t border-border-subtle py-2.5 pr-5 active:opacity-60"
      >
        <View className="min-w-0 flex-1 gap-0.5">
          <Text textRole="body" numberOfLines={1} className="text-foreground">
            {item.title}
          </Text>
          {item.preview === null ? null : (
            <Text textRole="footnote" numberOfLines={1} className="text-foreground-muted">
              {item.preview}
            </Text>
          )}
        </View>
        <SymbolView
          name={review.selected ? "checkmark.circle.fill" : "chevron.right"}
          size={14}
          tintColorClassName="accent-chevron"
          type="monochrome"
          weight="semibold"
        />
      </Pressable>
    );
  }
  const titleHeader = (
    <View className="flex-row flex-wrap items-center gap-2">
      <Text textRole="body" className="min-w-0 flex-1 text-foreground">
        {item.title}
      </Text>
      {props.compact ? (
        <SymbolView
          name={props.expanded ? "chevron.down" : "chevron.right"}
          size={14}
          tintColorClassName="accent-chevron"
          type="monochrome"
          weight="semibold"
        />
      ) : null}
    </View>
  );
  return (
    <View className="ml-5 gap-2 border-t border-border-subtle py-3 pr-5">
      <View className="gap-1">
        {props.compact ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={item.title}
            accessibilityState={{ expanded: props.expanded }}
            onPress={props.onToggleExpand}
            className="active:opacity-60"
          >
            {titleHeader}
          </Pressable>
        ) : (
          titleHeader
        )}
        <Text textRole="footnote" className="text-foreground-muted" selectable>
          {review.text ?? item.preview}
        </Text>
        {review.problem === undefined ? null : <ErrorBanner message={review.problem} />}
        {review.text == null ? (
          <Button
            tone="text"
            label={review.text === null ? m(AVALON_SCREEN_COPY.retryFullText) : gt`Read full text`}
            loading={review.loading}
            onPress={() => void review.read()}
          />
        ) : null}
        {item.state === "only_owner" && (review.selected || review.text != null) ? (
          <Button
            tone={review.selected ? "secondary" : "text"}
            disabled={item.busy}
            label={
              review.selected
                ? m(AVALON_SCREEN_COPY.removeFromSelection)
                : m(AVALON_SCREEN_COPY.selectForSharing)
            }
            onPress={review.toggle}
          />
        ) : null}
        {outside}
        {item.from === null ? null : (
          <Text textRole="footnote" className="text-foreground-muted">
            {item.from}
          </Text>
        )}
        {item.origin === null ||
        (outside !== null &&
          item.origin.kind === "outside" &&
          item.origin.quote === null &&
          item.origin.opens === null) ? null : (
          <AvalonMemoryOrigin
            origin={item.origin}
            open={props.quoteOpen}
            onToggle={props.onToggleQuote}
            onOpenMessage={props.onOpenMessage}
          />
        )}
      </View>
      <View className="flex-row flex-wrap gap-2">
        {item.actions.map((action) => (
          <Button
            key={action.to}
            tone={action.to === "team" ? "secondary" : "text"}
            size="compact"
            label={action.label}
            accessibilityLabel={action.accessibilityLabel}
            disabled={item.busy || (action.to === "team" && review.text == null)}
            onPress={() => void props.actions.change(props.list, item.itemId, action.to)}
          />
        ))}
        <Button
          tone="text"
          size="compact"
          label={item.forget.label}
          accessibilityLabel={item.forget.accessibilityLabel}
          disabled={item.busy}
          onPress={() => void props.actions.forget(props.list, item.itemId)}
        />
      </View>
    </View>
  );
}

const ORIGIN_SYMBOL: Record<AvalonMemoryOriginView["kind"], AppSymbolName> = {
  said: "bubble.left",
  worked_out: "brain",
  outside: "globe",
};

/** One quiet line: who said it or which agent worked it out, when, and the words if any. */
function AvalonMemoryOrigin(props: {
  readonly origin: AvalonMemoryOriginView;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly onOpenMessage: (opens: NonNullable<AvalonMemoryOriginView["opens"]>) => void;
}) {
  const { origin, open } = props;
  const { opens } = origin;
  const line = (
    <>
      <View
        className="h-[18px] justify-center"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <SymbolView
          name={ORIGIN_SYMBOL[origin.kind]}
          size={14}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      </View>
      <Text
        textRole="footnote"
        numberOfLines={open ? undefined : 2}
        className="min-w-0 flex-1 text-foreground-muted"
      >
        {opens === null ? (
          origin.line
        ) : (
          <Text textRole="footnote" className="text-foreground-muted underline">
            {origin.line}
          </Text>
        )}
        {origin.quote === null ? null : (
          <Text textRole="footnote" className="text-foreground">
            {` “${origin.quote}”`}
          </Text>
        )}
      </Text>
    </>
  );
  if (opens !== null)
    return (
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={
          origin.quote === null ? origin.line : `${origin.line} “${origin.quote}”`
        }
        accessibilityHint="Opens the message in its chat"
        onPress={() => props.onOpenMessage(opens)}
        className="flex-row items-start gap-1.5 active:opacity-60"
      >
        {line}
      </Pressable>
    );
  return origin.quote === null ? (
    <View className="flex-row items-start gap-1.5">{line}</View>
  ) : (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${origin.line} “${origin.quote}”`}
      accessibilityState={{ expanded: open }}
      accessibilityHint={open ? "Shows less" : "Shows the whole quote"}
      onPress={props.onToggle}
      className="flex-row items-start gap-1.5 active:opacity-60"
    >
      {line}
    </Pressable>
  );
}
