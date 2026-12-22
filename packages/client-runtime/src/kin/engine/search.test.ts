import {
  KinChatError,
  type KinEngineQuickAddOption,
  type KinEngineSearchHit,
  type KinEngineSearchResult,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import type { AtomCommandResult } from "../../state/runtime.ts";

import {
  createKinEngineSearch,
  kinEngineHitMeta,
  kinEnginePageContext,
  kinEngineQuickAddDescription,
  kinEngineQuickAddMatches,
  kinEngineSearchGroups,
  type KinEngineSearchState,
} from "./search.ts";

describe("kin engine search helpers", () => {
  it("groups hits by Space in ranked order and formats metadata cleanly", () => {
    const hits: ReadonlyArray<KinEngineSearchHit> = [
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

    const groups = kinEngineSearchGroups(hits);
    expect(groups.map((g) => g.space)).toEqual(["invoices", "tasks"]);
    expect(groups[0]!.hits.map((h) => h.id)).toEqual(["invoices:1", "invoices:2"]);
    expect(kinEngineHitMeta(hits[0]!)).toBe("Invoice · Issued");
    expect(kinEngineHitMeta(hits[1]!)).toBe("Task · W-12 · Not started");
    // A kind with no number of its own is keyed by the record's id, which nobody reads.
    expect(kinEngineHitMeta({ ...hits[1]!, key: hits[1]!.id })).toBe("Task · Not started");
  });

  it("extracts Space and record context from live engine routes only", () => {
    expect(kinEnginePageContext("/kin/env1/org1/engine/projects", "?record=projects:3")).toEqual({
      space: "projects",
      record: "projects:3",
    });
    expect(kinEnginePageContext("/kin/env1/org1/engine/tasks/draft", "?record=tasks:1")).toEqual(
      {},
    );
    expect(kinEnginePageContext("/kin/env1/org1/chat-1", "")).toEqual({});
  });

  it("formats and filters quick-add options without hardcoded kind names", () => {
    const option: KinEngineQuickAddOption = {
      space: "orders",
      spaceName: "Orders",
      kind: "shipments",
      one: "Shipment",
      many: "Shipments",
      doable: { id: "add", kind: "shipments", label: "Add shipment", asks: [], confirm: false },
      prefilled: ["Harbor Supply"],
      sameSpace: true,
    };
    expect(kinEngineQuickAddDescription(option)).toBe("Orders · Harbor Supply");
    expect(kinEngineQuickAddMatches([option], "add ship")).toHaveLength(1);
    expect(kinEngineQuickAddMatches([option], "add boat")).toHaveLength(0);
  });

  it("drops stale out-of-order search responses and clears hits on refusal", async () => {
    const states: Array<KinEngineSearchState> = [];
    const pending: Array<(result: AtomCommandResult<KinEngineSearchResult, unknown>) => void> = [];
    const search = createKinEngineSearch({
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
        Cause.fail(new KinChatError({ reason: "not_found", message: "That isn't here." })),
      ),
    );
    await Promise.resolve();
    expect(states.at(-1)?.hits).toBeNull();
    expect(states.at(-1)?.failed).not.toBeNull();
  });
});
