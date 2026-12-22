import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type {
  KinEngineCard,
  KinEngineCommand,
  KinEngineListBlock,
  KinEnginePageInput,
  KinEnginePageView,
  KinEngineRow,
} from "@t3tools/contracts";
import { type AsyncResult, Atom } from "effect/reactivity";
import { useEffect, useMemo, useState } from "react";

import { makeKinLiveHooks, type KinHookApp } from "../react/kinHookApp.ts";
import { kinSchedule } from "../react/kinWorkHooks.ts";
import type { KinScreenTarget } from "../kinScreenReads.ts";
import { kinListSend } from "../kinLists.ts";
import { runKinCommand } from "../kinRunCommand.ts";
import { kinWorkReadState } from "../kinWorkForms.ts";
import { makeKinEngineTaps, type KinEngineAnswer } from "./act.ts";
import { makeKinEngineClient } from "./engineClient.ts";
import {
  kinHoldList,
  kinListMore,
  kinListNarrowed,
  kinListQuery,
  KIN_LIST_QUERY,
  type KinListQuery,
} from "./lists.ts";

/** Which list a hook reads: the page it is on and its block. */
export type KinEngineListPlace = Pick<KinEnginePageInput, "space" | "record"> & {
  readonly screen: string;
};
interface ListAnswer {
  readonly key: string;
  readonly pages: number;
  readonly block: KinEngineListBlock;
}
interface ListFailure {
  readonly key: string;
  readonly problem: string;
  readonly retry: boolean;
}
interface HeldRows {
  readonly key: string;
  readonly rows: ReadonlyArray<KinEngineRow>;
}
type Read<A> = Atom.Atom<AsyncResult.AsyncResult<A, unknown>>;
const NONE: ReadonlySet<string> = new Set();
/** What a read holds now, without keeping it going. */
const heldAtom = Atom.family(<A>(source: Atom.Atom<A>) =>
  Atom.make((get) => get.once(source)).pipe(Atom.setIdleTTL(0)),
);
const TYPING_MS = 250;

