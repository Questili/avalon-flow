import {
  KinChatError,
  kinCharacterSeat,
  type KinOrgId,
  type KinPersonId,
  type KinAgentId,
  type KinSpaceView,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { KIN_SPACE_PRESETS } from "../presets.ts";
import { isOwnerLevelSql, ownerLevel } from "../../people/KinAccess.ts";
import { directKey } from "../../lead/LeadAccess.ts";
import { workflowCard } from "./scope.ts";
import { dependencies, describe, escape } from "./describe.ts";
import { parseProcess } from "./validate.ts";
import { runsOnPrivateList, type Process } from "./model.ts";

export type Person = { orgId: KinOrgId; personId: KinPersonId; space: string };
export type Actor = Person & { agentId: KinAgentId };
export type Saved = {
  process_id: string;
  space_id: string;
  person_id: KinPersonId;
  maker?: string;
  orphaned?: number;
  agent_id: KinAgentId;
  rev: number;
  version: number;
  status: "active" | "draft" | "paused" | "removed";
  body: string;
  next_at: number | null;
  changed_at: number;
  /** Who its tasks are for, as approved when it was turned on: "owners" is Only me. */
  audience?: "owners" | "team" | null;
};
export const invalid = (message: string) => new KinChatError({ reason: "invalid_state", message });
export const refused = new KinChatError({
  reason: "not_allowed",
  message: "This workflow isn’t available here.",
});

export const authorize = Effect.fn("SpaceProcesses.authorize")(function* ({
  orgId,
  personId,
  agentId,
}: Omit<Actor, "space">) {
  if (!(yield* ownerLevel(orgId, personId))) return yield* refused;
  const sql = yield* SqlClient.SqlClient;
  const [live] = yield* sql<{ domain: string }>`SELECT l.domain FROM kin_agents a
    JOIN kin_leads l ON l.org_id=a.org_id AND l.agent_id=a.agent_id
    JOIN kin_chats c ON c.org_id=a.org_id AND c.direct_key=${directKey(personId, agentId)}
    WHERE a.org_id=${orgId} AND a.agent_id=${agentId} AND a.paused_at IS NULL AND a.retired_at IS NULL
      AND EXISTS (SELECT 1 FROM kin_people k WHERE k.org_id=a.org_id AND k.person_id=${personId} AND k.removed_at IS NULL)
      AND c.kind='direct' AND c.archived_at IS NULL
      AND EXISTS (SELECT 1 FROM kin_chat_members m WHERE m.org_id=c.org_id AND m.chat_id=c.chat_id AND m.person_id=${personId} AND m.left_at IS NULL)
      AND EXISTS (SELECT 1 FROM kin_chat_members m WHERE m.org_id=c.org_id AND m.chat_id=c.chat_id AND m.agent_id=${agentId} AND m.left_at IS NULL)`;
  if (!live || kinCharacterSeat(live.domain) !== "chief-of-staff") return yield* refused;
});

export const saved = Effect.fn("SpaceProcesses.saved")(function* (
  { orgId, personId, space }: Person,
  id?: string,
  audience: "maker" | "owners" = "maker",
) {
  const sql = yield* SqlClient.SqlClient;
  const shared =
    audience === "owners" && (space.startsWith("team-") || Object.hasOwn(KIN_SPACE_PRESETS, space));
  return yield* sql<Saved>`SELECT p.*,v.body, maker.display_name AS maker,
      CASE WHEN maker.person_id IS NOT NULL AND maker.removed_at IS NULL
        AND ${sql.literal(isOwnerLevelSql("maker"))} THEN 0 ELSE 1 END AS orphaned
    FROM kin_space_processes p JOIN kin_process_versions v USING(org_id,process_id,version)
    LEFT JOIN kin_people maker ON maker.org_id=p.org_id AND maker.person_id=p.person_id
    WHERE p.org_id=${orgId} AND p.space_id=${space}
    AND ${
      shared
        ? sql`EXISTS (SELECT 1 FROM kin_people viewer
      WHERE viewer.org_id=p.org_id AND viewer.person_id=${personId} AND viewer.removed_at IS NULL
        AND ${sql.literal(isOwnerLevelSql("viewer"))})`
        : sql`p.person_id=${personId}`
    }
    ${id ? sql`AND p.process_id=${id}` : sql`AND p.status!='removed'`} ORDER BY p.process_id`;
});

/** What the Chief can bring back: removed workflows keep their versions and run history. */
export const removedProcesses = Effect.fn("SpaceProcesses.removed")(function* ({
  orgId,
  personId,
  space,
}: Person) {
  const sql = yield* SqlClient.SqlClient;
  const rows =
    yield* sql<Saved>`SELECT p.*,v.body FROM kin_space_processes p JOIN kin_process_versions v
    USING(org_id,process_id,version) WHERE p.org_id=${orgId} AND p.space_id=${space} AND p.person_id=${personId}
    AND p.status='removed' ORDER BY p.changed_at DESC,p.process_id LIMIT 20`;
  return yield* Effect.forEach(rows, (row) =>
    Effect.map(decode(row.body), (def) => ({
      id: row.process_id,
      name: escape(def.name, '"'),
      rev: row.rev,
      version: row.version,
    })),
  );
});

export const checked = (data: unknown) =>
  Effect.try({
    try: () => {
      const def = parseProcess(data);
      if (describe(def).length > 4096)
        throw new Error("Split this workflow into shorter parts before saving.");
      return def;
    },
    catch: (e) => invalid(e instanceof Error ? e.message : "Check the workflow details."),
  });
const json = Schema.fromJsonString(Schema.Unknown);
export const encode = Schema.encodeEffect(json);
export const readJson = Schema.decodeEffect(json);
const readFigures = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Array(Schema.Struct({ label: Schema.String, value: Schema.String })),
  ),
);
export const decode = (text: string) => readJson(text).pipe(Effect.flatMap(checked));

