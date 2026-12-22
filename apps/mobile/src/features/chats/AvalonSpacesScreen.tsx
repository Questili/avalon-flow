import { useAvalonHomeCurrency } from "./state/useAvalonMoney";
import { spaceManagementLabel } from "@t3tools/client-runtime/avalon/react/avalonTeamLayout";
import { useAvalonLiveViewer } from "@t3tools/client-runtime/avalon/react/avalonHookApp";
import { avalonHookApp } from "./state/avalonHookApp";
import { AvalonSpaceWorkHome, type AvalonSpaceWorkHomeProps } from "./AvalonSpaceWorkHome";
import { HOME_COPY } from "@t3tools/client-runtime/avalon/avalonSpaceHome";
import {
  AvalonSpaceFrame,
  AvalonSpaceMoneyRefused,
  AvalonSpaceMoneySlot,
  AvalonSpaceMoneySearchFrame,
  useAvalonSpaceMoneyHome,
} from "./AvalonSpaceMoneyHome";
import { AvalonTeamLayout } from "./AvalonTeamLayout";
import {
  avalonSpaceFigureRow,
  visibleParts,
} from "@t3tools/client-runtime/avalon/react/avalonProspectSearch";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonPrimarySpace } from "@t3tools/client-runtime/avalon/avalonNavigation";
import { useAtomValue } from "@effect/atom-react";
import { StackActions, type StaticScreenProps, useNavigation } from "@react-navigation/native";
import { avalonIsDealKey } from "@t3tools/client-runtime/avalon/avalonDeals";
import {
  AVALON_SPACE_COPY as copy,
  avalonSpaceAmount,
  avalonSpaceFullRecord,
  avalonSpaceDay,
  avalonSpaceValueText,
  avalonSpaceMorphs,
  avalonSpaceMorph,
  avalonSpaceBlockTitle,
} from "@t3tools/client-runtime/avalon/avalonSpace";
import {
  avalonComposedIntent,
  avalonSpaceCompactFigures,
  avalonSpacePageControls,
} from "@t3tools/client-runtime/avalon/avalonSpaceBlocks";
import { AVALON_SEARCH } from "@t3tools/client-runtime/avalon/avalonDocs";
import {
  useAvalonSpaceFocus,
  useAvalonSpacePageViews,
  SpaceFocusContext,
  type SpaceFocus,
} from "@t3tools/client-runtime/avalon/react/avalonSpaceFocus";
import {
  AvalonSpaceId,
  avalonSpaceCommandRow,
  type AvalonSpaceBlock,
  type AvalonSpaceList,
  type AvalonRecordKey,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { msg, useGT, useMessages, useLocale } from "gt-react-native";
import { Activity, useState } from "react";
import { AvalonSpaceHeading } from "./state/avalonSpaceKit";
import { Platform, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { IconButton } from "../../components/ui/IconButton";
import type { AppBarMenu, AppBarMenuItem, AppBarSearch } from "../../components/ui/AppBar.types";
import { useNowMinuteMs } from "../../lib/clock";
import { useDebouncedValue } from "../../state/queries";
import { useAvalonListPull } from "./components/useAvalonListPull";
import { useAvalonTab } from "./components/AvalonTab";
import { AvalonWorkFrame, AvalonWorkLoading } from "./components/AvalonWorkPieces";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import { AvalonDealInline, AvalonDealScreen } from "./AvalonDealScreen";
import {
  AvalonSpaceSwitcher,
  AvalonSpaceDraftProvider,
  AvalonSpaceAddDraft,
  useAvalonSpaceActionAdds,
  useAvalonSpaceDrafting,
  useAvalonSpaceRegisterAdds,
} from "./AvalonSpaceActions";
import { AvalonSpaceRows } from "./AvalonSpaceRows";
import { avalonSpaceLinkBlock } from "@t3tools/client-runtime/avalon/avalonSpaceRowOpen";
import { AvalonSpaceNarrowed, useAvalonSpaceOpener } from "./AvalonSpaceListParts";
import { avalonSpaceOverflowItems, avalonSpaceReaderMenu } from "./avalonSpacePageMenu";
import { useAvalonSpaceCommandAdds } from "./AvalonSpaceCommands";
import { avalonBarOneAdd } from "./avalonBarAdds";
import {
  AvalonSpaceSlot,
  avalonSpaceStandaloneDeal,
  DealFilters,
  useProspectSearch,
  useAvalonSpaceTabs,
} from "./AvalonSpaceSlots";
import { AvalonSpaceChartBlock } from "./AvalonSpaceChartBlock";
import { AvalonSpaceFigures } from "./AvalonSpaceFigures";
import { avalonSpacePageRecord } from "@t3tools/client-runtime/avalon/avalonSpaceRecordActions";
import {
  AvalonSpaceFigureBlock,
  AvalonSpaceRecordBlock,
  useAvalonSpaceRemoval,
} from "./AvalonSpaceValues";
import { keyParam, targetOf } from "./AvalonWorkFormScreens";
import { avalonClient } from "./state/avalonClient";
import {
  avalonSpaceAddBar,
  avalonSpaceCommandsOf,
  avalonSpaceIsCommandPart,
  type AvalonSpaceAdd,
} from "./state/avalonSpaceCommands";
import { useAvalonAskSpace } from "./state/useAvalonAskRecord";
import { useAvalonSeesClients } from "./state/avalonChatOnly";
import { useAvalonSectionOn } from "./state/useAvalonShell";
import {
  fieldsOf,
  avalonSpaceOwnerOf,
  avalonSpaceOwnerParam,
  type AvalonSpaceKit,
} from "./state/avalonSpaceKit";
import { useAvalonSpace, useAvalonSpaceSend } from "./state/useAvalonSpaces";
import { useAvalonWorkDirectory, type AvalonWorkTarget } from "./state/useAvalonWork";
import { useAvalonWorkLink } from "./state/avalonWorkLink";
import { useAvalonBarSpaceTitle } from "./state/useAvalonBar";
import { avalonHostNowMs } from "@t3tools/client-runtime/avalon/avalonNow";

type Tab = {
  readonly title: string;
  readonly header: React.ReactNode;
};
export function AvalonSpaceTab({
  target,
  space,
  ...tab
}: Tab & { readonly target: AvalonWorkTarget; readonly space: AvalonSpaceId }) {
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

const isSpace = Schema.is(AvalonSpaceId);
export function AvalonSpacesScreen({ route }: StaticScreenProps<Params>) {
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
      <AvalonWorkFrame title={m(copy.gone)} onBack={() => navigation.goBack()}>
        <EmptyState variant="plain" title={m(copy.notOpen)} detail={m(copy.gone)} />
      </AvalonWorkFrame>
    );
  }
  return <Space key={JSON.stringify(params)} target={target} params={params} openKey={key} />;
}

type WorkFilter = Pick<AvalonSpaceWorkHomeProps, "party" | "project" | "person" | "view">;
export function AvalonPushedSpace({
  target,
  space,
  filter,
}: {
  target: AvalonWorkTarget;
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
  readonly target: AvalonWorkTarget;
  readonly params: Params;
  readonly openKey: AvalonRecordKey | null;
};

function pageSearch(focus: SpaceFocus, list: AvalonSpaceList): AppBarSearch {
  return {
    value: focus.typed?.query ?? "",
    onChangeText: (text) => focus.search(list, text),
    placement: "top",
    compactToolbar: false,
    placeholder: AVALON_SEARCH.title,
  };
}

function Space(props: SpaceProps) {
  const { viewer } = useAvalonLiveViewer(avalonHookApp, props.target);
  return <ViewerSpace key={viewer} {...props} />;
}

function ViewerSpace(props: SpaceProps) {
  const { target, params, openKey, tab } = props;
  const listedTitle = useAvalonBarSpaceTitle(target, params.space);
  const homeTitle = tab?.title ?? listedTitle;
  const dock = useAvalonTab();
  const navigation = useNavigation();
  const m = useMessages();
  const gt = useGT();
  const [owner, narrowTo] = useState(() => avalonSpaceOwnerOf(params.who));
  const controls = useAvalonSpaceFocus();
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
  const state = useAvalonSpace(target, params.space, open, narrow);
  const send = useAvalonSpaceSend(target, params.space, narrow);
  const { refresh } = state;
  const fresh = state._tag === "ready" && !state.stale ? state.value : null;
  // A narrowed read is a new read: keep the page, and the search being typed, while it loads.
  const [held, hold] = useState(fresh);
  if (state._tag !== "loading" && fresh !== held) hold(fresh);
  const shown = fresh ?? (state._tag === "loading" ? held : null);
  if (
    shown &&
    openKey &&
    avalonIsDealKey(openKey) &&
    avalonSpaceStandaloneDeal(shown.body, params.page)
  )
    return <AvalonDealScreen route={{ params: { ...target, deal: openKey } }} />;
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
      <AvalonSpaceDraftProvider target={target} state={state}>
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
          <AvalonWorkFrame
            title={gt`Spaces`}
            {...(prepareSearch ? { search: pageSearch(controls, "work") } : {})}
            {...(dock ? {} : { onBack: () => navigation.goBack() })}
          >
            {tab?.header}
            {state._tag === "loading" ? (
              <AvalonWorkLoading label={gt`Loading space`} />
            ) : (
              <>
                {state._tag === "ready" ? (
                  <Button
                    tone="secondary"
                    label={m(copy.loadFailed) + " · " + m(AVALON_RETRY)}
                    onPress={refresh}
                  />
                ) : state._tag === "failed" ? (
                  <AvalonLoadFailed
                    title={m(copy.loadFailed)}
                    cause={state.cause}
                    onRetry={refresh}
                  />
                ) : avalonPrimarySpace(params.space) === "money" ? (
                  <AvalonSpaceMoneyRefused target={target} fallback={noAccess} />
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
          </AvalonWorkFrame>
        )}
      </AvalonSpaceDraftProvider>
    </SpaceFocusContext.Provider>
  );
}

type ReadyProps = SpaceProps & { readonly homeTitle: string | undefined } & Pick<
    AvalonSpaceKit,
    "view" | "send" | "owner" | "narrowTo"
  > &
  Pick<ReturnType<typeof useAvalonSpace>, "refresh"> & { readonly focus: SpaceFocus };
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
  const dock = useAvalonTab();
  const m = useMessages();
  const gt = useGT();
  const navigation = useNavigation();
  const openRecord = useAvalonWorkLink();
  const localNow = useNowMinuteMs();
  const now = avalonHostNowMs(localNow, view);
  const locale = useLocale();
  const { names } = useAvalonWorkDirectory(target, true);
  const canShape = useAtomValue(avalonClient.spaceShape.permissionAtom(target.environmentId));
  const askSpace = useAvalonAskSpace(
    target,
    openKey === null ? { space: view.space, title: homeTitle ?? view.body.name } : null,
  );
  const [editingTeam, setEditingTeam] = useState(false);
  const prospects = openKey === null && view.lists.some((list) => list.list === "deals");
  const seesClients = useAvalonSeesClients(prospects ? target.environmentId : null);
  const dealsOn = useAvalonSectionOn(prospects ? target.environmentId : null, "deals");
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
  const views = useAvalonSpacePageViews(view.rev);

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
  const day = (iso: string) => avalonSpaceDay(iso, { zone: view.zone ?? names.zone, locale, now });
  const opener = useAvalonSpaceOpener(target);
  const kit: AvalonSpaceKit = {
    link: (list, key) => opener(kit.open, avalonSpaceLinkBlock(view.body, list), key),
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
    canReadWork: useAtomValue(avalonClient.workRead.permissionAtom(target.environmentId)),
    currency: useAvalonHomeCurrency(target),
    mayChange: useAtomValue(avalonClient.spaceChange.permissionAtom(target.environmentId)),
    text: (field, value) => avalonSpaceValueText(view, field, value, { day, locale }),
    amount: (value, currency) => avalonSpaceAmount(value, currency, locale),
    reshape: (op) => {
      if (op) void save({ ops: [op] });
    },
    open: (page, key) => {
      if (avalonIsDealKey(key) && avalonSpaceStandaloneDeal(view.body, page))
        return openRecord("AvalonDeal", { ...target, deal: key });
      if (key === openKey && page === params.page) return;
      navigation.dispatch(
        StackActions.push("AvalonSpace", {
          ...target,
          space: view.space,
          page,
          open: key,
          ...(owner ? { who: avalonSpaceOwnerParam(owner) } : {}),
        }),
      );
    },
  };
  const { layout, tabs, activeKit } = useAvalonSpaceTabs(kit, focus.clear);
  const page = openKey
    ? view.body.pages.find((p) => p.id === params.page && p.param === "key")
    : layout.page;
  const parts = visibleParts(page?.blocks ?? []);
  const plan = avalonSpacePageControls(openKey ? [] : (page?.blocks ?? []), view.lists);
  const identity = avalonSpacePageRecord(kit, page);
  const paired = identity?.panel ? identity : null;
  const removal = useAvalonSpaceRemoval(kit, identity?.list, identity?.row);
  const clientRecord = paired?.list === "clients" ? paired.declarations[0] : undefined;
  const deals = useProspectSearch(activeKit, parts, prospects && seesClients === true && dealsOn);
  const addEntry = m(msg("Add entry"));
  const drafting = useAvalonSpaceDrafting();
  const actionAdds = useAvalonSpaceActionAdds(kit, parts);
  const entryAdds = useAvalonSpaceRegisterAdds(kit, layout.page).map((add): AvalonSpaceAdd => ({
    id: "entry:" + add.list,
    title: add.title ?? addEntry,
    icon: "plus",
    disabled: add.disabled,
    same: add.same,
    onPress: add.onPress,
  }));
  const commandAdds = useAvalonSpaceCommandAdds(
    kit,
    drafting ? [] : avalonSpaceCommandsOf(parts),
    page,
  );
  const addBar = avalonSpaceAddBar(
    [...actionAdds, ...entryAdds, ...commandAdds],
    m(HOME_COPY.add),
    !layout.kind && !clientRecord,
  );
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
  const barActions = [...(renameAction ? [renameAction] : []), ...addBar.actions];
  const [refreshId, setRefreshId] = useState(0);
  const pull = useAvalonListPull(deals.waiting, () => {
    setRefreshId((id) => id + 1);
    refresh();
    deals.refresh();
  });
  // Omit empty tiles when the corresponding list already explains the empty state.
  const content = parts.filter((part) => {
    if (clientRecord && part.type === "record" && part.list === "clients") return false;
    if (avalonSpaceIsCommandPart(part) || part.type === "actions") return false;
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
  const record = paired ? null : avalonSpaceFullRecord(view, openKey);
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
    part.type === "container" && avalonSpaceFigureRow(part) ? part.blocks : [part],
  );
  for (const part of shaped) {
    if (part.hidden || (part.type !== "figure" && part.type !== "list")) continue;
    const fields = fieldsOf(kit, part.source.list);
    if (!fields.length) continue;
    const items: AppBarMenuItem[] = [];
    for (const mode of avalonSpaceMorphs(fields)) {
      const op = avalonSpaceMorph(view.body, part.id, mode, fields);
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
    if (items.length) menu.push({ id: part.id, title: avalonSpaceBlockTitle(part), items });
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
        <AvalonTeamLayout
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
  const choices = avalonSpaceOverflowItems({
    tools: [
      ...(record
        ? [
            {
              id: "open-full-record",
              title: m(copy.fullView),
              icon: "list.bullet" as const,
              onPress: () =>
                record.kind === "client"
                  ? openRecord("AvalonClient", { ...target, party: record.key })
                  : record.kind === "project"
                    ? openRecord("AvalonProject", { ...target, project: record.key })
                    : openRecord("AvalonWorkItem", { ...target, task: record.key }),
            },
          ]
        : []),
      ...avalonSpaceReaderMenu({ kit, plan, focus, views }),
    ],
    layout: { title: m(copy.yours), items: canShape ? menu : [] },
    rest: [...askSpace, ...(removal.action ? [removal.action] : [])],
  });
  const listKit: AvalonSpaceKit = {
    ...kit,
    pageControls: plan,
    removalInBar: identity?.list,
    ...(clientRecord && paired
      ? {
          clientTools: {
            fields: (
              <AvalonSpaceRecordBlock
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
      title: gt`More actions`,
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
      <AvalonSpaceSwitcher>
        {tab?.header}
        {openKey ? null : tabs}
      </AvalonSpaceSwitcher>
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
      <AvalonSpaceNarrowed kit={kit} plan={plan} focus={focus} />
      <AvalonSpaceAddDraft kit={kit} />
    </>
  );
  const dealFieldsOnPage = parts.some((part) => part.type === "record" && part.list === "deals");
  const blocks = avalonSpaceCompactFigures(content).map((block) => {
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
  const missingList = !openKey && narrowed ? avalonComposedIntent(view, plan.slots)?.narrows : null;
  if (missingList && (missingList === "tasks" || filter?.party)) {
    return (
      <AvalonSpaceWorkHome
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
      <AvalonSpaceWorkHome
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
    <AvalonSpaceFrame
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
              <AvalonSpaceHeading.Provider value={heading}>{blocks}</AvalonSpaceHeading.Provider>
            ))}
      </Activity>
    </AvalonSpaceFrame>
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
}: Parameters<typeof useAvalonSpaceMoneyHome>[0] & {
  refresh: () => void;
  bar: Omit<React.ComponentProps<typeof AvalonWorkFrame>, "children">;
  children: React.ReactNode;
}) {
  const money = useAvalonSpaceMoneyHome({ kit, parts });
  const combined = avalonBarOneAdd({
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
      <AvalonWorkFrame
        {...bar}
        form
        menus={menus}
        pull={{ refreshing: money.pull.refreshing, onRefresh }}
      >
        {children}
        {money.body}
      </AvalonWorkFrame>
    );
  }
  return (
    <AvalonSpaceMoneySearchFrame
      target={kit.target}
      bar={{ ...bar, menus }}
      pull={{ refreshing: money.pull.refreshing, onRefresh }}
    >
      {children}
      {money.body}
    </AvalonSpaceMoneySearchFrame>
  );
}

function Part({
  dealFieldsOnPage,
  kit,
  block,
  filter,
}: {
  readonly kit: AvalonSpaceKit;
  readonly block: AvalonSpaceBlock;
  readonly dealFieldsOnPage: boolean;
  readonly filter?: WorkFilter | undefined;
}) {
  switch (block.type) {
    case "container":
      if (avalonSpaceCommandRow(block)) return null;
      if (avalonSpaceFigureRow(block)) return <AvalonSpaceFigures kit={kit} block={block} />;
      return block.title ? (
        <Text accessibilityRole="header" textRole="headline" className="text-foreground">
          {block.title}
        </Text>
      ) : null;
    case "figure":
      return <AvalonSpaceFigureBlock kit={kit} block={block} />;
    case "record":
      return <AvalonSpaceRecordBlock kit={kit} block={block} />;
    case "list":
      return <AvalonSpaceRows kit={kit} block={block} />;
    case "actions":
      return null;
    case "slot":
      return (
        <AvalonSpaceSlot
          kit={kit}
          block={block}
          renderDeal={(dealKey) => (
            <AvalonDealInline {...kit.target} dealKey={dealKey} fieldsOnPage={dealFieldsOnPage} />
          )}
          renderNative={(kind) =>
            kind === "tasks" || kind === "clients" || kind === "projects" ? (
              <AvalonSpaceWorkHome inline kit={kit} kind={kind} title={block.title} {...filter} />
            ) : (
              <AvalonSpaceMoneySlot block={block} />
            )
          }
        />
      );
    case "chart":
      return <AvalonSpaceChartBlock kit={kit} block={block} />;
  }
}
