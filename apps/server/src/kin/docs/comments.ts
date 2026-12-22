import { KinChatError, type KinOrgId, type KinPersonId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { shortHash } from "../shortHash.ts";
import type { KinViewer } from "../work/teamView.ts";
import { docSeenBy } from "./access.ts";

export type DocCommentRow = {
  readonly commentId: string;
  readonly recordId: string;
  readonly seq: number;
  readonly authorKind: "person" | "agent";
  readonly authorId: string;
  readonly askedByPersonId: string | null;
  readonly body: string;
  readonly filesJson: string;
  readonly createdAt: number;
  readonly removedAt: number | null;
  readonly removedByKind: "person" | "agent" | null;
  readonly removedById: string | null;
  readonly codingAgentKey: string | null;
  readonly outsideSource: string | null;
};

/** Comments on a doc visible to `viewer`, oldest first. Hidden docs return an empty list. */
export const listDocComments = Effect.fn("KinDocComments.list")(function* (
  orgId: KinOrgId,
  recordId: string,
  viewer: KinViewer,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<DocCommentRow>`SELECT c.comment_id AS "commentId", c.record_id AS "recordId",
      c.seq, c.author_kind AS "authorKind", c.author_id AS "authorId",
      c.asked_by_person_id AS "askedByPersonId", c.body, c.files_json AS "filesJson",
      c.created_at AS "createdAt", c.removed_at AS "removedAt",
      c.removed_by_kind AS "removedByKind", c.removed_by_id AS "removedById",
      c.coding_agent_key AS "codingAgentKey", c.outside_source AS "outsideSource"
    FROM kin_doc_comments c
    JOIN kin_docs r ON r.org_id = c.org_id AND r.record_id = c.record_id
    WHERE c.org_id = ${orgId} AND c.record_id = ${recordId} AND c.removed_at IS NULL
      AND ${docSeenBy(sql, viewer)}
    ORDER BY c.seq ASC`;
});

/** Adds a comment to a doc visible to `viewer`, idempotent by `requestHash`. */
export const addDocComment = Effect.fn("KinDocComments.add")(function* (
  orgId: KinOrgId,
  recordId: string,
  viewer: KinViewer,
  input: {
    readonly authorKind: "person" | "agent";
    readonly authorId: string;
    readonly askedByPersonId?: KinPersonId | null;
    readonly body: string;
    readonly filesJson?: string;
    readonly attachmentIds?: ReadonlyArray<string>;
    readonly requestHash: string;
    readonly codingAgentKey?: string | null;
    readonly outsideSource?: string | null;
  },
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const [doc] = yield* sql<{ recordId: string }>`SELECT r.record_id AS "recordId"
        FROM kin_docs r WHERE r.org_id = ${orgId} AND r.record_id = ${recordId}
          AND ${docSeenBy(sql, viewer)}`;
      if (doc === undefined)
        return yield* new KinChatError({ reason: "not_found", message: "No doc with that id." });
      const commentId = `dcom_${shortHash(`${orgId}:${recordId}:${input.requestHash}`, 24)}`;
      const [existing] = yield* sql<DocCommentRow>`SELECT comment_id AS "commentId",
          record_id AS "recordId", seq, author_kind AS "authorKind", author_id AS "authorId",
          asked_by_person_id AS "askedByPersonId", body, files_json AS "filesJson",
          created_at AS "createdAt", removed_at AS "removedAt",
          removed_by_kind AS "removedByKind", removed_by_id AS "removedById",
          coding_agent_key AS "codingAgentKey", outside_source AS "outsideSource"
        FROM kin_doc_comments WHERE org_id = ${orgId} AND comment_id = ${commentId}`;
      if (existing !== undefined) return existing;
      const now = yield* Clock.currentTimeMillis;
      const [inserted] = yield* sql<DocCommentRow>`INSERT INTO kin_doc_comments (
          org_id, comment_id, record_id, seq, author_kind, author_id, asked_by_person_id,
          body, files_json, request_hash, created_at, coding_agent_key, outside_source
        ) VALUES (
          ${orgId}, ${commentId}, ${recordId},
          (SELECT COALESCE(MAX(seq), 0) + 1 FROM kin_doc_comments
            WHERE org_id = ${orgId} AND record_id = ${recordId}),
          ${input.authorKind}, ${input.authorId}, ${input.askedByPersonId ?? null},
          ${input.body}, ${input.filesJson ?? "[]"}, ${input.requestHash}, ${now},
          ${input.codingAgentKey ?? null}, ${input.outsideSource ?? null}
        )
        RETURNING comment_id AS "commentId", record_id AS "recordId", seq,
          author_kind AS "authorKind", author_id AS "authorId",
          asked_by_person_id AS "askedByPersonId", body, files_json AS "filesJson",
          created_at AS "createdAt", removed_at AS "removedAt",
          removed_by_kind AS "removedByKind", removed_by_id AS "removedById",
          coding_agent_key AS "codingAgentKey", outside_source AS "outsideSource"`;
      for (const attachmentId of input.attachmentIds ?? []) {
        yield* sql`INSERT INTO kin_doc_comment_files (org_id, attachment_id, comment_id)
          VALUES (${orgId}, ${attachmentId}, ${commentId}) ON CONFLICT DO NOTHING`;
      }
      return inserted!;
    }),
  );
});
