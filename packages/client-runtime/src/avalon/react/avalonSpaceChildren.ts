import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  AvalonOrgId,
  AvalonRecordKey,
  AvalonSpaceChildRowsResult,
  AvalonSpaceRow,
  AvalonSpaceValues,
} from "@t3tools/contracts";
import { useLayoutEffect, useRef, useState } from "react";

import { avalonListSend } from "../avalonLists.ts";
import { runAvalonCommand } from "../avalonRunCommand.ts";
import { AVALON_SPACE_COPY } from "../avalonSpace.ts";
import { AVALON_UI_COPY } from "../avalonUiRuntime.ts";
import {
  AVALON_SPACE_CHILD_PAGE,
  avalonSpaceChildHasMore,
  avalonSpaceChildPage,
  avalonSpaceChildReloadLimit,
  avalonSpaceChildStart,
  avalonSpaceChildWrites,
  avalonSpaceDraftValues,
  type AvalonSpaceChildState,
  type AvalonSpaceChildTable,
} from "../avalonSpaceChildren.ts";
import type { AvalonHookApp } from "./avalonHookApp.ts";

export interface AvalonSpaceChildTarget {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly space: string;
  readonly parentKey: AvalonRecordKey;
}

/** Why the last change didn't land; `changed` offers Reload, since the row moved under it. */
export interface AvalonSpaceChildProblem {
  readonly text: string;
  readonly changed: boolean;
}

/**
 * One opened record's child table: its pages, and the rows a reader may add, change or take off.
 * Mount per host, org, viewer, record and table. A host without `childId` keeps it read-only.
 */
