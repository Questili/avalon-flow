import { KinAgentId, KinChatError, KinPersonId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import { type KinWorkAssignee } from "./kinWork.ts";
import {
  createKinPagedList,
  KIN_WORK_PAGE,
  type KinPage,
  KIN_PEOPLE_PICKER,
  kinPeoplePicker,
} from "./kinWorkList.ts";

const isChatError = Schema.is(KinChatError);
type Held = { readonly key: string };
type Narrow = { readonly view: "all" | "late"; readonly text: string };
const page = (from: number, count: number, total: number, seq: number): KinPage<Held> => ({
  rows: Array.from({ length: count }, (_, index) => ({ key: `W-${from + index}` })),
  total,
  nextCursor: from + count - 1 < total ? `o:${from + count - 1}` : null,
  seq,
});

/** A host whose answers the test releases one at a time, and a clock it winds by hand. */
function harness() {
  const asked: Array<Narrow & { readonly limit: number; readonly cursor?: string }> = [];
  const waiting: Array<(result: KinPage<Held> | KinChatError | null) => void> = [];
  const timers: Array<() => void> = [];
  const list = createKinPagedList<Narrow, Held>({
    initial: { view: "all", text: "" },
    sameFilter: (a, b) => a.view === b.view && a.text === b.text,
    idOf: (row) => row.key,
    read: (filter, input) => {
      asked.push({ ...filter, ...input });
      return new Promise((resolve) =>
        waiting.push((result) =>
          resolve(
            result === null || isChatError(result)
              ? AsyncResult.failure(
                  Cause.fail(
                    result ?? new KinChatError({ reason: "unavailable", message: "Down." }),
                  ),
                )
              : AsyncResult.success(result),
          ),
        ),
      );
    },
    onChange: () => {},
    now: () => Date.parse("2026-11-11T08:00:00.000Z"),
    schedule: (run) => {
      timers.push(run);
      return () => timers.splice(timers.indexOf(run), 1);
    },
  });
  const answer = async (result: KinPage<Held> | KinChatError | null) => {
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

describe("createKinPagedList", () => {
  it("reads one page, then the next from the host's cursor", async () => {
    const h = harness();
    h.list.start();
    expect(h.state().loading).toBe(true);
    await h.answer(page(1, KIN_WORK_PAGE, 120, 7));
    expect(h.state()).toMatchObject({ loading: false, total: 120, more: true, seq: 7 });
    expect(h.state().records).toHaveLength(KIN_WORK_PAGE);

    void h.list.loadMore();
    expect(h.state().loadingMore).toBe(true);
    expect(h.asked.at(-1)).toMatchObject({ cursor: "o:50", limit: KIN_WORK_PAGE });
    await h.answer(page(51, KIN_WORK_PAGE, 120, 7));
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
    await h.answer(page(1, KIN_WORK_PAGE, 120, 7));
    void h.list.loadMore();
    await h.answer(page(51, KIN_WORK_PAGE, 120, 7));

    h.list.changed(8);
    await h.answer(page(1, KIN_WORK_PAGE, 121, 8));
    // Half the shown rows have been read again; the old ones stay up until the rest arrive.
    expect(h.state().seq).toBe(7);
    await h.answer(page(51, KIN_WORK_PAGE, 121, 8));
    expect(h.state().records).toHaveLength(100);
    expect(h.state()).toMatchObject({ seq: 8, total: 121, more: true, refreshing: false });
  });

  it("drops an answer for a filter the owner has left", async () => {
    const h = harness();
    h.list.start();
    h.list.setFilter({ view: "late", text: "" });
    expect(h.asked.at(-1)).toMatchObject({ view: "late" });
    await h.answer(page(1, 5, 5, 7));
    expect(h.state().loading).toBe(true);
    await h.answer(page(9, 1, 1, 7));
    expect(h.state().records.map((held) => held.key)).toEqual(["W-9"]);
  });

  it("keeps the rows up while another filter is read, then shows its own", async () => {
    const h = harness();
    h.list.start();
    await h.answer(page(1, 3, 3, 7));
    h.list.setFilter({ view: "late", text: "" });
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
    h.list.setFilter({ view: "late", text: "" });
    await h.answer(null);
    expect(h.state().records).toHaveLength(0);
    expect(h.state().seq).toBe(null);
  });

  it("waits for a pause in typing, keeping the rows up meanwhile", async () => {
    const h = harness();
    h.list.start();
    await h.answer(page(1, 3, 3, 7));
    h.list.setFilter({ view: "all", text: "q" });
    h.list.setFilter({ view: "all", text: "quote" });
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
      const refused = new KinChatError({ reason, message: "Not yours." });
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
    expect(h.state().failed).toBeInstanceOf(KinChatError);

    // Reconnecting announces a number the list never got to read at.
    h.list.changed(7);
    expect(h.pending()).toBe(1);
    await h.answer(null);
    expect(h.state().failed).toBeInstanceOf(KinChatError);

    h.list.refresh();
    expect(h.state()).toMatchObject({ loading: true, failed: null });
    await h.answer(page(1, 2, 2, 7));
    expect(h.state().records).toHaveLength(2);
  });
});

describe("createKinPagedList recovering from a list that moved", () => {
  type Row = { key: string; rev: number };
  type Fact = KinPage<Row> & { fact: string };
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
    const list = createKinPagedList<{ text: string }, Row, Fact>({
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
            Cause.fail(new KinChatError({ reason: "unavailable", message: "Invented outage" })),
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

describe("kinPeoplePicker", () => {
  const person = (id: string, name: string, extra: Partial<KinWorkAssignee> = {}) => ({
    key: `person:${id}`,
    principal: { _tag: "person" as const, personId: KinPersonId.make(id) },
    name,
    avatar: { kind: "person" as const, seed: id },
    current: false,
    ...extra,
  });
  const agent = (id: string, name: string) => ({
    key: `agent:${id}`,
    principal: { _tag: "agent" as const, agentId: KinAgentId.make(id) },
    name,
    avatar: { kind: "agent" as const, agentId: KinAgentId.make(id), seed: id },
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
    kinPeoplePicker({
      choices,
      me: KinPersonId.make("rhea"),
      suggest: [
        { who: { _tag: "person", personId: KinPersonId.make("dev") }, line: "On Lumen Grove" },
        { who: { _tag: "person", personId: KinPersonId.make("meera") }, line: "On Lumen Grove" },
      ],
      agentLine: KIN_PEOPLE_PICKER.agentStarts,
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
      KIN_PEOPLE_PICKER.agentStarts,
      KIN_PEOPLE_PICKER.agentStarts,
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
    expect(view.agents.every((row) => row.line === KIN_PEOPLE_PICKER.agentStarts)).toBe(true);
    expect(view.note).toBe("Mentioning someone in a chat doesn't give them the task.");
    // With adds people to it without giving it: no hand-over to explain.
    expect(
      kinPeoplePicker({ choices, me: KinPersonId.make("rhea"), agentLine: null, query: "" }).note,
    ).toBeNull();
    // Part of a name still finds them.
    expect(names(picker("zo").everyone)).toEqual(["Zoya Sheikh"]);
    expect(names(picker("fin").agents)).toEqual(["Finance"]);
  });
});

describe("createKinPagedList across stream epoch resets", () => {
  type Item = { readonly id: string; readonly label: string };
  function genericHarness() {
    const waiting: Array<(result: KinPage<Item>) => void> = [];
    const list = createKinPagedList<{ readonly text: string }, Item>({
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
    const answerAt = async (index: number, value: KinPage<Item>) => {
      waiting[index]?.(value);
      await Promise.resolve();
      await Promise.resolve();
    };
    const rowsOf = (label: string, seq: number): KinPage<Item> => ({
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
});
