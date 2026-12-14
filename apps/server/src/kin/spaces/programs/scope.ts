import { KinChatError, type KinOrgId, type KinPersonId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { listDef } from "../../work/registers.ts";
import { sectionOnFor } from "../../shell/KinShell.ts";
import { describe, escape } from "./describe.ts";
import { namedAssignees } from "./assignee.ts";
import { clientEquality, type Process, type Term } from "./model.ts";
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

export function workflowClient(process: Process) {
  const { start } = process;
  if (!("list" in start)) return;
  if ("becomes" in start && start.field === "client" && typeof start.becomes === "string")
    return start.becomes;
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
  saved: Process,
  mode: "check" | "display",
) {
  const process = yield* namedAssignees(person.orgId, saved);
  const { start } = process;
  if (!("list" in start)) return describe(process);
  let labels;
  if (start.when === "date") {
    const list = yield* listDef(person.orgId, start.list.replace(/^list:/, ""));
    if (list && (list.builtIn || (list.team && !list.sensitive && list.archivedAt === null))) {
      const field =
        start.field === "due"
          ? (list.dueLabel ?? "Due")
          : start.field === "date"
            ? (list.dateLabel ?? "Date")
            : list.fields.find(
                (f) => f.key === start.field && f.type === "date" && !f.sensitive && !f.retired,
              )?.label;
      if (field) labels = { list: list.name, field };
    }
  }
  const subject =
    start.list === "deals"
      ? "non-private deals"
      : start.list === "work"
        ? "shared tasks"
        : start.list === "projects"
          ? "shared projects"
          : "shared entries";
  const key = workflowClient(process);
  if (key === undefined)
    return `Checks eligible ${subject} across clients, including those outside this view. Page filters do not apply.\n${describe(process, labels)}`;
  const client = yield* availableClient(person.orgId, person.personId, key);
  if (!client) {
    const message =
      "This client is unavailable. Choose a current client before turning on this workflow.";
    if (mode === "check") return yield* new KinChatError({ reason: "not_allowed", message });
    return message;
  }
  const { condition, ...rest } = process;
  const body = describe(clientEquality(condition) === key ? rest : process, labels);
  return `Only ${subject} linked to "${escape(client.title, '"')}" (${escape(key, ")")}), including those outside this view.\n${body}`;
});
