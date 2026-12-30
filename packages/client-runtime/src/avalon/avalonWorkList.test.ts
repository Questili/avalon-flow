import { AvalonAgentId, AvalonChatError, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describe, expect, it } from "vite-plus/test";

import { type AvalonWorkAssignee } from "./avalonWork.ts";
import {
  createAvalonPagedList,
  AVALON_WORK_PAGE,
  type AvalonPage,
  AVALON_PEOPLE_PICKER,
  avalonPeoplePicker,
} from "./avalonWorkList.ts";

const isChatError = Schema.is(AvalonChatError);
type Held = { readonly key: string };
const page = (from: number, count: number, total: number, seq: number): AvalonPage<Held> => ({
  rows: Array.from({ length: count }, (_, index) => ({ key: `W-${from + index}` })),
  total,
  nextCursor: from + count - 1 < total ? `o:${from + count - 1}` : null,
  seq,
});

/** A host whose answers the test releases one at a time. */
function harness() {
  const asked: Array<{ readonly limit: number; readonly cursor?: string }> = [];
  const waiting: Array<(result: AvalonPage<Held> | AvalonChatError | null) => void> = [];
  const list = createAvalonPagedList<Held>({
    idOf: (row) => row.key,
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
    onChange: () => {},
    now: () => Date.parse("2026-11-11T08:00:00.000Z"),
  });
  const answer = async (result: AvalonPage<Held> | AvalonChatError | null) => {
    waiting.shift()?.(result);
    // The controller continues on the promise's microtasks.
    await Promise.resolve();
    await Promise.resolve();
  };
  return {
    list,
    asked,
    answer,
    state: () => list.getState(),
    pending: () => waiting.length,
  };
}

describe("createAvalonPagedList", () => {
  it("reads one page, then the next from the host's cursor", async () => {
    const h = harness();
    h.list.start();
    expect(h.state().loading).toBe(true);
    await h.answer(page(1, AVALON_WORK_PAGE, 120, 7));
    expect(h.state()).toMatchObject({ loading: false, total: 120, more: true, seq: 7 });
    expect(h.state().records).toHaveLength(AVALON_WORK_PAGE);

    void h.list.loadMore();
    expect(h.state().loadingMore).toBe(true);
    expect(h.asked.at(-1)).toMatchObject({ cursor: "o:50", limit: AVALON_WORK_PAGE });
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
});

describe("createAvalonPagedList recovering from a list that moved", () => {
  type Row = { key: string; rev: number };
  const top = (seq: number, total = 101): AvalonPage<Row> => ({
    rows: Array.from({ length: 50 }, (_, i) => ({ key: `INV-${i + 1}`, rev: seq })),
    nextCursor: total > 50 ? "o:50" : null,
    seq,
    total,
  });
  const next = (from: number, length: number, seq: number, total: number): AvalonPage<Row> => ({
    rows: Array.from({ length }, (_, i) => ({ key: `INV-${from + i}`, rev: seq })),
    nextCursor: from + length - 1 < total ? `o:${from + length - 1}` : null,
    seq,
    total,
  });

  /** 100 rows held; Show more meets a repeat, and every read from the top after it moves again or fails. */
  async function moving(mode: "keeps-moving" | "unavailable") {
    const cursors: Array<string | undefined> = [];
    const ready = Promise.withResolvers<void>();
    const settled = Promise.withResolvers<void>();
    let rounds = 0;
    let rejected = false;
    const list = createAvalonPagedList<Row>({
      idOf: (row) => row.key,
      onChange: (state) => {
        if (state.seq === 10 && !state.loading) ready.resolve();
        if (rejected && (!state.refreshing || state.stale)) settled.resolve();
      },
      read: async ({ cursor }) => {
        cursors.push(cursor);
        if (cursors.length === 1) return AsyncResult.success(top(10));
        if (!rejected && cursor === "o:100") {
          rejected = true;
          return AsyncResult.success(next(100, 1, 11, 101));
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
    return { list, cursors: cursors.map((one) => one ?? "top") };
  }

  it("restarts from the top at most twice for one Show more, then keeps what was shown, stale", async () => {
    const { list, cursors } = await moving("keeps-moving");
    expect(cursors).toEqual(["top", "o:50", "o:100", "top", "o:50", "top", "o:50"]);
    const state = list.getState();
    expect([state.records.length, state.records.at(-1), state.total, state.seq]).toEqual([
      100,
      { key: "INV-100", rev: 10 },
      101,
      10,
    ]);
    expect(state).toMatchObject({ stale: true, refreshing: false, loadingMore: false, more: true });
    list.dispose();
  });

  it("leaves Show more usable when the read again after a repeat fails", async () => {
    const { list } = await moving("unavailable");
    expect(list.getState()).toMatchObject({
      seq: 10,
      stale: true,
      refreshing: false,
      loadingMore: false,
      more: true,
    });
    expect(list.getState().records).toHaveLength(100);
    list.dispose();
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
});
