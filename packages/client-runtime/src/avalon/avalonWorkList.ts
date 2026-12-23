import {
  avalonPatchWorkPage,
  avalonWorkHeldPage,
  type EnvironmentId,
  type AvalonOrgId,
  type AvalonPersonId,
  type AvalonWorkPrincipal,
  type AvalonPartiesInput,
  type AvalonPartiesResult,
  type AvalonProjectsInput,
  type AvalonProjectsResult,
  type AvalonRecord,
  type AvalonWorkHeldPage,
  type AvalonWorkListInput,
  type AvalonWorkListResult,
  type AvalonWorkMoveCounts,
  type AvalonWorkRowMove,
  type AvalonWorkRows,
} from "@t3tools/contracts";
import type * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import { AsyncResult, type Atom, type AtomRegistry } from "effect/reactivity";

import { squashAtomCommandFailure, type AtomCommandResult } from "../state/runtime.ts";
import {
  isAvalonChatError,
  AVALON_TYPING_PAUSE_MS,
  AVALON_WORK_DEFAULT_FILTER,
  avalonWorkByMove,
  avalonWorkListQuery,
  avalonWorkRefsMatching,
  avalonWorkRefused,
  avalonWorkSameFilter,
  avalonWorkAvatar,
  avalonWorkPrincipalKey,
  avalonWorkSamePrincipal,
  AVALON_WORK_ASSIGN,
  type AvalonWorkAssignee,
  type AvalonWorkFilter,
  type AvalonWorkRef,
} from "./avalonWork.ts";
import { avalonFailure } from "./avalonAnswers.ts";
import { avalonNowMs } from "./avalonNow.ts";
import type { AvalonLink } from "./avalonHost.ts";
import { avalonWorkRefOf } from "./avalonWorkClients.ts";
import {
  avalonWorkChangeEpoch,
  avalonWorkChangeSeq,
  type AvalonWorkChange,
} from "./avalonWorkStream.ts";

export const AVALON_WORK_PAGE = 50;

/** The host refused the read, or no longer finds what it reads: not a failure that may pass. */
const avalonWorkDenied = (error: unknown) =>
  avalonWorkRefused(error) || (isAvalonChatError(error) && error.reason === "not_found");

/** One filter's rows as far as they have been read, and what is still on its way. */
export interface AvalonPagedListState<Filter, Row> {
  readonly filter: Filter;
  readonly records: ReadonlyArray<Row>;
  /** How many the host has for this filter; null before its first answer. */
  readonly total: number | null;
  readonly more: boolean;
  /** The change number the rows were read at; null before the first answer. */
  readonly seq: number | null;
  /** The first read of this filter, with nothing to show yet. */
  readonly loading: boolean;
  /** Why the first read failed; null otherwise. */
  readonly failed: unknown;
  /** Rows are shown while they are read again. */
  readonly refreshing: boolean;
  readonly loadingMore: boolean;
  readonly moreFailed: boolean;
  /** A read-again failed, so the rows shown are older than the host's. */
  readonly stale: boolean;
  /** When the rows shown were last read or caught up, epoch ms; null before the first answer. */
  readonly readAt: number | null;
}

export type AvalonWorkListState = AvalonPagedListState<AvalonWorkFilter, AvalonRecord>;

const emptyState = <Filter, Row>(filter: Filter): AvalonPagedListState<Filter, Row> => ({
  filter,
  records: [],
  total: null,
  more: false,
  seq: null,
  loading: true,
  failed: null,
  refreshing: false,
  loadingMore: false,
  moreFailed: false,
  stale: false,
  readAt: null,
});

/**
 * What a list screen shows where its rows go: the rows once any were read for this filter, kept
 * through a failed or offline read again; with none held, offline says so rather than a spinner
 * or a failure, which is all a read the connection can't carry would show.
 */
export function avalonListShown(
  state: Pick<AvalonPagedListState<unknown, unknown>, "seq" | "loading" | "failed">,
  link: AvalonLink,
): "rows" | "loading" | "offline" | "failed" {
  if (state.seq !== null) return "rows";
  if (link === "offline") return "offline";
  if (state.loading) return "loading";
  return state.failed === null ? "rows" : "failed";
}

export const avalonPagedListInitial = emptyState;
export const AVALON_WORK_LIST_INITIAL: AvalonWorkListState = emptyState(AVALON_WORK_DEFAULT_FILTER);

/** One page as any of Work's lists answers with it. */
export type AvalonPage<Row> = Pick<AvalonWorkListResult, "total" | "nextCursor" | "seq"> & {
  readonly rows: ReadonlyArray<Row>;
};

/** Reads from the top one owner's action may make on its own when the list moves under it. */
const AVALON_LIST_RESTARTS = 2;

/**
 * A list's reads: one filter at a time, a page at a time, read again when the host's change
 * number passes the one the rows were read at. Only one read runs at once; a change that
 * arrives meanwhile is remembered and costs a single read afterwards, however many arrived.
 * Tasks, clients and projects are each one of these.
 */
export function createAvalonPagedList<
  Filter extends { readonly text: string },
  Row,
  Page extends AvalonPage<Row> = AvalonPage<Row>,
