import { avalonSpaceHome } from "@t3tools/client-runtime/avalon/avalonSpaceHome";
import {
  useProspectMatches,
  visibleParts,
} from "@t3tools/client-runtime/avalon/react/avalonProspectSearch";
import { useNavigation } from "@react-navigation/native";
import { AVALON_READ_COPY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_DEALS,
  avalonDealRow,
  avalonIsDealKey,
  avalonDealPill,
  avalonDealsMatching,
  avalonDealsCount,
  avalonDealsHeader,
  avalonDealsNotRead,
} from "@t3tools/client-runtime/avalon/avalonDeals";
import { AvalonSpaceRecordActions } from "./AvalonSpaceRecordActions";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import {
  AVALON_DEALS_CAP,
  avalonSpaceIsCommand,
  avalonSpaceIsRecordSlot,
  avalonSpaceListsRead,
  avalonSpaceIsNativeSlot,
  AVALON_SPACE_SLOT_PART,
  type AvalonSpaceNativeSlot,
  type AvalonSpaceBody,
  type AvalonRecordKey,
  type AvalonDealState,
  type AvalonDealsResult,
  type AvalonSpaceBlock,
} from "@t3tools/contracts";
import { msg } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import type { AppBarSearch } from "../../components/ui/AppBar.types";
import { Chip } from "../../components/ui/Chip";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { Menu } from "../../components/ui/Menu";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import { AvalonLoading } from "./components/AvalonScreenState";
import { AvalonSkeletonBlock } from "./components/AvalonSkeletons";
import { AvalonWorkStaleNotice } from "./components/AvalonWorkPieces";
import { DealFigures, DealNumbers, AvalonDealRowButton, WhatWeHear } from "./AvalonDealsList";
import { useAvalonIsOwnerLevel } from "./state/avalonChatOnly";
import {
  avalonSpaceOwnerOf,
  avalonSpaceOwnerParam,
  reads,
  type AvalonSpaceKit,
} from "./state/avalonSpaceKit";
import { useAvalonDeals } from "./state/useAvalonDeals";
import { useAvalonRates } from "./state/useAvalonMoney";
import { useAvalonWorkDirectory } from "./state/useAvalonWork";

/** `onSelect` runs on a tab change, so a search or filter for one tab isn't carried to the next. */
export function useAvalonSpaceTabs(kit: AvalonSpaceKit, onSelect?: () => void) {
  const { view, m } = kit;
  const [selected, select] = useState<string>();
  const layout = avalonSpaceHome(view, m, selected);
  const tabs =
    layout.tabs.length < 2 ? null : (
      <View className="flex-row flex-wrap gap-x-2 gap-y-1">
        {layout.tabs.map(({ id, title }) => {
          const active = layout.page?.id === id;
          return (
            <Pressable
              key={id}
              accessibilityRole="tab"
              accessibilityLabel={title}
              accessibilityState={{ selected: active }}
              className="min-h-12 min-w-12 max-w-full justify-center active:opacity-70"
              onPress={() => {
                if (!active) onSelect?.();
                select(id);
              }}
            >
              <Chip label={title} selected={active} wrap />
            </Pressable>
          );
        })}
      </View>
    );
  if (!tabs || kit.openKey || !layout.page) return { layout, tabs, activeKit: kit };
  // Page-level search and Add only see this tab. Layout changes still address the full Space.
  const blocks = visibleParts(layout.page.blocks).filter((block) => block.type !== "container");
  const body = { ...view.body, pages: [{ ...layout.page, blocks }] };
  const lists = avalonSpaceListsRead(body);
  const can = { ...view.can, add: view.can.add.filter((list) => lists.includes(list)) };
  return { layout, tabs, activeKit: { ...kit, view: { ...view, body, can } } };
}

/** Old links and the starter deal page open the full deal. An authored page owns its other blocks. */
export function avalonSpaceStandaloneDeal(body: AvalonSpaceBody, pageId: string | undefined) {
  const page = body.pages.find((one) => one.id === pageId && one.param === "key");
  if (!page) return true;
  const parts = visibleParts(page.blocks);
  return parts.length === 1 && parts[0]?.type === "slot" && parts[0].slot === "deal";
}

