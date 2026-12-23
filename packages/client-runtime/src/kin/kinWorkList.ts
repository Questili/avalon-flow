import {
  type KinPersonId,
  type KinWorkPrincipal,
  type KinWorkListResult,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";

import { squashAtomCommandFailure, type AtomCommandResult } from "../state/runtime.ts";
import {
  isKinChatError,
  KIN_TYPING_PAUSE_MS,
  kinWorkRefused,
  kinWorkAvatar,
  kinWorkPrincipalKey,
  kinWorkSamePrincipal,
  KIN_WORK_ASSIGN,
  type KinWorkAssignee,
} from "./kinWork.ts";
import { kinNowMs } from "./kinNow.ts";
import { kinWorkChangeEpoch, kinWorkChangeSeq, type KinWorkChange } from "./kinWorkStream.ts";

export const KIN_WORK_PAGE = 50;

/** The host refused the read, or no longer finds what it reads: not a failure that may pass. */
const kinWorkDenied = (error: unknown) =>
  kinWorkRefused(error) || (isKinChatError(error) && error.reason === "not_found");

/** One filter's rows as far as they have been read, and what is still on its way. */
export interface KinPagedListState<Filter, Row> {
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

const emptyState = <Filter, Row>(filter: Filter): KinPagedListState<Filter, Row> => ({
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

export const kinPagedListInitial = emptyState;

/** One page as any of Work's lists answers with it. */
export type KinPage<Row> = Pick<KinWorkListResult, "total" | "nextCursor" | "seq"> & {
  readonly rows: ReadonlyArray<Row>;
};

/** Reads from the top one owner's action may make on its own when the list moves under it. */
const KIN_LIST_RESTARTS = 2;

/**
 * A list's reads: one filter at a time, a page at a time, read again when the host's change
 * number passes the one the rows were read at. Only one read runs at once; a change that
 * arrives meanwhile is remembered and costs a single read afterwards, however many arrived.
 * Tasks, clients and projects are each one of these.
 */
export function createKinPagedList<
  Filter extends { readonly text: string },
  Row,
  Page extends KinPage<Row> = KinPage<Row>,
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
  readonly onChange: (state: KinPagedListState<Filter, Row>) => void;
  /** Runs `run` after `ms`; returns its cancel. */
  readonly schedule: (run: () => void, ms: number) => () => void;
  readonly now?: () => number;
  /**
   * The rows held brought up to date without a read, from what the host already sent; null when
   * only a read can. `moved` says rows came or went, so the next page reads from the top.
   */
  readonly catchUp?: (state: KinPagedListState<Filter, Row>) => {
    readonly records: ReadonlyArray<Row>;
    readonly total: number;
    readonly more: boolean;
    readonly moved: boolean;
  } | null;
}) {
  type State = KinPagedListState<Filter, Row>;
  // A next page repeating a held row means the list moved between the reads: start again.
  const repeats = (held: ReadonlyArray<Row>, page: ReadonlyArray<Row>) => {
    const seen = new Set(held.map(options.idOf));
    return page.some((row) => seen.has(options.idOf(row)));
  };
  const sameFilter = options.sameFilter;
  const now = options.now ?? kinNowMs;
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
    if (kinWorkDenied(failed)) options.took?.(filter, from, null);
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
        limit: KIN_WORK_PAGE,
        ...(from === undefined ? {} : { cursor: from }),
      });
      if (mine !== generation) return;
      if (!AsyncResult.isSuccess(result)) {
        const failed = squashAtomCommandFailure(result);
        // Rows read for other words can't stand in for these, so only the same filter's stay up,
        // with what came beside them, and only through a failure that may pass.
        if (shownFor !== null && sameFilter(shownFor, state.filter) && !kinWorkDenied(failed))
          set({ refreshing: false, loadingMore: false, stale: true });
        else refused(filter, from, failed);
        return afterRead();
      }
      if (repeats(records, result.value.rows)) {
        if (restarts < KIN_LIST_RESTARTS) return load(want, restarts + 1);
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
    void load(Math.max(state.records.length, KIN_WORK_PAGE), restarts);
  };

  /** The host announced `change`; an epoch reset discards any in-flight read and forces one re-read. */
  function changed(change: KinWorkChange, force = false) {
    const seq = kinWorkChangeSeq(change);
    const epoch = kinWorkChangeEpoch(change);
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
          void load(KIN_WORK_PAGE);
        }, KIN_TYPING_PAUSE_MS);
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
      void load(KIN_WORK_PAGE);
    },
    changed,
    /** The next page, when the owner reaches the end of what is shown. */
    loadMore: async () => {
      if (running || state.seq === null || !state.more) return;
      if (drifted || cursor === null) {
        set({ loadingMore: true, moreFailed: false });
        return load(state.records.length + KIN_WORK_PAGE);
      }
      const mine = ++generation;
      running = true;
      set({ loadingMore: true, moreFailed: false });
      const from = cursor;
      const result = await options.read(state.filter, { limit: KIN_WORK_PAGE, cursor });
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
        if (kinWorkDenied(failed)) refused(state.filter, from, failed);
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

/** How long a list off screen is caught up from the stream; past this it is read again. */
const KIN_LIST_KEPT_MS = 5 * 60_000;
const KIN_LISTS_KEPT = 4;

/**
 * Lists kept while their screen is away, so coming back shows what was held: caught up from the
 * stream when recent, else read again with the rows still up, which stay if that read can't be
 * made. One screen holds a list at a time; a few are kept.
 */
export function createKinListKeeper<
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
        if (kept.size <= KIN_LISTS_KEPT) break;
        if (!old.shown) kept.delete(old.key);
      }
    },
    /** A kept list back on screen: caught up when recent, else read again over what it holds. */
    resume: (entry: Kept) =>
      now() - entry.at < KIN_LIST_KEPT_MS ? entry.list.resume() : entry.list.refresh(),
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

