import { KinSpaceWorkHome, type KinSpaceWorkHomeProps } from "./KinSpaceWorkHome";
import { HOME_COPY } from "@t3tools/client-runtime/kin/kinSpaceHome";
import { KinSpaceFrame, KinSpaceMoneySlot, useKinSpaceMoneyHome } from "./KinSpaceMoneyHome";
import { KinTeamLayout } from "./KinTeamLayout";
import { visibleParts } from "@t3tools/client-runtime/kin/react/kinProspectSearch";
import { KIN_RETRY } from "@t3tools/client-runtime/kin/kinAnswers";
import { useAtomValue } from "@effect/atom-react";
import { StackActions, type StaticScreenProps, useNavigation } from "@react-navigation/native";
import { kinIsDealKey } from "@t3tools/client-runtime/kin/kinDeals";
import {
  KIN_SPACE_COPY as copy,
  kinSpaceAmount,
  kinSpaceFullRecord,
  kinSpaceDay,
  kinSpaceValueText,
  kinSpaceMorphs,
  kinSpaceMorph,
  kinSpaceBlockTitle,
} from "@t3tools/client-runtime/kin/kinSpace";
import {
  KinSpaceId,
  kinSpaceCommandRow,
  kinSpaceIsCommand,
  type KinSpaceBlock,
  type KinRecordKey,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { msg, useGT, useMessages, useLocale } from "gt-react-native";
import { Activity, type ComponentRef, useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { IconButton } from "../../components/ui/IconButton";
import { RefreshControl } from "../../components/ui/RefreshControl";
import type { AppBarAction, AppBarMenu, AppBarMenuItem } from "../../components/ui/AppBar.types";
import { useNowMinuteMs } from "../../lib/clock";
import { useKinListPull } from "./components/useKinListPull";
import { kinTabActions, kinTabFoot, useKinTab } from "./components/KinTab";
import { KinScrollView } from "./components/KinScrollView";
import { KinWorkSearch } from "./KinWorkSearch";
import { KinWorkFrame, KinWorkLoading } from "./components/KinWorkPieces";
import { KinLoadFailed } from "./components/KinLoadFailed";
import { KinDealScreen } from "./KinDealScreen";
import {
  KinSpaceActions,
  KinSpaceSwitcher,
  KinSpaceDraftProvider,
  KinSpaceAddDraft,
  useKinSpaceRegisterAdds,
} from "./KinSpaceActions";
import { KinSpaceProcesses, useKinSpaceProcessRequests } from "./KinSpaceProcesses";
import { KinSpaceRows } from "./KinSpaceRows";
import { KinSpaceCommandSlot } from "./KinSpaceCommands";
import { KinSpaceSlot, DealFilters, useProspectSearch, useKinSpaceTabs } from "./KinSpaceSlots";
import { KinSpaceChartBlock } from "./KinSpaceChartBlock";
import { KinSpaceFigureBlock, KinSpaceRecordBlock } from "./KinSpaceValues";
import { keyParam, targetOf } from "./KinWorkFormScreens";
import { kinClient } from "./state/kinClient";
import { useKinSeesClients } from "./state/kinChatOnly";
import { useKinSectionOn } from "./state/useKinShell";
import {
  fieldsOf,
  kinSpaceOwnerOf,
  kinSpaceOwnerParam,
  type KinSpaceKit,
} from "./state/kinSpaceKit";
import { useKinSpace, useKinSpaceSend } from "./state/useKinSpaces";
import { useKinWorkDirectory, type KinWorkTarget } from "./state/useKinWork";
import { useKinWorkLink } from "./state/kinWorkLink";

type Tab = {
  readonly title: string;
  readonly header: React.ReactNode;
};
export function KinSpaceTab({
  target,
  space,
  ...tab
}: Tab & { readonly target: KinWorkTarget; readonly space: KinSpaceId }) {
  return (
    <Space
      key={JSON.stringify([target.environmentId, target.orgId, space])}
      target={target}
      params={{ ...target, space }}
      openKey={null}
      tab={tab}
    />
  );
}

type Params = {
  readonly settings?: boolean;
  readonly environmentId: string;
  readonly orgId: string;
  readonly space: string;
  readonly page?: string;
  readonly open?: string;
  readonly who?: string;
};

const isSpace = Schema.is(KinSpaceId);
export function KinSpacesScreen({ route }: StaticScreenProps<Params>) {
  const navigation = useNavigation();
  const m = useMessages();
  const params = route.params;
  const target = targetOf(params);
  const key = keyParam(params.open);
  if (
    !target ||
    !isSpace(params.space) ||
    (params.open !== undefined && !key) ||
    Boolean(params.page) !== Boolean(key)
  ) {
    return (
      <KinWorkFrame title={m(copy.gone)} onBack={() => navigation.goBack()}>
        <EmptyState variant="plain" title={m(copy.notOpen)} detail={m(copy.gone)} />
      </KinWorkFrame>
    );
  }
  if (key && kinIsDealKey(key))
    return <KinDealScreen route={{ params: { ...target, deal: key } }} />;
  return <Space key={JSON.stringify(params)} target={target} params={params} openKey={key} />;
}

type WorkFilter = Pick<KinSpaceWorkHomeProps, "party" | "project" | "person" | "view">;
export function KinPushedSpace({
  target,
  space,
  filter,
}: {
  target: KinWorkTarget;
  space: string;
  filter: WorkFilter;
}) {
  return (
    <Space
      key={JSON.stringify([target.environmentId, target.orgId, space])}
      target={target}
      params={{ ...target, space }}
      openKey={null}
      filter={filter}
    />
  );
}

type SpaceProps = {
  readonly filter?: WorkFilter;
  readonly tab?: Tab;
  readonly target: KinWorkTarget;
  readonly params: Params;
  readonly openKey: KinRecordKey | null;
};
function Space(props: SpaceProps) {
  const { target, params, openKey, tab } = props;
  const dock = useKinTab();
  const navigation = useNavigation();
  const m = useMessages();
  const gt = useGT();
  const [owner, narrowTo] = useState(() => kinSpaceOwnerOf(params.who));
  const narrow = owner === null ? undefined : { owner };
  const open = params.page && openKey ? { page: params.page, key: openKey } : undefined;
  const state = useKinSpace(target, params.space, open, narrow);
  const send = useKinSpaceSend(target, params.space, narrow);
  const { refresh } = state;
  return (
    <KinSpaceDraftProvider target={target} state={state}>
      {state._tag === "ready" && !state.stale ? (
        <ReadySpace
          key={state.value.me}
          {...props}
          view={state.value}
          refresh={refresh}
          send={send}
          owner={owner}
          narrowTo={narrowTo}
        />
      ) : (
        <KinWorkFrame
          title={tab?.title ?? gt`Spaces`}
          {...(dock ? {} : { onBack: () => navigation.goBack() })}
        >
          {tab?.header}
          {state._tag === "loading" ? (
            <KinWorkLoading label={gt`Loading space`} />
          ) : (
            <>
              {state._tag === "ready" ? (
                <Button
                  tone="secondary"
                  label={m(copy.loadFailed) + " · " + m(KIN_RETRY)}
                  onPress={refresh}
                />
              ) : state._tag === "failed" ? (
                <KinLoadFailed title={m(copy.loadFailed)} cause={state.cause} onRetry={refresh} />
              ) : state._tag === "refused" ? (
                <EmptyState
                  variant="plain"
                  title={m(copy.noAccessTitle)}
                  detail={m(copy.noAccessDetail)}
                />
              ) : (
                <EmptyState
                  variant="plain"
                  title={m(copy.gone)}
                  detail={gt`Go back to Chats to open another space.`}
                />
              )}
              {owner !== null ? (
                <Button tone="secondary" label={gt`Clear filter`} onPress={() => narrowTo(null)} />
              ) : null}
            </>
          )}
        </KinWorkFrame>
      )}
    </KinSpaceDraftProvider>
  );
}

type ReadyProps = SpaceProps &
  Pick<KinSpaceKit, "view" | "send" | "owner" | "narrowTo"> &
  Pick<ReturnType<typeof useKinSpace>, "refresh">;
function ReadySpace({
  filter,
  view,
  target,
  openKey,
  params,
  owner,
  narrowTo,
  send,
  tab,
  refresh,
}: ReadyProps) {
  const dock = useKinTab();
  const m = useMessages();
  const gt = useGT();
  const navigation = useNavigation();
  const openRecord = useKinWorkLink();
  const now = useNowMinuteMs();
  const locale = useLocale();
  const { names } = useKinWorkDirectory(target, true);
  const allowed = useAtomValue(kinClient.spaceShape.permissionAtom(target.environmentId));
  const processRequests = useKinSpaceProcessRequests();
  const canShape = allowed && (params.settings === true || openKey === null);
  const [editingTeam, setEditingTeam] = useState(false);
  const prospects = openKey === null && view.lists.some((list) => list.list === "deals");
  const seesClients = useKinSeesClients(prospects ? target.environmentId : null);
  const dealsOn = useKinSectionOn(prospects ? target.environmentId : null, "deals");
  const [problem, setProblem] = useState<string | null>(null);
  const [entryRev] = useState(view.rev);
  const [saving, setSaving] = useState(false);
  const [receipt, setReceipt] = useState<{ rev: number; text: string; undo: boolean } | null>(null);
  const [dismissedRev, dismiss] = useState<number | null>(null);

  const busy = saving || (receipt !== null && receipt.rev > view.rev);
  const save = async (change: Parameters<typeof send.shape>[0]) => {
    if (!canShape || busy) return;

    setSaving(true);
    setProblem(null);
    const out = await send.shape({ ...change, rev: view.rev }).catch(() => null);
    setSaving(false);
    if (!out) return setProblem(m(copy.drawFailed));
    if (!out.ok) return setProblem(out.problem);
    if (!out.value.ok) return setProblem(out.value.errors[0]?.message ?? m(copy.drawFailed));
    setReceipt({
      rev: out.value.rev,
      text: m(change.undo ? copy.undone : copy.changed),
      undo: change.undo === true,
    });
  };
  const day = (iso: string) => kinSpaceDay(iso, { zone: view.zone ?? names.zone, locale, now });
  const kit: KinSpaceKit = {
    target,
    view,
    m,
    now,
    send,
    owner,
    narrowTo,
    openKey,
    param: openKey ?? undefined,
    settling: busy,
    mayChange: useAtomValue(kinClient.spaceChange.permissionAtom(target.environmentId)),
    text: (field, value) => kinSpaceValueText(view, field, value, { day, locale }),
    amount: (value, currency) => kinSpaceAmount(value, currency, locale),
    reshape: (op) => {
      if (op) void save({ ops: [op] });
    },
    open: (page, key) => {
      if (kinIsDealKey(key)) return openRecord("KinDeal", { ...target, deal: key });
      if (key === openKey && page === params.page) return;
      navigation.dispatch(
        StackActions.push("KinSpace", {
          ...target,
          space: view.space,
          ...(params.settings ? { settings: true } : {}),
          page,
          open: key,
          ...(owner ? { who: kinSpaceOwnerParam(owner) } : {}),
        }),
      );
    },
  };
  const { layout, tabs, activeKit } = useKinSpaceTabs(kit);
  const page = openKey
    ? view.body.pages.find((p) => p.id === params.page && p.param === "key")
    : layout.page;
  const parts = visibleParts(page?.blocks ?? []);
  const deals = useProspectSearch(activeKit, parts, prospects && seesClients === true && dealsOn);
  const adds = useKinSpaceRegisterAdds(kit, layout.page);
  const [refreshId, setRefreshId] = useState(0);
  const pull = useKinListPull(deals.waiting, () => {
    setRefreshId((id) => id + 1);
    refresh();
    deals.refresh();
  });
  // Omit empty tiles when the corresponding list already explains the empty state.
  const content = parts.filter((part) => {
    if (part.type !== "figure" || !view.summaries?.some((s) => s.id === part.id && s.count === 0))
      return true;
    return !parts.some(
      (other) =>
        other.type === "list" &&
        other.source.list === part.source.list &&
        view.summaries?.some((s) => s.id === other.id && s.count === 0),
    );
  });
  const record = kinSpaceFullRecord(view, openKey);
  const menu: AppBarMenuItem[] = [];
  if (!openKey && layout.choices.length) {
    menu.push({
      id: "sections",
      title: m(HOME_COPY.sections),
      inline: true,
      items: layout.choices.map((choice) => ({
        id: choice.id,
        title: m(choice.shown ? HOME_COPY.remove : HOME_COPY.add) + " " + choice.label,
        disabled: busy,
        onPress: () => void save(choice.change),
      })),
    });
  }
  for (const part of parts) {
    if (part.type !== "figure" && part.type !== "list") continue;
    const fields = fieldsOf(kit, part.source.list);
    if (!fields.length) continue;
    const items: AppBarMenuItem[] = [];
    for (const mode of kinSpaceMorphs(fields)) {
      const op = kinSpaceMorph(view.body, part.id, mode, fields);
      if (!op) continue;
      const selected = (part.type === "figure" ? "figure" : part.layout) === mode;
      items.push({
        id: part.id + ":" + mode,
        title: m(copy[mode]),
        selected,
        disabled: selected || busy,
        onPress: () => kit.reshape(op),
      });
    }
    if (items.length) menu.push({ id: part.id, title: kinSpaceBlockTitle(part), items });
  }
  if (view.rev > 0)
    menu.push({
      id: "undo",
      title: m(copy.undoLayout),
      disabled: busy,
      onPress: () => void save({ undo: true }),
    });
  if (view.from === "mine")
    menu.push({
      id: "reset",
      title: m(copy.reset),
      disabled: busy,
      onPress: () => void save({ restore: 0 }),
    });
  if (canShape && view.team?.edit && openKey === null) {
    if (editingTeam) return <KinTeamLayout kit={kit} close={() => setEditingTeam(false)} />;
    menu.push({
      id: "team-layout",
      title: m(copy.teamLayout),
      disabled: busy,
      onPress: () => setEditingTeam(true),
    });
  }
  const last = view.history[0];
  const shownReceipt =
    dismissedRev === view.rev
      ? null
      : receipt?.rev === view.rev
        ? receipt
        : last?.agent && last.rev === view.rev && last.rev > entryRev
          ? { text: gt`${{ name: last.by }} changed your layout.`, undo: false }
          : null;
  const title = tab?.title ?? (!openKey && tabs ? view.body.name : (page?.title ?? view.body.name));
  const addEntry = m(msg("Add entry"));
  const directAdd = adds.length === 1 && !layout.kind;
  const addMenus: AppBarMenu[] =
    adds.length > 0 && !directAdd
      ? [
          {
            title: addEntry,
            icon: "plus",
            primary: true,
            items: adds.map((add) => ({
              id: add.list,
              title: add.title ?? addEntry,
              onPress: add.onPress,
            })),
          },
        ]
      : [];
  const addActions: AppBarAction[] = directAdd
    ? [{ accessibilityLabel: addEntry, icon: "plus", primary: true, onPress: adds[0]!.onPress }]
    : [];
  const menus: AppBarMenu[] = [
    ...addMenus,
    ...(canShape && menu.length
      ? [{ title: m(copy.yours), icon: "ellipsis" as const, items: menu }]
      : []),
  ];
  const top = (
    <>
      <KinSpaceSwitcher>
        {tab?.header}
        {openKey ? null : tabs}
      </KinSpaceSwitcher>
      {problem ? (
        <Text accessibilityRole="alert" className="text-danger-foreground">
          {problem}
        </Text>
      ) : null}
      {shownReceipt && canShape ? (
        <View className="flex-row items-center gap-2">
          <View className="min-w-0 flex-1 flex-row flex-wrap items-center justify-between gap-2">
            <Text className="shrink text-foreground-muted">{shownReceipt.text}</Text>
            {shownReceipt.undo ? null : (
              <Button
                tone="text"
                size="compact"
                label={m(copy.undoLayout)}
                disabled={busy}
                onPress={() => void save({ undo: true })}
              />
            )}
          </View>
          <IconButton
            icon="xmark"
            accessibilityLabel={m(copy.close)}
            onPress={() => dismiss(view.rev)}
          />
        </View>
      ) : null}
      <KinSpaceAddDraft kit={kit} />
      {openKey ? null : (
        <KinSpaceProcesses
          processes={view.processes}
          send={send}
          canAct={allowed}
          requests={processRequests}
        />
      )}
    </>
  );
  const blocks = content.map((block) => {
    const paged = block.type === "list" || (block.type === "slot" && block.slot === "closedDeals");
    return (
      <Part
        key={paged ? `${refreshId}:${block.id}` : block.id}
        kit={kit}
        block={block}
        filter={filter}
      />
    );
  });
  const bar = {
    title,
    menus,
    showTop: problem,
    ...(dock ? {} : { onBack: () => navigation.goBack() }),
  };
  const narrowed = filter && (filter.party || filter.project || filter.person || filter.view);
  const empty =
    parts.length === 0 && !(openKey === null && view.processes?.length) ? (
      <EmptyState
        variant="plain"
        title={m(openKey ? copy.notOpen : copy.nothing)}
        detail={
          openKey
            ? gt`Go back and choose another record.`
            : canShape && layout.choices.length
              ? m(HOME_COPY.empty)
              : m(copy.askAgent)
        }
      />
    ) : null;
  const work = layout.kind;
  if (!openKey && work && work !== "money") {
    const hideList = !layout.work && !narrowed;
    return (
      <KinSpaceWorkHome
        kit={kit}
        kind={work}
        hideList={hideList}
        {...filter}
        title={title}
        menus={menus}
        header={
          <>
            {top}
            {hideList ? empty : null}
            {blocks}
          </>
        }
        onRefresh={refresh}
      />
    );
  }
  if (!openKey && layout.kind === "money") {
    return (
      <MoneyFrame kit={kit} parts={layout.money} refresh={refresh} bar={bar}>
        {top}
        {!layout.money.length ? empty : null}
        {blocks}
      </MoneyFrame>
    );
  }
  return (
    <KinSpaceFrame
      kit={kit}
      parts={content}
      form
      title={title}
      {...(dock ? {} : { onBack: () => navigation.goBack() })}
      pull={pull}
      {...(deals.search ? { search: deals.search } : {})}
      showTop={problem}
      actions={
        record
          ? [
              {
                accessibilityLabel: m(copy.fullView),
                icon: "list.bullet",
                onPress: () =>
                  record.kind === "client"
                    ? openRecord("KinClient", { ...target, party: record.key })
                    : record.kind === "project"
                      ? openRecord("KinProject", { ...target, project: record.key })
                      : openRecord("KinWorkItem", { ...target, task: record.key }),
              },
            ]
          : addActions
      }
      menus={menus}
    >
      {deals.results}
      <Activity mode={deals.results ? "hidden" : "visible"}>
        {top}
        {owner && !parts.some((b) => b.type === "slot" && b.slot === "dealFilters") ? (
          <DealFilters kit={kit} />
        ) : null}
        {empty}
        {blocks}
      </Activity>
    </KinSpaceFrame>
  );
}

function MoneyFrame({
  kit,
  parts,
  refresh,
  bar,
  children,
}: Parameters<typeof useKinSpaceMoneyHome>[0] & {
  refresh: () => void;
  bar: Omit<React.ComponentProps<typeof KinWorkFrame>, "children">;
  children: React.ReactNode;
}) {
  const money = useKinSpaceMoneyHome({ kit, parts });
  const tab = useKinTab();
  const scroll = useRef<ComponentRef<typeof KinScrollView>>(null);
  const { showTop } = bar;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves the native scroll view so a layout problem, drawn at the top, isn't left out of sight
  useEffect(() => {
    if (showTop) scroll.current?.scrollTo({ y: 0, animated: true });
  }, [showTop]);
  const menus = [...money.menus, ...(bar.menus ?? [])];
  const onRefresh = () => {
    refresh();
    money.pull.onRefresh();
  };
  if (!money.searchable) {
    return (
      <KinWorkFrame
        {...bar}
        form
        menus={menus}
        pull={{ refreshing: money.pull.refreshing, onRefresh }}
      >
        {children}
        {money.body}
      </KinWorkFrame>
    );
  }
  // Money's own page searches from its bar; the same search, behind the same gate, here.
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <KinWorkSearch
        {...kit.target}
        inline={{
          header: {
            title: bar.title,
            ...(bar.onBack ? { onBack: bar.onBack } : {}),
            actions: kinTabActions(tab, []),
            menus,
          },
          refreshing: money.pull.refreshing,
          onRefresh,
          bottomClearance: tab?.bottomClearance ?? 0,
        }}
      >
        <KinScrollView
          ref={scroll}
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl refreshing={money.pull.refreshing} onRefresh={onRefresh} />
          }
          contentContainerStyle={{
            paddingTop: 8,
            paddingBottom: kinTabFoot(tab?.bottomClearance ?? 0),
            gap: 16,
          }}
        >
          <View className="gap-4 px-4">
            {children}
            {money.body}
          </View>
        </KinScrollView>
      </KinWorkSearch>
    </View>
  );
}

