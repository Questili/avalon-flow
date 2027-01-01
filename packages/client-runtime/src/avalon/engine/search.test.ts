import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import type {
  AvalonEngineQuickAddOption,
  AvalonEngineSearchHit,
  AvalonEngineSearchResult,
} from "@t3tools/contracts/avalonEngineSearch";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describe, expect, it } from "vite-plus/test";

import type { AtomCommandResult } from "../../state/runtime.ts";

import {
  createAvalonEngineSearch,
  avalonEngineHitLate,
  avalonEngineHitMeta,
  avalonEnginePageContext,
  avalonEngineQuickAddDescription,
  avalonEngineQuickAddMatches,
  avalonEngineSearchGroups,
  type AvalonEngineSearchState,
} from "./search.ts";

describe("avalon engine search helpers", () => {
  it("groups hits by Space in ranked order and formats metadata cleanly", () => {
    const hits: ReadonlyArray<AvalonEngineSearchHit> = [
      {
        id: "invoices:1",
        key: "INV/2026/001",
        space: "invoices",
        spaceName: "Invoices",
        kind: "invoices",
        kindLabel: "Invoice",
        title: "INV/2026/001",
        stage: "Issued",
        matchBy: "key",
        score: 1080,
      },
      {
        id: "tasks:4",
        key: "W-12",
        space: "tasks",
        spaceName: "Tasks",
        kind: "tasks",
        kindLabel: "Task",
        title: "Print the banner",
        stage: "Not started",
        matchBy: "title",
        score: 700,
      },
      {
        id: "invoices:2",
        key: "invoices:2",
        space: "invoices",
        spaceName: "Invoices",
        kind: "invoices",
        kindLabel: "Invoice",
        title: "Draft invoice",
        matchBy: "words",
        score: 400,
      },
    ];

    const now = { now: Date.parse("2027-01-01T09:00Z"), zone: "UTC" };
    const lateBy = (over: Partial<AvalonEngineSearchHit>) =>
      avalonEngineHitLate({ ...hits[0]!, ...over }, now);
    expect(lateBy({ late: true, by: "2026-12-20" })).toBe("12 days late");
    expect(lateBy({ late: true })).toBe("Late");
    expect(lateBy({ late: true, by: "2026-12-20", done: true })).toBeNull();
    expect(lateBy({})).toBeNull();

    const past = { ...hits[1]!, id: "tasks:9", done: true };
    expect(avalonEngineSearchGroups([...hits, past]).at(-1)).toEqual({
      space: null,
      spaceName: null,
      hits: [past],
    });
    const groups = avalonEngineSearchGroups(hits);
    expect(groups.map((g) => g.space)).toEqual(["invoices", "tasks"]);
    expect(groups[0]!.hits.map((h) => h.id)).toEqual(["invoices:1", "invoices:2"]);
    expect(avalonEngineHitMeta(hits[0]!)).toBe("Invoice · Issued");
    expect(avalonEngineHitMeta(hits[1]!)).toBe("Task · W-12 · Not started");
    // A kind with no number of its own is keyed by the record's id, which nobody reads.
    expect(avalonEngineHitMeta({ ...hits[1]!, key: hits[1]!.id })).toBe("Task · Not started");
  });

  it("extracts Space and record context from live engine routes only", () => {
    expect(
      avalonEnginePageContext("/avalon/env1/org1/engine/projects", "?record=projects:3"),
    ).toEqual({
      space: "projects",
      record: "projects:3",
    });
    expect(
      avalonEnginePageContext("/avalon/env1/org1/engine/tasks/draft", "?record=tasks:1"),
    ).toEqual({});
    expect(avalonEnginePageContext("/avalon/env1/org1/chat-1", "")).toEqual({});
  });

  it("formats and filters quick-add options without hardcoded kind names", () => {
    const option: AvalonEngineQuickAddOption = {
      space: "orders",
      spaceName: "Orders",
      kind: "shipments",
      one: "Shipment",
      many: "Shipments",
      doable: { id: "add", kind: "shipments", label: "Add shipment", asks: [], confirm: false },
      prefilled: ["Harbor Supply"],
      sameSpace: true,
    };
    expect(avalonEngineQuickAddDescription(option)).toBe("Orders · Harbor Supply");
    expect(avalonEngineQuickAddMatches([option], "add ship")).toHaveLength(1);
    expect(avalonEngineQuickAddMatches([option], "add boat")).toHaveLength(0);
  });

  it("drops stale out-of-order search responses and clears hits on refusal", async () => {
    const states: Array<AvalonEngineSearchState> = [];
    const pending: Array<(result: AtomCommandResult<AvalonEngineSearchResult, unknown>) => void> =
      [];
    const search = createAvalonEngineSearch({
      onChange: (state) => states.push(state),
      schedule: (run) => {
        run();
        return () => {};
      },
      read: () => new Promise((resolve) => pending.push(resolve)),
    });

    search.setText("first");
    search.setText("second");
    expect(pending).toHaveLength(2);

    pending[1]!(
      AsyncResult.success({
        hits: [
          {
            id: "items:2",
            key: "items:2",
            space: "items",
            spaceName: "Items",
            kind: "items",
            kindLabel: "Item",
            title: "Second hit",
            matchBy: "title",
            score: 800,
          },
        ],
        more: false,
      }),
    );
    await Promise.resolve();
    expect(states.at(-1)?.hits?.map((h) => h.id)).toEqual(["items:2"]);

    // Older first response arrives late: must be ignored.
    pending[0]!(AsyncResult.success({ hits: [], more: false }));
    await Promise.resolve();
    expect(states.at(-1)?.hits?.map((h) => h.id)).toEqual(["items:2"]);

    // The company they were reading is gone: what it held goes too.
    search.retry();
    pending[2]!(
      AsyncResult.failure(
        Cause.fail(new AvalonChatError({ reason: "not_found", message: "That isn't here." })),
      ),
    );
    await Promise.resolve();
    expect(states.at(-1)?.hits).toBeNull();
    expect(states.at(-1)?.failed).not.toBeNull();
  });
});
