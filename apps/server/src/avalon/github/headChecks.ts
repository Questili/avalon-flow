import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { WEEK_MS } from "../durations.ts";
import { escapeMarkdown } from "../lead/routines.ts";
import { FAILED, AvalonGitHubApi } from "./GitHubWatch.ts";

const decodeRuns = Schema.decodeUnknownOption(
  Schema.Struct({
    total_count: Schema.optional(Schema.Int),
    check_runs: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        status: Schema.String,
        conclusion: Schema.NullOr(Schema.String),
      }),
    ),
  }),
);
const decodeStatuses = Schema.decodeUnknownOption(
  Schema.Struct({
    total_count: Schema.Int,
    statuses: Schema.Array(
      Schema.Struct({
        context: Schema.String,
        state: Schema.Literals(["success", "failure", "error", "pending"]),
      }),
    ),
  }),
);
const decodeActions = Schema.decodeUnknownOption(Schema.Struct({ enabled: Schema.Boolean }));

export type HeadChecks =
  | {
      readonly _tag: "done";
      readonly passed: number;
      readonly failed: readonly string[];
      readonly failedCount?: number;
    }
  | { readonly _tag: "running"; readonly done: number; readonly total: number }
  | { readonly _tag: "none" }
  | { readonly _tag: "unavailable" };

export const checksAt = Effect.fn("AvalonGitHubChecks.at")(
  function* (
    _orgId: AvalonOrgId,
    repo: string,
    headSha: string,
  ): Effect.fn.Return<HeadChecks, never, AvalonGitHubApi> {
    const api = yield* AvalonGitHubApi;
    const commit = `repos/${repo}/commits/${headSha}`;
    const [runAnswer, statusAnswer] = yield* Effect.all(
      [
        api.call({ path: `${commit}/check-runs?per_page=100` }),
        api.call({ path: `${commit}/status?per_page=100` }),
      ],
      { concurrency: 2 },
    );
    if (
      [runAnswer, statusAnswer].some(
        (answer) =>
          answer.status !== 200 || answer.truncated || /rel="next"/.test(answer.headers.link ?? ""),
      )
    )
      return { _tag: "unavailable" };
    const decodedRuns = decodeRuns(runAnswer.body);
    const decodedStatuses = decodeStatuses(statusAnswer.body);
    if (Option.isNone(decodedRuns) || Option.isNone(decodedStatuses))
      return { _tag: "unavailable" };
    const { check_runs: runs, total_count: runCount = runs.length } = decodedRuns.value;
    const { statuses, total_count: statusCount } = decodedStatuses.value;
    if (runCount !== runs.length || statusCount !== statuses.length) return { _tag: "unavailable" };
    const total = runCount + statusCount;
    if (total === 0) return { _tag: "none" };
    const done =
      runs.filter((run) => run.status === "completed").length +
      statuses.filter((status) => status.state !== "pending").length;
    if (done !== total) return { _tag: "running", done, total };
    const passed =
      runs.filter((run) => run.conclusion === "success").length +
      statuses.filter((status) => status.state === "success").length;
    const failed = [
      ...runs.filter((run) => FAILED.has(run.conclusion ?? "")).map((run) => run.name),
      ...statuses
        .filter((status) => status.state === "failure" || status.state === "error")
        .map((status) => status.context),
    ];
    return {
      _tag: "done",
      passed,
      failed: failed.slice(0, 20),
      ...(failed.length > 20 ? { failedCount: failed.length } : {}),
    };
  },
  Effect.catchDefect(() => Effect.succeed<HeadChecks>({ _tag: "unavailable" })),
);

// A check's name can come from an outsider's own workflow file.
const NAME_MAX = 80;

export const checksLine = (checks: HeadChecks, headSha: string, showNames: boolean) => {
  const at = `Checks at ${headSha.slice(0, 7)}:`;
  switch (checks._tag) {
    case "done": {
      if (checks.failed.length === 0) return `${at} ${checks.passed} passed.`;
      const counts = `${at} ${checks.passed} passed, ${checks.failedCount ?? checks.failed.length} failed`;
      if (!showNames) return `${counts}.`;
      const names = checks.failed
        .map((name) => {
          const one = name.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, " ").trim();
          const chars = [...one];
          return escapeMarkdown(
            chars.length > NAME_MAX ? `${chars.slice(0, NAME_MAX - 1).join("")}…` : one,
          );
        })
        .join(", ");
      return `${counts} (${names}).`;
    }
    case "running":
      return `${at} ${checks.done} of ${checks.total} finished; this review didn't wait for the rest.`;
    case "none":
      return `${at} none ran on this change.`;
    case "unavailable":
      return `${at} Avalon Flow couldn't read them.`;
  }
};

