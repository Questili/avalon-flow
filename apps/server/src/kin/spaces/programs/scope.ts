import { KinChatError, type KinOrgId, type KinPersonId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { sectionOnFor } from "../../shell/KinShell.ts";
import { describe, escape } from "./describe.ts";
import type { Process, Term } from "./model.ts";
import { workflowRecord } from "./recordAccess.ts";

// Only a required equality narrows the audience. A reference inside an alternative,
// negation, prior value or later step cannot establish a single-client workflow.
function requiredClient(term: Term | undefined): string | undefined {
  if (!term || typeof term !== "object" || !("calculation" in term)) return;
  if (term.calculation === "all") {
    for (const value of term.values) {
      const client = requiredClient(value);
      if (client !== undefined) return client;
    }
  }
  return clientEquality(term);
}

function clientEquality(term: Term | undefined): string | undefined {
  if (!term || typeof term !== "object" || !("calculation" in term) || term.calculation !== "equal")
    return;
  const [a, b] = term.values;
  const field = typeof a === "string" ? b : a;
  const value = typeof a === "string" ? a : b;
  if (
    field &&
    typeof field === "object" &&
    "field" in field &&
    field.field === "client" &&
    typeof value === "string"
  )
    return value;
}

export function workflowClient(process: Process) {
  const { start } = process;
  if (!("list" in start)) return;
  if (start.field === "client" && typeof start.becomes === "string") return start.becomes;
  return requiredClient(process.condition);
}

export const availableClient = Effect.fn("SpaceProcesses.availableClient")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  key: string,
) {
  if (!key || !(yield* sectionOnFor(orgId, "clients"))) return null;
  return yield* workflowRecord(orgId, personId, { clientKey: key });
});

export const workflowSummary = Effect.fn("SpaceProcesses.workflowSummary")(function* (
  person: { orgId: KinOrgId; personId: KinPersonId },
  process: Process,
  mode: "check" | "display",
) {
  const { start } = process;
  if (!("list" in start)) return describe(process);
  const subject =
    start.list === "work"
      ? "shared tasks"
      : start.list === "projects"
        ? "shared projects"
        : "shared entries";
  const key = workflowClient(process);
  if (key === undefined)
    return `Checks eligible ${subject} across clients, including those outside this view. Page filters do not apply.\n${describe(process)}`;
  const client = yield* availableClient(person.orgId, person.personId, key);
  if (!client) {
    const message =
      "This client is unavailable. Choose a current client before turning on this workflow.";
    if (mode === "check") return yield* new KinChatError({ reason: "not_allowed", message });
    return message;
  }
  const { condition, ...rest } = process;
  const body = describe(clientEquality(condition) === key ? rest : process);
  return `Only ${subject} linked to "${escape(client.title, '"')}" (${escape(key, ")")}), including those outside this view.\n${body}`;
});
