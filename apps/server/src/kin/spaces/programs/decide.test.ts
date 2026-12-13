import { describe, expect, it } from "@effect/vitest";

import { PROCESS_LIMITS } from "./model.ts";
import { evaluate } from "./values.ts";
import { decide, type Checkpoint, type Decision } from "./decide.ts";
import type { Process, Step, Term, Value, Values } from "./model.ts";

const START_BUTTON: Process["start"] = { when: "button" };
const BASE_NOW = Date.UTC(2026, 11, 13, 12, 0, 0);

function makeProcess(overrides: Partial<Process> & { readonly steps: readonly Step[] }): Process {
  return {
    name: "Test process",
    start: START_BUTTON,
    ...overrides,
  };
}

function roundTrip(checkpoint: Checkpoint): Checkpoint {
  const serialized = JSON.parse(JSON.stringify(checkpoint)) as Checkpoint;
  expect(serialized).toEqual(checkpoint);
  return serialized;
}

describe("evaluate", () => {
  it("evaluates literals, fields, prior fields, and variables", () => {
    const fields: Values = {
      title: "Acme renewal",
      "before.state": "draft",
      state: "review",
      amount: 2500,
      urgent: true,
      notes: null,
    };
    const variables: Values = {
      count: 3,
      label: "VIP",
    };

    expect(evaluate("hello", fields, variables)).toBe("hello");
    expect(evaluate(42, fields, variables)).toBe(42);
    expect(evaluate(-0, fields, variables)).toBe(0);
    expect(evaluate(false, fields, variables)).toBe(false);
    expect(evaluate(null, fields, variables)).toBeNull();
    expect(evaluate({ field: "title" }, fields, variables)).toBe("Acme renewal");
    expect(evaluate({ field: "before.state" }, fields, variables)).toBe("draft");
    expect(evaluate({ field: "missing" }, fields, variables)).toBeNull();
    expect(evaluate({ variable: "count" }, fields, variables)).toBe(3);
    expect(evaluate({ variable: "missing" }, fields, variables)).toBeNull();
  });

  it("ignores prototype properties on field and variable lookups", () => {
    expect(evaluate({ field: "toString" }, {}, {})).toBeNull();
    expect(evaluate({ field: "__proto__" }, {}, {})).toBeNull();
    expect(evaluate({ variable: "constructor" }, {}, {})).toBeNull();
  });

  it("evaluates arithmetic and finite math", () => {
    const fields: Values = { a: 10, b: 4, c: 2 };

    expect(
      evaluate({ calculation: "add", values: [{ field: "a" }, { field: "b" }, 1] }, fields, {}),
    ).toBe(15);
    expect(
      evaluate({ calculation: "subtract", values: [{ field: "a" }, { field: "b" }] }, fields, {}),
    ).toBe(6);
    expect(
      evaluate(
        { calculation: "multiply", values: [{ field: "a" }, { field: "b" }, { field: "c" }] },
        fields,
        {},
      ),
    ).toBe(80);
    expect(
      evaluate({ calculation: "divide", values: [{ field: "a" }, { field: "b" }] }, fields, {}),
    ).toBe(2.5);
    expect(evaluate({ calculation: "multiply", values: [-0, 5] }, {}, {})).toBe(0);
    expect(Object.is(evaluate({ calculation: "multiply", values: [-0, 5] }, {}, {}), 0)).toBe(true);

    expect(() => evaluate({ calculation: "divide", values: [10, 0] }, {}, {})).toThrow(
      /divide by zero/i,
    );
    expect(() => evaluate({ calculation: "add", values: [1e308, 1e308] }, {}, {})).toThrow(
      /finite/i,
    );
    expect(() => evaluate({ calculation: "multiply", values: [1e308, 2] }, {}, {})).toThrow(
      /finite/i,
    );
    expect(() => evaluate({ calculation: "divide", values: [1e308, 1e-10] }, {}, {})).toThrow(
      /finite/i,
    );
    expect(() => evaluate(Number.NaN, {}, {})).toThrow(/finite/i);
    expect(() => evaluate(Number.POSITIVE_INFINITY, {}, {})).toThrow(/finite/i);
  });

  it("evaluates join, contains, comparisons, and short-circuit boolean logic", () => {
    const fields: Values = { title: "Invoice #42", amount: 500, notes: null, count: 0 };

    expect(
      evaluate(
        {
          calculation: "join",
          values: [{ field: "title" }, " ($", { field: "amount" }, ")", { field: "notes" }],
        },
        fields,
        {},
      ),
    ).toBe("Invoice #42 ($500)");

    expect(
      evaluate({ calculation: "contains", values: [{ field: "title" }, "#42"] }, fields, {}),
    ).toBe(true);
    expect(
      evaluate({ calculation: "contains", values: [{ field: "title" }, "#99"] }, fields, {}),
    ).toBe(false);

    expect(evaluate({ calculation: "equal", values: [5, 5] }, {}, {})).toBe(true);
    expect(evaluate({ calculation: "equal", values: [5, "5"] }, {}, {})).toBe(false);
    expect(evaluate({ calculation: "notEqual", values: [null, ""] }, {}, {})).toBe(true);

    expect(evaluate({ calculation: "less", values: [3, 5] }, {}, {})).toBe(true);
    expect(evaluate({ calculation: "less", values: [5, 5] }, {}, {})).toBe(false);
    expect(evaluate({ calculation: "greater", values: [6, 5] }, {}, {})).toBe(true);
    expect(evaluate({ calculation: "atLeast", values: [5, 5] }, {}, {})).toBe(true);
    expect(evaluate({ calculation: "atMost", values: [5, 5] }, {}, {})).toBe(true);

    expect(evaluate({ calculation: "not", values: [false] }, {}, {})).toBe(true);
    expect(evaluate({ calculation: "all", values: [true, true] }, {}, {})).toBe(true);
    expect(evaluate({ calculation: "any", values: [false, true] }, {}, {})).toBe(true);
    expect(evaluate({ calculation: "any", values: [false, false] }, {}, {})).toBe(false);

    // Short-circuit prevents divide-by-zero and null comparison errors when guarded
    expect(
      evaluate(
        {
          calculation: "all",
          values: [
            { calculation: "notEqual", values: [{ field: "count" }, 0] },
            {
              calculation: "greater",
              values: [
                { calculation: "divide", values: [{ field: "amount" }, { field: "count" }] },
                10,
              ],
            },
          ],
        },
        fields,
        {},
      ),
    ).toBe(false);

    expect(
      evaluate(
        {
          calculation: "any",
          values: [
            { calculation: "equal", values: [{ field: "notes" }, null] },
            { calculation: "contains", values: [{ field: "notes" }, "urgent"] },
          ],
        },
        fields,
        {},
      ),
    ).toBe(true);
  });

  it("evaluates daysBetween for ISO dates, timestamps, and epoch milliseconds", () => {
    expect(
      evaluate({ calculation: "daysBetween", values: ["2026-01-01", "2026-01-11"] }, {}, {}),
    ).toBe(10);
    expect(
      evaluate({ calculation: "daysBetween", values: ["2026-01-11", "2026-01-01"] }, {}, {}),
    ).toBe(-10);
    expect(
      evaluate(
        {
          calculation: "daysBetween",
          values: ["2026-01-01T00:00:00Z", "2026-01-02T12:00:00Z"],
        },
        {},
        {},
      ),
    ).toBe(1.5);
    expect(
      evaluate(
        {
          calculation: "daysBetween",
          values: ["2026-01-01T05:30:00+05:30", "2026-01-02T00:00:00Z"],
        },
        {},
        {},
      ),
    ).toBe(1);
    expect(
      evaluate(
        { calculation: "daysBetween", values: [Date.UTC(2026, 0, 1), "2026-01-06"] },
        {},
        {},
      ),
    ).toBe(5);

    expect(() =>
      evaluate({ calculation: "daysBetween", values: ["2026-02-29", "2026-03-01"] }, {}, {}),
    ).toThrow(/valid dates/i);
    expect(() =>
      evaluate({ calculation: "daysBetween", values: ["not-a-date", "2026-03-01"] }, {}, {}),
    ).toThrow(/valid dates/i);
    expect(() =>
      evaluate({ calculation: "daysBetween", values: [null, "2026-03-01"] }, {}, {}),
    ).toThrow(/valid dates/i);
  });

  it("rejects calculation type mismatches, wrong arity, and expression limits", () => {
    expect(() => evaluate({ calculation: "add", values: ["1", 2] }, {}, {})).toThrow(/numbers/i);
    expect(() => evaluate({ calculation: "subtract", values: [1, 2, 3] }, {}, {})).toThrow(
      /requires 2/i,
    );
    expect(() => evaluate({ calculation: "less", values: ["a", "b"] }, {}, {})).toThrow(/numbers/i);
    expect(() => evaluate({ calculation: "contains", values: [123, "2"] }, {}, {})).toThrow(
      /strings/i,
    );
    expect(() => evaluate({ calculation: "all", values: [1] }, {}, {})).toThrow(/booleans/i);
    expect(() => evaluate({ calculation: "not", values: ["yes"] }, {}, {})).toThrow(/booleans/i);
    expect(() => evaluate({ calculation: "not", values: [true, false] }, {}, {})).toThrow(
      /requires 1/i,
    );
    expect(() => evaluate({ calculation: "join", values: [] }, {}, {})).toThrow(/at least 1/i);
    expect(() => evaluate({ calculation: "unknownOp" as "add", values: [1, 2] }, {}, {})).toThrow(
      /unsupported calculation/i,
    );

    let deep: Term = 1;
    for (let i = 0; i <= PROCESS_LIMITS.maxTermDepth + 1; i += 1) {
      deep = { calculation: "add", values: [deep, 1] };
    }
    expect(() => evaluate(deep, {}, {})).toThrow(/depth limit/i);

    const bigString = "a".repeat(PROCESS_LIMITS.maxStringLength);
    expect(() => evaluate({ calculation: "join", values: [bigString, "b"] }, {}, {})).toThrow(
      /string length limit/i,
    );
  });
});

