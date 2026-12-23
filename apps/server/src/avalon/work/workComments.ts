import {
  AvalonChatError,
  AvalonPersonId,
  type AvalonProjectNoteInput,
  AvalonRecordKey,
  AVALON_RECORD_COMMENT_MAX,
  AvalonWorkLinkAddInput,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { OUTSIDE_REFUSAL, outsideToolAllowed } from "../lead/OutsideContent.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { CodingAgentCall } from "./keyCall.ts";
import { AvalonRecords } from "./AvalonRecords.ts";
import { AvalonToolText } from "./leadSchemas.ts";
import { admitted, leadTool, type Lead, viewOf, viewWriter, writerFor } from "./leadWork.ts";
import { type ActingBy, actingAs, addLinkBy, removeLinkBy, viewerOf } from "./ownerWork.ts";
import { projectNoteOf, requestHashOf, writeProjectNote } from "./recordComments.ts";
import { notFound, workFailure } from "./recordRows.ts";
import { mayWriteProject } from "./teamView.ts";

/**
 * The owner level sets a project's one note for every task, or clears it with empty words. Each
 * of its tasks reads it at the top of its Activity, to whoever sees the project.
 */
export const projectNoteBy = Effect.fn("AvalonWorkComments.projectNote")(function* (
  by: ActingBy,
  input: AvalonProjectNoteInput,
) {
  const author = by.writer.actor;
  const sql = yield* SqlClient.SqlClient;
  return yield* Effect.gen(function* () {
    let owners = by.viewers.length > 0;
    for (const viewer of by.viewers)
      owners = owners && (yield* ownerLevel(input.orgId, viewer.person.personId));
    const project = yield* (yield* AvalonRecords).get(input.orgId, input.key);
    // A project's people write its note, and an agent's turn for them: everyone it is for is
    // either on the project or owner level.
    let leads =
      !owners &&
      by.viewers.length > 0 &&
      project !== undefined &&
      (yield* CodingAgentCall) === undefined;
    for (const viewer of by.viewers)
      leads =
        leads &&
        project !== undefined &&
        ((yield* ownerLevel(input.orgId, viewer.person.personId)) ||
          (yield* mayWriteProject(input.orgId, viewer.person.personId, project)));
    if ((!owners && !leads) || author._tag === "system")
      return yield* new AvalonChatError({
        reason: "not_allowed",
        message: "Only an owner or someone on the project can change its note for every task.",
      });
    if (project === undefined || project.registerId !== "projects")
      return yield* notFound(input.key);
    yield* writeProjectNote({
      orgId: input.orgId,
      projectId: project.recordId,
      by: author,
      requestId: input.clientRequestId,
      body: input.body,
      now: yield* Clock.currentTimeMillis,
      ...(by.writer.wakeupId === undefined ? {} : { wakeupId: by.writer.wakeupId }),
      ...(by.writer.outside === undefined ? {} : { outsideSource: by.writer.outside }),
    });
    return {
      note:
        (yield* projectNoteOf(input.orgId, project.recordId, {
          detailed: owners,
          reader: author._tag === "person" ? author.personId : undefined,
        })) ?? null,
    };
  }).pipe(sql.withTransaction, workFailure);
});
export const projectNote = (people: ReadonlyArray<PersonIdentity>, input: AvalonProjectNoteInput) =>
  actingAs(people, input.orgId).pipe(Effect.flatMap((by) => projectNoteBy(by, input)));

/**
 * The people a lead's write is for, each checked as their own screen checks them: those behind a
 * turn others read, else the lead's owner. The change is the lead's, for them.
 */
const actingFor = Effect.fn("AvalonWorkComments.actingFor")(function* (lead: Lead) {
  const sql = yield* SqlClient.SqlClient;
  const team = yield* viewOf(lead);
  const people =
    team !== undefined
      ? team.people
      : (yield* sql<{ owner: string }>`SELECT owner_person_id AS owner FROM avalon_agents
          WHERE org_id = ${lead.orgId} AND agent_id = ${lead.agentId}`).map((row) =>
          AvalonPersonId.make(row.owner),
        );
  const viewers = yield* Effect.forEach(people, (personId) =>
    viewerOf([{ _tag: "person", orgId: lead.orgId, personId }], lead.orgId),
  );
  const owned = yield* writerFor(lead);
  return {
    viewers,
    writer: team === undefined ? owned : viewWriter(owned, team),
  } satisfies ActingBy;
});

export const LinkInput = Schema.Struct({
  key: AvalonRecordKey,
  url: AvalonWorkLinkAddInput.fields.url,
  name: AvalonWorkLinkAddInput.fields.name,
  remove: Schema.optional(Schema.Literal(true)),
});
export const LinkResult = Schema.Struct({
  key: Schema.String,
  /** The entry's web links after the change. */
  links: Schema.Array(Schema.Struct({ url: Schema.String, name: Schema.optional(Schema.String) })),
});

/** A lead adds or takes off a web link on an entry, as the people of its turn may on their screens. */
const runLink = Effect.fnUntraced(function* (lead: Lead, input: typeof LinkInput.Type) {
  yield* admitted(lead, "record_link", input);
  const by = yield* actingFor(lead);
  const at = { orgId: lead.orgId, key: input.key, url: input.url };
  const sheet =
    input.remove === true
      ? yield* removeLinkBy(by, at)
      : yield* addLinkBy(by, { ...at, ...(input.name === undefined ? {} : { name: input.name }) });
  return {
    key: sheet.key,
    links: sheet.links.flatMap((link) =>
      link.kind === "url"
        ? [{ url: link.target, ...(link.label == null ? {} : { name: link.label }) }]
        : [],
    ),
  };
});
export const leadLink = leadTool("AvalonWorkComments.leadLink", runLink);

export const NoteInput = Schema.Struct({
  key: AvalonRecordKey,
  note: Schema.NullOr(AvalonToolText(AVALON_RECORD_COMMENT_MAX)),
});
export const NoteResult = Schema.Struct({
  key: Schema.String,
  note: Schema.NullOr(Schema.String),
});

/** A lead sets or clears a project's note for every task, as its owner level may. */
const runNote = Effect.fnUntraced(function* (lead: Lead, input: typeof NoteInput.Type) {
  yield* admitted(lead, "project_note", input);
  if (!(yield* outsideToolAllowed(lead, "project_note", input)))
    return yield* new AvalonChatError({ reason: "not_allowed", message: OUTSIDE_REFUSAL });
  const body = input.note ?? "";
  const written = yield* projectNoteBy(yield* actingFor(lead), {
    orgId: lead.orgId,
    key: input.key,
    clientRequestId: `${lead.wakeupId}:${requestHashOf(body, [])}`,
    body,
  });
  return { key: input.key, note: written.note?.body ?? null };
});
export const leadProjectNote = leadTool("AvalonWorkComments.leadProjectNote", runNote);
