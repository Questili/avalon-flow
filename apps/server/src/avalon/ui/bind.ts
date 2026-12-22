import {
  EnvironmentAuthorizationError,
  AVALON_UI_LIMITS,
  AvalonChatError,
  formatAvalonMoney,
  avalonSpaceVisibleBlocks,
  type AvalonChatId,
  type AvalonMessageId,
  type AvalonOrgId,
  type AvalonSpaceRow,
  type AvalonSpaceValue,
  type AvalonUiBoundData,
  type AvalonUiCell,
  type AvalonUiDataset,
  type AvalonUiProgram,
  type AvalonUiRow,
  type AvalonUiSnapshot,
} from "@t3tools/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import { AvalonChatHub, type AvalonChatHubEvent } from "../chat/AvalonChatHub.ts";
import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { StagedUi } from "../chat/AvalonChatRepository.ts";
import { readableMemberForPerson } from "../chat/memberAccess.ts";
import { readableBy } from "../chat/sharing.ts";
import { AvalonRefreshHub } from "../chat/AvalonRefreshHub.ts";
import { coalesced, viewHash } from "../hashedLive.ts";
import * as AvalonSpaces from "../spaces/AvalonSpaces.ts";
import { AvalonRecords } from "../work/AvalonRecords.ts";
import { exprShape, recompile, type CompiledUi } from "./compile.ts";

/** One UI figure on one message of one chat. */
export interface UiTarget {
  readonly orgId: AvalonOrgId;
  readonly chatId: AvalonChatId;
  readonly messageId: AvalonMessageId;
  readonly figureId: string;
}

const isChatError = Schema.is(AvalonChatError);
const isAuthError = Schema.is(EnvironmentAuthorizationError);
const unavailable = new AvalonChatError({
  reason: "unavailable",
  message: "Avalon Flow couldn't read this figure just now.",
});
/** A storage failure reaches a client as the figure being unavailable, logged here. */
export const settled = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.tapError((error) =>
      isChatError(error) || isAuthError(error)
        ? Effect.void
        : Effect.logWarning("Avalon UI figure read or write failed", { error: String(error) }),
    ),
    Effect.mapError((error): AvalonChatError | EnvironmentAuthorizationError =>
      isChatError(error) || isAuthError(error) ? error : unavailable,
    ),
  );

/** The same answer for a figure that isn't there and one this person may not see. */
export const notFound = () =>
  new AvalonChatError({ reason: "not_found", message: "Avalon Flow record not found." });

const decodeStaged = Schema.decodeUnknownEffect(Schema.fromJsonString(StagedUi));

/**
 * The person behind these sessions, if they read this message in this chat now: an active member
 * of an open chat, still on the team, with the message above their history floor.
 */
export const readerOf = Effect.fn("AvalonUi.readerOf")(function* (
  people: ReadonlyArray<PersonIdentity>,
  target: UiTarget,
) {
  const person = people.find((one) => one.orgId === target.orgId);
  if (person === undefined) return yield* notFound();
  const sql = yield* SqlClient.SqlClient;
  const member = yield* readableMemberForPerson(target.orgId, person.personId, target.chatId);
  if (Option.isNone(member)) return yield* notFound();
  const [reads] = yield* sql`SELECT 1 FROM avalon_messages
    WHERE org_id = ${target.orgId} AND chat_id = ${target.chatId} AND message_id = ${target.messageId}
      AND status <> 'deleted' AND withdrawn_json IS NULL
      AND ${readableBy(sql, target.orgId, member.value.memberId)}`.pipe(
    Effect.mapError(toPersistenceSqlError("AvalonUi.readerOf")),
  );
  if (!reads) return yield* notFound();
  return { person, member: member.value };
});

/** The figure's program, as stored on that message when it was placed; compiled again. */
export const figureOf = Effect.fn("AvalonUi.figureOf")(function* (target: UiTarget) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ json: string }>`SELECT embed_json AS json FROM avalon_turn_figures
    WHERE org_id = ${target.orgId} AND figure_id = ${target.figureId} AND kind = 'ui'
      AND chat_id = ${target.chatId} AND message_id = ${target.messageId}`.pipe(
    Effect.mapError(toPersistenceSqlError("AvalonUi.figureOf")),
  );
  if (row === undefined) return yield* notFound();
  const staged = yield* decodeStaged(row.json).pipe(Effect.mapError(notFound));
  return yield* recompile(staged.program);
});

