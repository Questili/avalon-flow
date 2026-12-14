import type { KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { mediaOf, ownerLevelGroups, OWN_LABEL } from "../social/rows.ts";
import { iso } from "./recordRows.ts";

const PAGE = 200;

/**
 * Social's posts, oldest first, as owner-level people see them on cards: what each says, its
 * state, the account it went to and when. The service's ids, keys and digests stay out.
 */
export const socialPostsFor = (orgId: KinOrgId) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      // Only owner-level callers reach this, as for Social's own pages.
      const labels = new Map(
        (yield* ownerLevelGroups(orgId)).map((group) => [group.groupId, group.label] as const),
      );
      return Stream.paginate({ at: -1, id: "" }, (after: { at: number; id: string }) =>
        sql<{
          postId: string;
          kind: string;
          groupId: string | null;
          whereText: string | null;
          caption: string;
          mediaJson: string | null;
          atMs: number;
          state: string;
          confirmedAt: number | null;
          url: string | null;
          reason: string | null;
          createdAt: number;
        }>`SELECT post_id AS "postId", kind, group_id AS "groupId", where_text AS "whereText",
            caption, media_json AS "mediaJson", at_ms AS "atMs", state,
            confirmed_at AS "confirmedAt", url, reason, created_at AS "createdAt"
          FROM kin_social_posts WHERE org_id = ${orgId} AND (at_ms, post_id) > (${after.at}, ${after.id})
          ORDER BY at_ms, post_id LIMIT ${PAGE}`.pipe(
          Effect.map((rows) => {
            const last = rows.at(-1);
            return [
              rows,
              rows.length < PAGE || last === undefined
                ? Option.none()
                : Option.some({ at: last.atMs, id: last.postId }),
            ] as const;
          }),
        ),
      ).pipe(
        Stream.map((post) => {
          const account =
            post.groupId === null ? OWN_LABEL : (labels.get(post.groupId) ?? "A removed account");
          const media = mediaOf(post)?.name ?? null;
          const at = iso(post.atMs);
          return {
            row: {
              kind: post.kind,
              state: post.state,
              account,
              where: post.whereText,
              at,
              caption: post.caption,
              media,
              confirmedAt: post.confirmedAt === null ? null : iso(post.confirmedAt),
              url: post.url,
              reason: post.reason,
              createdAt: iso(post.createdAt),
            },
            text: [
              `# ${at} · ${post.state} · ${[account, post.whereText].filter(Boolean).join(", ")}`,
              post.caption,
              media && `Media: ${media}`,
              post.url && `Posted at ${post.url}`,
              post.reason,
            ]
              .filter(Boolean)
              .join("\n"),
          };
        }),
      );
    }),
  );
