import { useKinHomeCurrency } from "./state/useKinMoney";
import { spaceManagementLabel } from "@t3tools/client-runtime/kin/react/kinTeamLayout";
import { useKinLiveViewer } from "@t3tools/client-runtime/kin/react/kinHookApp";
import { kinHookApp } from "./state/kinHookApp";
import { KinSpaceWorkHome, type KinSpaceWorkHomeProps } from "./KinSpaceWorkHome";
import { HOME_COPY } from "@t3tools/client-runtime/kin/kinSpaceHome";
import {
  KinSpaceFrame,
  KinSpaceMoneyRefused,
  KinSpaceMoneySlot,
  KinSpaceMoneySearchFrame,
  useKinSpaceMoneyHome,
} from "./KinSpaceMoneyHome";
import { KinTeamLayout } from "./KinTeamLayout";
import {
  kinSpaceFigureRow,
  visibleParts,
} from "@t3tools/client-runtime/kin/react/kinProspectSearch";
import { KIN_RETRY } from "@t3tools/client-runtime/kin/kinAnswers";
import { kinPrimarySpace } from "@t3tools/client-runtime/kin/kinNavigation";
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
  kinComposedIntent,
  kinSpaceCompactFigures,
  kinSpacePageControls,
} from "@t3tools/client-runtime/kin/kinSpaceBlocks";
import { KIN_SEARCH } from "@t3tools/client-runtime/kin/kinDocs";
import {
  useKinSpaceFocus,
  useKinSpacePageViews,
  SpaceFocusContext,
  type SpaceFocus,
} from "@t3tools/client-runtime/kin/react/kinSpaceFocus";
import {
  KinSpaceId,
  kinSpaceCommandRow,
  type KinSpaceBlock,
  type KinSpaceList,
  type KinRecordKey,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { msg, useGT, useMessages, useLocale } from "gt-react-native";
import { Activity, useState } from "react";
import { KinSpaceHeading } from "./state/kinSpaceKit";
import { Platform, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { IconButton } from "../../components/ui/IconButton";
import type { AppBarMenu, AppBarMenuItem, AppBarSearch } from "../../components/ui/AppBar.types";
import { useNowMinuteMs } from "../../lib/clock";
import { useDebouncedValue } from "../../state/queries";
import { useKinListPull } from "./components/useKinListPull";
import { useKinTab } from "./components/KinTab";
import { KinWorkFrame, KinWorkLoading } from "./components/KinWorkPieces";
import { KinLoadFailed } from "./components/KinLoadFailed";
import { KinDealInline, KinDealScreen } from "./KinDealScreen";
import {
  KinSpaceSwitcher,
  KinSpaceDraftProvider,
  KinSpaceAddDraft,
  useKinSpaceActionAdds,
  useKinSpaceDrafting,
  useKinSpaceRegisterAdds,
} from "./KinSpaceActions";
import { KinSpaceRows } from "./KinSpaceRows";
import { kinSpaceLinkBlock } from "@t3tools/client-runtime/kin/kinSpaceRowOpen";
import { KinSpaceNarrowed, useKinSpaceOpener } from "./KinSpaceListParts";
import { kinSpaceReaderMenu } from "./kinSpacePageMenu";
import { useKinSpaceCommandAdds } from "./KinSpaceCommands";
import { kinBarOneAdd } from "./kinBarAdds";
import {
  KinSpaceSlot,
  kinSpaceStandaloneDeal,
  DealFilters,
  useProspectSearch,
  useKinSpaceTabs,
} from "./KinSpaceSlots";
import { KinSpaceChartBlock } from "./KinSpaceChartBlock";
import { KinSpaceFigures } from "./KinSpaceFigures";
import { kinSpacePageRecord } from "@t3tools/client-runtime/kin/kinSpaceRecordActions";
import { KinSpaceFigureBlock, KinSpaceRecordBlock, useKinSpaceRemoval } from "./KinSpaceValues";
import { keyParam, targetOf } from "./KinWorkFormScreens";
import { kinClient } from "./state/kinClient";
import {
  kinSpaceAddBar,
  kinSpaceCommandsOf,
  kinSpaceIsCommandPart,
  kinSpaceSearchAll,
  type KinSpaceAdd,
} from "./state/kinSpaceCommands";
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
import { useKinBarSpaceTitle } from "./state/useKinBar";
import { kinHostNowMs } from "@t3tools/client-runtime/kin/kinNow";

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

function pageSearch(focus: SpaceFocus, list: KinSpaceList): AppBarSearch {
  return {
    value: focus.typed?.query ?? "",
    onChangeText: (text) => focus.search(list, text),
    placement: "top",
    compactToolbar: false,
    placeholder: KIN_SEARCH.title,
  };
}

function Space(props: SpaceProps) {
  const { viewer } = useKinLiveViewer(kinHookApp, props.target);
  return <ViewerSpace key={viewer} {...props} />;
}

function ViewerSpace(props: SpaceProps) {
  const { target, params, openKey, tab } = props;
  const listedTitle = useKinBarSpaceTitle(target, params.space);
  const homeTitle = tab?.title ?? listedTitle;
  const dock = useKinTab();
  const navigation = useNavigation();
  const m = useMessages();
  const gt = useGT();
  const [owner, narrowTo] = useState(() => kinSpaceOwnerOf(params.who));
  const controls = useKinSpaceFocus();
  // Typing waits for a pause before asking the host; a chip or toggle applies at once.
  const typed = useDebouncedValue(controls.focus, 250);
  const focus =
    !controls.focus?.query || controls.focus.query === typed?.query
      ? controls.focus
      : typed?.list === controls.focus.list
        ? typed
        : undefined;
  const narrow =
    owner === null && !focus
      ? undefined
      : { ...(owner === null ? {} : { owner }), ...(focus ? { focus } : {}) };
  const open = params.page && openKey ? { page: params.page, key: openKey } : undefined;
  const state = useKinSpace(target, params.space, open, narrow);
  const send = useKinSpaceSend(target, params.space, narrow);
  const { refresh } = state;
  const fresh = state._tag === "ready" && !state.stale ? state.value : null;
  // A narrowed read is a new read: keep the page, and the search being typed, while it loads.
  const [held, hold] = useState(fresh);
  if (state._tag !== "loading" && fresh !== held) hold(fresh);
  const shown = fresh ?? (state._tag === "loading" ? held : null);
  if (shown && openKey && kinIsDealKey(openKey) && kinSpaceStandaloneDeal(shown.body, params.page))
    return <KinDealScreen route={{ params: { ...target, deal: openKey } }} />;
  const narrowed = owner !== null || controls.focus !== undefined;
  // UIKit needs its search controller when the page is pushed, before the host returns
  // the layout. Free text already searches every list; no field filter is set here.
  const prepareSearch = Platform.OS === "ios" && !dock && !openKey && state._tag === "loading";
  const noAccess = (
    <EmptyState
      variant="plain"
      title={m(copy.noAccessTitle)}
      detail={gt`Go back to Chats to open another space.`}
    />
  );
  return (
    <SpaceFocusContext.Provider value={{ ...controls, focus, pending: fresh === null }}>
      <KinSpaceDraftProvider target={target} state={state}>
        {shown !== null ? (
          <ReadySpace
            key={shown.me}
            {...props}
            homeTitle={homeTitle}
            view={shown}
            refresh={refresh}
            send={send}
            owner={owner}
            narrowTo={narrowTo}
            focus={controls}
          />
        ) : (
          <KinWorkFrame
            title={gt`Spaces`}
            {...(prepareSearch ? { search: pageSearch(controls, "work") } : {})}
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
                ) : kinPrimarySpace(params.space) === "money" ? (
                  <KinSpaceMoneyRefused target={target} fallback={noAccess} />
                ) : (
                  noAccess
                )}
                {narrowed ? (
                  <Button
                    tone="secondary"
                    label={gt`Clear filter`}
                    onPress={() => {
                      narrowTo(null);
                      controls.clear();
                    }}
                  />
                ) : null}
              </>
            )}
          </KinWorkFrame>
        )}
      </KinSpaceDraftProvider>
    </SpaceFocusContext.Provider>
  );
}

