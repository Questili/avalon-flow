import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type {
  KinRecordKey,
  KinSpaceChange,
  KinSpaceNarrow,
  KinSpaceRowsInput,
  KinSpaceShapeInput,
  KinSpaceView,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";

import type { KinWorkProcessRow } from "../kinSpaceProcesses.ts";
import { kinListSend } from "../kinLists.ts";
import { kinProspectsHome } from "../kinSpace.ts";
import type { KinScreenTarget } from "../kinScreenReads.ts";
import { kinWorkReadState } from "../kinWorkForms.ts";
import { makeKinLiveHooks, useKinLiveViewer, type KinHookApp } from "./kinHookApp.ts";

/** Spaces on one app's client: which there are, one kept current, and its two kinds of change. */
export function makeKinSpaceHooks<R, ER>(app: KinHookApp<R, ER>) {
  const { kinClient, useAtomCommand } = app;
  const { useKinLiveScope } = makeKinLiveHooks(app);

  function useKinSpaceDirectory(target: KinScreenTarget) {
    const result = useAtomValue(
      kinClient.spacesList({ environmentId: target.environmentId, input: { orgId: target.orgId } }),
    );
    return AsyncResult.isInitial(result)
      ? null
      : (Option.getOrNull(AsyncResult.value(result))?.spaces ?? []);
  }

  function useKinSpaces(target: KinScreenTarget) {
    return useKinSpaceDirectory(target) ?? [];
  }

  /**
   * Whether this viewer has prospects at all: the host lists Prospects once one they can see
   * exists, or once they asked for it. Without, no screen names a prospect. A host that can't say
   * (an older one) counts as having them, as before; until it answers, as not.
   */
  function useKinProspectsShown(target: KinScreenTarget) {
    const result = useAtomValue(
      kinClient.spacesList({ environmentId: target.environmentId, input: { orgId: target.orgId } }),
    );
    if (AsyncResult.isFailure(result)) return true;
    const held = Option.getOrNull(AsyncResult.value(result));
    return held?.spaces.some((space) => space.id === "prospects") ?? false;
  }

  /**
   * Whether this viewer's Prospects space is in their dock, where prospects have their home and
   * Clients can leave them out; null until the host answers. A host without spaces says no.
   */
  function useKinProspectsHome(target: KinScreenTarget): boolean | null {
    const result = useAtomValue(
      kinClient.spacesList({ environmentId: target.environmentId, input: { orgId: target.orgId } }),
    );
    if (AsyncResult.isFailure(result)) return false;
    const held = Option.getOrNull(AsyncResult.value(result));
    return held === null ? null : kinProspectsHome(held.spaces);
  }

  /**
   * One space, live: the definition this viewer is shown and the rows they may read, narrowed to
   * whose deals they picked. With `fieldsOnly`, just the opened record's fields and row.
   */
  function useKinSpace(
    target: KinScreenTarget,
    space: string,
    open?: {
      readonly page: string | null;
      readonly key: KinRecordKey | null;
      readonly fieldsOnly?: true;
    },
    narrow?: KinSpaceNarrow,
  ) {
    const scope = useKinLiveScope(target);
    const atom =
      scope.viewer === null
        ? scope.atom
        : kinClient.spaceLive(
            {
              environmentId: target.environmentId,
              input: {
                orgId: target.orgId,
                space,
                ...(!open?.fieldsOnly ? { homeOnly: true as const } : {}),
                ...(open?.page != null && open?.key != null
                  ? {
                      openPage: open.page,
                      openKey: open.key,
                      ...(open.fieldsOnly ? { fieldsOnly: true as const } : {}),
                    }
                  : {}),
                ...(narrow?.owner === undefined && !narrow?.focus ? {} : { narrow }),
              },
            },
            scope,
          );
    const result = useAtomValue(atom);
    return {
      ...kinWorkReadState<KinSpaceView>(result),
      refresh: useAtomRefresh(atom),
    };
  }

  /**
   * A row changed, a page of rows read (narrowed as the view is), or a copy of the definition; the
   * open space shows it from the host's stream.
   */
  function useKinSpaceSend(target: KinScreenTarget, space: string, narrow?: KinSpaceNarrow) {
    const { environmentId, orgId } = target;
    const change = useAtomCommand(kinClient.spaceChange, { reportFailure: false });
    const shape = useAtomCommand(kinClient.spaceShape, { reportFailure: false });
    const rows = useAtomCommand(kinClient.spaceRows, { reportFailure: false });
    const online = () => app.kinHostConnected(environmentId);
    return {
      change: (one: KinSpaceChange) =>
        kinListSend({
          online,
          send: () => change({ environmentId, input: { orgId, space, change: one } }),
        }),
      shape: async (one: Omit<KinSpaceShapeInput, "orgId" | "space">) => {
        const result = await kinListSend({
          online,
          send: () => shape({ environmentId, input: { orgId, space, ...one } }),
        });
        if (result.ok && result.value.ok)
          app.registry.refresh(kinClient.spacesList({ environmentId, input: { orgId } }));
        return result;
      },
      rows: (one: Omit<KinSpaceRowsInput, "orgId" | "space">) =>
        kinListSend({
          online,
          send: () =>
            rows({
              environmentId,
              input: {
                orgId,
                space,
                ...one,
                ...(narrow?.owner === undefined && !narrow?.focus ? {} : { narrow }),
              },
            }),
        }),
    };
  }

  /** A Work detail may use this viewer's last home answer, but must not start a Space stream. */
  function useKinWorkProcesses(
    target: KinScreenTarget,
    row: KinWorkProcessRow,
    current?: KinSpaceView,
  ) {
    const { environmentId, orgId } = target;
    const task = "confirmed" in row;
    const space = task ? "tasks" : "projects";
    const scope = useKinLiveViewer(app, target);
    const cached = useAtomValue(
      scope.viewer === null
        ? scope.atom
        : kinClient.spaceLive(
            { environmentId, input: { orgId, space, homeOnly: true } },
            { viewer: scope.viewer, active: false },
          ),
    );
    const view =
      current?.space === space ? current : AsyncResult.isSuccess(cached) ? cached.value : undefined;
    const canAct = useAtomValue(kinClient.spaceShape.permissionAtom(environmentId));
    const send = useKinSpaceSend(target, space);
    return {
      send,
      canAct,
      processes: view?.processes,
      record: { list: task ? "work" : "projects", row },
    } as const;
  }

  return {
    useKinWorkProcesses,
    useKinSpaceDirectory,
    useKinSpaces,
    useKinProspectsShown,
    useKinProspectsHome,
    useKinSpace,
    useKinSpaceSend,
  };
}
