import { kinSchedule } from "./kinWorkHooks.ts";
import {
  kinProspectMatches,
  type KinSpaceBlock,
  kinSpaceSourceRows,
  type KinSpaceRowsInput,
  type KinSpaceRowsResult,
  type KinSpaceView,
  type KinWorkPrincipal,
} from "@t3tools/contracts";
import { useEffect, useEffectEvent, useState } from "react";
import type { KinListOutcome } from "../kinLists.ts";
import type { KinScreenTarget } from "../kinScreenReads.ts";

export function visibleParts(blocks: readonly KinSpaceBlock[]) {
  const stack = [...blocks].reverse();
  const parts: KinSpaceBlock[] = [];
  while (stack.length) {
    const block = stack.pop();
    if (!block || block.hidden) continue;
    if (block.type === "container") stack.push(...[...block.blocks].reverse());
    if (block.type !== "container" || block.title) parts.push(block);
  }
  return parts;
}

type SearchKit = {
  readonly target: KinScreenTarget;
  readonly owner: KinWorkPrincipal | null;
  readonly view: KinSpaceView;
  readonly now: number;
  readonly send: {
    rows(
      input: Omit<KinSpaceRowsInput, "orgId" | "space">,
    ): Promise<KinListOutcome<KinSpaceRowsResult>>;
  };
};

export function useProspectMatches(kit: SearchKit, text: string, loadFailed: string) {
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
  const [request, setRequest] = useState({ scope, pages: 1 });
  if (request.scope !== scope) setRequest({ scope, pages: 1 });
  const [answer, setAnswer] = useState<{
    request: typeof request;
    result: KinListOutcome<KinSpaceRowsResult>;
  }>();
  const remote = !!query && !!part && !!list?.more;
  const held =
    answer?.request.scope === scope && answer.result.ok ? answer.result.value : undefined;
  const read = useEffectEvent(async (signal: AbortSignal, pending: typeof request) => {
    if (pending !== request) return;
    if (!part) return;
    const out = await kit.send.rows({
      part: part.id,
      prospectSearch: query,
      ...(held?.nextCursor ? { cursor: held.nextCursor } : {}),
    });
    if (signal.aborted) return;
    if (!out.ok) return setAnswer({ request, result: out });
    const page = out.value;
    if ((view.seq !== undefined && page.seq !== view.seq) || (held && held.stamp !== page.stamp)) {
      setAnswer({ request, result: { ok: false, problem: loadFailed, changed: true } });
      return;
    }
    setAnswer({
      request,
      result: { ok: true, value: { ...page, rows: [...(held?.rows ?? []), ...page.rows] } },
    });
  });
  const waiting = remote && answer?.request !== request;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancel the pending search timer and host response when the query or authorized scope changes
  useEffect(() => {
    if (!waiting) return;
    const abort = new AbortController();
    const timer = kinSchedule(() => {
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
        : kinSpaceSourceRows(part.source, list.fields, list.rows, {
            me: view.me,
            zone: view.zone,
            now: kit.now,
          });
  return {
    rows: rows.filter((row) => kinProspectMatches(row, query)),
    openPage: part?.opens,
    waiting,
    problem:
      remote && answer?.request === request && !answer.result.ok ? answer.result.problem : null,
    retry: () => setRequest({ scope, pages: 1 }),
    more: remote && held?.nextCursor ? () => setRequest({ scope, pages: request.pages + 1 }) : null,
  };
}
