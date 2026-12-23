import {
  type KinPersonId,
  type KinWorkPrincipal,
  type KinWorkListResult,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";

import { squashAtomCommandFailure, type AtomCommandResult } from "../state/runtime.ts";
import {
  isKinChatError,
  kinWorkRefused,
  kinWorkAvatar,
  kinWorkPrincipalKey,
  kinWorkSamePrincipal,
  KIN_WORK_ASSIGN,
  type KinWorkAssignee,
} from "./kinWork.ts";
import { kinNowMs } from "./kinNow.ts";

export const KIN_WORK_PAGE = 50;

/** The host refused the read, or no longer finds what it reads: not a failure that may pass. */
const kinWorkDenied = (error: unknown) =>
  kinWorkRefused(error) || (isKinChatError(error) && error.reason === "not_found");

/** A list's rows as far as they have been read, and what is still on its way. */
export interface KinPagedListState<Row> {
  readonly records: ReadonlyArray<Row>;
  /** How many the host has; null before its first answer. */
  readonly total: number | null;
  readonly more: boolean;
  /** The change number the rows were read at; null before the first answer. */
  readonly seq: number | null;
  /** The first read, with nothing to show yet. */
  readonly loading: boolean;
  /** Why the first read failed; null otherwise. */
  readonly failed: unknown;
  /** Rows are shown while they are read again. */
  readonly refreshing: boolean;
  readonly loadingMore: boolean;
  readonly moreFailed: boolean;
  /** A read-again failed, so the rows shown are older than the host's. */
  readonly stale: boolean;
  /** When the rows shown were last read, epoch ms; null before the first answer. */
  readonly readAt: number | null;
}

export const kinPagedListInitial = <Row>(): KinPagedListState<Row> => ({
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

/** One page as a list's host answers with it. */
export type KinPage<Row> = Pick<KinWorkListResult, "total" | "nextCursor" | "seq"> & {
  readonly rows: ReadonlyArray<Row>;
};

/** Reads from the top one owner's action may make on its own when the list moves under it. */
const KIN_LIST_RESTARTS = 2;

/**
 * A list's reads: a page at a time, read again when the host's change number passes the one the
 * rows were read at. Only one read runs at once; a change that arrives meanwhile is remembered
 * and costs a single read afterwards, however many arrived.
 */
export function createKinPagedList<Row>(options: {
  /** Reads one page, from `cursor` when given. */
  readonly read: (page: {
    readonly limit: number;
    readonly cursor?: string;
  }) => Promise<AtomCommandResult<KinPage<Row>, unknown>>;
  /** What makes two rows the same one. */
  readonly idOf: (row: Row) => string;
  readonly onChange: (state: KinPagedListState<Row>) => void;
  readonly now?: () => number;
}) {
  type State = KinPagedListState<Row>;
  // A next page repeating a held row means the list moved between the reads: start again.
  const repeats = (held: ReadonlyArray<Row>, page: ReadonlyArray<Row>) => {
    const seen = new Set(held.map(options.idOf));
    return page.some((row) => seen.has(options.idOf(row)));
  };
  const now = options.now ?? kinNowMs;
  let state: State = kinPagedListInitial();
  // Bumped whenever what is being read stops mattering: a manual refresh, or the end.
  let generation = 0;
  let running = false;
  let cursor: string | null = null;
  /** The highest change number announced while a read was running. */
  let announced: number | null = null;

  const set = (patch: Partial<State>) => {
    state = { ...state, ...patch };
    options.onChange(state);
  };

  /** Nothing held stands: a refusal means the rows are no longer theirs. */
  const refused = (failed: unknown) => {
    cursor = null;
    set({ ...kinPagedListInitial<Row>(), loading: false, failed });
  };

  const afterRead = () => {
    running = false;
    const seen = announced;
    announced = null;
    if (seen !== null) changed(seen);
  };

  /**
   * Reads from the top: one page, or as many as it takes to cover the rows already shown.
   * `restarts` counts the reads from the top this caller's action already made on its own.
   */
  const load = async (want: number, restarts = 0) => {
    const mine = ++generation;
    running = true;
    const records: Array<Row> = [];
    let next: string | null = null;
    let seq: number | null = null;
    let total = 0;
    do {
      const result = await options.read({
        limit: KIN_WORK_PAGE,
        ...(next === null ? {} : { cursor: next }),
      });
      if (mine !== generation) return;
      if (!AsyncResult.isSuccess(result)) {
        const failed = squashAtomCommandFailure(result);
        // Rows already shown stay up, but only through a failure that may pass.
        if (state.seq !== null && !kinWorkDenied(failed))
          set({ refreshing: false, loadingMore: false, stale: true });
        else refused(failed);
        return afterRead();
      }
      if (repeats(records, result.value.rows)) {
        if (restarts < KIN_LIST_RESTARTS) return load(want, restarts + 1);
        // Still moving after both restarts: what is shown stays, said to be behind, for a retry.
        set({ refreshing: false, loadingMore: false, stale: true });
        return afterRead();
      }
      records.push(...result.value.rows);
      next = result.value.nextCursor;
      total = result.value.total;
      // The first page's number: a change during the later pages reads everything again.
      seq ??= result.value.seq;
    } while (next !== null && records.length < want);
    cursor = next;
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

  /** The host announced change number `seq`; only one past the rows' own reads again. */
  function changed(seq: number) {
    if (state.seq !== null && seq <= state.seq && !state.stale) return;
    if (running) announced = Math.max(announced ?? 0, seq);
    else reread();
  }

  const abandon = () => {
    generation += 1;
    running = false;
    announced = null;
  };
  /** Reads from the top now, whatever was in flight. */
  const refresh = () => {
    abandon();
    reread();
  };

  return {
    getState: () => state,
    /** Call once the list is on screen. */
    start: refresh,
    changed,
    /** The next page, when the owner reaches the end of what is shown. */
    loadMore: async () => {
      if (running || state.seq === null || cursor === null) return;
      const mine = ++generation;
      running = true;
      set({ loadingMore: true, moreFailed: false });
      const result = await options.read({ limit: KIN_WORK_PAGE, cursor });
      if (mine !== generation) return;
      if (AsyncResult.isSuccess(result) && repeats(state.records, result.value.rows)) {
        running = false;
        return reread(1);
      }
      if (AsyncResult.isSuccess(result)) {
        cursor = result.value.nextCursor;
        set({
          records: [...state.records, ...result.value.rows],
          total: result.value.total,
          more: cursor !== null,
          loadingMore: false,
        });
      } else {
        const failed = squashAtomCommandFailure(result);
        if (kinWorkDenied(failed)) refused(failed);
        else set({ loadingMore: false, moreFailed: true });
      }
      afterRead();
    },
    /** The retry after a failure, and pull to refresh. */
    refresh,
    /** Stops caring about anything in flight. `start` brings it back. */
    dispose: abandon,
  };
}

/** A host's answer as a page, whatever it calls its rows. */
export function mapPage<A, Row>(
  result: AtomCommandResult<A, unknown>,
  page: (value: A) => KinPage<Row>,
): AtomCommandResult<KinPage<Row>, unknown> {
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
