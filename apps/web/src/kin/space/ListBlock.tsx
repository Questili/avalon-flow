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
import type { Drawn } from "./listParts";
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
  readonly key: string;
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
  const canPage = canRead && more > 0 && typeof kit.send.rows === "function";
  const resetKey = `${kit.view.rev}:${list}:${more}:${rows.length}:${rows[0]?.key ?? ""}:${rows[0]?.rev ?? 0}:${block.id}:${kit.param ?? ""}`;
  const [paged, setPaged] = useState<PagedState | null>(null);
  const loadingRef = useRef(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  const loadMore = async (key: string, cursor: string) => {
    if (!canPage || loadingRef.current) return;
    loadingRef.current = true;
    setPaged((prev) => (prev !== null && prev.key === key ? { ...prev, loading: true } : prev));
    const out = await kit.send.rows({
      part: block.id,
      ...(kit.param === undefined ? {} : { param: kit.param }),
      limit: SPACE_PAGE_SIZE,
      cursor,
    });
    loadingRef.current = false;
    if (!out.ok) {
      setPaged((prev) => (prev !== null && prev.key === key ? { ...prev, loading: false } : prev));
      return;
    }
    setPaged((prev) => {
      if (prev === null || prev.key !== key) return prev;
      const seen = new Set(prev.rows.map((row) => row.key));
      const merged = [...prev.rows, ...out.value.rows.filter((row) => !seen.has(row.key))];
      return {
        key,
        rows: merged,
        total: out.value.total,
        nextCursor: out.value.nextCursor,
        loading: false,
      };
    });
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads the first page from the host RPC when a list has more rows than the initial view window
  useEffect(() => {
    if (!canPage) return;
    let cancelled = false;
    loadingRef.current = false;
    void kit.send
      .rows({
        part: block.id,
        ...(kit.param === undefined ? {} : { param: kit.param }),
        limit: SPACE_PAGE_SIZE,
      })
      .then((out) => {
        if (cancelled || !out.ok) return;
        setPaged({
          key: resetKey,
          rows: out.value.rows,
          total: out.value.total,
          nextCursor: out.value.nextCursor,
          loading: false,
        });
      });
    return () => {
      cancelled = true;
    };
  }, [canPage, resetKey, kit.send, block.id, kit.param]);

  const activePaged = canPage && paged !== null && paged.key === resetKey ? paged : null;
  const nextCursor = activePaged?.nextCursor ?? null;
  const loadingMore = activePaged?.loading ?? false;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to IntersectionObserver to load the next page as the user scrolls
  useEffect(() => {
    if (!canPage || nextCursor === null || loadingMore) return;
    const node = sentinelRef.current;
    if (node === null || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void loadMore(resetKey, nextCursor);
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [canPage, nextCursor, loadingMore, resetKey, loadMore]);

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
  const context = { me: kit.view.me, now: kit.now, param: kit.param };
  const kept =
    activePaged !== null && activePaged.rows.length > 0
      ? activePaged.rows
      : kinSpaceSourceRows(block.source, fields, rows, context);
  const serverSummary = kit.param === undefined ? summaryOf(kit, block.id) : undefined;
  const totalCount = serverSummary?.count ?? activePaged?.total ?? kept.length;
  const layout = block.layout;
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
            onClick={() => void loadMore(resetKey, nextCursor)}
          >
            {kit.m(KIN_SPACE_COPY.showMore)}
          </Button>
        </div>
      )}
    </section>
  );
}