type ReadyProps = SpaceProps & { readonly homeTitle: string | undefined } & Pick<
    KinSpaceKit,
    "view" | "send" | "owner" | "narrowTo"
  > &
  Pick<ReturnType<typeof useKinSpace>, "refresh"> & { readonly focus: SpaceFocus };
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
  homeTitle,
  refresh,
  focus,
}: ReadyProps) {
  const dock = useKinTab();
  const m = useMessages();
  const gt = useGT();
  const navigation = useNavigation();
  const openRecord = useKinWorkLink();
  const localNow = useNowMinuteMs();
  const now = kinHostNowMs(localNow, view);
  const locale = useLocale();
  const { names } = useKinWorkDirectory(target, true);
  const canShape = useAtomValue(kinClient.spaceShape.permissionAtom(target.environmentId));
  const [editingTeam, setEditingTeam] = useState(false);
  const prospects = openKey === null && view.lists.some((list) => list.list === "deals");
  const seesClients = useKinSeesClients(prospects ? target.environmentId : null);
  const dealsOn = useKinSectionOn(prospects ? target.environmentId : null, "deals");
  const [problem, setProblem] = useState<string | null>(null);
  const [entryRev] = useState(view.rev);
  const [saving, setSaving] = useState(false);
  const [receipt, setReceipt] = useState<{
    rev: number;
    text: string;
    undo: boolean;
    team?: boolean;
  } | null>(null);
  const [dismissedRev, dismiss] = useState<number | null>(null);
  const views = useKinSpacePageViews(view.rev);

  const busy = saving || (receipt !== null && !receipt.team && receipt.rev > view.rev);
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
  const opener = useKinSpaceOpener(target);
  const kit: KinSpaceKit = {
    link: (list, key) => opener(kit.open, kinSpaceLinkBlock(view.body, list), key),
    target,
    view,
    m,
    now,
    send,
    owner,
    narrowTo,
    views,
    openKey,
    openPage: params.page,
    param: openKey ?? undefined,
    settling: busy,
    canReadWork: useAtomValue(kinClient.workRead.permissionAtom(target.environmentId)),
    currency: useKinHomeCurrency(target),
    mayChange: useAtomValue(kinClient.spaceChange.permissionAtom(target.environmentId)),
    text: (field, value) => kinSpaceValueText(view, field, value, { day, locale }),
    amount: (value, currency) => kinSpaceAmount(value, currency, locale),
    reshape: (op) => {
      if (op) void save({ ops: [op] });
    },
    open: (page, key) => {
      if (kinIsDealKey(key) && kinSpaceStandaloneDeal(view.body, page))
        return openRecord("KinDeal", { ...target, deal: key });
      if (key === openKey && page === params.page) return;
      navigation.dispatch(
        StackActions.push("KinSpace", {
          ...target,
          space: view.space,
          page,
          open: key,
          ...(owner ? { who: kinSpaceOwnerParam(owner) } : {}),
        }),
      );
    },
  };
  const { layout, tabs, activeKit } = useKinSpaceTabs(kit, focus.clear);
  const page = openKey
    ? view.body.pages.find((p) => p.id === params.page && p.param === "key")
    : layout.page;
  const parts = visibleParts(page?.blocks ?? []);
  const plan = kinSpacePageControls(openKey ? [] : (page?.blocks ?? []), view.lists);
  const identity = kinSpacePageRecord(kit, page);
  const paired = identity?.panel ? identity : null;
  const removal = useKinSpaceRemoval(kit, identity?.list, identity?.row);
  const clientRecord = paired?.list === "clients" ? paired.declarations[0] : undefined;
  const deals = useProspectSearch(activeKit, parts, prospects && seesClients === true && dealsOn);
  const addEntry = m(msg("Add entry"));
  const drafting = useKinSpaceDrafting();
  const actionAdds = useKinSpaceActionAdds(kit, parts);
  const entryAdds = useKinSpaceRegisterAdds(kit, layout.page).map((add): KinSpaceAdd => ({
    id: "entry:" + add.list,
    title: add.title ?? addEntry,
    icon: "plus",
    disabled: add.disabled,
    same: add.same,
    onPress: add.onPress,
  }));
  const commandAdds = useKinSpaceCommandAdds(kit, drafting ? [] : kinSpaceCommandsOf(parts), page);
  const addBar = kinSpaceAddBar(
    [...actionAdds, ...entryAdds, ...commandAdds],
    m(HOME_COPY.add),
    !layout.kind && !clientRecord,
  );
  const canSearch = useAtomValue(kinClient.search.permissionAtom(target.environmentId));
  const searchAll = kinSpaceSearchAll({
    ownSearch: deals.search !== undefined,
    canSearch,
    onPress: () =>
      navigation.dispatch(
        StackActions.push("KinSearch", {
          environmentId: String(target.environmentId),
          orgId: String(target.orgId),
        }),
      ),
  });
  const renameField =
    openKey && identity && !removal.undo && kit.mayChange && identity.row.can.edit
      ? fieldsOf(kit, identity.list).find(
          (field) => (field.name === "title" || field.name === "name") && field.writes,
        )
      : undefined;
  const renameAction = renameField
    ? {
        accessibilityLabel: m(msg("Rename")),
        icon: "pencil" as const,
        onPress: () =>
          void Dialog.prompt({
            title: m(msg("Rename")),
            initialValue: identity?.title ?? "",
            confirmText: m(msg("Save")),
            cancelText: m(copy.cancel),
            onConfirm: (next) => {
              const trimmed = next.trim();
              if (!trimmed || !identity || trimmed === identity.title) return;
              void kit.send.change({
                _tag: "edit",
                list: identity.list,
                key: identity.row.key,
                rev: identity.row.rev,
                values: { [renameField.name]: trimmed },
              });
            },
          }),
      }
    : null;
  const barActions = [
    ...(searchAll ? [searchAll] : []),
    ...(renameAction ? [renameAction] : []),
    ...addBar.actions,
  ];
  const [refreshId, setRefreshId] = useState(0);
  const pull = useKinListPull(deals.waiting, () => {
    setRefreshId((id) => id + 1);
    refresh();
    deals.refresh();
  });
  // Omit empty tiles when the corresponding list already explains the empty state.
  const content = parts.filter((part) => {
    if (clientRecord && part.type === "record" && part.list === "clients") return false;
    if (kinSpaceIsCommandPart(part) || part.type === "actions") return false;
    if (focus.focus && part.type === "figure") return false;
    if (part.type !== "figure" || !view.summaries?.some((s) => s.id === part.id && s.count === 0))
      return true;
    return !parts.some(
      (other) =>
        other.type === "list" &&
        other.source.list === part.source.list &&
        view.summaries?.some((s) => s.id === other.id && s.count === 0),
    );
  });
  const record = paired ? null : kinSpaceFullRecord(view, openKey);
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
  const shaped = parts.flatMap((part) =>
    part.type === "container" && kinSpaceFigureRow(part) ? part.blocks : [part],
  );
  for (const part of shaped) {
    if (part.hidden || (part.type !== "figure" && part.type !== "list")) continue;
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
      title: m(view.space.startsWith("mine-") ? copy.clearLayout : copy.reset),
      disabled: busy,
      onPress: () => void save({ restore: 0 }),
    });
  const manageLabel = spaceManagementLabel(view);
  if (view.privateArchived) menu.length = 0;
  if (canShape && manageLabel && openKey === null) {
    if (editingTeam)
      return (
        <KinTeamLayout
          kit={kit}
          close={(archived) => {
            setEditingTeam(false);
            if (archived) {
              dismiss(null);
              setReceipt({
                rev: archived.rev,
                text: archived.receipt,
                undo: true,
                team: view.privateArchived === undefined,
              });
            }
          }}
        />
      );
    menu.push({
      id: "team-layout",
      title: m(manageLabel),
      disabled: busy,
      onPress: () => setEditingTeam(true),
    });
  }
  const last = view.history[0];
  const shownReceipt =
    dismissedRev === view.rev
      ? null
      : receipt && receipt.rev === (receipt.team ? view.team?.rev : view.rev)
        ? receipt
        : last?.agent && last.rev === view.rev && last.rev > entryRev
          ? { text: gt`${{ name: last.by }} changed your layout.`, undo: false }
          : null;
  const shapes = canShape ? menu : [];
  const choices = [
    ...(record
      ? [
          {
            id: "open-full-record",
            title: m(copy.fullView),
            icon: "list.bullet" as const,
            onPress: () =>
              record.kind === "client"
                ? openRecord("KinClient", { ...target, party: record.key })
                : record.kind === "project"
                  ? openRecord("KinProject", { ...target, project: record.key })
                  : openRecord("KinWorkItem", { ...target, task: record.key }),
          },
        ]
      : []),
    ...kinSpaceReaderMenu({ kit, plan, focus, views }),
    ...(identity && shapes.length
      ? [{ id: "space-layout", title: m(copy.yours), items: shapes }]
      : shapes),
    ...(removal.action ? [removal.action] : []),
  ];
  const listKit: KinSpaceKit = {
    ...kit,
    pageControls: plan,
    removalInBar: identity?.list,
    ...(clientRecord && paired
      ? {
          clientTools: {
            fields: (
              <KinSpaceRecordBlock
                kit={kit}
                block={{ ...clientRecord, fields: [...paired.fields] }}
              />
            ),
            showsOwner: paired.fields.has("owner") && paired.row.values.owner != null,
            adds: addBar.menus,
            more: choices,
          },
        }
      : {}),
  };
  const menus = clientRecord ? [] : [...addBar.menus];
  if (!clientRecord && choices.length)
    menus.push({
      title: shapes.length && !identity ? m(copy.yours) : gt`More actions`,
      icon: "ellipsis",
      items: choices,
    });
  const heading =
    identity?.title && !removal.undo ? { key: identity.row.key, title: identity.title } : null;
  const title =
    heading?.title ?? (openKey && !identity?.title ? page?.title : homeTitle) ?? view.body.name;
  // One field narrows every list on the page; Prospects keeps its own, and record pages have none.
  const anchor = deals.search ? undefined : plan.search;
  const search: AppBarSearch | undefined = anchor
    ? {
        ...pageSearch(focus, anchor),
        closeAccessibilityLabel: gt`Close search`,
        clearAccessibilityLabel: m(copy.clear),
      }
    : undefined;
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
      <KinSpaceNarrowed kit={kit} plan={plan} focus={focus} />
      <KinSpaceAddDraft kit={kit} />
    </>
  );
  const dealFieldsOnPage = parts.some((part) => part.type === "record" && part.list === "deals");
  const blocks = kinSpaceCompactFigures(content).map((block) => {
    const paged = block.type === "list" || (block.type === "slot" && block.slot === "closedDeals");
    return (
      <Part
        key={paged ? `${refreshId}:${block.id}` : block.id}
        kit={listKit}
        dealFieldsOnPage={dealFieldsOnPage}
        block={block}
        filter={filter}
      />
    );
  });
  const bar = {
    title,
    menus,
    ...(search ? { search } : {}),
    showTop: problem,
    ...(dock ? {} : { onBack: () => navigation.goBack() }),
  };
  const narrowed = filter && (filter.party || filter.project || filter.person || filter.view);
  const listParts = content.filter((part) => part.type === "list");
  const allListsEmpty =
    !openKey &&
    !narrowed &&
    !focus.focus &&
    !layout.kind &&
    listParts.length > 0 &&
    !content.some((part) => part.type === "record" || part.type === "chart") &&
    listParts.every((part) => {
      const summary = view.summaries?.find((s) => s.id === part.id);
      if (summary !== undefined) return summary.count === 0;
      const list = view.lists.find((one) => one.list === part.source.list);
      return list !== undefined && list.rows.length === 0 && list.more === 0;
    });
  const primaryAdd = [...actionAdds, ...entryAdds, ...commandAdds].find(
    (add) => !add.disabled && add.why === undefined,
  );
  const empty =
    content.length === 0 ? (
      <EmptyState
        variant="plain"
        title={m(openKey ? copy.notOpen : copy.nothing)}
        detail={
          openKey
            ? gt`Go back and choose another record.`
            : canShape && layout.choices.length
              ? m(HOME_COPY.empty)
              : view.from === "mine"
                ? m(copy.askAgent)
                : gt`Go back to Chats to open another space.`
        }
      />
    ) : allListsEmpty ? (
      <EmptyState
        variant="plain"
        title={prospects ? gt`No prospects yet` : m(copy.nothing)}
        detail={primaryAdd ? "" : m(copy.askAgent)}
        action={
          primaryAdd ? (
            <Button
              tone="primary"
              icon="plus"
              label={primaryAdd.title}
              onPress={primaryAdd.onPress}
            />
          ) : undefined
        }
      />
    ) : null;
  const missingList = !openKey && narrowed ? kinComposedIntent(view, plan.slots)?.narrows : null;
  if (missingList && (missingList === "tasks" || filter?.party)) {
    return (
      <KinSpaceWorkHome
        kit={kit}
        kind={missingList}
        {...filter}
        title={title}
        onRefresh={refresh}
      />
    );
  }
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
      {...((deals.search ?? search) ? { search: deals.search ?? search } : {})}
      showTop={problem}
      actions={barActions}
      menus={menus}
    >
      {deals.results}
      <Activity mode={deals.results ? "hidden" : "visible"}>
        {top}
        {!allListsEmpty &&
        owner &&
        !parts.some((b) => b.type === "slot" && b.slot === "dealFilters") ? (
          <DealFilters kit={kit} />
        ) : null}
        {removal.error}
        {empty}
        {allListsEmpty
          ? null
          : (removal.undo ?? (
              <KinSpaceHeading.Provider value={heading}>{blocks}</KinSpaceHeading.Provider>
            ))}
      </Activity>
    </KinSpaceFrame>
  );
}

