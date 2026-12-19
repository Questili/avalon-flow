import { useState, useEffect } from "react";
import { kinSpaceRegisterId, type KinSpaceField } from "@t3tools/contracts";
import { kinSchedule } from "./kinWorkHooks.ts";
import { runKinCommand } from "../kinRunCommand.ts";
import type { SpaceOption } from "../kinSpaceFields.ts";
import { kinWorkRefOf } from "../kinWorkClients.ts";
import { KIN_PICKER_SEARCH_CAP } from "../kinWorkList.ts";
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

import { kinListSend } from "../kinLists.ts";
import { kinProspectsHome } from "../kinSpace.ts";
import type { KinScreenTarget } from "../kinScreenReads.ts";
import { kinWorkReadState } from "../kinWorkForms.ts";
import { makeKinLiveHooks, type KinHookApp } from "./kinHookApp.ts";

/** Spaces on one app's client: which there are, one kept current, and its two kinds of change. */
export function makeKinSpaceHooks<R, ER>(app: KinHookApp<R, ER>) {
  const { kinClient, useAtomCommand } = app;
  const { useKinLiveScope } = makeKinLiveHooks(app);

  /** Only an open picker reads the target. A changed reader or query cannot reuse the old answer. */
  function useKinSpaceOptions(target: KinScreenTarget, view: KinSpaceView, field: KinSpaceField) {
    const { environmentId, orgId } = target;
    const [text, setText] = useState("");
    const [attempt, retry] = useState(0);
    const [answer, setAnswer] = useState<{
      scope: string;
      options: readonly SpaceOption[] | null;
      more: boolean;
    }>();
    const to = field.to;
    const files = field.attachment === true;
    // The full chat file chooser is owner-only. Other viewers can reuse only the attachment
    // IDs already projected to this reader; Work checks their chat membership again on save.
    const projected = files && !view.ownerLevel;
    const words = text.trim().slice(0, 200);
    const scope = JSON.stringify([
      environmentId,
      orgId,
      view.me,
      view.space,
      view.stamp,
      to,
      files,
      words,
      attempt,
    ]);
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- debounce host reads and abandon the previous target when access or the query changes
    useEffect(() => {
      if (projected) return;
      let current = true;
      const read = async () => {
        const input = { orgId, limit: KIN_PICKER_SEARCH_CAP, ...(words ? { text: words } : {}) };
        const list = to && kinSpaceRegisterId(to);
        const result = files
          ? await runKinCommand(app.registry, kinClient.workFiles, { environmentId, input })
          : to === "clients"
            ? await runKinCommand(app.registry, kinClient.workClients, { environmentId, input })
            : to === "projects"
              ? await runKinCommand(app.registry, kinClient.workProjects, { environmentId, input })
              : list
                ? await runKinCommand(app.registry, kinClient.workList, {
                    environmentId,
                    input: { ...input, list },
                  })
                : null;
        if (!current) return;
        if (result?._tag !== "Success") return setAnswer({ scope, options: null, more: false });
        const page = result.value;
        const options =
          "files" in page
            ? page.files.map((file) => ({ id: file.attachmentId, name: file.name }))
            : ("records" in page
                ? page.records
                : ("parties" in page ? page.parties : page.projects).map(kinWorkRefOf)
              ).map((row) => ({ id: row.key, name: row.title + " · " + row.key }));
        setAnswer({ scope, options, more: page.nextCursor !== null });
      };
      const cancel = kinSchedule(() => void read(), words ? 250 : 0);
      return () => {
        current = false;
        cancel();
      };
    }, [environmentId, orgId, words, scope, to, files, projected]);
    if (projected) {
      const rows = [
        ...view.lists.flatMap((list) => list.rows),
        ...(view.opened ?? []).map((one) => one.row),
      ];
      const ids = new Set(rows.flatMap((row) => Object.values(row.files ?? {}).flat()));
      return {
        text,
        setText,
        options: [...ids]
          .filter((id) => id.toLowerCase().includes(words.toLowerCase()))
          .map((id) => ({ id, name: id })),
        more: false,
        retry: () => retry((n) => n + 1),
      };
    }
    const held = answer?.scope === scope ? answer : undefined;
    return {
      text,
      setText,
      options: held?.options,
      more: held?.more,
      retry: () => retry((n) => n + 1),
    };
  }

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

  return {
    useKinSpaceOptions,
    useKinSpaceDirectory,
    useKinSpaces,
    useKinProspectsShown,
    useKinProspectsHome,
    useKinSpace,
    useKinSpaceSend,
  };
}
