import type { AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { iso } from "./recordRows.ts";

const PAGE = 200;

/** Posts kept from when agents ran social accounts, oldest first, without the service's own ids. */
export const socialPostsFor = (orgId: AvalonOrgId) =>
  Stream.paginate({ at: -1, id: "" }, (after: { at: number; id: string }) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const rows = yield* sql<{
        postId: string;
        kind: string;
        account: string;
        whereText: string | null;
        caption: string;
        media: string | null;
        atMs: number;
        state: string;
        confirmedAt: number | null;
        url: string | null;
        reason: string | null;
        createdAt: number;
      }>`SELECT s.post_id AS "postId", s.kind, s.where_text AS "whereText", s.caption,
          CASE WHEN s.group_id IS NOT NULL AND g.group_id IS NULL THEN 'A removed account'
            WHEN g.party_id IS NULL THEN 'Our own' ELSE COALESCE(r.title, 'A client') END AS account,
          json_extract(s.media_json, '$.name') AS media, s.at_ms AS "atMs", s.state,
          s.confirmed_at AS "confirmedAt", s.url, s.reason, s.created_at AS "createdAt"
        FROM avalon_social_posts s
        LEFT JOIN avalon_social_groups g ON g.org_id = s.org_id AND g.group_id = s.group_id
        LEFT JOIN avalon_records r ON r.org_id = g.org_id AND r.record_id = g.party_id
        WHERE s.org_id = ${orgId} AND (s.at_ms, s.post_id) > (${after.at}, ${after.id})
        ORDER BY s.at_ms, s.post_id LIMIT ${PAGE}`;
      const last = rows.at(-1);
      return [
        rows,
        rows.length < PAGE || last === undefined
          ? Option.none()
          : Option.some({ at: last.atMs, id: last.postId }),
      ] as const;
    }),
  ).pipe(
    Stream.map(({ postId: _, whereText: where, atMs, confirmedAt, createdAt, ...post }) => {
      const at = iso(atMs);
      return {
        row: {
          ...post,
          where,
          at,
          confirmedAt: confirmedAt === null ? null : iso(confirmedAt),
          createdAt: iso(createdAt),
        },
        text: [
          `# ${at} · ${post.state} · ${[post.account, where].filter(Boolean).join(", ")}`,
          post.caption,
          post.media && `Media: ${post.media}`,
          post.url && `Posted at ${post.url}`,
          post.reason,
        ]
          .filter(Boolean)
          .join("\n"),
      };
    }),
  );