/** Money's own adds, by the Space command that opens the same form. */
const MONEY_ADD_SAME = {
  invoice: "newInvoice",
  expense: "newExpense",
  bills: "addBills",
  receipt: "newReceipt",
} as const;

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
  const combined = kinBarOneAdd({
    actions: [],
    menus: [...money.menus, ...(bar.menus ?? [])],
    same: MONEY_ADD_SAME,
  }).menus;
  const addMenus = combined.filter((menu) => menu.icon === "plus");
  const overflowMenus = combined.filter((menu) => menu.icon !== "plus");
  const menus: AppBarMenu[] = [
    ...addMenus,
    ...(overflowMenus.length > 0
      ? [
          {
            title: overflowMenus[0]?.title ?? kit.m(copy.yours),
            icon: "ellipsis" as const,
            items: overflowMenus.flatMap((menu) => menu.items),
          },
        ]
      : []),
  ];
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
  return (
    <KinSpaceMoneySearchFrame
      target={kit.target}
      bar={{ ...bar, menus }}
      pull={{ refreshing: money.pull.refreshing, onRefresh }}
    >
      {children}
      {money.body}
    </KinSpaceMoneySearchFrame>
  );
}

function Part({
  dealFieldsOnPage,
  kit,
  block,
  filter,
}: {
  readonly kit: KinSpaceKit;
  readonly block: KinSpaceBlock;
  readonly dealFieldsOnPage: boolean;
  readonly filter?: WorkFilter | undefined;
}) {
  switch (block.type) {
    case "container":
      if (kinSpaceCommandRow(block)) return null;
      if (kinSpaceFigureRow(block)) return <KinSpaceFigures kit={kit} block={block} />;
      return block.title ? (
        <Text accessibilityRole="header" textRole="headline" className="text-foreground">
          {block.title}
        </Text>
      ) : null;
    case "figure":
      return <KinSpaceFigureBlock kit={kit} block={block} />;
    case "record":
      return <KinSpaceRecordBlock kit={kit} block={block} />;
    case "list":
      return <KinSpaceRows kit={kit} block={block} />;
    case "actions":
      return null;
    case "slot":
      return (
        <KinSpaceSlot
          kit={kit}
          block={block}
          renderDeal={(dealKey) => (
            <KinDealInline {...kit.target} dealKey={dealKey} fieldsOnPage={dealFieldsOnPage} />
          )}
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
