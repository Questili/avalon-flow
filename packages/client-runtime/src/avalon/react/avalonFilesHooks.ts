import { useAtom, useAtomSet, useAtomSubscribe, useAtomValue } from "@effect/atom-react";
import type { AvalonAttachment, AvalonFileId, AvalonWidgetId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonFileItem,
  AvalonFilePlanId,
  AvalonFileStep,
  AvalonFilesChanged,
  AvalonFilesChangeResult,
  AvalonFilesWhenWider,
} from "@t3tools/contracts/avalonFiles";
import type { AvalonRecordKey } from "@t3tools/contracts/avalonWork";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type { M } from "gt-i18n";
import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";

import { squashAtomCommandFailure } from "../../state/runtime.ts";
import {
  AVALON_FILES,
  avalonDocItem,
  avalonFilesDisplay,
  avalonFilesDisplayControls,
  type AvalonFilesDisplay,
  avalonFilesEmptied,
  avalonFilesOutcome,
  avalonFilesRefusal,
  type AvalonFileChangeKind,
  type AvalonFilesOutcome,
} from "../avalonFiles.ts";
import type { AvalonFilesClient } from "../avalonFilesClient.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import type { AvalonHookApp } from "./avalonHookApp.ts";
import { avalonSchedule } from "./avalonPeopleHooks.ts";

export interface AvalonFilesHit {
  readonly item: AvalonFileItem;
  readonly path: ReadonlyArray<AvalonFileStep>;
}

const SEARCH_WAIT_MS = 250;
const noRecentFiles = Atom.make(null);
const noReaders = Atom.make(null);

