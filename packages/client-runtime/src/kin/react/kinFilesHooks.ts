import { useAtom, useAtomSet, useAtomSubscribe, useAtomValue } from "@effect/atom-react";
import type {
  KinAttachment,
  KinFileId,
  KinRecordKey,
  KinFileItem,
  KinFilePlanId,
  KinFileStep,
  KinFilesChanged,
  KinFilesChangeResult,
  KinFilesWhenWider,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import type { M } from "gt-i18n";
import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";

import { squashAtomCommandFailure } from "../../state/runtime.ts";
import {
  KIN_FILES,
  kinFilesDisplay,
  kinFilesDisplayControls,
  type KinFilesDisplay,
  kinFilesEmptied,
  kinFilesOutcome,
  kinFilesRefusal,
  type KinFileChangeKind,
  type KinFilesOutcome,
} from "../kinFiles.ts";
import type { KinFilesClient } from "../kinFilesClient.ts";
import type { KinScreenTarget } from "../kinScreenReads.ts";
import type { KinHookApp } from "./kinHookApp.ts";
import { kinSchedule } from "./kinPeopleHooks.ts";

export interface KinFilesHit {
  readonly item: KinFileItem;
  readonly path: ReadonlyArray<KinFileStep>;
}

const SEARCH_WAIT_MS = 250;
const noRecentFiles = Atom.make(null);

/** Files' hooks for one app: its files client, and the app's command runner. */
export function makeKinFilesHooks<R, ER>(
  app: Pick<KinHookApp<R, ER>, "useAtomCommand" | "kinClient">,
  files: KinFilesClient,
  display: { readonly saved: Atom.Atom<string | null>; readonly save: (value: string) => void },
) {
  const { useAtomCommand } = app;
  /** Changes made from this app, so a search on screen asks again after one. */
  const changedAtom = Atom.make(0).pipe(Atom.keepAlive);

  // A tap wins even if the phone is still reading its saved choice. All folder screens follow it.
  const displayChoice = Atom.make<KinFilesDisplay | null>(null).pipe(Atom.keepAlive);
  const initialDisplay = Atom.make((get) => kinFilesDisplay(get(display.saved)));
  function useKinFilesDisplay() {
    const [choice, setChoice] = useAtom(displayChoice);
    const saved = useAtomValue(initialDisplay);
    return kinFilesDisplayControls(choice ?? saved, (next) => {
      setChoice(next);
      display.save(JSON.stringify(next));
    });
  }

  /** Files' change key for this company: it moves whenever something this viewer sees changes. */
  function useKinFilesRev({ environmentId, orgId }: KinScreenTarget) {
    return useAtomValue(files.rev(JSON.stringify([environmentId, orgId])));
  }

  /** Root files already have their own rows. Keep the host's order for shortcuts into folders. */
  function useKinRecentFiles({ environmentId, orgId }: KinScreenTarget, root: KinFileItem | null) {
    const result = useAtomValue(
      root === null
        ? noRecentFiles
        : files.list({ environmentId, input: { orgId, view: "recent" } }),
    );
    if (root === null || result === null || !AsyncResult.isSuccess(result)) return [];
    return result.value.items.filter((item) => item.parentId !== root.id);
  }

  /**
   * The files filed under one client or project, as its page lists them: empty until something
   * is filed there, or when this viewer can't open its folder.
   */
  function useKinFilesUnder({ environmentId, orgId }: KinScreenTarget, filedUnder: KinRecordKey) {
    return useAtomValue(files.list({ environmentId, input: { orgId, filedUnder } }));
  }

  /** One item by id, with its path and where its bytes open. */
  function useKinFileItem({ environmentId, orgId }: KinScreenTarget, id: KinFileId) {
    return useAtomValue(files.item({ environmentId, input: { orgId, id } }));
  }

  /** One file's own Activity lines: its versions, each with who saved it (`kinFileVersions`). */
  function useKinFileLines({ environmentId, orgId }: KinScreenTarget, fileId: KinFileId) {
    return useAtomValue(files.activity({ environmentId, input: { orgId, fileId, limit: 50 } }));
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
      label: useAtomCommand(files.label, quiet),
      setAudience: useAtomCommand(files.setAudience, quiet),
      bringBack: useAtomCommand(files.bringBack, quiet),
    };
    const bump = useAtomSet(changedAtom);
    const settle = (
      kind: KinFileChangeKind,
      answer: AsyncResult.AsyncResult<KinFilesChangeResult, unknown>,
      to: KinFileStep | null,
    ) => {
      const outcome = kinFilesOutcome(kind, answer, to, resolve);
      if (outcome._tag === "done") bump((n) => n + 1);
      return outcome;
    };
    const refusal = (answer: AsyncResult.AsyncResult<unknown, unknown>) =>
      kinFilesRefusal(
        AsyncResult.isFailure(answer) ? squashAtomCommandFailure(answer) : null,
        resolve(KIN_FILES.changeFailed),
      );
    return {
      canChange: useAtomValue(files.move.permissionAtom(environmentId)),
      canEmpty: useAtomValue(files.emptyTrash.permissionAtom(environmentId)),
      canLabel: useAtomValue(files.label.permissionAtom(environmentId)),
      /** Whether this person may post, so Send to chat can put a copy in a chat's box. */
      canPost: useAtomValue(app.kinClient.send.permissionAtom(environmentId)),
      /**
       * An item's own "owners only", a file's label or a folder's; `plan` answers the "who would
       * see it" question an earlier try asked.
       */
      ownersOnly: async (
        item: Pick<KinFileItem, "id" | "kind">,
        on: boolean,
        plan?: KinFilePlanId,
      ) => {
        const withPlan = plan === undefined ? {} : { plan };
        return settle(
          "ownersOnly",
          item.kind === "file"
            ? await run.label({
                environmentId,
                input: { orgId, id: item.id, label: on ? "owners" : null, ...withPlan },
              })
            : await run.setAudience({
                environmentId,
                input: { orgId, id: item.id, audience: on ? "owners" : "team", ...withPlan },
              }),
          null,
        );
      },
      makeFolder: async (parentId: KinFileId, name: string) =>
        settle(
          "makeFolder",
          await run.makeFolder({ environmentId, input: { orgId, parentId, name } }),
          null,
        ),
      rename: async (id: KinFileId, name: string) =>
        settle("rename", await run.rename({ environmentId, input: { orgId, id, name } }), null),
      /** `ask` is what to do with this person's own files of the same names; null keeps nothing. */
      upload: async (
        parentId: KinFileId,
        attachments: ReadonlyArray<KinAttachment>,
        ask: (names: ReadonlyArray<string>) => Promise<"version" | "beside" | null>,
      ): Promise<Exclude<KinFilesOutcome, { readonly _tag: "wider" }> | null> => {
        const send = (same: "ask" | "version" | "beside") =>
          run.upload({ environmentId, input: { orgId, parentId, attachments, same } });
        let answer = await send("ask");
        if (AsyncResult.isSuccess(answer) && answer.value._tag === "again") {
          const same = await ask(answer.value.names);
          if (same === null) return null;
          answer = await send(same);
        }
        const outcome = settle(
          "upload",
          AsyncResult.map(answer, (value) => value as KinFilesChanged),
          null,
        );
        return outcome._tag === "wider" ? null : outcome;
      },
      /** `whenWider` and `plan` answer the question an earlier try asked. */
      moveOrCopy: async (
        kind: "move" | "copy",
        ids: ReadonlyArray<KinFileId>,
        to: KinFileStep,
        whenWider?: KinFilesWhenWider,
        plan?: KinFilePlanId,
      ) =>
        settle(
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
        ),
      trash: async (ids: ReadonlyArray<KinFileId>) =>
        settle("trash", await run.trash({ environmentId, input: { orgId, ids } }), null),
      restore: async (ids: ReadonlyArray<KinFileId>) =>
        settle("restore", await run.restore({ environmentId, input: { orgId, ids } }), null),
      /** `plan` answers the "who would see it" question an earlier Undo asked. */
      undo: async (batchId: string, plan?: KinFilePlanId) =>
        settle(
          "undo",
          await run.undo({
            environmentId,
            input: { orgId, batchId, ...(plan === undefined ? {} : { plan }) },
          }),
          null,
        ),
      /** An earlier version of the file, by its Versions line, as a new version Undo can take back. */
      bringBack: async (fileId: KinFileId, version: string) =>
        settle(
          "bringBack",
          await run.bringBack({ environmentId, input: { orgId, fileId, version } }),
          null,
        ),
      /** `count` is what the confirm named; the host refuses if Trash changed since. */
      emptyTrash: async (count: number, trashRevision: string): Promise<KinFilesOutcome> => {
        const answer = await run.emptyTrash({
          environmentId,
          input: { orgId, count, trashRevision },
        });
        if (!AsyncResult.isSuccess(answer)) return { _tag: "refused", text: refusal(answer) };
        bump((n) => n + 1);
        return {
          _tag: "done",
          text: kinFilesEmptied(answer.value.removed, resolve),
          batchId: null,
        };
      },
    };
  }

  /** Search by name across what this viewer may see, asked once typing pauses. */
  function useKinFilesSearch(
    { environmentId, orgId }: KinScreenTarget,
    resolve: M,
    screen?: { readonly focused: boolean; readonly viewer: string | null },
  ) {
    const allowed = useAtomValue(files.search.permissionAtom(environmentId));
    const visible = screen?.focused ?? true;
    const scope = JSON.stringify([environmentId, orgId, screen?.viewer, allowed]);
    const [heldScope, setHeldScope] = useState(scope);
    const run = useAtomCommand(files.search, { reportFailure: false });
    const [query, setQuery] = useState("");
    const [hits, setHits] = useState<{
      readonly query: string;
      readonly items: ReadonlyArray<KinFilesHit>;
      readonly problem: string | null;
    } | null>(null);
    if (heldScope !== scope) {
      setHeldScope(scope);
      setQuery("");
      setHits(null);
    }
    const cancel = useRef<(() => void) | null>(null);
    // Each ask takes a round; an answer from an earlier round is dropped.
    const round = useRef({ n: 0, wanted: "" });
    const stop = (wanted: string) => {
      cancel.current?.();
      cancel.current = null;
      round.current = { n: round.current.n + 1, wanted };
      return round.current.n;
    };
    const ask = async (wanted: string, mine: number) => {
      const answer = await run({ environmentId, input: { orgId, query: wanted, limit: 50 } });
      if (mine !== round.current.n) return;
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
    const refresh = () => {
      const wanted = round.current.wanted;
      if (wanted === "") return;
      setHits(null);
      void ask(wanted, stop(wanted));
    };
    const resume = useEffectEvent(() => {
      const wanted = query.trim();
      if (!allowed || !visible || !wanted) return;
      setHits(null);
      void ask(wanted, stop(wanted));
    });
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Activity suspends a hidden tab's effects, not its query. Read it again on return, also after a folder push.
    useLayoutEffect(() => {
      resume();
      return () => {
        cancel.current?.();
        round.current = { n: round.current.n + 1, wanted: "" };
      };
    }, [scope, visible]);
    // A change made here can rename or move a hit while the query stays the same.
    useAtomSubscribe(changedAtom, refresh);
    const wanted = query.trim();
    return {
      query,
      allowed,
      searching: allowed && wanted !== "",
      refresh,
      /** Null while the answer for what is typed now hasn't come. */
      hits: hits !== null && hits.query === wanted ? hits : null,
      setQuery: (text: string) => {
        if (!allowed) return;
        setQuery(text);
        const next = text.trim();
        const mine = stop(next);
        if (next === "") return setHits(null);
        cancel.current = kinSchedule(() => void ask(next, mine), SEARCH_WAIT_MS);
      },
      clear: () => {
        stop("");
        setQuery("");
        setHits(null);
      },
    };
  }

  return {
    useKinFilesRev,
    useKinFilesDisplay,
    useKinRecentFiles,
    useKinFilesUnder,
    useKinFileItem,
    useKinFileLines,
    useKinFilesChanges,
    useKinFilesSearch,
  };
}

export type KinFilesHooks = ReturnType<typeof makeKinFilesHooks>;