/** Resolve the part from the viewer's current layout, including team changes and hidden containers. */
export const liveSource = Effect.fn("AvalonUi.liveSource")(function* (
  people: readonly PersonIdentity[],
  orgId: AvalonOrgId,
  { space, part }: Extract<AvalonUiDataset, { source: "space" }>,
) {
  const viewer = yield* AvalonSpaces.viewerFor(people, orgId);
  const { view, bodyHash, archived } = yield* AvalonSpaces.viewWithMeta(
    people,
    { orgId, space },
    viewer,
  );
  const block = view.body.pages
    .flatMap((page) => avalonSpaceVisibleBlocks(page.blocks))
    .find((one) => one.id === part);
  if (archived || !block || !("source" in block)) return yield* notFound();
  const list = block.source.list;
  const descriptor = view.lists.find((one) => one.list === list);
  if (!descriptor) return yield* notFound();
  return { viewer, view, bodyHash, descriptor };
});

const cellText = (text: string) =>
  Array.from(text).length > AVALON_UI_LIMITS.cell
    ? Array.from(text).slice(0, AVALON_UI_LIMITS.cell).join("")
    : text;

/** A Space value as one cell: money as its words, a link as its title. */
export const cellOf = (value: AvalonSpaceValue | undefined): AvalonUiCell => {
  if (value === undefined || value === null) return null;
  if (typeof value === "string") return cellText(value);
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if ("minor" in value) return formatAvalonMoney(value.minor, value.currency);
  return cellText(value.title);
};

/**
 * A space dataset's rows for this viewer: only fields they may read and were asked for, at most
 * the program's limit, and nothing of what was left out (no counts, no keys of hidden rows).
 */
const spaceData = Effect.fn("AvalonUi.spaceData")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: AvalonOrgId,
  dataset: Extract<AvalonUiDataset, { source: "space" }>,
  editable: boolean,
) {
  const unavailable: AvalonUiBoundData = { _tag: "unavailable", id: dataset.id };
  const read = yield* AvalonSpaces.rows(people, {
    orgId,
    space: dataset.space,
    part: dataset.part,
    limit: dataset.limit,
  }).pipe(Effect.option);
  if (Option.isNone(read)) return unavailable;
  const rows: ReadonlyArray<AvalonSpaceRow> = read.value.rows.slice(0, dataset.limit);
  // An empty list may still offer a create form. Don't confuse it with an inaccessible list.
  const fields =
    rows.length > 0
      ? new Set(rows.flatMap((row) => Object.keys(row.values)))
      : yield* liveSource(people, orgId, dataset).pipe(
          Effect.map(({ descriptor }) => new Set(descriptor.fields.map((field) => field.name))),
          Effect.orElseSucceed(() => new Set<string>()),
        );
  const columns = dataset.fields.filter((field) => fields.has(field));
  if (!columns.length) return unavailable;
  const bound: ReadonlyArray<AvalonUiRow> = rows.map((row) => ({
    key: row.key,
    rev: row.rev,
    cells: columns.map((field) =>
      Object.hasOwn(row.values, field) ? cellOf(row.values[field]) : null,
    ),
    ...(editable && row.can.edit ? { editable: true as const } : {}),
  }));
  return { _tag: "rows", id: dataset.id, columns, rows: bound } satisfies AvalonUiBoundData;
});

const staticData = (
  dataset: Extract<AvalonUiDataset, { source: "static" }>,
): AvalonUiBoundData => ({
  _tag: "rows",
  id: dataset.id,
  columns: dataset.columns,
  rows: dataset.rows.map((cells) => ({ cells })),
});

/** Whether any action of the figure proposes a change to this dataset's rows. */
const editsData = (compiled: CompiledUi, data: string) =>
  [...compiled.actions.values()].some(
    (one) => one.action.kind === "spaceEdit" && one.action.data === data,
  );

/** The figure as this viewer may see it now, or `not_found` when they may not see it at all. */
export const snapshot = Effect.fn("AvalonUi.snapshot")(function* (
  people: ReadonlyArray<PersonIdentity>,
  target: UiTarget,
) {
  yield* readerOf(people, target);
  const compiled = yield* figureOf(target);
  const { program } = compiled;
  const data: Array<AvalonUiBoundData> = [];
  for (const dataset of program.data)
    data.push(
      dataset.source === "static"
        ? staticData(dataset)
        : yield* spaceData(people, target.orgId, dataset, editsData(compiled, dataset.id)),
    );
  return ready(target.figureId, program, data);
}, settled);

