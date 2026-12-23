import type {
  KinEngineListBlock,
  KinEngineRow,
  KinEngineSavedView,
  KinEngineViewChoice,
  KinEngineViewDeleteInput,
  KinEngineViewKeepInput,
  KinEngineViewMode,
  KinEngineViewQueryInput,
  KinEngineViewQueryResult,
  KinEngineViewSaveInput,
  KinEngineViewSpec,
  KinEngineViewsListInput,
  KinEngineViewsState,
} from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";
import { useEffect, useRef, useState } from "react";

import type * as EnvironmentRegistry from "../../connection/registry.ts";
import { createKinRpcCommand } from "../kinAccess.ts";
import { kinListSend } from "../kinLists.ts";
import { runKinCommand } from "../kinRunCommand.ts";
import type { KinScreenTarget } from "../kinScreenReads.ts";
import { makeKinLiveHooks, type KinHookApp } from "../react/kinHookApp.ts";
import { kinSchedule } from "../react/kinPeopleHooks.ts";
import type { KinEngineListPlace } from "./hooks.ts";
import {
  KIN_VIEW_QUERY,
  kinBoardLane,
  kinHoldList,
  kinListCapabilities,
  kinListMore,
  kinPagesHeld,
  kinViewNarrowed,
  kinViewQuery,
  type KinViewQuery,
} from "./lists.ts";

const TYPING_MS = 250;
const NONE: ReadonlySet<string> = new Set();

export function makeKinEngineViewsClient<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
) {
  return {
    query: createKinRpcCommand<R, ER, "kin.engine.views.query", KinEngineViewQueryInput>(runtime, {
      label: "kin:engine:views:query",
      tag: "kin.engine.views.query",
    }),
    list: createKinRpcCommand<R, ER, "kin.engine.views.list", KinEngineViewsListInput>(runtime, {
      label: "kin:engine:views:list",
      tag: "kin.engine.views.list",
    }),
    save: createKinRpcCommand<R, ER, "kin.engine.views.save", KinEngineViewSaveInput>(runtime, {
      label: "kin:engine:views:save",
      tag: "kin.engine.views.save",
    }),
    remove: createKinRpcCommand<R, ER, "kin.engine.views.delete", KinEngineViewDeleteInput>(
      runtime,
      {
        label: "kin:engine:views:delete",
        tag: "kin.engine.views.delete",
      },
    ),
    keep: createKinRpcCommand<R, ER, "kin.engine.views.keep", KinEngineViewKeepInput>(runtime, {
      label: "kin:engine:views:keep",
      tag: "kin.engine.views.keep",
    }),
  };
}

interface QueryAnswer {
  readonly key: string;
  readonly pages: number;
  /** What it was read for and as of: a page read later belongs under it only while this holds. */
  readonly read: string;
  readonly block: KinEngineListBlock;
  readonly views: ReadonlyArray<KinEngineViewMode>;
  readonly boardBy: string | undefined;
  readonly calendarOn: string | undefined;
  readonly many: string;
}

interface QueryFailure {
  readonly key: string;
  readonly problem: string;
  readonly retry: boolean;
}

interface HeldRows {
  readonly key: string;
  readonly saves: number;
  readonly rows: ReadonlyArray<KinEngineRow>;
}

const storageKey = (orgId: string, viewer: string, place: KinEngineListPlace, blockId: string) =>
  `kin:engine:viewChoice:v1:${orgId}:${viewer}:${place.space}:${place.screen}:${blockId}`;

/** For an app with no `localStorage`: a list opened again starts as it was left. */
const choices = new Map<string, KinEngineViewChoice>();

function readLocalChoice(key: string | null): KinEngineViewChoice | null {
  if (key === null) return null;
  if (typeof globalThis.localStorage === "undefined") return choices.get(key) ?? null;
  try {
    const raw = globalThis.localStorage.getItem(key);
    return raw === null ? null : (JSON.parse(raw) as KinEngineViewChoice);
  } catch {
    return null;
  }
}

