import { describe, expect, it } from "@effect/vitest";

import { sha256Hex } from "../../shortHash.ts";
import type { Process, Step, Term } from "./model.ts";
import { parseProcess, processGuide as guideFor } from "./validate.ts";

const baseProcess = (overrides: Record<string, unknown> = {}) => ({
  name: "Follow up on active work",
  start: { when: "changed", list: "work", field: "state", from: "open", becomes: "done" },
  steps: [{ action: "sendMessage", with: { text: "Work item completed." } }],
  ...overrides,
});

const rejects = (overrides: Record<string, unknown>) =>
  expect(() => parseProcess(baseProcess(overrides))).toThrow();
const rejectsStep = (step: unknown) => rejects({ steps: [step] });

function ifStep(cond: Term, thenSteps: readonly Step[], otherwise?: readonly Step[]): Step {
  // oxlint-disable-next-line unicorn/no-thenable -- Step contract uses 'then' for branch steps
  return otherwise ? { if: cond, then: thenSteps, otherwise } : { if: cond, then: thenSteps };
}

describe("parseProcess", () => {
  it("takes one assignee name on a task and points owner at it", () => {
    const task = (extra: Record<string, unknown>) =>
      baseProcess({
        steps: [{ action: "createTask", with: { title: "Invented call", ...extra } }],
      });
    expect(parseProcess(task({ assignee: " Invented Zoya " })).steps[0]).toEqual({
      action: "createTask",
      with: { title: "Invented call", assignee: "Invented Zoya" },
    });
    expect(() => parseProcess(task({ owner: "Invented Zoya" }))).toThrow(
      "Use assignee with a teammate’s name to give the task to them; without it, the task goes to the workflow’s maker.",
    );
    for (const assignee of ["", 7, "x".repeat(81)])
      expect(() => parseProcess(task({ assignee }))).toThrow("assignee takes one teammate’s name.");
    expect(() =>
      parseProcess(
        baseProcess({
          steps: [
            {
              action: "createTask",
              with: { title: "Invented call", assignee: "Invented Zoya" },
              saveAs: "call",
            },
          ],
        }),
      ),
    ).toThrow(
      "A task for a teammate takes plain words: they may not see the record that started it. Leave out saveAs.",
    );
  });
  it("names the lists a record button works on and that workflows send no outside email", () => {
    for (const list of ["clients", "deals", "invoices"])
      expect(() => parseProcess(baseProcess({ start: { when: "recordButton", list } }))).toThrow(
        "Record buttons work on shared tasks (work), projects and team lists (list:<id>), not Clients, Deals or Invoices. Workflows can’t send email outside the company.",
      );
    expect(
      parseProcess(baseProcess({ start: { when: "recordButton", list: "work" } })).start,
    ).toEqual({
      when: "recordButton",
      list: "work",
    });
  });
  it("accepts bounded whole date offsets only", () => {
    const start = { when: "date", list: "projects", field: "due" };
    for (const days of [-365, 0, 365])
      expect(parseProcess(baseProcess({ start: { ...start, days } })).start).toEqual({
        ...start,
        days,
      });
    for (const days of [undefined, -366, 366, 1.5, "1"]) rejects({ start: { ...start, days } });
    for (const list of ["deals", "clients", "invoices"])
      rejects({ start: { ...start, list, days: 0 } });
  });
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
    for (const overrides of [
      { extra: 1 },
      { start: { when: "button", list: "work" } },
      { start: { when: "created", list: "work", from: "open" } },
      { start: { when: "changed", list: "work", becomes: "done" } },
      { steps: [{ action: "sendMessage", with: { text: "hi" }, stop: true }] },
      { condition: { field: "title", variable: "x" } },
      { transitions: [{ from: "open", to: "done", force: true }] },
    ]) {
      rejects(overrides);
    }
  });

  it("rejects prototype keys everywhere including JSON-parsed __proto__", () => {
    for (const raw of [
      '{"name":"Safe","start":{"when":"button"},"steps":[{"stop":true}],"__proto__":{"polluted":true}}',
      '{"name":"Safe","start":{"when":"button"},"steps":[{"stop":true}],"routines":{"__proto__":[{"stop":true}]}}',
      '{"name":"Safe","start":{"when":"button"},"steps":[{"stop":true}],"figures":{"constructor":1}}',
      '{"name":"Safe","start":{"when":"button"},"steps":[{"action":"createEntry","with":{"list":"list:leads_a","title":"Hi","__proto__":1}}]}',
    ]) {
      expect(() => parseProcess(JSON.parse(raw))).toThrow();
    }

    for (const overrides of [
      { condition: { field: "constructor" } },
      { condition: { field: "before.prototype" } },
      { condition: { variable: "prototype" } },
      { steps: [{ remember: "constructor", value: 1 }] },
    ]) {
      rejects(overrides);
    }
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
      rejects({ start: { when: "created", list: badSource } });
    }

    // createEntry requires literal list:xxx; governance/notification keys rejected on actions
    for (const badStep of [
      { action: "createEntry", with: { list: "work", title: "Nope" } },
      { action: "createEntry", with: { list: { field: "list" }, title: "Nope" } },
      { action: "sendMessage", with: { text: "hi", to: "everyone" } },
      { action: "requestApproval", with: { question: "ok?", autoApprove: true } },
      { action: "updateRecord", with: { key: "w1", rev: 1, state: "done", permissions: "admin" } },
      { action: "createEntry", with: { list: "list:deals_x", title: "Acme", visibleTo: "all" } },
      { action: "createEntry", with: { list: "list:deals_x", title: "Acme", notify: true } },
    ]) {
      rejectsStep(badStep);
    }
  });

  it("rejects malformed actions", () => {
    for (const badStep of [
      { action: "deleteRecord", with: { key: "w1" } },
      { action: "createTask", with: { title: "   " } },
      { action: "createTask", with: { notes: "only notes" } },
      { action: "updateRecord", with: { key: "w1", rev: 1 } },
      { action: "updateRecord", with: { key: "w1", rev: -1, state: "done" } },
      { action: "updateRecord", with: { key: "w1", rev: "1", state: "done" } },
      { action: "linkRecords", with: { key: "w1" } },
      { action: "requestApproval", with: { question: "" } },
      { action: "sendMessage", with: { text: 123 } },
    ]) {
      rejectsStep(badStep);
    }
  });

  it("rejects cyclic routines, dangling follows, deep routine chains, and DAG expansion bombs", () => {
    for (const overrides of [
      { steps: [{ follow: "loop" }], routines: { loop: [{ follow: "loop" }] } },
      {
        steps: [{ follow: "first" }],
        routines: {
          first: [ifStep(true, [{ follow: "second" }])],
          second: [{ follow: "first" }],
        },
      },
      { steps: [{ stop: true }], routines: { a: [{ follow: "b" }], b: [{ follow: "a" }] } },
      { steps: [{ follow: "missing" }] },
      { steps: [{ follow: "toString" }], routines: {} },
    ]) {
      rejects(overrides);
    }

    // Deep routine chain (> 8) even if ordered leaf-first
    const chain: Record<string, readonly Step[]> = { r9: [{ stop: true }] };
    for (let i = 8; i >= 1; i -= 1) {
      chain[`r${i}`] = [{ follow: `r${i + 1}` }];
    }
    rejects({ steps: [{ follow: "r1" }], routines: chain });

    // DAG fanout bomb: 10 levels x 2 calls = 1024+ expanded steps
    const bomb: Record<string, readonly Step[]> = { b10: [{ stop: true }] };
    for (let i = 9; i >= 1; i -= 1) {
      bomb[`b${i}`] = [{ follow: `b${i + 1}` }, { follow: `b${i + 1}` }];
    }
    rejects({ steps: [{ follow: "b1" }], routines: bomb });
  });

  it("rejects malformed calculations and excessive calculation depth", () => {
    for (const condition of [
      { calculation: "eval", values: ["1+1"] },
      { calculation: "not", values: [true, false] },
      { calculation: "equal", values: [1] },
      { calculation: "equal", values: [1, 2, 3] },
      { calculation: "add", values: [1] },
      { calculation: "all", values: [] },
      { calculation: "add", values: "not-a-list" },
    ]) {
      rejects({ condition });
    }

    let deep: Term = 1;
    for (let i = 0; i < 14; i += 1) {
      deep = { calculation: "not", values: [deep] };
    }
    rejects({ condition: deep });
  });

  it("rejects empty names, out-of-range intervals, and invalid step structures", () => {
    for (const name of ["", "   ", "a".repeat(61), "Line1\nLine2"]) {
      rejects({ name });
    }

    expect(() => parseProcess({ name: "Nothing", start: { when: "button" }, steps: [] })).toThrow();

    for (const badMinutes of [0, -5, 1.5, 525_601, Number.NaN, Number.POSITIVE_INFINITY, "5"]) {
      rejects({ start: { when: "every", minutes: badMinutes } });
      rejectsStep({ waitMinutes: badMinutes });
      rejectsStep({ waitUntil: true, timeoutMinutes: badMinutes });
    }

    rejectsStep({ stop: false });
    rejects({ figures: { "   ": 1 } });
    rejects({ transitions: [{ from: "", to: "done" }] });
  });

  it("rejects unsafe, deep, circular, and overlarge (> 64 steps / > 32 KiB) inputs", () => {
    for (const bad of [null, "not an object", [], new Map(), new Set()]) {
      expect(() => parseProcess(bad)).toThrow();
    }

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
    rejectsStep({ remember: "n", value: Number.NaN });
    rejects({ condition: undefined });

    // > 64 steps total across steps and routines
    const stops = (length: number): Step[] => Array.from({ length }, () => ({ stop: true }));
    rejects({ steps: stops(65) });
    expect(parseProcess(baseProcess({ steps: stops(64) })).steps).toHaveLength(64);
    rejects({ steps: stops(60), routines: { extra: stops(5) } });

    // Step nesting > 6
    let nested: Step = { stop: true };
    for (let i = 0; i < 8; i += 1) {
      nested = ifStep(true, [nested]);
    }
    rejectsStep(nested);

    // > 32 KiB payload (ASCII and multibyte UTF-8 within 64-step limit)
    for (const [count, text] of [
      [12, "x".repeat(3_200)],
      [10, "€".repeat(1_200)],
    ] as const) {
      rejects({
        steps: Array.from({ length: count }, () => ({ action: "sendMessage", with: { text } })),
      });
    }

    // Cross-routine forEach nesting (> 2) rejected
    rejects({
      steps: [{ forEach: ["a"], as: "x", steps: [{ follow: "mid" }] }],
      routines: {
        mid: [{ forEach: ["b"], as: "y", steps: [{ follow: "leaf" }] }],
        leaf: [{ forEach: ["c"], as: "z", steps: [{ stop: true }] }],
      },
    });
  });
});