>(options: {
  readonly initial: Filter;
  readonly sameFilter: (a: Filter, b: Filter) => boolean;
  /** Reads one page of `filter`, from `cursor` when given. */
  readonly read: (
    filter: Filter,
    page: { readonly limit: number; readonly cursor?: string },
  ) => Promise<AtomCommandResult<Page, unknown>>;
  /**
   * A page the list took, told in the same step its rows are shown, so what came beside it is
   * never newer or older than they are; null when the host refused a read, as the rows go too.
   */
  readonly took?: (filter: Filter, cursor: string | undefined, page: Page | null) => void;
  /** What makes two rows the same one. */
  readonly idOf: (row: Row) => string;
  readonly onChange: (state: AvalonPagedListState<Filter, Row>) => void;
  /** Runs `run` after `ms`; returns its cancel. */
  readonly schedule: (run: () => void, ms: number) => () => void;
  readonly now?: () => number;
  /**
   * The rows held brought up to date without a read, from what the host already sent; null when
   * only a read can. `moved` says rows came or went, so the next page reads from the top.
   */
  readonly catchUp?: (state: AvalonPagedListState<Filter, Row>) => {
    readonly records: ReadonlyArray<Row>;
    readonly total: number;
    readonly more: boolean;
    readonly moved: boolean;
  } | null;
}) {
  type State = AvalonPagedListState<Filter, Row>;
  // A next page repeating a held row means the list moved between the reads: start again.
  const repeats = (held: ReadonlyArray<Row>, page: ReadonlyArray<Row>) => {
    const seen = new Set(held.map(options.idOf));
    return page.some((row) => seen.has(options.idOf(row)));
  };
  const sameFilter = options.sameFilter;
  const now = options.now ?? avalonNowMs;
  let state: State = emptyState(options.initial);
  // Bumped whenever what is being read stops mattering: a new filter, a manual refresh, the end.
  let generation = 0;
  let running = false;
  let cursor: string | null = null;
  /** Rows came or went without a read, so `cursor`'s place among them no longer holds. */
  let drifted = false;
  /** The highest change number announced while a read was running. */
  let announced: number | null = null;
  /** One announced meanwhile has to read, whatever its number. */
  let announcedForce = false;
  /** The latest stream epoch seen; null when callers pass bare sequence numbers. */
  let currentEpoch: number | null = null;
  /** The stream epoch `state.seq` was read in; differs from `currentEpoch` while a reset read is in flight. */
  let stateEpoch: number | null = null;
  /** The filter the rows on screen were read for; null with none. */
  let shownFor: Filter | null = null;
  let cancelTyping: (() => void) | null = null;

  const set = (patch: Partial<State>) => {
    state = { ...state, ...patch };
    options.onChange(state);
  };

  /** Nothing held stands: a refusal means the rows are no longer theirs, nor their figures. */
  const refused = (filter: Filter, from: string | undefined, failed: unknown) => {
    if (avalonWorkDenied(failed)) options.took?.(filter, from, null);
    shownFor = null;
    cursor = null;
    stateEpoch = null;
    set({ ...emptyState<Filter, Row>(state.filter), loading: false, failed });
  };

  const afterRead = () => {
    running = false;
    const seen = announced;
    const force = announcedForce;
    announced = null;
    announcedForce = false;
    if (seen !== null)
      changed(currentEpoch === null ? seen : { seq: seen, epoch: currentEpoch }, force);
  };

  /**
   * Reads from the top: one page, or as many as it takes to cover the rows already shown.
   * `restarts` counts the reads from the top this caller's action already made on its own.
   */
  const load = async (want: number, restarts = 0) => {
    const mine = ++generation;
    const readEpoch = currentEpoch;
    running = true;
    const { filter } = state;
    const records: Array<Row> = [];
    let next: string | null = null;
    let seq: number | null = null;
    let total = 0;
    // What came beside each page, told only once its rows are the ones shown.
    const pages: Array<readonly [string | undefined, Page]> = [];
    do {
      const from = next ?? undefined;
      const result = await options.read(filter, {
        limit: AVALON_WORK_PAGE,
        ...(from === undefined ? {} : { cursor: from }),
      });
      if (mine !== generation) return;
      if (!AsyncResult.isSuccess(result)) {
        const failed = squashAtomCommandFailure(result);
        // Rows read for other words can't stand in for these, so only the same filter's stay up,
        // with what came beside them, and only through a failure that may pass.
        if (shownFor !== null && sameFilter(shownFor, state.filter) && !avalonWorkDenied(failed))
          set({ refreshing: false, loadingMore: false, stale: true });
        else refused(filter, from, failed);
        return afterRead();
      }
      if (repeats(records, result.value.rows)) {
        if (restarts < AVALON_LIST_RESTARTS) return load(want, restarts + 1);
        // Still moving after both restarts: what is shown stays, said to be behind, for a retry.
        set({ refreshing: false, loadingMore: false, stale: true });
        return afterRead();
      }
      pages.push([from, result.value]);
      records.push(...result.value.rows);
      next = result.value.nextCursor;
      total = result.value.total;
      // The first page's number: a change during the later pages reads everything again.
      seq ??= result.value.seq;
    } while (next !== null && records.length < want);
    cursor = next;
    drifted = false;
    shownFor = state.filter;
    stateEpoch = readEpoch ?? currentEpoch;
    for (const [from, page] of pages) options.took?.(filter, from, page);
    set({
      records,
      total,
      more: next !== null,
      seq,
      loading: false,
      failed: null,
      refreshing: false,
      loadingMore: false,
      moreFailed: false,
      stale: false,
      readAt: now(),
    });
    afterRead();
  };

  const reread = (restarts = 0) => {
    if (state.seq !== null) set({ refreshing: true, loadingMore: false });
    else set({ loading: true, failed: null, loadingMore: false });
    void load(Math.max(state.records.length, AVALON_WORK_PAGE), restarts);
  };

  /** The host announced `change`; an epoch reset discards any in-flight read and forces one re-read. */
  function changed(change: AvalonWorkChange, force = false) {
    const seq = avalonWorkChangeSeq(change);
    const epoch = avalonWorkChangeEpoch(change);
    const epochChanged = epoch !== null && currentEpoch !== null && epoch !== currentEpoch;
    if (epoch !== null && currentEpoch === null) {
      currentEpoch = epoch;
      if (state.seq !== null && stateEpoch === null) stateEpoch = epoch;
    }
    if (epochChanged) {
      currentEpoch = epoch;
      announced = null;
      announcedForce = false;
      generation += 1;
      running = false;
      if (cancelTyping !== null) return;
      return reread();
    }
    const staleEpoch = currentEpoch !== null && stateEpoch !== null && stateEpoch !== currentEpoch;
    const behind = force || staleEpoch || state.seq === null || seq > state.seq || state.stale;
    if (!behind) return;
    if (running) {
      announced = Math.max(announced ?? 0, seq);
      announcedForce ||= force;
      return;
    }
    // Still typing: the read that follows the pause will be current anyway.
    if (cancelTyping !== null) return;
    const caught =
      force || staleEpoch || state.stale || state.seq === null ? null : options.catchUp?.(state);
    if (caught === undefined || caught === null) return reread();
    drifted ||= caught.moved;
    const same =
      caught.total === state.total &&
      caught.more === state.more &&
      caught.records.length === state.records.length &&
      caught.records.every((row, index) => row === state.records[index]);
    // Nothing shown moved: the number advances without a redraw.
    if (same) state = { ...state, seq, readAt: now() };
    else
      set({ records: caught.records, total: caught.total, more: caught.more, seq, readAt: now() });
  }

  const abandon = () => {
    generation += 1;
    running = false;
    announced = null;
    announcedForce = false;
    cancelTyping?.();
    cancelTyping = null;
  };

  return {
    getState: () => state,
    /** Reads the current filter from the top; call once the list is on screen. */
    start: () => {
      abandon();
      reread();
    },
    setFilter: (filter: Filter) => {
      if (sameFilter(filter, state.filter)) {
        // The search box keeps what was typed, spaces included.
        if (filter.text !== state.filter.text) set({ filter });
        return;
      }
      const typing = sameFilter({ ...filter, text: "" }, { ...state.filter, text: "" });
      abandon();
      if (typing && state.seq !== null) {
        set({ filter, refreshing: true });
        cancelTyping = options.schedule(() => {
          cancelTyping = null;
          void load(AVALON_WORK_PAGE);
        }, AVALON_TYPING_PAUSE_MS);
        return;
      }
      shownFor = null;
      // The rows shown stay up until the new filter's first page replaces them, so switching
      // Mine and Team never draws a blank list; a failed read drops them (`refused`).
      if (state.seq !== null) set({ filter, refreshing: true, loadingMore: false });
      else {
        state = emptyState(filter);
        options.onChange(state);
      }
      void load(AVALON_WORK_PAGE);
    },
    changed,
    /** The next page, when the owner reaches the end of what is shown. */
    loadMore: async () => {
      if (running || state.seq === null || !state.more) return;
      if (drifted || cursor === null) {
        set({ loadingMore: true, moreFailed: false });
        return load(state.records.length + AVALON_WORK_PAGE);
      }
      const mine = ++generation;
      running = true;
      set({ loadingMore: true, moreFailed: false });
      const from = cursor;
      const result = await options.read(state.filter, { limit: AVALON_WORK_PAGE, cursor });
      if (mine !== generation) return;
      if (AsyncResult.isSuccess(result) && repeats(state.records, result.value.rows)) {
        running = false;
        return reread(1);
      }
      if (AsyncResult.isSuccess(result)) {
        options.took?.(state.filter, from, result.value);
        cursor = result.value.nextCursor;
        set({
          records: [...state.records, ...result.value.rows],
          total: result.value.total,
          more: cursor !== null,
          loadingMore: false,
        });
      } else {
        const failed = squashAtomCommandFailure(result);
        if (avalonWorkDenied(failed)) refused(state.filter, from, failed);
        else set({ loadingMore: false, moreFailed: true });
      }
      afterRead();
    },
    /** Reads again now: the retry after a failure, and pull to refresh. */
    refresh: () => {
      abandon();
      reread();
    },
    /** Adopts a newer stream epoch before refreshing a kept list so the next `changed` won't cancel it. */
    adoptEpoch: (epoch: number | undefined) => {
      if (epoch !== undefined) currentEpoch = epoch;
    },
    /**
     * Back on screen with the rows it held: the next `changed` catches them up from what the host
     * sent since (`catchUp`). Restart an interrupted refresh: its abandoned read can no longer settle.
     */
    resume: () => {
      abandon();
      if (state.seq === null || state.failed !== null || state.stale || state.refreshing) reread();
    },
    /** Stops caring about anything in flight. `start` brings it back. */
    dispose: abandon,
  };
}

