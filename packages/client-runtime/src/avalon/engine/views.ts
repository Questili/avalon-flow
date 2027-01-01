import type { AvalonEngineListBlock, AvalonEngineRow } from "@t3tools/contracts/avalonEngine";
import type {
  AvalonEngineSavedView,
  AvalonEngineViewChoice,
  AvalonEngineViewDeleteInput,
  AvalonEngineViewKeepInput,
  AvalonEngineViewMode,
  AvalonEngineViewQueryInput,
  AvalonEngineViewQueryResult,
  AvalonEngineViewSaveInput,
  AvalonEngineViewSpec,
  AvalonEngineViewsListInput,
  AvalonEngineViewsState,
} from "@t3tools/contracts/avalonEngineViews";
import { useAtomValue } from "@effect/atom-react";
import type * as Atom from "effect/reactivity/Atom";
import { useEffect, useRef, useState } from "react";

import type * as EnvironmentRegistry from "../../connection/registry.ts";
import { createAvalonRpcCommand } from "../avalonAccess.ts";
import { avalonListSend } from "../avalonLists.ts";
import { runAvalonCommand } from "../avalonRunCommand.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import { makeAvalonLiveHooks, type AvalonHookApp } from "../react/avalonHookApp.ts";
import { avalonSchedule } from "../react/avalonPeopleHooks.ts";
import type { AvalonEngineListPlace } from "./hooks.ts";
import {
  AVALON_VIEW_QUERY,
  avalonBoardLane,
  avalonHoldList,
  avalonListCapabilities,
  avalonListMore,
  avalonPagesHeld,
  avalonViewNarrowed,
  avalonViewQuery,
  type AvalonViewQuery,
} from "./lists.ts";
import { avalonOwnSeqAtom } from "./own.ts";

const TYPING_MS = 250;
const NONE: ReadonlySet<string> = new Set();

export function makeAvalonEngineViewsClient<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
) {
  return {
    query: createAvalonRpcCommand<R, ER, "avalon.engine.views.query", AvalonEngineViewQueryInput>(
      runtime,
      {
        label: "avalon:engine:views:query",
        tag: "avalon.engine.views.query",
      },
    ),
    list: createAvalonRpcCommand<R, ER, "avalon.engine.views.list", AvalonEngineViewsListInput>(
      runtime,
      {
        label: "avalon:engine:views:list",
        tag: "avalon.engine.views.list",
      },
    ),
    save: createAvalonRpcCommand<R, ER, "avalon.engine.views.save", AvalonEngineViewSaveInput>(
      runtime,
      {
        label: "avalon:engine:views:save",
        tag: "avalon.engine.views.save",
      },
    ),
    remove: createAvalonRpcCommand<
      R,
      ER,
      "avalon.engine.views.delete",
      AvalonEngineViewDeleteInput
    >(runtime, {
      label: "avalon:engine:views:delete",
      tag: "avalon.engine.views.delete",
    }),
    keep: createAvalonRpcCommand<R, ER, "avalon.engine.views.keep", AvalonEngineViewKeepInput>(
      runtime,
      {
        label: "avalon:engine:views:keep",
        tag: "avalon.engine.views.keep",
      },
    ),
  };
}

interface QueryAnswer {
  readonly key: string;
  readonly pages: number;
  /** What it was read for and as of: a page read later belongs under it only while this holds. */
  readonly read: string;
  readonly block: AvalonEngineListBlock;
  readonly views: ReadonlyArray<AvalonEngineViewMode>;
  readonly boardBy: string | undefined;
  readonly calendarOn: string | undefined;
  readonly many: string;
}

/**
 * Strips rows, counts, totals, groups, and paging cursor from a list block when no answer
 * matching a non-plain or failed query has arrived yet, so rows from a prior query never leak
 * under a changed filter or search. Preserves `stopped` when failed so stacked pages keep the
 * list visible with its Retry UI.
 */
