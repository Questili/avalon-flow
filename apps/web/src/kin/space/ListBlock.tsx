import { KIN_SPACE_COPY, kinSpaceListView } from "@t3tools/client-runtime/kin/kinSpace";
import {
  kinSpaceCurrencyOf,
  kinSpaceFits,
  kinSpaceGroups,
  kinSpaceSourceRows,
  type KinSpaceBlock,
  type KinSpaceFigure,
  type KinSpaceListBlock,
  type KinSpaceRow,
} from "@t3tools/contracts";
import { useEffect, useRef, useState } from "react";

import { Button } from "../../components/ui/button";
import { BlockHeader } from "./BlockHeader";
import { reads, summaryOf, summarySumText, sumText, type Kit } from "./kit";
import { ListBoard } from "./ListBoard";
import { applySpaceRowsDelta, heldAfterPage, type Drawn } from "./listParts";
import { ListRows } from "./ListRows";
import { ListTable } from "./ListTable";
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
  readonly loading: boolean;
}

/** Records from one list, as rows, a table or a board, under one header. */
export function ListBlock(props: { readonly block: KinSpaceListBlock; readonly kit: Kit }) {
  const { block, kit } = props;
  const canRead = reads(kit, block.source.list);
  const { list, fields, rows, more } = kinSpaceListView(kit.view, block.source.list);
  const listView = kit.view.lists.find((one) => one.list === block.source.list);
  const serverSummary = summaryOf(kit, block.id);
  const summarySig =
    serverSummary === undefined
      ? ""
      : `${serverSummary.count}:${(serverSummary.groups ?? []).map((g) => `${g.value ?? ""}=${g.count}`).join(",")}`;
  const layout = block.layout;
  const hasRowsRpc = typeof kit.send.rows === "function";
  const canPageBoard = canRead && more > 0 && hasRowsRpc && layout === "board";
  const canPageList = canRead && more > 0 && hasRowsRpc && layout !== "board";
  const needsInitialFetch =
    (block.source.where?.length ?? 0) > 0 || block.source.sort !== undefined;
  const scopeKey = `${list}:${block.id}:${JSON.stringify(block.source)}:${kit.param ?? ""}`;
  const refreshKey = `${kit.view.rev}:${kit.view.seq ?? 0}:${kit.view.stamp ?? ""}:${list}:${more}:${rows.length}:${rows[0]?.key ?? ""}:${rows[0]?.rev ?? 0}:${summarySig}`;
  const [paged, setPaged] = useState<PagedState | null>(null);
  const loadedCountRef = useRef(SPACE_PAGE_SIZE);
  const loadingRef = useRef(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const syncedRef = useRef<{
    scopeKey: string;
    refreshKey: string;
    seq: number | undefined;
    stamp: string | undefined;
  } | null>(null);

  const loadMore = async (scope: string, cursor: string) => {
    if (!canPageList || loadingRef.current) return;
    loadingRef.current = true;
    setPaged((prev) =>
      prev !== null && prev.scopeKey === scope
        ? { ...prev, loading: true }
        : {
            scopeKey: scope,
            rows,
            total: serverSummary?.count ?? listView?.total ?? null,
            nextCursor: cursor,
            loading: true,
          },
    );
    const out = await kit.send.rows({
      part: block.id,
      ...(kit.param === undefined ? {} : { param: kit.param }),
      limit: SPACE_PAGE_SIZE,
      cursor,
    });
    loadingRef.current = false;
    if (!out.ok) {
      setPaged((prev) =>
        prev !== null && prev.scopeKey === scope ? { ...prev, loading: false } : prev,
      );
      return;
    }
    const synced = syncedRef.current;
    if (synced !== null && synced.scopeKey === scope)
      Object.assign(synced, heldAfterPage(synced, out.value));
    loadedCountRef.current = Math.max(
      SPACE_PAGE_SIZE,
      Math.min(out.value.total, loadedCountRef.current + out.value.rows.length),
    );
    setPaged((prev) => {
      const base = prev !== null && prev.scopeKey === scope ? prev.rows : rows;
      const seen = new Set(base.map((row) => row.key));
      const merged = [...base, ...out.value.rows.filter((row) => !seen.has(row.key))];
      return {
        scopeKey: scope,
        rows: merged,
        total: out.value.total,
        nextCursor: out.value.nextCursor,
        loading: false,
      };
    });
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes the currently loaded range from the host RPC when rows change without double-fetching page 1 on mount
  useEffect(() => {
    if (!canPageList) return;
    let cancelled = false;
    const prevSync = syncedRef.current;
    const scopeChanged = prevSync === null || prevSync.scopeKey !== scopeKey;
    if (scopeChanged) {
      loadingRef.current = false;
      loadedCountRef.current = SPACE_PAGE_SIZE;
      if (!needsInitialFetch) {
        // Page 1 is already present in kit.view.lists at kit.view.seq; no mount RPC needed.
        syncedRef.current = { scopeKey, refreshKey, seq: kit.view.seq, stamp: kit.view.stamp };
        return;
      }
    } else if (prevSync.refreshKey === refreshKey) {
      return;
    }
    const targetCount = loadedCountRef.current;
    const since = scopeChanged ? undefined : prevSync;
    const refreshInPlace = async () => {
      if (since?.seq !== undefined) {
        const out = await kit.send.rows({
          part: block.id,
          ...(kit.param === undefined ? {} : { param: kit.param }),
          window: targetCount,
          sinceSeq: since.seq,
          ...(since.stamp === undefined ? {} : { sinceStamp: since.stamp }),
        });
        if (cancelled || !out.ok) return;
        syncedRef.current = { scopeKey, refreshKey, seq: out.value.seq, stamp: out.value.stamp };
        const delta = out.value.delta;
        const base = paged !== null && paged.scopeKey === scopeKey ? paged.rows : rows;
        const nextRows =
          delta === undefined ? undefined : applySpaceRowsDelta(base, delta, targetCount);
        // A delta that leaves a different number of rows than the host holds is re-read whole.
        if (nextRows !== undefined && nextRows.length === Math.min(out.value.total, targetCount)) {
          loadedCountRef.current = Math.max(SPACE_PAGE_SIZE, nextRows.length);
          setPaged({
            scopeKey,
            rows: nextRows,
            total: out.value.total,
            nextCursor: out.value.nextCursor,
            loading: false,
          });
          return;
        }
        // The host sent the held rows again (anything else moved, or many changed).
        if (
          delta === undefined &&
          (out.value.rows.length >= targetCount || out.value.nextCursor === null)
        ) {
          loadedCountRef.current = Math.max(SPACE_PAGE_SIZE, out.value.rows.length);
          setPaged({
            scopeKey,
            rows: out.value.rows,
            total: out.value.total,
            nextCursor: out.value.nextCursor,
            loading: false,
          });
          return;
        }
      }
      const collected: Array<KinSpaceRow> = [];
      const seen = new Set<string>();
      let cursor: string | undefined;
      let total = 0;
      let nextCursor: string | null = null;
      let lastSeq: number | undefined;
      let lastStamp: string | undefined;
      let keepReading = true;
      while (keepReading) {
        const remaining = targetCount - collected.length;
        const limit = Math.max(SPACE_PAGE_SIZE, Math.min(remaining, 100));
        const out = await kit.send.rows({
          part: block.id,
          ...(kit.param === undefined ? {} : { param: kit.param }),
          limit,
          ...(cursor === undefined ? {} : { cursor }),
        });
        if (cancelled || !out.ok) return;
        total = out.value.total;
        nextCursor = out.value.nextCursor;
        lastSeq = lastSeq === undefined ? out.value.seq : Math.min(lastSeq, out.value.seq);
        lastStamp = lastStamp === undefined || lastStamp === out.value.stamp ? out.value.stamp : "";
        for (const row of out.value.rows) {
          if (!seen.has(row.key)) {
            seen.add(row.key);
            collected.push(row);
          }
        }
        cursor = nextCursor ?? undefined;
        keepReading = nextCursor !== null && collected.length < targetCount;
      }
      if (cancelled) return;
      syncedRef.current = { scopeKey, refreshKey, seq: lastSeq, stamp: lastStamp };
      loadedCountRef.current = Math.max(SPACE_PAGE_SIZE, collected.length);
      setPaged({
        scopeKey,
        rows: collected,
        total,
        nextCursor,
        loading: false,
      });
    };
    void refreshInPlace();
    return () => {
      cancelled = true;
    };
  }, [
    canPageList,
    scopeKey,
    refreshKey,
    needsInitialFetch,
    kit.view.seq,
    kit.send,
    block.id,
    kit.param,
    kit.view.stamp,
    rows,
    paged,
    loadedCountRef,
    syncedRef,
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
        <SpaceNote>{kit.m(KIN_SPACE_COPY.notYours)}</SpaceNote>
      </section>
    );
  const context = { me: kit.view.me, now: kit.now, param: kit.param, zone: kit.view.zone };
  const kept =
    activePaged !== null && activePaged.rows.length > 0
      ? activePaged.rows
      : kinSpaceSourceRows(block.source, fields, rows, context);
  const totalCount = serverSummary?.count ?? activePaged?.total ?? kept.length;
  const groupBy =
    layout === "board" ? (block.groupBy ?? fields.find(kinSpaceFits.group)?.name) : block.groupBy;
  const groups = kinSpaceGroups(block.source, fields, kept, groupBy, context);
  const currency =
    serverSummary?.currency !== undefined
      ? serverSummary.currency
      : block.total === undefined
        ? null
        : kinSpaceCurrencyOf({ op: "sum", field: block.total }, kept);
  const totalText =
    block.total === undefined
      ? null
      : serverSummary !== undefined
        ? summarySumText(kit, serverSummary.sums, {
            count: serverSummary.count,
            ...(serverSummary.unseen === true ? { unseen: true } : {}),
            zeroIn: currency,
          })
        : sumText(kit, block.total, kept);
  const groupSummaryByValue =
    serverSummary?.groups === undefined
      ? undefined
      : new Map(serverSummary.groups.map((one) => [one.value, one] as const));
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
  return (
    <section
      className="group/block flex min-w-0 flex-col gap-3"
      data-kin-block={block.id}
      data-kin-layout={layout}
    >
      <BlockHeader
        block={block}
        kit={kit}
        count={totalCount}
        total={totalShownAbove(kit, block) ? null : totalText}
      />
      {totalCount === 0 && kept.length === 0 ? (
        <SpaceNote>{kit.m(KIN_SPACE_COPY.nothing)}</SpaceNote>
      ) : layout === "board" ? (
        <ListBoard {...drawn} />
      ) : layout === "table" ? (
        <ListTable {...drawn} />
      ) : layout === "calendar" ? (
        <SpaceNote>{kit.m(KIN_SPACE_COPY.notHere)}</SpaceNote>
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
