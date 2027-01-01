import {
  AvalonAgentId,
  AvalonChatError,
  type AvalonChatId,
  type AvalonOrgId,
} from "@t3tools/contracts/avalonChat";
import type {
  AvalonGitHubBranchGuard,
  AvalonGitHubNotifyMode,
  AvalonGitHubRepo,
  AvalonGitHubRepoChoices,
  AvalonGitHubRepoSetInput,
  AvalonGitHubWatch,
} from "@t3tools/contracts/avalonConnections";
import { AVALON_SCOPE_OWNERS } from "@t3tools/contracts/avalonScopes";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { ENGINEERING_DOMAIN, liveLead } from "../lead/orgLeads.ts";
import { configuredRepositories, githubRepoOf } from "../memory/MemoryConfig.ts";
import { ownerLevelSql } from "../people/AvalonAccess.ts";
import { ownerZone } from "../work/recordRows.ts";

/**
 * What Avalon's GitHub watch stores: the repos the owner's login can push to (refreshed by the poll),
 * his per-repo switches, and how the last look went. Read by the poll, the Connections screen and
 * the agent's `avalon_github_watch`.
 */

/**
 * A repo the poll found, with what GitHub said of its account: its id, whether it is an
 * organisation, and whether the owner's login owns that organisation. Older rows hold only the first two fields.
 */
const KnownRepo = Schema.Struct({
  repo: Schema.String,
  fork: Schema.Boolean,
  id: Schema.optional(Schema.Int),
  ownerId: Schema.optional(Schema.Int),
  ownerOrg: Schema.optional(Schema.Boolean),
  ownerAdmin: Schema.optional(Schema.Boolean),
  /** The default branch, and whether the owner's login is an admin of the repo. */
  branch: Schema.optional(Schema.String),
  admin: Schema.optional(Schema.Boolean),
});
export type KnownRepo = typeof KnownRepo.Type;
const decodeIds = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(AvalonAgentId)));
const decodeKnown = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(KnownRepo)));

/** The repos the last poll found, as stored, memory repos left out. */
export const knownRepos = Effect.fn("AvalonGitHubWatchStore.knownRepos")(function* (
  orgId: AvalonOrgId,
) {
  const row = yield* watchRow(orgId);
  const memory = yield* memoryRepos;
  return Option.getOrElse(decodeKnown(row?.reposJson ?? "[]"), () => []).filter(
    (entry) => !memory.has(entry.repo.toLowerCase()),
  );
});

export interface WatchRow {
  readonly login: string | null;
  readonly startedAt: number;
  readonly notificationsModified: string | null;
  readonly eventsEtag: string | null;
  readonly nextAt: number;
  readonly checkedAt: number | null;
  readonly sinceAt: number;
  readonly problem: string | null;
  readonly reposJson: string | null;
  readonly reposAt: number | null;
}

export const watchRow = Effect.fn("AvalonGitHubWatchStore.row")(function* (orgId: AvalonOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<WatchRow>`SELECT login, started_at AS "startedAt",
      notifications_modified AS "notificationsModified", events_etag AS "eventsEtag",
      next_at AS "nextAt", checked_at AS "checkedAt", since_at AS "sinceAt", problem,
      repos_json AS "reposJson", repos_at AS "reposAt"
    FROM avalon_github_watch WHERE org_id = ${orgId} ORDER BY org_id`;
  return row;
});

/**
 * The repos Avalon keeps memory in, lowercased. Avalon opens its own memory PRs there, as its App or the
 * owner, so watching one would wake an agent for every memory write it makes.
 */
export const memoryRepos = Effect.gen(function* () {
  const memory = yield* configuredRepositories;
  return new Set(memory.flatMap((entry) => githubRepoOf(entry.repoUrl)?.toLowerCase() ?? []));
}).pipe(Effect.orElseSucceed(() => new Set<string>()));

export const isMemoryRepo = (repo: string) =>
  memoryRepos.pipe(Effect.map((memory) => memory.has(repo.trim().toLowerCase())));

const triageKey = (repo: string) => `triage-from:${repo}`;

export const triageIsOn = Effect.fn("AvalonGitHubWatchStore.triageIsOn")(function* (
  orgId: AvalonOrgId,
  repo: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ outcome: string }>`SELECT outcome FROM avalon_github_handled
    WHERE org_id = ${orgId} AND trigger_key = ${triageKey(repo.toLowerCase())} AND number = 0`;
  return row?.outcome === "on";
});

