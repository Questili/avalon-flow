import { useAtomValue } from "@effect/atom-react";
import type {
  AvalonEngineDoable,
  AvalonEngineUnseen,
  AvalonAttachment,
  AvalonEngineCard,
  AvalonEngineCheckProgress,
  AvalonEngineCommand,
  AvalonEngineDraftCard,
  AvalonEngineDraftView,
  AvalonEngineListBlock,
  AvalonEnginePageInput,
  AvalonEnginePageView,
  AvalonEngineRow,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import type { M } from "gt-i18n";
import { useEffect, useMemo, useState } from "react";

import {
  makeAvalonLiveHooks,
  type AvalonHookApp,
  useAvalonReread,
} from "../react/avalonHookApp.ts";
import { avalonSchedule } from "../react/avalonPeopleHooks.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import { squashAtomCommandFailure } from "../../state/runtime.ts";
import { avalonFailure } from "../avalonAnswers.ts";
import { avalonListSend } from "../avalonLists.ts";
import { runAvalonCommand } from "../avalonRunCommand.ts";
import { avalonWorkReadState } from "../avalonWorkForms.ts";
import { AVALON_ENGINE_COPY as COPY } from "./copy.ts";
import {
  avalonFormBegun,
  avalonFormGiven,
  avalonFormTells,
  avalonFormTold,
  type AvalonEngineDraft,
} from "./forms.ts";
import { makeAvalonEngineTaps, type AvalonEngineAnswer } from "./act.ts";
import { makeAvalonEngineClient } from "./engineClient.ts";
import { makeAvalonEngineLiveHooks } from "./live.ts";
import { avalonOwnSaved, avalonOwnStarts } from "./own.ts";
import { avalonPickRead, type AvalonPickNear } from "./picks.ts";
import { useAvalonPicks } from "./pickHooks.ts";
import {
  avalonHoldList,
  avalonListMore,
  avalonListNarrowed,
  avalonListQuery,
  AVALON_LIST_QUERY,
  type AvalonListQuery,
} from "./lists.ts";

/** Which list a hook reads: the page it is on and its block. */
export type AvalonEngineListPlace = Pick<AvalonEnginePageInput, "space" | "record"> & {
  readonly screen: string;
};
interface ListAnswer {
  readonly key: string;
  readonly pages: number;
  readonly block: AvalonEngineListBlock;
}
interface ListFailure {
  readonly key: string;
  readonly problem: string;
  readonly retry: boolean;
}
interface HeldRows {
  readonly key: string;
  readonly saves: number;
  readonly rows: ReadonlyArray<AvalonEngineRow>;
}
export interface AvalonEngineShown {
  readonly spaces: ReadonlyArray<AvalonEngineCard>;
  readonly drafts: ReadonlyArray<AvalonEngineDraftCard>;
  /** The host has not said yet, so none here doesn't mean none. */
  readonly waiting?: true;
}
type Read<A> = Atom.Atom<AsyncResult.AsyncResult<A, unknown>>;
const AVALON_CHECK_STOPPED = "Couldn't prepare this Space.";
const NONE: ReadonlySet<string> = new Set();
/** What a read holds now, without keeping it going. */
const heldAtom = Atom.family(<A>(source: Atom.Atom<A>) =>
  Atom.make((get) => get.once(source)).pipe(Atom.setIdleTTL(0)),
);
const waitingAtom: Read<never> = Atom.make(AsyncResult.initial<never, unknown>());
const TYPING_MS = 250;

/** The engine's Spaces on one app's client. Call once per app, as `makeAvalonSpaceHooks`. */
export function makeAvalonEngineHooks<R, ER>(app: AvalonHookApp<R, ER>) {
  const client = makeAvalonEngineClient(app.runtime);
  const { live, useAvalonEngineRecordSight, useAvalonEngineSightChange } =
    makeAvalonEngineLiveHooks(app);
  const { useAvalonLiveScope } = makeAvalonLiveHooks(app);

  const nothing: AvalonEngineShown = { spaces: [], drafts: [], waiting: true };
  const shownAtom = Atom.family((key: string) => {
    const [environmentId, orgId] = JSON.parse(key) as [
      AvalonScreenTarget["environmentId"],
      AvalonScreenTarget["orgId"],
    ];
    return Atom.make((get): AvalonEngineShown => {
      const { viewer } = get(app.avalonClient.liveViewer({ environmentId, orgId }));
      if (viewer === null) return nothing;
      const read = get(live.spaces({ environmentId, input: { orgId, viewer } }));
      const held = Option.getOrNull(AsyncResult.value(read));
      return held === null ? nothing : { spaces: held.spaces, drafts: held.drafts ?? [] };
    });
  });
  /** The Spaces this person may open and, for an owner, the drafts; none until the host answers. */
  const avalonEngineShownAtom = ({ environmentId, orgId }: AvalonScreenTarget) =>
    shownAtom(JSON.stringify([environmentId, orgId]));

  /** Every Space a definition describes that this person may open. */
  function useAvalonEngineSpaces(target: AvalonScreenTarget) {
    const { environmentId, orgId } = target;
    const scope = useAvalonLiveScope(target);
    const atom: Read<{ readonly spaces: ReadonlyArray<AvalonEngineCard> }> =
      scope.viewer === null
        ? scope.atom
        : live.spaces({ environmentId, input: { orgId, viewer: scope.viewer } });
    const result = useAtomValue(atom);
    return { ...avalonWorkReadState(result), refresh: useAvalonReread(atom) };
  }

  /**
   * One page, current while its screen is showing: the page last held at once, then a fresh one, and
   * again whenever something changes. Off screen it keeps what it shows and reads nothing.
   */
  function useAvalonEnginePage(
    target: AvalonScreenTarget,
    ask: Omit<AvalonEnginePageInput, "orgId">,
  ) {
    const { environmentId, orgId } = target;
    const scope = useAvalonLiveScope(target);
    const atom: Read<AvalonEnginePageView> =
      scope.viewer === null
        ? scope.atom
        : live.page({ environmentId, input: { ...ask, orgId, viewer: scope.viewer } });
    const result = useAtomValue(scope.active ? atom : heldAtom(atom));
    return {
      ...avalonWorkReadState(result),
      refresh: useAvalonReread(atom),
    };
  }

  /**
   * One list of a page, narrowed, sorted, grouped and read further as the reader asks. `page.seq` is
   * passed so a change reads a narrowed list again too. Call `hold` when a finger or pointer goes
   * down on the rows, or they are scrolled: from then on values change in place and `fresh` counts
   * what waits, until `showNew`.
   */
  function useAvalonEngineList(
    target: AvalonScreenTarget,
    place: AvalonEngineListPlace,
    base: AvalonEngineListBlock,
    seq: number,
    /** What it opens narrowed to, such as the words typed in the tab beside it. */
    start: AvalonListQuery = AVALON_LIST_QUERY,
    /** How often this reader has saved something here: their own change shows at once. */
    saves = 0,
  ) {
    const { environmentId, orgId } = target;
    const { space, screen, record } = place;
    const [asked, setAsked] = useState<AvalonListQuery>(start);
    const [pages, setPages] = useState(1);
    const [attempt, setAttempt] = useState(0);
    const [answer, setAnswer] = useState<ListAnswer | null>(null);
    const [failure, setFailure] = useState<ListFailure | null>(null);
    const [held, setHeld] = useState<HeldRows | null>(null);
    // Whoever left and came back sees what is true now, not what stood under their finger then.
    const { active } = useAvalonLiveScope(target);
    if (!active && held !== null) setHeld(null);
    const query = avalonListQuery(asked);
    const queryKey = JSON.stringify(query);
    const key = JSON.stringify([environmentId, orgId, space, screen, record, base.id, queryKey]);
    const plain = queryKey === "{}";
    const reads = !plain || pages > 1;
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the host again when the query, the page or its records change, and drops an answer to an older ask
    useEffect(() => {
      if (!reads) return;
      let current = true;
      const wanted = JSON.parse(queryKey) as AvalonListQuery;
      const read = async () => {
        let block = plain ? base : null;
        for (let page = plain ? 1 : 0; page < pages; page += 1) {
          if (block !== null && block.next === undefined) break;
          const cursor = block?.next;
          const result = await avalonListSend({
            online: () => app.avalonHostConnected(environmentId),
            send: () =>
              runAvalonCommand(app.registry, client.engineList, {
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
          block = block === null ? result.value : avalonListMore(block, result.value);
        }
        if (block === null) return;
        setFailure(null);
        setAnswer({ key, pages, block });
      };
      const cancel = avalonSchedule(() => void read(), wanted.search === undefined ? 0 : TYPING_MS);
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
        ? avalonHoldList(held.rows, newest)
        : { block, fresh: 0, gone: NONE, moved: false };
    const meta: { readonly place?: AvalonEngineListPlace; readonly seq?: number } = { place, seq };
    return {
      ...settled,
      ...meta,
      query: asked,
      setQuery: (next: AvalonListQuery) => {
        setAsked(next);
        setPages(1);
        setHeld(null);
        setFailure(null);
      },
      narrowed: avalonListNarrowed(query),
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
        if (
          (held?.key !== key || held.saves !== saves) &&
          newest !== null &&
          newest.rows.length > 0
        )
          setHeld({ key, saves, rows: newest.rows });
      },
      showNew: () => setHeld(null),
    };
  }

  /** Records of one kind this person may link to, found by name. `saves` reads them again. */
  function useAvalonEngineOptions(
    target: AvalonScreenTarget,
    space: string,
    kind: string,
    saves = 0,
    near: AvalonPickNear = [],
  ) {
    const { environmentId, orgId } = target;
    return useAvalonPicks(
      (search) =>
        avalonPickRead(
          (more) =>
            avalonListSend({
              online: () => app.avalonHostConnected(environmentId),
              send: () =>
                runAvalonCommand(app.registry, client.engineList, {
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
  function useAvalonEngineUnseen(
    target: AvalonScreenTarget,
    can: AvalonEngineDoable,
    draft: AvalonEngineDraft,
    id?: string,
  ) {
    const { environmentId, orgId } = target;
    const { viewer } = useAvalonLiveScope(target);
    const given = avalonFormGiven(can, draft);
    const atom: Read<{ readonly people: ReadonlyArray<AvalonEngineUnseen> }> =
      viewer === null || given === null
        ? waitingAtom
        : client.engineUnseen({
            environmentId,
            input: { orgId, viewer, kind: can.kind, given, ...(id === undefined ? {} : { id }) },
          });
    const read = avalonWorkReadState(useAtomValue(atom));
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
  function useAvalonEngineTold(
    target: AvalonScreenTarget,
    can: AvalonEngineDoable,
    draft: AvalonEngineDraft,
    row?: AvalonEngineRow,
  ): AvalonEngineDraft {
    const { environmentId, orgId } = target;
    const { viewer } = useAvalonLiveScope(target);
    const { kind, id } = can;
    const step = ["add", "edit", "reverse"].includes(id) ? undefined : id;
    const picked = JSON.stringify(
      step === undefined
        ? [...avalonFormTells(can, draft)]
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
              const read = avalonWorkReadState(get(client.engineFormOn({ environmentId, input })));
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
    return step === undefined ? avalonFormTold(can, forms) : avalonFormBegun(forms.get(""));
  }

  /** Sends what a person does. `busy` while one is on its way; a second tap then does nothing new. */
  function useAvalonEngineAct(target: AvalonScreenTarget) {
    const { environmentId, orgId } = target;
    const may = useAtomValue(client.engineAct.permissionAtom(environmentId));
    const [busy, setBusy] = useState(false);
    const [answer, setAnswer] = useState<AvalonEngineAnswer | null>(null);
    const tapFor = useMemo(
      () =>
        makeAvalonEngineTaps({
          newId: app.newId,
          online: () => app.avalonHostConnected(environmentId),
          send: (ask) =>
            runAvalonCommand(app.registry, client.engineAct, {
              environmentId,
              input: { orgId, ...ask },
            }),
        }),
      [environmentId, orgId],
    );
    const act = async (
      commands: ReadonlyArray<AvalonEngineCommand>,
      uploads?: ReadonlyArray<AvalonAttachment>,
      undoes?: number,
    ) => {
      setBusy(true);
      avalonOwnStarts(orgId, commands);
      try {
        const said = await tapFor(commands, uploads, undoes).run();
        if (said._tag === "done") avalonOwnSaved(app.registry, { environmentId, orgId }, said);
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
  function useAvalonEngineDraft(target: AvalonScreenTarget, draftId: string) {
    const { environmentId, orgId } = target;
    const scope = useAvalonLiveScope(target);
    const [asked, setAsked] = useState<{
      readonly savedAt: number | undefined;
      readonly ask: number;
    } | null>(null);
    const { viewer } = scope;
    const draftAtom: Read<AvalonEngineDraftView> =
      viewer === null
        ? scope.atom
        : client.engineDraft({ environmentId, input: { orgId, draftId, viewer } });
    const draft = avalonWorkReadState(useAtomValue(draftAtom));
    const refresh = useAvalonReread(draftAtom);
    const shownRead: Read<unknown> =
      viewer === null ? scope.atom : live.spaces({ environmentId, input: { orgId, viewer } });
    const refreshShown = useAvalonReread(shownRead);
    const mayDiscard = useAtomValue(client.engineDraftDiscard.permissionAtom(environmentId));
    const [discarding, setDiscarding] = useState(false);
    const view = draft._tag === "ready" ? draft.value : null;
    const wanted = asked !== null && asked.savedAt === view?.savedAt ? asked.ask : 0;
    const listens = viewer !== null && view !== null && (wanted > 0 || view.checking === true);
    const heard = useAtomValue(
      listens
        ? client.engineCheck({ environmentId, input: { orgId, draftId, viewer, ask: wanted } })
        : (waitingAtom as Read<AvalonEngineCheckProgress>),
    );
    const progress = Option.getOrNull(AsyncResult.value(heard));
    const failure =
      listens && progress?._tag !== "finished" && AsyncResult.isFailure(heard)
        ? avalonFailure(squashAtomCommandFailure(heard), AVALON_CHECK_STOPPED).text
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
      checking: listens && !failed && progress?._tag !== "finished",
      /** How far that check says it is, from 0 to 1. */
      checked: progress?._tag === "working" && progress.of > 0 ? progress.done / progress.of : 0,
      problem: failure,
      check: () => setAsked({ savedAt: view?.savedAt, ask: (asked?.ask ?? 0) + 1 }),
      /** Reads again which Spaces and drafts there are. */
      refreshShown,
      mayDiscard,
      /** Stays true once it is gone: whoever discarded it is on their way out. */
      discarding,
      /** Resolves to why it is still there, or null once it is gone. */
      discard: async (rev: number) => {
        setDiscarding(true);
        const result = await avalonListSend({
          online: () => app.avalonHostConnected(environmentId),
          send: () =>
            runAvalonCommand(app.registry, client.engineDraftDiscard, {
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
    /** For `makeAvalonEngineGovernHooks`, so both hear one change stream. */
    engineDefinitions: live.definitions,
    avalonEngineShownAtom,
    useAvalonEngineDraft,
    useAvalonEngineSpaces,
    useAvalonEnginePage,
    useAvalonEngineList,
    useAvalonEngineOptions,
    useAvalonEngineAct,
    useAvalonEngineUnseen,
    useAvalonEngineTold,
    useAvalonEngineRecordSight,
    useAvalonEngineSightChange,
  };
}
