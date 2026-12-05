import { KinChatError, KinRecordKey, TrimmedNonEmptyString } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { effectiveAudience } from "../lead/Audience.ts";
import { OUTSIDE_REFUSAL, outsideRead } from "../lead/OutsideContent.ts";
import { toolAdmitted } from "../lead/SharedTools.ts";
import { KIN_OWNER_LEVEL, seenBy, viewerOfPeople } from "../work/teamView.ts";
import { isWatchedRepo } from "./githubWatchStore.ts";
import { maySeeInChat } from "./reviewAsk.ts";
import { TurnEvent } from "../lead/eventIds.ts";
import { KinRecords } from "../work/KinRecords.ts";
import type { Lead } from "../work/leadWork.ts";
import { sourceOf, viewOf, viewWriter, writerFor } from "../work/leadWork.ts";

const githubItem = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/(issues|pull)\/([1-9][0-9]*)\/?$/i;

const ReviewComment = Schema.Struct({
  path: TrimmedNonEmptyString.check(Schema.isMaxLength(500)),
  line: Schema.Int.check(Schema.isGreaterThan(0)),
  body: TrimmedNonEmptyString.check(Schema.isMaxLength(4_000)),
});
export const ReviewInput = Schema.Struct({
  repo: Schema.String.annotate({ description: "owner/name." }),
  number: Schema.Int.check(Schema.isGreaterThan(0)),
  body: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(30_000))),
  event: Schema.optional(Schema.Literals(["COMMENT", "REQUEST_CHANGES"])),
  comments: Schema.optional(Schema.Array(ReviewComment).check(Schema.isMaxLength(50))),
  sourceEventId: TurnEvent,
});
export const ReviewResult = Schema.Struct({
  status: Schema.Literal("posted"),
  url: Schema.optional(Schema.String),
  next: Schema.String,
});
export const LinkInput = Schema.Struct({
  entry: KinRecordKey,
  url: TrimmedNonEmptyString.annotate({ description: "A GitHub issue or pull request URL." }),
  sourceEventId: TurnEvent,
});
export const LinkResult = Schema.Struct({ entry: Schema.String, linked: Schema.String });

const sharedRepoRefusal = new KinChatError({
  reason: "not_allowed",
  message:
    "Only a pull request on a watched repo everyone here can see can be linked. Nothing changed.",
});
const outsideRefusal = new KinChatError({ reason: "not_allowed", message: OUTSIDE_REFUSAL });
const entryNotFound = new KinChatError({
  reason: "not_found",
  message: "Avalon Flow record not found.",
});

/** Links a GitHub issue or PR to a Work entry; the merge or close then closes the entry. */
export const linkGithubItem = Effect.fn("KinGitHubLink.link")(function* (
  lead: Lead,
  input: typeof LinkInput.Type,
) {
  const match = githubItem.exec(input.url.trim());
  if (match === null)
    return yield* new KinChatError({
      reason: "invalid_state",
      message: "That isn't a GitHub issue or pull request URL.",
    });
  const issue = match[2]!.toLowerCase() === "issues";
  const number = Number(match[3]);
  const repo = match[1]!;
  const url = `https://github.com/${repo}/${issue ? "issues" : "pull"}/${number}`;
  const sql = yield* SqlClient.SqlClient;
  const shared = (yield* effectiveAudience(lead)) === "shared";
  if (shared) {
    if (yield* outsideRead(lead)) return yield* outsideRefusal;
    if (issue || !(yield* isWatchedRepo(lead.orgId, repo))) return yield* sharedRepoRefusal;
    if (!(yield* maySeeInChat(lead, repo))) return yield* sharedRepoRefusal;
  }
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      if (!(yield* toolAdmitted(lead, "kin_github_link", input))) return yield* sharedRepoRefusal;
      const view = yield* viewOf(lead);
      if (view !== undefined) {
        if (yield* outsideRead(lead)) return yield* outsideRefusal;
        yield* sourceOf(lead, input.sourceEventId);
        if (!shared || !(yield* isWatchedRepo(lead.orgId, repo))) return yield* sharedRepoRefusal;
      }
      const viewer = view === undefined ? KIN_OWNER_LEVEL : viewerOfPeople(view.people);
      const [entry] = yield* sql<{ recordId: string; key: string }>`SELECT
          record_id AS "recordId", key
        FROM kin_records r WHERE r.org_id = ${lead.orgId} AND r.key = ${input.entry}
        ${view === undefined ? sql`` : sql`AND r.register_id = 'work'`}
        AND ${seenBy(sql, viewer)}
        ORDER BY record_id`;
      if (entry === undefined) return yield* entryNotFound;
      const writer = yield* writerFor(lead);
      yield* (yield* KinRecords).link(
        lead.orgId,
        view === undefined ? writer : viewWriter(writer, view),
        entry.recordId,
        {
          kind: issue ? "url" : "pull_request",
          target: url,
          relation: "relates",
          label: issue ? `Issue #${number}` : `PR #${number}`,
        },
      );
      return { entry: entry.key, linked: url };
    }),
  );
});