const triageRows = Effect.fn("AvalonGitHubWatchStore.triageRows")(function* (orgId: AvalonOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ repo: string; outcome: "on" | "off"; at: number }>`
    SELECT repo, outcome, at FROM avalon_github_handled
    WHERE org_id = ${orgId} AND number = 0 AND trigger_key >= 'triage-from:' AND trigger_key < 'triage-from;'
    ORDER BY repo`;
  return new Map(rows.map(({ repo, outcome, at }) => [repo, { outcome, at }]));
});

export const triageStates = Effect.fn("AvalonGitHubWatchStore.triageStates")(function* (
  orgId: AvalonOrgId,
  watched: ReadonlyArray<string>,
  now: number,
) {
  const rows = yield* triageRows(orgId);
  const [first, ...rest] = [...new Set(watched.map((repo) => repo.toLowerCase()))].filter(
    (repo) => !rows.has(repo),
  );
  if (first === undefined) return rows;
  const sql = yield* SqlClient.SqlClient;
  const row = (repo: string) => ({
    org_id: orgId,
    trigger_key: triageKey(repo),
    repo,
    number: 0,
    outcome: "on",
    at: now,
  });
  yield* sql`INSERT INTO avalon_github_handled ${sql.insert([row(first), ...rest.map(row)])}
    ON CONFLICT (org_id, trigger_key) DO NOTHING`;
  return yield* triageRows(orgId);
});

export const setTriage = Effect.fn("AvalonGitHubWatchStore.setTriage")(function* (
  orgId: AvalonOrgId,
  repo: string,
  on: boolean,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const normalized = repo.trim().toLowerCase();
  yield* sql`INSERT INTO avalon_github_handled (org_id, trigger_key, repo, number, outcome, at)
    VALUES (${orgId}, ${triageKey(normalized)}, ${normalized}, 0, ${on ? "on" : "off"}, ${now})
    ON CONFLICT (org_id, trigger_key) DO UPDATE SET outcome = excluded.outcome, at = excluded.at`;
});

const parseNotifyMode = (value: string | null | undefined): AvalonGitHubNotifyMode =>
  value === "check_in" || value === "chat" ? value : "github_only";

const repoPrefs = Effect.fn("AvalonGitHubWatchStore.repoPrefs")(function* (orgId: AvalonOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const prefs = yield* sql<{
    repo: string;
    watched: number | null;
    mentions: number;
    agentId: string | null;
    notifyMode: string | null;
    notifyChatId: string | null;
  }>`SELECT repo, watched, mentions, agent_id AS "agentId", notify_mode AS "notifyMode",
      notify_chat_id AS "notifyChatId"
    FROM avalon_github_repo_prefs WHERE org_id = ${orgId}
    ORDER BY repo`;
  return new Map(prefs.map((pref) => [pref.repo, pref]));
});

/** Per-repo routing preference: optional dedicated agent and notification target. */
export const repoRouting = Effect.fn("AvalonGitHubWatchStore.repoRouting")(function* (
  orgId: AvalonOrgId,
  repo: string,
) {
  const pref = (yield* repoPrefs(orgId)).get(repo.trim().toLowerCase());
  const mode = parseNotifyMode(pref?.notifyMode);
  if (
    mode === "chat" &&
    (!pref?.notifyChatId || !(yield* githubOwnerChat(orgId, pref.notifyChatId)))
  )
    return { agentId: pref?.agentId ?? null, notifyMode: "check_in" as const, notifyChatId: null };
  return {
    agentId: pref?.agentId ?? null,
    notifyMode: mode,
    notifyChatId: pref?.notifyChatId ?? null,
  };
});

const watching = (value: number | null | undefined) => value == null || value === 1;

/**
 * What `personId` can choose for a repo, and where each repo's news goes as things stand: a chat
 * the handling agent isn't in, or that others can read now, gets none (`githubNotifyChat`).
 */