function writeLocalChoice(key: string | null, choice: KinEngineViewChoice) {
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

const sameSpec = (a: KinEngineViewSpec, b: KinEngineViewSpec) =>
  JSON.stringify(a) === JSON.stringify(b);

export function makeKinEngineViewsHooks<R, ER>(app: KinHookApp<R, ER>) {
  const client = makeKinEngineViewsClient(app.runtime);
  const { useKinLiveScope } = makeKinLiveHooks(app);

  /**
   * Full server-backed views controller for a Space list: all filter types, grouping, sorting,
   * cursor paging, rows/board/calendar/table switching, saved personal & shared views, and
   * persisted reader choice. Disabled when `place` is undefined (draft/static preview).
   */
  function useKinEngineViews(input: {
    readonly target: KinScreenTarget;
    readonly viewer: string;
    readonly place: KinEngineListPlace | undefined;
    readonly base: KinEngineListBlock;
    readonly seq: number;
    readonly start?: KinViewQuery | undefined;
    readonly saves: number;
    /** False while it stands behind another tab: its rows are read once `open` is called. */
    readonly shown?: boolean | undefined;
  }) {
    const { target, viewer, place, base, seq, saves } = input;
    const { environmentId, orgId } = target;
    const live = place !== undefined;
    const localKey =
      live && place.record === undefined ? storageKey(orgId, viewer, place, base.id) : null;
    const initialLocal = useRef(readLocalChoice(localKey));

    const [asked, setAsked] = useState<KinViewQuery>(() => ({
      ...(input.start ?? KIN_VIEW_QUERY),
      ...(initialLocal.current?.sort !== undefined && initialLocal.current.sort !== null
        ? { sort: initialLocal.current.sort }
        : {}),
      ...(initialLocal.current?.group !== undefined ? { group: initialLocal.current.group } : {}),
    }));
    const [pickedView, setPickedView] = useState<KinEngineViewMode | undefined>(
      () => initialLocal.current?.view,
    );
    const [activeViewId, setActiveViewId] = useState<string | null>(
      () => initialLocal.current?.viewId ?? null,
    );
    const [meta, setMeta] = useState<KinEngineViewsState | null>(null);
    const [metaKey, setMetaKey] = useState<string>("");
    const [pages, setPages] = useState(1);
    const [opened, setOpened] = useState(input.shown !== false);
    const [attempt, setAttempt] = useState(0);
    const [answer, setAnswer] = useState<QueryAnswer | null>(null);
    const answerRef = useRef<QueryAnswer | null>(null);
    const [failure, setFailure] = useState<QueryFailure | null>(null);
    const [held, setHeld] = useState<HeldRows | null>(null);
    const [saving, setSaving] = useState(false);
    const [saveProblem, setSaveProblem] = useState<string | null>(null);
    const appliedKeptRef = useRef<string | null>(null);
    const keptRef = useRef<string | null>(null);
    // Whoever left and came back sees what is true now, not what stood under their finger then.
    const { active } = useKinLiveScope(target);
    if (!active && held !== null) setHeld(null);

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

    const fallbackCaps = kinListCapabilities(base);
    const effectiveMeta = metaKey === placeKey ? meta : null;
    const views = effectiveMeta?.views ?? answer?.views ?? fallbackCaps.views;
    const boardBy = effectiveMeta?.boardBy ?? answer?.boardBy ?? fallbackCaps.boardBy;
    const calendarOn = effectiveMeta?.calendarOn ?? answer?.calendarOn ?? fallbackCaps.calendarOn;
    const many = effectiveMeta?.many ?? answer?.many ?? base.label.toLowerCase();
    const saved = effectiveMeta?.saved ?? [];
    const canShare = effectiveMeta?.canShare ?? false;

    const currentView: KinEngineViewMode =
      pickedView !== undefined && views.includes(pickedView) ? pickedView : (views[0] ?? "rows");

    const query = kinViewQuery(asked);
    // In board mode, always ask the server to group by the board lane field so lane counts cover all matches.
    const effectiveGroup =
      currentView === "board" ? kinBoardLane(base, query.group, boardBy) : query.group;
    const effectiveQuery: KinViewQuery = {
      ...query,
      ...(effectiveGroup === undefined ? {} : { group: effectiveGroup }),
    };
    const queryKey = JSON.stringify(effectiveQuery);
    const fullKey = `${placeKey}:${queryKey}`;
    const plain = queryKey === "{}";
    const later = base.later === true;
    const needsServerQuery =
      live &&
      (!plain ||
        pages > 1 ||
        (later && opened) ||
        (currentView === "board" && base.groups === undefined && boardBy !== undefined));

    const persistChoice = (choice: KinEngineViewChoice) => {
      if (!live) return;
      // Typing a search or ticking a filter changes nothing that is kept.
      const keeps = JSON.stringify([placeKey, choice]);
      if (keptRef.current === keeps) return;
      keptRef.current = keeps;
      writeLocalChoice(localKey, choice);
      void kinListSend({
        online: () => app.kinHostConnected(environmentId),
        send: () =>
          runKinCommand(app.registry, client.keep, {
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
        const result = await kinListSend({
          online: () => app.kinHostConnected(environmentId),
          send: () =>
            runKinCommand(app.registry, client.list, {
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
          const kept = result.value.kept;
          keptRef.current = JSON.stringify([placeKey, kept ?? {}]);
          if (kept !== undefined) {
            writeLocalChoice(localKey, kept);
            const matched =
              kept.viewId != null
                ? result.value.saved.find((one) => one.id === kept.viewId)
                : undefined;
            if (matched !== undefined) {
              setActiveViewId(matched.id);
              setAsked({
                ...(matched.spec.search === undefined ? {} : { search: matched.spec.search }),
                ...(matched.spec.filters === undefined ? {} : { filters: matched.spec.filters }),
                ...(matched.spec.sort === undefined ? {} : { sort: matched.spec.sort }),
                ...(matched.spec.group === undefined ? {} : { group: matched.spec.group }),
              });
              setPickedView(kept.view ?? matched.spec.view);
            } else {
              if (kept.view !== undefined) setPickedView(kept.view);
              if (kept.group !== undefined || (kept.sort !== undefined && kept.sort !== null)) {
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
      const wanted = JSON.parse(queryKey) as KinViewQuery;
      const fetchPage = (cursor: string | undefined, size?: number) =>
        kinListSend<KinEngineViewQueryResult>({
          online: () => app.kinHostConnected(environmentId),
          send: () =>
            runKinCommand(app.registry, client.query, {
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
        const read = JSON.stringify([fullKey, seq]);
        const already = kinPagesHeld(answerRef.current, { read, pages });
        let acc = already.block;
        let lastViews: ReadonlyArray<KinEngineViewMode> = fallbackCaps.views;
        let lastBoardBy = fallbackCaps.boardBy;
        let lastCalendarOn = fallbackCaps.calendarOn;
        let lastMany = base.label.toLowerCase();
        // What was read page by page is read again in as few asks as the host takes.
        const shown = answerRef.current;
        const again =
          acc === null && shown !== null && shown.key === fullKey && shown.pages > 1
            ? { rows: shown.block.rows.length, pages: Math.min(shown.pages, pages) }
            : { rows: 0, pages: already.pages };
        const unread = (held: KinEngineListBlock | null) => again.rows - (held?.rows.length ?? 0);
        let page = again.pages;
        while ((acc === null || acc.next !== undefined) && (unread(acc) > 0 || page < pages)) {
          const held: KinEngineListBlock | null = acc;
          const left = unread(held);
          if (left <= 0) page += 1;
          const res = await fetchPage(held?.next, left > 0 ? Math.min(MOST_ROWS, left) : undefined);
          if (!current) return;
          if (!res.ok) {
            setFailure({ key: fullKey, problem: res.problem, retry: res.retry !== false });
            return;
          }
          acc = held === null ? res.value.block : kinListMore(held, res.value.block);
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
      const cancel = kinSchedule(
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
      base,
      seq,
      attempt,
      environmentId,
      orgId,
      place?.space,
      place?.screen,
      place?.record,
    ]);

    const answered = answer?.key === fullKey ? answer : null;
    const newest = needsServerQuery ? (answered?.block ?? (plain && !later ? base : null)) : base;
    const failed = needsServerQuery && failure?.key === fullKey ? failure : null;
    const block = newest ?? answer?.block ?? base;
    const settled =
      held !== null && held.key === fullKey && held.saves === saves && newest !== null
        ? kinHoldList(held.rows, newest)
        : { block, fresh: 0, gone: NONE, moved: false };

    const activeView = saved.find((one) => one.id === activeViewId) ?? null;
    const currentSpec: KinEngineViewSpec = {
      ...query,
      ...(pickedView === undefined ? {} : { view: currentView }),
    };
    const dirty = activeView !== null && !sameSpec(activeView.spec, currentSpec);

    const setQuery = (next: KinViewQuery) => {
      setAsked(next);
      setPages(1);
      setHeld(null);
      setFailure(null);
      const clean = kinViewQuery(next);
      persistChoice({
        ...(activeViewId === null ? {} : { viewId: activeViewId }),
        ...(pickedView === undefined ? {} : { view: currentView }),
        ...(clean.group === undefined ? {} : { group: clean.group }),
        ...(clean.sort === undefined ? {} : { sort: clean.sort }),
      });
    };

    const setView = (next: KinEngineViewMode) => {
      setPickedView(next);
      setHeld(null);
      persistChoice({
        ...(activeViewId === null ? {} : { viewId: activeViewId }),
        view: next,
        ...(query.group === undefined ? {} : { group: query.group }),
        ...(query.sort === undefined ? {} : { sort: query.sort }),
      });
    };

    const applyView = (view: KinEngineSavedView | null) => {
      setPages(1);
      setHeld(null);
      setFailure(null);
      if (view === null) {
        setActiveViewId(null);
        setAsked(KIN_VIEW_QUERY);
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
    }): Promise<KinEngineSavedView | null> => {
      if (!live) return null;
      setSaving(true);
      setSaveProblem(null);
      const specToSave: KinEngineViewSpec = {
        ...query,
        view: currentView,
      };
      try {
        const result = await kinListSend({
          online: () => app.kinHostConnected(environmentId),
          send: () =>
            runKinCommand(app.registry, client.save, {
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
        setSaving(false);
      }
    };

    const deleteView = async (id: string): Promise<boolean> => {
      if (!live) return false;
      setSaving(true);
      setSaveProblem(null);
      try {
        const result = await kinListSend({
          online: () => app.kinHostConnected(environmentId),
          send: () =>
            runKinCommand(app.registry, client.remove, {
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
        setSaving(false);
      }
    };

    const clearNarrowing = () => {
      const { search: _s, filters: _f, ...rest } = asked;
      setQuery(rest);
    };

    return {
      ...settled,
      query: asked,
      setQuery,
      clearNarrowing,
      narrowed: kinViewNarrowed(query),
      loading: needsServerQuery && failed === null && (answered === null || answered.pages < pages),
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
        if ((held?.key !== fullKey || held.saves !== saves) && newest !== null)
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

  return { useKinEngineViews };
}
