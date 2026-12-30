import {
  ProviderSessionId,
  ProviderThreadId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ThreadProjection,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import {
  ProviderAdapterOpenSessionError,
  ProviderAdapterProtocolError,
  ProviderAdapterTurnStartError,
} from "@t3tools/provider-core/server/ProviderAdapter";
import { makeProviderFailure } from "@t3tools/provider-core/server/failure";
import { AcpProcessExitedError, AcpSpawnError } from "effect-acp/errors";
import { CodexAppServerProcessExitedError } from "effect-codex-app-server/errors";
import { expect, it } from "vite-plus/test";

import {
  CLAUDE_PROVIDER,
  CLAUDE_QUERY_ENDED_BEFORE_TURN_DETAIL,
} from "../../orchestration-v2/Adapters/ClaudeAdapter.ts";
import { AvalonConnectionsToolkit } from "../connections/mcp.ts";
import { AvalonDocumentToolkit } from "../gendocs/mcp.ts";
import { AvalonLeadToolkit } from "../lead/mcp/tools.ts";
import { AvalonPulseToolkit } from "../pulse/mcp.ts";
import { AvalonWebPageToolkit } from "../lead/mcp/webPageTool.ts";
import { AvalonBillToolkit } from "../bills/mcp/billTools.ts";
import { AvalonDocsToolkit } from "../docs/mcp/docTools.ts";
import { AvalonCompanyToolkit } from "../lead/mcp/companyTools.ts";
import {
  classifySegment,
  PHASE_LABELS,
  resolveToolItem,
  setupFailure,
  setupFailureIn,
  toolLabel,
  toolNameLabel,
  toolNext,
  uniqueParagraphs,
  withoutAsked,
} from "./classify.ts";

const call = (toolName: string) =>
  toolLabel({
    type: "dynamic_tool",
    toolName: `mcp__avalon__${toolName}`,
  } as OrchestrationV2TurnItem);

it("gives every lead tool a status a person would say, never Avalon's own vocabulary", () => {
  const silent = ["avalon_send", "avalon_skip", "avalon_react", "avalon_journal"];
  const labels: Array<readonly [string, string | null]> = Object.keys(AvalonLeadToolkit.tools).map(
    (name) => [name, call(name)] as const,
  );
  expect(labels.filter(([, label]) => label === null).map(([name]) => name)).toEqual(silent);
  // A tool the table forgot reads as the generic line: add its own words instead.
  expect(labels.filter(([, label]) => label === PHASE_LABELS.tool)).toEqual([]);
  const work = [
    AvalonCompanyToolkit,
    AvalonDocsToolkit,
    AvalonBillToolkit,
    AvalonDocumentToolkit,
    AvalonWebPageToolkit,
    AvalonConnectionsToolkit,
    AvalonPulseToolkit,
  ].flatMap((toolkit) => Object.keys(toolkit.tools).map((name) => [name, call(name)] as const));
  expect(work.filter(([, label]) => label === PHASE_LABELS.tool)).toEqual([]);
  labels.push(...work);
  for (const label of [...labels.map(([, label]) => label ?? ""), ...Object.values(PHASE_LABELS)])
    expect(label).not.toMatch(/memory|tool|level|worker|wake|queue|defer|widget|avalon_|_/i);
  expect(call("avalon_hand_off")).toBe("Passing this on");
  const app = (tool: string) =>
    toolLabel({
      type: "dynamic_tool",
      toolName: "mcp__avalon__avalon_connection_call",
      input: { connection: "google", tool },
    } as OrchestrationV2TurnItem);
  expect([
    app("mail_read_thread"),
    app("mail_send"),
    app("calendar_list_events"),
    app("x"),
  ]).toEqual([
    "Reading mail",
    "Writing an email",
    "Checking the calendar",
    "Using a connected app",
  ]);
  expect(toolLabel({ type: "command_execution", title: "ls" } as OrchestrationV2TurnItem)).toBe(
    "Running a step",
  );
  expect(call("something_new")).toBe(PHASE_LABELS.tool);
});

it("unwraps proxied tool_call items so question cards and presence labels see the real tool", () => {
  const proxied = (name: string, args?: unknown) =>
    ({
      type: "dynamic_tool",
      toolName: "mcp__t3-code__tool_call",
      input: args === undefined ? { name } : { name, arguments: args },
    }) as OrchestrationV2TurnItem;
  expect(toolNext(proxied("avalon_ask", { question: "Which?" }))).toBe("ask");
  expect(toolNext(proxied("avalon_skip"))).toBe("end");
  expect(toolNext(proxied("doc_create", { title: "Plan" }))).toBe("tool");
  expect(toolLabel(proxied("avalon_ask", { question: "Which?" }))).toBe("Writing a question");
  expect(toolLabel(proxied("doc_create", { title: "Plan" }))).toBe("Making a doc");
  expect(
    toolLabel(proxied("avalon_connection_call", { connection: "google", tool: "mail_send" })),
  ).toBe("Writing an email");
  for (const [name, label] of [
    ["files_list", "Reading files"],
    ["files_read", "Reading files"],
    ["avalon_chat_search", "Searching chat"],
    ["delegate_task", "Starting a task"],
  ] as const) {
    expect(toolLabel(proxied(name))).toBe(label);
    expect(toolNameLabel(`mcp__avalon__${name}`)).toBe(label);
  }
  expect(toolNameLabel("Agent")).toBe("Starting a task");
  expect(toolLabel(proxied("something_new"))).toBe(PHASE_LABELS.tool);
  expect(
    toolLabel({
      type: "dynamic_tool",
      toolName: "mcp__t3-code__tool_call",
      input: {},
    } as OrchestrationV2TurnItem),
  ).toBeNull();
  expect(
    toolLabel({
      type: "dynamic_tool",
      toolName: "mcp__t3-code__tool_search",
      input: { query: "doc" },
    } as OrchestrationV2TurnItem),
  ).toBeNull();
  const unwrapped = resolveToolItem(proxied("avalon_github_read", { repo: "acme/app" }));
  expect(unwrapped.type === "dynamic_tool" ? unwrapped.toolName : "").toBe("avalon_github_read");
  expect(unwrapped.type === "dynamic_tool" ? unwrapped.input : undefined).toEqual({
    repo: "acme/app",
  });
});

it("keeps short text before the question card only when a person started the turn", () => {
  const answer = "The inventory is ready. We can ship the first batch today.";
  expect(classifySegment(answer, "ask", true)).toBe("post");
  expect(classifySegment(answer, "ask", false)).toBe("note");
  expect(classifySegment(answer, "tool", true)).toBe("note");
});

it.each([
  "The invoice is paid.\n\nEverything is up to date now.",
  "The invoice is paid.\n\nI'll leave it there for now.",
  "The review is still open.\n\nI'll put Orbit first.",
  "- Pull request #2275 approved\n- CI green",
  "- Search console up 40%",
  "- Open invoices 2\n- Paid invoices 7",
])("keeps an answer whose last line or first bullet only looks like a step (%s)", (body) => {
  expect(classifySegment(body, "tool", true)).toBe("post");
});

it.each([
  "The invoice is paid.\n\nI'll check the refund now.",
  "The invoice is paid.\n\nI'll read the refunds first.",
  "- Check CI\n- Merge",
  "- Check if CI is green",
  "- Fetch PR 2275\n- Read the diff",
  "- Pull the records\n- Compare them",
])("keeps a real step before a tool out of the answer (%s)", (body) => {
  expect(classifySegment(body, "tool", true)).toBe("note");
});

it.each(["silent", "(no reply needed)"])("classifies %s as reply text", (body) => {
  expect(classifySegment(body, "end")).toBe("post");
});

it("leaves blank lines and repeated text inside fenced code intact", () => {
  const code = "```text\nPickup is at noon.\n\nPickup is at noon.\n```";
  expect(
    uniqueParagraphs(`Pickup is at noon.\n\n${code}\n\nPickup is  at noon.\n\nBring the labels.`),
  ).toBe(`Pickup is at noon.\n\n${code}\n\nBring the labels.`);
});

it("scopes paragraph deduplication within headings so later sections with matching bodies survive", () => {
  const report = [
    "## Group A",
    "",
    "No updates.",
    "",
    "No updates.",
    "",
    "## Group B",
    "",
    "No updates.",
  ].join("\n");
  expect(uniqueParagraphs(report)).toBe(
    ["## Group A", "", "No updates.", "", "## Group B", "", "No updates."].join("\n"),
  );

  const nested = [
    "## Group A",
    "",
    "### Status",
    "",
    "All clear.",
    "",
    "## Group B",
    "",
    "### Status",
    "",
    "All clear.",
  ].join("\n");
  expect(uniqueParagraphs(nested)).toBe(nested);

  const nestedBold = [
    "**Group A**",
    "",
    "**Status**",
    "",
    "No updates.",
    "",
    "**Group B**",
    "",
    "**Status**",
    "",
    "No updates.",
  ].join("\n");
  expect(uniqueParagraphs(nestedBold)).toBe(nestedBold);

  const headingBeforeFence = [
    "## Group A",
    "",
    "No updates.",
    "",
    "## Group B",
    "```txt",
    "log line",
    "```",
    "",
    "No updates.",
  ].join("\n");
  expect(uniqueParagraphs(headingBeforeFence)).toBe(headingBeforeFence);
});

it("keeps negated warnings and changed figures or dates when stripping card-question restatements", () => {
  const asked = ["Approve the $2,000 transfer to Acme?"];
  // Pure restatement (including modal "May I" and normalized thousands commas) is still stripped.
  expect(withoutAsked("Should I approve the $2,000 transfer to Acme?", asked)).toBe("");
  expect(withoutAsked("May I approve the $2000 transfer to Acme?", asked)).toBe("");
  // Negated warning MUST NOT be stripped, even when the question also contains negation.
  expect(withoutAsked("Do not approve the $2,000 transfer to Acme.", asked)).toBe(
    "Do not approve the $2,000 transfer to Acme.",
  );
  expect(withoutAsked("Don't approve the $2,000 transfer to Acme.", asked)).toBe(
    "Don't approve the $2,000 transfer to Acme.",
  );
  expect(
    withoutAsked("Do not approve the $2,000 transfer to Acme.", [
      "Approve the $2,000 transfer to Acme without a receipt?",
    ]),
  ).toBe("Do not approve the $2,000 transfer to Acme.");
  expect(
    withoutAsked("Do not approve the $2,000 transfer to Acme.", [
      "Approve the $2,000 transfer to Acme, not Beta?",
    ]),
  ).toBe("Do not approve the $2,000 transfer to Acme.");
  // Changed amount, flipped sign, meridiem, or reversed figure/date order MUST NOT be stripped.
  expect(withoutAsked("Approve the $8,000 transfer to Acme.", asked)).toBe(
    "Approve the $8,000 transfer to Acme.",
  );
  expect(
    withoutAsked("Apply a -15% adjustment to Acme.", ["Apply a 15% adjustment to Acme?"]),
  ).toBe("Apply a -15% adjustment to Acme.");
  expect(
    withoutAsked("Move the call from Tuesday to Monday.", [
      "Move the call from Monday to Tuesday?",
    ]),
  ).toBe("Move the call from Tuesday to Monday.");
  expect(
    withoutAsked("Move $8,000 from account 2 to $2,000.", [
      "Move $2,000 from account 2 to $8,000?",
    ]),
  ).toBe("Move $8,000 from account 2 to $2,000.");
  expect(
    withoutAsked("Move the call with Acme to 3 AM.", ["Move the call with Acme to 3 PM?"]),
  ).toBe("Move the call with Acme to 3 AM.");
  expect(withoutAsked("Send EUR 500 to Acme?", ["Send USD 500 to Acme?"])).toBe(
    "Send EUR 500 to Acme?",
  );
  // Declarative replies and shortened date sequences MUST NOT be dropped against a question card.
  expect(
    withoutAsked("Keep the meeting on Monday.", ["Move the meeting from Monday to Tuesday?"]),
  ).toBe("Keep the meeting on Monday.");
  // Changed date or relative modifier (including month "May") MUST NOT be stripped.
  expect(
    withoutAsked("Schedule the call with Acme for Wednesday.", [
      "Schedule the call with Acme for Tuesday?",
    ]),
  ).toBe("Schedule the call with Acme for Wednesday.");
  expect(
    withoutAsked("Schedule the call with Acme for this Tuesday.", [
      "Schedule the call with Acme for next Tuesday?",
    ]),
  ).toBe("Schedule the call with Acme for this Tuesday.");
  expect(withoutAsked("Approve the transfer on May 15.", ["Approve the transfer on May 14?"])).toBe(
    "Approve the transfer on May 15.",
  );
  expect(withoutAsked("Approve the transfer in May.", ["Approve the transfer in June?"])).toBe(
    "Approve the transfer in May.",
  );
});

it("treats only sign-in, account access and unknown model failures as ones no retry fixes", () => {
  const of = (code: string | null, failureClass = "provider_error" as const) =>
    setupFailure({ class: failureClass, message: "Failed.", code, retryable: null });
  expect(of("authentication_failed")).toBe("signin");
  expect(of("api_error_401")).toBe("signin");
  expect(of("api_error_403")).toBe("access");
  expect(
    setupFailure({ class: "permission_error", message: "No.", code: null, retryable: null }),
  ).toBe("access");
  // QA Q3: a model the provider doesn't know is set up wrong, not a passing failure.
  const said = (code: string, message: string) =>
    setupFailure({ class: "provider_error", message, code, retryable: null });
  expect(said("api_error_400", "API Error: 400 unknown provider for model claude-x")).toBe("model");
  expect(said("api_error_404", 'API Error: 404 {"error":{"message":"model: claude-x"}}')).toBe(
    "model",
  );
  expect(said("api_error_400", "API Error: 400 prompt is too long")).toBeNull();
  expect(said("APIError", "Model fixture/model not found")).toBe("model");
  expect(said("-32602", "Unknown model: fixture/model")).toBe("model");
  expect(said("APIError", "Model fixture/model is not available right now")).toBeNull();
  expect(
    said(
      "",
      "The provider could not start this turn: the provider program exited before the turn started. Retry the turn.",
    ),
  ).toBe("program");
  expect(of("api_error_529")).toBeNull();
  expect(of(null)).toBeNull();
});

it("counts only a sign-in failure that ended the run, not a retry it recovered from", () => {
  const runId = RunId.make("run");
  const error = (status: "failed" | "completed") =>
    ({
      type: "error",
      runId,
      status,
      failure: { class: "provider_error", message: "No.", code: "api_error_401", retryable: null },
    }) as OrchestrationV2TurnItem;
  const projection = (status: "failed" | "completed") =>
    ({ runs: [{ id: runId, ordinal: 1 }], turnItems: [error(status)] }) as unknown as Pick<
      OrchestrationV2ThreadProjection,
      "runs" | "turnItems"
    >;
  expect(setupFailureIn(projection("failed"), runId)).toBe("signin");
  expect(setupFailureIn(projection("completed"), runId)).toBeNull();
});

const startFailure = (driver: ProviderDriverKind, cause: unknown) =>
  new ProviderAdapterTurnStartError({
    driver,
    threadId: ThreadId.make("thread"),
    providerThreadId: ProviderThreadId.make("provider-thread"),
    runId: RunId.make("run"),
    cause,
  });

const openFailure = (driver: string, cause: unknown) =>
  new ProviderAdapterOpenSessionError({
    driver: ProviderDriverKind.make(driver),
    providerSessionId: ProviderSessionId.make("provider-session"),
    cause,
  });

const claudeQueryExited = () =>
  startFailure(
    CLAUDE_PROVIDER,
    new ProviderAdapterProtocolError({
      driver: CLAUDE_PROVIDER,
      detail: CLAUDE_QUERY_ENDED_BEFORE_TURN_DETAIL,
      reason: "process_start_failed",
    }),
  );

it("recognizes a Claude query that exits before the turn attaches", () => {
  const classify = (cause: unknown) =>
    setupFailure(makeProviderFailure({ cause, class: "provider_error" }));
  expect(
    classify(startFailure(CLAUDE_PROVIDER, new Error("Unrelated provider turn error."))),
  ).toBeNull();
  expect(
    setupFailure(
      makeProviderFailure({
        code: "process_exited_nonzero",
        class: "transport_error",
        message: "Claude Code process exited with code 1.",
      }),
    ),
  ).toBeNull();
  expect(classify(claudeQueryExited())).toBe("program");
});

it.each([
  ["Claude pre-attach query exit", claudeQueryExited()],
  ["Codex session exit", openFailure("codex", new CodexAppServerProcessExitedError({ code: 1 }))],
  ["ACP session exit", openFailure("acpRegistry", new AcpProcessExitedError({ code: 1 }))],
  [
    "ACP spawn failure",
    openFailure("acpRegistry", new AcpSpawnError({ cause: new Error("ENOENT") })),
  ],
] as const)("keeps the program notice for %s", (_name, cause) => {
  expect(setupFailure(makeProviderFailure({ cause, class: "provider_error" }))).toBe("program");
});