export const withRepoChoices = Effect.fn("AvalonGitHubWatchStore.withChoices")(function* (
  orgId: AvalonOrgId,
  personId: string,
  repos: ReadonlyArray<AvalonGitHubRepo>,
) {
  const sql = yield* SqlClient.SqlClient;
  const agents = yield* sql<{
    agentId: AvalonAgentId;
    name: string;
  }>`SELECT l.agent_id AS "agentId",
      l.name FROM avalon_leads l
    JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
      AND a.role = 'lead' AND a.retired_at IS NULL
    WHERE l.org_id = ${orgId} ORDER BY l.name, l.agent_id`;
  const defaultAgentId =
    (yield* liveLead(sql, orgId, { prefer: ENGINEERING_DOMAIN }))?.agentId ?? null;
  const rows = yield* sql<{
    chatId: AvalonChatId;
    title: string | null;
    agentIds: string;
    mine: number;
  }>`SELECT c.chat_id AS "chatId", c.title,
      (SELECT json_group_array(m.agent_id) FROM avalon_chat_members m
        WHERE m.org_id = c.org_id AND m.chat_id = c.chat_id AND m.principal_kind = 'agent'
          AND m.left_at IS NULL) AS "agentIds",
      EXISTS (SELECT 1 FROM avalon_chat_members m WHERE m.org_id = c.org_id
        AND m.chat_id = c.chat_id AND m.person_id = ${personId} AND m.left_at IS NULL) AS mine
    FROM avalon_chats c
    WHERE c.org_id = ${orgId} AND c.kind <> 'direct' AND c.archived_at IS NULL
      AND c.task_record_id IS NULL
    ORDER BY c.title, c.chat_id`;
  const open: Array<Omit<(typeof rows)[number], "agentIds"> & { agentIds: Array<AvalonAgentId> }> =
    [];
  for (const row of rows) {
    const agentIds = Option.getOrElse(decodeIds(row.agentIds), () => []);
    if (agentIds.length > 0 && (yield* githubOwnerChat(orgId, row.chatId)))
      open.push({ ...row, agentIds: [...agentIds] });
  }
  return {
    repos: repos.map((repo): AvalonGitHubRepo => {
      const handler = agents.find((one) => one.agentId === repo.agentId)?.agentId ?? defaultAgentId;
      const { notifyChatId, ...rest } = repo;
      const live = open.some(
        (chat) =>
          chat.chatId === notifyChatId && handler !== null && chat.agentIds.includes(handler),
      );
      return repo.notifyMode !== "chat" || live
        ? { ...repo, agentId: handler }
        : { ...rest, agentId: handler, notifyMode: "check_in" };
    }),
    choices: {
      defaultAgentId,
      agents,
      chats: open.flatMap(({ chatId, title, agentIds, mine }) =>
        mine === 1 && title !== null ? [{ chatId, title, agentIds }] : [],
      ),
    } satisfies AvalonGitHubRepoChoices,
  };
});

/** Every repo the poll found, with the owner's switches applied; sorted by name. Never memory. */
export const repoList = Effect.fn("AvalonGitHubWatchStore.repos")(function* (
  orgId: AvalonOrgId,
  now?: number,
) {
  const known = yield* knownRepos(orgId);
  const byRepo = yield* repoPrefs(orgId);
  const repos = known
    .map((entry): AvalonGitHubRepo => {
      const pref = byRepo.get(entry.repo.toLowerCase());
      return {
        repo: entry.repo,
        fork: entry.fork,
        watched: watching(pref?.watched),
        mentions: pref?.mentions === 1,
        ...(pref?.agentId ? { agentId: pref.agentId } : {}),
        notifyMode: parseNotifyMode(pref?.notifyMode),
        ...(pref?.notifyChatId ? { notifyChatId: pref.notifyChatId } : {}),
      };
    })
    .toSorted((a, b) => a.repo.localeCompare(b.repo));
  const states = yield* triageStates(
    orgId,
    repos.filter((repo) => repo.watched).map((repo) => repo.repo),
    now ?? (yield* Clock.currentTimeMillis),
  );
  return repos.map((repo) => ({
    ...repo,
    triage: states.get(repo.repo.toLowerCase())?.outcome !== "off",
  }));
});

/** As saved; `review` goes out as `open` with `needsReview`, which a phone older than it ignores. */
export type GuardState = AvalonGitHubBranchGuard["state"] | "review";

export interface GuardRow {
  readonly repo: string;
  readonly branch: string;
  readonly state: GuardState;
  readonly problem: AvalonGitHubBranchGuard["problem"] | null;
  readonly byAvalon: number;
  readonly avalonRulesetId: number | null;
}

/** What the last refresh read of each repo's default branch, by lowercased repo. */
export const guardRows = Effect.fn("AvalonGitHubWatchStore.guards")(function* (orgId: AvalonOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<GuardRow>`SELECT repo, branch, state, problem, by_avalon AS "byAvalon",
      avalon_ruleset_id AS "avalonRulesetId"
    FROM avalon_github_branch_guards WHERE org_id = ${orgId} ORDER BY repo`;
  return new Map(rows.map((row) => [row.repo, row]));
});

