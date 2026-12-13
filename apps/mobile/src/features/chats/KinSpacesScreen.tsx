import { KinPrimarySpaceSwitch } from "./KinPrimarySpaceSwitch";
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
import { KinSpaceId, type KinSpaceBlock, type KinRecordKey } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useGT, useMessages, useLocale } from "gt-react-native";
import { Activity, useState } from "react";
import { View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import { useNowMinuteMs } from "../../lib/clock";
import { useKinListPull } from "./components/useKinListPull";
import { useKinTab } from "./components/KinTab";
import { KinWorkFrame, KinWorkLoading } from "./components/KinWorkPieces";
import { KinLoadFailed } from "./components/KinLoadFailed";
import { KinDealScreen } from "./KinDealScreen";
import {
  KinSpaceActions,
  KinSpaceSwitcher,
  KinSpaceDraftProvider,
  KinSpaceProspectDraft,
} from "./KinSpaceActions";
import { KinSpaceRows } from "./KinSpaceRows";
import { KinSpaceSlot, DealFilters, useProspectSearch } from "./KinSpaceSlots";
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

type SpaceProps = {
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
          {openKey === null ? (
            <KinPrimarySpaceSwitch target={target} space={params.space} full />
          ) : null}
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
  const canShape = allowed && (params.settings === true || openKey === null);
  const [editingTeam, setEditingTeam] = useState(false);
  const prospects = params.space === "prospects" && openKey === null;
  const seesClients = useKinSeesClients(prospects ? target.environmentId : null);
  const dealsOn = useKinSectionOn(prospects ? target.environmentId : null, "deals");
  const [problem, setProblem] = useState<string | null>(null);
  const [entryRev] = useState(view.rev);
  const [saving, setSaving] = useState(false);
  const [receipt, setReceipt] = useState<{ rev: number; text: string } | null>(null);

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
    setReceipt({ rev: out.value.rev, text: m(change.undo ? copy.undone : copy.changed) });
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
  const page = openKey
    ? view.body.pages.find((p) => p.id === params.page && p.param === "key")
    : view.body.pages.find((p) => p.param === undefined);
  const parts = visibleParts(page?.blocks ?? []);
  const deals = useProspectSearch(kit, parts, prospects && seesClients === true && dealsOn);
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
  const receiptText =
    receipt?.rev === view.rev
      ? receipt.text
      : last?.agent && last.rev === view.rev && last.rev > entryRev
        ? gt`${{ name: last.by }} changed your layout.`
        : null;
  return (
    <KinWorkFrame
      form
      title={tab?.title ?? page?.title ?? view.body.name}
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
          : []
      }
      menus={
        canShape && menu.length ? [{ title: m(copy.yours), icon: "ellipsis", items: menu }] : []
      }
    >
      {deals.results}
      <Activity mode={deals.results ? "hidden" : "visible"}>
        <KinSpaceSwitcher>
          {tab?.header}
          {openKey === null ? (
            <KinPrimarySpaceSwitch target={target} space={params.space} full />
          ) : null}
        </KinSpaceSwitcher>
        {problem ? (
          <Text accessibilityRole="alert" className="text-danger-foreground">
            {problem}
          </Text>
        ) : null}
        {receiptText && canShape ? (
          <View className="flex-row flex-wrap items-center justify-between gap-2">
            <Text className="shrink text-foreground-muted">{receiptText}</Text>
            <Button
              tone="text"
              size="compact"
              label={m(copy.undoLayout)}
              disabled={busy}
              onPress={() => void save({ undo: true })}
            />
          </View>
        ) : null}
        <KinSpaceProspectDraft kit={kit} />
        {owner && !parts.some((b) => b.type === "slot" && b.slot === "dealFilters") ? (
          <DealFilters kit={kit} />
        ) : null}
        {parts.length === 0 ? (
          <EmptyState
            variant="plain"
            title={m(openKey ? copy.notOpen : copy.nothing)}
            detail={openKey ? gt`Go back and choose another record.` : m(copy.askAgent)}
          />
        ) : null}
        {content.map((block) => {
          // A fresh first page invalidates the expanded pages' offsets, not the prospect draft.
          const paged =
            block.type === "list" || (block.type === "slot" && block.slot === "closedDeals");
          return (
            <Part key={paged ? `${refreshId}:${block.id}` : block.id} kit={kit} block={block} />
          );
        })}
      </Activity>
    </KinWorkFrame>
  );
}

function Part({ kit, block }: { readonly kit: KinSpaceKit; readonly block: KinSpaceBlock }) {
  switch (block.type) {
    case "container":
      return (
        <Text accessibilityRole="header" textRole="headline" className="text-foreground">
          {block.title}
        </Text>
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
      return <KinSpaceSlot kit={kit} block={block} />;
    case "chart":
      return <Text className="text-foreground-muted">{kit.m(copy.notHere)}</Text>;
  }
}
