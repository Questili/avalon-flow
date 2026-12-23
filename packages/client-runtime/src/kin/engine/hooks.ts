import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type {
  KinEngineDoable,
  KinEngineUnseen,
  KinAttachment,
  KinEngineCard,
  KinEngineCheckProgress,
  KinEngineCommand,
  KinEngineDraftCard,
  KinEngineDraftView,
  KinEngineListBlock,
  KinEnginePageInput,
  KinEnginePageView,
  KinEngineRow,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import type { M } from "gt-i18n";
import { useEffect, useMemo, useState } from "react";

import { makeKinLiveHooks, type KinHookApp } from "../react/kinHookApp.ts";
import { kinSchedule } from "../react/kinPeopleHooks.ts";
import type { KinScreenTarget } from "../kinScreenReads.ts";
import { squashAtomCommandFailure } from "../../state/runtime.ts";
import { kinFailure } from "../kinAnswers.ts";
import { kinListSend } from "../kinLists.ts";
import { runKinCommand } from "../kinRunCommand.ts";
import { kinWorkReadState } from "../kinWorkForms.ts";
import { KIN_ENGINE_COPY as COPY } from "./copy.ts";
import {
  kinFormBegun,
  kinFormGiven,
  kinFormTells,
  kinFormTold,
  type KinEngineDraft,
} from "./forms.ts";
import { makeKinEngineTaps, type KinEngineAnswer } from "./act.ts";
import { makeKinEngineClient } from "./engineClient.ts";
import { makeKinEngineLiveHooks } from "./live.ts";
import { kinPickRead, type KinPickNear } from "./picks.ts";
import { useKinPicks } from "./pickHooks.ts";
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
  readonly saves: number;
  readonly rows: ReadonlyArray<KinEngineRow>;
}
export interface KinEngineShown {
  readonly spaces: ReadonlyArray<KinEngineCard>;
  readonly drafts: ReadonlyArray<KinEngineDraftCard>;
  /** The host has not said yet, so none here doesn't mean none. */
  readonly waiting?: true;
}
type Read<A> = Atom.Atom<AsyncResult.AsyncResult<A, unknown>>;
const KIN_CHECK_STOPPED = "The check stopped before it finished. Try it again.";
const NONE: ReadonlySet<string> = new Set();
/** What a read holds now, without keeping it going. */
const heldAtom = Atom.family(<A>(source: Atom.Atom<A>) =>
  Atom.make((get) => get.once(source)).pipe(Atom.setIdleTTL(0)),
);
const waitingAtom: Read<never> = Atom.make(AsyncResult.initial<never, unknown>());
const TYPING_MS = 250;