/** Each watched repo with its default branch's protection, once a refresh has read it. */
export const withGuards = Effect.fn("AvalonGitHubWatchStore.withGuards")(function* (
  orgId: AvalonOrgId,
  repos: ReadonlyArray<AvalonGitHubRepo>,
) {
  const guards = yield* guardRows(orgId);
  return repos.map((repo): AvalonGitHubRepo => {
    const row = repo.watched ? guards.get(repo.repo.toLowerCase()) : undefined;
    return row === undefined
      ? repo
      : {
          ...repo,
          guard: {
            state: row.state === "review" ? "open" : row.state,
            branch: row.branch,
            byAvalon: row.byAvalon === 1,
            ...(row.state === "review" ? { needsReview: true } : {}),
            ...(row.problem === null || row.problem === undefined ? {} : { problem: row.problem }),
          },
        };
  });
});

/** The accounts the company's repos are under (the owner's login, his organisations), by name. */
export const companyAccounts = Effect.fn("AvalonGitHubWatchStore.companyAccounts")(function* (
  orgId: AvalonOrgId,
) {
  const accounts = new Map<string, string>();
  for (const entry of yield* knownRepos(orgId)) {
    const account = entry.repo.split("/")[0] ?? "";
    if (account !== "" && !accounts.has(account.toLowerCase()))
      accounts.set(account.toLowerCase(), account);
  }
  return [...accounts.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, name]) => name);
});

/** A repo of the company's (the owner's or his organisations', where he can push), if it is one. */
export const companyRepo = Effect.fn("AvalonGitHubWatchStore.companyRepo")(function* (
  orgId: AvalonOrgId,
  repo: string,
) {
  return (yield* repoList(orgId)).find(
    (entry) => entry.repo.toLowerCase() === repo.trim().toLowerCase(),
  );
});

/** A company repo under the owner's login or an organisation it owns, not one it only belongs to. */
export const ownRepo = Effect.fn("AvalonGitHubWatchStore.ownRepo")(function* (
  orgId: AvalonOrgId,
  repo: string,
) {
  const named = repo.trim().toLowerCase();
  const own = (yield* knownRepos(orgId)).some(
    (entry) =>
      entry.repo.toLowerCase() === named && (entry.ownerOrg === false || entry.ownerAdmin === true),
  );
  return own ? yield* companyRepo(orgId, repo) : undefined;
});

export const isWatchedRepo = Effect.fn("AvalonGitHubWatchStore.isWatchedRepo")(function* (
  orgId: AvalonOrgId,
  repo: string,
) {
  const named = repo.trim().toLowerCase();
  const found = (yield* knownRepos(orgId)).some((entry) => entry.repo.toLowerCase() === named);
  return found && watching((yield* repoPrefs(orgId)).get(named)?.watched);
});

/** GitHub wakes may carry owner context. Recheck the live audience inside the send transaction. */
export const githubOwnerChat = Effect.fn("AvalonGitHubWatchStore.ownerChat")(function* (
  orgId: AvalonOrgId,
  chatId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [chat] = yield* sql`SELECT 1 FROM avalon_chats c
    WHERE c.org_id = ${orgId} AND c.chat_id = ${chatId} AND c.archived_at IS NULL
      AND c.task_record_id IS NULL
      AND (c.scope_id IS NULL OR c.scope_id = ${AVALON_SCOPE_OWNERS} OR c.scope_id LIKE 'private:%')
      AND NOT EXISTS (SELECT 1 FROM avalon_chat_members m
        WHERE m.org_id = c.org_id AND m.chat_id = c.chat_id AND m.left_at IS NULL
          AND m.principal_kind = 'person' AND NOT ${sql.literal(ownerLevelSql("m.org_id", "m.person_id"))})`;
  return chat !== undefined;
});

