import type {
  AvalonChatId,
  AvalonMessageRefInput,
  AvalonMessage,
  AvalonMessageRef,
  AvalonOrgId,
  AvalonPersonId,
  AvalonWidget,
} from "@t3tools/contracts/avalonChat";
import { AVALON_DOC_CARD, AvalonDocCardState } from "@t3tools/contracts/avalonDocs";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { inPersonScopeSql } from "../access/scopeSight.ts";
import { isOrgOwner } from "../lead/orgState.ts";
import { isOwnerLevelSql } from "../people/AvalonAccess.ts";

import { outlinesFor } from "../spaceEngine/service/compose.ts";
import { rightsOf } from "../spaceEngine/service/rights.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { recordsNamed, systemWho, whoFor } from "../spaceEngine/service/chatRefs.ts";
import {
  docFileClosed,
  docFileGone as avalonDocFileGone,
  docFilesKeptToOwners,
  docMoneyDoc,
  docOpen,
  docOwnMoneyDraft,
  docSensitiveNow,
} from "../docs/access.ts";

/**
 * A doc pointed at or shown in a chat keeps the titles it had then. Whether it is sensitive is
 * read from the doc each time someone other than the owner sees it, so a doc labelled since
 * shows them only this.
 */
export const PRIVATE_DOC = "a private document";

const encodeIds = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));
const decodeCard = Schema.decodeUnknownOption(AvalonDocCardState);

/**
 * Which of `keys` are docs of this org that are private now, but a person's own priced draft: a card
 * never says more than its file would. To a person that is any doc they can't open; to a turn
 * others read, one under a mark in Files or with prices, which not all of them may open.
 */
export const sensitiveDocs = Effect.fn("AvalonPrivateDocs.sensitive")(function* (
  orgId: AvalonOrgId,
  keys: ReadonlyArray<string>,
  personId?: AvalonPersonId,
) {
  if (keys.length === 0) return new Set<string>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ key: string }>`SELECT r.key FROM avalon_docs r
    WHERE r.org_id = ${orgId} AND r.key IN ${sql.in([...new Set(keys)])}
      AND ${
        personId === undefined
          ? sql`(${docSensitiveNow(sql)} OR ${docFilesKeptToOwners(sql)} OR ${docMoneyDoc(sql)})`
          : sql`((${docSensitiveNow(sql)} OR NOT ${docOpen(sql, personId)})
              AND (NOT ${docOwnMoneyDraft(sql, personId)} OR ${docFileClosed(sql)}))`
      }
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
 * another owner makes this a shared chat for a sensitive doc. */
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
    docs: number;
  }>`
    SELECT p.person_id AS id, ${sql.literal(isOwnerLevelSql("p"))} AS owner,
      p.sees_docs AS docs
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
  // Everyone who reads it must be able to open what it names; owners open everything.
  const who =
    members.length === 0
      ? [systemWho()]
      : yield* Effect.forEach(members, (p) => whoFor(orgId, p.id));
  if (keys.size) {
    const records = yield* recordsNamed(orgId, who, [...keys]);
    for (const [key, one] of records)
      if (one.title !== null)
        result.records.set(key, {
          recordId: one.id,
          sensitive: false,
          outsideSource: null,
          ref: {
            _tag: "record",
            key: one.id,
            kind: "record",
            space: one.space,
            title: one.title,
            ...(one.number === null ? {} : { number: one.number }),
          },
        });
    const docSight =
      members.length === 0
        ? sql`1`
        : sql`NOT EXISTS (
      SELECT 1 FROM json_each(${encodeIds(members.map((p) => p.id))}) reader
      WHERE NOT ${docOpen(sql, sql`reader.value`)})`;
    const docRows = yield* sql<{
      key: string;
      recordId: string;
      title: string;
      sensitive: number;
      outsideSource: string | null;
    }>`SELECT r.key, r.record_id AS "recordId", r.title,
        ${docSensitiveNow(sql)} AS sensitive,
        (SELECT v.outside_source FROM avalon_doc_versions v
          WHERE v.org_id = r.org_id AND v.record_id = r.record_id ORDER BY v.version DESC LIMIT 1)
          AS "outsideSource"
      FROM avalon_docs r
      WHERE r.org_id = ${orgId} AND r.key IN ${sql.in([...keys])} AND r.state <> 'dropped'
        AND NOT ${avalonDocFileGone(sql)}
        AND ${docSight}`;
    for (const row of docRows) {
      if (row.sensitive && (shared || members.length > 0)) continue;
      result.records.set(row.key, {
        recordId: row.recordId,
        sensitive: !!row.sensitive,
        outsideSource: row.outsideSource,
        ref: { _tag: "record", key: row.key, kind: "doc", title: row.title },
      });
    }
  }
  if (spaces.delete("files") && members.every((p) => p.docs)) result.spaces.set("files", "Files");
  if (!spaces.size) return result;
  const company = yield* (yield* spaceStore()).company(orgId);
  const open = who.map((one) => rightsOf(company.c, one).opens);
  for (const { space, name } of outlinesFor(company))
    if (
      spaces.has(space) &&
      open.every((opens) =>
        Object.values(company.c.kinds).some((kind) => kind.space === space && opens(kind.name)),
      )
    )
      result.spaces.set(space, name);
  return result;
});