/** The engine's Spaces on one app's client. Call once per app, as `makeKinSpaceHooks`. */
export function makeKinEngineHooks<R, ER>(app: KinHookApp<R, ER>) {
  const client = makeKinEngineClient(app.runtime);
  const {
    live,
    useKinEngineLook,
    useKinEngineRecordSight,
    useKinEngineSightChange,
    useKinEngineSinceLooked,
  } = makeKinEngineLiveHooks(app);
  const { useKinLiveScope } = makeKinLiveHooks(app);

  const nothing: KinEngineShown = { spaces: [], drafts: [], waiting: true };
  const shownAtom = Atom.family((key: string) => {
    const [environmentId, orgId] = JSON.parse(key) as [
      KinScreenTarget["environmentId"],
      KinScreenTarget["orgId"],
    ];
    return Atom.make((get): KinEngineShown => {
      const { viewer } = get(app.kinClient.liveViewer({ environmentId, orgId }));
      if (viewer === null) return nothing;
      const read = get(live.spaces({ environmentId, input: { orgId, viewer } }));
      const held = Option.getOrNull(AsyncResult.value(read));
      return held === null ? nothing : { spaces: held.spaces, drafts: held.drafts ?? [] };
    });
  });
  /** The Spaces this person may open and, for an owner, the drafts; none until the host answers. */
  const kinEngineShownAtom = ({ environmentId, orgId }: KinScreenTarget) =>
    shownAtom(JSON.stringify([environmentId, orgId]));

  /** Every Space a definition describes that this person may open. */
  function useKinEngineSpaces(target: KinScreenTarget) {
    const { environmentId, orgId } = target;
    const scope = useKinLiveScope(target);
    const atom: Read<{ readonly spaces: ReadonlyArray<KinEngineCard> }> =
      scope.viewer === null
        ? scope.atom
        : live.spaces({ environmentId, input: { orgId, viewer: scope.viewer } });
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
        : live.page({ environmentId, input: { ...ask, orgId, viewer: scope.viewer } });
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
    /** What it opens narrowed to, such as the words typed in the tab beside it. */
    start: KinListQuery = KIN_LIST_QUERY,
    /** How often this reader has saved something here: their own change shows at once. */
    saves = 0,
  ) {
    const { environmentId, orgId } = target;
    const { space, screen, record } = place;
    const [asked, setAsked] = useState<KinListQuery>(start);
    const [pages, setPages] = useState(1);
    const [attempt, setAttempt] = useState(0);
    const [answer, setAnswer] = useState<ListAnswer | null>(null);
    const [failure, setFailure] = useState<ListFailure | null>(null);
    const [held, setHeld] = useState<HeldRows | null>(null);
    // Whoever left and came back sees what is true now, not what stood under their finger then.
    const { active } = useKinLiveScope(target);
    if (!active && held !== null) setHeld(null);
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
      held !== null && held.key === key && held.saves === saves && newest !== null
        ? kinHoldList(held.rows, newest)
        : { block, fresh: 0, gone: NONE, moved: false };
    const meta: { readonly place?: KinEngineListPlace; readonly seq?: number } = { place, seq };
    return {
      ...settled,
      ...meta,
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
        if ((held?.key !== key || held.saves !== saves) && newest !== null)
          setHeld({ key, saves, rows: newest.rows });
      },
      showNew: () => setHeld(null),
    };
  }

  /** Records of one kind this person may link to, found by name. `saves` reads them again. */
  function useKinEngineOptions(
    target: KinScreenTarget,
    space: string,
    kind: string,
    saves = 0,
    near: KinPickNear = [],
  ) {
    const { environmentId, orgId } = target;
    return useKinPicks(
      (search) =>
        kinPickRead(
          (more) =>
            kinListSend({
              online: () => app.kinHostConnected(environmentId),
              send: () =>
                runKinCommand(app.registry, client.engineList, {
                  environmentId,
                  input: {
                    orgId,
                    space,
                    screen: "home",
                    block: `pick.${kind}`,
                    ...(search === "" ? {} : { search }),
                    ...more,
                  },
                }),
            }),
          near,
        ),
      JSON.stringify([environmentId, orgId, space, kind, saves, near]),
    );
  }

  /**
   * Beside a person picked in a form: that they can't open what they are being given. Nothing is
   * said until the host is sure, and nothing is refused.
   */
  function useKinEngineUnseen(
    target: KinScreenTarget,
    can: KinEngineDoable,
    draft: KinEngineDraft,
    id?: string,
  ) {
    const { environmentId, orgId } = target;
    const { viewer } = useKinLiveScope(target);
    const given = kinFormGiven(can, draft);
    const atom: Read<{ readonly people: ReadonlyArray<KinEngineUnseen> }> =
      viewer === null || given === null
        ? waitingAtom
        : client.engineUnseen({
            environmentId,
            input: { orgId, viewer, kind: can.kind, given, ...(id === undefined ? {} : { id }) },
          });
    const read = kinWorkReadState(useAtomValue(atom));
    return (field: string, m: M): string | null => {
      const held = draft[field];
      if (read._tag !== "ready" || given === null || typeof held !== "object") return null;
      const lines = read.value.people.flatMap(({ person, name, link }) =>
        !held.some((one) => one.id === person)
          ? []
          : [m(link === undefined ? COPY.cantOpen(name) : COPY.cantOpenLinked(name, link))],
      );
      return lines.length === 0 ? null : lines.join(" ");
    };
  }

  /**
   * What a form's fields start as from the records picked on it, such as the price of the item. A
   * step's form starts from what its own record already says.
   */
  function useKinEngineTold(
    target: KinScreenTarget,
    can: KinEngineDoable,
    draft: KinEngineDraft,
    row?: KinEngineRow,
  ): KinEngineDraft {
    const { environmentId, orgId } = target;
    const { viewer } = useKinLiveScope(target);
    const { kind, id } = can;
    const step = ["add", "edit", "reverse"].includes(id) ? undefined : id;
    const picked = JSON.stringify(
      step === undefined
        ? [...kinFormTells(can, draft)]
        : row === undefined || can.asks.length === 0
          ? []
          : [["", row.id]],
    );
    const atom = useMemo(
      () =>
        Atom.make((get) =>
          (JSON.parse(picked) as ReadonlyArray<readonly [string, string | null]>).map(
            ([link, record]) => {
              if (viewer === null || record === null) return [link, undefined] as const;
              const input = {
                orgId,
                viewer,
                kind,
                record,
                ...(step === undefined ? {} : { step }),
              };
              const read = kinWorkReadState(get(client.engineFormOn({ environmentId, input })));
              return [
                link,
                read._tag === "ready" ? read.value.options[0]?.doable : undefined,
              ] as const;
            },
          ),
        ),
      [environmentId, orgId, viewer, kind, picked, step],
    );
    const forms = new Map(useAtomValue(atom));
    return step === undefined ? kinFormTold(can, forms) : kinFormBegun(forms.get(""));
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
    const act = async (
      commands: ReadonlyArray<KinEngineCommand>,
      uploads?: ReadonlyArray<KinAttachment>,
    ) => {
      setBusy(true);
      try {
        const said = await tapFor(commands, uploads).run();
        setAnswer(said);
        return said;
      } finally {
        setBusy(false);
      }
    };
    return { may, busy, answer, act, clear: () => setAnswer(null) };
  }

  /**
   * A Space being built: where it stands, and its check. A check that is already running is
   * heard again by whoever comes back.
   */
  function useKinEngineDraft(target: KinScreenTarget, draftId: string) {
    const { environmentId, orgId } = target;
    const scope = useKinLiveScope(target);
    const [asked, setAsked] = useState<{ readonly rev: number; readonly ask: number } | null>(null);
    const { viewer } = scope;
    const draftAtom: Read<KinEngineDraftView> =
      viewer === null
        ? scope.atom
        : client.engineDraft({ environmentId, input: { orgId, draftId, viewer } });
    const draft = kinWorkReadState(useAtomValue(draftAtom));
    const refresh = useAtomRefresh(draftAtom);
    const shownRead: Read<unknown> =
      viewer === null ? scope.atom : live.spaces({ environmentId, input: { orgId, viewer } });
    const refreshShown = useAtomRefresh(shownRead);
    const mayDiscard = useAtomValue(client.engineDraftDiscard.permissionAtom(environmentId));
    const [discarding, setDiscarding] = useState(false);
    const view = draft._tag === "ready" ? draft.value : null;
    const wanted = asked !== null && asked.rev === view?.rev ? asked.ask : 0;
    const listens = viewer !== null && view !== null && (wanted > 0 || view.checking === true);
    const heard = useAtomValue(
      listens
        ? client.engineCheck({ environmentId, input: { orgId, draftId, viewer, ask: wanted } })
        : (waitingAtom as Read<KinEngineCheckProgress>),
    );
    const progress = Option.getOrNull(AsyncResult.value(heard));
    const failure =
      listens && progress?._tag !== "finished" && AsyncResult.isFailure(heard)
        ? kinFailure(squashAtomCommandFailure(heard), KIN_CHECK_STOPPED).text
        : null;
    const failed = failure !== null;
    const checkId = progress?._tag === "finished" ? progress.checkId : null;
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the host writes the card when a check it streams to us ends
    useEffect(() => {
      if (checkId !== null) refresh();
    }, [checkId, refresh]);
    return {
      draft,
      refresh,
      /** Null when no check is running and none was asked for here. */
      progress: failed ? null : progress,
      checking: listens && !failed && progress?._tag !== "finished",
      problem: failure,
      check: () => setAsked({ rev: view?.rev ?? 0, ask: (asked?.ask ?? 0) + 1 }),
      /** Reads again which Spaces and drafts there are. */
      refreshShown,
      mayDiscard,
      /** Stays true once it is gone: whoever discarded it is on their way out. */
      discarding,
      /** Resolves to why it is still there, or null once it is gone. */
      discard: async (rev: number) => {
        setDiscarding(true);
        const result = await kinListSend({
          online: () => app.kinHostConnected(environmentId),
          send: () =>
            runKinCommand(app.registry, client.engineDraftDiscard, {
              environmentId,
              input: { orgId, draftId, rev },
            }),
        });
        if (result.ok) {
          refreshShown();
          return null;
        }
        setDiscarding(false);
        refresh();
        return result.problem;
      },
    };
  }

  return {
    /** For `makeKinEngineGovernHooks`, so both hear one change stream. */
    engineDefinitions: live.definitions,
    kinEngineShownAtom,
    useKinEngineDraft,
    useKinEngineSpaces,
    useKinEnginePage,
    useKinEngineList,
    useKinEngineOptions,
    useKinEngineAct,
    useKinEngineUnseen,
    useKinEngineTold,
    useKinEngineLook,
    useKinEngineSinceLooked,
    useKinEngineRecordSight,
    useKinEngineSightChange,
  };
}