export const setRepo = Effect.fn("AvalonGitHubWatchStore.setRepo")(function* (
  input: AvalonGitHubRepoSetInput,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql.withTransaction(
    Effect.gen(function* () {
      if (input.repo === null) {
        yield* sql`UPDATE avalon_github_handled SET at = ${now}
        WHERE org_id = ${input.orgId} AND trigger_key LIKE 'triage-from:%'
        AND repo IN (SELECT repo FROM avalon_github_repo_prefs WHERE org_id = ${input.orgId} AND watched = 0)`;
        yield* sql`UPDATE avalon_github_repo_prefs SET watched = NULL, updated_at = ${now}
        WHERE org_id = ${input.orgId}`;
        return;
      }
      const repo = input.repo.trim().toLowerCase();
      if (input.agentId != null) {
        const [lead] = yield* sql`SELECT 1 FROM avalon_leads l
          JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
            AND a.retired_at IS NULL
          WHERE l.org_id = ${input.orgId} AND l.agent_id = ${input.agentId}`;
        if (lead === undefined)
          return yield* new AvalonChatError({
            reason: "not_found",
            message: "That agent doesn't exist or is retired.",
          });
      }
      if (input.triage !== undefined) {
        yield* setTriage(input.orgId, repo, input.triage, now);
      } else if (input.watched === true) {
        yield* sql`UPDATE avalon_github_handled SET at = ${now}
        WHERE org_id = ${input.orgId} AND trigger_key = ${triageKey(repo)}
        AND EXISTS (SELECT 1 FROM avalon_github_repo_prefs
          WHERE org_id = ${input.orgId} AND repo = ${repo} AND watched = 0)`;
      }
      const watched = input.watched === undefined ? null : input.watched ? 1 : 0;
      const mentions = input.mentions === undefined ? null : input.mentions ? 1 : 0;
      const agentId = input.agentId === undefined ? null : input.agentId;
      const notifyMode = input.notifyMode === undefined ? null : input.notifyMode;
      const notifyChatId = input.notifyChatId === undefined ? null : input.notifyChatId;
      const [saved] = yield* sql<{
        mode: string | null;
        chat: string | null;
      }>`INSERT INTO avalon_github_repo_prefs (org_id, repo, watched, mentions, agent_id, notify_mode, notify_chat_id, updated_at)
      VALUES (${input.orgId}, ${repo}, ${watched}, ${mentions ?? 0}, ${agentId}, ${notifyMode}, ${notifyChatId}, ${now})
      ON CONFLICT (org_id, repo) DO UPDATE SET
        watched = CASE WHEN ${input.watched === undefined ? 1 : 0} = 1 THEN watched ELSE excluded.watched END,
        mentions = CASE WHEN ${input.mentions === undefined ? 1 : 0} = 1 THEN mentions ELSE excluded.mentions END,
        agent_id = CASE WHEN ${input.agentId === undefined ? 1 : 0} = 1 THEN agent_id ELSE excluded.agent_id END,
        notify_mode = CASE WHEN ${input.notifyMode === undefined ? 1 : 0} = 1 THEN notify_mode ELSE excluded.notify_mode END,
        notify_chat_id = CASE WHEN ${input.notifyChatId === undefined ? 1 : 0} = 1 THEN notify_chat_id ELSE excluded.notify_chat_id END,
        updated_at = excluded.updated_at RETURNING notify_mode AS mode, notify_chat_id AS chat`;
      if (
        (input.notifyMode === "chat" || input.notifyChatId !== undefined) &&
        (saved?.mode === "chat" || saved?.chat != null) &&
        (!saved?.chat || !(yield* githubOwnerChat(input.orgId, saved.chat)))
      )
        return yield* new AvalonChatError({
          reason: "not_allowed",
          message: "Choose an active chat that only owners can read.",
        });
    }),
  );
  return yield* repoList(input.orgId, now);
});

/** "Watching: N repos · last checked … · 3 things handled today"; undefined before the first look. */
export const watchSummary = Effect.fn("AvalonGitHubWatchStore.summary")(function* (
  orgId: AvalonOrgId,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const row = yield* watchRow(orgId);
  if (row === undefined) return undefined;
  const zone = yield* ownerZone(orgId);
  const midnight = DateTime.toEpochMillis(
    DateTime.startOf(DateTime.makeZonedUnsafe(now, { timeZone: zone }), "day"),
  );
  const [handled] = yield* sql<{ count: number }>`SELECT COUNT(*) AS count
    FROM avalon_github_handled WHERE org_id = ${orgId} AND outcome = 'woke' AND at >= ${midnight}`;
  const watched = (yield* repoList(orgId)).filter((repo) => repo.watched);
  const guards = yield* guardRows(orgId);
  return {
    repos: watched.length,
    checkedAt: row.checkedAt,
    handledToday: handled?.count ?? 0,
    problem: row.problem,
    open: watched.filter((repo) => {
      const state = guards.get(repo.repo.toLowerCase())?.state;
      return state === "open" || state === "review";
    }).length,
  } satisfies AvalonGitHubWatch;
});
