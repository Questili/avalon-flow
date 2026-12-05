import { useAtomValue } from "@effect/atom-react";
import type {
  KinAttachment,
  KinFileId,
  KinFileItem,
  KinFilePlanId,
  KinFileStep,
  KinFilesWhenWider,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import type { M } from "gt-i18n";
import { useRef, useState } from "react";

import { squashAtomCommandFailure } from "../../state/runtime.ts";
import {
  KIN_FILES,
  kinFilesEmptied,
  kinFilesOutcome,
  kinFilesRefusal,
  kinFilesSwitch,
  type KinFilesOutcome,
} from "../kinFiles.ts";
import type { KinFilesClient } from "../kinFilesClient.ts";
import type { KinScreenTarget } from "../kinScreenReads.ts";
import type { KinHookApp } from "./kinHookApp.ts";
import { kinSchedule } from "./kinWorkHooks.ts";

export interface KinFilesHit {
  readonly item: KinFileItem;
  readonly path: ReadonlyArray<KinFileStep>;
}

const SEARCH_WAIT_MS = 250;

/** Files' hooks for one app: its files client, and the app's command runner. */
export function makeKinFilesHooks<R, ER>(
  app: Pick<KinHookApp<R, ER>, "useAtomCommand">,
  files: KinFilesClient,
) {
  const { useAtomCommand } = app;

  /** Whether this host serves Files, from the top folder's read; the switch is the host's own. */
  function useKinFilesOn({ environmentId, orgId }: KinScreenTarget) {
    return kinFilesSwitch(useAtomValue(files.list({ environmentId, input: { orgId } })));
  }

  /**
   * Every change Files offers, each answered as one outcome: done with the text its Undo shows,
   * the "who would see it" question, or the host's refusal. Nothing is shown here.
   */
  function useKinFilesChanges({ environmentId, orgId }: KinScreenTarget, resolve: M) {
    const quiet = { reportFailure: false } as const;
    const run = {
      makeFolder: useAtomCommand(files.makeFolder, quiet),
      upload: useAtomCommand(files.upload, quiet),
      move: useAtomCommand(files.move, quiet),
      copy: useAtomCommand(files.copy, quiet),
      rename: useAtomCommand(files.rename, quiet),
      trash: useAtomCommand(files.trash, quiet),
      restore: useAtomCommand(files.restore, quiet),
      emptyTrash: useAtomCommand(files.emptyTrash, quiet),
      undo: useAtomCommand(files.undo, quiet),
    };
    const refusal = (answer: AsyncResult.AsyncResult<unknown, unknown>) =>
      kinFilesRefusal(
        AsyncResult.isFailure(answer) ? squashAtomCommandFailure(answer) : null,
        resolve(KIN_FILES.changeFailed),
      );
    return {
      canChange: useAtomValue(files.move.permissionAtom(environmentId)),
      canEmpty: useAtomValue(files.emptyTrash.permissionAtom(environmentId)),
      makeFolder: async (parentId: KinFileId, name: string) =>
        kinFilesOutcome(
          "makeFolder",
          await run.makeFolder({ environmentId, input: { orgId, parentId, name } }),
          null,
          resolve,
        ),
      rename: async (id: KinFileId, name: string) =>
        kinFilesOutcome(
          "rename",
          await run.rename({ environmentId, input: { orgId, id, name } }),
          null,
          resolve,
        ),
      upload: async (parentId: KinFileId, attachments: ReadonlyArray<KinAttachment>) =>
        kinFilesOutcome(
          "upload",
          await run.upload({ environmentId, input: { orgId, parentId, attachments } }),
          null,
          resolve,
        ),
      /** `whenWider` and `plan` answer the question an earlier try asked. */
      moveOrCopy: async (
        kind: "move" | "copy",
        ids: ReadonlyArray<KinFileId>,
        to: KinFileStep,
        whenWider?: KinFilesWhenWider,
        plan?: KinFilePlanId,
      ) =>
        kinFilesOutcome(
          kind,
          await (kind === "move" ? run.move : run.copy)({
            environmentId,
            input: {
              orgId,
              ids,
              toId: to.id,
              ...(whenWider === undefined ? {} : { whenWider }),
              ...(plan === undefined ? {} : { plan }),
            },
          }),
          to,
          resolve,
        ),
      trash: async (ids: ReadonlyArray<KinFileId>) =>
        kinFilesOutcome(
          "trash",
          await run.trash({ environmentId, input: { orgId, ids } }),
          null,
          resolve,
        ),
      restore: async (ids: ReadonlyArray<KinFileId>) =>
        kinFilesOutcome(
          "restore",
          await run.restore({ environmentId, input: { orgId, ids } }),
          null,
          resolve,
        ),
      undo: async (batchId: string) =>
        kinFilesOutcome(
          "undo",
          await run.undo({ environmentId, input: { orgId, batchId } }),
          null,
          resolve,
        ),
      /** `count` is what the confirm named; the host refuses if Trash changed since. */
      emptyTrash: async (count: number): Promise<KinFilesOutcome> => {
        const answer = await run.emptyTrash({ environmentId, input: { orgId, count } });
        return AsyncResult.isSuccess(answer)
          ? { _tag: "done", text: kinFilesEmptied(answer.value.removed, resolve), batchId: null }
          : { _tag: "refused", text: refusal(answer) };
      },
    };
  }

  /** Search by name across what this viewer may see, asked once typing pauses. */
  function useKinFilesSearch({ environmentId, orgId }: KinScreenTarget, resolve: M) {
    const run = useAtomCommand(files.search, { reportFailure: false });
    const [query, setQuery] = useState("");
    const [hits, setHits] = useState<{
      readonly query: string;
      readonly items: ReadonlyArray<KinFilesHit>;
      readonly problem: string | null;
    } | null>(null);
    const cancel = useRef<(() => void) | null>(null);
    const stop = () => {
      cancel.current?.();
      cancel.current = null;
    };
    const ask = async (wanted: string) => {
      const answer = await run({ environmentId, input: { orgId, query: wanted, limit: 50 } });
      setHits(
        AsyncResult.isSuccess(answer)
          ? { query: wanted, items: answer.value.hits, problem: null }
          : {
              query: wanted,
              items: [],
              problem: kinFilesRefusal(
                AsyncResult.isFailure(answer) ? squashAtomCommandFailure(answer) : null,
                resolve(KIN_FILES.searchFailed),
              ),
            },
      );
    };
    const wanted = query.trim();
    return {
      query,
      searching: wanted !== "",
      /** Null while the answer for what is typed now hasn't come. */
      hits: hits !== null && hits.query === wanted ? hits : null,
      setQuery: (text: string) => {
        setQuery(text);
        stop();
        const next = text.trim();
        if (next === "") return setHits(null);
        cancel.current = kinSchedule(() => void ask(next), SEARCH_WAIT_MS);
      },
      clear: () => {
        stop();
        setQuery("");
        setHits(null);
      },
    };
  }

  return { useKinFilesOn, useKinFilesChanges, useKinFilesSearch };
}

export type KinFilesHooks = ReturnType<typeof makeKinFilesHooks>;