/** A host's answer as a page, whatever it calls its rows. */
export function mapPage<A, Row, Page extends KinPage<Row> = KinPage<Row>>(
  result: AtomCommandResult<A, unknown>,
  page: (value: A) => Page,
): AtomCommandResult<Page, unknown> {
  return AsyncResult.isSuccess(result)
    ? AsyncResult.success(page(result.value))
    : AsyncResult.failure(result.cause);
}

export const KIN_PICKER_COPY = {
  searching: "Searching…",
  failed: "Couldn't search.",
  narrow: "Type more to narrow",
  nothing: (noun: string, words: string) => `No ${noun} named “${words}”`,
} as const;

/** The one picker for choosing a person or an agent: Give this to, With, a project's people and lead. */
export const KIN_PEOPLE_PICKER = {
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
export type KinPeoplePickerRow = KinWorkAssignee & { readonly line: string | null };

/**
 * The picker's groups over the people and agents today's menu offers (`choices`): Suggested
 * (who has it now, you, then `suggest` in order), Agents with what each does when given the work,
 * then everyone else A to Z. Typing narrows every group by name; nothing is asked of the host.
 */
export function kinPeoplePicker(input: {
  readonly choices: {
    readonly leads: ReadonlyArray<KinWorkAssignee>;
    readonly people: ReadonlyArray<KinWorkAssignee>;
  };
  readonly me: KinPersonId | null;
  /** Others to suggest after the holder and you, with why: a project's people. */
  readonly suggest?: ReadonlyArray<{ readonly who: KinWorkPrincipal; readonly line: string }>;
  /** Under each agent; null where the pick doesn't hand it work (With). */
  readonly agentLine: string | null;
  /** What `current` reads under the row: "Has it", or "On it" for a project's lead. */
  readonly currentLine?: string;
  readonly query: string;
}): {
  readonly suggested: ReadonlyArray<KinPeoplePickerRow>;
  readonly agents: ReadonlyArray<KinPeoplePickerRow>;
  readonly everyone: ReadonlyArray<KinPeoplePickerRow>;
  /** "Everyone else · 28", or "People" with nobody suggested. */
  readonly everyoneTitle: string;
  /** Suggested, Agents, then everyone else, as drawn: the empty ones left out. */
  readonly groups: ReadonlyArray<{
    readonly title: string;
    readonly rows: ReadonlyArray<KinPeoplePickerRow>;
  }>;
  /** "No one named …" once typing matches nobody. */
  readonly empty: string | null;
  /** That a mention is not a hand-over, where the pick hands the work over. */
  readonly note: string | null;
} {
  const all = [...input.choices.leads, ...input.choices.people];
  const isMe = (row: KinWorkAssignee) =>
    row.principal._tag === "person" && row.principal.personId === input.me;
  const lineOf = (row: KinWorkAssignee, why: string | null): string | null =>
    row.current
      ? (input.currentLine ?? KIN_PEOPLE_PICKER.hasIt)
      : row.invited
        ? KIN_WORK_ASSIGN.invited
        : why;
  const suggested: Array<KinPeoplePickerRow> = [];
  const take = (row: KinWorkAssignee | undefined, why: string | null) => {
    if (row === undefined || suggested.some((one) => one.key === row.key)) return;
    suggested.push({ ...row, line: lineOf(row, why) });
  };
  for (const row of all) if (row.current) take(row, null);
  take(all.find(isMe), null);
  for (const one of input.suggest ?? [])
    take(
      all.find((row) => kinWorkSamePrincipal(row.principal, one.who)),
      one.line,
    );
  const rest = (rows: ReadonlyArray<KinWorkAssignee>) =>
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
  const matching = (rows: ReadonlyArray<KinPeoplePickerRow>) =>
    rows.filter((row) => typed.every((word) => row.name.toLowerCase().includes(word)));
  const shown = {
    suggested: matching(suggested),
    agents: matching(agents),
    everyone: matching(everyone),
  };
  const everyoneTitle =
    shown.suggested.length === 0
      ? KIN_PEOPLE_PICKER.people
      : KIN_PEOPLE_PICKER.everyone(shown.everyone.length);
  const groups = [
    { title: KIN_PEOPLE_PICKER.suggested, rows: shown.suggested },
    { title: KIN_PEOPLE_PICKER.agents, rows: shown.agents },
    { title: everyoneTitle, rows: shown.everyone },
  ].filter((group) => group.rows.length > 0);
  return {
    ...shown,
    everyoneTitle,
    groups,
    empty: words !== "" && groups.length === 0 ? KIN_PEOPLE_PICKER.nothing(words) : null,
    note: input.agentLine === null ? null : KIN_PEOPLE_PICKER.mentionNote,
  };
}

/** Plain choices (a project's people or lead) as the picker's rows, `current` marked. */
export function kinPeoplePickerChoices(
  rows: ReadonlyArray<{ readonly who: KinWorkPrincipal; readonly name: string }>,
  current: KinWorkPrincipal | null = null,
): {
  readonly leads: ReadonlyArray<KinWorkAssignee>;
  readonly people: ReadonlyArray<KinWorkAssignee>;
} {
  const view = (row: (typeof rows)[number]): KinWorkAssignee => ({
    key: kinWorkPrincipalKey(row.who),
    principal: row.who,
    name: row.name,
    avatar: kinWorkAvatar(row.who),
    current: kinWorkSamePrincipal(row.who, current),
  });
  return {
    leads: rows.filter((row) => row.who._tag === "agent").map(view),
    people: rows.filter((row) => row.who._tag === "person").map(view),
  };
}