const ready = (
  figureId: string,
  program: AvalonUiProgram,
  data: ReadonlyArray<AvalonUiBoundData>,
): AvalonUiSnapshot => {
  // Field references also occur in the authored nodes. Never send a partial write form or
  // compute from a hidden field; a table can still show the remaining authorized columns.
  const visible = (id: string, field: string) =>
    data.some((one) => one.id === id && one._tag === "rows" && one.columns.includes(field));
  const hidden = { _tag: "unavailable", figureId } as const;
  const nodes: Array<AvalonUiProgram["nodes"][number]> = [];
  for (const node of program.nodes) {
    if (node.kind === "table") {
      const columns = node.columns.filter(({ field }) => visible(node.data, field));
      if (!columns.length) return hidden;
      nodes.push({ ...node, columns });
      continue;
    }
    if (node.kind === "filterBar" && node.filters.some(({ field }) => !visible(node.data, field)))
      return hidden;
    if (
      node.kind === "metric" &&
      exprShape(node.value).reads.some(
        (read) => read.field !== undefined && !visible(read.data, read.field),
      )
    )
      return hidden;
    const action =
      node.kind === "form"
        ? node.submit.action
        : node.kind === "actionButton"
          ? node.action
          : undefined;
    if (
      action &&
      action.kind !== "reply" &&
      action.fields.some(({ field }) => !visible(action.data, field))
    )
      return hidden;
    nodes.push(node);
  }
  const body = {
    title: program.title,
    fallback: program.fallback,
    root: program.root,
    state: program.state,
    nodes,
    data,
  };
  return { _tag: "ready", figureId, revision: viewHash(JSON.stringify(body)), ...body };
};

/** Membership and the message itself; typing, presence and reads never rebuild a figure. */
const touches = (event: AvalonChatHubEvent, target: UiTarget) => {
  switch (event.type) {
    case "member.removed":
      return event.member.chatId === target.chatId;
    case "member.updated":
    case "chat.updated":
    case "chat.cleared":
      return event.chatId === target.chatId;
    case "message.changed":
      return event.message.messageId === target.messageId;
    default:
      return false;
  }
};

/** A slow re-check, so access taken away without any event still ends what a screen shows. */
const RECHECK = Duration.seconds(60);
const BATCH = Duration.millis(50);

/**
 * `avalon.ui.subscribe`: this viewer's snapshot at once, then again whenever records, access or the
 * chat move and what they see differs. Each build checks again who they are and what they may
 * read, so a revoked reader gets `unavailable` and never an older build's rows.
 */
export const subscribe = (people: ReadonlyArray<PersonIdentity>, target: UiTarget) =>
  Stream.unwrap(
    Effect.gen(function* () {
      // The first build refuses a reader who may not see it, as a read would.
      const first = yield* snapshot(people, target);
      const records = yield* AvalonRecords;
      const refresh = yield* AvalonRefreshHub;
      const { person } = yield* settled(readerOf(people, target));
      // This chat's events as this person may see them; losing them leaves the other triggers.
      const chats = (yield* (yield* AvalonChatHub).subscribeForViewer(person, target.chatId, {
        links: false,
      })).pipe(Stream.catch(() => Stream.empty));
      let sent = first._tag === "ready" ? first.revision : "";
      const build = Effect.gen(function* () {
        const next = yield* snapshot(people, target).pipe(
          Effect.catchIf(
            (error) => isChatError(error) && error.reason === "not_found",
            () =>
              Effect.succeed<AvalonUiSnapshot>({ _tag: "unavailable", figureId: target.figureId }),
          ),
        );
        const revision = next._tag === "ready" ? next.revision : "unavailable";
        if (revision === sent) return [];
        sent = revision;
        return [next];
      });
      const moved = Stream.mergeAll(
        [
          records.changes(target.orgId).pipe(Stream.map(() => "records" as const)),
          refresh.changes(target.orgId).pipe(Stream.map(() => "access" as const)),
          chats.pipe(
            Stream.filter((event) => touches(event, target)),
            Stream.map(() => "chat" as const),
          ),
          Stream.tick(RECHECK).pipe(Stream.map(() => "recheck" as const)),
        ],
        { concurrency: "unbounded" },
      );
      return Stream.concat(
        Stream.make(first),
        coalesced(
          moved,
          () => build,
          () => BATCH,
        ),
      );
    }),
  );
