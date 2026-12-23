import {
  AVALON_DOC_CARD,
  AvalonDocCardState,
  AvalonSpaceBody,
  type AvalonChatId,
  type AvalonMessageRefInput,
  type AvalonMessage,
  type AvalonMessageRef,
  type AvalonOrgId,
  type AvalonPersonId,
  type AvalonWidget,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { inPersonScopeSql } from "../access/scopeSight.ts";
import { sectionOnFor } from "../shell/AvalonShell.ts";
import { isOrgOwner } from "../lead/orgState.ts";
import { isOwnerLevelSql } from "../people/AvalonAccess.ts";
import { AVALON_SPACE_PRESETS } from "../spaces/presets.ts";
import { spaceHomeOpenTo } from "../spaces/spaceOpen.ts";
import { encodeIds } from "../spaces/customRegisterSource.ts";
import { kindOf } from "./messageLinks.ts";
import {
  docFileGone as avalonDocFileGone,
  docOpen,
  docOwnMoneyDraft,
  docSensitiveNow,
} from "../docs/access.ts";
import { issuedNumber, sensitiveNow } from "../work/recordRows.ts";
import { AVALON_OWNER_LEVEL, personSees, viewerOfPeople } from "../work/teamView.ts";

/**
 * A doc pointed at or shown in a chat keeps the titles it had then. Whether it is sensitive is
 * read from the doc each time someone other than the owner sees it, so a doc labelled since
 * shows them only this.
 */
export const PRIVATE_DOC = "a private document";

const decodeShape = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({ ...AvalonSpaceBody.fields, archived: Schema.optional(Schema.Literal(true)) }),
  ),
);
const decodeCard = Schema.decodeUnknownOption(AvalonDocCardState);

/** Which of `keys` are docs of this org that are sensitive now, but a person's own priced draft. */
export const sensitiveDocs = Effect.fn("AvalonPrivateDocs.sensitive")(function* (
  orgId: AvalonOrgId,
  keys: ReadonlyArray<string>,
  personId?: AvalonPersonId,
) {
  if (keys.length === 0) return new Set<string>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ key: string }>`SELECT r.key FROM avalon_docs r
    WHERE r.org_id = ${orgId} AND r.key IN ${sql.in([...new Set(keys)])}
      AND ${docSensitiveNow(sql)}
      ${personId === undefined ? sql`` : sql`AND NOT ${docOwnMoneyDraft(sql, personId)}`}
    ORDER BY r.key`;
  return new Set(rows.map((row) => row.key));
});

export type Viewport = {
  records: Map<
    string,
    {
      ref: Extract<AvalonMessageRef, { _tag: "record" }>;
      recordId: string;
      outsideSource: string | null;
      sensitive: boolean;
    }
  >;
  spaces: Map<string, string>;
};

export const viewportSubject = (
  view: Viewport,
  ref: Exclude<AvalonMessageRefInput, { _tag: "doc" }>,
) => {
  if (ref._tag === "record") return view.records.get(ref.key)?.ref;
  const title = view.spaces.get(ref.space);
  if (!title) return undefined;
  return {
    _tag: "space" as const,
    space: ref.space,
    ...(ref.page === undefined ? {} : { page: ref.page }),
    title,
  };
};

/** Resolve at send, read and prompt time. Owner-level readers don't narrow scope, but even
 * another owner makes this a shared chat for a sensitive entry or a personal Space. */