describe("processGuide", () => {
  it("omits the list hint without readable event sources", () => {
    expect(guideFor([], false)).not.toContain("Lists:");
  });
  it.each([false, true])(
    "stays under 2400 characters, avoids programming jargon, and includes a valid example (Won: %s)",
    (won) => {
      const processGuide = guideFor(
        ["work", "projects", "list:one", "list:two", "deals", "clients", "invoices"],
        won,
      );
      expect(processGuide).toContain('{when:"recordButton", list}');
      expect(processGuide).toContain("no before.* for recordButton");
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
      expect(exampleJson).toContain('"calculation":"join"');
      expect(exampleJson).toContain('"saveAs":"task"');
      expect(exampleJson).toContain('"action":"sendMessage"');
      expect(exampleJson).toContain('"figures":{"FollowUp":{"variable":"task"}}');
      if (won) {
        expect(processGuide).toContain("Deal Won");
        expect(processGuide).toContain('"list":"deals"');
      } else {
        // Pin the guide with the same readable lists as main.
        expect(sha256Hex(processGuide)).toBe(
          "aed4833d44fcc256ac4ec022f9ef7c6215d1848d53ac1c8bfc9828a6d52b9a2a",
        );
      }
    },
  );
});

it("only accepts an open-to-won deal and one fixed team task, optionally after a delay", () => {
  const start = { when: "changed", list: "deals", field: "state", from: "open", becomes: "done" };
  const task = { action: "createTask", with: { title: "Plan the kickoff call" } };
  const won = { start, steps: [task] };
  expect(parseProcess(baseProcess(won)).steps).toEqual([task]);
  for (const patch of [
    { when: "created" },
    { from: "dropped" },
    { becomes: "open" },
    { field: "title" },
  ])
    rejects({ ...won, start: { ...start, ...patch } });
  for (const details of [
    { title: { field: "title" } },
    { title: { field: "client" } },
    { title: { field: "key" } },
    { title: "Follow up", notes: "Details" },
    { title: "Read kin://deal/DL-2" },
    { title: "Plan\nthe call" },
    { title: { calculation: "join", values: ["Call ", { field: "title" }] } },
  ])
    rejects({ start, steps: [{ ...task, with: details }] });
  for (const steps of [
    [task, task],
    [task, { stop: true }],
    [{ ...task, saveAs: "key" }],
    [{ forEach: ["a", "b"], as: "x", steps: [task] }],
    [{ action: "sendMessage", with: { text: "Won" } }],
  ])
    rejects({ start, steps });
  rejects({ ...won, figures: { Last: { field: "key" } } });
  rejects({
    ...won,
    condition: { calculation: "contains", values: [{ field: "client" }, "River"] },
  });
});