/** The Work list: tasks by view, owner, client, project and words. */
export function createAvalonWorkList(options: {
  readonly orgId: AvalonOrgId;
  readonly read: (
    input: AvalonWorkListInput,
  ) => Promise<AtomCommandResult<AvalonWorkListResult, unknown>>;
  readonly onChange: (state: AvalonWorkListState) => void;
  readonly now: () => number;
  /** The host has the newer filters, so "Due this week" is asked for whole. */
  readonly hostFilters: () => boolean;
  /** Runs `run` after `ms`; returns its cancel. */
  readonly schedule: (run: () => void, ms: number) => () => void;
  /** Where the list starts: narrowed to a client or project, when opened from one. */
  readonly initial?: AvalonWorkFilter;
  /** The tasks the host sent whole lately (`AvalonWorkLive.rows`); null from an older host. */
  readonly rows?: () => AvalonWorkRows | null;
}) {
  const follow = avalonWorkPageFollower(options.rows ?? (() => null));
  // A `byMove` read's steps by key and its counts, kept beside the rows they came with.
  let moves = new Map<string, AvalonWorkRowMove>();
  let counts: AvalonWorkMoveCounts | null = null;
  let movesFor: AvalonWorkFilter | null = null;
  const list = createAvalonPagedList<AvalonWorkFilter, AvalonRecord>({
    initial: options.initial ?? AVALON_WORK_DEFAULT_FILTER,
    sameFilter: avalonWorkSameFilter,
    idOf: (record) => record.recordId,
    onChange: options.onChange,
    schedule: options.schedule,
    now: options.now,
    read: async (filter, page) => {
      const input = {
        ...avalonWorkListQuery(options.orgId, filter, options.now(), options.hostFilters()),
        ...page,
      };
      const result = await follow.read(input, options.read);
      if (AsyncResult.isSuccess(result)) {
        const top = page.cursor === undefined;
        if (top || movesFor === null || !avalonWorkSameFilter(movesFor, filter)) moves = new Map();
        movesFor = filter;
        for (const move of result.value.moves ?? []) moves.set(move.key, move);
        if (top || result.value.counts !== undefined) counts = result.value.counts ?? null;
      }
      return mapPage(result, (value) => ({ ...value, rows: value.records }));
    },
    // Grouped by whose move, a change can move a row between groups: only a read says where.
    catchUp: (state) => (avalonWorkByMove(state.filter) ? null : follow.catchUp(state.records)),
  });
  const current = () => movesFor !== null && avalonWorkSameFilter(movesFor, list.getState().filter);
  const markOf = (change: AvalonWorkChange): AvalonWorkChange => {
    if (typeof change !== "number") return change;
    const epoch = options.rows?.()?.epoch;
    return epoch === undefined ? change : { seq: change, epoch };
  };
  return {
    ...list,
    /** Each row's step from the last `byMove` read; empty from an older host or another read. */
    moves: (): ReadonlyMap<string, AvalonWorkRowMove> => (current() ? moves : new Map()),
    /** The groups' counts from the last `byMove` read; null from an older host or another read. */
    counts: () => (current() ? counts : null),
    /** The host announced `change`: rows it sent apply in place, and anything else reads again. */
    changed: (change: AvalonWorkChange) => list.changed(markOf(change), follow.newEpoch()),
    resume: () => {
      if (!follow.newEpoch()) return list.resume();
      list.adoptEpoch(options.rows?.()?.epoch);
      list.refresh();
    },
  };
}