/**
 * The active workflows that read or write `list`, by id and name. When it is only closing to the
 * team, those that can go on with it private (owner-level workflows) are left out.
 */
export const watchingList = Effect.fn("SpaceProcesses.watchingList")(function* (
  orgId: KinOrgId,
  list: string,
  closing = false,
) {
  const sql = yield* SqlClient.SqlClient;
  const ref = "list:" + list;
  // A list may also be a write target inside a branch or routine, not just the trigger.
  const candidates = yield* sql<{
    id: string;
    body: string;
    space: string;
  }>`SELECT p.process_id AS id,v.body,p.space_id AS space
    FROM kin_space_processes p JOIN kin_process_versions v USING(org_id,process_id,version)
    WHERE p.org_id=${orgId} AND p.status='active' AND instr(v.body,${ref})>0
    ORDER BY p.process_id`;
  const watching: Array<Watching> = [];
  for (const row of candidates) {
    const def = yield* decode(row.body);
    if (dependencies(def).includes(ref) && !(closing && runsOnPrivateList(def, ref)))
      watching.push({ id: row.id, name: def.name, space: row.space });
  }
  return watching;
});
type Watching = {
  readonly id: string;
  readonly name: string;
  readonly space: string;
};

/** Pauses the active workflows `watchingList` finds, and returns them. */
export const pauseForList = Effect.fn("SpaceProcesses.pauseForList")(function* (
  orgId: KinOrgId,
  list: string,
  now: number,
  closing = false,
) {
  const sql = yield* SqlClient.SqlClient;
  const watching = yield* watchingList(orgId, list, closing);
  for (const row of watching)
    yield* sql`UPDATE kin_space_processes SET status='paused',rev=rev+1,next_at=NULL,changed_at=${now}
      WHERE org_id=${orgId} AND process_id=${row.id} AND status='active'`;
  return watching;
});

export const hasArchivedList = Effect.fn("SpaceProcesses.hasArchivedList")(function* (
  orgId: KinOrgId,
  def: Process,
) {
  const lists = dependencies(def)
    .filter((key) => key.startsWith("list:"))
    .map((key) => key.slice(5));
  if (!lists.length) return false;
  const sql = yield* SqlClient.SqlClient;
  const [archived] = yield* sql`SELECT 1 FROM kin_registers
    WHERE org_id=${orgId} AND register_id IN ${sql.in(lists)} AND archived_at IS NOT NULL LIMIT 1`;
  return !!archived;
});

export function schedule(def: Process, now: number) {
  return def.start.when === "every" ? now + def.start.minutes * 60_000 : null;
}

type Card = NonNullable<KinSpaceView["processes"]>[number];
/** An active workflow approved as Only me, whatever its list says now. */
const kept = (row: Saved) => row.status === "active" && row.audience === "owners";
type Outcome = {
  run_id: string;
  outcome: string | null;
  status: string;
  question: string | null;
  version: number;
  updated_at: number;
  step: number;
  figures: string | null;
};
export const hasWaitingRuns = Effect.fn("SpaceProcesses.hasWaitingRuns")(function* (
  orgId: KinOrgId,
  id: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [pending] =
    yield* sql`SELECT 1 FROM kin_process_runs WHERE org_id=${orgId} AND process_id=${id}
    AND status IN ('queued','waiting','review') LIMIT 1`;
  return !!pending;
});

