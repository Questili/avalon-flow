// oxlint-disable effecttsgo/global-date -- Fixtures build ISO times relative to a fixed clock.
import { AVALON_BUSY, AVALON_CHECK_CONNECTION } from "./avalonAnswers.ts";
import {
  AvalonChatError,
  AvalonChatId,
  AvalonMessageId,
  AvalonOrgId,
} from "@t3tools/contracts/avalonChat";
import { AvalonMemoryItemId } from "@t3tools/contracts/avalonLead";
import type {
  AvalonMemoryListItem,
  AvalonMemoryListResult,
  AvalonMemoryVisibility,
} from "@t3tools/contracts/avalonMemory";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describe, expect, it } from "vite-plus/test";

import {
  AVALON_MEMORY_NO_EDITS,
  AVALON_MEMORY_SECTION_PREVIEW_COUNT,
  AVALON_MEMORY_TEAM_SWITCH,
  createAvalonMemoryActions,
  avalonMemoryCompactRows,
  avalonMemoryView,
  avalonTeamMemoryView,
  type AvalonMemoryEdits,
} from "./avalonMemoryScreen.ts";

const orgId = AvalonOrgId.make("invented-org");
const item = (id: string, visibility: AvalonMemoryVisibility, title = `Invented ${id}`) =>
  ({
    itemId: AvalonMemoryItemId.make(id),
    kind: "claim",
    title,
    visibility,
    from: null,
    version: `words-of-${id}`,
  }) satisfies AvalonMemoryListItem;
const listOf = (items: ReadonlyArray<AvalonMemoryListItem>) =>
  ({ items }) satisfies AvalonMemoryListResult;
const states = (list: AvalonMemoryListResult, edits: AvalonMemoryEdits, search = "") =>
  Object.fromEntries(
    avalonMemoryView(list, edits, search).rows.flatMap((row) =>
      row.type === "item" ? [[row.item.itemId, row.item.state]] : [],
    ),
  );

/** A host whose answers the test releases one at a time. */
function harness(list: AvalonMemoryListResult) {
  let edits = AVALON_MEMORY_NO_EDITS;
  let refreshes = 0;
  const waiting: Array<(ok: boolean) => void> = [];
  const answer = <A>(value: () => A) =>
    new Promise<AsyncResult.Success<A> | AsyncResult.Failure<A, unknown>>((resolve) =>
      waiting.push((ok) =>
        resolve(
          ok
            ? AsyncResult.success(value())
            : AsyncResult.failure(
                Cause.fail(new AvalonChatError({ reason: "unavailable", message: "Down." })),
              ),
        ),
      ),
    );
  const actions = createAvalonMemoryActions({
    orgId,
    setVisibility: (input) =>
      answer(() => ({
        item: item(input.itemId, input.onlyOwner ? "only_owner" : "team"),
      })),
    forget: (input) => answer(() => ({ itemId: input.itemId })),
    setTeamMemory: (input) => answer(() => ({ teamMemory: input.on })),
    update: (change) => {
      edits = change(edits);
    },
    refresh: () => {
      refreshes += 1;
    },
  });
  return {
    actions,
    edits: () => edits,
    refreshes: () => refreshes,
    release: (ok: boolean) => waiting.shift()?.(ok),
    view: (search = "") => avalonMemoryView(list, edits, search),
  };
}