export const checkAuthorLinked = Effect.fn("AvalonGitHubChecks.authorLinked")(
  function* (orgId: AvalonOrgId, author: string) {
    const sql = yield* SqlClient.SqlClient;
    const [linked] = yield* sql`SELECT 1 FROM avalon_people WHERE org_id = ${orgId}
    AND removed_at IS NULL AND lower(github_login) = lower(${author}) LIMIT 1`;
    return linked !== undefined;
  },
  Effect.orElseSucceed(() => false),
);

export const CHECKS_OFFER =
  "This repository has no checks set up, so no tests ran. I can open a pull request that adds them so they run on GitHub; say if you want it.";

const checksOff = (repo: string) =>
  `Checks aren't running on ${repo}, so no tests ran. You can turn them on in [its Actions settings](https://github.com/${repo}/settings/actions).`;

const seenKey = (repo: string) => `checks-seen:${repo.toLowerCase()}`;
const offKey = (repo: string) => `checks-off:${repo.toLowerCase()}`;

/** Notes what a reviewed change's checks say of its repository; whether `claimChecksWords` may have words for it. */
export const checksFollowUp = Effect.fn("AvalonGitHubChecks.followUp")(
  function* (input: {
    readonly orgId: AvalonOrgId;
    readonly repo: string;
    readonly checks: HeadChecks;
  }) {
    const { orgId, repo, checks } = input;
    const sql = yield* SqlClient.SqlClient;
    const now = yield* Clock.currentTimeMillis;
    const key = seenKey(repo);
    const slug = repo.toLowerCase();
    if (checks._tag === "done" || checks._tag === "running") {
      yield* sql`INSERT INTO avalon_github_handled (org_id, trigger_key, repo, number, outcome, at)
        VALUES (${orgId}, ${key}, ${slug}, 0, 'checks-seen', ${now})
        ON CONFLICT (org_id, trigger_key) DO UPDATE SET at = MAX(at, excluded.at)`;
      yield* sql`DELETE FROM avalon_github_handled
        WHERE org_id = ${orgId} AND trigger_key = ${offKey(repo)}`;
      return false;
    }
    const api = yield* AvalonGitHubApi;
    const disabled = yield* api.call({ path: `repos/${repo}/actions/permissions` }).pipe(
      Effect.map(
        (answer) =>
          answer.status === 200 &&
          !answer.truncated &&
          Option.exists(decodeActions(answer.body), (permissions) => !permissions.enabled),
      ),
      Effect.catchDefect(() => Effect.succeed(false)),
    );
    const [last] = yield* sql<{ at: number }>`SELECT at FROM avalon_github_handled
      WHERE org_id = ${orgId} AND trigger_key = ${key}`;
    const wentQuiet = checks._tag === "none" && last !== undefined && last.at < now - WEEK_MS;
    if (!disabled && !wentQuiet) return checks._tag === "none" && last === undefined;
    yield* sql`INSERT INTO avalon_github_handled (org_id, trigger_key, repo, number, outcome, at)
      VALUES (${orgId}, ${offKey(repo)}, ${slug}, 0, 'checks-off', ${now})
      ON CONFLICT (org_id, trigger_key) DO NOTHING`;
    return true;
  },
  Effect.catch((error) =>
    Effect.logWarning("Avalon couldn't update the checks follow-up", { error: error._tag }).pipe(
      Effect.as(false),
    ),
  ),
);

/**
 * What a chat says of a repository whose checks didn't run, once: that they went off, until they
 * run again, or for one that never had any, the offer to add them.
 */
export const claimChecksWords = Effect.fn("AvalonGitHubChecks.claimWords")(function* (
  orgId: AvalonOrgId,
  repo: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const slug = repo.toLowerCase();
  const now = yield* Clock.currentTimeMillis;
  const off = yield* sql`UPDATE avalon_github_handled SET outcome = 'checks-off-told'
    WHERE org_id = ${orgId} AND trigger_key = ${offKey(repo)} AND outcome = 'checks-off'
    RETURNING trigger_key`;
  if (off.length > 0) return checksOff(repo);
  const offered =
    yield* sql`INSERT INTO avalon_github_handled (org_id, trigger_key, repo, number, outcome, at)
    SELECT ${orgId}, ${`checks-offered:${slug}`}, ${slug}, 0, 'checks-offered', ${now}
    WHERE NOT EXISTS (
      SELECT 1 FROM avalon_github_handled WHERE org_id = ${orgId}
        AND trigger_key IN (${seenKey(repo)}, ${offKey(repo)})
    )
    ON CONFLICT (org_id, trigger_key) DO NOTHING RETURNING trigger_key`;
  return offered.length > 0 ? CHECKS_OFFER : undefined;
});