export const cards = Effect.fn("SpaceProcesses.cards")(function* (
  person: Person,
  audience: "maker" | "owners" = "maker",
) {
  const { orgId } = person;
  const sql = yield* SqlClient.SqlClient;
  const results: Card[] = [];
  for (const row of yield* saved(person, undefined, audience)) {
    if (row.status === "removed") continue;
    const def = yield* decode(row.body);
    const id = row.process_id;
    const peer = row.person_id !== person.personId;
    // A summary quotes private messages and review questions addressed to the maker.
    const [latest] = peer
      ? []
      : yield* sql<Outcome>`SELECT * FROM kin_process_runs WHERE org_id=${orgId} AND process_id=${id}
      AND version=${row.version} AND status NOT IN ('skipped','queued','executing') ORDER BY updated_at DESC,rowid DESC LIMIT 1`;
    // Like reviews, offer one unresolved step at a time, oldest attempt first.
    const [failed] =
      peer || row.status === "draft"
        ? []
        : yield* sql<
            Pick<Outcome, "run_id" | "step" | "outcome">
          >`SELECT run_id,step,outcome FROM kin_process_runs
      WHERE org_id=${orgId} AND process_id=${id} AND version=${row.version} AND status='failed' ORDER BY updated_at,rowid LIMIT 1`;
    const receipt =
      latest && latest.status !== "review" ? (latest.outcome ?? "Waiting to start") : "";
    const report =
      failed?.outcome && failed.run_id !== latest?.run_id
        ? [receipt, "Earlier failure: " + failed.outcome].filter(Boolean).join(" · ")
        : receipt;
    const [review] =
      peer || row.status !== "active"
        ? []
        : yield* sql<Outcome>`SELECT * FROM kin_process_runs
      WHERE org_id=${orgId} AND process_id=${id} AND version=${row.version} AND status='review' ORDER BY updated_at,rowid LIMIT 1`;
    const pending =
      row.status === "paused" &&
      (!peer || person.space.startsWith("team-")) &&
      (yield* hasWaitingRuns(orgId, id));
    const card = peer ? undefined : yield* workflowCard(person, def, kept(row));
    results.push({
      id,
      name: escape(def.name, '"'),
      rev: row.rev,
      status: row.status,
      ...(peer && row.orphaned && row.status !== "active" ? { canRemoveOther: true as const } : {}),
      ...(peer ? { otherMaker: row.maker ?? row.person_id } : {}),
      ...(card?.onlyMe ? { onlyMe: true as const } : {}),
      summary: card?.summary ?? "",
      manual: !peer && def.start.when === "button",
      ...(!peer && def.start.when === "recordButton" ? { recordList: def.start.list } : {}),
      ...(report ? { latest: report } : {}),
      ...(latest?.figures ? { figures: yield* readFigures(latest.figures) } : {}),
      ...(review?.question
        ? { review: { run: review.run_id + ":" + review.step, question: review.question } }
        : {}),
      ...(failed && row.status === "active" ? { retry: failed.run_id + ":" + failed.step } : {}),
      ...(failed && row.status === "paused" ? { canStopFailed: true as const } : {}),
      ...(row.status === "paused" && (yield* hasArchivedList(orgId, def))
        ? { listArchived: true as const }
        : {}),
      ...(pending ? { pending: true as const } : {}),
    });
  }
  return results;
});
export const details = Effect.fn("SpaceProcesses.details")(function* (actor: Actor, id: string) {
  yield* authorize(actor);
  const [row] = yield* saved(actor, id);
  if (!row || row.agent_id !== actor.agentId) return yield* refused;
  const sql = yield* SqlClient.SqlClient;
  const recent = yield* sql<{
    version: number;
    step: number;
    outcome: string | null;
    status: string;
    at: number;
  }>`SELECT version,step,outcome,status,updated_at AS at FROM kin_process_runs
    WHERE org_id=${actor.orgId} AND process_id=${id} AND status NOT IN ('skipped','queued','executing') ORDER BY updated_at DESC,rowid DESC LIMIT 10`;
  return { version: row.version, definition: yield* decode(row.body), recent };
});