type SlotProps = {
  readonly kit: AvalonSpaceKit;
  readonly block: Extract<AvalonSpaceBlock, { type: "slot" }>;
};

export function AvalonSpaceSlot({
  block,
  kit,
  renderNative,
  renderDeal,
}: SlotProps & {
  readonly renderDeal?: (key: AvalonRecordKey) => ReactNode;
  readonly renderNative: (
    part: (typeof AVALON_SPACE_SLOT_PART)[AvalonSpaceNativeSlot],
  ) => ReactNode;
}) {
  // A command is an entry of the bar's add, never a button in the page.
  if (block.hidden || avalonSpaceIsCommand(block.slot)) return null;
  if (avalonSpaceIsRecordSlot(block.slot))
    return !kit.param ? null : <AvalonSpaceRecordActions kit={kit} slot={block.slot} />;
  if (avalonSpaceIsNativeSlot(block.slot)) return renderNative(AVALON_SPACE_SLOT_PART[block.slot]);
  switch (block.slot) {
    case "dealFilters":
      return reads(kit, "deals") ? <DealFilters kit={kit} /> : null;
    case "closedDeals":
      return reads(kit, "deals") ? (
        <ClosedDeals
          key={JSON.stringify([kit.target.environmentId, kit.target.orgId, kit.view.me, kit.owner])}
          block={block}
          kit={kit}
        />
      ) : null;
    case "dealFigures":
    case "dealConcerns":
      return reads(kit, "deals") ? <DealSummary block={block} kit={kit} /> : null;
    case "deal":
      return kit.openKey &&
        avalonIsDealKey(kit.openKey) &&
        kit.param === kit.openKey &&
        reads(kit, "deals")
        ? (renderDeal?.(kit.openKey) ?? null)
        : null;
    default:
      return (
        <Text textRole="footnote" className="text-foreground-muted">
          {kit.m(AVALON_SPACE_COPY.notHere)}
        </Text>
      );
  }
}

export function DealFilters({ kit }: Pick<SlotProps, "kit">) {
  const { m, view, owner } = kit;
  const current = owner === null ? "everyone" : avalonSpaceOwnerParam(owner);
  const choices = [
    { id: "everyone", name: m(AVALON_SPACE_COPY.everyone) },
    ...(avalonSpaceOwnerOf(view.me) === null
      ? []
      : [{ id: view.me, name: m(AVALON_SPACE_COPY.me) }]),
    ...view.people.filter((one) => one.id !== view.me && avalonSpaceOwnerOf(one.id) !== null),
  ];
  const label = choices.find((one) => one.id === current)?.name ?? m(AVALON_SPACE_COPY.someone);
  const title = m(AVALON_SPACE_COPY.lookedAfterBy);
  return (
    <View className="flex-row flex-wrap items-center gap-3 py-1.5">
      <Text textRole="footnote" className="text-foreground-muted">
        {title}
      </Text>
      <Menu
        accessible
        accessibilityRole="button"
        accessibilityLabel={`${title}: ${label}`}
        actions={choices.map(({ id, name }) => ({
          id,
          title: name,
          state: id === current ? ("on" as const) : ("off" as const),
        }))}
        onPressAction={({ nativeEvent }) => kit.narrowTo(avalonSpaceOwnerOf(nativeEvent.event))}
      >
        <View className="min-h-11 justify-center">
          <Chip label={label} selected={owner !== null} trailingIcon="chevron.down" />
        </View>
      </Menu>
      {owner === null ? null : (
        <Chip label={m(AVALON_SPACE_COPY.clear)} icon="xmark" onPress={() => kit.narrowTo(null)} />
      )}
    </View>
  );
}

type DealsRead = ReturnType<typeof useAvalonDeals>;

