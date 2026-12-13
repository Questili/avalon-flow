import { describe, expect, it } from "@effect/vitest";

import type { Process, Step, Term } from "./model.ts";
import { parseProcess, processGuide } from "./validate.ts";

const baseProcess = (overrides: Record<string, unknown> = {}) => ({
  name: "Follow up on active work",
  start: { when: "changed", list: "work", field: "state", from: "open", becomes: "done" },
  steps: [{ action: "sendMessage", with: { text: "Work item completed." } }],
  ...overrides,
});

function ifStep(cond: Term, thenSteps: readonly Step[], otherwise?: readonly Step[]): Step {
  // oxlint-disable-next-line unicorn/no-thenable -- Step contract uses 'then' for branch steps
  return otherwise ? { if: cond, then: thenSteps, otherwise } : { if: cond, then: thenSteps };
}

describe("parseProcess", () => {
  it("accepts a full valid process covering starts, sources, actions, steps, routines, transitions, and figures", () => {
    const input = {
      name: "  Client onboarding handoff  ",
      start: {
        when: "changed",
        list: "list:client_onboarding",
        field: "state",
        from: "draft",
        becomes: "active",
      },
      condition: {
        calculation: "all",
        values: [
          { calculation: "atLeast", values: [{ field: "amount" }, 1000] },
          { calculation: "notEqual", values: [{ field: "before.state" }, "active"] },
          {
            calculation: "not",
            values: [{ calculation: "contains", values: [{ field: "title" }, "test"] }],
          },
        ],
      },
      steps: [
        {
          remember: "daysLeft",
          value: { calculation: "daysBetween", values: ["2026-12-01", { field: "due" }] },
        },
        {
          action: "createTask",
          with: {
            title: { calculation: "join", values: ["Onboard ", { field: "title" }] },
            notes: "Review account details",
          },
          saveAs: "taskKey",
        },
        {
          action: "createEntry",
          with: {
            list: "list:onboarding_log",
            title: { field: "title" },
            amount: { calculation: "multiply", values: [{ field: "amount" }, 1.1] },
            priority: "high",
          },
          saveAs: "entryKey",
        },
        {
          action: "linkRecords",
          with: { key: { field: "key" }, other: { variable: "taskKey" } },
        },
        {
          action: "updateRecord",
          with: {
            key: { field: "key" },
            rev: { field: "rev" },
            state: "in_progress",
            title: "Active",
          },
        },
        ifStep(
          { calculation: "greater", values: [{ variable: "daysLeft" }, 5] },
          [{ waitMinutes: 60 }, { follow: "notify_lead" }],
          [
            { action: "requestApproval", with: { question: "Proceed with rush onboarding?" } },
            {
              waitUntil: { calculation: "equal", values: [{ field: "state" }, "approved"] },
              timeoutMinutes: 1440,
            },
            { stop: true },
          ],
        ),
        {
          forEach: ["Kickoff", "Setup"],
          as: "phase",
          steps: [{ action: "createTask", with: { title: { variable: "phase" } } }],
        },
      ],
      routines: {
        notify_lead: [{ follow: "shared_dm" }],
        shared_dm: [{ action: "sendMessage", with: { text: "Handoff ready." } }],
      },
      transitions: [
        {
          from: "draft",
          to: "active",
          when: { calculation: "atMost", values: [{ field: "amount" }, 100000] },
        },
        { from: "active", to: "done" },
      ],
      figures: {
        "Net Value": {
          calculation: "subtract",
          values: [
            { field: "amount" },
            { calculation: "divide", values: [{ field: "amount" }, 10] },
          ],
        },
        totalPlusBuffer: { calculation: "add", values: [{ field: "amount" }, 500, 250] },
      },
    };

    const parsed = parseProcess(input);
    expect(parsed.name).toBe("Client onboarding handoff");
    expect(parsed.start).toEqual(input.start);
    expect(parsed.steps).toHaveLength(7);
    expect(parsed.routines?.notify_lead).toEqual([{ follow: "shared_dm" }]);
    expect(parsed.figures?.["Net Value"]).toEqual(input.figures["Net Value"]);

    // Mutating the original input does not mutate the parsed output.
    (input.steps as Step[]).push({ stop: true });
    expect(parsed.steps).toHaveLength(7);
  });

  it("accepts all allowed start types, boundary intervals, diamond routines, and figure-only processes", () => {
    expect(
      parseProcess(baseProcess({ start: { when: "created", list: "projects" } })).start,
    ).toEqual({ when: "created", list: "projects" });

    expect(parseProcess(baseProcess({ start: { when: "every", minutes: 1 } })).start).toEqual({
      when: "every",
      minutes: 1,
    });

    expect(parseProcess(baseProcess({ start: { when: "every", minutes: 525_600 } })).start).toEqual(
      { when: "every", minutes: 525_600 },
    );

    expect(parseProcess(baseProcess({ start: { when: "button" } })).start).toEqual({
      when: "button",
    });

    // Acyclic diamond routine DAG is allowed.
    const diamond = parseProcess(
      baseProcess({
        steps: [{ follow: "left" }, { follow: "right" }],
        routines: {
          left: [{ follow: "leaf" }],
          right: [{ follow: "leaf" }],
          leaf: [{ stop: true }],
        },
      }),
    );
    expect(diamond.routines?.leaf).toEqual([{ stop: true }]);

    // Figure-only and transition-only processes with empty steps are allowed.
    expect(
      parseProcess({
        name: "Margin readout",
        start: { when: "button" },
        steps: [],
        figures: { margin: { calculation: "less", values: [1, 2] } },
      }).figures,
    ).toBeDefined();

    expect(
      parseProcess({
        name: "State guard",
        start: { when: "changed", list: "work" },
        steps: [],
        transitions: [{ from: "open", to: "done" }],
      }).transitions,
    ).toHaveLength(1);
  });

  it("rejects unknown keys across process, start, steps, terms, actions, and transitions", () => {
    expect(() => parseProcess(baseProcess({ extra: 1 }))).toThrow();
    expect(() => parseProcess(baseProcess({ start: { when: "button", list: "work" } }))).toThrow();
    expect(() =>
      parseProcess(baseProcess({ start: { when: "created", list: "work", from: "open" } })),
    ).toThrow();
    expect(() =>
      parseProcess(baseProcess({ start: { when: "changed", list: "work", becomes: "done" } })),
    ).toThrow();
    expect(() =>
      parseProcess(
        baseProcess({
          steps: [{ action: "sendMessage", with: { text: "hi" }, stop: true }],
        }),
      ),
    ).toThrow();
    expect(() =>
      parseProcess(
        baseProcess({
          condition: { field: "title", variable: "x" },
        }),
      ),
    ).toThrow();
    expect(() =>
      parseProcess(
        baseProcess({
          transitions: [{ from: "open", to: "done", force: true }],
        }),
      ),
    ).toThrow();
  });

  it("rejects prototype keys everywhere including JSON-parsed __proto__", () => {
    const withProto = JSON.parse(
      '{"name":"Safe","start":{"when":"button"},"steps":[{"stop":true}],"__proto__":{"polluted":true}}',
    );
    expect(() => parseProcess(withProto)).toThrow();

    const routineProto = JSON.parse(
      '{"name":"Safe","start":{"when":"button"},"steps":[{"stop":true}],"routines":{"__proto__":[{"stop":true}]}}',
    );
    expect(() => parseProcess(routineProto)).toThrow();

    const figureCtor = JSON.parse(
      '{"name":"Safe","start":{"when":"button"},"steps":[{"stop":true}],"figures":{"constructor":1}}',
    );
    expect(() => parseProcess(figureCtor)).toThrow();

    const entryProto = JSON.parse(
      '{"name":"Safe","start":{"when":"button"},"steps":[{"action":"createEntry","with":{"list":"list:leads_a","title":"Hi","__proto__":1}}]}',
    );
    expect(() => parseProcess(entryProto)).toThrow();

    expect(() => parseProcess(baseProcess({ condition: { field: "constructor" } }))).toThrow();
    expect(() => parseProcess(baseProcess({ condition: { field: "before.prototype" } }))).toThrow();
    expect(() => parseProcess(baseProcess({ condition: { variable: "prototype" } }))).toThrow();
    expect(() =>
      parseProcess(baseProcess({ steps: [{ remember: "constructor", value: 1 }] })),
    ).toThrow();
  });

  it("enforces allowed sources (work, projects, list:xxx) and rejects governance/notification keys", () => {
    for (const badSource of [
      "clients",
      "deals",
      "invoices",
      "people",
      "list:",
      "list:a",
      "list:BadCase",
      "list:bad-dash",
      "list:constructor",
    ]) {
      expect(() =>
        parseProcess(baseProcess({ start: { when: "created", list: badSource } })),
      ).toThrow();
    }

    // createEntry requires literal list:xxx
    expect(() =>
      parseProcess(
        baseProcess({
          steps: [{ action: "createEntry", with: { list: "work", title: "Nope" } }],
        }),
      ),
    ).toThrow();
    expect(() =>
      parseProcess(
        baseProcess({
          steps: [{ action: "createEntry", with: { list: { field: "list" }, title: "Nope" } }],
        }),
      ),
    ).toThrow();

    // Governance / notification control keys rejected on actions
    expect(() =>
      parseProcess(
        baseProcess({
          steps: [{ action: "sendMessage", with: { text: "hi", to: "everyone" } }],
        }),
      ),
    ).toThrow();
    expect(() =>
      parseProcess(
        baseProcess({
          steps: [{ action: "requestApproval", with: { question: "ok?", autoApprove: true } }],
        }),
      ),
    ).toThrow();
    expect(() =>
      parseProcess(
        baseProcess({
          steps: [
            {
              action: "updateRecord",
              with: { key: "w1", rev: 1, state: "done", permissions: "admin" },
            },
          ],
        }),
      ),
    ).toThrow();
    expect(() =>
      parseProcess(
        baseProcess({
          steps: [
            {
              action: "createEntry",
              with: { list: "list:deals_x", title: "Acme", visibleTo: "all" },
            },
          ],
        }),
      ),
    ).toThrow();
    expect(() =>
      parseProcess(
        baseProcess({
          steps: [
            {
              action: "createEntry",
              with: { list: "list:deals_x", title: "Acme", notify: true },
            },
          ],
        }),
      ),
    ).toThrow();
  });

  it("rejects malformed actions", () => {
    expect(() =>
      parseProcess(baseProcess({ steps: [{ action: "deleteRecord", with: { key: "w1" } }] })),
    ).toThrow();
    expect(() =>
      parseProcess(baseProcess({ steps: [{ action: "createTask", with: { title: "   " } }] })),
    ).toThrow();
    expect(() =>
      parseProcess(
        baseProcess({ steps: [{ action: "createTask", with: { notes: "only notes" } }] }),
      ),
    ).toThrow();
    expect(() =>
      parseProcess(
        baseProcess({ steps: [{ action: "updateRecord", with: { key: "w1", rev: 1 } }] }),
      ),
    ).toThrow();
    expect(() =>
      parseProcess(
        baseProcess({
          steps: [{ action: "updateRecord", with: { key: "w1", rev: -1, state: "done" } }],
        }),
      ),
    ).toThrow();
    expect(() =>
      parseProcess(
        baseProcess({
          steps: [{ action: "updateRecord", with: { key: "w1", rev: "1", state: "done" } }],
        }),
      ),
    ).toThrow();
    expect(() =>
      parseProcess(baseProcess({ steps: [{ action: "linkRecords", with: { key: "w1" } }] })),
    ).toThrow();
    expect(() =>
      parseProcess(baseProcess({ steps: [{ action: "requestApproval", with: { question: "" } }] })),
    ).toThrow();
    expect(() =>
      parseProcess(baseProcess({ steps: [{ action: "sendMessage", with: { text: 123 } }] })),
    ).toThrow();
  });

  it("rejects cyclic routines, dangling follows, deep routine chains, and DAG expansion bombs", () => {
    // Direct cycle
    expect(() =>
      parseProcess(
        baseProcess({
          steps: [{ follow: "loop" }],
          routines: { loop: [{ follow: "loop" }] },
        }),
      ),
    ).toThrow();

    // Indirect cycle inside branch
    expect(() =>
      parseProcess(
        baseProcess({
          steps: [{ follow: "first" }],
          routines: {
            first: [ifStep(true, [{ follow: "second" }])],
            second: [{ follow: "first" }],
          },
        }),
      ),
    ).toThrow();

    // Unreachable cycle in routines
    expect(() =>
      parseProcess(
        baseProcess({
          steps: [{ stop: true }],
          routines: {
            a: [{ follow: "b" }],
            b: [{ follow: "a" }],
          },
        }),
      ),
    ).toThrow();

    // Dangling follow (including Object.prototype property name)
    expect(() => parseProcess(baseProcess({ steps: [{ follow: "missing" }] }))).toThrow();
    expect(() =>
      parseProcess(baseProcess({ steps: [{ follow: "toString" }], routines: {} })),
    ).toThrow();

    // Deep routine chain (> 8) even if ordered leaf-first
    const chain: Record<string, readonly Step[]> = { r9: [{ stop: true }] };
    for (let i = 8; i >= 1; i -= 1) {
      chain[`r${i}`] = [{ follow: `r${i + 1}` }];
    }
    expect(() =>
      parseProcess(baseProcess({ steps: [{ follow: "r1" }], routines: chain })),
    ).toThrow();

    // DAG fanout bomb: 10 levels x 2 calls = 1024+ expanded steps
    const bomb: Record<string, readonly Step[]> = { b10: [{ stop: true }] };
    for (let i = 9; i >= 1; i -= 1) {
      bomb[`b${i}`] = [{ follow: `b${i + 1}` }, { follow: `b${i + 1}` }];
    }
    expect(() =>
      parseProcess(baseProcess({ steps: [{ follow: "b1" }], routines: bomb })),
    ).toThrow();
  });

  it("rejects malformed calculations and excessive calculation depth", () => {
    expect(() =>
      parseProcess(baseProcess({ condition: { calculation: "eval", values: ["1+1"] } })),
    ).toThrow();
    expect(() =>
      parseProcess(baseProcess({ condition: { calculation: "not", values: [true, false] } })),
    ).toThrow();
    expect(() =>
      parseProcess(baseProcess({ condition: { calculation: "equal", values: [1] } })),
    ).toThrow();
    expect(() =>
      parseProcess(baseProcess({ condition: { calculation: "equal", values: [1, 2, 3] } })),
    ).toThrow();
    expect(() =>
      parseProcess(baseProcess({ condition: { calculation: "add", values: [1] } })),
    ).toThrow();
    expect(() =>
      parseProcess(baseProcess({ condition: { calculation: "all", values: [] } })),
    ).toThrow();
    expect(() =>
      parseProcess(baseProcess({ condition: { calculation: "add", values: "not-a-list" } })),
    ).toThrow();

    let deep: Term = 1;
    for (let i = 0; i < 14; i += 1) {
      deep = { calculation: "not", values: [deep] };
    }
    expect(() => parseProcess(baseProcess({ condition: deep }))).toThrow();
  });

  it("rejects empty names, out-of-range intervals, and invalid step structures", () => {
    expect(() => parseProcess(baseProcess({ name: "" }))).toThrow();
    expect(() => parseProcess(baseProcess({ name: "   " }))).toThrow();
    expect(() => parseProcess(baseProcess({ name: "a".repeat(61) }))).toThrow();
    expect(() => parseProcess(baseProcess({ name: "Line1\nLine2" }))).toThrow();

    expect(() => parseProcess({ name: "Nothing", start: { when: "button" }, steps: [] })).toThrow();

    for (const badMinutes of [0, -5, 1.5, 525_601, Number.NaN, Number.POSITIVE_INFINITY, "5"]) {
      expect(() =>
        parseProcess(baseProcess({ start: { when: "every", minutes: badMinutes } })),
      ).toThrow();
      expect(() => parseProcess(baseProcess({ steps: [{ waitMinutes: badMinutes }] }))).toThrow();
      expect(() =>
        parseProcess(baseProcess({ steps: [{ waitUntil: true, timeoutMinutes: badMinutes }] })),
      ).toThrow();
    }

    expect(() => parseProcess(baseProcess({ steps: [{ stop: false }] }))).toThrow();
    expect(() => parseProcess(baseProcess({ figures: { "   ": 1 } }))).toThrow();
    expect(() => parseProcess(baseProcess({ transitions: [{ from: "", to: "done" }] }))).toThrow();
  });

  it("rejects unsafe, deep, circular, and overlarge (> 64 steps / > 32 KiB) inputs", () => {
    expect(() => parseProcess(null)).toThrow();
    expect(() => parseProcess("not an object")).toThrow();
    expect(() => parseProcess([])).toThrow();
    expect(() => parseProcess(new Map())).toThrow();
    expect(() => parseProcess(new Set())).toThrow();

    // Getter trap must not execute
    let getterRan = false;
    const withGetter = {
      get name() {
        getterRan = true;
        return "Trap";
      },
      start: { when: "button" },
      steps: [{ stop: true }],
    };
    expect(() => parseProcess(withGetter)).toThrow();
    expect(getterRan).toBe(false);

    // Circular JS object
    const cyclic: Record<string, unknown> = baseProcess();
    cyclic.condition = cyclic;
    expect(() => parseProcess(cyclic)).toThrow();

    // Symbol key
    const withSym = { ...baseProcess(), [Symbol("x")]: 1 };
    expect(() => parseProcess(withSym)).toThrow();

    // Non-finite number and undefined
    expect(() =>
      parseProcess(baseProcess({ steps: [{ remember: "n", value: Number.NaN }] })),
    ).toThrow();
    expect(() => parseProcess(baseProcess({ condition: undefined }))).toThrow();

    // > 64 steps total across steps and routines
    const sixtyFiveSteps: Step[] = Array.from({ length: 65 }, () => ({ stop: true }));
    expect(() => parseProcess(baseProcess({ steps: sixtyFiveSteps }))).toThrow();

    const sixtyFourSteps: Step[] = Array.from({ length: 64 }, () => ({ stop: true }));
    expect(parseProcess(baseProcess({ steps: sixtyFourSteps })).steps).toHaveLength(64);

    expect(() =>
      parseProcess(
        baseProcess({
          steps: Array.from({ length: 60 }, () => ({ stop: true })),
          routines: { extra: Array.from({ length: 5 }, () => ({ stop: true })) },
        }),
      ),
    ).toThrow();

    // Step nesting > 6
    let nested: Step = { stop: true };
    for (let i = 0; i < 8; i += 1) {
      nested = ifStep(true, [nested]);
    }
    expect(() => parseProcess(baseProcess({ steps: [nested] }))).toThrow();

    // > 32 KiB payload (ASCII and multibyte UTF-8 within 64-step limit)
    const bigSteps: Step[] = Array.from({ length: 12 }, () => ({
      action: "sendMessage",
      with: { text: "x".repeat(3_200) },
    }));
    expect(() => parseProcess(baseProcess({ steps: bigSteps }))).toThrow();

    const utf8Steps: Step[] = Array.from({ length: 10 }, () => ({
      action: "sendMessage",
      with: { text: "€".repeat(1_200) },
    }));
    expect(() => parseProcess(baseProcess({ steps: utf8Steps }))).toThrow();

    // Cross-routine forEach nesting (> 2) rejected
    expect(() =>
      parseProcess(
        baseProcess({
          steps: [{ forEach: ["a"], as: "x", steps: [{ follow: "mid" }] }],
          routines: {
            mid: [{ forEach: ["b"], as: "y", steps: [{ follow: "leaf" }] }],
            leaf: [{ forEach: ["c"], as: "z", steps: [{ stop: true }] }],
          },
        }),
      ),
    ).toThrow();
  });
});

describe("processGuide", () => {
  it("stays under 2400 characters, avoids programming jargon, and includes a valid example", () => {
    expect(processGuide.length).toBeLessThan(2400);

    const forbidden =
      /\b(scratch|program|programming|coding|code|engine|vm|dsl|runtime|script|eval|ast|syntax|compile)\b/i;
    expect(processGuide).not.toMatch(forbidden);

    const marker = "\nExample:\n";
    const idx = processGuide.indexOf(marker);
    expect(idx).toBeGreaterThan(0);
    const exampleJson = processGuide.slice(idx + marker.length).trim();
    const parsed: Process = parseProcess(JSON.parse(exampleJson));
    expect(parsed.name).toBe("Kick off onboarding");
  });
});