function Part({
  kit,
  block,
  filter,
}: {
  readonly kit: KinSpaceKit;
  readonly block: KinSpaceBlock;
  readonly filter?: WorkFilter | undefined;
}) {
  switch (block.type) {
    case "container":
      return (
        <View className="gap-3">
          {block.title ? (
            <Text accessibilityRole="header" textRole="headline" className="text-foreground">
              {block.title}
            </Text>
          ) : null}
          {kinSpaceCommandRow(block) ? (
            <View className="flex-row flex-wrap gap-2">
              {block.blocks.map((child) =>
                !child.hidden && child.type === "slot" && kinSpaceIsCommand(child.slot) ? (
                  <KinSpaceCommandSlot key={child.id} kit={kit} command={child.slot} />
                ) : null,
              )}
            </View>
          ) : null}
        </View>
      );
    case "figure":
      return <KinSpaceFigureBlock kit={kit} block={block} />;
    case "record":
      return <KinSpaceRecordBlock kit={kit} block={block} />;
    case "list":
      return <KinSpaceRows kit={kit} block={block} />;
    case "actions":
      return <KinSpaceActions kit={kit} block={block} />;
    case "slot":
      return (
        <KinSpaceSlot
          kit={kit}
          block={block}
          renderCommand={(command) => <KinSpaceCommandSlot kit={kit} command={command} />}
          renderNative={(kind) =>
            kind === "tasks" || kind === "clients" || kind === "projects" ? (
              <KinSpaceWorkHome inline kit={kit} kind={kind} title={block.title} {...filter} />
            ) : (
              <KinSpaceMoneySlot block={block} />
            )
          }
        />
      );
    case "chart":
      return <KinSpaceChartBlock kit={kit} block={block} />;
  }
}
