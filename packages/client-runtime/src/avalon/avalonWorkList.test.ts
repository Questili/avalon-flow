import {
  EnvironmentId,
  AvalonAgentId,
  AvalonChatError,
  avalonApplyWorkRow,
  avalonCompactRecord,
  avalonWorkRowsStart,
  AvalonOrgId,
  AvalonPersonId,
  AvalonRecordId,
  AvalonRecordKey,
  type AvalonPartiesInput,
  type AvalonPartiesResult,
  type AvalonProjectsInput,
  type AvalonRecord,
  type AvalonWorkListInput,
  type AvalonWorkListResult,
  type AvalonWorkRows,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

import type { AtomCommandResult } from "../state/runtime.ts";
import {
  AVALON_LIST_DEFAULT_FILTER,
  avalonListQuery,
  avalonListSameFilter,
} from "./avalonLists.ts";
import {
  avalonListBeside,
  avalonListBesideFor,
  type AvalonListBeside,
} from "./avalonMoneyLists.ts";
import { AVALON_WORK_DEFAULT_FILTER, type AvalonWorkAssignee } from "./avalonWork.ts";
import {
  AVALON_PICKER_COPY,
  AVALON_PICKER_SEARCH_CAP,
  AVALON_WORK_PAGE,
  createAvalonPickerSearch,
  createAvalonPickerSearchSlot,
  avalonPickerSearchView,
  createAvalonListEntries,
  createAvalonPagedList,
  createAvalonListKeeper,
  avalonListShown,
  createAvalonWorkList,
  createAvalonWorkFollowedRead,
  type AvalonPage,
  type AvalonWorkList,
  type AvalonWorkListState,
  AVALON_PEOPLE_PICKER,
  avalonHeldAnswer,
  avalonPeoplePicker,
  avalonPeoplePickerLikely,
  avalonProjectSuggest,
} from "./avalonWorkList.ts";

const isChatError = Schema.is(AvalonChatError);
const orgId = AvalonOrgId.make("invented-org");
const owner = { _tag: "person", personId: AvalonPersonId.make("invented-owner") } as const;
const record = (n: number): AvalonRecord => ({
  recordId: AvalonRecordId.make(`rec-${n}`),
  orgId,
  key: `W-${n}`,
  title: `Invented task ${n}`,
  state: "open",
  waitingOn: null,
  owner,
  category: null,
  side: "ours",
  dueAt: null,
  dueAllDay: false,
  late: false,
  confirmed: true,
  sensitive: false,
  working: false,
  pullRequest: null,
  rev: 1,
  createdAt: "2026-11-10T08:00:00.000Z",
  updatedAt: "2026-11-10T08:00:00.000Z",
  closedAt: null,
});
const page = (from: number, count: number, total: number, seq: number): AvalonWorkListResult => ({
  records: Array.from({ length: count }, (_, index) => record(from + index)),
  total,
  nextCursor: from + count - 1 < total ? `o:${from + count - 1}` : null,
  seq,
  asOf: "2026-11-11T08:00:00.000Z",
});

/** A host whose answers the test releases one at a time, and a clock it winds by hand. */
function harness(rows?: () => AvalonWorkRows | null) {
  const states: Array<AvalonWorkListState> = [];
  const asked: Array<AvalonWorkListInput> = [];
  const waiting: Array<(result: AvalonWorkListResult | AvalonChatError | null) => void> = [];
  const timers: Array<() => void> = [];
  const list = createAvalonWorkList({
    orgId,
    read: (input) => {
      asked.push(input);
      return new Promise((resolve) =>
        waiting.push((result) =>
          resolve(
            result === null || isChatError(result)
              ? AsyncResult.failure(
                  Cause.fail(
                    result ?? new AvalonChatError({ reason: "unavailable", message: "Down." }),
                  ),
                )
              : AsyncResult.success(result),
          ),
        ),
      );
    },
    onChange: (state) => states.push(state),
    now: () => Date.parse("2026-11-11T08:00:00.000Z"),
    hostFilters: () => true,
    schedule: (run) => {
      timers.push(run);
      return () => timers.splice(timers.indexOf(run), 1);
    },
    ...(rows === undefined ? {} : { rows }),
  });
  const answer = async (result: AvalonWorkListResult | AvalonChatError | null) => {
    waiting.shift()?.(result);
    // The controller continues on the promise's microtasks.
    await Promise.resolve();
    await Promise.resolve();
  };
  return {
    list,
    asked,
    answer,
    timers,
    state: () => list.getState(),
    pending: () => waiting.length,
  };
}

describe("createAvalonWorkList", () => {
  it("reads one page, then the next from the host's cursor", async () => {
    const h = harness();
    h.list.start();
    expect(h.state().loading).toBe(true);
    await h.answer(page(1, AVALON_WORK_PAGE, 120, 7));
    expect(h.state()).toMatchObject({ loading: false, total: 120, more: true, seq: 7 });
    expect(h.state().records).toHaveLength(AVALON_WORK_PAGE);

    void h.list.loadMore();
    expect(h.state().loadingMore).toBe(true);
    expect(h.asked.at(-1)).toMatchObject({ cursor: "o:50", limit: AVALON_WORK_PAGE, open: true });
    await h.answer(page(51, AVALON_WORK_PAGE, 120, 7));
    expect(h.state().records).toHaveLength(100);
    expect(h.state().more).toBe(true);
  });

  it("reads again only when the host's change number passes the rows'", async () => {
    const h = harness();
    h.list.start();
    await h.answer(page(1, 3, 3, 7));
    h.list.changed(7);
    h.list.changed(6);
    expect(h.pending()).toBe(0);

    h.list.changed(8);
    expect(h.state().refreshing).toBe(true);
    await h.answer(page(1, 4, 4, 8));
    expect(h.state()).toMatchObject({ refreshing: false, seq: 8, total: 4 });
  });

  it("answers a burst of changes during a read with one more read", async () => {
    const h = harness();
    h.list.start();
    h.list.changed(8);
    h.list.changed(9);
    h.list.changed(10);
    expect(h.asked).toHaveLength(1);
    await h.answer(page(1, 3, 3, 8));
    expect(h.asked).toHaveLength(2);
    await h.answer(page(1, 3, 3, 10));
    expect(h.pending()).toBe(0);
    expect(h.state().seq).toBe(10);
  });

  it("covers every row already shown when it reads again", async () => {
    const h = harness();
    h.list.start();
    await h.answer(page(1, AVALON_WORK_PAGE, 120, 7));
    void h.list.loadMore();
    await h.answer(page(51, AVALON_WORK_PAGE, 120, 7));

    h.list.changed(8);
    await h.answer(page(1, AVALON_WORK_PAGE, 121, 8));
    // Half the shown rows have been read again; the old ones stay up until the rest arrive.
    expect(h.state().seq).toBe(7);
    await h.answer(page(51, AVALON_WORK_PAGE, 121, 8));
    expect(h.state().records).toHaveLength(100);
    expect(h.state()).toMatchObject({ seq: 8, total: 121, more: true, refreshing: false });
  });

  it("drops an answer for a filter the owner has left", async () => {
    const h = harness();
    h.list.start();
    h.list.setFilter({ ...AVALON_WORK_DEFAULT_FILTER, view: "late" });
    expect(h.asked.at(-1)).toMatchObject({ late: true });
    await h.answer(page(1, 5, 5, 7));
    expect(h.state().loading).toBe(true);
    await h.answer(page(9, 1, 1, 7));
    expect(h.state().records.map((held) => held.key)).toEqual(["W-9"]);
  });

  it("keeps the rows up while another filter is read, then shows its own", async () => {
    const h = harness();
    h.list.start();
    await h.answer(page(1, 3, 3, 7));
    h.list.setFilter({ ...AVALON_WORK_DEFAULT_FILTER, view: "late" });
    // Switching Mine to Team draws what was there until the new rows come, never a blank list.
    expect(h.state().records).toHaveLength(3);
    expect(h.state()).toMatchObject({ refreshing: true, seq: 7 });
    await h.answer(page(9, 1, 1, 7));
    expect(h.state().records.map((held) => held.key)).toEqual(["W-9"]);
    expect(h.state()).toMatchObject({ refreshing: false, loading: false });
  });

  it("drops the rows of a filter it has left when the new one's read fails", async () => {
    const h = harness();
    h.list.start();
    await h.answer(page(1, 3, 3, 7));
    h.list.setFilter({ ...AVALON_WORK_DEFAULT_FILTER, view: "late" });
    await h.answer(null);
    expect(h.state().records).toHaveLength(0);
    expect(h.state().seq).toBe(null);
  });

  it("waits for a pause in typing, keeping the rows up meanwhile", async () => {
    const h = harness();
    h.list.start();
    await h.answer(page(1, 3, 3, 7));
    h.list.setFilter({ ...AVALON_WORK_DEFAULT_FILTER, text: "q" });
    h.list.setFilter({ ...AVALON_WORK_DEFAULT_FILTER, text: "quote" });
    expect(h.asked).toHaveLength(1);
    expect(h.timers).toHaveLength(1);
    expect(h.state().records).toHaveLength(3);

    h.timers.shift()?.();
    expect(h.asked.at(-1)).toMatchObject({ text: "quote" });
    await h.answer(page(2, 1, 1, 7));
    expect(h.state().records.map((held) => held.key)).toEqual(["W-2"]);
  });

  it("keeps the rows up when reading again fails, and tries on the next change", async () => {
    const h = harness();
    h.list.start();
    await h.answer(page(1, 3, 3, 7));
    h.list.changed(8);
    await h.answer(null);
    // Offline, the list says when its rows were read, as a chat does.
    expect(h.state()).toMatchObject({
      stale: true,
      failed: null,
      refreshing: false,
      readAt: Date.parse("2026-11-11T08:00:00.000Z"),
    });
    expect(h.state().records).toHaveLength(3);

    // Reconnecting announces the same number again; stale rows are read anyway.
    h.list.changed(8);
    await h.answer(page(1, 4, 4, 8));
    expect(h.state()).toMatchObject({ stale: false, seq: 8 });

    // Connected but nothing new announced: pull to refresh is the way back.
    h.list.changed(9);
    await h.answer(null);
    expect(h.state().stale).toBe(true);
    h.list.refresh();
    expect(h.state()).toMatchObject({ stale: true, refreshing: true });
    await h.answer(page(1, 5, 5, 9));
    expect(h.state()).toMatchObject({ stale: false, refreshing: false, seq: 9 });
    expect(h.state().records).toHaveLength(5);

    // A refusal is no passing failure: the rows were someone else's to show, so they go.
    for (const [seq, reason] of [
      [10, "not_allowed"],
      [11, "not_found"],
    ] as const) {
      h.list.changed(seq);
      const refused = new AvalonChatError({ reason, message: "Not yours." });
      await h.answer(refused);
      expect(h.state()).toMatchObject({ records: [], stale: false, failed: refused });
      h.list.refresh();
      await h.answer(page(1, 5, 5, seq));
    }
  });

  it("says so when the first read fails, and retries on demand or when the host is heard again", async () => {
    const h = harness();
    h.list.start();
    await h.answer(null);
    expect(h.state().loading).toBe(false);
    expect(h.state().failed).toBeInstanceOf(AvalonChatError);

    // Reconnecting announces a number the list never got to read at.
    h.list.changed(7);
    expect(h.pending()).toBe(1);
    await h.answer(null);
    expect(h.state().failed).toBeInstanceOf(AvalonChatError);

    h.list.refresh();
    expect(h.state()).toMatchObject({ loading: true, failed: null });
    await h.answer(page(1, 2, 2, 7));
    expect(h.state().records).toHaveLength(2);
  });

  it("applies the tasks the stream sent in place, and reads again when the stream starts over", async () => {
    let rows = avalonWorkRowsStart(7);
    const h = harness(() => rows);
    h.list.start();
    await h.answer(page(1, 3, 3, 7));
    await Promise.resolve();

    const added = { ...record(9), createdAt: "2026-11-11T09:00:00.000Z" };
    rows = avalonApplyWorkRow(
      rows,
      { _tag: "upsert", seq: 8, list: "work", record: avalonCompactRecord(added), fresh: true },
      orgId,
    );
    h.list.changed(8);
    rows = avalonApplyWorkRow(rows, { _tag: "removed", seq: 9, key: "W-2", list: "work" }, orgId);
    h.list.changed(9);
    expect(h.asked).toHaveLength(1);
    expect(h.state().records.map((held) => held.key)).toEqual(["W-1", "W-3", "W-9"]);
    expect(h.state()).toMatchObject({ total: 3, seq: 9, more: false });

    // The host couldn't say what changed: the same number still reads everything again.
    rows = avalonWorkRowsStart(9, 1);
    h.list.changed(9);
    expect(h.asked).toHaveLength(2);
  });

  it("finishes an interrupted pull when the same viewer returns to the list", async () => {
    const h = harness();
    h.list.start();
    await h.answer(page(1, 1, 1, 7));

    h.list.refresh();
    h.list.dispose();
    h.list.resume();
    await h.answer(page(1, 2, 2, 8));
    expect(h.state()).toMatchObject({ refreshing: true, total: 1 });
    await h.answer(page(1, 3, 3, 9));
    expect(h.state()).toMatchObject({ refreshing: false, total: 3, seq: 9 });
  });

  it("comes back to a kept list without reading, catching up from what the stream sent", async () => {
    let rows = avalonWorkRowsStart(7);
    let clock = 0;
    const keeper = createAvalonListKeeper<AvalonWorkList, AvalonWorkListState>(() => clock);
    const h = harness(() => rows);
    const first = keeper.take("tasks", () => h.list, "rhea");
    expect(keeper.wasKept(first)).toBe(false);
    keeper.show(first, () => {});
    h.list.start();
    await h.answer(page(1, 3, 3, 7));
    keeper.hide(first);

    // Away, a task arrives on the stream; back, it shows with no read of the page.
    rows = avalonApplyWorkRow(
      rows,
      { _tag: "upsert", seq: 8, list: "work", record: avalonCompactRecord(record(4)), fresh: true },
      orgId,
    );
    const again = keeper.take("tasks", () => harness().list, "rhea");
    expect(again).toBe(first);
    expect(keeper.wasKept(again)).toBe(true);
    keeper.show(again, () => {});
    keeper.resume(again);
    again.list.changed(8);
    expect(h.asked).toHaveLength(1);
    expect(h.state().records.map((held) => held.key)).toEqual(["W-1", "W-2", "W-3", "W-4"]);

    // Shown elsewhere, it isn't handed out again.
    expect(keeper.take("tasks", () => harness().list, "rhea")).not.toBe(first);
    keeper.hide(again);

    // Someone else signed in on this phone, or not yet known: never another person's list.
    expect(keeper.take("tasks", () => harness().list, "arjun")).not.toBe(first);
    expect(keeper.take("tasks", () => harness().list, null)).not.toBe(first);

    // Left too long, it is read again; what it held stays up, and through a read that fails.
    clock += 10 * 60_000;
    const later = keeper.take("tasks", () => harness().list, "rhea");
    expect(later).toBe(first);
    keeper.show(later, () => {});
    keeper.resume(later);
    expect(h.asked).toHaveLength(2);
    expect(h.state()).toMatchObject({ refreshing: true, failed: null });
    await h.answer(null);
    expect(h.state()).toMatchObject({ stale: true, failed: null });
    expect(h.state().records.map((held) => held.key)).toEqual(["W-1", "W-2", "W-3", "W-4"]);
  });
});

describe("createAvalonPagedList recovering from a list that moved", () => {
  type Row = { key: string; rev: number };
  type Fact = AvalonPage<Row> & { fact: string };
  const top = (seq: number, total = 101): Fact => ({
    rows: Array.from({ length: 50 }, (_, i) => ({ key: `INV-${i + 1}`, rev: seq })),
    nextCursor: total > 50 ? "o:50" : null,
    seq,
    total,
    fact: seq === 10 ? "paidOn:2026-11-02" : "credited",
  });
  const next = (from: number, length: number, seq: number, total: number): Fact => ({
    rows: Array.from({ length }, (_, i) => ({ key: `INV-${from + i}`, rev: seq })),
    nextCursor: from + length - 1 < total ? `o:${from + length - 1}` : null,
    seq,
    total,
    fact: "continuation",
  });

  /** 100 rows held; Show more meets a repeat, and every read from the top after it moves again or fails. */
  async function moving(mode: "keeps-moving" | "unavailable") {
    const cursors: Array<string | undefined> = [];
    const took: Array<string> = [];
    const ready = Promise.withResolvers<void>();
    const settled = Promise.withResolvers<void>();
    let rounds = 0;
    let rejected = false;
    const list = createAvalonPagedList<{ text: string }, Row, Fact>({
      initial: { text: "" },
      sameFilter: (a, b) => a.text === b.text,
      idOf: (row) => row.key,
      schedule: () => () => {},
      took: (_filter, _cursor, value) => {
        if (value !== null) took.push(value.fact);
      },
      onChange: (state) => {
        if (state.seq === 10 && !state.loading) ready.resolve();
        if (rejected && (!state.refreshing || state.stale)) settled.resolve();
      },
      read: async (_filter, { cursor }) => {
        cursors.push(cursor);
        if (cursors.length === 1) return AsyncResult.success(top(10));
        if (!rejected && cursor === "o:100") {
          rejected = true;
          return AsyncResult.success({ ...next(100, 1, 11, 101), fact: "rejected-credit" });
        }
        if (!rejected) return AsyncResult.success(next(51, 50, 10, 101));
        if (mode === "unavailable")
          return AsyncResult.failure(
            Cause.fail(new AvalonChatError({ reason: "unavailable", message: "Invented outage" })),
          );
        if (cursor === undefined) return AsyncResult.success(top(11 + 2 * ++rounds));
        return AsyncResult.success(next(50, 50, 12 + 2 * rounds, 101));
      },
    });
    list.start();
    await ready.promise;
    await list.loadMore();
    await list.loadMore();
    await settled.promise;
    return { list, took, cursors: cursors.map((one) => one ?? "top") };
  }

  it("restarts from the top at most twice for one Show more, then keeps what was shown, stale", async () => {
    const { list, took, cursors } = await moving("keeps-moving");
    expect(cursors).toEqual(["top", "o:50", "o:100", "top", "o:50", "top", "o:50"]);
    const state = list.getState();
    expect([state.records.length, state.records.at(-1), state.total, state.seq, took]).toEqual([
      100,
      { key: "INV-100", rev: 10 },
      101,
      10,
      ["paidOn:2026-11-02", "continuation"],
    ]);
    expect(state).toMatchObject({ stale: true, refreshing: false, loadingMore: false, more: true });
    list.dispose();
  });

  it("leaves Show more usable when the read again after a repeat fails", async () => {
    const { list, took } = await moving("unavailable");
    expect(list.getState()).toMatchObject({
      seq: 10,
      stale: true,
      refreshing: false,
      loadingMore: false,
      more: true,
    });
    expect([list.getState().records.length, took]).toEqual([
      100,
      ["paidOn:2026-11-02", "continuation"],
    ]);
    list.dispose();
  });
});

describe("createAvalonListEntries", () => {
  it("reads again from the top when a next page repeats a row it holds, taking nothing from that page", async () => {
    const waiting: Array<(result: AtomCommandResult<AvalonWorkListResult, unknown>) => void> = [];
    let held: AvalonListBeside | null = null;
    const entries = createAvalonListEntries({
      initial: AVALON_LIST_DEFAULT_FILTER,
      sameFilter: avalonListSameFilter,
      query: (request) => avalonListQuery(orgId, "invoices", request),
      read: () => new Promise((resolve) => waiting.push(resolve)),
      onChange: () => {},
      schedule: () => () => {},
      rows: () => null,
      took: (input, accepted, value) => {
        held = value === null ? null : avalonListBeside(held, accepted, input, value);
      },
    });
    const shown = () => {
      const state = entries.getState();
      return [
        state.records.length,
        state.total,
        state.records.find((one) => one.key === "INV-50")?.rev,
        avalonListBesideFor(held, state.filter).days.get("INV-50"),
      ];
    };
    const row = { ...record(50), key: "INV-50", state: "done" as const };
    const first = page(1, 50, 51, 10);
    entries.start();
    waiting[0]!(
      AsyncResult.success({
        ...first,
        records: [...first.records.slice(0, 49), row],
        days: [{ key: row.key, paidOn: "2026-11-02" }],
      }),
    );
    await vi.waitFor(() => expect(entries.getState().seq).toBe(10));
    const more = entries.loadMore();
    // The list moved while the next page was read: the same invoice comes back at its next rev.
    waiting[1]!(
      AsyncResult.success({
        ...page(51, 1, 51, 11),
        records: [{ ...row, rev: 2 }],
        days: [{ key: row.key, credited: true }],
      }),
    );
    await more;
    expect(shown()).toEqual([50, 51, 1, { key: row.key, paidOn: "2026-11-02" }]);

    const moved = page(1, 50, 50, 11);
    waiting[2]!(
      AsyncResult.success({
        ...moved,
        records: [...moved.records.slice(0, 49), { ...row, rev: 2 }],
        days: [{ key: row.key, credited: true }],
      }),
    );
    await vi.waitFor(() => expect(entries.getState().seq).toBe(11));
    expect(shown()).toEqual([50, 50, 2, { key: row.key, credited: true }]);
    expect(entries.getState().more).toBe(false);
  });

  it("hands on what came beside a page only once the list takes it, and nothing after a refusal", async () => {
    const waiting: Array<(result: AtomCommandResult<AvalonWorkListResult, unknown>) => void> = [];
    const took: Array<number | null> = [];
    const entries = createAvalonListEntries({
      initial: { text: "" },
      sameFilter: (a, b) => a.text === b.text,
      query: () => ({ orgId, list: "invoices", partyTotals: true }),
      read: () => new Promise((resolve) => waiting.push(resolve)),
      onChange: () => {},
      schedule: () => () => {},
      rows: () => null,
      took: (_input, _filter, value) => took.push(value === null ? null : value.seq),
    });
    entries.start();
    entries.refresh();
    waiting[1]!(AsyncResult.success(page(1, 1, 1, 2)));
    await vi.waitFor(() => expect(took).toEqual([2]));
    // The older answer lands late: the list doesn't take it, so its figures go nowhere.
    waiting[0]!(AsyncResult.success(page(1, 1, 1, 1)));
    entries.refresh();
    const refused = new AvalonChatError({ reason: "not_allowed", message: "Not yours." });
    waiting[2]!(AsyncResult.failure(Cause.fail(refused)));
    await vi.waitFor(() => expect(took).toEqual([2, null]));
  });

  it("holds a quotes page through a task or invoice changing, and reads again for a quote", async () => {
    let rows = avalonWorkRowsStart(7);
    const asked: Array<AvalonWorkListInput> = [];
    const quote = (n: number): AvalonRecord => ({ ...record(n), key: `QT-${n}` });
    const entries = createAvalonListEntries({
      initial: { text: "" },
      sameFilter: (a, b) => a.text === b.text,
      query: () => ({ orgId, list: "quotes", open: true }),
      read: (input) => {
        asked.push(input);
        return Promise.resolve(
          AsyncResult.success({ ...page(1, 2, 2, 7), records: [quote(1), quote(2)] }),
        );
      },
      onChange: () => {},
      schedule: () => () => {},
      rows: () => rows,
    });
    entries.start();
    await vi.waitFor(() => expect(entries.getState().seq).toBe(7));
    expect(asked).toHaveLength(1);

    rows = avalonApplyWorkRow(
      rows,
      { _tag: "upsert", seq: 8, list: "work", record: avalonCompactRecord(record(9)), fresh: true },
      orgId,
    );
    entries.changed(8);
    rows = avalonApplyWorkRow(
      rows,
      {
        _tag: "upsert",
        seq: 9,
        list: "invoices",
        record: avalonCompactRecord({ ...record(3), key: "INV-3" }),
      },
      orgId,
    );
    entries.changed(9);
    expect(asked).toHaveLength(1);
    expect(entries.getState()).toMatchObject({ seq: 9, total: 2 });

    rows = avalonApplyWorkRow(
      rows,
      { _tag: "upsert", seq: 10, list: "quotes", record: avalonCompactRecord(quote(1)) },
      orgId,
    );
    entries.changed(10);
    expect(asked).toHaveLength(2);
  });
});

describe("createAvalonPickerSearch", () => {
  // Only names and keys reach a picker; the rest of a row is the host's.
  const named = (names: ReadonlyArray<string>, more = false) =>
    AsyncResult.success({
      parties: names.map((name, index) => ({
        key: AvalonRecordKey.make(`C-${index + 101}`),
        name,
      })),
      total: names.length,
      nextCursor: more ? `o:${names.length}` : null,
      seq: 1,
      asOf: "2026-11-11T08:00:00.000Z",
    } as unknown as AvalonPartiesResult);
  function harness(
    answer: (input: AvalonPartiesInput) => AtomCommandResult<AvalonPartiesResult, unknown>,
  ) {
    const asked: Array<AvalonPartiesInput> = [];
    const timers: Array<() => void> = [];
    const settled: Array<() => void> = [];
    const search = createAvalonPickerSearch({
      orgId,
      kind: "clients",
      done: false,
      readClients: async (input) => {
        asked.push(input);
        return answer(input);
      },
      readProjects: (_input: AvalonProjectsInput) => {
        throw new Error("A client picker never reads projects.");
      },
      onChange: (state) => {
        if (!state.loading) settled.splice(0).forEach((resolve) => resolve());
      },
      schedule: (run) => {
        timers.push(run);
        return () => timers.splice(timers.indexOf(run), 1);
      },
    });
    // The host's answer has landed once the search stops loading.
    const pause = () => {
      const answered = new Promise<void>((resolve) => settled.push(resolve));
      timers.shift()?.();
      return answered;
    };
    return { search, asked, timers, pause };
  }
  const loaded = {
    open: [{ key: AvalonRecordKey.make("C-1"), title: "Invented Orbit Dental" }],
    done: [],
  };
  const view = (
    state: ReturnType<typeof harness>["search"],
    held: { key: AvalonRecordKey; title: string } | null,
  ) => avalonPickerSearchView({ noun: "client", search: state.getState(), loaded, held });

  it("asks the host once typing pauses, with the words, and never with nothing typed", async () => {
    const h = harness(() => named(["Invented Kestrel Freight"]));
    expect(view(h.search, null).open).toEqual(loaded.open);
    h.search.type("k");
    h.search.type("ke");
    h.search.type("kestrel ");
    expect(h.asked).toEqual([]);
    expect(h.timers).toHaveLength(1);
    expect(h.search.getState().loading).toBe(true);
    await h.pause();
    expect(h.asked).toEqual([{ orgId, limit: AVALON_PICKER_SEARCH_CAP, text: "kestrel" }]);
    expect(view(h.search, null)).toMatchObject({
      open: [{ key: "C-101", title: "Invented Kestrel Freight" }],
      loading: false,
      note: null,
    });
    h.search.type("");
    expect(h.timers).toHaveLength(0);
    expect(view(h.search, null).open).toEqual(loaded.open);
  });

  it("keeps the current value listed while its name matches, and says when nothing does", async () => {
    const held = { key: AvalonRecordKey.make("C-140"), title: "Invented Zephyr Kitchens" };
    const h = harness((input) =>
      named(input.text === "zephyr" ? [] : ["Invented Kestrel Freight"]),
    );
    expect(view(h.search, held).open.map((ref) => ref.key)).toEqual(["C-140", "C-1"]);
    h.search.type("zephyr");
    await h.pause();
    expect(view(h.search, held)).toMatchObject({ open: [held], note: null });
    h.search.type("nobody");
    await h.pause();
    expect(view(h.search, held)).toMatchObject({ open: [{ key: "C-101" }] });
    const empty = harness(() => named([]));
    empty.search.type("Nobody ");
    await empty.pause();
    expect(view(empty.search, held)).toMatchObject({
      open: [],
      note: AVALON_PICKER_COPY.nothing("client", "Nobody"),
    });
    expect(AVALON_PICKER_COPY.nothing("client", "Nobody")).toBe("No client named “Nobody”");
  });

  it("lists only what this viewer may pick, from the page held and the host's answer alike", async () => {
    const h = harness(() => named(["Invented Kestrel Freight", "Invented Kestrel Dental"]));
    const only = new Set(["C-102"]);
    const pick = () =>
      avalonPickerSearchView({
        noun: "client",
        search: h.search.getState(),
        loaded,
        held: null,
        only,
      });
    expect(pick().open).toEqual([]);
    h.search.type("kestrel");
    await h.pause();
    expect(pick().open.map((ref) => ref.key)).toEqual(["C-102"]);
  });

  it("asks for more letters at the cap, and tries again after a failure", async () => {
    let fail = true;
    const h = harness(() =>
      fail
        ? AsyncResult.failure(
            Cause.fail(new AvalonChatError({ reason: "unavailable", message: "Down." })),
          )
        : named(
            Array.from({ length: AVALON_PICKER_SEARCH_CAP }, (_, index) => `Invented ${index}`),
            true,
          ),
    );
    h.search.type("invented");
    await h.pause();
    expect(view(h.search, null)).toMatchObject({
      failure: { kind: "busy", retry: true },
      loading: false,
      note: null,
    });
    fail = false;
    await h.search.retry();
    expect(h.asked).toHaveLength(2);
    expect(view(h.search, null).note).toBe(AVALON_PICKER_COPY.narrow);
  });

  it("follows its target: a picker reused for another host or company asks that one", async () => {
    const asked: Array<readonly [string, AvalonPartiesInput]> = [];
    const timers: Array<() => void> = [];
    const slot = createAvalonPickerSearchSlot((target) =>
      createAvalonPickerSearch({
        ...target,
        readClients: async (input) => {
          asked.push([target.environmentId, input]);
          return named(["Invented Kestrel Freight"]);
        },
        readProjects: () => {
          throw new Error("A client picker never reads projects.");
        },
        onChange: () => {},
        schedule: (run) => {
          timers.push(run);
          return () => timers.splice(timers.indexOf(run), 1);
        },
      }),
    );
    const other = AvalonOrgId.make("invented-other-org");
    const at = (environment: string, org: AvalonOrgId) =>
      slot({
        environmentId: EnvironmentId.make(environment),
        orgId: org,
        kind: "clients",
        done: false,
      });
    const first = at("env-a", orgId);
    expect(at("env-a", orgId)).toBe(first);
    const moved = at("env-a", other);
    expect(moved).not.toBe(first);
    expect(moved.getState().text).toBe("");
    moved.type("kestrel");
    timers.shift()?.();
    at("env-b", other).type("kestrel");
    timers.shift()?.();
    expect(asked.map(([environmentId, input]) => [environmentId, input.orgId])).toEqual([
      ["env-a", other],
      ["env-b", other],
    ]);
  });
});

describe("avalonListShown", () => {
  it.each([
    ["rows held, offline", { seq: 4, loading: false, failed: null }, "offline", "rows"],
    [
      "nothing held, offline, the read pending",
      { seq: null, loading: true, failed: null },
      "offline",
      "offline",
    ],
    [
      "nothing held, offline, the read failed",
      { seq: null, loading: false, failed: "down" },
      "offline",
      "offline",
    ],
    [
      "nothing held, still connecting",
      { seq: null, loading: true, failed: null },
      "connecting",
      "loading",
    ],
    [
      "nothing held, connected, failed",
      { seq: null, loading: false, failed: "down" },
      "connected",
      "failed",
    ],
  ] as const)("%s", (_, state, link, shown) => {
    expect(avalonListShown(state, link)).toBe(shown);
  });
});

describe("avalonHeldAnswer and a held project's people", () => {
  it("reads only what a read already holds, and never starts one", () => {
    const registry = AtomRegistry.make();
    let reads = 0;
    const project = Atom.make(() => {
      reads += 1;
      return AsyncResult.success({
        name: "Bakery launch",
        owner: { _tag: "person" as const, personId: AvalonPersonId.make("meera") },
        members: [{ _tag: "agent" as const, agentId: AvalonAgentId.make("chief") }],
      });
    });
    expect(avalonHeldAnswer(registry, project)).toBeNull();
    expect(reads).toBe(0);
    const unmount = registry.mount(project);
    const held = avalonHeldAnswer(registry, project);
    expect(reads).toBe(1);
    expect(avalonProjectSuggest(held).map((one) => [one.who._tag, one.line])).toEqual([
      ["person", "On Bakery launch"],
      ["agent", "On Bakery launch"],
    ]);
    unmount();
    expect(avalonProjectSuggest(null)).toEqual([]);
  });
});

describe("avalonPeoplePicker", () => {
  const person = (id: string, name: string, extra: Partial<AvalonWorkAssignee> = {}) => ({
    key: `person:${id}`,
    principal: { _tag: "person" as const, personId: AvalonPersonId.make(id) },
    name,
    avatar: { kind: "person" as const, seed: id },
    current: false,
    ...extra,
  });
  const agent = (id: string, name: string) => ({
    key: `agent:${id}`,
    principal: { _tag: "agent" as const, agentId: AvalonAgentId.make(id) },
    name,
    avatar: { kind: "agent" as const, agentId: AvalonAgentId.make(id), seed: id },
    current: false,
  });
  const choices = {
    leads: [agent("chief", "Chief of staff"), agent("finance", "Finance")],
    people: [
      person("rhea", "You"),
      person("zoya", "Zoya Sheikh"),
      person("arjun", "Arjun Rao"),
      person("meera", "Meera Iyer", { current: true }),
      person("dev", "Dev Malhotra"),
      person("aanya", "Aanya Desai", { invited: true }),
    ],
  };
  const picker = (query = "") =>
    avalonPeoplePicker({
      choices,
      me: AvalonPersonId.make("rhea"),
      suggest: [
        { who: { _tag: "person", personId: AvalonPersonId.make("dev") }, line: "On Lumen Grove" },
        { who: { _tag: "person", personId: AvalonPersonId.make("meera") }, line: "On Lumen Grove" },
      ],
      agentLine: AVALON_PEOPLE_PICKER.agentStarts,
      query,
    });
  const names = (rows: ReadonlyArray<{ readonly name: string }>) => rows.map((row) => row.name);

  it("suggests who has it, you, then the project's people; agents say what happens; the rest A to Z", () => {
    const view = picker();
    expect(view.suggested.map((row) => [row.name, row.line])).toEqual([
      ["Meera Iyer", "Has it"],
      ["You", null],
      ["Dev Malhotra", "On Lumen Grove"],
    ]);
    expect(view.agents.map((row) => row.line)).toEqual([
      AVALON_PEOPLE_PICKER.agentStarts,
      AVALON_PEOPLE_PICKER.agentStarts,
    ]);
    expect(names(view.everyone)).toEqual(["Aanya Desai", "Arjun Rao", "Zoya Sheikh"]);
    expect(view.everyone[0]?.line).toBe("Invited, hasn't joined yet");
    expect(view.everyoneTitle).toBe("Everyone else · 3");
    expect(view.groups.map((group) => group.title)).toEqual([
      "Suggested",
      "Agents",
      "Everyone else · 3",
    ]);
    expect(view.empty).toBeNull();
  });

  it("narrows every group by what is typed, and says when nobody matches", () => {
    const view = picker("ra");
    expect(names(view.suggested)).toEqual(["Meera Iyer", "Dev Malhotra"]);
    expect(names(view.everyone)).toEqual(["Arjun Rao"]);
    expect(names(picker("de").suggested)).toEqual(["Dev Malhotra"]);
    expect(names(picker("de").everyone)).toEqual(["Aanya Desai"]);
    expect(picker("zz").empty).toBe("No one named “zz”");
    // With nobody suggested the rest is just People.
    expect(picker("zoya").everyoneTitle).toBe("People");
    // Empty groups are left out.
    expect(picker("zoya").groups.map((group) => group.title)).toEqual(["People"]);
  });

  it("says an agent given the work starts at once with your access, and that a mention is not giving", () => {
    const view = picker();
    expect(view.agents.every((row) => row.line === AVALON_PEOPLE_PICKER.agentStarts)).toBe(true);
    expect(view.note).toBe("Mentioning someone in a chat doesn't give them the task.");
    // With adds people to it without giving it: no hand-over to explain.
    expect(
      avalonPeoplePicker({ choices, me: AvalonPersonId.make("rhea"), agentLine: null, query: "" })
        .note,
    ).toBeNull();
    // Part of a name still finds them.
    expect(names(picker("zo").everyone)).toEqual(["Zoya Sheikh"]);
    expect(names(picker("fin").agents)).toEqual(["Finance"]);
  });

  it("offers only what it is given, and New task's likely five skip the invited", () => {
    const withOnly = avalonPeoplePicker({
      choices: { leads: [], people: [person("zoya", "Zoya Sheikh")] },
      me: AvalonPersonId.make("rhea"),
      agentLine: null,
      query: "",
    });
    expect(names(withOnly.suggested)).toEqual([]);
    expect(names(withOnly.everyone)).toEqual(["Zoya Sheikh"]);
    expect(names(avalonPeoplePickerLikely(picker(), 5))).toEqual([
      "Meera Iyer",
      "You",
      "Dev Malhotra",
      "Chief of staff",
      "Finance",
    ]);
  });
});

// The re-check's pager probes (recheck-money-lists.md, finding 2).
describe("a list's pages and their figures", () => {
  function reviewPager() {
    const waiting: Array<(result: AtomCommandResult<AvalonWorkListResult, unknown>) => void> = [];
    const took: Array<[string, number | null]> = [];
    const entries = createAvalonListEntries({
      initial: { text: "" },
      sameFilter: (a, b) => a.text === b.text,
      query: (filter) => ({ orgId, list: "invoices", text: filter.text, partyTotals: true }),
      read: () => new Promise((resolve) => waiting.push(resolve)),
      onChange: () => {},
      schedule: () => () => {},
      rows: () => null,
      took: (_input, filter, value) => took.push([filter.text, value?.seq ?? null]),
    });
    const answer = (index: number, value: AvalonWorkListResult | null) =>
      waiting[index]!(
        value === null
          ? AsyncResult.failure(
              Cause.fail(new AvalonChatError({ reason: "not_allowed", message: "Not yours." })),
            )
          : AsyncResult.success(value),
      );
    const flush = async () => {
      for (let i = 0; i < 8; ++i) await Promise.resolve();
    };
    return { entries, answer, took, flush, waiting };
  }

  it("drops a success after a newer success, after refusal, and after a filter change", async () => {
    const { entries, answer, took, flush } = reviewPager();
    entries.start();
    entries.refresh();
    answer(1, page(2, 1, 1, 2));
    await flush();
    answer(0, page(1, 1, 1, 1));
    await flush();
    expect(took).toEqual([["", 2]]);
    entries.refresh();
    entries.refresh();
    answer(3, null);
    await flush();
    answer(2, page(1, 1, 1, 3));
    await flush();
    expect(took).toEqual([
      ["", 2],
      ["", null],
    ]);
    expect(entries.getState().records).toEqual([]);
    entries.refresh();
    entries.setFilter({ text: "only this client" });
    answer(5, page(2, 1, 1, 6));
    await flush();
    answer(4, page(1, 1, 1, 5));
    await flush();
    expect(took).toEqual([
      ["", 2],
      ["", null],
      ["only this client", 6],
    ]);
    expect(entries.getState().records.map((row) => row.key)).toEqual(["W-2"]);
  });

  it("a refused next page clears the held rows and their figures together", async () => {
    const { entries, answer, took, flush } = reviewPager();
    entries.start();
    answer(0, page(1, 50, 51, 1));
    await flush();
    const more = entries.loadMore();
    answer(1, null);
    await more;
    expect([took, entries.getState().records.length]).toEqual([
      [
        ["", 1],
        ["", null],
      ],
      0,
    ]);
  });

  it("a refresh over several pages publishes its figures only when its rows commit", async () => {
    const { entries, answer, took, flush, waiting } = reviewPager();
    entries.start();
    answer(0, page(1, 50, 51, 1));
    await flush();
    const more = entries.loadMore();
    answer(1, page(51, 1, 51, 1));
    await more;
    expect(entries.getState().seq).toBe(1);
    entries.refresh();
    answer(2, page(1, 50, 52, 2));
    await flush();
    expect(waiting).toHaveLength(4);
    expect([entries.getState().seq, took.at(-1)?.[1]]).toEqual([1, 1]);
  });
});

describe("createAvalonWorkFollowedRead", () => {
  it("says a first read failed instead of showing no tasks, and Try again reads it again", async () => {
    const refused = new AvalonChatError({ reason: "unavailable", message: "Down." });
    const answers: Array<AtomCommandResult<AvalonWorkListResult, unknown>> = [
      AsyncResult.failure(Cause.fail(refused)),
      AsyncResult.success(page(1, 2, 2, 1)),
    ];
    const reads = vi.fn(async () => answers.shift()!);
    const seen: Array<{ records: ReadonlyArray<AvalonRecord>; failed: unknown }> = [];
    let settled = Promise.withResolvers<void>();
    const follower = createAvalonWorkFollowedRead({
      read: reads,
      rows: () => null,
      onChange: (records, _input, failed) => {
        seen.push({ records, failed });
        settled.resolve();
      },
    });
    follower.update({ orgId, owner, open: true, limit: 20 });
    await settled.promise;
    expect(seen.at(-1)?.records).toEqual([]);
    expect(Cause.squash(seen.at(-1)?.failed as Cause.Cause<unknown>)).toBe(refused);

    settled = Promise.withResolvers<void>();
    follower.retry();
    await settled.promise;
    expect(reads).toHaveBeenCalledTimes(2);
    expect(seen.at(-1)).toEqual({ records: [record(1), record(2)], failed: null });
  });

  it("ignores unrelated task edits when more rows exist, and patches matching rows in place", async () => {
    const dueBy = "2026-11-19T23:59:59.000Z";
    const held1 = { ...record(1), dueAt: "2026-11-18T12:00:00.000Z" };
    const held2 = { ...record(2), dueAt: "2026-11-19T12:00:00.000Z" };
    let workRows = avalonWorkRowsStart(1);
    const reads = vi.fn(async () =>
      AsyncResult.success({
        records: [held1, held2],
        total: 45,
        nextCursor: "next-page",
        seq: 1,
        asOf: "2026-11-19T05:00:00.000Z",
      }),
    );
    const seen: Array<ReadonlyArray<AvalonRecord>> = [];
    let settled = Promise.withResolvers<void>();
    const follower = createAvalonWorkFollowedRead({
      read: reads,
      rows: () => workRows,
      onChange: (records) => {
        seen.push(records);
        settled.resolve();
      },
    });
    const input = { orgId, owner, open: true, dueBy, limit: 2 };
    follower.update(input);
    await settled.promise;
    expect(reads).toHaveBeenCalledTimes(1);
    expect(seen.at(-1)?.map((r) => r.key)).toEqual(["W-1", "W-2"]);

    // Unrelated task (due next month, not in held rows) changes -> 0 avalon.work.list refetches!
    const unrelated = {
      ...record(99),
      dueAt: "2026-12-20T12:00:00.000Z",
      title: "Edited elsewhere",
    };
    workRows = avalonApplyWorkRow(
      workRows,
      {
        _tag: "upsert",
        seq: 2,
        list: "work",
        record: avalonCompactRecord(unrelated),
      },
      orgId,
    );
    follower.update(input);
    expect(reads).toHaveBeenCalledTimes(1);
    expect(seen).toHaveLength(1);

    // A matching task due earlier than the held tail arrives -> updates live in place, 0 refetches!
    const urgent = { ...record(50), dueAt: "2026-11-17T12:00:00.000Z", title: "Urgent due today" };
    workRows = avalonApplyWorkRow(
      workRows,
      {
        _tag: "upsert",
        seq: 3,
        list: "work",
        record: avalonCompactRecord(urgent),
      },
      orgId,
    );
    follower.update(input);
    expect(reads).toHaveBeenCalledTimes(1);
    expect(seen.at(-1)?.map((r) => r.key)).toEqual(["W-50", "W-1"]);
  });

  it("refills a due-today page when a shown task leaves while still skipping unrelated edits", async () => {
    const dueBy = "2026-11-19T23:59:59.000Z";
    const held1 = { ...record(1), dueAt: "2026-11-18T12:00:00.000Z" };
    const held2 = { ...record(2), dueAt: "2026-11-19T10:00:00.000Z" };
    const next3 = { ...record(3), dueAt: "2026-11-19T12:00:00.000Z" };
    let workRows = avalonWorkRowsStart(1);
    let answer = [held1, held2];
    const reads = vi.fn(async () =>
      AsyncResult.success({
        records: answer,
        total: 45,
        nextCursor: "next-page",
        seq: workRows.seq,
        asOf: "2026-11-19T05:00:00.000Z",
      }),
    );
    const seen: Array<ReadonlyArray<AvalonRecord>> = [];
    let settled = Promise.withResolvers<void>();
    const follower = createAvalonWorkFollowedRead({
      read: reads,
      rows: () => workRows,
      onChange: (records) => {
        seen.push(records);
        settled.resolve();
      },
    });
    const input = { orgId, owner, open: true, dueBy, limit: 2 };
    follower.update(input);
    await settled.promise;
    expect(reads).toHaveBeenCalledTimes(1);
    expect(seen.at(-1)?.map((r) => r.key)).toEqual(["W-1", "W-2"]);

    // W-1 is finished: it leaves the two shown, so the host refills with W-2, W-3.
    answer = [held2, next3];
    settled = Promise.withResolvers<void>();
    workRows = avalonApplyWorkRow(
      workRows,
      {
        _tag: "upsert",
        seq: 2,
        list: "work",
        record: avalonCompactRecord({ ...held1, state: "done" }),
      },
      orgId,
    );
    follower.update(input);
    await settled.promise;
    expect(reads).toHaveBeenCalledTimes(2);
    expect(seen.at(-1)?.map((r) => r.key)).toEqual(["W-2", "W-3"]);

    // A later unrelated task edit still skips refetching because the page is full again.
    workRows = avalonApplyWorkRow(
      workRows,
      {
        _tag: "upsert",
        seq: 3,
        list: "work",
        record: avalonCompactRecord({ ...record(99), dueAt: "2026-12-20T12:00:00.000Z" }),
      },
      orgId,
    );
    follower.update(input);
    expect(reads).toHaveBeenCalledTimes(2);
    expect(seen.at(-1)?.map((r) => r.key)).toEqual(["W-2", "W-3"]);
  });

  it("discards an in-flight read when a stream epoch reset arrives mid-read", async () => {
    let workRows = avalonWorkRowsStart(100, 1);
    const resolvers: Array<(result: AtomCommandResult<AvalonWorkListResult, unknown>) => void> = [];
    const seen: Array<ReadonlyArray<AvalonRecord>> = [];
    const follower = createAvalonWorkFollowedRead({
      read: () =>
        new Promise((resolve) => {
          resolvers.push(resolve);
        }),
      rows: () => workRows,
      onChange: (records) => seen.push(records),
    });
    const input = { orgId, owner, open: true, limit: 20 };
    follower.update(input);
    expect(resolvers).toHaveLength(1);

    // Epoch resets while the first read is still in flight (held is still null).
    workRows = avalonWorkRowsStart(3, 2);
    follower.update(input);
    expect(resolvers).toHaveLength(2);

    // Stale epoch-1 response resolves late and must be discarded.
    resolvers[0]!(AsyncResult.success(page(1, 1, 1, 100)));
    await Promise.resolve();
    await Promise.resolve();
    expect(seen).toHaveLength(0);

    // Epoch-2 response applies cleanly.
    resolvers[1]!(AsyncResult.success(page(5, 1, 1, 3)));
    await Promise.resolve();
    await Promise.resolve();
    expect(seen.at(-1)?.map((r) => r.key)).toEqual(["W-5"]);
  });
});

describe("createAvalonPagedList across stream epoch resets", () => {
  type Item = { readonly id: string; readonly label: string };
  function genericHarness() {
    const waiting: Array<(result: AvalonPage<Item>) => void> = [];
    const list = createAvalonPagedList<{ readonly text: string }, Item>({
      initial: { text: "" },
      sameFilter: (a, b) => a.text === b.text,
      idOf: (row) => row.id,
      onChange: () => {},
      schedule: (run) => {
        run();
        return () => {};
      },
      read: () =>
        new Promise((resolve) => {
          waiting.push((value) => resolve(AsyncResult.success(value)));
        }),
    });
    const answerAt = async (index: number, value: AvalonPage<Item>) => {
      waiting[index]?.(value);
      await Promise.resolve();
      await Promise.resolve();
    };
    const rowsOf = (label: string, seq: number): AvalonPage<Item> => ({
      rows: [{ id: "c-1", label }],
      total: 1,
      nextCursor: null,
      seq,
    });
    return { list, waiting, answerAt, rowsOf };
  }

  it("re-reads at 100 -> reset to 3 -> change at 4 and shows the change", async () => {
    const h = genericHarness();
    h.list.start();
    await h.answerAt(0, h.rowsOf("Initial at 100", 100));
    h.list.changed({ seq: 100, epoch: 1 });
    expect(h.waiting).toHaveLength(1);

    // Role switch resets the stream to personal sequence 3 in epoch 2.
    h.list.changed({ seq: 3, epoch: 2 });
    expect(h.waiting).toHaveLength(2);
    await h.answerAt(1, h.rowsOf("Reset at 3", 3));
    expect(h.list.getState()).toMatchObject({ seq: 3, refreshing: false });
    expect(h.list.getState().records[0]?.label).toBe("Reset at 3");

    // Change at personal sequence 4 must trigger one more read and show the updated row.
    h.list.changed({ seq: 4, epoch: 2 });
    expect(h.waiting).toHaveLength(3);
    await h.answerAt(2, h.rowsOf("Changed at 4", 4));
    expect(h.list.getState()).toMatchObject({ seq: 4, refreshing: false });
    expect(h.list.getState().records[0]?.label).toBe("Changed at 4");
  });

  it("re-reads once when a reset lands on the identical sequence number", async () => {
    const h = genericHarness();
    h.list.start();
    await h.answerAt(0, h.rowsOf("Epoch 1 at 100", 100));
    h.list.changed({ seq: 100, epoch: 1 });
    expect(h.waiting).toHaveLength(1);

    // Same sequence number (100), new epoch (2): still triggers exactly one re-read.
    h.list.changed({ seq: 100, epoch: 2 });
    expect(h.waiting).toHaveLength(2);
    await h.answerAt(1, h.rowsOf("Epoch 2 at 100", 100));
    expect(h.list.getState().records[0]?.label).toBe("Epoch 2 at 100");

    // Repeating the same (seq, epoch) does not re-read again.
    h.list.changed({ seq: 100, epoch: 2 });
    expect(h.waiting).toHaveLength(2);
  });

  it("handles two back-to-back resets with one read each and discards stale in-flight results", async () => {
    const h = genericHarness();
    h.list.start();
    await h.answerAt(0, h.rowsOf("Epoch 1", 100));
    h.list.changed({ seq: 100, epoch: 1 });

    // Reset 1 starts read #1 (index 1); before it settles, reset 2 starts read #2 (index 2).
    h.list.changed({ seq: 3, epoch: 2 });
    expect(h.waiting).toHaveLength(2);
    h.list.changed({ seq: 1, epoch: 3 });
    expect(h.waiting).toHaveLength(3);

    // Epoch-2 read resolves late and must be discarded.
    await h.answerAt(1, h.rowsOf("Stale Epoch 2", 3));
    expect(h.list.getState().records[0]?.label).toBe("Epoch 1");
    expect(h.waiting).toHaveLength(3);

    // Epoch-3 read resolves and commits.
    await h.answerAt(2, h.rowsOf("Fresh Epoch 3", 1));
    expect(h.list.getState()).toMatchObject({ seq: 1, refreshing: false });
    expect(h.list.getState().records[0]?.label).toBe("Fresh Epoch 3");
  });

  it("queues a lower-numbered same-epoch change that arrives while the reset read is in flight (real mount order)", async () => {
    const h = genericHarness();
    // Real hook mount order: start() runs before changed(mark) and before read #0 resolves.
    h.list.start();
    h.list.changed({ seq: 100, epoch: 1 });
    await h.answerAt(0, h.rowsOf("Epoch 1", 100));
    expect(h.waiting).toHaveLength(1);

    // Reset starts read #1 (state.seq is still 100 from epoch 1 while it runs).
    h.list.changed({ seq: 3, epoch: 2 });
    expect(h.waiting).toHaveLength(2);
    // Change 4 in epoch 2 arrives before read #1 settles.
    h.list.changed({ seq: 4, epoch: 2 });
    expect(h.waiting).toHaveLength(2);

    // Read #1 resolves at seq 3 -> triggers the queued read #2 for seq 4.
    await h.answerAt(1, h.rowsOf("Reset at 3", 3));
    expect(h.waiting).toHaveLength(3);
    await h.answerAt(2, h.rowsOf("Updated at 4", 4));
    expect(h.list.getState().records[0]?.label).toBe("Updated at 4");
  });

  it("reopening a kept task list after a reset reads once, not twice", async () => {
    let rows = avalonWorkRowsStart(100, 1);
    const h = harness(() => rows);
    h.list.start();
    h.list.changed({ seq: 100, epoch: 1 });
    await h.answer(page(1, 2, 2, 100));
    expect(h.asked).toHaveLength(1);

    // Hide the kept list while a stream reset lands.
    h.list.dispose();
    rows = avalonWorkRowsStart(3, 2);

    // Reopen in real hook order: resume() runs first, then changed(mark) for the new epoch.
    h.list.resume();
    h.list.changed({ seq: 3, epoch: 2 });
    expect(h.asked).toHaveLength(2);
    await h.answer(page(1, 2, 2, 3));
    expect(h.asked).toHaveLength(2);
    expect(h.list.getState()).toMatchObject({ seq: 3, refreshing: false });
  });
});