/** The engine's Spaces on one app's client. Call once per app, as `makeKinSpaceHooks`. */
export function makeKinEngineHooks<R, ER>(app: KinHookApp<R, ER>) {
  const client = makeKinEngineClient(app.runtime);
  const { useKinLiveScope } = makeKinLiveHooks(app);

  /** Every Space a definition describes that this person may open. */
  function useKinEngineSpaces(target: KinScreenTarget) {
    const { environmentId, orgId } = target;
    const scope = useKinLiveScope(target);
    const atom: Read<{ readonly spaces: ReadonlyArray<KinEngineCard> }> =
      scope.viewer === null
        ? scope.atom
        : client.engineSpaces({ environmentId, input: { orgId, viewer: scope.viewer } });
    const result = useAtomValue(atom);
    return { ...kinWorkReadState(result), refresh: useAtomRefresh(atom) };
  }

  /**
   * One page, current while its screen is showing: the page last held at once, then a fresh one, and
   * again whenever something changes. Off screen it keeps what it shows and reads nothing.
   */
  function useKinEnginePage(target: KinScreenTarget, ask: Omit<KinEnginePageInput, "orgId">) {
    const { environmentId, orgId } = target;
    const scope = useKinLiveScope(target);
    const atom: Read<KinEnginePageView> =
      scope.viewer === null
        ? scope.atom
        : client.enginePage({ environmentId, input: { ...ask, orgId, viewer: scope.viewer } });
    const result = useAtomValue(scope.active ? atom : heldAtom(atom));
    return {
      ...kinWorkReadState(result),
      refresh: useAtomRefresh(atom),
    };
  }

  /**
   * One list of a page, narrowed, sorted, grouped and read further as the reader asks. `page.seq` is
   * passed so a change reads a narrowed list again too. Call `hold` when a finger or pointer goes
   * down on the rows, or they are scrolled: from then on values change in place and `fresh` counts
   * what waits, until `showNew`.
   */
  function useKinEngineList(
    target: KinScreenTarget,
    place: KinEngineListPlace,
    base: KinEngineListBlock,
    seq: number,
  ) {
    const { environmentId, orgId } = target;
    const { space, screen, record } = place;
    const [asked, setAsked] = useState<KinListQuery>(KIN_LIST_QUERY);
    const [pages, setPages] = useState(1);
    const [attempt, setAttempt] = useState(0);
    const [answer, setAnswer] = useState<ListAnswer | null>(null);
    const [failure, setFailure] = useState<ListFailure | null>(null);
    const [held, setHeld] = useState<HeldRows | null>(null);
    const query = kinListQuery(asked);
    const queryKey = JSON.stringify(query);
    const key = JSON.stringify([environmentId, orgId, space, screen, record, base.id, queryKey]);
    const plain = queryKey === "{}";
    const reads = !plain || pages > 1;
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the host again when the query, the page or its records change, and drops an answer to an older ask
    useEffect(() => {
      if (!reads) return;
      let current = true;
      const wanted = JSON.parse(queryKey) as KinListQuery;
      const read = async () => {
        let block = plain ? base : null;
        for (let page = plain ? 1 : 0; page < pages; page += 1) {
          if (block !== null && block.next === undefined) break;
          const cursor = block?.next;
          const result = await kinListSend({
            online: () => app.kinHostConnected(environmentId),
            send: () =>
              runKinCommand(app.registry, client.engineList, {
                environmentId,
                input: {
                  orgId,
                  space,
                  screen,
                  ...(record === undefined ? {} : { record }),
                  block: base.id,
                  ...wanted,
                  ...(cursor === undefined ? {} : { cursor }),
                },
              }),
          });
          if (!current) return;
          if (!result.ok) {
            setFailure({ key, problem: result.problem, retry: result.retry !== false });
            return;
          }
          block = block === null ? result.value : kinListMore(block, result.value);
        }
        if (block === null) return;
        setFailure(null);
        setAnswer({ key, pages, block });
      };
      const cancel = kinSchedule(() => void read(), wanted.search === undefined ? 0 : TYPING_MS);
      return () => {
        current = false;
        cancel();
      };
    }, [
      reads,
      plain,
      pages,
      key,
      queryKey,
      base,
      seq,
      attempt,
      environmentId,
      orgId,
      space,
      screen,
      record,
    ]);

    const answered = answer?.key === key ? answer : null;
    const newest = reads ? (answered?.block ?? (plain ? base : null)) : base;
    const failed = reads && failure?.key === key ? failure : null;
    // The last rows stay while a new search is on its way.
    const block = newest ?? answer?.block ?? base;
    const settled =
      held !== null && held.key === key && newest !== null
        ? kinHoldList(held.rows, newest)
        : { block, fresh: 0, gone: NONE, moved: false };
    return {
      ...settled,
      query: asked,
      setQuery: (next: KinListQuery) => {
        setAsked(next);
        setPages(1);
        setHeld(null);
        setFailure(null);
      },
      narrowed: kinListNarrowed(query),
      /** A read this list is waiting for: the first of a new query, or a next page. */
      loading: reads && failed === null && (answered === null || answered.pages < pages),
      failed: failed === null ? null : { problem: failed.problem, retry: failed.retry },
      retry: () => {
        setFailure(null);
        setAttempt((n) => n + 1);
      },
      more:
        settled.block.next === undefined
          ? null
          : () => {
              setHeld(null);
              setPages((answered?.pages ?? 1) + 1);
            },
      hold: () => {
        if (held?.key !== key && newest !== null) setHeld({ key, rows: newest.rows });
      },
      showNew: () => setHeld(null),
    };
  }

  /** Sends what a person does. `busy` while one is on its way; a second tap then does nothing new. */
  function useKinEngineAct(target: KinScreenTarget) {
    const { environmentId, orgId } = target;
    const may = useAtomValue(client.engineAct.permissionAtom(environmentId));
    const [busy, setBusy] = useState(false);
    const [answer, setAnswer] = useState<KinEngineAnswer | null>(null);
    const tapFor = useMemo(
      () =>
        makeKinEngineTaps({
          newId: app.newId,
          online: () => app.kinHostConnected(environmentId),
          send: (ask) =>
            runKinCommand(app.registry, client.engineAct, {
              environmentId,
              input: { orgId, ...ask },
            }),
        }),
      [environmentId, orgId],
    );
    const act = async (commands: ReadonlyArray<KinEngineCommand>) => {
      setBusy(true);
      try {
        const said = await tapFor(commands).run();
        setAnswer(said);
        return said;
      } finally {
        setBusy(false);
      }
    };
    return { may, busy, answer, act, clear: () => setAnswer(null) };
  }

  return { useKinEngineSpaces, useKinEnginePage, useKinEngineList, useKinEngineAct };
}
