import { KinChatError, type KinOrgId, type KinPersonId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { sectionOnFor } from "../../shell/KinShell.ts";
import { describe, escape } from "./describe.ts";
import { clientEquality, type Process, type Term } from "./model.ts";
import { workflowRecord } from "./recordAccess.ts";
import { customListsTeamSafe, workflowWords } from "./words.ts";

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
  process: Process,
  mode: "check" | "display",
) {
  const words = yield* workflowWords(person.orgId, process);
  const { start } = process;
  if (!("list" in start)) return describe(process, words);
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
    return `Checks eligible ${subject} across clients, including those outside this view. Page filters do not apply.\n${describe(process, words)}`;
  const client = yield* availableClient(person.orgId, person.personId, key);
  if (!client) {
    const message =
      "This client is unavailable. Choose a current client before turning on this workflow.";
    if (mode === "check") return yield* new KinChatError({ reason: "not_allowed", message });
    return message;
  }
  const { condition, ...rest } = process;
  const body = describe(clientEquality(condition) === key ? rest : process, words);
  return `Only ${subject} linked to "${escape(client.title, '"')}" (${escape(key, ")")}), including those outside this view.\n${body}`;
});

/** Whether another owner may see a peer workflow on a shared Space without leaking held/private scope. */
export const peerWorkflowVisible = Effect.fn("SpaceProcesses.peerWorkflowVisible")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  process: Process,
  active: boolean,
) {
  const clientKey = workflowClient(process);
  if (clientKey !== undefined && !(yield* availableClient(orgId, personId, clientKey))) {
    return false;
  }
  return yield* customListsTeamSafe(orgId, process, active);
});
