import { useState, useEffect } from "react";
import { avalonSpaceRegisterId, type AvalonSpaceField } from "@t3tools/contracts";
import { avalonSchedule } from "./avalonWorkHooks.ts";
import { runAvalonCommand } from "../avalonRunCommand.ts";
import type { SpaceOption } from "../avalonSpaceFields.ts";
import { avalonWorkRefOf } from "../avalonWorkClients.ts";
import { AVALON_PICKER_SEARCH_CAP } from "../avalonWorkList.ts";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type {
  AvalonRecordKey,
  AvalonSpaceChange,
  AvalonSpaceNarrow,
  AvalonSpaceRowsInput,
  AvalonSpaceShapeInput,
  AvalonSpaceView,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";

import { avalonListSend } from "../avalonLists.ts";
import { avalonProspectsHome } from "../avalonSpace.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import { avalonWorkReadState } from "../avalonWorkForms.ts";
import { makeAvalonLiveHooks, type AvalonHookApp } from "./avalonHookApp.ts";

/** Spaces on one app's client: which there are, one kept current, and its two kinds of change. */
export function makeAvalonSpaceHooks<R, ER>(app: AvalonHookApp<R, ER>) {
  const { avalonClient, useAtomCommand } = app;
  const { useAvalonLiveScope } = makeAvalonLiveHooks(app);

  /** Only an open picker reads the target. A changed reader or query cannot reuse the old answer. */
  function useAvalonSpaceOptions(
    target: AvalonScreenTarget,
    view: AvalonSpaceView,
    field: AvalonSpaceField,
  ) {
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
        const input = { orgId, limit: AVALON_PICKER_SEARCH_CAP, ...(words ? { text: words } : {}) };
        const list = to && avalonSpaceRegisterId(to);
        const result = files
          ? await runAvalonCommand(app.registry, avalonClient.workFiles, { environmentId, input })
          : to === "clients"
            ? await runAvalonCommand(app.registry, avalonClient.workClients, {
                environmentId,
                input,
              })
            : to === "projects"
              ? await runAvalonCommand(app.registry, avalonClient.workProjects, {
                  environmentId,
                  input,
                })
              : list
                ? await runAvalonCommand(app.registry, avalonClient.workList, {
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
                : ("parties" in page ? page.parties : page.projects).map(avalonWorkRefOf)
              ).map((row) => ({ id: row.key, name: row.title + " · " + row.key }));
        setAnswer({ scope, options, more: page.nextCursor !== null });
      };
      const cancel = avalonSchedule(() => void read(), words ? 250 : 0);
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

  function useAvalonSpaceDirectory(target: AvalonScreenTarget) {
    const result = useAtomValue(
      avalonClient.spacesList({
        environmentId: target.environmentId,
        input: { orgId: target.orgId },
      }),
    );
    return AsyncResult.isInitial(result)
      ? null
      : (Option.getOrNull(AsyncResult.value(result))?.spaces ?? []);
  }

  function useAvalonSpaces(target: AvalonScreenTarget) {
    return useAvalonSpaceDirectory(target) ?? [];
  }

  /**
   * Whether this viewer has prospects at all: the host lists Prospects once one they can see
   * exists, or once they asked for it. Without, no screen names a prospect. A host that can't say
   * (an older one) counts as having them, as before; until it answers, as not.
   */
  function useAvalonProspectsShown(target: AvalonScreenTarget) {
    const result = useAtomValue(
      avalonClient.spacesList({
        environmentId: target.environmentId,
        input: { orgId: target.orgId },
      }),
    );
    if (AsyncResult.isFailure(result)) return true;
    const held = Option.getOrNull(AsyncResult.value(result));
    return held?.spaces.some((space) => space.id === "prospects") ?? false;
  }

  /**
   * Whether this viewer's Prospects space is in their dock, where prospects have their home and
   * Clients can leave them out; null until the host answers. A host without spaces says no.
   */
  function useAvalonProspectsHome(target: AvalonScreenTarget): boolean | null {
    const result = useAtomValue(
      avalonClient.spacesList({
        environmentId: target.environmentId,
        input: { orgId: target.orgId },
      }),
    );
    if (AsyncResult.isFailure(result)) return false;
    const held = Option.getOrNull(AsyncResult.value(result));
    return held === null ? null : avalonProspectsHome(held.spaces);
  }

  /**
   * One space, live: the definition this viewer is shown and the rows they may read, narrowed to
   * whose deals they picked. With `fieldsOnly`, just the opened record's fields and row.
   */
  function useAvalonSpace(
    target: AvalonScreenTarget,
    space: string,
    open?: {
      readonly page: string | null;
      readonly key: AvalonRecordKey | null;
      readonly fieldsOnly?: true;
    },
    narrow?: AvalonSpaceNarrow,
  ) {
    const scope = useAvalonLiveScope(target);
    const atom =
      scope.viewer === null
        ? scope.atom
        : avalonClient.spaceLive(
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
      ...avalonWorkReadState<AvalonSpaceView>(result),
      refresh: useAtomRefresh(atom),
    };
  }

  /**
   * A row changed, a page of rows read (narrowed as the view is), or a copy of the definition; the
   * open space shows it from the host's stream.
   */
  function useAvalonSpaceSend(
    target: AvalonScreenTarget,
    space: string,
    narrow?: AvalonSpaceNarrow,
  ) {
    const { environmentId, orgId } = target;
    const change = useAtomCommand(avalonClient.spaceChange, { reportFailure: false });
    const shape = useAtomCommand(avalonClient.spaceShape, { reportFailure: false });
    const rows = useAtomCommand(avalonClient.spaceRows, { reportFailure: false });
    const online = () => app.avalonHostConnected(environmentId);
    return {
      change: (one: AvalonSpaceChange) =>
        avalonListSend({
          online,
          send: () => change({ environmentId, input: { orgId, space, change: one } }),
        }),
      shape: async (one: Omit<AvalonSpaceShapeInput, "orgId" | "space">) => {
        const result = await avalonListSend({
          online,
          send: () => shape({ environmentId, input: { orgId, space, ...one } }),
        });
        if (result.ok && result.value.ok)
          app.registry.refresh(avalonClient.spacesList({ environmentId, input: { orgId } }));
        return result;
      },
      rows: (one: Omit<AvalonSpaceRowsInput, "orgId" | "space">) =>
        avalonListSend({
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
    useAvalonSpaceOptions,
    useAvalonSpaceDirectory,
    useAvalonSpaces,
    useAvalonProspectsShown,
    useAvalonProspectsHome,
    useAvalonSpace,
    useAvalonSpaceSend,
  };
}