/**
 * One list's entries (quotes, expenses, a list someone made) a page at a time, as
 * `createAvalonPagedList`, brought up to date from Work's rows without a read when none of them is
 * this list's: a task or an invoice changing leaves the quotes on screen as they are.
 */
export function createAvalonListEntries<Filter extends { readonly text: string }>(options: {
  readonly initial: Filter;
  readonly sameFilter: (a: Filter, b: Filter) => boolean;
  /** The read a filter makes, without its page. */
  readonly query: (filter: Filter) => AvalonWorkListInput;
  /** One page of `filter`'s read. */
  readonly read: (
    input: AvalonWorkListInput,
    filter: Filter,
  ) => Promise<AtomCommandResult<AvalonWorkListResult, unknown>>;
  readonly onChange: (state: AvalonPagedListState<Filter, AvalonRecord>) => void;
  readonly schedule: (run: () => void, ms: number) => () => void;
  /** The entries the host sent whole lately (`AvalonWorkLive.rows`); null from an older host. */
  readonly rows: () => AvalonWorkRows | null;
  /** A page the list took, with what came beside it; null when the host refused the read. */
  readonly took?: (
    input: Pick<AvalonWorkListInput, "cursor">,
    filter: Filter,
    value: Omit<AvalonWorkListResult, "rows"> | null,
  ) => void;
}) {
  const follow = avalonWorkPageFollower(options.rows);
  const list = createAvalonPagedList<
    Filter,
    AvalonRecord,
    Omit<AvalonWorkListResult, "rows"> & AvalonPage<AvalonRecord>
  >({
    initial: options.initial,
    sameFilter: options.sameFilter,
    idOf: (record) => record.recordId,
    onChange: options.onChange,
    schedule: options.schedule,
    read: async (filter, page) =>
      mapPage(
        await follow.read({ ...options.query(filter), ...page }, (input) =>
          options.read(input, filter),
        ),
        (value) => ({
          ...value,
          rows: value.records,
        }),
      ),
    catchUp: (state) => follow.catchUp(state.records),
    took: (filter, cursor, page) =>
      options.took?.(cursor === undefined ? {} : { cursor }, filter, page),
  });
  const markOf = (change: AvalonWorkChange): AvalonWorkChange => {
    if (typeof change !== "number") return change;
    const epoch = options.rows()?.epoch;
    return epoch === undefined ? change : { seq: change, epoch };
  };
  return {
    ...list,
    changed: (change: AvalonWorkChange) => list.changed(markOf(change), follow.newEpoch()),
    resume: () => {
      if (!follow.newEpoch()) return list.resume();
      list.adoptEpoch(options.rows?.()?.epoch);
      list.refresh();
    },
  };
}

/** How long a list off screen is caught up from the stream; past this it is read again. */
const AVALON_LIST_KEPT_MS = 5 * 60_000;
const AVALON_LISTS_KEPT = 4;

/**
 * Lists kept while their screen is away, so coming back shows what was held: caught up from the
 * stream when recent, else read again with the rows still up, which stay if that read can't be
 * made. One screen holds a list at a time; a few are kept.
 */
export function createAvalonListKeeper<
  List extends {
    readonly dispose: () => void;
    readonly resume: () => void;
    readonly refresh: () => void;
  },
  State,