/** Files' hooks for one app: its files client, and the app's command runner. */
export function makeAvalonFilesHooks<R, ER>(
  app: Pick<AvalonHookApp<R, ER>, "useAtomCommand" | "avalonClient">,
  files: AvalonFilesClient,
  display: { readonly saved: Atom.Atom<string | null>; readonly save: (value: string) => void },
) {
  const { useAtomCommand } = app;
  /** Changes made from this app, so a search on screen asks again after one. */
  const changedAtom = Atom.make(0).pipe(Atom.keepAlive);

  // A tap wins even if the phone is still reading its saved choice. All folder screens follow it.
  const displayChoice = Atom.make<AvalonFilesDisplay | null>(null).pipe(Atom.keepAlive);
  const initialDisplay = Atom.make((get) => avalonFilesDisplay(get(display.saved)));
  function useAvalonFilesDisplay() {
    const [choice, setChoice] = useAtom(displayChoice);
    const saved = useAtomValue(initialDisplay);
    return avalonFilesDisplayControls(choice ?? saved, (next) => {
      setChoice(next);
      display.save(JSON.stringify(next));
    });
  }

  /** Files' change key for this company: it moves whenever something this viewer sees changes. */
  function useAvalonFilesRev({ environmentId, orgId }: AvalonScreenTarget) {
    return useAtomValue(files.rev(JSON.stringify([environmentId, orgId])));
  }

  /** Root files already have their own rows. Keep the host's order for shortcuts into folders. */
  function useAvalonRecentFiles(
    { environmentId, orgId }: AvalonScreenTarget,
    root: AvalonFileItem | null,
  ) {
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
  function useAvalonFilesUnder(
    { environmentId, orgId }: AvalonScreenTarget,
    filedUnder: AvalonRecordKey,
  ) {
    return useAtomValue(files.list({ environmentId, input: { orgId, filedUnder } }));
  }

  /** One item by id, with its path and where its bytes open. */
  function useAvalonFileItem({ environmentId, orgId }: AvalonScreenTarget, id: AvalonFileId) {
    return useAtomValue(files.item({ environmentId, input: { orgId, id } }));
  }

  /** One file's own Activity lines: its versions, each with who saved it (`avalonFileVersions`). */
  function useAvalonFileLines({ environmentId, orgId }: AvalonScreenTarget, fileId: AvalonFileId) {
    return useAtomValue(files.activity({ environmentId, input: { orgId, fileId, limit: 50 } }));
  }

  /** Who can see one folder (`avalonFolderReadersText`); null until the host says, or if it can't. */
  function useAvalonFolderReaders(
    { environmentId, orgId }: AvalonScreenTarget,
    id: AvalonFileId | null,
  ) {
    const result = useAtomValue(
      id === null ? noReaders : files.readers({ environmentId, input: { orgId, id } }),
    );
    // A failed read says nothing: an earlier answer may no longer be true.
    return result !== null && AsyncResult.isSuccess(result) ? result.value : null;
  }

  /** Finds a doc's own item in Files (`avalonDocItem`), for its page to copy or delete it. */
  function useAvalonDocItem({ environmentId, orgId }: AvalonScreenTarget) {
    const search = useAtomCommand(files.search, { reportFailure: false });
    return (doc: Parameters<typeof avalonDocItem>[0]) =>
      avalonDocItem(doc, async (query) => {
        const found = await search({ environmentId, input: { orgId, query, limit: 100 } });
        return AsyncResult.isSuccess(found) ? found.value.hits : null;
      });
  }

  /**
   * Every change Files offers, each answered as one outcome: done with the text its Undo shows,
   * the "who would see it" question, or the host's refusal. Nothing is shown here.
   */
  function useAvalonFilesChanges({ environmentId, orgId }: AvalonScreenTarget, resolve: M) {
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
      kind: AvalonFileChangeKind,
      answer: AsyncResult.AsyncResult<AvalonFilesChangeResult, unknown>,
      to: AvalonFileStep | null,
    ) => {
      const outcome = avalonFilesOutcome(kind, answer, to, resolve);
      if (outcome._tag === "done") bump((n) => n + 1);
      return outcome;
    };
    const refusal = (answer: AsyncResult.AsyncResult<unknown, unknown>) =>
      avalonFilesRefusal(
        AsyncResult.isFailure(answer) ? squashAtomCommandFailure(answer) : null,
        resolve(AVALON_FILES.changeFailed),
      );
    return {
      canChange: useAtomValue(files.move.permissionAtom(environmentId)),
      canEmpty: useAtomValue(files.emptyTrash.permissionAtom(environmentId)),
      canLabel: useAtomValue(files.label.permissionAtom(environmentId)),
      /** Whether this person may post, so Send to chat can put a copy in a chat's box. */
      canPost: useAtomValue(app.avalonClient.send.permissionAtom(environmentId)),
      /**
       * An item's own "owners only", a file's label or a folder's; `plan` answers the "who would
       * see it" question an earlier try asked.
       */
      ownersOnly: async (
        item: Pick<AvalonFileItem, "id" | "kind">,
        on: boolean,
        plan?: AvalonFilePlanId,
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
      makeFolder: async (parentId: AvalonFileId, name: string) =>
        settle(
          "makeFolder",
          await run.makeFolder({ environmentId, input: { orgId, parentId, name } }),
          null,
        ),
      rename: async (id: AvalonFileId, name: string) =>
        settle("rename", await run.rename({ environmentId, input: { orgId, id, name } }), null),
      /** `ask` is what to do with this person's own files of the same names; null keeps nothing. */
      upload: async (
        parentId: AvalonFileId,
        attachments: ReadonlyArray<AvalonAttachment>,
        ask: (names: ReadonlyArray<string>) => Promise<"version" | "beside" | null>,
        kind: "upload" | "note" = "upload",
        /** Saves over this one file, or is refused: nothing is asked, and nothing filed beside it. */
        over?: AvalonFileId,
      ): Promise<Exclude<AvalonFilesOutcome, { readonly _tag: "wider" }> | null> => {
        const send = (same: "ask" | "version" | "beside") =>
          run.upload({
            environmentId,
            input: {
              orgId,
              parentId,
              attachments,
              same,
              ...(over === undefined ? {} : { over }),
            },
          });
        let answer = await send(over === undefined ? "ask" : "version");
        if (AsyncResult.isSuccess(answer) && answer.value._tag === "again") {
          const same = await ask(answer.value.names);
          if (same === null) return null;
          answer = await send(same);
        }
        const outcome = settle(
          kind,
          AsyncResult.map(answer, (value) => value as AvalonFilesChanged),
          null,
        );
        return outcome._tag === "wider" ? null : outcome;
      },
      /** `whenWider` and `plan` answer the question an earlier try asked. */
      moveOrCopy: async (
        kind: "move" | "copy",
        ids: ReadonlyArray<AvalonFileId>,
        to: AvalonFileStep,
        whenWider?: AvalonFilesWhenWider,
        plan?: AvalonFilePlanId,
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
      trash: async (ids: ReadonlyArray<AvalonFileId>) =>
        settle("trash", await run.trash({ environmentId, input: { orgId, ids } }), null),
      restore: async (ids: ReadonlyArray<AvalonFileId>) =>
        settle("restore", await run.restore({ environmentId, input: { orgId, ids } }), null),
      /** `plan` answers the "who would see it" question an earlier Undo asked; `widgetId`: its card. */
      undo: async (batchId: string, plan?: AvalonFilePlanId, widgetId?: AvalonWidgetId) =>
        settle(
          "undo",
          await run.undo({
            environmentId,
            input: {
              orgId,
              batchId,
              ...(plan === undefined ? {} : { plan }),
              ...(widgetId === undefined ? {} : { widgetId }),
            },
          }),
          null,
        ),
      /** An earlier version of the file, by its Versions line, as a new version Undo can take back. */
      bringBack: async (fileId: AvalonFileId, version: string) =>
        settle(
          "bringBack",
          await run.bringBack({ environmentId, input: { orgId, fileId, version } }),
          null,
        ),
      /** `count` is what the confirm named; the host refuses if Trash changed since. */
      emptyTrash: async (count: number, trashRevision: string): Promise<AvalonFilesOutcome> => {
        const answer = await run.emptyTrash({
          environmentId,
          input: { orgId, count, trashRevision },
        });
        if (!AsyncResult.isSuccess(answer)) return { _tag: "refused", text: refusal(answer) };
        bump((n) => n + 1);
        return {
          _tag: "done",
          text: avalonFilesEmptied(answer.value.removed, resolve),
          batchId: null,
        };
      },
    };
  }

  /** Search by name across what this viewer may see, asked once typing pauses. */
  function useAvalonFilesSearch(
    { environmentId, orgId }: AvalonScreenTarget,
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
      readonly items: ReadonlyArray<AvalonFilesHit>;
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
              problem: avalonFilesRefusal(
                AsyncResult.isFailure(answer) ? squashAtomCommandFailure(answer) : null,
                resolve(AVALON_FILES.searchFailed),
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
        cancel.current = avalonSchedule(() => void ask(next, mine), SEARCH_WAIT_MS);
      },
      clear: () => {
        stop("");
        setQuery("");
        setHits(null);
      },
    };
  }

  return {
    useAvalonFilesRev,
    useAvalonFilesDisplay,
    useAvalonRecentFiles,
    useAvalonFilesUnder,
    useAvalonFileItem,
    useAvalonFileLines,
    useAvalonFolderReaders,
    useAvalonDocItem,
    useAvalonFilesChanges,
    useAvalonFilesSearch,
  };
}

export type AvalonFilesHooks = ReturnType<typeof makeAvalonFilesHooks>;