function ReadNotice(props: {
  readonly read: DealsRead;
  readonly title: string;
  readonly kit: AvalonSpaceKit;
}) {
  const { state, refresh } = props.read;
  if (state._tag === "loading")
    return (
      <AvalonLoading
        label={props.kit.m(AVALON_READ_COPY.loading)}
        onRetry={refresh}
        skeleton={<AvalonSkeletonBlock className="h-12 w-full" />}
      />
    );
  if (state._tag === "failed" && avalonDealsNotRead(state) === null)
    return <AvalonLoadFailed title={props.title} cause={state.cause} onRetry={refresh} />;
  return state._tag === "ready" && state.stale ? (
    <AvalonWorkStaleNotice environmentId={props.kit.target.environmentId} onRetry={refresh} />
  ) : null;
}

function DealSummary({ kit, block }: SlotProps) {
  const navigation = useNavigation();
  const { target, owner, m } = kit;
  const read = useSpaceDeals(kit, "figures");
  const figures = block.slot === "dealFigures";
  const notice = (
    <ReadNotice
      read={read}
      kit={kit}
      title={m(figures ? AVALON_SPACE_COPY.figuresFailed : AVALON_SPACE_COPY.concernsFailed)}
    />
  );
  if (read.state._tag !== "ready" || read.state.stale) return notice;
  const result = read.state.value;
  return (
    <>
      {notice}
      {figures ? (
        <Figures kit={kit} block={block} result={result} />
      ) : (
        <WhatWeHear
          title={block.title ?? AVALON_DEALS.whatWeHear}
          concerns={result.concerns}
          onOpen={(concern) =>
            navigation.navigate("AvalonDealsConcern", {
              ...target,
              concern,
              ...(owner === null ? {} : { owner }),
            })
          }
        />
      )}
    </>
  );
}

function Figures({ kit, block, result }: SlotProps & { readonly result: AvalonDealsResult }) {
  const { names } = useAvalonWorkDirectory(kit.target, true);
  const ownerLevel = useAvalonIsOwnerLevel(kit.target.environmentId);
  const rates = useAvalonRates(kit.target, ownerLevel);
  if (result.numbers === undefined)
    return kit.owner === null ? null : (
      <Text textRole="footnote" className="text-foreground-muted">
        {kit.m(AVALON_SPACE_COPY.narrowedNothing)}
      </Text>
    );
  const { estimate } = avalonDealsHeader(result.open, rates);
  return (
    <View className="gap-3">
      <ListSection title={block.title ?? AVALON_DEALS.title}>
        <DealFigures numbers={result.numbers} />
        {estimate === null ? null : (
          <ListRowLayout label={AVALON_DEALS.open} description={AVALON_DEALS.estimate(estimate)} />
        )}
      </ListSection>
      <DealNumbers
        numbers={result.numbers}
        names={names}
        owner={kit.owner}
        narrowTo={kit.narrowTo}
      />
    </View>
  );
}

type Closed = "won" | "lost";
const CLOSED_PAGE = 50;

function useSpaceDeals(
  kit: AvalonSpaceKit,
  state: AvalonDealState | "figures" | null,
  offset = 0,
  limit = CLOSED_PAGE,
) {
  return useAvalonDeals(
    kit.target,
    state === null
      ? null
      : {
          orgId: kit.target.orgId,
          ...(state === "figures"
            ? { state: "open" as const, figuresOnly: true as const }
            : { state, limit }),
          ...(offset === 0 ? {} : { offset }),
          ...(kit.owner === null ? {} : { owner: kit.owner }),
        },
  );
}