describe("decide", () => {
  it("respects process condition before running steps", () => {
    const process = makeProcess({
      condition: { calculation: "greater", values: [{ field: "amount" }, 1000] },
      steps: [{ action: "createTask", with: { title: "Review large deal" } }],
    });

    const skipped = decide(process, { amount: 500 }, BASE_NOW);
    expect(skipped).toEqual({ kind: "done", variables: {} });

    const triggered = decide(process, { amount: 1500 }, BASE_NOW);
    expect(triggered.kind).toBe("action");
    if (triggered.kind === "action") {
      expect(triggered.effect).toEqual({
        action: "createTask",
        values: { title: "Review large deal" },
      });
    }

    const badCondition = makeProcess({
      condition: "not-a-bool",
      steps: [],
    });
    expect(() => decide(badCondition, {}, BASE_NOW)).toThrow(/boolean/i);
  });

  it("executes actions, persists JSON-serializable checkpoint, and resumes with saveAs injection", () => {
    const process = makeProcess({
      steps: [
        {
          remember: "heading",
          value: { calculation: "join", values: ["Follow up: ", { field: "title" }] },
        },
        {
          action: "createTask",
          with: { title: { variable: "heading" }, notes: "Auto-created" },
          saveAs: "taskKey",
        },
        {
          action: "linkRecords",
          with: { key: { field: "key" }, other: { variable: "taskKey" } },
        },
        {
          action: "sendMessage",
          with: { text: { calculation: "join", values: ["Linked ", { variable: "taskKey" }] } },
        },
      ],
    });

    const fields: Values = { key: "deal-7", title: "Contoso" };

    const d1 = decide(process, fields, BASE_NOW);
    expect(d1.kind).toBe("action");
    if (d1.kind !== "action") return;
    expect(d1.effect).toEqual({
      action: "createTask",
      values: { title: "Follow up: Contoso", notes: "Auto-created" },
      saveAs: "taskKey",
    });

    const c1 = roundTrip(d1.checkpoint);
    const d2 = decide(process, fields, BASE_NOW + 1000, {
      ...c1,
      variables: { ...c1.variables, taskKey: "task-99" },
    });
    expect(d2.kind).toBe("action");
    if (d2.kind !== "action") return;
    expect(d2.effect).toEqual({
      action: "linkRecords",
      values: { key: "deal-7", other: "task-99" },
    });

    const c2 = roundTrip(d2.checkpoint);
    const d3 = decide(process, fields, BASE_NOW + 2000, c2);
    expect(d3.kind).toBe("action");
    if (d3.kind !== "action") return;
    expect(d3.effect).toEqual({
      action: "sendMessage",
      values: { text: "Linked task-99" },
    });

    const c3 = roundTrip(d3.checkpoint);
    const d4 = decide(process, fields, BASE_NOW + 3000, c3);
    expect(d4).toEqual({
      kind: "done",
      variables: { heading: "Follow up: Contoso", taskKey: "task-99" },
    });
  });

  it("handles conditionals, stop, loops, and named routines across resumes", () => {
    const process = makeProcess({
      routines: {
        notifyItem: [
          {
            if: { calculation: "equal", values: [{ variable: "item" }, "halt"] },
            // oxlint-disable-next-line unicorn/no-thenable -- model.ts conditional Step requires the 'then' property
            then: [{ stop: true }],
            otherwise: [
              {
                action: "createTask",
                with: {
                  title: { calculation: "join", values: ["Handle ", { variable: "item" }] },
                },
                saveAs: "lastTask",
              },
            ],
          },
        ],
      },
      steps: [
        { remember: "count", value: 0 },
        {
          forEach: ["alpha", "beta", "halt", "never"],
          as: "item",
          steps: [
            {
              remember: "count",
              value: { calculation: "add", values: [{ variable: "count" }, 1] },
            },
            { follow: "notifyItem" },
          ],
        },
        { action: "sendMessage", with: { text: "Should not run after stop" } },
      ],
    });

    const created: Value[] = [];
    let decision: Decision = decide(process, {}, BASE_NOW);
    let stepNum = 0;

    while (decision.kind === "action") {
      stepNum += 1;
      created.push(decision.effect.values.title ?? null);
      const saved = roundTrip(decision.checkpoint);
      const saveAs = decision.effect.saveAs;
      const resumed: Checkpoint =
        saveAs !== undefined
          ? { ...saved, variables: { ...saved.variables, [saveAs]: `T-${stepNum}` } }
          : saved;
      decision = decide(process, {}, BASE_NOW + stepNum * 1000, resumed);
    }

    expect(created).toEqual(["Handle alpha", "Handle beta"]);
    expect(decision).toEqual({
      kind: "done",
      variables: { count: 3, item: "halt", lastTask: "T-2" },
    });
  });

  it("handles waitMinutes including early resumes and zero waits", () => {
    const process = makeProcess({
      steps: [
        { waitMinutes: 0 },
        { waitMinutes: 5 },
        { action: "sendMessage", with: { text: { field: "state" } } },
      ],
    });

    const d1 = decide(process, { state: "open" }, BASE_NOW);
    expect(d1.kind).toBe("wait");
    if (d1.kind !== "wait") return;
    expect(d1.at).toBe(BASE_NOW + 5 * 60_000);

    // Early resume stays waiting for the same timestamp
    const c1 = roundTrip(d1.checkpoint);
    const dEarly = decide(process, { state: "open" }, BASE_NOW + 2 * 60_000, c1);
    expect(dEarly.kind).toBe("wait");
    if (dEarly.kind !== "wait") return;
    expect(dEarly.at).toBe(BASE_NOW + 5 * 60_000);

    // Resume at target time continues with refreshed fields
    const c2 = roundTrip(dEarly.checkpoint);
    const dReady = decide(process, { state: "escalated" }, BASE_NOW + 5 * 60_000, c2);
    expect(dReady.kind).toBe("action");
    if (dReady.kind !== "action") return;
    expect(dReady.effect).toEqual({
      action: "sendMessage",
      values: { text: "escalated" },
    });
  });

  it("polls waitUntil every minute against refreshed fields and enforces absolute timeout", () => {
    const process = makeProcess({
      steps: [
        {
          waitUntil: { calculation: "equal", values: [{ field: "state" }, "approved"] },
          timeoutMinutes: 3,
        },
        { action: "sendMessage", with: { text: "Approved!" } },
      ],
    });

    // Immediate pass if already satisfied
    const immediate = decide(process, { state: "approved" }, BASE_NOW);
    expect(immediate.kind).toBe("action");

    // Polling every minute until refreshed fields satisfy condition
    const d0 = decide(process, { state: "pending" }, BASE_NOW);
    expect(d0.kind).toBe("wait");
    if (d0.kind !== "wait") return;
    expect(d0.at).toBe(BASE_NOW + 60_000);

    const d1 = decide(process, { state: "pending" }, BASE_NOW + 60_000, roundTrip(d0.checkpoint));
    expect(d1.kind).toBe("wait");
    if (d1.kind !== "wait") return;
    expect(d1.at).toBe(BASE_NOW + 120_000);

    const d2 = decide(process, { state: "approved" }, BASE_NOW + 120_000, roundTrip(d1.checkpoint));
    expect(d2.kind).toBe("action");
    if (d2.kind !== "action") return;
    expect(d2.effect).toEqual({ action: "sendMessage", values: { text: "Approved!" } });

    // Timeout at absolute deadline when still false
    const d2False = decide(
      process,
      { state: "pending" },
      BASE_NOW + 120_000,
      roundTrip(d1.checkpoint),
    );
    expect(d2False.kind).toBe("wait");
    if (d2False.kind !== "wait") return;
    expect(d2False.at).toBe(BASE_NOW + 180_000);

    expect(
      decide(process, { state: "pending" }, BASE_NOW + 180_000, roundTrip(d2False.checkpoint)),
    ).toEqual({ kind: "expired" });

    // Strictly past absolute deadline times out even if condition later flipped true
    expect(
      decide(process, { state: "approved" }, BASE_NOW + 180_001, roundTrip(d2False.checkpoint)),
    ).toEqual({ kind: "expired" });
  });

  it("enforces transitions on updateRecord state changes while permitting title-only updates", () => {
    const process = makeProcess({
      transitions: [
        { from: "draft", to: "review" },
        {
          from: "review",
          to: "approved",
          when: { calculation: "atMost", values: [{ field: "amount" }, 5000] },
        },
      ],
      steps: [
        {
          action: "updateRecord",
          with: { key: { field: "key" }, rev: { field: "rev" }, title: "Renamed" },
        },
        {
          action: "updateRecord",
          with: {
            key: { field: "key" },
            rev: { calculation: "add", values: [{ field: "rev" }, 1] },
            state: { variable: "targetState" },
          },
        },
      ],
    });

    // Title-only update passes regardless of transitions
    const d1 = decide(process, { key: "rec-1", rev: 1, state: "draft", amount: 1000 }, BASE_NOW);
    expect(d1.kind).toBe("action");
    if (d1.kind !== "action") return;

    // Allowed transition draft -> review
    const allowed = decide(
      process,
      { key: "rec-1", rev: 1, state: "draft", amount: 1000 },
      BASE_NOW + 1000,
      { ...roundTrip(d1.checkpoint), variables: { targetState: "review" } },
    );
    expect(allowed.kind).toBe("action");

    // Disallowed jump draft -> approved
    expect(() =>
      decide(process, { key: "rec-1", rev: 1, state: "draft", amount: 1000 }, BASE_NOW + 1000, {
        ...roundTrip(d1.checkpoint),
        variables: { targetState: "approved" },
      }),
    ).toThrow(/transition is not allowed/i);

    // Conditional transition review -> approved blocked when amount > 5000
    expect(() =>
      decide(process, { key: "rec-1", rev: 2, state: "review", amount: 9000 }, BASE_NOW + 1000, {
        ...roundTrip(d1.checkpoint),
        variables: { targetState: "approved" },
      }),
    ).toThrow(/transition is not allowed/i);

    // Conditional transition review -> approved allowed when amount <= 5000
    const condAllowed = decide(
      process,
      { key: "rec-1", rev: 2, state: "review", amount: 5000 },
      BASE_NOW + 1000,
      { ...roundTrip(d1.checkpoint), variables: { targetState: "approved" } },
    );
    expect(condAllowed.kind).toBe("action");

    // Empty transitions list blocks all state updates while allowing title updates
    const locked = makeProcess({
      transitions: [],
      steps: [
        { action: "updateRecord", with: { key: "rec-1", rev: 1, title: "Still ok" } },
        { action: "updateRecord", with: { key: "rec-1", rev: 1, state: "closed" } },
      ],
    });
    const lockedFirst = decide(locked, { key: "rec-1", rev: 1, state: "open" }, BASE_NOW);
    expect(lockedFirst.kind).toBe("action");
    if (lockedFirst.kind !== "action") return;
    expect(() =>
      decide(
        locked,
        { key: "rec-1", rev: 1, state: "open" },
        BASE_NOW + 1000,
        roundTrip(lockedFirst.checkpoint),
      ),
    ).toThrow(/transition is not allowed/i);
  });

  it("resumes nested loops across actions and tracks step budgets across resumes", () => {
    const nestedActions = makeProcess({
      steps: [
        {
          forEach: ["A", "B"],
          as: "group",
          steps: [
            {
              forEach: [1, 2],
              as: "num",
              steps: [
                {
                  action: "createTask",
                  with: {
                    title: {
                      calculation: "join",
                      values: [{ variable: "group" }, "-", { variable: "num" }],
                    },
                  },
                },
              ],
            },
          ],
        },
      ],
    });

    const titles: Value[] = [];
    let current = decide(nestedActions, {}, BASE_NOW);
    while (current.kind === "action") {
      titles.push(current.effect.values.title ?? null);
      current = decide(nestedActions, {}, BASE_NOW + 1000, roundTrip(current.checkpoint));
    }
    expect(titles).toEqual(["A-1", "A-2", "B-1", "B-2"]);
    expect(current.kind).toBe("done");

    // Step budget accumulates across action resumes
    const heavySteps: Step[] = [];
    for (let i = 0; i < 180; i += 1) {
      heavySteps.push({ remember: "x", value: i });
    }
    heavySteps.push({ action: "sendMessage", with: { text: "checkpoint" } });
    for (let i = 0; i < 180; i += 1) {
      heavySteps.push({ remember: "x", value: i });
    }
    heavySteps.push({ action: "sendMessage", with: { text: "checkpoint-2" } });
    for (let i = 0; i < 180; i += 1) {
      heavySteps.push({ remember: "x", value: i });
    }
    const heavy = makeProcess({ steps: heavySteps });

    const r1 = decide(heavy, {}, BASE_NOW);
    expect(r1.kind).toBe("action");
    if (r1.kind !== "action") return;
    const r2 = decide(heavy, {}, BASE_NOW + 1000, roundTrip(r1.checkpoint));
    expect(r2.kind).toBe("action");
    if (r2.kind !== "action") return;
    expect(() => decide(heavy, {}, BASE_NOW + 2000, roundTrip(r2.checkpoint))).toThrow(
      /step limit/i,
    );
  });

  it("enforces resource budgets across loops, recursion, string growth, and resumes", () => {
    // Routine recursion limit
    const recursive = makeProcess({
      routines: { loop: [{ follow: "loop" }] },
      steps: [{ follow: "loop" }],
    });
    expect(() => decide(recursive, {}, BASE_NOW)).toThrow(/depth limit/i);

    const unknownRoutine = makeProcess({ steps: [{ follow: "missing" }] });
    expect(() => decide(unknownRoutine, {}, BASE_NOW)).toThrow(/unknown routine/i);

    // Loop item count limit
    const tooManyItems = makeProcess({
      steps: [
        {
          forEach: Array.from({ length: PROCESS_LIMITS.maxLoopItems + 1 }, (_, i) => i),
          as: "n",
          steps: [],
        },
      ],
    });
    expect(() => decide(tooManyItems, {}, BASE_NOW)).toThrow(/loop item limit/i);

    // Nested loop iteration limit
    const nestedLoop = makeProcess({
      steps: [
        {
          forEach: Array.from({ length: 20 }, (_, i) => i),
          as: "outer",
          steps: [
            {
              forEach: Array.from({ length: 20 }, (_, i) => i),
              as: "inner",
              steps: [],
            },
          ],
        },
      ],
    });
    expect(() => decide(nestedLoop, {}, BASE_NOW)).toThrow(/loop iteration limit/i);

    // String doubling bomb inside a loop
    const stringBomb = makeProcess({
      steps: [
        { remember: "s", value: "0123456789" },
        {
          forEach: Array.from({ length: 20 }, (_, i) => i),
          as: "i",
          steps: [
            {
              remember: "s",
              value: { calculation: "join", values: [{ variable: "s" }, { variable: "s" }] },
            },
          ],
        },
      ],
    });
    expect(() => decide(stringBomb, {}, BASE_NOW)).toThrow(/string length limit/i);

    // Action budget persists across resumes
    const manyActions = makeProcess({
      steps: [
        {
          forEach: Array.from({ length: PROCESS_LIMITS.maxActions + 1 }, (_, i) => i),
          as: "i",
          steps: [{ action: "sendMessage", with: { text: "ping" } }],
        },
      ],
    });

    let checkpoint: Checkpoint | undefined;
    for (let i = 0; i < PROCESS_LIMITS.maxActions; i += 1) {
      const d = decide(manyActions, {}, BASE_NOW + i * 1000, checkpoint);
      expect(d.kind).toBe("action");
      if (d.kind !== "action") return;
      checkpoint = roundTrip(d.checkpoint);
    }
    expect(() =>
      decide(manyActions, {}, BASE_NOW + (PROCESS_LIMITS.maxActions + 1) * 1000, checkpoint),
    ).toThrow(/action limit/i);
  });

  it("rejects invalid inputs, wait bounds, and corrupted checkpoints safely", () => {
    const simple = makeProcess({
      steps: [{ action: "sendMessage", with: { text: "ok" } }],
    });

    expect(() => decide(simple, {}, Number.NaN)).toThrow(/finite number/i);
    expect(() => decide(makeProcess({ steps: [{ waitMinutes: -1 }] }), {}, BASE_NOW)).toThrow(
      /non-negative/i,
    );
    expect(() =>
      decide(
        makeProcess({ steps: [{ waitMinutes: PROCESS_LIMITS.maxWaitMinutes + 1 }] }),
        {},
        BASE_NOW,
      ),
    ).toThrow(/wait duration limit/i);
    expect(() =>
      decide(makeProcess({ steps: [{ waitUntil: false, timeoutMinutes: 0 }] }), {}, BASE_NOW),
    ).toThrow(/positive finite number/i);
    expect(() =>
      decide(
        makeProcess({
          steps: [
            {
              waitUntil: false,
              timeoutMinutes: PROCESS_LIMITS.maxWaitUntilTimeoutMinutes + 1,
            },
          ],
        }),
        {},
        BASE_NOW,
      ),
    ).toThrow(/wait timeout limit/i);

    // Corrupted checkpoint rejected
    const d1 = decide(simple, {}, BASE_NOW);
    expect(d1.kind).toBe("action");
    if (d1.kind !== "action") return;
    const tampered: Checkpoint = {
      ...d1.checkpoint,
      budget: { ...d1.checkpoint.budget, steps: -1 },
    };
    expect(() => decide(simple, {}, BASE_NOW + 1000, tampered)).toThrow(/checkpoint/i);

    // Forbidden variable name rejected
    const badVar = makeProcess({
      steps: [{ remember: "__proto__", value: "bad" }],
    });
    expect(() => decide(badVar, {}, BASE_NOW)).toThrow(/invalid/i);
  });
});