describe("what the owner's leads remember", () => {
  it("lists the team's first, then the owner's", () => {
    const view = avalonMemoryView(
      listOf([item("mine", "only_owner"), item("ours", "team")]),
      AVALON_MEMORY_NO_EDITS,
      "",
    );
    expect(view.rows.map((row) => (row.type === "section" ? row.title : row.item.itemId))).toEqual([
      "The team can know",
      "ours",
      "Owners only",
      "mine",
    ]);
    // A short list has no search box, unless it opened searched (a search result): then the box
    // shows, so the search can be cleared.
    const few = listOf([item("mine", "only_owner")]);
    expect(avalonMemoryView(few, AVALON_MEMORY_NO_EDITS, "").searchable).toBe(false);
    expect(avalonMemoryView(few, AVALON_MEMORY_NO_EDITS, "words").searchable).toBe(true);
  });

  it("says where each thing came from, and nothing a host or a message doesn't give", () => {
    const day = (iso: string, year = false) =>
      new Intl.DateTimeFormat(undefined, {
        day: "numeric",
        month: "short",
        ...(year ? { year: "numeric" as const } : {}),
      }).format(new Date(iso));
    const recordedAt = "2026-11-09T10:00:00.000Z";
    const saidAt = "2026-11-08T10:00:00.000Z";
    const opens = {
      chatId: AvalonChatId.make("chat-1"),
      messageId: AvalonMessageId.make("message-1"),
    };
    const told = { recordedAt, saidAt, quote: " Invoices go out on the first. ", message: opens };
    const untold = { recordedAt, saidAt: null, quote: null };
    const heard = { name: "Invented Priya", chatName: "Invented room" };
    const list = listOf([
      { ...item("mine", "only_owner"), provenance: { saidBy: "boss", trust: "owner", ...told } },
      {
        ...item("theirs", "only_owner"),
        from: heard,
        provenance: { saidBy: "priya", trust: "member", ...told },
      },
      { ...item("old", "only_owner"), provenance: { saidBy: "boss", trust: "owner", ...untold } },
      // The message is gone, so its day is too.
      {
        ...item("gone", "only_owner"),
        provenance: { saidBy: "sam", trust: "member", ...untold, saidAt },
      },
      {
        ...item("guess", "only_owner"),
        provenance: { saidBy: "agent-1", trust: "agent", ...untold },
      },
      {
        ...item("retired", "only_owner"),
        provenance: { saidBy: "agent-9", trust: "agent", ...untold, recordedAt: "2025-03-02" },
      },
      {
        ...item("outside", "only_owner"),
        provenance: { saidBy: "external", trust: "external", ...untold },
      },
      { ...item("older-host", "only_owner"), from: heard },
    ]);
    const names = {
      people: [{ handle: "priya", displayName: "Priya" }],
      agents: [{ agentId: "agent-1", name: "Tech lead" }],
    };
    const view = (search = "") =>
      avalonMemoryView(
        list,
        AVALON_MEMORY_NO_EDITS,
        search,
        names,
        new Date("2026-11-11T10:00:00.000Z"),
      );
    const shown = Object.fromEntries(
      view().rows.flatMap((row) =>
        row.type === "item" ? [[row.item.itemId, [row.item.origin, row.item.from]]] : [],
      ),
    );
    const quote = "Invoices go out on the first.";
    expect(shown).toEqual({
      mine: [{ kind: "said", line: `You said, ${day(saidAt)}`, quote, opens }, null],
      theirs: [
        { kind: "said", line: `Priya said in Invented room, ${day(saidAt)}`, quote, opens },
        null,
      ],
      old: [
        { kind: "said", line: `From you, saved ${day(recordedAt)}`, quote: null, opens: null },
        null,
      ],
      gone: [
        {
          kind: "said",
          line: `From a teammate, saved ${day(recordedAt)}`,
          quote: null,
          opens: null,
        },
        null,
      ],
      guess: [
        {
          kind: "worked_out",
          line: `Worked out by Tech lead, ${day(recordedAt)}`,
          quote: null,
          opens: null,
        },
        null,
      ],
      retired: [
        {
          kind: "worked_out",
          line: `Worked out by an agent, ${day("2025-03-02T12:00:00", true)}`,
          quote: null,
          opens: null,
        },
        null,
      ],
      outside: [
        {
          kind: "outside",
          line: `From outside your chats, saved ${day(recordedAt)}`,
          quote: null,
          opens: null,
        },
        null,
      ],
      "older-host": [null, "Invented Priya said this in Invented room"],
    });
    const found = (search: string) =>
      view(search).rows.flatMap((row) => (row.type === "item" ? [row.item.itemId] : []));
    expect(found("invoices")).toEqual(["mine", "theirs"]);
    expect(found("worked out")).toEqual(["guess", "retired"]);
  });

  it("shows a tap at once, takes it back when the host refuses, and reads again once idle", async () => {
    const list = listOf([item("a", "team"), item("b", "only_owner")]);
    const host = harness(list);
    const kept = host.actions.change(list, AvalonMemoryItemId.make("a"), "only_owner");
    const shared = host.actions.change(list, AvalonMemoryItemId.make("b"), "team");
    expect(states(list, host.edits())).toEqual({ a: "only_owner", b: "team" });
    expect(host.view().rows.flatMap((row) => (row.type === "item" ? [row.item.busy] : []))).toEqual(
      [true, true],
    );

    host.release(false);
    await kept;
    expect(states(list, host.edits())).toEqual({ a: "team", b: "team" });
    expect(host.edits().problem).toBe(`Couldn't change that. ${AVALON_BUSY}`);
    expect(host.refreshes()).toBe(0);

    host.release(true);
    await shared;
    expect(states(list, host.edits())).toEqual({ a: "team", b: "team" });
    expect(host.refreshes()).toBe(1);
    // The host's next list is the truth; an answer made over the old one no longer covers it.
    expect(states(listOf([item("a", "team"), item("b", "only_owner")]), host.edits())).toEqual({
      a: "team",
      b: "only_owner",
    });
  });

  it("says whether teammates' chats use team memory, and flips it with a way back", async () => {
    const off = {
      items: [item("ours", "team")],
      teamMemory: false,
    } satisfies AvalonMemoryListResult;
    expect(avalonTeamMemoryView(off, AVALON_MEMORY_NO_EDITS)).toMatchObject({
      on: false,
      busy: false,
    });
    // An older host doesn't say, so no switch and today's words.
    expect(avalonTeamMemoryView(listOf([item("ours", "team")]), AVALON_MEMORY_NO_EDITS)).toBeNull();

    const host = harness(off);
    const turning = host.actions.setTeamMemory(off, true);
    expect(avalonTeamMemoryView(off, host.edits())).toMatchObject({ on: true, busy: true });
    host.release(true);
    await turning;
    expect(avalonTeamMemoryView(off, host.edits())).toMatchObject({ on: true, busy: false });
    expect(host.refreshes()).toBe(1);
    // The next read is the truth.
    expect(avalonTeamMemoryView({ ...off, teamMemory: false }, host.edits())?.on).toBe(false);

    const refused = host.actions.setTeamMemory(off, true);
    host.release(false);
    await refused;
    expect(avalonTeamMemoryView(off, host.edits())?.on).toBe(false);
    expect(host.edits().problem).toBe(`${AVALON_MEMORY_TEAM_SWITCH.failed} ${AVALON_BUSY}`);
  });

  it("drops a forgotten item at once and puts it back when the host refuses", async () => {
    const list = listOf([item("a", "only_owner"), item("b", "team")]);
    const host = harness(list);
    const refused = host.actions.forget(list, AvalonMemoryItemId.make("a"));
    expect(states(list, host.edits())).toEqual({ b: "team" });
    expect(host.view().total).toBe(1);
    host.release(false);
    await refused;
    expect(states(list, host.edits())).toEqual({ a: "only_owner", b: "team" });
    expect(host.edits().problem).toBe(`Couldn't change that. ${AVALON_BUSY}`);

    const forgotten = host.actions.forget(list, AvalonMemoryItemId.make("a"));
    host.release(true);
    await forgotten;
    // Gone until the host's next list, which no longer holds it.
    expect(states(list, host.edits())).toEqual({ b: "team" });
  });

  it("shares only the reviewed versions in one selection and stops on stale text", async () => {
    const a = item("a", "only_owner");
    const b = item("b", "only_owner");
    const list = listOf([a, b]);
    const host = harness(list);
    const choices = new Map([
      [a.itemId, a.version],
      [b.itemId, b.version],
    ]);
    const sharing = host.actions.share(list, choices);
    host.release(true);
    await Promise.resolve();
    host.release(true);
    await sharing;
    expect(states(list, host.edits())).toEqual({ a: "team", b: "team" });
    expect(host.refreshes()).toBe(1);
    const partly = harness(list);
    const second = partly.actions.share(list, choices);
    partly.release(true);
    await Promise.resolve();
    partly.release(false);
    await second;
    expect(states(list, partly.edits())).toEqual({ a: "team", b: "only_owner" });
    expect(partly.edits().problem).toContain("Shared 1 of 2.");
    const revised = listOf([a, { ...b, version: "different" }]);
    await host.actions.share(revised, choices);
    expect(states(revised, host.edits())).toEqual({ a: "only_owner", b: "only_owner" });
    expect(host.edits().problem).not.toBeNull();
  });

  it("never sends a yes for a row that doesn't say which words it showed", async () => {
    const { version: _version, ...unversioned } = item("a", "only_owner");
    const list = listOf([unversioned]);
    const host = harness(list);
    const tapped = host.actions.change(list, AvalonMemoryItemId.make("a"), "team");
    host.release(true);
    await tapped;
    expect(states(list, host.edits())).toEqual({ a: "only_owner" });
    expect(host.edits().problem).toBe(`Couldn't change that. ${AVALON_CHECK_CONNECTION}`);
    expect(host.refreshes()).toBe(1);
  });

  it("carries afterReading onto the item view and matches it in search", () => {
    const labelled = {
      ...item("ext", "only_owner"),
      afterReading: "mail from Lena Rao <lena@brightwell.example>: Launch terms",
    };
    const plain = item("plain", "only_owner");
    const view = avalonMemoryView(
      listOf([labelled, plain]),
      AVALON_MEMORY_NO_EDITS,
      "lena@brightwell",
      { people: [], agents: [] },
      new Date("2026-11-11T00:00:00Z"),
    );
    const rows = view.rows.filter((row) => row.type === "item");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.item.itemId).toBe("ext");
    expect(rows[0]?.item.afterReading).toBe(
      "mail from Lena Rao <lena@brightwell.example>: Launch terms",
    );
  });
});