/** The same reads as the visible slots until typing; search the host's bounded Deals lists, not just expanded rows. */
export function useProspectSearch(
  kit: AvalonSpaceKit,
  parts: readonly AvalonSpaceBlock[],
  enabled: boolean,
) {
  const [text, setText] = useState("");
  const allowed = enabled && reads(kit, "deals");
  const open =
    allowed && parts.some((part) => part.type === "list" && part.source.list === "deals");
  const closed =
    allowed && parts.some((part) => part.type === "slot" && part.slot === "closedDeals");
  const figures =
    allowed &&
    parts.some(
      (part) =>
        part.type === "slot" && (part.slot === "dealFigures" || part.slot === "dealConcerns"),
    );
  const search: AppBarSearch | undefined =
    open || closed
      ? {
          value: text,
          onChangeText: setText,
          placement: "top",
          compactToolbar: false,
          placeholder: reads(kit, "clients")
            ? kit.m(AVALON_SPACE_COPY.searchProspects)
            : AVALON_DEALS.search,
          closeAccessibilityLabel: kit.m(msg("Close search")),
          clearAccessibilityLabel: kit.m(msg("Clear search")),
        }
      : undefined;
  if (!search && text) setText("");
  const query = search ? text.trim() : "";
  const limit = query ? AVALON_DEALS_CAP : CLOSED_PAGE;
  const pipeline = useSpaceDeals(
    kit,
    query ? (open ? "open" : null) : figures ? "figures" : null,
    0,
    limit,
  );
  const won = useSpaceDeals(kit, closed ? "won" : null, 0, limit);
  const lost = useSpaceDeals(kit, closed ? "lost" : null, 0, limit);
  const active = [...(open ? [pipeline] : []), ...(closed ? [won, lost] : [])];
  return {
    search,
    waiting: pipeline.waiting || won.waiting || lost.waiting,
    refresh: () => {
      pipeline.refresh();
      won.refresh();
      lost.refresh();
    },
    results: query ? <DealMatches kit={kit} query={query} active={active} /> : null,
  };
}

function DealMatches({
  kit,
  query,
  active,
}: {
  kit: AvalonSpaceKit;
  query: string;
  active: DealsRead[];
}) {
  const { names } = useAvalonWorkDirectory(kit.target, true);
  const prospects = useProspectMatches(kit, query);
  const rows = [];
  let more = 0;
  for (const read of active) {
    const state = read.state;
    const refused = avalonDealsNotRead(state);
    if (refused) return <Text className="text-foreground-muted">{refused.title}</Text>;
    if (state._tag !== "ready" || state.stale)
      return <ReadNotice kit={kit} read={read} title={AVALON_DEALS.loadFailed} />;
    more += state.value.more;
    for (const deal of avalonDealsMatching(state.value.deals, query)) {
      rows.push({ deal, stages: state.value.stages });
    }
  }
  const now = new Date(kit.now);
  return (
    <>
      <DealFilters kit={kit} />
      {prospects.rows.length ? (
        <ListSection>
          {prospects.rows.map((row) => (
            <ListActionRow
              key={row.key}
              label={
                kit.m(AVALON_SPACE_COPY.prospectMatch) + " · " + String(row.values.title ?? row.key)
              }
              onPress={() => {
                if (prospects.openPage) kit.open(prospects.openPage, row.key);
              }}
            />
          ))}
        </ListSection>
      ) : null}
      {prospects.waiting ? (
        <AvalonSkeletonBlock className="h-12 w-full" />
      ) : prospects.problem ? (
        <>
          <Text accessibilityLiveRegion="polite" className="text-foreground-muted">
            {prospects.problem}
          </Text>
          {prospects.retry ? (
            <ListActionRow label={kit.m(AVALON_READ_COPY.retry)} onPress={prospects.retry} />
          ) : null}
        </>
      ) : prospects.more ? (
        <ListActionRow label={kit.m(AVALON_SPACE_COPY.showMore)} onPress={prospects.more} />
      ) : null}
      {!rows.length &&
      !prospects.rows.length &&
      !prospects.waiting &&
      !prospects.problem &&
      !prospects.more ? (
        <Text className="text-foreground-muted">{kit.m(AVALON_SPACE_COPY.noMatches)}</Text>
      ) : null}
      {rows.length === 0 ? null : (
        <ListSection>
          {rows.slice(0, prospects.dealLimit).map(({ deal, stages }) => (
            <AvalonDealRowButton
              key={deal.key}
              inset
              row={{
                ...avalonDealRow(deal, names, now),
                title: kit.m(AVALON_SPACE_COPY.dealMatch) + " · " + deal.title,
              }}
              pill={avalonDealPill(deal, stages)}
              onPress={() => kit.open("deal", deal.key)}
            />
          ))}
          {prospects.dealLimit < rows.length ? (
            <ListActionRow
              tone="accent"
              label={kit.m(AVALON_SPACE_COPY.showMore)}
              onPress={prospects.moreDeals}
            />
          ) : null}
        </ListSection>
      )}
      {more > 0 ? <Text className="text-foreground-muted">{AVALON_DEALS.more(more)}</Text> : null}
    </>
  );
}

