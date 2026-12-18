import { chooseWork, WorkControl, workReceipt, workStarted } from "../../lead/workControl.ts";
import { eventSource } from "./validate.ts";
import { eventInputs, validateInputs } from "./source.ts";
import {
  KinChatError,
  KinSpaceId,
  type KinOrgId,
  type KinSpaceShapeInput,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { KinRefreshObserver } from "../../chat/KinRefreshHub.ts";
import { shortHash } from "../../shortHash.ts";
import {
  authorize,
  checked,
  decode,
  encode,
  hasArchivedList,
  invalid,
  refused,
  saved,
  schedule,
  type Actor,
  type Person,
  type Saved,
} from "./store.ts";
import { workflowClient, workflowSummary } from "./scope.ts";
import { dependencies, escape } from "./describe.ts";
import { evaluateBoolean } from "./values.ts";
import { visitProcess, type Process } from "./model.ts";
import { ownerZone } from "../../work/recordRows.ts";
import { runDay } from "./dates.ts";
import { simulate } from "./preview.ts";
import { resolveAssignees } from "./assignee.ts";
import { isOwnerLevelSql } from "../../people/KinAccess.ts";

// Only its maker can turn a workflow on, and changed_at is when it last changed status.
const turnedOn = (orgId: KinOrgId, row: Saved) =>
  row.status !== "active" || !row.maker
    ? Effect.undefined
    : Effect.map(ownerZone(orgId), (zone) =>
        workStarted("turned on", row.maker!, row.changed_at, zone),
      );

const stale = invalid("The workflow changed. Read it again before continuing.");
const edit = Schema.Struct({
  id: Schema.optional(KinSpaceId),
  rev: Schema.optional(Schema.Number.check(Schema.isInt(), Schema.isGreaterThan(0))),
  draft: Schema.optional(Schema.Unknown),
  preview: Schema.optional(Schema.Unknown),
  example: Schema.optional(
    Schema.Record(
      Schema.String,
      Schema.Union([Schema.String, Schema.Boolean, Schema.Number, Schema.Null]),
    ),
  ),
  restore: Schema.optional(Schema.Number.check(Schema.isInt(), Schema.isGreaterThan(0))),
  pause: Schema.optional(Schema.Literal(true)),
  discard: Schema.optional(Schema.Literal(true)),
});
const command = Schema.decodeUnknownOption(WorkControl, { onExcessProperty: "error" });
const edited = Schema.decodeUnknownSync(edit, { onExcessProperty: "error" });
const stepCount = (def: Process) => {
  let count = 0;
  visitProcess(def, { onTerm: () => {}, onStep: () => count++ });
  return count;
};
// A draft replaces the whole workflow; say what the new body left out so it is never silent.
function droppedParts(before: Process, after: Process) {
  const quote = (name: string) => `“${escape(name, "”")}”`;
  const gone = (a: object | undefined, b: object | undefined) =>
    Object.keys(a ?? {}).filter((key) => !Object.hasOwn(b ?? {}, key));
  const fewer = (label: string, was: number, now: number) =>
    now < was ? [`${was - now} of ${was} ${label}`] : [];
  const parts = [
    ...(before.condition !== undefined && after.condition === undefined ? ["the condition"] : []),
    ...gone(before.routines, after.routines).map((name) => "routine " + quote(name)),
    ...gone(before.figures, after.figures).map((name) => "figure " + quote(name)),
    ...fewer("transitions", before.transitions?.length ?? 0, after.transitions?.length ?? 0),
    ...fewer("steps", stepCount(before), stepCount(after)),
  ];
  return parts.length
    ? `Left out of this version: ${parts.join(", ")}. Tell the person, or draft again including them.`
    : undefined;
}
// A preview still passes Operations authorization, but is not an executed draft.
export function onlyPreview(data: unknown) {
  return (
    !!data &&
    typeof data === "object" &&
    Object.hasOwn(data, "preview") &&
    Object.keys(data).every(
      (key) => key === "preview" || key === "example" || key === "id" || key === "rev",
    )
  );
}
// One active Won rule per client. Owner-level people may learn which owner-level person made the
// other rule, never its contents; a maker who is gone stays unnamed.
const wonConflict = Effect.fn("SpaceProcesses.wonConflict")(function* (
  person: Person,
  def: Process,
  othersOnly: boolean,
) {
  if (eventSource(def.start) !== "deals") return;
  const sql = yield* SqlClient.SqlClient;
  const client = workflowClient(def);
  const active = yield* sql<{
    person_id: string;
    body: string;
    maker: string | null;
  }>`SELECT p.person_id, v.body, CASE WHEN m.removed_at IS NULL
      AND ${sql.literal(isOwnerLevelSql("m"))} THEN m.display_name END AS maker
    FROM kin_space_processes p JOIN kin_process_versions v USING(org_id,process_id,version)
    LEFT JOIN kin_people m ON m.org_id=p.org_id AND m.person_id=p.person_id
    WHERE p.org_id=${person.orgId} AND p.status='active' AND p.event='changed' AND p.source='deals'`;
  for (const current of active) {
    const other = yield* decode(current.body);
    if (eventSource(other.start) !== "deals") continue;
    const scope = workflowClient(other);
    if (client && scope && client !== scope) continue;
    if (current.person_id === person.personId) {
      if (othersOnly) continue;
      return `A Won rule is already on. Change “${escape(other.name, "”")}” instead.`;
    }
    if (current.maker)
      return `“${escape(current.maker, "”")}” already has a rule for won deals turned on. Ask them to change it.`;
    if (!othersOnly)
      return "Someone else already has a rule for won deals turned on. Ask them to change it.";
  }
});
const notify = (person: Person) =>
  Effect.flatMap(KinRefreshObserver, (hub) => hub.touch(person.orgId, "shell"));
const pause = Effect.fn("SpaceProcesses.pause")(function* (
  person: Person,
  id: string,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE kin_space_processes SET status='paused',rev=rev+1,next_at=NULL,changed_at=${now} WHERE org_id=${person.orgId} AND process_id=${id}`;
  yield* notify(person);
});
export const propose = Effect.fn("SpaceProcesses.propose")(function* (
  actor: Actor,
  wake: string,
  data: unknown,
) {
  yield* authorize(actor);
  const request = command(data);
  if (request._tag === "Some") {
    const { target, action } = request.value;
    const rows = yield* saved(actor, undefined, "owners");
    const choices = yield* Effect.forEach(rows, (row) =>
      Effect.map(decode(row.body), ({ name }) => ({
        id: row.process_id,
        name,
        by: row.maker,
        row,
      })),
    );
    const { id, name, row } = yield* chooseWork(target, choices);
    if (row.person_id !== actor.personId && action !== "pause") {
      const maker = row.maker ?? "Its maker";
      const pause = row.status === "active" ? "You can pause it" : "";
      return yield* new KinChatError({
        reason: "not_allowed",
        message: row.orphaned
          ? `${maker} is no longer an owner, so nobody can turn on or run “${name}”. ${pause ? pause + ", then remove it" : "You can remove it"} in its Space.`
          : `Only ${maker} can turn on or run “${name}”.${pause ? " " + pause + "." : ""}`,
      });
    }
    if (action === "resume" && row.status !== "paused")
      return yield* invalid("Only a paused workflow can be resumed.");
    yield* control(actor, {
      id,
      rev: row.rev,
      action: action === "resume" ? "activate" : action === "runNow" ? "run" : "pause",
      requestId: shortHash([actor.orgId, actor.personId, wake, id].join("\0"), 32),
    });
    return {
      rev: row.rev + (action === "runNow" ? 0 : 1),
      receipt: workReceipt(
        action,
        name,
        row.person_id === actor.personId ? undefined : row.maker,
        undefined,
        action === "pause" ? yield* turnedOn(actor.orgId, row) : undefined,
      ),
      workflow: { id },
    };
  }
  const input = yield* Effect.try({
    try: () => edited(data),
    catch: () => invalid("Choose one workflow change and include its current revision."),
  });
  const { orgId, personId, agentId, space } = actor;
  const now = yield* Clock.currentTimeMillis;
  const sql = yield* SqlClient.SqlClient;
  if (
    [input.draft, input.preview, input.restore, input.pause, input.discard].filter(
      (v) => v !== undefined,
    ).length !== 1 ||
    (input.example !== undefined && input.preview === undefined)
  )
    return yield* invalid("Choose one workflow change.");
  if (input.preview !== undefined) {
    const def = yield* resolveAssignees(orgId, yield* checked(input.preview));
    yield* validateInputs(orgId, def);
    const conflict = yield* wonConflict(actor, def, true);
    if (conflict) return yield* invalid(conflict);
    const day =
      def.start.when === "date"
        ? runDay(def.start, input.example?.[def.start.field], yield* ownerZone(orgId))
        : undefined;
    if (def.start.when === "date" && input.example && !day)
      return yield* invalid("Include the record’s date in your example.");
    return {
      rev: 0,
      receipt: "Preview only. Nothing saved or sent.",
      workflow: {
        summary: yield* workflowSummary(actor, def, "check"),
        dependencies: dependencies(def),
        ...(day ? { runDay: day } : {}),
        example: yield* simulate(def, input.example ?? {}, now),
      },
    };
  }
  const existing = input.id ? (yield* saved(actor, input.id))[0] : undefined;
  if (input.id && (!existing || existing.agent_id !== agentId)) return yield* refused;
  if (existing?.rev !== input.rev) return yield* stale;
  if (input.pause) {
    if (!existing || existing.status !== "active") return yield* stale;
    yield* control(actor, {
      id: existing.process_id,
      action: "pause",
      rev: existing.rev,
      requestId: wake,
    });
    return {
      rev: existing.rev + 1,
      receipt: workReceipt(
        "pause",
        (yield* decode(existing.body)).name,
        undefined,
        undefined,
        yield* turnedOn(orgId, existing),
      ),
      workflow: { id: existing.process_id },
    };
  }
  if (input.discard) {
    if (!existing || !input.id) return yield* invalid("Include the workflow’s id and rev.");
    // Turning on, pausing and removing bump rev but not version: equal means never turned on.
    const [ran] =
      yield* sql`SELECT 1 FROM kin_process_runs WHERE org_id=${orgId} AND process_id=${existing.process_id} LIMIT 1`;
    if (existing.status !== "draft" || existing.rev !== existing.version || ran)
      return yield* invalid(
        "Only a draft that was never turned on can be discarded. Pause or remove this one in the Space; its history stays.",
      );
    return {
      rev: existing.rev + 1,
      receipt: yield* control(actor, {
        id: input.id,
        rev: existing.rev,
        action: "remove",
        requestId: wake,
      }),
      workflow: { id: existing.process_id },
    };
  }
  if (existing?.status === "active")
    return yield* invalid("Pause this workflow before changing it.");
  const removed = existing?.status === "removed";
  if (removed && input.restore === undefined)
    return yield* invalid("This workflow was removed. Restore a version of it before changing it.");
  let original = input.draft;
  if (input.restore !== undefined) {
    if (!existing) return yield* refused;
    const [old] = yield* sql<{
      body: string;
    }>`SELECT body FROM kin_process_versions WHERE org_id=${orgId} AND process_id=${existing.process_id} AND version=${input.restore}`;
    if (!old) return yield* invalid("That version isn’t available.");
    original = yield* decode(old.body);
  }
  const parsed = yield* checked(original);
  // A restored version keeps its stored people; one who has left gets nothing at run time.
  const def = input.draft === undefined ? parsed : yield* resolveAssignees(orgId, parsed);
  yield* validateInputs(orgId, def);
  if (input.draft !== undefined) {
    const conflict = yield* wonConflict(actor, def, true);
    if (conflict) return yield* invalid(conflict);
  }
  const summary = yield* workflowSummary(actor, def, "check");
  const dropped =
    existing && input.draft !== undefined
      ? droppedParts(yield* decode(existing.body), def)
      : undefined;
  const id =
    existing?.process_id ??
    "flow-" + shortHash([orgId, personId, space, wake, def.name].join("\0"), 24);
  const rev = (existing?.rev ?? 0) + 1;
  const version = (existing?.version ?? 0) + 1;
  const source = "list" in def.start ? def.start.list.replace(/^list:/, "") : null;
  if ((!existing || removed) && (yield* saved(actor)).length >= 8)
    return yield* invalid("This Space already has eight workflows.");
  if (!existing) {
    const inserted = yield* sql`INSERT INTO kin_space_processes
      (org_id,process_id,space_id,person_id,agent_id,rev,version,status,source,event,changed_at)
      VALUES(${orgId},${id},${space},${personId},${agentId},1,1,'draft',${source},${def.start.when},${now})
      ON CONFLICT DO NOTHING RETURNING process_id`;
    if (!inserted.length) return yield* stale;
  } else {
    const [running] =
      yield* sql`SELECT 1 FROM kin_process_runs WHERE org_id=${orgId} AND process_id=${id}
      AND status IN ('queued','waiting','review') LIMIT 1`;
    if (running)
      return yield* invalid(
        "Finish or decline the pending runs first. Pausing does not discard them.",
      );
    yield* sql`UPDATE kin_space_processes SET rev=${rev},version=${version},status='draft',source=${source},
      event=${def.start.when},changed_at=${now} WHERE org_id=${orgId} AND process_id=${id}`;
  }
  yield* sql`INSERT INTO kin_process_versions(org_id,process_id,version,body,created_at) VALUES(${orgId},${id},${version},${yield* encode(def)},${now})`;
  yield* notify(actor);
  const receipt =
    "Draft saved. Only the person who asked can review and turn it on, in the Space's Workflows.";
  const deps = dependencies(def);
  return dropped === undefined
    ? { rev, receipt, workflow: { id, version, summary, dependencies: deps } }
    : { rev, receipt, workflow: { dropped, id, version, summary, dependencies: deps } };
});

const RECEIPT = {
  activate: "Workflow is on.",
  pause: "Workflow paused.",
  run: "Run requested.",
  approve: "Review approved.",
  decline: "Review declined.",
  retry: "Trying that step again.",
  stop: "Pending runs stopped.",
  remove: "Workflow removed. Your Chief can bring it back.",
} as const;

export const control = Effect.fn("SpaceProcesses.control")(function* (
  person: Person,
  input: NonNullable<KinSpaceShapeInput["processAction"]>,
) {
  const { orgId } = person;
  const { id, action, rev } = input;
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* saved(
    person,
    id,
    action === "pause" || action === "remove" ? "owners" : "maker",
  );
  if (!row) return yield* refused;
  if (row.person_id === person.personId) yield* authorize({ ...person, agentId: row.agent_id });
  else if (action !== "pause" && !(action === "remove" && row.orphaned)) return yield* refused;
  if (input.record && action !== "run") return yield* refused;
  if (action === "run" && row.status === "paused")
    return yield* invalid("This workflow is paused.");
  if (action === "run" && row.status === "removed")
    return yield* invalid("This workflow was removed.");
  if (row.rev !== rev || row.status === "removed") return yield* stale;
  const now = yield* Clock.currentTimeMillis;
  const def = yield* decode(row.body);
  if (action === "activate") {
    if (row.status === "active") return yield* stale;
    if (yield* hasArchivedList(orgId, def))
      return yield* invalid("Restore the archived list before turning on this workflow.");
    const { owners } = yield* validateInputs(orgId, def);
    yield* workflowSummary(person, def, "check");
    const conflict = yield* wonConflict(person, def, false);
    if (conflict) return yield* invalid(conflict);
    // The narrower of what the person was shown and what the list allows now: a list shared
    // while the dialog was open doesn't widen a yes to Only me tasks.
    const audience = owners || (input.onlyMe === true && def.start.when === "date");
    yield* sql`UPDATE kin_space_processes SET status='active',rev=rev+1,next_at=${schedule(def, now)},changed_at=${now},
      audience=${audience ? "owners" : "team"} WHERE org_id=${orgId} AND process_id=${id}`;
    yield* notify(person);
    return RECEIPT.activate;
  }
  if (action === "stop" || action === "remove") {
    if (row.status === "active" || (action === "stop" && row.status !== "paused"))
      return yield* stale;
    // Stopped runs stay as history; nothing pending survives to run after a restore.
    const stopped =
      yield* sql`UPDATE kin_process_runs SET status='stopped',question=NULL,checkpoint=NULL,due_at=NULL,
      updated_at=${now},outcome=${action === "stop" ? "Stopped by you" : "Workflow removed"}
      WHERE org_id=${orgId} AND process_id=${id} AND (status IN ('queued','waiting','review') OR (status='failed' AND version=${row.version})) RETURNING run_id`;
    if (action === "stop" && !stopped.length) return yield* stale;
    yield* sql`UPDATE kin_space_processes SET status=${action === "remove" ? "removed" : row.status},
      rev=rev+1,next_at=NULL,changed_at=${now} WHERE org_id=${orgId} AND process_id=${id}`;
    yield* notify(person);
    return row.person_id !== person.personId ? "Workflow removed." : RECEIPT[action];
  }
  if (row.status !== "active") return yield* stale;
  if (action === "pause") {
    yield* pause(person, id, now);
    return RECEIPT.pause;
  }
  if (action === "run") {
    let seq: number | null = null;
    let run = "manual:" + shortHash(input.requestId, 32);
    if (def.start.when === "recordButton" && input.record) {
      const { key, rev } = input.record;
      const [change] = yield* sql<{ seq: number }>`SELECT c.seq FROM kin_records r
        JOIN kin_record_changes c ON c.org_id=r.org_id AND c.record_id=r.record_id AND c.rev=r.rev
        WHERE r.org_id=${orgId} AND r.key=${key} AND r.rev=${rev} ORDER BY c.seq DESC LIMIT 1`;
      // A missing change, a different list and a refused projection must be indistinguishable.
      const fields =
        change &&
        (yield* eventInputs(orgId, person.personId, def, change.seq, "press").pipe(
          Effect.catchTags({ KinChatError: () => Effect.succeed(null) }),
        ));
      if (!change || !fields) return yield* invalid("Open a current record this workflow can use.");
      const { condition } = def;
      if (condition !== undefined) {
        const applies = yield* Effect.try({
          try: () => evaluateBoolean(condition, fields, {}, "Process condition"),
          catch: () => invalid("Check the workflow’s condition."),
        });
        if (!applies) return yield* invalid("This workflow doesn't apply to this record.");
      }
      seq = change.seq;
      run =
        "press:" + shortHash([person.personId, row.version, key, input.requestId].join("\0"), 32);
    } else if (def.start.when !== "button" || input.record) return yield* refused;
    yield* sql`INSERT INTO kin_process_runs(org_id,process_id,version,run_id,event_seq,status,due_at,created_at,updated_at)
      VALUES(${orgId},${id},${row.version},${run},${seq},'queued',${now},${now},${now}) ON CONFLICT DO NOTHING`;
  } else {
    if (!input.run) return yield* refused;
    // The token names one run at one step: a retry repeats exactly the step that failed.
    const where = sql`org_id=${orgId} AND process_id=${id} AND version=${row.version}
      AND run_id||':'||step=${input.run}`;
    const changed =
      action === "retry"
        ? yield* sql`UPDATE kin_process_runs SET status='queued',due_at=${now},updated_at=${now},
          outcome='Trying again' WHERE ${where} AND status='failed' RETURNING run_id`
        : yield* sql`UPDATE kin_process_runs SET status=${action === "approve" ? "queued" : "stopped"},
          checkpoint=CASE WHEN ${action}='approve' THEN checkpoint ELSE NULL END, question=NULL,due_at=${action === "approve" ? now : null},updated_at=${now},
          outcome=${action === "approve" ? "Review approved" : "Review declined"}
          WHERE ${where} AND status='review' RETURNING run_id`;
    if (!changed.length) return yield* stale;
  }
  yield* notify(person);
  return RECEIPT[action];
});
