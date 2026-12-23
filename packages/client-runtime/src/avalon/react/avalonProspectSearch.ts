import { avalonSchedule } from "./avalonWorkHooks.ts";
import {
  avalonProspectMatches,
  avalonSpaceCommandRow,
  type AvalonSpaceBlock,
  type AvalonSpaceContainer,
  avalonSpaceSourceRows,
  type AvalonSpaceRowsInput,
  type AvalonSpaceRowsResult,
  type AvalonSpaceView,
  type AvalonWorkPrincipal,
} from "@t3tools/contracts";
import { useEffect, useEffectEvent, useState } from "react";
import type { M } from "gt-i18n";
import { AVALON_MORE_FAILED } from "../avalonAnswers.ts";
import { AVALON_SPACE_COPY } from "../avalonSpace.ts";
import type { AvalonListOutcome } from "../avalonLists.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";

/** A row of two to four numbers, which `visibleParts` keeps whole: one strip of figures. */
export const avalonSpaceFigureRow = (block: AvalonSpaceContainer) =>
  block.direction === "row" &&
  block.blocks.length >= 2 &&
  block.blocks.length <= 4 &&
  block.blocks.every((child) => child.type === "figure");

export function visibleParts(blocks: readonly AvalonSpaceBlock[]) {
  const stack = [...blocks].reverse();
  const parts: AvalonSpaceBlock[] = [];
  while (stack.length) {
    const block = stack.pop();
    if (!block || block.hidden) continue;
    if (block.type === "container") {
      if (avalonSpaceCommandRow(block) || avalonSpaceFigureRow(block)) {
        parts.push(block);
        continue;
      }
      stack.push(...[...block.blocks].reverse());
    }
    if (block.type !== "container" || block.title) parts.push(block);
  }
  return parts;
}

type SearchKit = {
  readonly target: AvalonScreenTarget;
  readonly m: M;
  readonly owner: AvalonWorkPrincipal | null;
  readonly view: AvalonSpaceView;
  readonly now: number;
  readonly send: {
    rows(
      input: Omit<AvalonSpaceRowsInput, "orgId" | "space">,
    ): Promise<AvalonListOutcome<AvalonSpaceRowsResult>>;
  };
};

const DEAL_PAGE = 50;

export function useProspectMatches(kit: SearchKit, text: string) {
  const { view, owner, target } = kit;
  const list = view.lists.find((one) => one.list === "clients");
  const home = view.body.pages.find((page) => page.param === undefined);
  const block = visibleParts(home?.blocks ?? []).find(
    (one) => one.type === "list" && !one.hidden && one.source.list === "clients" && one.opens,
  );
  const part = block?.type === "list" ? block : undefined;
  const query = text.trim().toLowerCase().slice(0, 256);
  const scope = JSON.stringify([
    target.environmentId,
    target.orgId,
    view.me,
    view.space,
    view.rev,
    view.seq,
    view.stamp,
    owner,
    part?.id,
    query,
  ]);
  const [request, setRequest] = useState({ scope });
  const [dealLimit, setDealLimit] = useState(DEAL_PAGE);
  const [answer, setAnswer] = useState<{
    request: typeof request;
    page?: AvalonSpaceRowsResult | undefined;
    failure?: Extract<AvalonListOutcome<AvalonSpaceRowsResult>, { ok: false }>;
  }>();
  if (request.scope !== scope) {
    setRequest({ scope });
    setAnswer(undefined);
    setDealLimit(DEAL_PAGE);
  }
  const remote = !!query && !!part && !!list?.more;
  const held = answer?.request.scope === scope ? answer.page : undefined;
  const read = useEffectEvent(async (signal: AbortSignal, pending: typeof request) => {
    if (pending !== request || !part) return;
    const search = { part: part.id, prospectSearch: query };
    const out = await kit.send.rows({
      ...search,
      ...(held?.nextCursor ? { cursor: held.nextCursor } : {}),
    });
    if (signal.aborted) return;
    if (!out.ok) {
      setAnswer({ request, page: out.retry ? held : undefined, failure: out });
      return;
    }
    const page = out.value;
    // Search has its own authoritative first page. A newer host may be ahead of the live view;
    // offset pages can only be appended to the exact snapshot they were read against.
    if (held && (held.seq !== page.seq || held.stamp !== page.stamp)) {
      setAnswer(undefined);
      const fresh = await kit.send.rows(search);
      if (!signal.aborted)
        setAnswer(fresh.ok ? { request, page: fresh.value } : { request, failure: fresh });
      return;
    }
    setAnswer({ request, page: held ? { ...page, rows: [...held.rows, ...page.rows] } : page });
  });
  const waiting = remote && answer?.request !== request;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancel the pending search timer and host response when the query or authorized scope changes
  useEffect(() => {
    if (!waiting) return;
    const abort = new AbortController();
    const timer = avalonSchedule(() => {
      if (!abort.signal.aborted) void read(abort.signal, request);
    }, 180);
    return () => {
      timer();
      abort.abort();
    };
  }, [request, waiting]);
  const rows =
    !part || !list || !query
      ? []
      : remote
        ? (held?.rows ?? [])
        : avalonSpaceSourceRows(part.source, list.fields, list.rows, {
            me: view.me,
            zone: view.zone,
            now: kit.now,
          });
  const failure = remote && answer?.request === request ? answer.failure : undefined;
  const requestPage = () => setRequest({ scope });
  return {
    rows: rows.filter((row) => avalonProspectMatches(row, query)),
    openPage: part?.opens,
    dealLimit,
    moreDeals: () => setDealLimit(dealLimit + DEAL_PAGE),
    waiting,
    problem: failure?.retry
      ? kit.m(held ? AVALON_MORE_FAILED : AVALON_SPACE_COPY.loadFailed)
      : (failure?.problem ?? null),
    retry: failure?.retry ? requestPage : null,
    more: remote && held?.nextCursor && !failure && !waiting ? requestPage : null,
  };
}
