import { KinChatError, type KinOrgId, type KinPersonId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { isOwnerLevelSql } from "../../people/KinAccess.ts";
import { sectionOnFor } from "../../shell/KinShell.ts";
import { KIN_OWNER_LEVEL } from "../../work/teamView.ts";
import { isSpaceRegister, resolveCustomRegister } from "../customRegisterSource.ts";
import { describe, escape } from "./describe.ts";
import { namedAssignees } from "./assignee.ts";
import { clientEquality, visitProcess, type Process, type Term } from "./model.ts";
import { workflowRecord } from "./recordAccess.ts";
import { workflowWords } from "./words.ts";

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

/**
 * The list a date start watches when only owner-level people see it, else null. A list shared
 * after `approvedAt` still counts: the workflow keeps the audience it was turned on with.
 */
const privateStartList = Effect.fn("SpaceProcesses.privateStartList")(function* (
  orgId: KinOrgId,
  process: Process,
  approvedAt?: number,
) {
  const { start } = process;
  if (start.when !== "date" || !isSpaceRegister(start.list)) return null;
  const team = yield* resolveCustomRegister(orgId, KIN_OWNER_LEVEL, start.list);
  if (team !== null)
    return approvedAt !== undefined && (team.teamSince ?? 0) > approvedAt ? team : null;
  return yield* resolveCustomRegister(orgId, KIN_OWNER_LEVEL, start.list, "owners");
});

/** Who outside the owner level a workflow names for its tasks, by today's name. */
const teammatesNamed = Effect.fn("SpaceProcesses.teammatesNamed")(function* (
  orgId: KinOrgId,
  process: Process,
) {
  const ids = new Set<string>();
  visitProcess(process, {
    onTerm: () => {},
    onStep: (step) => {
      if (
        "action" in step &&
        step.action === "createTask" &&
        typeof step.with.assignee === "string"
      )
        ids.add(step.with.assignee);
    },
  });
  if (!ids.size) return [];
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ name: string }>`SELECT display_name AS name FROM kin_people p
    WHERE org_id = ${orgId} AND person_id IN ${sql.in([...ids])} AND removed_at IS NULL
      AND NOT ${sql.literal(isOwnerLevelSql("p"))} ORDER BY display_name`;
  return rows.map((row) => `"${escape(row.name, '"')}"`);
});

const listed = (items: readonly string[]) =>
  items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

export const workflowSummary = Effect.fn("SpaceProcesses.workflowSummary")(function* (
  person: { orgId: KinOrgId; personId: KinPersonId },
  saved: Process,
  mode: "check" | "display",
  /** When an active workflow was turned on; omitted for what turning it on would do now. */
  approvedAt?: number,
) {
  const process = yield* namedAssignees(person.orgId, saved);
  const words = yield* workflowWords(person.orgId, process);
  const { start } = process;
  if (!("list" in start)) return describe(process, words);
  const hidden = yield* privateStartList(person.orgId, saved, approvedAt);
  let lead = "";
  if (hidden !== null) {
    const named = yield* teammatesNamed(person.orgId, saved);
    lead = `It watches a private list: only owners and co-owners see this workflow, and each task it makes is marked Only me.\n`;
    // A task for someone else takes a plain title and notes (`validate.ts`), so this is all of it.
    if (named.length > 0)
      lead += `${listed(named)} will see only the tasks given to them: the plain title and notes written here, and nothing from the list.\n`;
  }
  const subject =
    hidden !== null
      ? "private entries"
      : start.list === "deals"
        ? "non-private deals"
        : start.list === "work"
          ? "shared tasks"
          : start.list === "projects"
            ? "shared projects"
            : "shared entries";
  const key = workflowClient(process);
  if (key === undefined)
    return `${lead}Checks eligible ${subject} across clients, including those outside this view. Page filters do not apply.\n${describe(process, words, hidden !== null)}`;
  const client = yield* availableClient(person.orgId, person.personId, key);
  if (!client) {
    const message =
      "This client is unavailable. Choose a current client before turning on this workflow.";
    if (mode === "check") return yield* new KinChatError({ reason: "not_allowed", message });
    return message;
  }
  const { condition, ...rest } = process;
  const body = describe(clientEquality(condition) === key ? rest : process, words, hidden !== null);
  return `${lead}Only ${subject} linked to "${escape(client.title, '"')}" (${escape(key, ")")}), including those outside this view.\n${body}`;
});
