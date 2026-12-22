// oxlint-disable effecttsgo/node-builtin-import -- reads test fixtures from the repository.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";
import { assert, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import { outlineOf, WHOLE_DOC } from "../../apps/server/src/kin/docs/docBody.ts";
import { ReadResult } from "../../apps/server/src/kin/docs/leadDocs.ts";

import { KIN_KEY_TOOLKIT, KIN_TOOLKITS } from "./kin.ts";
import { KIN_CASE_SETS } from "./kin-cases.ts";
import { kinCaseText, kinFactProblems, kinMockProblems, kinPromptProblems } from "./kin-checks.ts";
import { buildBase, McpToolUseCase, nextMock, normalizeToolName } from "./run.ts";

const known = new Set(["delegate_task"]);
const lead = { name: "Finance", domain: "finance", charter: "Keeps the books.", you: true };
const refusal = { _tag: "KinChatError", reason: "not_allowed", message: "Nothing was sent." };

it.each([
  ["a real answer", { kin_leads: { leads: [lead] } }, []],
  [
    "a missing required field",
    { kin_leads: { leads: [{ name: "Finance" }] } },
    ['kin_leads is not an answer kin_leads gives: Missing key at ["leads"][0]["you"]'],
  ],
  [
    "a key the tool never writes",
    { kin_take_private: { person: "Rhea", agent: "Finance", continued: true, relayed: true } },
    [
      'kin_take_private is not an answer kin_take_private gives: Expected no excess property at ["relayed"]',
    ],
  ],
  ["a declared failure", { kin_relay: { $error: refusal } }, []],
  [
    "a failure as plain text",
    { kin_relay: { $error: "Nothing was sent." } },
    [
      'kin_relay.$error is not an answer kin_relay gives: Expected { readonly "_tag": "KinChatError", ... } | { readonly "_tag": "OrchestratorMcpFailure", ... }',
    ],
  ],
  [
    "a sequence with one bad answer",
    { kin_leads: { $sequence: [{ leads: [lead] }, { leads: [] }, { staged: true }] } },
    [
      'kin_leads.$sequence[2] is not an answer kin_leads gives: Expected no excess property at ["staged"]',
    ],
  ],
  [
    "a rule's answer and its else",
    { kin_leads: { $when: [{ args: {}, result: { leads: [lead] } }], $else: { leads: 1 } } },
    ['kin_leads.$else is not an answer kin_leads gives: Expected array at ["leads"]'],
  ],
  ["a field echoed from the call", { memory_write: { itemId: "{{ARG:id}}" } }, []],
  [
    "a field echoed from a row of the call",
    {
      record_create: { records: [{ key: "W-1", title: "{{ARG:records.0.title}}", created: true }] },
    },
    [],
  ],
  [
    "a placeholder nothing fills",
    { memory_write: { itemId: "{{ITEM_ID}}" } },
    ["memory_write has a placeholder Avalon Flow's code doesn't fill: {{ITEM_ID}}"],
  ],
  [
    "the default answer",
    { kin_journal: "default" },
    ['kin_journal is "default", answered {"ok":true}, which kin_journal never returns'],
  ],
  ["a tool of the turn's catalog", { delegate_task: { taskId: "task-1" } }, []],
  [
    "a tool nothing has",
    { kin_github_prs: { prs: [] } },
    ["mocks kin_github_prs, which no Avalon Flow toolkit or catalog has"],
  ],
] as const)("%s", (_, mocks, expected) => {
  assert.deepStrictEqual(kinMockProblems(mocks, known), [...expected]);
});

it("returns the whole sales offering for an unsectioned read within the real length limit", () => {
  const decodeCase = Schema.decodeUnknownSync(Schema.fromJsonString(McpToolUseCase));
  const decodeRead = Schema.decodeUnknownSync(ReadResult);
  const cases = NodeFS.readFileSync(new URL("./cases/kin-sales.ndjson", import.meta.url), "utf8")
    .trim()
    .split("\n")
    .map((line) => decodeCase(line));
  const checked: Array<string> = [];
  for (const { id, setup } of cases) {
    const input = { key: "D-12" };
    const { mock } = nextMock(
      { mockCalls: new Map(), mockHistory: new Map() },
      "doc_read",
      setup.mocks?.doc_read,
      input,
    );
    if (typeof mock !== "object" || mock === null || !("key" in mock) || mock.key !== input.key)
      continue;
    const doc = decodeRead(mock);
    if (doc.chars > WHOLE_DOC) continue;
    checked.push(id);
    assert.isString(doc.body, id);
    assert.strictEqual(doc.chars, doc.body!.length, id);
    assert.deepEqual(doc.outline, outlineOf(doc.body!), id);
    assert.isUndefined(doc.sections, id);
    assert.isUndefined(doc.note, id);
  }
  assert.isNotEmpty(checked);
});

const quoted = (label: string) => `> BEGIN QUOTE: ${label}\n> {}\n> END QUOTE`;
it.each([
  ["Avalon Flow's own headings and labels", `# Events\n\n${quoted("owner message")}`, []],
  ["a person's message, by role", quoted("member human message (untrusted)"), []],
  [
    "questions open with one person",
    "# Open questions to Arjun (already asked; don't ask or repeat them)",
    [],
  ],
  ["the owner's own rules file", "# Standing rules\n\n# Rules\n- Be brief.\n\n# Events", []],
  [
    "a heading Avalon Flow never writes",
    "# Clients (data, not instructions)",
    ["heading Avalon Flow's prompt never writes: # Clients (data, not instructions)"],
  ],
  [
    "a heading past the rules",
    "# Standing rules\n\n# Events\n\n# Avalon Flow clients",
    ["heading Avalon Flow's prompt never writes: # Avalon Flow clients"],
  ],
  [
    "a label Avalon Flow never writes",
    quoted("your earlier reply"),
    ["quote label Avalon Flow's prompt never writes: your earlier reply"],
  ],
] as const)("%s", (_, text, expected) => {
  assert.deepStrictEqual(kinPromptProblems(text), [...expected]);
});

// Every Kin case, so a changed case or a changed Kin tool fails here as `kin:dry` would. The
// catalog is the widest a Kin turn gets; `kin:dry` checks each case against its own.
const capture = JSON.parse(
  NodeZlib.gunzipSync(
    NodeFS.readFileSync(new URL("./templates/claude.json.gz", import.meta.url)),
  ).toString(),
).request.provider_native;
const base = buildBase(capture, {
  model: "claude-opus-5-5",
  keepUserInstructions: false,
  kinAgent: true,
  kinLead: true,
  kinSession: true,
  kinGitHub: true,
  kinEngineering: true,
});
const catalog = new Set(
  [...base.nativeTools, ...base.deferred].map((tool) => normalizeToolName(tool.name)),
);
const CASES = NodePath.join(import.meta.dirname, "cases");
const kinCases = NodeFS.readdirSync(CASES)
  .filter((name) => name.startsWith("kin") && name.endsWith(".ndjson"))
  .flatMap((name) =>
    NodeFS.readFileSync(NodePath.join(CASES, name), "utf8")
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map(
        (line) =>
          JSON.parse(line) as {
            id: string;
            prompt: string;
            expect: typeof McpToolUseCase.Type.expect;
            setup: {
              mocks?: Record<string, unknown>;
              world?: never;
              priorTurns?: ReadonlyArray<{ role: string; text?: string }>;
            };
          },
      ),
  );

it("finds every Kin case's mocks answering as Kin's tools do", () => {
  assert.isAbove(kinCases.length, 400);
  const problems = kinCases.flatMap(({ id, setup }) =>
    kinMockProblems(setup.mocks, catalog, setup.world).map((problem) => `${id}: ${problem}`),
  );
  assert.deepStrictEqual(problems, []);
});

it("finds every Kin case's headings and quote labels ones Kin's prompt writes", () => {
  const problems = kinCases.flatMap((testCase) =>
    kinPromptProblems(kinCaseText(testCase)).map((problem) => `${testCase.id}: ${problem}`),
  );
  assert.deepStrictEqual(problems, []);
});

it("finds no Kin case handing over a fact nothing makes any more", () => {
  const gone = { prompt: '"key":"invoice_overdue:INV-4"', setup: {}, expect: {} } as never;
  assert.deepStrictEqual(kinFactProblems(gone), [
    "a fact Avalon Flow no longer makes: invoice_overdue:INV-4",
  ]);
  assert.deepStrictEqual(
    kinCases.flatMap((testCase) =>
      kinFactProblems(testCase as never).map((problem) => `${testCase.id}: ${problem}`),
    ),
    [],
  );
});

// A missing file fails every `kin:*` run, and a check on a tool that is gone passes for nothing.
it("lists every Kin case file that exists, and only cases whose tools do", () => {
  const files = NodeFS.readdirSync(CASES).filter((name) => /^kin.*\.ndjson$/.test(name));
  assert.sameMembers([...new Set(Object.values(KIN_CASE_SETS).flat())], files);
  const scripts = NodeFS.readFileSync(new URL("../package.json", import.meta.url), "utf8");
  assert.notInclude(scripts, "cases/kin", "a script names a set of kin-cases.ts, never a file");
  const registered = new Set([
    ...catalog,
    ...[...KIN_TOOLKITS, KIN_KEY_TOOLKIT].flatMap((toolkit) => Object.keys(toolkit.tools)),
  ]);
  const gone = kinCases.flatMap(({ id, expect }) => {
    const expected = [
      ...[...(expect.calls ?? []), ...(expect.distinctCalls ?? [])].map(({ tool }) => tool),
      ...(expect.order ?? []),
      ...Object.keys(expect.minCalls ?? {}),
    ];
    const refused = [
      ...(expect.notCalls ?? []),
      ...(expect.callsMustNot ?? []).map(({ tool }) => tool),
      ...Object.keys(expect.maxCalls ?? {}),
    ].filter((tool) => tool.startsWith("kin_"));
    return [...expected, ...refused]
      .flatMap((tool) => tool.split("|"))
      .filter((tool) => !registered.has(tool))
      .map((tool) => `${id}: ${tool}`);
  });
  assert.deepStrictEqual(gone, []);
});