export function useAvalonSpaceChildTable<R, E>(
  app: AvalonHookApp<R, E>,
  target: AvalonSpaceChildTarget,
  table: AvalonSpaceChildTable,
  m: (copy: string) => string,
) {
  const { avalonClient, registry } = app;
  const { environmentId, orgId, space, parentKey } = target;
  const childId = table.childId;
  const canRead = useAtomValue(avalonClient.spaceChildRows.permissionAtom(environmentId));
  const canWrite = useAtomValue(avalonClient.spaceChildMutate.permissionAtom(environmentId));
  const [pages, setPages] = useState<{
    table: AvalonSpaceChildTable;
    state: AvalonSpaceChildState;
  } | null>(null);
  const state = pages?.table === table ? pages.state : avalonSpaceChildStart(table);
  const [loading, setLoading] = useState<AvalonSpaceChildTable | null>(null);
  /** "add", or the key of the row being changed. */
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<AvalonSpaceChildProblem | null>(null);
  const sending = useRef(false);
  const generation = useRef(0);
  const paging = useRef(false);
  const draft = useRef<{ values: AvalonSpaceValues; id: string } | null>(null);
  const online = () => app.avalonHostConnected(environmentId);
  const base = childId === undefined ? null : { orgId, space, parentKey, childId };

  const fetchPage = (cursor: string | undefined, limit: number) =>
    base === null
      ? Promise.resolve(null)
      : avalonListSend<AvalonSpaceChildRowsResult>({
          online,
          send: () =>
            runAvalonCommand(registry, avalonClient.spaceChildRows, {
              environmentId,
              input: { ...base, limit, ...(cursor === undefined ? {} : { cursor }) },
            }),
        });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a streamed page supersedes local pagination and any outstanding reads, before paint
  useLayoutEffect(() => {
    paging.current = false;
    const request = ++generation.current;
    if (
      childId !== undefined &&
      canRead &&
      (table.nextCursor === undefined || !table.can || !table.editableFields)
    ) {
      void runAvalonCommand(registry, avalonClient.spaceChildRows, {
        environmentId,
        input: { orgId, space, parentKey, childId, limit: AVALON_SPACE_CHILD_PAGE },
      }).then((result) => {
        if (generation.current === request && result._tag === "Success")
          setPages({ table, state: avalonSpaceChildStart({ ...table, ...result.value }) });
      });
    }
    return () => {
      generation.current++;
    };
  }, [registry, avalonClient, environmentId, orgId, space, parentKey, childId, canRead, table]);

  async function guarded(
    key: string,
    work: () => Promise<AvalonSpaceChildProblem | null>,
  ): Promise<AvalonSpaceChildProblem | null> {
    if (sending.current) return { text: m(AVALON_UI_COPY.loading), changed: false };
    sending.current = true;
    generation.current++;
    paging.current = false;
    setLoading(null);
    setBusy(key);
    setProblem(null);
    try {
      return await work();
    } finally {
      sending.current = false;
      setBusy(null);
    }
  }

  const failed = (problem: AvalonSpaceChildProblem) => {
    setProblem(problem);
    return problem;
  };

  /** Each change answers null once the host took it, or why it didn't. */
  const reload = () =>
    guarded("reload", async () => {
      const request = generation.current;
      const result = await fetchPage(undefined, avalonSpaceChildReloadLimit(state));
      if (request !== generation.current) return null;
      if (result === null || result.ok) {
        if (result?.ok)
          setPages({ table, state: avalonSpaceChildStart({ ...table, ...result.value }) });
        return null;
      }
      return failed({ text: m(AVALON_SPACE_COPY.rowsFailed), changed: false });
    });

  const loadMore = async () => {
    if (
      paging.current ||
      sending.current ||
      !canRead ||
      !avalonSpaceChildHasMore(state) ||
      typeof state.nextCursor !== "string"
    )
      return;
    const request = ++generation.current;
    paging.current = true;
    setLoading(table);
    setProblem(null);
    const result = await fetchPage(state.nextCursor, AVALON_SPACE_CHILD_PAGE);
    if (request !== generation.current) return;
    paging.current = false;
    setLoading(null);
    if (result === null) return;
    if (!result.ok) return setProblem({ text: m(AVALON_SPACE_COPY.rowsFailed), changed: false });
    setPages({ table, state: avalonSpaceChildPage(state, result.value, true) });
  };

  const mutate = (
    key: string,
    change:
      | { readonly op: "add"; readonly fields: AvalonSpaceValues }
      | { readonly op: "edit"; readonly row: AvalonSpaceRow; readonly fields: AvalonSpaceValues }
      | { readonly op: "remove"; readonly row: AvalonSpaceRow },
  ) =>
    guarded(key, async () => {
      if (base === null) return failed({ text: m(AVALON_SPACE_COPY.notHere), changed: false });
      // Both editors replace the draft object on edit or discard, but keep it across retries.
      if (change.op === "add" && draft.current?.values !== change.fields)
        draft.current = { values: change.fields, id: app.newId() };
      const clientRequestId = change.op === "add" ? draft.current!.id : app.newId();
      const input =
        change.op === "add"
          ? {
              ...base,
              clientRequestId,
              op: "add" as const,
              fields: avalonSpaceDraftValues(change.fields),
            }
          : change.op === "edit"
            ? {
                ...base,
                clientRequestId,
                op: "edit" as const,
                childKey: change.row.key,
                rev: change.row.rev,
                fields: change.fields,
              }
            : {
                ...base,
                clientRequestId,
                op: "remove" as const,
                childKey: change.row.key,
                rev: change.row.rev,
              };
      const result = await avalonListSend({
        online,
        send: () =>
          runAvalonCommand(registry, avalonClient.spaceChildMutate, { environmentId, input }),
      });
      if (!result.ok)
        return failed(
          result.changed
            ? { text: m(AVALON_SPACE_COPY.rowChanged), changed: true }
            : { text: result.problem, changed: false },
        );
      // The host's own read of the rows, so computed columns and the new revision show.
      if (change.op === "add") draft.current = null;
      const request = ++generation.current;
      const fresh = await fetchPage(undefined, avalonSpaceChildReloadLimit(state));
      if (request !== generation.current) return null;
      if (fresh?.ok) setPages({ table, state: avalonSpaceChildPage(state, fresh.value, false) });
      else if (change.op !== "add")
        setPages({
          table,
          state: {
            ...state,
            total: change.op === "remove" ? Math.max(0, state.total - 1) : state.total,
            rows:
              change.op === "remove"
                ? state.rows.filter((row) => row.key !== change.row.key)
                : state.rows.map((row) =>
                    row.key === change.row.key
                      ? {
                          ...row,
                          rev: result.value.rev,
                          values: { ...row.values, ...change.fields },
                        }
                      : row,
                  ),
          },
        });
      return null;
    });

  const writes = canRead && canWrite && base !== null && avalonSpaceChildWrites(state);
  return {
    state,
    hasMore: canRead && avalonSpaceChildHasMore(state),
    loading: loading === table,
    busy,
    problem,
    can: {
      add: writes && state.can?.add === true,
      edit: writes && state.can?.edit === true,
      remove: writes && state.can?.remove === true,
    },
    loadMore,
    reload,
    add: (values: AvalonSpaceValues) => mutate("add", { op: "add", fields: values }),
    edit: (row: AvalonSpaceRow, fields: AvalonSpaceValues) =>
      mutate(row.key, { op: "edit", row, fields }),
    remove: (row: AvalonSpaceRow) => mutate(row.key, { op: "remove", row }),
    dismiss: () => setProblem(null),
  };
}

export type AvalonSpaceChildTableState = ReturnType<typeof useAvalonSpaceChildTable>;