export const viewportRefs = Effect.fn("AvalonPrivateDocs.viewportRefs")(function* (
  orgId: AvalonOrgId,
  viewer:
    | { personId: AvalonPersonId }
    | { chatId: AvalonChatId; sharedTurn?: boolean; author?: AvalonPersonId },
  refs: ReadonlyArray<AvalonMessageRefInput>,
) {
  const result: Viewport = { records: new Map(), spaces: new Map() };
  const keys = new Set(refs.flatMap((ref) => (ref._tag === "record" ? [ref.key] : [])));
  const spaces = new Set(refs.flatMap((ref) => (ref._tag === "space" ? [ref.space] : [])));
  if (!keys.size && !spaces.size) return result;
  const sql = yield* SqlClient.SqlClient;
  const readers = yield* sql<{
    id: AvalonPersonId;
    owner: number;
    money: number;
    clients: number;
    docs: number;
  }>`
    SELECT p.person_id AS id, ${sql.literal(isOwnerLevelSql("p"))} AS owner,
      p.sees_money AS money, p.sees_clients AS clients, p.sees_docs AS docs
    FROM avalon_people p WHERE p.org_id = ${orgId} AND p.removed_at IS NULL AND
      ${
        "personId" in viewer
          ? sql`p.person_id = ${viewer.personId}`
          : sql`(p.person_id IN (
        SELECT person_id FROM avalon_chat_members WHERE org_id = ${orgId} AND chat_id = ${viewer.chatId}
          AND principal_kind = 'person' AND left_at IS NULL)
        OR (NOT ${sql.literal(isOwnerLevelSql("p"))} AND EXISTS (
          SELECT 1 FROM avalon_chats chat WHERE chat.org_id = p.org_id AND chat.chat_id = ${viewer.chatId}
            AND ${inPersonScopeSql(sql, orgId, sql`p.person_id`, sql`chat.scope_id`)})))`
      }
    ORDER BY p.person_id`;
  if (!readers.length || ("author" in viewer && !readers.some((p) => p.id === viewer.author)))
    return result;
  const members = readers.filter((p) => !p.owner);
  const shared = "chatId" in viewer && (viewer.sharedTurn === true || readers.length > 1);
  if (keys.size) {
    const money =
      !members.length || (members.every((p) => p.money) && (yield* sectionOnFor(orgId, "money")));
    const clients =
      !members.length ||
      (members.every((p) => p.clients) && (yield* sectionOnFor(orgId, "clients")));
    // One correlated gate, not a copy of the entire sight rule for every member of a large room.
    const sight =
      members.length === 0
        ? sql`1`
        : sql`NOT EXISTS (
      SELECT 1 FROM json_each(${encodeIds(members.map((p) => p.id))}) reader
      WHERE NOT ${personSees(sql, sql`reader.value`)})`;
    const rows = yield* sql<{
      key: string;
      recordId: string;
      register: string;
      title: string;
      number: string | null;
      sensitive: number;
      outsideSource: string | null;
    }>`SELECT r.key, r.record_id AS "recordId", r.register_id AS register, r.title,
        ${sensitiveNow(sql)} AS sensitive,
        CASE WHEN r.register_id IN ('invoices','quotes','credit_notes') THEN
          COALESCE(n.number, json_extract(r.fields_json, '$.number')) END AS number,
        NULL AS "outsideSource"
      FROM avalon_records r JOIN avalon_registers g ON g.org_id = r.org_id AND g.register_id = r.register_id AND g.archived_at IS NULL
        LEFT JOIN avalon_issued_numbers n ON n.org_id = r.org_id AND n.record_id = r.record_id
      WHERE r.org_id = ${orgId} AND r.key IN ${sql.in([...keys])} AND r.state <> 'dropped'
        AND ${sight}
        ${money ? sql`` : sql`AND r.register_id NOT IN ('invoices','quotes','credit_notes','expenses','receipts','bank_transactions')`}
        ${clients ? sql`` : sql`AND r.register_id NOT IN ('clients','contacts','deals')`}`;
    const docSight =
      members.length === 0
        ? sql`1`
        : sql`NOT EXISTS (
      SELECT 1 FROM json_each(${encodeIds(members.map((p) => p.id))}) reader
      WHERE NOT ${docOpen(sql, sql`reader.value`)})`;
    const docRows = yield* sql<{
      key: string;
      recordId: string;
      register: string;
      title: string;
      number: string | null;
      sensitive: number;
      outsideSource: string | null;
    }>`SELECT r.key, r.record_id AS "recordId", 'docs' AS register, r.title,
        ${docSensitiveNow(sql)} AS sensitive,
        NULL AS number,
        (SELECT v.outside_source FROM avalon_doc_versions v
          WHERE v.org_id = r.org_id AND v.record_id = r.record_id ORDER BY v.version DESC LIMIT 1)
          AS "outsideSource"
      FROM avalon_docs r
      WHERE r.org_id = ${orgId} AND r.key IN ${sql.in([...keys])} AND r.state <> 'dropped'
        AND NOT ${avalonDocFileGone(sql)}
        AND ${docSight}`;
    for (const row of [...rows, ...docRows]) {
      if (row.sensitive && (shared || members.length > 0)) continue;
      result.records.set(row.key, {
        recordId: row.recordId,
        sensitive: !!row.sensitive,
        outsideSource: row.outsideSource,
        ref: {
          _tag: "record",
          key: row.key,
          kind: kindOf(row.register),
          title: row.title,
          ...issuedNumber(row.number),
        },
      });
    }
  }
  if (spaces.delete("files") && members.every((p) => p.docs)) result.spaces.set("files", "Files");
  if (!spaces.size) return result;
  const audience = members.length ? viewerOfPeople(members.map((p) => p.id)) : AVALON_OWNER_LEVEL;
  for (const space of spaces) {
    const personal = space.startsWith("mine-");
    const team = space.startsWith("team-");
    if (!personal && !team && !Object.hasOwn(AVALON_SPACE_PRESETS, space)) continue;
    if (
      personal &&
      (shared ||
        ("chatId" in viewer &&
          !(yield* sql`SELECT 1 FROM avalon_chats WHERE org_id = ${orgId} AND chat_id = ${viewer.chatId} AND kind = 'direct'`)
            .length))
    )
      continue;
    // Share only the team's name, never a reader's override of a shared home.
    const [shape] = yield* sql<{ body: string | null; starter: string | null }>`
      SELECT body_json AS body, (SELECT body_json FROM avalon_space_shapes
        WHERE org_id = ${orgId} AND space_id = ${space} AND person_id = '' AND rev = 1) AS starter
      FROM avalon_space_shapes WHERE org_id = ${orgId} AND space_id = ${space}
        AND person_id = ${personal ? readers[0]!.id : ""} ORDER BY rev DESC LIMIT 1`;
    const body =
      shape?.body == null
        ? AVALON_SPACE_PRESETS[space]
        : Option.getOrUndefined(decodeShape(shape.body));
    if (!body || ("archived" in body && body.archived)) continue;
    const starter = team ? Option.getOrUndefined(decodeShape(shape?.starter)) : undefined;
    const home = space === "prospects" ? "clients" : space;
    if (
      !(yield* spaceHomeOpenTo(orgId, audience, home, starter).pipe(
        Effect.orElseSucceed(() => false),
      ))
    )
      continue;
    if (team && members.length) {
      // A custom home can lose its last readable block even if its starter is still open.
      const { AvalonIdentity } = yield* Effect.promise(() => import("./AvalonIdentity.ts"));
      const identity = yield* Effect.serviceOption(AvalonIdentity);
      if (Option.isNone(identity)) continue;
      const { openSpacesFor } = yield* Effect.promise(() => import("../spaces/AvalonSpaces.ts"));
      const visible = yield* Effect.forEach(members, ({ id }) =>
        openSpacesFor([{ _tag: "person", orgId, personId: id }], orgId, viewerOfPeople([id])).pipe(
          Effect.provideService(AvalonIdentity, identity.value),
          Effect.map((items) => items.some((item) => item.id === space)),
          Effect.orElseSucceed(() => false),
        ),
      );
      if (!visible.every(Boolean)) continue;
    }
    result.spaces.set(space, body.name);
  }
  return result;
});

