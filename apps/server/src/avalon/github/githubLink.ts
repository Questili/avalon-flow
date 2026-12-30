import { AvalonChatError, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { chatAsker, effectiveAudience } from "../lead/Audience.ts";
import { toolAdmitted } from "../lead/SharedTools.ts";
import {
  canPersonSeeRecord,
  recordTitle,
  resolveRecordForViewer,
  whoFor,
} from "../spaceEngine/service/chatRefs.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { kindWords } from "../spaceEngine/service/words.ts";
import { isWatchedRepo } from "./githubWatchStore.ts";
import { maySeeInChat } from "./reviewAsk.ts";
import { TurnEvent } from "../lead/eventIds.ts";
import type { Lead } from "../work/leadWork.ts";
import { sourceOf, viewOf } from "../work/leadWork.ts";

const githubItem = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/(issues|pull)\/([1-9][0-9]*)\/?$/i;

const ReviewComment = Schema.Struct({
  path: TrimmedNonEmptyString.check(Schema.isMaxLength(500)),
  line: Schema.Int.check(Schema.isGreaterThan(0)),
  body: TrimmedNonEmptyString,
});
export const ReviewInput = Schema.Struct({
  repo: Schema.String.annotate({ description: "owner/name." }),
  number: Schema.Int.check(Schema.isGreaterThan(0)),
  body: Schema.optional(TrimmedNonEmptyString),
  event: Schema.optional(Schema.Literals(["COMMENT", "REQUEST_CHANGES"])),
  comments: Schema.optional(Schema.Array(ReviewComment)),
  sourceEventId: TurnEvent,
});
export const ReviewResult = Schema.Struct({
  status: Schema.Literal("posted"),
  url: Schema.optional(Schema.String),
  next: Schema.String,
});
export const LinkInput = Schema.Struct({
  entry: TrimmedNonEmptyString.pipe(Schema.annotateEncoded({ description: "From space_find." })),
  url: TrimmedNonEmptyString.pipe(
    Schema.annotateEncoded({ description: "A GitHub issue or pull request URL." }),
  ),
  sourceEventId: TurnEvent,
});
export const LinkResult = Schema.Struct({ entry: Schema.String, linked: Schema.String });

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const sharedRepoRefusal = new AvalonChatError({
  reason: "not_allowed",
  message:
    "Only a pull request on a watched repo everyone here can see can be linked. Nothing changed.",
});
const entryNotFound = new AvalonChatError({
  reason: "not_found",
  message: "Avalon Flow record not found.",
});

/**
 * Puts a GitHub issue or PR address in a record's own web link field, as the person asking. When
 * it merges or closes, the record makes the move its definition marks for that.
 */
/**
 * A check-in or a Space's own automation woke the turn and nobody asked in it. What it wants
 * changed in a Space waits for a tap, as it does by `space_do`.
 */
const wokenByItself = Effect.fn("AvalonGitHubLink.wokenByItself")(function* (lead: Lead) {
  if ((yield* chatAsker(lead)) !== null) return false;
  const sql = yield* SqlClient.SqlClient;
  const woke = yield* sql`SELECT 1 FROM avalon_events WHERE org_id = ${lead.orgId}
    AND agent_id = ${lead.agentId} AND wakeup_id = ${lead.wakeupId} AND tag = 'pulse' LIMIT 1`;
  return woke.length > 0;
});

export const linkGithubItem = Effect.fn("AvalonGitHubLink.link")(function* (
  lead: Lead,
  input: typeof LinkInput.Type,
) {
  const match = githubItem.exec(input.url.trim());
  if (match === null) return yield* invalid("That isn't a GitHub issue or pull request URL.");
  const issue = match[2]!.toLowerCase() === "issues";
  const repo = match[1]!;
  const url = `https://github.com/${repo}/${issue ? "issues" : "pull"}/${Number(match[3])}`;
  const orgId = AvalonOrgId.make(lead.orgId);
  const sql = yield* SqlClient.SqlClient;
  const shared = (yield* effectiveAudience(lead)) === "shared";
  if (shared) {
    if (issue || !(yield* isWatchedRepo(orgId, repo))) return yield* sharedRepoRefusal;
    if (!(yield* maySeeInChat(lead, repo))) return yield* sharedRepoRefusal;
  }
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      if (!(yield* toolAdmitted(lead, "avalon_github_link", input)))
        return yield* sharedRepoRefusal;
      const view = yield* viewOf(lead);
      if (view !== undefined) {
        yield* sourceOf(lead, input.sourceEventId);
        if (!shared || !(yield* isWatchedRepo(orgId, repo))) return yield* sharedRepoRefusal;
      }
      const asker = view === undefined ? lead.ownerPersonId : yield* chatAsker(lead);
      if (asker === null) return yield* entryNotFound;
      const store = yield* spaceStore();
      const company = yield* store.company(orgId);
      const who = yield* whoFor(orgId, asker);
      const record = yield* resolveRecordForViewer(orgId, who, input.entry, company);
      if (record === undefined) return yield* entryNotFound;
      for (const personId of view?.people ?? [])
        if (!(yield* canPersonSeeRecord(orgId, personId, record.id))) return yield* entryNotFound;
      const { cKind, row } = record;
      const { many } = kindWords(record.kind, cKind.d);
      const field = Object.values(cKind.fields).find((one) => one.d.as === "web" && !one.d.auto);
      if (field === undefined)
        return yield* invalid(`${many} have no field for a web link, so nothing was linked.`);
      if (field.d.tap || (yield* wokenByItself(lead)))
        return yield* invalid(
          `Links on ${many} wait for a person's tap. Set ${field.name} with space_do instead.`,
        );
      const held = [row.cells[field.name] ?? []].flat().map(String);
      if (held.includes(url)) return { entry: record.id, linked: url };
      if (!field.d.many && held.some((one) => one !== ""))
        return yield* invalid(
          `${recordTitle(cKind, row)} already links to ${held[0]}. Ask before replacing it.`,
        );
      const done = yield* store.act(orgId, who, {
        requestId: `github-link:${lead.wakeupId}:${record.id}:${url.toLowerCase()}`,
        via: `turn:${lead.wakeupId}`,
        commands: [
          {
            do: "edit",
            id: record.id,
            rev: row.rev,
            with: { [field.name]: field.d.many ? [...held, url] : url },
          },
        ],
      });
      if (!("ok" in done))
        return yield* invalid(`Nothing was linked. ${"no" in done ? done.no : ""}`.trim());
      return { entry: record.id, linked: url };
    }),
  );
});
