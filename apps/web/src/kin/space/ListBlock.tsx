import {
  KIN_SPACE_COPY,
  kinSpaceListView,
  kinSpaceBlockTitle,
} from "@t3tools/client-runtime/kin/kinSpace";
import {
  kinSpaceFocusFor,
  kinSpacePickedViewValid,
  kinSpaceSavedLayoutKey,
  kinSpaceShownLayout,
  kinSpaceSummaryMatchesPage,
  type KinSpacePickedView,
} from "@t3tools/client-runtime/kin/kinSpaceBlocks";
import { useSpaceFocus } from "@t3tools/client-runtime/kin/react/kinSpaceFocus";
import { kinSpaceRowOpen } from "@t3tools/client-runtime/kin/kinSpaceRowOpen";
import {
  kinSpaceCurrencyOf,
  kinSpaceFits,
  kinSpaceGroups,
  kinSpaceSourceRows,
  type KinSpaceBlock,
  type KinSpaceFigure,
  type KinSpaceListBlock,
  type KinSpaceRow,
  type KinSpaceRowsResult,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { Button } from "../../components/ui/button";
import { kinRecordPlace } from "../kinPlaces";
import { useKinOpensClients, useKinOwnerLevel, useKinPlaceReach } from "../useKinOwnerLevel";
import { useKinSectionOn } from "../useKinShell";
import { BlockHeader, readerViews } from "./BlockHeader";
import { reads, summaryOf, summarySumText, sumText, type Kit } from "./kit";
import { useUnreadWords } from "./UnreadNote";
import { ListBoard } from "./ListBoard";
import { ListCalendar } from "./ListCalendar";
import { applySpaceRowsDelta, type Drawn } from "./listParts";
import { ListRows } from "./ListRows";
import { ListTable } from "./ListTable";
import { ListTaskRows, taskShape } from "./ListTaskRows";
import { ListTools } from "./ListTools";
import { SpaceNote } from "./surfaces";

const SPACE_PAGE_SIZE = 50;

const figuresIn = (blocks: ReadonlyArray<KinSpaceBlock>): ReadonlyArray<KinSpaceFigure> => {
  const out: Array<KinSpaceFigure> = [];
  const stack: Array<KinSpaceBlock> = [];
  for (let i = blocks.length - 1; i >= 0; i -= 1) stack.push(blocks[i]!);
  while (stack.length > 0) {
    const one = stack.pop()!;
    if (one.hidden === true) continue;
    if (one.type === "figure") out.push(one);
    else if (one.type === "container") {
      for (let i = one.blocks.length - 1; i >= 0; i -= 1) stack.push(one.blocks[i]!);
    }
  }
  return out;
};

/** Whether a figure on this block's page already sums what its total would say. */
function totalShownAbove(kit: Kit, block: KinSpaceListBlock) {
  const holds = (blocks: ReadonlyArray<KinSpaceBlock>): boolean => {
    const stack: Array<KinSpaceBlock> = [];
    for (let i = blocks.length - 1; i >= 0; i -= 1) stack.push(blocks[i]!);
    while (stack.length > 0) {
      const one = stack.pop()!;
      if (one.id === block.id) return true;
      if (one.type === "container") {
        for (let i = one.blocks.length - 1; i >= 0; i -= 1) stack.push(one.blocks[i]!);
      }
    }
    return false;
  };
  const page = kit.view.body.pages.find((one) => holds(one.blocks));
  const filter = JSON.stringify(block.source.where ?? []);
  return figuresIn(page?.blocks ?? []).some(
    (figure) =>
      figure.agg.op === "sum" &&
      figure.agg.field === block.total &&
      figure.source.list === block.source.list &&
      JSON.stringify(figure.source.where ?? []) === filter,
  );
}

interface PagedState {
  readonly scopeKey: string;
  readonly rows: ReadonlyArray<KinSpaceRow>;
  readonly total: number | null;
  readonly nextCursor: string | null;
  readonly seq: number | undefined;
  readonly stamp: string | undefined;
  readonly loading: boolean;
}

/** Records from one list, as rows, a table or a board, under one header. */
export function ListBlock(props: { readonly block: KinSpaceListBlock; readonly kit: Kit }) {
  const { block, kit } = props;
  const canRead = reads(kit, block.source.list);
  const unread = useUnreadWords(kit, block.source.list);
  const { list, fields, rows, more } = kinSpaceListView(kit.view, block.source.list);
  const listView = kit.view.lists.find((one) => one.list === block.source.list);
  const serverSummary = summaryOf(kit, block.id);
  const summarySig =
    serverSummary === undefined
      ? ""
      : `${serverSummary.count}:${(serverSummary.groups ?? []).map((g) => `${g.value ?? ""}=${g.count}`).join(",")}`;
  const layout = block.layout;
  const views = readerViews(block, fields);
  // The reader's own view, held only here: browsing writes nothing, and a new saved layout wins.
  const [picked, setPicked] = useState<KinSpacePickedView | null>(null);
  if (picked !== null && !kinSpacePickedViewValid(picked, block, views)) setPicked(null);
  const shown = kinSpaceShownLayout(picked, block, views);
  // A board pages by lane only as saved, where the host groups it; any other view pages flat.
  const savedBoard = layout === "board" && shown === "board";
  const hasRowsRpc = typeof kit.send.rows === "function";
  const canPageBoard = canRead && more > 0 && hasRowsRpc && savedBoard;
  const canPageList = canRead && more > 0 && hasRowsRpc && !savedBoard;
  const focus = useSpaceFocus();
  // The host narrows this list to the reader's Mine, search or filter; only its own pages say so.
  const focused = JSON.stringify(kinSpaceFocusFor(focus?.focus, block.source.list)) ?? "";
  const needsInitialFetch =
    (block.source.where?.length ?? 0) > 0 || block.source.sort !== undefined || focused !== "";
  // A list narrowed to someone's deals is read again from the top, never mixed with everyone's.
  const narrowedTo = kit.owner !== null ? JSON.stringify(kit.owner) : "";
  const scopeKey = `${list}:${block.id}:${JSON.stringify(block.source)}:${kit.param ?? ""}:${narrowedTo}:${focused}`;
  const refreshKey = `${kit.view.rev}:${kit.view.seq ?? 0}:${kit.view.stamp ?? ""}:${list}:${more}:${rows.length}:${rows[0]?.key ?? ""}:${rows[0]?.rev ?? 0}:${summarySig}`;
  const [paged, setPaged] = useState<PagedState | null>(null);
  // Bumped when a page answer can't be shown, so the held range is read again.
  const [resync, setResync] = useState(0);
  const syncKey = `${refreshKey}#${resync}`;
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const navigate = useNavigate();
  const { environmentId, orgId } = kit.target;
  const ownerLevel = useKinOwnerLevel(environmentId);
  const places = useKinPlaceReach(environmentId);
  const reach = {
    clients: useKinOpensClients(environmentId),
    money: ownerLevel || places?.money === true,
    deals: useKinSectionOn(environmentId, "deals"),
  };
  const opener = (row: KinSpaceRow) => {
    const to = kinSpaceRowOpen(block, row.key, reach);
    if (to === null) return undefined;
    if (to._tag === "page") return () => kit.open(to.page, to.key);
    // Pushed over the Space, so the record's close (or Back) returns to it.
    return () =>
      void navigate({
        ...kinRecordPlace({ kind: to.kind === "deal" ? "task" : to.kind, key: to.key }),
        params: { environmentId, orgId },
        state: { kinRecordPushed: true },
      });
  };
  const loadedCountRef = useRef(SPACE_PAGE_SIZE);
  // The rows `paged` holds, beside it, so a refresh can check a delta before drawing it.
  const heldRef = useRef<{ scopeKey: string; rows: ReadonlyArray<KinSpaceRow> } | null>(null);
  // What the held rows were read at; a page answer older than this, or read under another
  // stamp, is never shown.
  const syncedRef = useRef<{
    scopeKey: string;
    seq: number | undefined;
    stamp: string | undefined;
  } | null>(null);
  // The latest refresh started: the latest one wins, and a page that crossed it isn't shown.
  const runRef = useRef<{ scopeKey: string; key: string; run: number; busy: boolean } | null>(null);
  const moreRef = useRef<{ busy: boolean; wanted: boolean; resyncAfter: boolean }>({
    busy: false,
    wanted: false,
    resyncAfter: false,
  });

  const put = (next: PagedState) => {
    heldRef.current = { scopeKey: next.scopeKey, rows: next.rows };
    setPaged(next);
  };
  const settleLoading = (scope: string) =>
    setPaged((prev) =>
      prev !== null && prev.scopeKey === scope ? { ...prev, loading: false } : prev,
    );

  const loadMore = async (scope: string, cursor: string) => {
    if (!canPageList || moreRef.current.busy) return;
    const started = runRef.current;
    if (started?.busy === true) {
      moreRef.current.wanted = true;
      return;
    }
    moreRef.current.busy = true;
    setPaged((prev) =>
      prev !== null && prev.scopeKey === scope
        ? { ...prev, loading: true }
        : {
            scopeKey: scope,
            rows,
            total: serverSummary?.count ?? listView?.total ?? null,
            nextCursor: cursor,
            seq: kit.view.seq,
            stamp: kit.view.stamp,
            loading: true,
          },
    );
    const out = await kit.send.rows({
      part: block.id,
      ...(kit.param === undefined ? {} : { param: kit.param }),
      limit: SPACE_PAGE_SIZE,
      cursor,
    });
    moreRef.current.busy = false;
    if (!out.ok) {
      settleLoading(scope);
      return;
    }
    const synced = syncedRef.current;
    const now = runRef.current;
    if (
      now?.run !== started?.run ||
      synced === null ||
      synced.scopeKey !== scope ||
      (synced.seq !== undefined && out.value.seq < synced.seq) ||
      out.value.stamp !== synced.stamp
    ) {
      // Older than the rows held, read under other rules, or crossed by a refresh: read the
      // whole held range again, this page included, rather than show it.
      loadedCountRef.current = Math.max(
        loadedCountRef.current,
        (Number(cursor.slice(2)) || 0) + SPACE_PAGE_SIZE,
      );
      settleLoading(scope);
      if (now?.busy === true) moreRef.current.resyncAfter = true;
      else setResync((n) => n + 1);
      return;
    }
    const base = heldRef.current?.scopeKey === scope ? heldRef.current.rows : rows;
    const seen = new Set(base.map((row) => row.key));
    const merged = [...base, ...out.value.rows.filter((row) => !seen.has(row.key))];
    loadedCountRef.current = Math.max(SPACE_PAGE_SIZE, Math.min(out.value.total, merged.length));
    put({
      scopeKey: scope,
      rows: merged,
      total: out.value.total,
      nextCursor: out.value.nextCursor,
      seq: out.value.seq,
      stamp: out.value.stamp,
      loading: false,
    });
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes the currently loaded range from the host RPC when rows change without double-fetching page 1 on mount
  useEffect(() => {
    if (!canPageList) return;
    const prevRun = runRef.current;
    const scopeChanged = prevRun === null || prevRun.scopeKey !== scopeKey;
    if (!scopeChanged && prevRun.key === syncKey) return;
    const run = (prevRun?.run ?? 0) + 1;
    if (scopeChanged) {
      loadedCountRef.current = SPACE_PAGE_SIZE;
      heldRef.current = null;
      moreRef.current = { busy: false, wanted: false, resyncAfter: false };
      if (!needsInitialFetch) {
        // Page 1 is already present in kit.view.lists at kit.view.seq; no mount RPC needed.
        runRef.current = { scopeKey, key: syncKey, run, busy: false };
        syncedRef.current = { scopeKey, seq: kit.view.seq, stamp: kit.view.stamp };
        return;
      }
    }
    runRef.current = { scopeKey, key: syncKey, run, busy: true };
    const current = () => runRef.current?.run === run;
    const targetCount = loadedCountRef.current;
    const since = scopeChanged ? undefined : syncedRef.current;
    const done = (nextCursor: string | null) => {
      if (!current()) return;
      runRef.current = { scopeKey, key: syncKey, run, busy: false };
      const after = moreRef.current;
      moreRef.current = { busy: after.busy, wanted: false, resyncAfter: false };
      if (after.resyncAfter) setResync((n) => n + 1);
      else if (after.wanted && nextCursor !== null) void loadMore(scopeKey, nextCursor);
    };
    const show = (next: PagedState, seq: number | undefined, stamp: string | undefined) => {
      syncedRef.current = { scopeKey, seq, stamp };
      loadedCountRef.current = Math.max(SPACE_PAGE_SIZE, next.rows.length);
      put(next);
    };
    const refreshInPlace = async () => {
      const collected: Array<KinSpaceRow> = [];
      const seen = new Set<string>();
      const keep = (some: ReadonlyArray<KinSpaceRow>) => {
        for (const row of some) {
          if (!seen.has(row.key)) {
            seen.add(row.key);
            collected.push(row);
          }
        }
      };
      let cursor: string | undefined;
      let total = 0;
      let nextCursor: string | null = null;
      let lastSeq: number | undefined;
      let lastStamp: string | undefined;
      let keepReading = true;
      const read = (out: KinSpaceRowsResult) => {
        total = out.total;
        nextCursor = out.nextCursor;
        lastSeq = lastSeq === undefined ? out.seq : Math.min(lastSeq, out.seq);
        lastStamp = lastStamp === undefined || lastStamp === out.stamp ? out.stamp : "";
        keep(out.rows);
        cursor = nextCursor ?? undefined;
        return nextCursor !== null && collected.length < targetCount;
      };
      if (since?.seq !== undefined) {
        const out = await kit.send.rows({
          part: block.id,
          ...(kit.param === undefined ? {} : { param: kit.param }),
          window: targetCount,
          sinceSeq: since.seq,
          ...(since.stamp === undefined ? {} : { sinceStamp: since.stamp }),
        });
        if (!current()) return;
        if (!out.ok) return done(null);
        const delta = out.value.delta;
        if (delta !== undefined) {
          const base = heldRef.current?.scopeKey === scopeKey ? heldRef.current.rows : rows;
          const nextRows = applySpaceRowsDelta(base, delta, targetCount);
          // A delta that leaves a different number of rows than the host holds is re-read whole.
          if (nextRows.length === Math.min(out.value.total, targetCount)) {
            show(
              {
                scopeKey,
                rows: nextRows,
                total: out.value.total,
                nextCursor: out.value.nextCursor,
                seq: out.value.seq,
                stamp: out.value.stamp,
                loading: false,
              },
              out.value.seq,
              out.value.stamp,
            );
            return done(out.value.nextCursor);
          }
        } else {
          // The host sends the held rows again a page at a time; the rest follow its cursor.
          keepReading = read(out.value);
        }
      }
      while (keepReading) {
        const remaining = targetCount - collected.length;
        const limit = Math.max(SPACE_PAGE_SIZE, Math.min(remaining, 100));
        const out = await kit.send.rows({
          part: block.id,
          ...(kit.param === undefined ? {} : { param: kit.param }),
          limit,
          ...(cursor === undefined ? {} : { cursor }),
        });
        if (!current()) return;
        if (!out.ok) return done(null);
        keepReading = read(out.value);
      }
      show(
        {
          scopeKey,
          rows: collected,
          total,
          nextCursor,
          seq: lastSeq,
          stamp: lastStamp,
          loading: false,
        },
        lastSeq,
        lastStamp,
      );
      done(nextCursor);
    };
    void refreshInPlace();
  }, [
    canPageList,
    scopeKey,
    syncKey,
    needsInitialFetch,
    kit.view.seq,
    kit.send,
    block.id,
    kit.param,
    kit.view.stamp,
    rows,
    loadMore,
    put,
    loadedCountRef,
    syncedRef,
    heldRef,
    runRef,
    moreRef,
  ]);

  const activePaged = canPageList && paged !== null && paged.scopeKey === scopeKey ? paged : null;
  const nextCursor =
    activePaged !== null
      ? activePaged.nextCursor
      : canPageList && !needsInitialFetch
        ? (listView?.nextCursor ?? null)
        : null;
  const loadingMore = activePaged?.loading ?? false;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to IntersectionObserver to load the next page as the user scrolls
  useEffect(() => {
    if (!canPageList || nextCursor === null || loadingMore) return;
    const node = sentinelRef.current;
    if (node === null || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void loadMore(scopeKey, nextCursor);
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [canPageList, nextCursor, loadingMore, scopeKey, loadMore, sentinelRef]);

  if (!canRead)
    return (
      <section
        className="group/block flex flex-col gap-3"
        data-kin-block={block.id}
        data-kin-unread
      >
        <BlockHeader block={block} kit={kit} />
        <SpaceNote>{unread}</SpaceNote>
      </section>
    );
  const context = { me: kit.view.me, now: kit.now, param: kit.param, zone: kit.view.zone };
  const kept =
    activePaged !== null
      ? activePaged.rows
      : kinSpaceSourceRows(block.source, fields, rows, context);
  const summary =
    activePaged === null ||
    kinSpaceSummaryMatchesPage({
      summaryCount: serverSummary?.count,
      viewSeq: kit.view.seq,
      viewStamp: kit.view.stamp,
      pageTotal: activePaged.total,
      pageSeq: activePaged.seq,
      pageStamp: activePaged.stamp,
    })
      ? serverSummary
      : undefined;
  const totalCount = summary?.count ?? activePaged?.total ?? kept.length;
  const groupBy =
    shown === "board" ? (block.groupBy ?? fields.find(kinSpaceFits.group)?.name) : block.groupBy;
  // A calendar files the rows by day itself.
  const groups =
    shown === "calendar"
      ? [{ value: null, rows: kept }]
      : kinSpaceGroups(block.source, fields, kept, groupBy, context);
  const currency =
    summary?.currency !== undefined
      ? summary.currency
      : block.total === undefined
        ? null
        : kinSpaceCurrencyOf({ op: "sum", field: block.total }, kept);
  const totalText =
    block.total === undefined
      ? null
      : summary !== undefined
        ? summarySumText(kit, summary.sums, {
            count: summary.count,
            ...(summary.unseen === true ? { unseen: true } : {}),
            zeroIn: currency,
          })
        : sumText(kit, block.total, kept);
  // The host counts groups as the block is saved; a view grouped otherwise counts its own rows.
  const groupSummaryByValue =
    summary?.groups === undefined || groupBy !== block.groupBy || shown === "calendar"
      ? undefined
      : new Map(summary.groups.map((one) => [one.value, one] as const));
  const drawn: Drawn = {
    block: groupBy === block.groupBy ? block : ({ ...block, groupBy } as KinSpaceListBlock),
    kit,
    list,
    fields,
    groups,
    sum: (some) => sumText(kit, block.total, some, currency),
    totalText,
    paging: canPageBoard,
    refreshKey,
    complete: nextCursor === null && (activePaged !== null || more === 0),
    opener,
    ...(groupSummaryByValue === undefined
      ? {}
      : {
          groupCount: (value: string | null) => groupSummaryByValue.get(value)?.count,
          groupSum: (value: string | null) => {
            const one = groupSummaryByValue.get(value);
            if (one === undefined) return undefined;
            return summarySumText(kit, one.sums, {
              count: one.count,
              ...(one.unseen === true ? { unseen: true } : {}),
              zeroIn: currency,
            });
          },
        }),
  };
  const tasks = shown === "rows" ? taskShape(drawn) : null;
  const compact = kit.listTools;
  const total = totalShownAbove(kit, block) ? null : totalText;
  const controls = (
    <ListTools
      block={block}
      kit={kit}
      focus={focus}
      view={{
        views,
        shown,
        pick: (view) => setPicked({ blockId: block.id, view, over: kinSpaceSavedLayoutKey(block) }),
      }}
    />
  );
  return (
    <section
      className="group/block @container/block flex min-w-0 flex-col gap-3"
      data-kin-block={block.id}
      data-kin-layout={shown}
    >
      {compact?.host
        ? createPortal(
            <div className="flex min-w-0 flex-col gap-2">
              {!compact.single && (
                <span className="truncate text-sm font-medium">{kinSpaceBlockTitle(block)}</span>
              )}
              {controls}
            </div>,
            compact.host,
          )
        : null}
      {compact?.single && !total ? (
        <h2 className="sr-only">{kinSpaceBlockTitle(block)}</h2>
      ) : (
        <BlockHeader
          block={block}
          kit={kit}
          count={totalCount}
          total={total}
          tools={compact ? null : controls}
        />
      )}
      {totalCount === 0 && kept.length === 0 ? (
        <SpaceNote>{kit.m(KIN_SPACE_COPY.nothing)}</SpaceNote>
      ) : shown === "board" ? (
        // A new choice of whose deals is other lanes: the board starts again, never keeps a page.
        <ListBoard key={scopeKey} {...drawn} />
      ) : shown === "table" ? (
        <ListTable {...drawn} />
      ) : shown === "calendar" ? (
        <ListCalendar {...drawn} />
      ) : tasks !== null ? (
        <ListTaskRows {...drawn} shape={tasks} />
      ) : (
        <ListRows {...drawn} />
      )}
      {nextCursor === null ? null : (
        <div ref={sentinelRef} className="flex items-center justify-center pt-1">
          <Button
            size="xs"
            variant="outline"
            disabled={loadingMore}
            aria-busy={loadingMore}
            onClick={() => void loadMore(scopeKey, nextCursor)}
          >
            {kit.m(KIN_SPACE_COPY.showMore)}
          </Button>
        </div>
      )}
    </section>
  );
}
