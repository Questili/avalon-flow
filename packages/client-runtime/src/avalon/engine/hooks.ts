import { useAtomValue } from "@effect/atom-react";
import type { AvalonAttachment } from "@t3tools/contracts/avalonChat";
import type {
  AvalonEngineDoable,
  AvalonEngineUnseen,
  AvalonEngineCard,
  AvalonEngineCheckProgress,
  AvalonEngineCommand,
  AvalonEngineDraftCard,
  AvalonEngineDraftView,
  AvalonEnginePageInput,
  AvalonEnginePageView,
  AvalonEngineRow,
} from "@t3tools/contracts/avalonEngine";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type { M } from "gt-i18n";
import { useEffect, useMemo, useState } from "react";

import {
  makeAvalonLiveHooks,
  type AvalonHookApp,
  useAvalonReread,
} from "../react/avalonHookApp.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import { executeAtomQuery, squashAtomCommandFailure } from "../../state/runtime.ts";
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
  type AvalonToldForms,
} from "./forms.ts";
import { makeAvalonEngineTaps, type AvalonEngineAnswer } from "./act.ts";
import { makeAvalonEngineClient } from "./engineClient.ts";
import { makeAvalonEngineLiveHooks } from "./live.ts";
import { avalonOwnSaved, avalonOwnStarts } from "./own.ts";
import { avalonPickRead, type AvalonPickNear } from "./picks.ts";
import { useAvalonPicks } from "./pickHooks.ts";

/** Which list a hook reads: the page it is on and its block. */
export type AvalonEngineListPlace = Pick<AvalonEnginePageInput, "space" | "record"> & {
  readonly screen: string;
};
export interface AvalonEngineShown {
  readonly spaces: ReadonlyArray<AvalonEngineCard>;
  readonly drafts: ReadonlyArray<AvalonEngineDraftCard>;
  /** The host has not said yet, so none here doesn't mean none. */
  readonly waiting?: true;
}
type Read<A> = Atom.Atom<AsyncResult.AsyncResult<A, unknown>>;
const AVALON_CHECK_STOPPED = "Couldn't prepare this Space.";
/** What a read holds now, without keeping it going. */
const heldAtom = Atom.family(<A>(source: Atom.Atom<A>) =>
  Atom.make((get) => get.once(source)).pipe(Atom.setIdleTTL(0)),
);
const waitingAtom: Read<never> = Atom.make(AsyncResult.initial<never, unknown>());

/** The engine's Spaces on one app's client. Call once per app, as `makeAvalonSpaceHooks`. */
export function makeAvalonEngineHooks<R, ER>(app: AvalonHookApp<R, ER>) {
  const client = makeAvalonEngineClient(app.runtime);
  const { live } = makeAvalonEngineLiveHooks(app);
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
    const atom: Read<AvalonEnginePageView & { readonly readAt: number }> =
      scope.viewer === null
        ? scope.atom
        : live.page({ environmentId, input: { ...ask, orgId, viewer: scope.viewer } });
    const result = useAtomValue(scope.active ? atom : heldAtom(atom));
    return {
      ...avalonWorkReadState(result),
      viewer: scope.viewer,
      refresh: useAvalonReread(atom),
      prefetchRecord: (record: string) => {
        if (!scope.active || scope.viewer === null || !app.avalonHostConnected(environmentId))
          return;
        // A single read warms the page cache without keeping its live subscription mounted.
        void executeAtomQuery(
          app.registry,
          live.page({
            environmentId,
            input: { space: ask.space, record, orgId, viewer: scope.viewer },
          }),
          { signal: AbortSignal.timeout(5_000), reportFailure: false },
        );
      },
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
   * What a form's fields start as from the records picked on it, such as the price of the item, and
   * the form as it opens on each of them. A step's form starts from what its own record already says.
   */
  function useAvalonEngineTold(
    target: AvalonScreenTarget,
    can: AvalonEngineDoable,
    draft: AvalonEngineDraft,
    row?: AvalonEngineRow,
  ): { readonly starts: AvalonEngineDraft; readonly forms: AvalonToldForms } {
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
    const starts = step === undefined ? avalonFormTold(can, forms) : avalonFormBegun(forms.get(""));
    return { starts, forms };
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
      avalonOwnStarts(target, commands);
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
    useAvalonEngineOptions,
    useAvalonEngineAct,
    useAvalonEngineUnseen,
    useAvalonEngineTold,
  };
}