/** A reference to a now-sensitive doc as others see it: no title, no section. */
const privateRef = (ref: AvalonMessageRef): AvalonMessageRef =>
  ref._tag === "doc"
    ? {
        _tag: "doc",
        key: ref.key,
        version: ref.version,
        section: null,
        title: PRIVATE_DOC,
        sectionTitle: null,
      }
    : ref._tag === "record"
      ? {
          _tag: "record",
          key: ref.key,
          kind: ref.kind,
          title: PRIVATE_DOC,
        }
      : { ...ref, title: PRIVATE_DOC };

const cardOf = (widget: AvalonWidget) =>
  widget.type === AVALON_DOC_CARD ? Option.getOrUndefined(decodeCard(widget.state)) : undefined;

/**
 * Messages and cards as `viewer` may see them: the org owner and an agent on an owner-only turn
 * see docs as they are; anyone else, and a shared turn, sees a doc sensitive now as private.
 */
export const docsForViewer = Effect.fn("AvalonPrivateDocs.forViewer")(function* (
  orgId: AvalonOrgId,
  viewer: { readonly personId: AvalonPersonId } | { readonly sharedTurn: boolean },
  page: {
    readonly messages: ReadonlyArray<AvalonMessage>;
    readonly widgets: ReadonlyArray<AvalonWidget>;
  },
) {
  const keys = [
    ...page.messages.flatMap((message) =>
      (message.refs ?? []).flatMap((ref) => (ref._tag === "doc" ? [ref.key] : [])),
    ),
    ...page.widgets.flatMap((widget) => {
      const card = cardOf(widget);
      return card === undefined ? [] : [card.key];
    }),
  ];
  const hidden =
    keys.length === 0 ||
    ("personId" in viewer ? yield* isOrgOwner(orgId, viewer.personId) : !viewer.sharedTurn)
      ? new Set<string>()
      : yield* sensitiveDocs(orgId, keys, "personId" in viewer ? viewer.personId : undefined);
  const views = new Map<AvalonChatId | null, Viewport>();
  const groups = new Map<AvalonChatId | null, AvalonMessageRef[]>();
  for (const message of page.messages) {
    const group = "personId" in viewer ? null : message.chatId;
    for (const ref of message.refs ?? []) {
      if (ref._tag === "doc") continue;
      const refs = groups.get(group) ?? [];
      refs.push(ref);
      groups.set(group, refs);
    }
  }
  if (!hidden.size && !groups.size) return page;
  for (const [chatId, refs] of groups) {
    const audience =
      "personId" in viewer ? viewer : { chatId: chatId!, sharedTurn: viewer.sharedTurn };
    views.set(chatId, yield* viewportRefs(orgId, audience, refs));
  }
  return {
    messages: page.messages.map((message) => {
      if (!message.refs) return message;
      const view = views.get("personId" in viewer ? null : message.chatId);
      return {
        ...message,
        refs: message.refs.map((ref) => {
          if (ref._tag === "doc") return hidden.has(ref.key) ? privateRef(ref) : ref;
          if (ref._tag === "space") {
            if (
              ref.space.startsWith("mine-") &&
              "personId" in viewer &&
              (message.author._tag !== "human" || viewer.personId !== message.author.personId)
            )
              return privateRef(ref);
            return view?.spaces.has(ref.space) ? ref : privateRef(ref);
          }
          return view?.records.has(ref.key) ? ref : privateRef(ref);
        }),
      };
    }),
    widgets: page.widgets.map((widget) => {
      const card = cardOf(widget);
      if (card === undefined || !hidden.has(card.key)) return widget;
      // A private card must carry neither draft text nor a file name or attachment handle.
      const { draft: _draft, file: _file, ...shown } = card;
      return {
        ...widget,
        state: {
          ...shown,
          title: PRIVATE_DOC,
          change: { ...card.change, summary: "" },
        } satisfies AvalonDocCardState,
      };
    }),
  };
});