>(now: () => number) {
  type Kept = {
    readonly key: string;
    /** Who it was read for; null when not yet known, and then never handed back. */
    readonly viewer: string | null;
    readonly list: List;
    /** Where the list's changes go: the screen showing it now. */
    readonly sink: { current: (state: State) => void };
    shown: boolean;
    at: number;
  };
  const kept = new Map<string, Kept>();
  return {
    /** The list kept under `key` for this viewer when no screen shows it, else a new one. */
    take: (
      key: string,
      make: (onChange: (state: State) => void) => List,
      viewer: string | null,
    ): Kept => {
      const held = kept.get(key);
      if (held !== undefined && !held.shown && viewer !== null && held.viewer === viewer)
        return held;
      const sink = { current: (_state: State) => {} };
      return {
        key,
        viewer,
        list: make((state) => sink.current(state)),
        sink,
        shown: false,
        at: now(),
      };
    },
    /** A screen shows it; its changes go to `onChange`. */
    show: (entry: Kept, onChange: (state: State) => void) => {
      entry.shown = true;
      entry.sink.current = onChange;
      kept.delete(entry.key);
      kept.set(entry.key, entry);
      for (const old of kept.values()) {
        if (kept.size <= AVALON_LISTS_KEPT) break;
        if (!old.shown) kept.delete(old.key);
      }
    },
    /** A kept list back on screen: caught up when recent, else read again over what it holds. */
    resume: (entry: Kept) =>
      now() - entry.at < AVALON_LIST_KEPT_MS ? entry.list.resume() : entry.list.refresh(),
    /** Its screen left: reads in flight stop, and it waits to be taken again. */
    hide: (entry: Kept) => {
      entry.list.dispose();
      entry.shown = false;
      entry.at = now();
      entry.sink.current = () => {};
    },
    /** Whether `take` handed back a list held from before, which `resume`s instead of starting. */
    wasKept: (entry: Kept) => kept.get(entry.key) === entry,
  };
}

/**
 * Keeps one list read's pages in step with the rows Work's stream sends: what each read answered,
 * at which number and epoch, and what the stream said since.
 */
function avalonWorkPageFollower(
  rows: () => AvalonWorkRows | null,
  options?: { readonly ignoreTotal?: boolean | undefined },
) {
  let held: { readonly input: AvalonWorkListInput; readonly page: AvalonWorkHeldPage } | null =
    null;
  /** Epoch of the read in flight, so an epoch reset landing mid-read is detected while `held` is null. */
  let readEpoch: number | null = null;
  /** Counts reads from the top: an answer to one since overtaken is not the page shown. */
  let reads = 0;
  return {
    /** Reads through `read`, keeping its answer; a page after the first adds to the one held. */
    read: async (
      input: AvalonWorkListInput,
      read: (
        input: AvalonWorkListInput,
      ) => Promise<AtomCommandResult<AvalonWorkListResult, unknown>>,
    ) => {
      const sent = rows();
      const top = input.cursor === undefined ? ++reads : reads;
      if (input.cursor === undefined) {
        held = null;
        readEpoch = sent?.epoch ?? null;
      }
      const before = held;
      const result = await read(input);
      if (top !== reads) return result;
      if (!AsyncResult.isSuccess(result) || sent === null) {
        held = null;
        return result;
      }
      const { value } = result;
      const more = value.nextCursor !== null;
      if (input.cursor === undefined) {
        const { cursor: _cursor, limit: _limit, ...asked } = input;
        held = {
          input: asked,
          page: {
            ...avalonWorkHeldPage(
              { records: value.records, total: value.total, more },
              { seq: value.seq, asOf: value.asOf ?? null, epoch: sent.epoch },
            ),
            mark: sent.arrival,
          },
        };
      } else if (before !== null && held === before) {
        const seen = new Set(before.page.records.map((record) => record.key));
        held = {
          input: before.input,
          page: {
            ...before.page,
            records: [
              ...before.page.records,
              ...value.records.filter((record) => !seen.has(record.key)),
            ],
            total: value.total,
            more,
          },
        };
      }
      return result;
    },
    /** The held page as it stands now; null when only a read can tell. */
    catchUp: (shown: ReadonlyArray<AvalonRecord>) => {
      const now = rows();
      if (held === null || now === null) return null;
      // What is on screen has to be what was read, or the page patched isn't the one shown.
      const { records } = held.page;
      if (records.length !== shown.length || records.some((r, i) => r.key !== shown[i]?.key))
        return null;
      const patched = avalonPatchWorkPage(held.page, held.input, now, options);
      if (patched === null) return null;
      held = { input: held.input, page: patched.page };
      return {
        records: patched.page.records,
        total: patched.page.total,
        more: patched.page.more,
        moved: patched.moved,
      };
    },
    /** The stream started over since the page (or in-flight read) started: it reads again. */
    newEpoch: () => {
      const now = rows();
      const activeEpoch = held?.page.epoch ?? readEpoch;
      return activeEpoch !== null && now !== null && activeEpoch !== now.epoch;
    },
  };
}

/**
 * One read of Work's tasks (a person's due today) kept current: read once, then brought up to
 * date from the rows the stream sends, and read again only when those can't say.
 */
