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

/** The list a date start watches when only owner-level people see it, else null. */
const privateStartList = Effect.fn("SpaceProcesses.privateStartList")(function* (
  orgId: KinOrgId,
  process: Process,
) {
  const { start } = process;
  if (start.when !== "date" || !isSpaceRegister(start.list)) return null;
  if ((yield* resolveCustomRegister(orgId, KIN_OWNER_LEVEL, start.list)) !== null) return null;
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

/**
 * The summary, and whether the tasks it makes are Only me: its list is private now, or it is an
 * active date workflow `kept` that way when it was turned on, though its list was shared since.
 * Both come from one read of the list, so a share landing meanwhile cannot split them.
 */
const summarize = Effect.fn("SpaceProcesses.summarize")(function* (
  person: { orgId: KinOrgId; personId: KinPersonId },
  saved: Process,
  mode: "check" | "display",
  kept: boolean,
) {
  const process = yield* namedAssignees(person.orgId, saved);
  const words = yield* workflowWords(person.orgId, process);
  const { start } = process;
  if (!("list" in start)) return { summary: describe(process, words), onlyMe: false };
  const hidden = yield* privateStartList(person.orgId, saved);
  const onlyMe = hidden !== null || (kept && start.when === "date");
  let lead = "";
  if (onlyMe) {
    const named = yield* teammatesNamed(person.orgId, saved);
    lead =
      hidden !== null
        ? `It watches a private list: only owners and co-owners see this workflow, and each task it makes is marked Only me.\n`
        : `Each task it makes is marked Only me, as when it was turned on.\n`;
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
    return {
      summary: `${lead}Checks eligible ${subject} across clients, including those outside this view. Page filters do not apply.\n${describe(process, words, onlyMe)}`,
      onlyMe,
    };
  const client = yield* availableClient(person.orgId, person.personId, key);
  if (!client) {
    const message =
      "This client is unavailable. Choose a current client before turning on this workflow.";
    if (mode === "check") return yield* new KinChatError({ reason: "not_allowed", message });
    return { summary: message, onlyMe };
  }
  const { condition, ...rest } = process;
  const body = describe(clientEquality(condition) === key ? rest : process, words, onlyMe);
  return {
    summary: `${lead}Only ${subject} linked to "${escape(client.title, '"')}" (${escape(key, ")")}), including those outside this view.\n${body}`,
    onlyMe,
  };
});

export const workflowSummary = (
  person: { orgId: KinOrgId; personId: KinPersonId },
  saved: Process,
  mode: "check" | "display",
) => summarize(person, saved, mode, false).pipe(Effect.map((card) => card.summary));

/** A card's summary and Only me, for a workflow `kept` Only me when it was turned on. */
export const workflowCard = (
  person: { orgId: KinOrgId; personId: KinPersonId },
  saved: Process,
  kept: boolean,
) => summarize(person, saved, "display", kept);