function ClosedDeals({ kit, block }: SlotProps) {
  const [shown, setShown] = useState<Closed | null>(null);
  const won = useSpaceDeals(kit, "won");
  const lost = useSpaceDeals(kit, "lost");
  const notice = (read: DealsRead) => (
    <ReadNotice read={read} kit={kit} title={kit.m(AVALON_SPACE_COPY.closedFailed)} />
  );
  if (avalonDealsNotRead(won.state) !== null || avalonDealsNotRead(lost.state) !== null)
    return null;
  if (lost.state._tag === "failed") return notice(lost);
  if (won.state._tag !== "ready" || won.state.stale) return notice(won);
  if (lost.state._tag !== "ready" || lost.state.stale) return notice(lost);
  const counts = {
    won: avalonDealsCount(won.state.value, "won").n,
    lost: avalonDealsCount(lost.state.value, "lost").n,
  };
  if (counts.won + counts.lost === 0) return null;
  return (
    <ListSection title={block.title ?? kit.m(AVALON_SPACE_COPY.closedDeals)}>
      <View className="flex-row flex-wrap gap-3 px-4 py-3">
        {(["won", "lost"] as const).map((state) => (
          <Chip
            key={state}
            label={`${kit.m(state === "won" ? AVALON_SPACE_COPY.won : AVALON_SPACE_COPY.lost)} · ${counts[state]}`}
            selected={shown === state && counts[state] > 0}
            disabled={counts[state] === 0}
            onPress={() => setShown(shown === state ? null : state)}
          />
        ))}
      </View>
      {shown === null || counts[shown] === 0 ? null : (
        <ClosedPage key={shown} kit={kit} state={shown} offset={0} />
      )}
    </ListSection>
  );
}

function ClosedPage(props: {
  readonly kit: AvalonSpaceKit;
  readonly state: Closed;
  readonly offset: number;
}) {
  const { kit, state, offset } = props;
  const [more, setMore] = useState(false);
  const read = useSpaceDeals(kit, state, offset);
  const { names } = useAvalonWorkDirectory(kit.target, true);
  if (read.state._tag !== "ready" || read.state.stale)
    return <ReadNotice read={read} kit={kit} title={kit.m(AVALON_SPACE_COPY.closedFailed)} />;
  const result = read.state.value;
  const now = new Date(kit.now);
  // A host older than paging returns its first batch regardless of offset.
  const legacy = result.deals.length > CLOSED_PAGE;
  const rows = legacy ? result.deals.slice(offset, offset + CLOSED_PAGE) : result.deals;
  const hasMore = legacy ? result.deals.length > offset + CLOSED_PAGE : result.more > 0;
  return (
    <>
      {rows.map((deal) => (
        <AvalonDealRowButton
          key={deal.key}
          inset
          row={avalonDealRow(deal, names, now)}
          note={deal.lostReason === undefined ? null : AVALON_DEALS.lostWhy(deal.lostReason)}
          onPress={() => kit.open("deal", deal.key)}
        />
      ))}
      {!hasMore ? null : more ? (
        <ClosedPage kit={kit} state={state} offset={offset + CLOSED_PAGE} />
      ) : (
        <ListActionRow
          tone="accent"
          label={kit.m(AVALON_SPACE_COPY.showMore)}
          onPress={() => setMore(true)}
        />
      )}
    </>
  );
}