function avalonEmptyQueryBlock(
  base: AvalonEngineListBlock,
  stopped?: string | undefined,
): AvalonEngineListBlock {
  const {
    total: _total,
    groups: _groups,
    next: _next,
    later: _later,
    stopped: _stopped,
    ...rest
  } = base;
  return {
    ...rest,
    rows: [],
    count: 0,
    ...(stopped === undefined ? {} : { stopped }),
  };
}

/**
 * Resolves the block for `fullKey`. Keeps `base` for plain `later`/`stopped` blocks (preserving tab
 * counts and Retry visibility), retains same-key answers, and clears rows on unmatched queries.
 */
export function avalonViewBlock(input: {
  readonly base: AvalonEngineListBlock;
  readonly fullKey: string;
  readonly needsServerQuery: boolean;
  readonly plain: boolean;
  readonly later: boolean;
  readonly answer: { readonly key: string; readonly block: AvalonEngineListBlock } | null;
  readonly failedProblem?: string | undefined;
}): {
  readonly block: AvalonEngineListBlock;
  readonly newest: AvalonEngineListBlock | null;
  readonly matched: boolean;
} {
  const { base, fullKey, needsServerQuery, plain, later, answer, failedProblem } = input;
  const answered = answer?.key === fullKey ? answer : null;
  const baseMatches = plain && !later && base.stopped === undefined;
  if (!needsServerQuery) {
    if (baseMatches) return { block: base, newest: base, matched: true };
    if (plain && (later || base.stopped !== undefined) && failedProblem === undefined) {
      return { block: base, newest: null, matched: false };
    }
    return {
      block: avalonEmptyQueryBlock(base, failedProblem ?? base.stopped),
      newest: null,
      matched: false,
    };
  }
  const newest = answered?.block ?? (baseMatches ? base : null);
  if (newest !== null) return { block: newest, newest, matched: true };
  if (plain && (later || base.stopped !== undefined) && failedProblem === undefined) {
    return { block: base, newest: null, matched: false };
  }
  return {
    block: avalonEmptyQueryBlock(base, failedProblem),
    newest: null,
    matched: false,
  };
}

export interface AvalonKeptHydration {
  readonly applyQuery: boolean;
  readonly applyView: boolean;
}

/**
 * Decides whether a late initial metadata reply may apply the server's kept choice without
 * overwriting newer user edits to the query/filters/search or view mode.
 */
export function avalonKeptHydration(edited: {
  readonly query: boolean;
  readonly view: boolean;
}): AvalonKeptHydration {
  return { applyQuery: !edited.query, applyView: !edited.view };
}

interface QueryFailure {
  readonly key: string;
  readonly problem: string;
  readonly retry: boolean;
}

export interface AvalonListRead {
  readonly base: unknown;
  readonly seq: number;
  /** The reader's own newest save, whose rows were asked for without waiting for the page. */
  readonly own: number;
  /** Moves when the list has to be read. */
  readonly n: number;
}

/**
 * The next read of a list, or the same one while nothing asks for another. The reader's own save asks
 * for its rows beside the page rather than after it, and the page that then arrives with that save
 * doesn't ask again unless the earlier read failed.
 */
export function avalonListRead(
  last: AvalonListRead,
  now: Omit<AvalonListRead, "n"> & { readonly failed?: boolean | undefined },
): AvalonListRead {
  if (last.base === now.base && last.seq === now.seq && last.own === now.own) return last;
  const ahead = now.own > last.own && now.own > now.seq;
  const caughtUp = now.failed !== true && now.seq > last.seq && now.seq <= last.own;
  const moved = last.base !== now.base || last.seq !== now.seq;
  return {
    base: now.base,
    seq: now.seq,
    own: now.own,
    n: ahead || (moved && !caughtUp) ? last.n + 1 : last.n,
  };
}

