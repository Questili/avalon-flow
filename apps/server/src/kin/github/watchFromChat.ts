import { KinChatError, TrimmedNonEmptyString } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { SHARED_REFUSAL } from "../lead/Audience.ts";
import { OUTSIDE_REFUSAL, outsideToolAllowed } from "../lead/OutsideContent.ts";
import { toolAdmitted } from "../lead/SharedTools.ts";
import type { Lead } from "../work/leadWork.ts";
import { knownWatchOwner, setRepo } from "./githubWatchStore.ts";
import { maySeeInChat } from "./reviewAsk.ts";

export const WatchInput = Schema.Struct({
  repo: Schema.optional(TrimmedNonEmptyString.annotate({ description: "owner/name" })),
  watch: Schema.optional(Schema.Boolean),
  mentions: Schema.optional(Schema.Boolean),
  triage: Schema.optional(Schema.Boolean),
});

const watchOwnerRefusal = new KinChatError({
  reason: "not_allowed",
  message:
    "Avalon Flow can only start watching repos everyone here can see under a GitHub account it already watches. The owner adds new GitHub accounts in Settings, Connections. Nothing changed.",
});
export const watchFromChat = Effect.fn("KinGitHubWatch.fromChat")(function* (
  lead: Lead,
  input: typeof WatchInput.Type,
) {
  if (
    input.repo === undefined ||
    input.watch !== true ||
    input.mentions !== undefined ||
    input.triage !== undefined
  )
    return yield* new KinChatError({
      reason: "not_allowed",
      message:
        "You can ask to start watching a named repo here. Listing repos or changing other watch settings needs the owner's chat. Nothing changed.",
    });
  const named = input.repo.toLowerCase();
  const repo = yield* knownWatchOwner(lead.orgId, named);
  if (repo === undefined || !(yield* maySeeInChat(lead, repo))) return yield* watchOwnerRefusal;
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      if (!(yield* toolAdmitted(lead, "kin_github_watch", input)))
        return yield* new KinChatError({ reason: "not_allowed", message: SHARED_REFUSAL });
      if (!(yield* outsideToolAllowed(lead, "kin_github_watch", input)))
        return yield* new KinChatError({
          reason: "not_allowed",
          message: OUTSIDE_REFUSAL,
        });
      if ((yield* knownWatchOwner(lead.orgId, named)) !== repo) return yield* watchOwnerRefusal;
      const changed = yield* setRepo(
        { orgId: lead.orgId, repo: named, watched: true },
        yield* Clock.currentTimeMillis,
      );
      return { repos: changed.filter((entry) => entry.repo === repo) };
    }),
  );
});