export function createAvalonWorkFollowedRead(options: {
  readonly read: (
    input: AvalonWorkListInput,
  ) => Promise<AtomCommandResult<AvalonWorkListResult, unknown>>;
  readonly rows: () => AvalonWorkRows | null;
  /**
   * The rows to show for `input`; an empty list when the first read failed, with that failure's
   * cause as `failed` (null once any read came back).
   */
  readonly onChange: (
    records: ReadonlyArray<AvalonRecord>,
    input: AvalonWorkListInput,
    failed: Cause.Cause<unknown> | null,
  ) => void;
}) {
  const follow = avalonWorkPageFollower(options.rows, { ignoreTotal: true });
  let asked: AvalonWorkListInput | null = null;
  let askedEpoch: number | null = null;
  let shown: ReadonlyArray<AvalonRecord> | null = null;
  let failed: Cause.Cause<unknown> | null = null;
  let generation = 0;
  const read = async (input: AvalonWorkListInput) => {
    const mine = ++generation;
    const result = await follow.read(input, options.read);
    if (mine !== generation) return;
    // A failed reread keeps what was shown; the stale notice says the page is behind.
    if (AsyncResult.isSuccess(result)) {
      shown = result.value.records;
      failed = null;
    } else if (shown === null) {
      shown = [];
      failed = AsyncResult.isFailure(result) ? result.cause : null;
    }
    options.onChange(shown, input, failed);
  };
  return {
    /** Wants `input` as of a change to Work; reads only what the stream couldn't bring. */
    update: (input: AvalonWorkListInput, epoch?: number | null) => {
      const epochChanged =
        epoch !== undefined && epoch !== null && askedEpoch !== null && epoch !== askedEpoch;
      if (epoch !== undefined && epoch !== null) askedEpoch = epoch;
      const same = asked !== null && JSON.stringify(input) === JSON.stringify(asked);
      const caught =
        !same || shown === null || epochChanged || follow.newEpoch() ? null : follow.catchUp(shown);
      asked = input;
      if (caught === null) return void read(input);
      const before = shown;
      if (
        before === null ||
        caught.records.length !== before.length ||
        caught.records.some((record, index) => record !== before[index])
      ) {
        shown = caught.records;
        options.onChange(shown, input, failed);
      }
    },
    /** Reads `input` again after its first read failed (Try again). */
    retry: () => {
      if (asked === null) return;
      shown = null;
      void read(asked);
    },
    /** Stops caring about a read in flight; the next `update` reads afresh. */
    dispose: () => {
      generation += 1;
      asked = null;
      askedEpoch = null;
      shown = null;
    },
  };
}

/** A host's answer as a page, whatever it calls its rows. */
export function mapPage<A, Row, Page extends AvalonPage<Row> = AvalonPage<Row>>(
  result: AtomCommandResult<A, unknown>,
  page: (value: A) => Page,
): AtomCommandResult<Page, unknown> {
  return AsyncResult.isSuccess(result)
    ? AsyncResult.success(page(result.value))
    : AsyncResult.failure(result.cause);
}

export type AvalonWorkList = ReturnType<typeof createAvalonWorkList>;

/** A picker's search answers at most this many names; past it, the picker asks for more letters. */
export const AVALON_PICKER_SEARCH_CAP = 30;

export const AVALON_PICKER_COPY = {
  searching: "Searching…",
  failed: "Couldn't search.",
  narrow: "Type more to narrow",
  nothing: (noun: string, words: string) => `No ${noun} named “${words}”`,
} as const;

export interface AvalonPickerSearchState {
  /** What is typed, as typed. */
  readonly text: string;
  /** The host's answer for what is typed; null before it, and with nothing typed. */
  readonly found: {
    readonly open: ReadonlyArray<AvalonWorkRef>;
    readonly done: ReadonlyArray<AvalonWorkRef>;
    readonly more: boolean;
  } | null;
  readonly loading: boolean;
  /** Why the last search failed; null otherwise. */
  readonly failed: unknown;
}

export const AVALON_PICKER_SEARCH_IDLE: AvalonPickerSearchState = {
  text: "",
  found: null,
  loading: false,
  failed: null,
};

/**
 * A client or project picker's search over every one the person may see, not only the first page
 * it holds: one read once typing pauses, none while nothing is typed.
 */
export function createAvalonPickerSearch(options: {
  readonly orgId: AvalonOrgId;
  readonly kind: "clients" | "projects";
  /** Projects only: the done ones too, so a late task can still be filed there. */
  readonly done: boolean;
  readonly readClients: (
    input: AvalonPartiesInput,
  ) => Promise<AtomCommandResult<AvalonPartiesResult, unknown>>;
  readonly readProjects: (
    input: AvalonProjectsInput,
  ) => Promise<AtomCommandResult<AvalonProjectsResult, unknown>>;
  readonly onChange: (state: AvalonPickerSearchState) => void;
  /** Runs `run` after `ms`; returns its cancel. */
  readonly schedule: (run: () => void, ms: number) => () => void;
}) {
  let state = AVALON_PICKER_SEARCH_IDLE;
  let generation = 0;
  let cancelTyping: (() => void) | null = null;
  const set = (patch: Partial<AvalonPickerSearchState>) => {
    state = { ...state, ...patch };
    options.onChange(state);
  };
  const query = { orgId: options.orgId, limit: AVALON_PICKER_SEARCH_CAP };
  const refsOf = (value: AvalonPartiesResult | AvalonProjectsResult) => ({
    refs: ("parties" in value ? value.parties : value.projects).map(avalonWorkRefOf),
    more: value.nextCursor !== null,
  });
  const read = async (words: string) => {
    const mine = ++generation;
    const text = words.slice(0, 200);
    const reads: ReadonlyArray<
      Promise<AtomCommandResult<AvalonPartiesResult | AvalonProjectsResult, unknown>>
    > =
      options.kind === "clients"
        ? [options.readClients({ ...query, text })]
        : [
            options.readProjects({ ...query, text }),
            ...(options.done ? [options.readProjects({ ...query, text, state: "done" })] : []),
          ];
    const results = await Promise.all(reads);
    if (mine !== generation) return;
    const [open, done] = results.flatMap((result) =>
      AsyncResult.isSuccess(result) ? [refsOf(result.value)] : [],
    );
    // A failed read is kept whole: `avalonFailure` reads its cause.
    const failed = results.find((result) => !AsyncResult.isSuccess(result));
    if (failed !== undefined || open === undefined)
      return set({ loading: false, failed: failed ?? "failed" });
    set({
      loading: false,
      failed: null,
      found: { open: open.refs, done: done?.refs ?? [], more: open.more || done?.more === true },
    });
  };
  const abandon = () => {
    generation += 1;
    cancelTyping?.();
    cancelTyping = null;
  };
  return {
    getState: () => state,
    type: (text: string) => {
      const words = text.trim();
      if (words === state.text.trim() && state.failed === null) {
        if (text !== state.text) set({ text });
        return;
      }
      abandon();
      if (words === "") return set(AVALON_PICKER_SEARCH_IDLE);
      set({ text, found: null, loading: true, failed: null });
      cancelTyping = options.schedule(() => {
        cancelTyping = null;
        void read(words);
      }, AVALON_TYPING_PAUSE_MS);
    },
    /** Reads what is typed again now, after a failure. */
    retry: () => {
      const words = state.text.trim();
      if (words === "") return Promise.resolve();
      abandon();
      set({ loading: true, failed: null });
      return read(words);
    },
    dispose: abandon,
  };
}