interface HeldRows {
  readonly key: string;
  readonly saves: number;
  readonly rows: ReadonlyArray<AvalonEngineRow>;
}

export const avalonViewChoiceKey = (
  { environmentId, orgId }: AvalonScreenTarget,
  viewer: string,
  place: AvalonEngineListPlace,
  blockId: string,
) =>
  `avalon:engine:viewChoice:v2:${JSON.stringify([environmentId, orgId, viewer, place.space, place.screen, blockId])}`;

/** For an app with no `localStorage`: a list opened again starts as it was left. */
const choices = new Map<string, AvalonEngineViewChoice>();

function readLocalChoice(key: string | null): AvalonEngineViewChoice | null {
  if (key === null) return null;
  if (typeof globalThis.localStorage === "undefined") return choices.get(key) ?? null;
  try {
    const raw = globalThis.localStorage.getItem(key);
    return raw === null ? null : (JSON.parse(raw) as AvalonEngineViewChoice);
  } catch {
    return null;
  }
}

function writeLocalChoice(key: string | null, choice: AvalonEngineViewChoice) {
  if (key === null) return;
  if (typeof globalThis.localStorage === "undefined") return void choices.set(key, choice);
  try {
    if (Object.keys(choice).length === 0) globalThis.localStorage.removeItem(key);
    else globalThis.localStorage.setItem(key, JSON.stringify(choice));
  } catch {
    // Ignore storage quota / private mode failures.
  }
}

/** The most rows the host gives in one answer. */
const MOST_ROWS = 200;

const sameSpec = (a: AvalonEngineViewSpec, b: AvalonEngineViewSpec) =>
  JSON.stringify(a) === JSON.stringify(b);