describe("the team memory switch", () => {
  it("names owners rather than a single person, and never a section that may be hidden", () => {
    for (const line of [AVALON_MEMORY_TEAM_SWITCH.on, AVALON_MEMORY_TEAM_SWITCH.off]) {
      expect(line).not.toContain("The team can know");
    }
    expect(AVALON_MEMORY_TEAM_SWITCH.on).toContain("stays with owners");
    expect(AVALON_MEMORY_TEAM_SWITCH.off).toContain("let the team know");
  });
});

describe("compact memory rows", () => {
  it("caps and folds sections until they are expanded or searched", () => {
    const items = [
      ...Array.from({ length: 7 }, (_, i) => item(`team-${i}`, "team")),
      ...Array.from({ length: 2 }, (_, i) => item(`own-${i}`, "only_owner")),
    ];
    const view = avalonMemoryView(listOf(items), AVALON_MEMORY_NO_EDITS, "");
    const compacted = avalonMemoryCompactRows(view.rows, {
      collapsed: new Set(["only_owner"]),
      expandedAll: new Set(),
      searching: false,
    });
    const teamItems = compacted.filter((row) => row.type === "item" && row.item.state === "team");
    const teamMore = compacted.filter((row) => row.type === "more" && row.state === "team");
    const ownItems = compacted.filter(
      (row) => row.type === "item" && row.item.state === "only_owner",
    );
    expect(teamItems).toHaveLength(AVALON_MEMORY_SECTION_PREVIEW_COUNT);
    expect(teamMore).toHaveLength(1);
    expect(teamMore[0]).toMatchObject({ type: "more", state: "team", remaining: 2, total: 7 });
    expect(ownItems).toHaveLength(0);

    const searched = avalonMemoryCompactRows(view.rows, {
      collapsed: new Set(["only_owner"]),
      expandedAll: new Set(),
      searching: true,
    });
    expect(searched.filter((row) => row.type === "item")).toHaveLength(items.length);
    expect(searched.some((row) => row.type === "more")).toBe(false);
  });
});
