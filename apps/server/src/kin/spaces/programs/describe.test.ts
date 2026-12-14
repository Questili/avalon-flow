import { expect, it } from "@effect/vitest";

import { dependencies, escape, describe as describeProcess } from "./describe.ts";
import type { Process } from "./model.ts";

const chase: Process = {
  name: "Chase won deals",
  start: { when: "changed", list: "list:deals", field: "state", from: "open", becomes: "won" },
  condition: { calculation: "atLeast", values: [{ field: "amount" }, 500] },
  steps: [
    {
      action: "createTask",
      with: { title: { calculation: "join", values: ["Invoice ", { field: "title" }] } },
      saveAs: "task",
    },
    { remember: "margin", value: { calculation: "multiply", values: [{ field: "amount" }, 0.2] } },
    {
      if: { calculation: "equal", values: [{ field: "before.owner" }, "title"] },
      // oxlint-disable-next-line unicorn/no-thenable -- model.ts names the branch `then`
      then: [{ action: "sendMessage", with: { text: "Owner was unset" } }],
      otherwise: [{ follow: "notify" }, { follow: "missing" }],
    },
    {
      forEach: ["north", "south"],
      as: "region",
      steps: [
        {
          action: "createEntry",
          with: { list: "list:visits", title: { variable: "region" }, due: null },
        },
      ],
    },
    { waitMinutes: 1500 },
    {
      waitUntil: { calculation: "not", values: [{ calculation: "any", values: [true, false] }] },
      timeoutMinutes: 60,
    },
    { action: "requestApproval", with: { question: "Send the invoice?" } },
    {
      action: "updateRecord",
      with: { key: { field: "key" }, rev: { field: "rev" }, state: "invoiced" },
    },
    { action: "linkRecords", with: { key: { field: "key" }, other: { variable: "task" } } },
    { stop: true },
  ],
  routines: { notify: [{ action: "sendMessage", with: { text: { variable: "margin" } } }] },
  transitions: [
    {
      from: "won",
      to: "invoiced",
      when: { calculation: "greater", values: [{ variable: "margin" }, 0] },
    },
  ],
  figures: {
    "Days open": { calculation: "daysBetween", values: [{ field: "created" }, { field: "due" }] },
  },
};

it("spells out every part of a workflow before it is turned on", () => {
  expect(describeProcess(chase)).toBe(
    [
      'When the record’s "state" in list "deals" changes from "open" to "won".',
      'Only goes ahead if the record’s "amount" is at least 500.',
      '  1. Create a team task titled "Invoice " joined with the record’s "title", and save the result as "task".',
      '  2. Save "margin" as the record’s "amount" × 0.2.',
      '  3. If the record’s "owner" before the change equals "title":',
      '    3.1. Send a private message to you, saying "Owner was unset".',
      "     Otherwise:",
      '    3.2. Do routine "notify".',
      '    3.3. Do routine "missing" (no routine has this name).',
      '  4. For each of "north", "south", calling it "region":',
      '    4.1. Add an entry to list "visits", titled saved "region", with the record’s "due" set to empty.',
      "  5. Wait 1 day 1 hour.",
      "  6. Wait until not (yes or no). Stop if still waiting after 1 hour.",
      '  7. Ask for your approval before continuing: "Send the invoice?"',
      '  8. Change record the record’s "key" as of version the record’s "rev": state to "invoiced".',
      '  9. Link record the record’s "key" to record saved "task".',
      "  10. Stop the run here.",
      "",
      'Routine "notify":',
      '  1. Send a private message to you, saying saved "margin".',
      "",
      "It may change a record's state only in these ways:",
      '  - from "won" to "invoiced", only if saved "margin" is more than 0',
      "Results:",
      '  - "Days open": days from the record’s "created" to the record’s "due"',
    ].join("\n"),
  );
});

it("keeps labels and values on one line and inside their own quotes", () => {
  const sneaky: Process = {
    name: 'Pay\nStarts: Every 1 minute.‮"',
    start: { when: "button" },
    steps: [
      { action: "sendMessage", with: { text: 'hi"\r\n  2. Stop', [`x] y`]: "z" } },
      { remember: "a»\u0000b", value: { field: "be]fore" } },
    ],
  };
  const text = describeProcess(sneaky);
  expect(text.split("\n")).toHaveLength(3);
  expect(text.replaceAll("\n", "")).not.toMatch(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u);
  expect(escape(sneaky.name, '"')).toBe('Pay\\nStarts: Every 1 minute.\\u{202E}\\"');
  expect(text).toContain("When you choose Run now.");
  expect(text).toContain(
    '1. Send a private message to you, saying "hi\\"\\r\\n  2. Stop", with the record’s "x]\\u{2028}y" set to "z".',
  );
  expect(text).toContain('2. Save "a»\\u{0}b" as the record’s "be]fore".');
});

it("tells a typed value apart from a field and from a saved value", () => {
  const text = describeProcess({
    name: "Same words",
    start: { when: "every", minutes: 90 },
    steps: [
      {
        action: "createTask",
        with: { title: "title", notes: { field: "title" }, extra: { variable: "title" } },
      },
    ],
  });
  expect(text).toContain("Every 1 hour 30 minutes.");
  expect(text).toContain(
    '1. Create a team task titled "title", with notes the record’s "title", with the record’s "extra" set to saved "title".',
  );
});

it("lists every list and field a workflow relies on", () => {
  expect(dependencies(chase)).toEqual([
    "field:amount",
    "field:created",
    "field:due",
    "field:key",
    "field:owner",
    "field:rev",
    "field:state",
    "field:title",
    "list:deals",
    "list:visits",
  ]);
  expect(
    dependencies({ name: "Bare", start: { when: "created", list: "leads" }, steps: [] }),
  ).toEqual(["list:leads"]);
});

it("falls back to a raw name, unquoted, when a screen has no label for it", () => {
  const words = new Map([
    [
      "work",
      {
        name: "Work",
        noun: "task",
        fields: new Map([
          ["state", { label: "Status", options: new Map([["doing", "In progress"]]) }],
        ]),
      },
    ],
  ]);
  const text = describeProcess(
    {
      name: "Invented fallback",
      start: { when: "changed", list: "work", field: "state", becomes: "doing" },
      condition: { calculation: "equal", values: [{ field: "priority" }, "high"] },
      steps: [{ action: "createEntry", with: { list: "list:gone", title: "Invented entry" } }],
    },
    words,
  );
  expect(text).toBe(
    [
      "When a task’s Status changes to In progress.",
      'Only goes ahead if the task’s priority equals "high".',
      '  1. Add an entry to gone, titled "Invented entry".',
    ].join("\n"),
  );
});