export function makeAvalonEngineViewsHooks<R, ER>(app: AvalonHookApp<R, ER>) {
  const client = makeAvalonEngineViewsClient(app.runtime);
  const { useAvalonLiveScope } = makeAvalonLiveHooks(app);

  /**
   * Full server-backed views controller for a Space list: all filter types, grouping, sorting,
   * cursor paging, rows/board/calendar/table switching, saved personal & shared views, and
   * persisted reader choice. Disabled when `place` is undefined (draft/static preview).
   */
  function useAvalonEngineViews(input: {
    readonly target: AvalonScreenTarget;
    readonly viewer: string;
    readonly place: AvalonEngineListPlace | undefined;
    readonly base: AvalonEngineListBlock;
    readonly seq: number;
    readonly start?: AvalonViewQuery | undefined;
    readonly saves: number;
    /** False while it stands behind another tab: its rows are read once `open` is called. */
    readonly shown?: boolean | undefined;
  }) {
    const { target, viewer, place, base, seq, saves } = input;
    const { environmentId, orgId } = target;
    const live = place !== undefined;
    const localKey =
      live && place.record === undefined
        ? avalonViewChoiceKey(target, viewer, place, base.id)
        : null;
    const initialLocal = useRef(readLocalChoice(localKey));

    const [asked, setAsked] = useState<AvalonViewQuery>(() => ({
      ...(input.start ?? AVALON_VIEW_QUERY),
      ...(initialLocal.current?.sort !== undefined && initialLocal.current.sort !== null
        ? { sort: initialLocal.current.sort }
        : {}),
      ...(initialLocal.current?.group !== undefined ? { group: initialLocal.current.group } : {}),
    }));
    const [pickedView, setPickedView] = useState<AvalonEngineViewMode | undefined>(
      () => initialLocal.current?.view,
    );
    const [activeViewId, setActiveViewId] = useState<string | null>(
      () => initialLocal.current?.viewId ?? null,
    );
    const [meta, setMeta] = useState<AvalonEngineViewsState | null>(null);
    const [metaKey, setMetaKey] = useState<string>("");
    const [pages, setPages] = useState(1);
    const [blockId, setBlockId] = useState(base.id);
    const [opened, setOpened] = useState(input.shown !== false);
    const [attempt, setAttempt] = useState(0);
    const [answer, setAnswer] = useState<QueryAnswer | null>(null);
    const answerRef = useRef<QueryAnswer | null>(null);
    const [failure, setFailure] = useState<QueryFailure | null>(null);
    const [held, setHeld] = useState<HeldRows | null>(null);
    const [saving, setSaving] = useState(false);
    const savingRef = useRef(false);
    const [saveProblem, setSaveProblem] = useState<string | null>(null);
    const appliedKeptRef = useRef<string | null>(null);
    const keptRef = useRef<string | null>(null);
    const userEditedRef = useRef<{
      readonly placeKey: string;
      readonly query: boolean;
      readonly view: boolean;
    } | null>(null);
    // Whoever left and came back sees what is true now, not what stood under their finger then.
    const { active } = useAvalonLiveScope(target);
    if (!active && held !== null) setHeld(null);

    // One that shows another list now starts as that one was left.
    if (blockId !== base.id) {
      const kept = readLocalChoice(localKey);
      setBlockId(base.id);
      setAsked({
        ...(kept?.sort === undefined || kept.sort === null ? {} : { sort: kept.sort }),
        ...(kept?.group === undefined ? {} : { group: kept.group }),
      });
      setPickedView(kept?.view);
      setActiveViewId(kept?.viewId ?? null);
      setPages(1);
      setOpened(input.shown !== false);
      setHeld(null);
      setFailure(null);
    }

    const placeKey = live
      ? JSON.stringify([
          environmentId,
          orgId,
          viewer,
          place.space,
          place.screen,
          place.record,
          base.id,
        ])
      : "";

    const fallbackCaps = avalonListCapabilities(base);
    const effectiveMeta = metaKey === placeKey ? meta : null;
    const views = effectiveMeta?.views ?? answer?.views ?? fallbackCaps.views;
    const boardBy = effectiveMeta?.boardBy ?? answer?.boardBy ?? fallbackCaps.boardBy;
    const calendarOn = effectiveMeta?.calendarOn ?? answer?.calendarOn ?? fallbackCaps.calendarOn;
    const many = effectiveMeta?.many ?? answer?.many ?? base.label.toLowerCase();
    const saved = effectiveMeta?.saved ?? [];
    const canShare = effectiveMeta?.canShare ?? false;

    const currentView: AvalonEngineViewMode =
      pickedView !== undefined && views.includes(pickedView) ? pickedView : (views[0] ?? "rows");

    const query = avalonViewQuery(asked);
    // In board mode, always ask the server to group by the board lane field so lane counts cover all matches.
    const effectiveGroup =
      currentView === "board" ? avalonBoardLane(base, query.group, boardBy) : query.group;
    const effectiveQuery: AvalonViewQuery = {
      ...query,
      ...(effectiveGroup === undefined ? {} : { group: effectiveGroup }),
    };
    const queryKey = JSON.stringify(effectiveQuery);
    const fullKey = `${placeKey}:${queryKey}`;
    const ownSeq = useAtomValue(avalonOwnSeqAtom(environmentId, orgId));
    const [lastRead, setLastRead] = useState<AvalonListRead>({ base, seq, own: ownSeq, n: 0 });
    const read = avalonListRead(lastRead, {
      base,
      seq,
      own: active ? ownSeq : lastRead.own,
      failed: failure?.key === fullKey,
    });
    if (read !== lastRead) {
      setLastRead(read);
      if (read.n !== lastRead.n && failure?.key === fullKey) setFailure(null);
    }
    const turn = read.n;
    const plain = queryKey === "{}";
    const later = base.later === true;
    const needsServerQuery =
      live &&
      (!plain ||
        pages > 1 ||
        (later && opened) ||
        (base.stopped !== undefined && attempt > 0) ||
        (currentView === "board" && base.groups === undefined && boardBy !== undefined));

    const persistChoice = (choice: AvalonEngineViewChoice) => {
      if (!live) return;
      // Typing a search or ticking a filter changes nothing that is kept.
      const keeps = JSON.stringify([placeKey, choice]);
      if (keptRef.current === keeps) return;
      keptRef.current = keeps;
      writeLocalChoice(localKey, choice);
      void avalonListSend({
        online: () => app.avalonHostConnected(environmentId),
        send: () =>
          runAvalonCommand(app.registry, client.keep, {
            environmentId,
            input: {
              orgId,
              space: place.space,
              screen: place.screen,
              ...(place.record === undefined ? {} : { record: place.record }),
              block: base.id,
              choice,
            },
          }),
      }).then((kept) => {
        if (!kept.ok) keptRef.current = null;
      });
    };

    // Load saved views, capabilities, and the viewer's kept choice from the server.
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads saved views and kept preference from the host for this list
    useEffect(() => {
      if (!live || !opened) return;
      let current = true;
      const loadMeta = async () => {
        const result = await avalonListSend({
          online: () => app.avalonHostConnected(environmentId),
          send: () =>
            runAvalonCommand(app.registry, client.list, {
              environmentId,
              input: {
                orgId,
                space: place.space,
                screen: place.screen,
                ...(place.record === undefined ? {} : { record: place.record }),
                block: base.id,
              },
            }),
        });
        if (!current || !result.ok) return;
        setMeta(result.value);
        setMetaKey(placeKey);
        if (appliedKeptRef.current !== placeKey) {
          appliedKeptRef.current = placeKey;
          const edited =
            userEditedRef.current?.placeKey === placeKey
              ? userEditedRef.current
              : {
                  query: input.start !== undefined && avalonViewNarrowed(input.start),
                  view: false,
                };
          const hydrate = avalonKeptHydration(edited);
          const kept = result.value.kept;
          if (hydrate.applyQuery && hydrate.applyView) {
            keptRef.current = JSON.stringify([placeKey, kept ?? {}]);
          }
          if (kept !== undefined) {
            if (hydrate.applyQuery && hydrate.applyView) writeLocalChoice(localKey, kept);
            const matched =
              kept.viewId != null
                ? result.value.saved.find((one) => one.id === kept.viewId)
                : undefined;
            if (matched !== undefined) {
              if (hydrate.applyQuery) {
                setActiveViewId(matched.id);
                setAsked({
                  ...(matched.spec.search === undefined ? {} : { search: matched.spec.search }),
                  ...(matched.spec.filters === undefined ? {} : { filters: matched.spec.filters }),
                  ...(matched.spec.sort === undefined ? {} : { sort: matched.spec.sort }),
                  ...(matched.spec.group === undefined ? {} : { group: matched.spec.group }),
                });
              }
              if (hydrate.applyView) setPickedView(kept.view ?? matched.spec.view);
            } else {
              if (hydrate.applyView && kept.view !== undefined) setPickedView(kept.view);
              if (
                hydrate.applyQuery &&
                (kept.group !== undefined || (kept.sort !== undefined && kept.sort !== null))
              ) {
                setAsked((prev) => ({
                  ...prev,
                  ...(kept.group !== undefined ? { group: kept.group } : {}),
                  ...(kept.sort !== undefined && kept.sort !== null ? { sort: kept.sort } : {}),
                }));
              }
            }
          }
        }
      };
      void loadMeta();
      return () => {
        current = false;
      };
    }, [
      live,
      opened,
      placeKey,
      environmentId,
      orgId,
      place?.space,
      place?.screen,
      place?.record,
      base.id,
      // A page kept on the device shows before its host answers; the host's own read asks again.
      base,
      seq,
    ]);

    // Execute the viewer-SQL list query on the server whenever filters, search, sort, group, page, or data seq change.
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- queries the host via viewer SQL when filters, sort, group, page or records change
    useEffect(() => {
      if (!needsServerQuery || !live) return;
      let current = true;
      const wanted = JSON.parse(queryKey) as AvalonViewQuery;
      const fetchPage = (cursor: string | undefined, size?: number) =>
        avalonListSend<AvalonEngineViewQueryResult>({
          online: () => app.avalonHostConnected(environmentId),
          send: () =>
            runAvalonCommand(app.registry, client.query, {
              environmentId,
              input: {
                orgId,
                space: place.space,
                screen: place.screen,
                ...(place.record === undefined ? {} : { record: place.record }),
                block: base.id,
                ...(wanted.search === undefined ? {} : { search: wanted.search }),
                ...(wanted.filters === undefined ? {} : { filters: wanted.filters }),
                ...(wanted.sort === undefined ? {} : { sort: wanted.sort }),
                ...(wanted.group === undefined ? {} : { group: wanted.group }),
                ...(cursor === undefined ? {} : { cursor }),
                ...(size === undefined ? {} : { size }),
              },
            }),
        });
      const runQuery = async () => {
        const read = JSON.stringify([fullKey, turn, attempt]);
        const already = avalonPagesHeld(answerRef.current, { read, pages });
        let acc = already.block;
        let lastViews: ReadonlyArray<AvalonEngineViewMode> = fallbackCaps.views;
        let lastBoardBy = fallbackCaps.boardBy;
        let lastCalendarOn = fallbackCaps.calendarOn;
        let lastMany = base.label.toLowerCase();
        // What was read page by page is read again in as few asks as the host takes.
        const shown = answerRef.current;
        const again =
          acc === null && shown !== null && shown.key === fullKey && shown.pages > 1
            ? { rows: shown.block.rows.length, pages: Math.min(shown.pages, pages) }
            : { rows: 0, pages: already.pages };
        const unread = (held: AvalonEngineListBlock | null) =>
          again.rows - (held?.rows.length ?? 0);
        let page = again.pages;
        while ((acc === null || acc.next !== undefined) && (unread(acc) > 0 || page < pages)) {
          const held: AvalonEngineListBlock | null = acc;
          const left = unread(held);
          if (left <= 0) page += 1;
          const res = await fetchPage(held?.next, left > 0 ? Math.min(MOST_ROWS, left) : undefined);
          if (!current) return;
          if (!res.ok) {
            setFailure({ key: fullKey, problem: res.problem, retry: res.retry !== false });
            return;
          }
          acc = held === null ? res.value.block : avalonListMore(held, res.value.block);
          lastViews = res.value.views;
          lastBoardBy = res.value.boardBy;
          lastCalendarOn = res.value.calendarOn;
          lastMany = res.value.many;
        }
        if (acc === null) return;
        setFailure(null);
        const next: QueryAnswer = {
          key: fullKey,
          pages,
          read,
          block: acc,
          views: lastViews,
          boardBy: lastBoardBy,
          calendarOn: lastCalendarOn,
          many: lastMany,
        };
        answerRef.current = next;
        setAnswer(next);
      };
      const cancel = avalonSchedule(
        () => void runQuery(),
        wanted.search === undefined ? 0 : TYPING_MS,
      );
      return () => {
        current = false;
        cancel();
      };
    }, [
      needsServerQuery,
      live,
      pages,
      fullKey,
      queryKey,
      base.id,
      turn,
      attempt,
      environmentId,
      orgId,
      place?.space,
      place?.screen,
      place?.record,
    ]);

    const answered = answer?.key === fullKey ? answer : null;
    const failed = needsServerQuery
      ? failure?.key === fullKey
        ? failure
        : null
      : base.stopped === undefined
        ? null
        : { problem: base.stopped, retry: true };
    const { block, newest, matched } = avalonViewBlock({
      base,
      fullKey,
      needsServerQuery,
      plain,
      later,
      answer,
      failedProblem: failed?.problem,
    });
    const settled =
      held !== null && held.key === fullKey && held.saves === saves && newest !== null
        ? avalonHoldList(held.rows, newest)
        : { block, fresh: 0, gone: NONE, moved: false };

    const activeView = saved.find((one) => one.id === activeViewId) ?? null;
    const currentSpec: AvalonEngineViewSpec = {
      ...query,
      ...(pickedView === undefined ? {} : { view: currentView }),
    };
    const dirty = activeView !== null && !sameSpec(activeView.spec, currentSpec);

    const markEdited = (kind: { readonly query?: boolean; readonly view?: boolean }) => {
      const prev =
        userEditedRef.current?.placeKey === placeKey
          ? userEditedRef.current
          : { placeKey, query: false, view: false };
      userEditedRef.current = {
        placeKey,
        query: prev.query || kind.query === true,
        view: prev.view || kind.view === true,
      };
    };

    const setQuery = (next: AvalonViewQuery) => {
      markEdited({ query: true });
      setAsked(next);
      setPages(1);
      setHeld(null);
      setFailure(null);
      const clean = avalonViewQuery(next);
      // Search and filter edits never change what is kept; avoid overwriting a not-yet-loaded view choice.
      if (
        clean.group !== query.group ||
        JSON.stringify(clean.sort) !== JSON.stringify(query.sort)
      ) {
        persistChoice({
          ...(activeViewId === null ? {} : { viewId: activeViewId }),
          ...(pickedView === undefined ? {} : { view: currentView }),
          ...(clean.group === undefined ? {} : { group: clean.group }),
          ...(clean.sort === undefined ? {} : { sort: clean.sort }),
        });
      }
    };

    const setView = (next: AvalonEngineViewMode) => {
      markEdited({ view: true });
      setPickedView(next);
      setHeld(null);
      persistChoice({
        ...(activeViewId === null ? {} : { viewId: activeViewId }),
        view: next,
        ...(query.group === undefined ? {} : { group: query.group }),
        ...(query.sort === undefined ? {} : { sort: query.sort }),
      });
    };

    const applyView = (view: AvalonEngineSavedView | null) => {
      markEdited({ query: true, view: true });
      setPages(1);
      setHeld(null);
      setFailure(null);
      if (view === null) {
        setActiveViewId(null);
        setAsked(AVALON_VIEW_QUERY);
        setPickedView(undefined);
        persistChoice({});
        return;
      }
      setActiveViewId(view.id);
      setAsked({
        ...(view.spec.search === undefined ? {} : { search: view.spec.search }),
        ...(view.spec.filters === undefined ? {} : { filters: view.spec.filters }),
        ...(view.spec.sort === undefined ? {} : { sort: view.spec.sort }),
        ...(view.spec.group === undefined ? {} : { group: view.spec.group }),
      });
      setPickedView(view.spec.view);
      persistChoice({
        viewId: view.id,
        ...(view.spec.view === undefined ? {} : { view: view.spec.view }),
        ...(view.spec.group === undefined ? {} : { group: view.spec.group }),
        ...(view.spec.sort === undefined ? {} : { sort: view.spec.sort }),
      });
    };

    const saveView = async (params: {
      readonly id?: string | undefined;
      readonly name: string;
      readonly shared: boolean;
    }): Promise<AvalonEngineSavedView | null> => {
      if (!live || savingRef.current) return null;
      markEdited({ query: true, view: true });
      savingRef.current = true;
      setSaving(true);
      setSaveProblem(null);
      const specToSave: AvalonEngineViewSpec = {
        ...query,
        view: currentView,
      };
      try {
        const result = await avalonListSend({
          online: () => app.avalonHostConnected(environmentId),
          send: () =>
            runAvalonCommand(app.registry, client.save, {
              environmentId,
              input: {
                orgId,
                space: place.space,
                screen: place.screen,
                ...(place.record === undefined ? {} : { record: place.record }),
                block: base.id,
                ...(params.id === undefined ? {} : { id: params.id }),
                name: params.name.trim(),
                shared: params.shared,
                spec: specToSave,
              },
            }),
        });
        if (!result.ok) {
          setSaveProblem(result.problem);
          return null;
        }
        const savedOne = result.value;
        setMeta((prev) =>
          prev === null
            ? null
            : {
                ...prev,
                saved: [...prev.saved.filter((one) => one.id !== savedOne.id), savedOne].sort(
                  (a, b) => Number(b.shared) - Number(a.shared) || a.name.localeCompare(b.name),
                ),
              },
        );
        setActiveViewId(savedOne.id);
        persistChoice({
          viewId: savedOne.id,
          view: currentView,
          ...(query.group === undefined ? {} : { group: query.group }),
          ...(query.sort === undefined ? {} : { sort: query.sort }),
        });
        return savedOne;
      } finally {
        savingRef.current = false;
        setSaving(false);
      }
    };

    const deleteView = async (id: string): Promise<boolean> => {
      if (!live || savingRef.current) return false;
      savingRef.current = true;
      setSaving(true);
      setSaveProblem(null);
      try {
        const result = await avalonListSend({
          online: () => app.avalonHostConnected(environmentId),
          send: () =>
            runAvalonCommand(app.registry, client.remove, {
              environmentId,
              input: {
                orgId,
                space: place.space,
                screen: place.screen,
                ...(place.record === undefined ? {} : { record: place.record }),
                block: base.id,
                id,
              },
            }),
        });
        if (!result.ok) {
          setSaveProblem(result.problem);
          return false;
        }
        setMeta((prev) =>
          prev === null ? null : { ...prev, saved: prev.saved.filter((one) => one.id !== id) },
        );
        if (activeViewId === id) {
          setActiveViewId(null);
          persistChoice({
            ...(pickedView === undefined ? {} : { view: currentView }),
            ...(query.group === undefined ? {} : { group: query.group }),
            ...(query.sort === undefined ? {} : { sort: query.sort }),
          });
        }
        return true;
      } finally {
        savingRef.current = false;
        setSaving(false);
      }
    };

    const clearNarrowing = () => {
      const { search: _s, filters: _f, ...rest } = asked;
      setQuery(rest);
    };

    return {
      ...settled,
      matched,
      query: asked,
      setQuery,
      clearNarrowing,
      narrowed: avalonViewNarrowed(query),
      loading: needsServerQuery && failed === null && (answered === null || answered.pages < pages),
      failed: failed === null ? null : { problem: failed.problem, retry: failed.retry },
      retry: () => {
        setFailure(null);
        setAttempt((n) => n + 1);
      },
      /** Releases held rows and asks the host again when this list runs its own query. */
      refresh: () => {
        setHeld(null);
        setFailure(null);
        if (needsServerQuery || base.stopped !== undefined) setAttempt((n) => n + 1);
      },
      more:
        !matched || settled.block.next === undefined
          ? null
          : () => {
              setHeld(null);
              setPages((answered?.pages ?? 1) + 1);
            },
      hold: () => {
        // One with no rows, or behind a tab not opened yet, has nothing to keep in place.
        if (newest === null || newest.rows.length === 0) return;
        if (held?.key !== fullKey || held.saves !== saves)
          setHeld({ key: fullKey, saves, rows: newest.rows });
      },
      showNew: () => setHeld(null),
      /** Reads what it holds, for one that stood behind another tab. */
      open: () => setOpened(true),
      // View modes & saved views
      live,
      views,
      view: currentView,
      setView,
      boardBy,
      calendarOn,
      many,
      saved,
      canShare,
      activeView,
      dirty,
      applyView,
      saveView,
      deleteView,
      saving,
      saveProblem,
      clearSaveProblem: () => setSaveProblem(null),
    };
  }

  return { useAvalonEngineViews };
}