export type AvalonPickerSearch = ReturnType<typeof createAvalonPickerSearch>;

/** What a picker searches: whose host, which company, and clients or projects. */
export interface AvalonPickerSearchTarget {
  readonly forTask?: boolean;
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly kind: "clients" | "projects";
  readonly done: boolean;
}

/**
 * The search a mounted picker holds: the same one while its target stays, a fresh one once the
 * host, company or what it searches changes, so a reused picker never asks the old company.
 */
export function createAvalonPickerSearchSlot<S>(create: (target: AvalonPickerSearchTarget) => S) {
  let held: { readonly key: string; readonly search: S } | null = null;
  return (target: AvalonPickerSearchTarget) => {
    const key = JSON.stringify([
      target.environmentId,
      target.orgId,
      target.kind,
      target.done,
      target.forTask === true,
    ]);
    if (held?.key !== key) held = { key, search: create(target) };
    return held.search;
  };
}

/**
 * What a picker lists: the page it holds until something is typed, then the host's answer, with
 * the held page's matches meanwhile. The current value stays listed whenever its name matches.
 */
export function avalonPickerSearchView(input: {
  readonly noun: "client" | "project";
  readonly search: AvalonPickerSearchState;
  readonly loaded: {
    readonly open: ReadonlyArray<AvalonWorkRef>;
    readonly done: ReadonlyArray<AvalonWorkRef>;
  };
  readonly held: AvalonWorkRef | null;
  /** The only keys this viewer may pick, such as a teammate's led projects; null for any. */
  readonly only?: ReadonlySet<string> | null;
  /** What the company calls one (`avalonSectionNoun`), where it isn't `noun`. */
  readonly called?: string;
}) {
  const { search, held } = input;
  const words = search.text.trim();
  const found =
    words === ""
      ? input.loaded
      : (search.found ?? {
          open: avalonWorkRefsMatching(input.loaded.open, words),
          done: avalonWorkRefsMatching(input.loaded.done, words),
        });
  const only = input.only ?? null;
  const shown =
    only === null
      ? found
      : {
          open: found.open.filter((ref) => only.has(ref.key)),
          done: found.done.filter((ref) => only.has(ref.key)),
        };
  const listed = (ref: AvalonWorkRef) =>
    shown.open.some((one) => one.key === ref.key) || shown.done.some((one) => one.key === ref.key);
  const keep =
    held !== null && !listed(held) && avalonWorkRefsMatching([held], words).length > 0
      ? held
      : null;
  const open = keep === null ? shown.open : [keep, ...shown.open];
  const settled = words !== "" && search.found !== null && !search.loading;
  return {
    open,
    done: shown.done,
    loading: search.loading,
    /** What to say about a failed search, and whether Try again can help. */
    failure:
      search.failed === null ? null : avalonFailure(search.failed, AVALON_PICKER_COPY.failed),
    /** "No client named …" or "Type more to narrow", once the host has answered. */
    note: !settled
      ? null
      : open.length + shown.done.length === 0
        ? AVALON_PICKER_COPY.nothing(input.called ?? input.noun, words)
        : search.found?.more === true
          ? AVALON_PICKER_COPY.narrow
          : null,
  };
}

/** The one picker for choosing a person or an agent: Give this to, With, a project's people and lead. */
export const AVALON_PEOPLE_PICKER = {
  search: "Search people and agents",
  suggested: "Suggested",
  agents: "Agents",
  people: "People",
  everyone: (count: number) => `Everyone else · ${count.toLocaleString()}`,
  hasIt: "Has it",
  onIt: "On it",
  you: "You",
  onProject: (project: string) => `On ${project}`,
  /** What an agent given the work does, said once per agent row. */
  agentStarts: "Starts now and works with your access",
  /** Under a picker that hands the work over: naming someone in a chat is not this. */
  mentionNote: "Mentioning someone in a chat doesn't give them the task.",
  someoneElse: "Someone else…",
  nothing: (words: string) => `No one named “${words}”`,
} as const;

/** A row of the picker: who, and the one quiet line under their name. */
export type AvalonPeoplePickerRow = AvalonWorkAssignee & { readonly line: string | null };

/**
 * The picker's groups over the people and agents today's menu offers (`choices`): Suggested
 * (who has it now, you, then `suggest` in order), Agents with what each does when given the work,
 * then everyone else A to Z. Typing narrows every group by name; nothing is asked of the host.
 */
