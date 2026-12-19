import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  KinOrgId,
  KinRecordKey,
  KinSpaceChildRowsResult,
  KinSpaceRow,
  KinSpaceValues,
} from "@t3tools/contracts";
import { useEffect, useRef, useState } from "react";

import { kinListSend } from "../kinLists.ts";
import { runKinCommand } from "../kinRunCommand.ts";
import { KIN_SPACE_COPY } from "../kinSpace.ts";
import { KIN_UI_COPY } from "../kinUiRuntime.ts";
import {
  KIN_SPACE_CHILD_PAGE,
  kinSpaceChildHasMore,
  kinSpaceChildPage,
  kinSpaceChildReloadLimit,
  kinSpaceChildStart,
  kinSpaceChildWrites,
  kinSpaceDraftValues,
  type KinSpaceChildState,
  type KinSpaceChildTable,
} from "../kinSpaceChildren.ts";
import type { KinHookApp } from "./kinHookApp.ts";

export interface KinSpaceChildTarget {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly space: string;
  readonly parentKey: KinRecordKey;
}

/** Why the last change didn't land; `changed` offers Reload, since the row moved under it. */
export interface KinSpaceChildProblem {
  readonly text: string;
  readonly changed: boolean;
}

/**
 * One opened record's child table: its pages, and the rows a reader may add, change or take off.
 * Mount per host, org, viewer, record and table. A host without `childId` keeps it read-only.
 */
export function useKinSpaceChildTable<R, E>(
  app: KinHookApp<R, E>,
  target: KinSpaceChildTarget,
  table: KinSpaceChildTable,
  m: (copy: string) => string,
) {
  const { kinClient, registry } = app;
  const { environmentId, orgId, space, parentKey } = target;
  const childId = table.childId;
  const canRead = useAtomValue(kinClient.spaceChildRows.permissionAtom(environmentId));
  const canWrite = useAtomValue(kinClient.spaceChildMutate.permissionAtom(environmentId));
  const [state, setState] = useState<KinSpaceChildState>(() => kinSpaceChildStart(table));
  const [loading, setLoading] = useState(false);
  /** "add", or the key of the row being changed. */
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<KinSpaceChildProblem | null>(null);
  const sending = useRef(false);
  const online = () => app.kinHostConnected(environmentId);
  const base = childId === undefined ? null : { orgId, space, parentKey, childId };

  const fetchPage = (cursor: string | undefined, limit: number) =>
    base === null
      ? Promise.resolve(null)
      : kinListSend<KinSpaceChildRowsResult>({
          online,
          send: () =>
            runKinCommand(registry, kinClient.spaceChildRows, {
              environmentId,
              input: { ...base, limit, ...(cursor === undefined ? {} : { cursor }) },
            }),
        });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the host for the table's first page and what this reader may change, once per opened record
  useEffect(() => {
    if (childId === undefined || !canRead) return;
    let alive = true;
    void runKinCommand(registry, kinClient.spaceChildRows, {
      environmentId,
      input: { orgId, space, parentKey, childId, limit: KIN_SPACE_CHILD_PAGE },
    }).then((result) => {
      if (alive && result._tag === "Success")
        setState((held) => kinSpaceChildPage(held, result.value, false));
    });
    return () => {
      alive = false;
    };
  }, [registry, kinClient, environmentId, orgId, space, parentKey, childId, canRead]);

  async function guarded(
    key: string,
    work: () => Promise<KinSpaceChildProblem | null>,
  ): Promise<KinSpaceChildProblem | null> {
    if (sending.current) return { text: m(KIN_UI_COPY.loading), changed: false };
    sending.current = true;
    setBusy(key);
    setProblem(null);
    try {
      return await work();
    } finally {
      sending.current = false;
      setBusy(null);
    }
  }

  const failed = (problem: KinSpaceChildProblem) => {
    setProblem(problem);
    return problem;
  };

  /** Each change answers null once the host took it, or why it didn't. */
  const reload = () =>
    guarded("reload", async () => {
      const result = await fetchPage(undefined, kinSpaceChildReloadLimit(state));
      if (result === null || result.ok) {
        if (result?.ok) setState((held) => kinSpaceChildPage(held, result.value, false));
        return null;
      }
      return failed({ text: m(KIN_SPACE_COPY.rowsFailed), changed: false });
    });

  const loadMore = async () => {
    if (loading || !kinSpaceChildHasMore(state) || typeof state.nextCursor !== "string") return;
    setLoading(true);
    setProblem(null);
    const result = await fetchPage(state.nextCursor, KIN_SPACE_CHILD_PAGE);
    setLoading(false);
    if (result === null) return;
    if (!result.ok) return setProblem({ text: m(KIN_SPACE_COPY.rowsFailed), changed: false });
    setState((held) => kinSpaceChildPage(held, result.value, true));
  };

  const mutate = (
    key: string,
    change:
      | { readonly op: "add"; readonly fields: KinSpaceValues }
      | { readonly op: "edit"; readonly row: KinSpaceRow; readonly fields: KinSpaceValues }
      | { readonly op: "remove"; readonly row: KinSpaceRow },
  ) =>
    guarded(key, async () => {
      if (base === null) return failed({ text: m(KIN_SPACE_COPY.notHere), changed: false });
      const clientRequestId = app.newId();
      const input =
        change.op === "add"
          ? { ...base, clientRequestId, op: "add" as const, fields: change.fields }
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
      const result = await kinListSend({
        online,
        send: () => runKinCommand(registry, kinClient.spaceChildMutate, { environmentId, input }),
      });
      if (!result.ok)
        return failed(
          result.changed
            ? { text: m(KIN_SPACE_COPY.rowChanged), changed: true }
            : { text: result.problem, changed: false },
        );
      // The host's own read of the rows, so computed columns and the new revision show.
      const fresh = await fetchPage(undefined, kinSpaceChildReloadLimit(state));
      if (fresh?.ok) setState((held) => kinSpaceChildPage(held, fresh.value, false));
      else if (change.op !== "add")
        setState((held) => ({
          ...held,
          total: change.op === "remove" ? Math.max(0, held.total - 1) : held.total,
          rows:
            change.op === "remove"
              ? held.rows.filter((row) => row.key !== change.row.key)
              : held.rows.map((row) =>
                  row.key === change.row.key
                    ? { ...row, rev: result.value.rev, values: { ...row.values, ...change.fields } }
                    : row,
                ),
        }));
      return null;
    });

  const writes = canWrite && base !== null && kinSpaceChildWrites(state);
  return {
    state,
    hasMore: kinSpaceChildHasMore(state),
    loading,
    busy,
    problem,
    can: {
      add: writes && state.can?.add === true,
      edit: writes && state.can?.edit === true,
      remove: writes && state.can?.remove === true,
    },
    loadMore,
    reload,
    add: (values: KinSpaceValues) =>
      mutate("add", { op: "add", fields: kinSpaceDraftValues(values) }),
    edit: (row: KinSpaceRow, fields: KinSpaceValues) =>
      mutate(row.key, { op: "edit", row, fields }),
    remove: (row: KinSpaceRow) => mutate(row.key, { op: "remove", row }),
    dismiss: () => setProblem(null),
  };
}

export type KinSpaceChildTableState = ReturnType<typeof useKinSpaceChildTable>;