/** Stored doc versions marked owner-only (`"key@version"`), excluding a person's own priced draft. */
export const ownerOnlyDocVersions = Effect.fn("AvalonPrivateDocs.ownerOnlyVersions")(function* (
  orgId: AvalonOrgId,
  refs: ReadonlyArray<{ readonly key: string; readonly version: number }>,
  personId?: AvalonPersonId,
) {
  if (refs.length === 0) return new Set<string>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ id: string }>`SELECT r.key || '@' || v.version AS id
    FROM avalon_docs r JOIN avalon_doc_versions v ON v.org_id = r.org_id AND v.record_id = r.record_id
    WHERE r.org_id = ${orgId} AND r.key IN ${sql.in([...new Set(refs.map((one) => one.key))])}
      AND v.owner_only = 1
      AND (r.key || '@' || v.version) IN (SELECT value FROM json_each(${encodeIds(refs.map((one) => `${one.key}@${one.version}`))}))
      ${personId === undefined ? sql`` : sql`AND NOT ${docOwnMoneyDraft(sql, personId)}`}`;
  return new Set(rows.map((r) => r.id));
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
          kind: ref.kind === "doc" ? "doc" : "record",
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
  const docRefs = [
    ...page.messages.flatMap((m) => (m.refs ?? []).filter((r) => r._tag === "doc")),
    ...page.widgets.flatMap((w) => {
      const c = cardOf(w);
      return c ? (c.previousVersion ? [c, { key: c.key, version: c.previousVersion }] : [c]) : [];
    }),
  ];
  const personId = "personId" in viewer ? viewer.personId : undefined;
  const skip =
    !docRefs.length ||
    ("personId" in viewer ? yield* isOrgOwner(orgId, viewer.personId) : !viewer.sharedTurn);
  const keys = docRefs.map((r) => r.key);
  const hidden = skip ? new Set<string>() : yield* sensitiveDocs(orgId, keys, personId);
  const marked = skip ? new Set<string>() : yield* ownerOnlyDocVersions(orgId, docRefs, personId);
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
  if (!hidden.size && !marked.size && !groups.size) return page;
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
          if (ref._tag === "doc")
            return hidden.has(ref.key) || marked.has(`${ref.key}@${ref.version}`)
              ? privateRef(ref)
              : ref;
          if (ref._tag === "space") {
            return view?.spaces.has(ref.space) ? ref : privateRef(ref);
          }
          return view?.records.get(ref.key)?.ref ?? privateRef(ref);
        }),
      };
    }),
    widgets: page.widgets.map((widget) => {
      const card = cardOf(widget);
      const hide = card && (hidden.has(card.key) || marked.has(`${card.key}@${card.version}`));
      const hidePrev =
        card?.previousVersion != null && marked.has(`${card.key}@${card.previousVersion}`);
      if (!card || (!hide && !hidePrev)) return widget;
      if (!hide)
        return {
          ...widget,
          state: { ...card, previousVersion: null } satisfies AvalonDocCardState,
        };
      // A private card must carry neither draft text nor a file name or attachment handle.
      const { draft: _draft, file: _file, ...shown } = card;
      return {
        ...widget,
        state: {
          ...shown,
          title: PRIVATE_DOC,
          previousVersion: null,
          change: { ...card.change, summary: "" },
        } satisfies AvalonDocCardState,
      };
    }),
  };
});