export function avalonPeoplePicker(input: {
  readonly choices: {
    readonly leads: ReadonlyArray<AvalonWorkAssignee>;
    readonly people: ReadonlyArray<AvalonWorkAssignee>;
  };
  readonly me: AvalonPersonId | null;
  /** Others to suggest after the holder and you, with why: a project's people. */
  readonly suggest?: ReadonlyArray<{ readonly who: AvalonWorkPrincipal; readonly line: string }>;
  /** Under each agent; null where the pick doesn't hand it work (With). */
  readonly agentLine: string | null;
  /** What `current` reads under the row: "Has it", or "On it" for a project's lead. */
  readonly currentLine?: string;
  readonly query: string;
}): {
  readonly suggested: ReadonlyArray<AvalonPeoplePickerRow>;
  readonly agents: ReadonlyArray<AvalonPeoplePickerRow>;
  readonly everyone: ReadonlyArray<AvalonPeoplePickerRow>;
  /** "Everyone else · 28", or "People" with nobody suggested. */
  readonly everyoneTitle: string;
  /** Suggested, Agents, then everyone else, as drawn: the empty ones left out. */
  readonly groups: ReadonlyArray<{
    readonly title: string;
    readonly rows: ReadonlyArray<AvalonPeoplePickerRow>;
  }>;
  /** "No one named …" once typing matches nobody. */
  readonly empty: string | null;
  /** That a mention is not a hand-over, where the pick hands the work over. */
  readonly note: string | null;
} {
  const all = [...input.choices.leads, ...input.choices.people];
  const isMe = (row: AvalonWorkAssignee) =>
    row.principal._tag === "person" && row.principal.personId === input.me;
  const lineOf = (row: AvalonWorkAssignee, why: string | null): string | null =>
    row.current
      ? (input.currentLine ?? AVALON_PEOPLE_PICKER.hasIt)
      : row.invited
        ? AVALON_WORK_ASSIGN.invited
        : why;
  const suggested: Array<AvalonPeoplePickerRow> = [];
  const take = (row: AvalonWorkAssignee | undefined, why: string | null) => {
    if (row === undefined || suggested.some((one) => one.key === row.key)) return;
    suggested.push({ ...row, line: lineOf(row, why) });
  };
  for (const row of all) if (row.current) take(row, null);
  take(all.find(isMe), null);
  for (const one of input.suggest ?? [])
    take(
      all.find((row) => avalonWorkSamePrincipal(row.principal, one.who)),
      one.line,
    );
  const rest = (rows: ReadonlyArray<AvalonWorkAssignee>) =>
    rows.filter((row) => !suggested.some((one) => one.key === row.key));
  const agents = rest(input.choices.leads).map((row) => ({
    ...row,
    line: lineOf(row, input.agentLine),
  }));
  const everyone = rest(input.choices.people)
    .map((row) => ({ ...row, line: lineOf(row, null) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const words = input.query.trim();
  const typed = words
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== "");
  // As the client and project pickers match: every word typed is somewhere in the name.
  const matching = (rows: ReadonlyArray<AvalonPeoplePickerRow>) =>
    rows.filter((row) => typed.every((word) => row.name.toLowerCase().includes(word)));
  const shown = {
    suggested: matching(suggested),
    agents: matching(agents),
    everyone: matching(everyone),
  };
  const everyoneTitle =
    shown.suggested.length === 0
      ? AVALON_PEOPLE_PICKER.people
      : AVALON_PEOPLE_PICKER.everyone(shown.everyone.length);
  const groups = [
    { title: AVALON_PEOPLE_PICKER.suggested, rows: shown.suggested },
    { title: AVALON_PEOPLE_PICKER.agents, rows: shown.agents },
    { title: everyoneTitle, rows: shown.everyone },
  ].filter((group) => group.rows.length > 0);
  return {
    ...shown,
    everyoneTitle,
    groups,
    empty: words !== "" && groups.length === 0 ? AVALON_PEOPLE_PICKER.nothing(words) : null,
    note: input.agentLine === null ? null : AVALON_PEOPLE_PICKER.mentionNote,
  };
}

/**
 * What a read already answered and the registry still keeps, without reading: null when nothing
 * mounted it or its cache has gone, so opening a picker never sends a request.
 */
export function avalonHeldAnswer<A>(
  registry: AtomRegistry.AtomRegistry,
  atom: Atom.Atom<AsyncResult.AsyncResult<A, unknown>>,
): A | null {
  const held = registry.getNodes().get(atom)?.valueOption() ?? Option.none();
  return Option.getOrNull(
    Option.flatMap(held, (result) =>
      AsyncResult.value(result as AsyncResult.AsyncResult<A, unknown>),
    ),
  );
}

/** A held project's lead and people, as the picker's Suggested says them. */
export const avalonProjectSuggest = (
  project: {
    readonly name: string;
    readonly owner: AvalonWorkPrincipal;
    readonly members?: ReadonlyArray<AvalonWorkPrincipal> | undefined;
  } | null,
) =>
  project === null
    ? []
    : [project.owner, ...(project.members ?? [])].map((who) => ({
        who,
        line: AVALON_PEOPLE_PICKER.onProject(project.name),
      }));

/** New task's few likely picks before "Someone else…": the picker's own order, first `count`. */
export const avalonPeoplePickerLikely = (
  picker: Pick<ReturnType<typeof avalonPeoplePicker>, "groups">,
  count: number,
): ReadonlyArray<AvalonPeoplePickerRow> =>
  picker.groups
    .flatMap((group) => group.rows)
    .filter((row) => row.invited !== true)
    .slice(0, count);

/** Plain choices (a project's people or lead) as the picker's rows, `current` marked. */
export function avalonPeoplePickerChoices(
  rows: ReadonlyArray<{ readonly who: AvalonWorkPrincipal; readonly name: string }>,
  current: AvalonWorkPrincipal | null = null,
): {
  readonly leads: ReadonlyArray<AvalonWorkAssignee>;
  readonly people: ReadonlyArray<AvalonWorkAssignee>;
} {
  const view = (row: (typeof rows)[number]): AvalonWorkAssignee => ({
    key: avalonWorkPrincipalKey(row.who),
    principal: row.who,
    name: row.name,
    avatar: avalonWorkAvatar(row.who),
    current: avalonWorkSamePrincipal(row.who, current),
  });
  return {
    leads: rows.filter((row) => row.who._tag === "agent").map(view),
    people: rows.filter((row) => row.who._tag === "person").map(view),
  };
}
