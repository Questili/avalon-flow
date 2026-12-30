import {
  AvalonAgentId,
  AvalonChatError,
  type AvalonChatId,
  AvalonMessageId,
  AvalonOrgId,
  type AvalonPersonId,
  type AvalonWakeupId,
} from "@t3tools/contracts/avalonChat";
import {
  githubWakeHasShell,
  AvalonEvent,
  AvalonEventId,
  type AvalonGithubTrigger,
} from "@t3tools/contracts/avalonLead";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import {
  rateLimitTag,
  retryAtFrom,
} from "@t3tools/source-control-github/server/GitHubRequestPolicy";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import { ServerConfig } from "../../config.ts";
import * as Scheduler from "../../scheduling/Scheduler.ts";
import { tellOwners, untell } from "../bell/bell.ts";
import { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { pullRequestAbout } from "../questions/rules.ts";
import { AvalonGitHubLogin, SIGN_IN_NEWS } from "../connections/GitHubLogin.ts";
import { AvalonServer } from "../AvalonServer.ts";
import { turnChat } from "../lead/Audience.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import { ENGINEERING_DOMAIN, liveLead } from "../lead/orgLeads.ts";
import { followPull, type PullEvent } from "../work/githubEntries.ts";
import { agentPostLines, signed } from "./agentMark.ts";
import { headKey, receiptOf } from "./boundReview.ts";
import { notice, postedLine, UNFINISHED } from "./askedFor.ts";
import { AGENT_POSTS_FILE, GH_APP_FOLDER } from "./ghSign.ts";
import {
  type DecideContext,
  decideTriggers,
  GITHUB_TRIGGER_WORD,
  isAgentsOwn,
  isTriage,
  isWakeLabel,
  TRIAGE_REPLIES,
  triageReplies,
  type ThreadComment,
  type ThreadSnapshot,
  type Trigger,
} from "./githubTriggers.ts";
import { checkGuards } from "./branchGuard.ts";
import {
  companyRepo,
  knownRepos,
  type KnownRepo,
  repoList,
  triageIsOn,
  triageStates,
  watchRow,
  type WatchRow,
} from "./githubWatchStore.ts";
import { gitHubApp } from "./AvalonGitHubApp.ts";
import { reviewText } from "./reviewDiff.ts";
import { AvalonGitHubHook } from "./appHook.ts";
import {
  checkAuthorLinked,
  checksAt,
  checksFollowUp,
  checksLine,
  claimChecksWords,
} from "./headChecks.ts";
import { HOUR_MS, MINUTE_MS } from "../durations.ts";
import { agentWorkLimits } from "../agentWorkLimits.ts";
import { iso } from "../dayText.ts";

/**
 * Watches GitHub with the owner's own login: notifications and his own events, both conditional, so
 * an unchanged look costs no rate limit. Each trigger is stored once, in the same transaction as the
 * event that wakes an agent, so a restart or a re-read never handles it twice. What Avalon posts itself
 * goes out as its GitHub App where the App is installed (`AvalonGitHubApp.ts`).
 */

const DEFAULT_INTERVAL_MS = MINUTE_MS;
const RETRY_MS = 5 * MINUTE_MS;
const REPOS_EVERY_MS = 6 * HOUR_MS;
/** Re-read a little before the last look, so a comment GitHub lists late is still seen. */
const OVERLAP_MS = 5 * MINUTE_MS;
/** How long an agent's sent text is known as its own. */
const POSTS_KEPT_MS = 7 * 24 * HOUR_MS;
/**
 * Only cap-note rows are pruned: their key names an hour no look meets again. Every other handled
 * row stays, since a look can re-meet any old trigger (GitHub relists an edited comment; a look
 * after downtime reads back), and that row is what stops it waking an agent twice.
 */
const HANDLED_KEPT_MS = 30 * 24 * HOUR_MS;
const PRUNE_EVERY_MS = 24 * HOUR_MS;
const THREADS_PER_LOOK = 30;
const AGENT_PULLS_PER_LOOK = 20;
/**
 * Replies an agent makes in one issue or PR in an hour before it stops and says so: a loop guard on
 * someone else's repo, which holds whatever the host's limits say (`loopGuarded`).
 */
export const PER_THREAD_HOURLY = 5;
// A runaway exchange between agents must stop even when the host disables work limits.
const COMPANY_THREAD_HOURLY = 20;
export const DIFF_CAP = 30_000;
/** A moved head is re-reviewed once nothing has changed on the PR for this long. */
const STILL_MS = 5 * MINUTE_MS;
/** How long after Avalon's last review of a repo's PR the watch still lists that repo's PRs. */
const REVIEWED_KEPT_MS = 30 * 24 * HOUR_MS;
const LIST_PAGE = 100;
const REPOS_MAX = 500;
const REPOS_PER_PAGE = 30;
const REPOS_FALLBACK_PER_PAGE = 10;
const EVENTS_MAX = 100;
const EVENTS_PER_PAGE = 30;
const EVENTS_FALLBACK_PER_PAGE = 10;
const CHECKS_MAX = 100;
const CHECKS_PER_PAGE = 20;
const CHECKS_FALLBACK_PER_PAGE = 5;
const COMMENTS_MAX = 100;
const COMMENTS_PER_PAGE = 30;
const COMMENTS_FALLBACK_PER_PAGE = 10;
/** How long a repo whose reviewed PRs were all closed goes unlisted. */
const IDLE_KEPT_MS = 30 * MINUTE_MS;
/** How long GitHub's answer on who can write to a repo is used before it is asked again. */
const PERMISSION_KEPT_MS = 10 * MINUTE_MS;

/** What the owner reads, in the agent's chat with them, when a public thread's loop guard stops it. */
export const guardLine = {
  hourly: (agent: string, ref: string, url: string, limit = PER_THREAD_HOURLY) =>
    `${agent} stopped answering on ${ref} for now: an agent works on one GitHub thread at most ${limit} times an hour, and it has. It said so there; /${GITHUB_TRIGGER_WORD} on the thread starts it again after the hour: ${url}`,
  replies: (agent: string, ref: string, url: string) =>
    `${agent} stopped answering on ${ref}: an agent replies on a new issue at most ${TRIAGE_REPLIES} times after its first comment, and it has. The ${GITHUB_TRIGGER_WORD} label or /${GITHUB_TRIGGER_WORD} on the issue starts work on it: ${url}`,
};

export const capNote = (count: number) =>
  `I've replied ${count} times here in an hour, so I'm stopping for now; say /${GITHUB_TRIGGER_WORD} again to continue.`;

export interface ApiAnswer {
  /** 0 when gh couldn't reach GitHub or holds no login. */
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: unknown;
  readonly text: string;
  /** gh's output was cut at Avalon's limit: the body is only its start. */
  readonly truncated?: true;
}

const parseJson = (text: string): { readonly ok: boolean; readonly value: unknown } => {
  try {
    return { ok: true, value: text.trim() === "" ? null : JSON.parse(text) };
  } catch {
    return { ok: false, value: null };
  }
};

/**
 * `gh api -i` output: status line, headers, a blank line, then the body. Its stdout and stderr
 * arrive together, and on an error gh writes `gh: <message> (HTTP <status>)` to stderr straight
 * after the body with no newline, so the body is the JSON before the first such line.
 */
export const parseGhApi = (out: string): ApiAnswer => {
  const start = out.search(/^HTTP\/\S+\s+\d{3}/m);
  const response = start > 0 ? out.slice(start) : out;
  const split = /\r?\n\r?\n/.exec(response);
  const head = split === null ? response : response.slice(0, split.index);
  const text = split === null ? "" : response.slice(split.index + split[0].length);
  const status = /^HTTP\/\S+\s+(\d{3})/.exec(head);
  if (status === null) return { status: 0, headers: {}, body: null, text: out };
  const headers: Record<string, string> = {};
  for (const line of head.split(/\r?\n/).slice(1)) {
    const at = line.indexOf(":");
    if (at > 0) headers[line.slice(0, at).trim().toLowerCase()] = line.slice(at + 1).trim();
  }
  let body = parseJson(text);
  for (let at = text.indexOf("gh: "); !body.ok && at >= 0; at = text.indexOf("gh: ", at + 1))
    body = parseJson(text.slice(0, at));
  return { status: Number(status[1]), headers, body: body.value, text };
};

export interface ApiRequest {
  readonly method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  readonly path: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: unknown;
}

/** GitHub's REST API as the connected owner. Tests give it `fakeGitHub.ts`. */
export class AvalonGitHubApi extends Context.Service<
  AvalonGitHubApi,
  {
    readonly connected: () => Effect.Effect<{
      readonly login: string;
      readonly orgs: ReadonlyArray<string>;
    } | null>;
    readonly call: (request: ApiRequest) => Effect.Effect<ApiAnswer>;
  }
>()("t3/avalon/github/GitHubWatch/AvalonGitHubApi") {}

/** Through the owner's `gh` login, reached through Avalon's services as the MCP tools reach it. */
export const ghApiLayer = Layer.effect(
  AvalonGitHubApi,
  Effect.gen(function* () {
    const direct = yield* Effect.serviceOption(AvalonGitHubLogin);
    const avalon = yield* Effect.serviceOption(AvalonServer);
    const login = Option.orElse(direct, () =>
      Option.flatMap(avalon, (server) =>
        Option.flatMap(server.services, (services) =>
          Context.getOption(services, AvalonGitHubLogin),
        ),
      ),
    );
    return AvalonGitHubApi.of({
      connected: Effect.fn("AvalonGitHubApi.connected")(function* () {
        if (Option.isNone(login) || !(yield* login.value.connected())) return null;
        const account = yield* login.value.account();
        return account === null ? null : { login: account.login, orgs: account.orgs };
      }),
      call: Effect.fn("AvalonGitHubApi.call")(function* (request) {
        if (Option.isNone(login)) return { status: 0, headers: {}, body: null, text: "" };
        const args = ["api", "-i", "--method", request.method ?? "GET"];
        for (const [name, value] of Object.entries(request.headers ?? {}))
          args.push("-H", `${name}: ${value}`);
        args.push(request.path);
        if (request.body !== undefined) args.push("--input", "-");
        const run = yield* login.value.gh(
          args,
          request.body === undefined ? undefined : toJson(request.body),
        );
        const answer = parseGhApi(run.out);
        return run.truncated === true ? { ...answer, truncated: true as const } : answer;
      }),
    });
  }),
);

const SIGNED_OUT = "GitHub signed Avalon Flow out. Reconnect GitHub in Settings → Connections.";
/** The plain words for a failed look, and how to fix it. */
const problemOf = (answer: ApiAnswer) => {
  if (answer.status === 401 || /bad credentials|HTTP 401/i.test(answer.text)) return SIGNED_OUT;
  if (answer.status === 403 || answer.status === 404)
    return "This GitHub login can't read notifications. Reconnect GitHub, or use a token with the repo and notifications scopes.";
  if (answer.status === 0)
    return "Avalon Flow couldn't reach GitHub just now. It tries again in a few minutes.";
  return `GitHub answered ${answer.status}. Avalon Flow tries again in a few minutes.`;
};

/**
 * GitHub's own reason for refusing a post, from its answer's JSON `message` and `errors`, such as
 * "Validation Failed: Body is too long (maximum is 65536 characters)". Never headers.
 */
const gitHubReason = (answer: ApiAnswer): string | undefined => {
  const body = answer.body;
  if (typeof body !== "object" || body === null) return undefined;
  const errors = Reflect.get(body, "errors");
  const parts = [
    Reflect.get(body, "message"),
    ...(Array.isArray(errors)
      ? errors.map((error: unknown) =>
          typeof error === "object" && error !== null ? Reflect.get(error, "message") : error,
        )
      : []),
  ]
    .filter((part): part is string => typeof part === "string")
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter((part) => part !== "");
  return parts.length === 0 ? undefined : parts.join(": ");
};

/** Why GitHub didn't take a post, in plain words. Nothing retries a post, so none is promised. */
const postProblem = (what: string, answer: ApiAnswer) => {
  if (answer.status === 401 || /bad credentials|HTTP 401/i.test(answer.text))
    return `GitHub didn't post the ${what}: it signed Avalon Flow out. The owner reconnects GitHub in Settings → Connections.`;
  if (answer.status === 0)
    return `Avalon Flow couldn't reach GitHub, so the ${what} wasn't posted.`;
  const reason = answer.status >= 400 && answer.status < 500 ? gitHubReason(answer) : undefined;
  return reason === undefined
    ? `GitHub didn't post the ${what} (HTTP ${answer.status}).`
    : `GitHub didn't post the ${what}. It said: ${reason} (HTTP ${answer.status}).`;
};

const Login = Schema.Struct({ login: Schema.String, type: Schema.optional(Schema.String) });
const Notification = Schema.Struct({
  reason: Schema.String,
  updated_at: Schema.optional(Schema.String),
  repository: Schema.Struct({ full_name: Schema.String }),
  subject: Schema.Struct({ type: Schema.String, url: Schema.NullOr(Schema.String) }),
});
const OwnEvent = Schema.Struct({
  type: Schema.String,
  repo: Schema.Struct({ name: Schema.String }),
  created_at: Schema.String,
  payload: Schema.Struct({
    issue: Schema.optional(Schema.Struct({ number: Schema.Int })),
    pull_request: Schema.optional(Schema.Struct({ number: Schema.Int })),
    number: Schema.optional(Schema.Int),
  }),
});
const RepoEntry = Schema.Struct({
  id: Schema.optional(Schema.Int),
  full_name: Schema.String,
  fork: Schema.Boolean,
  owner: Schema.Struct({
    login: Schema.String,
    id: Schema.optional(Schema.Int),
    type: Schema.optional(Schema.String),
  }),
  default_branch: Schema.optional(Schema.String),
  permissions: Schema.optional(
    Schema.Struct({ push: Schema.Boolean, admin: Schema.optional(Schema.Boolean) }),
  ),
});
const Issue = Schema.Struct({
  number: Schema.Int,
  title: Schema.String,
  body: Schema.NullOr(Schema.String),
  user: Schema.NullOr(Login),
  author_association: Schema.String,
  state: Schema.String,
  labels: Schema.Array(Schema.Struct({ name: Schema.String })),
  created_at: Schema.String,
  html_url: Schema.String,
  closed_at: Schema.optional(Schema.NullOr(Schema.String)),
  pull_request: Schema.optional(Schema.Unknown),
});
const Pull = Schema.Struct({
  draft: Schema.optional(Schema.Boolean),
  merged: Schema.optional(Schema.NullOr(Schema.Boolean)),
  requested_reviewers: Schema.optional(Schema.Array(Schema.Unknown)),
  requested_teams: Schema.optional(Schema.Array(Schema.Unknown)),
  head: Schema.Struct({
    ref: Schema.String,
    sha: Schema.String,
    repo: Schema.NullOr(Schema.Struct({ full_name: Schema.String })),
  }),
  base: Schema.Struct({ ref: Schema.String, sha: Schema.optional(Schema.String) }),
  updated_at: Schema.optional(Schema.String),
  additions: Schema.optional(Schema.Int),
  deletions: Schema.optional(Schema.Int),
  changed_files: Schema.optional(Schema.Int),
});
const Comment = Schema.Struct({
  id: Schema.Int,
  body: Schema.NullOr(Schema.String),
  user: Schema.NullOr(Login),
  author_association: Schema.String,
  created_at: Schema.String,
  path: Schema.optional(Schema.String),
  line: Schema.optional(Schema.NullOr(Schema.Int)),
});
const Permission = Schema.Struct({
  permission: Schema.String,
  role_name: Schema.optional(Schema.String),
});
const IssueEvent = Schema.Struct({
  event: Schema.String,
  actor: Schema.NullOr(Login),
  label: Schema.optional(Schema.Struct({ name: Schema.String })),
});
const CheckRuns = Schema.Struct({
  total_count: Schema.optional(Schema.Int),
  check_runs: Schema.Array(
    Schema.Struct({ name: Schema.String, conclusion: Schema.NullOr(Schema.String) }),
  ),
});
interface ChecksEtagEntry {
  readonly perPage: number;
  readonly page: number;
  readonly etag: string;
}
const ChecksEtagPayload = Schema.Struct({
  v: Schema.Literal(1),
  pages: Schema.Array(
    Schema.Struct({
      perPage: Schema.Int,
      page: Schema.Int,
      etag: Schema.String,
    }),
  ),
});
const decodeChecksEtagPayload = Schema.decodeUnknownOption(
  Schema.fromJsonString(ChecksEtagPayload),
);
const encodeChecksEtagPayload = Schema.encodeSync(Schema.fromJsonString(ChecksEtagPayload));

const parseChecksEtags = (raw: string | null): ReadonlyArray<ChecksEtagEntry> => {
  if (raw === null || raw === "") return [];
  if (raw.startsWith("{")) {
    const decoded = decodeChecksEtagPayload(raw);
    if (Option.isNone(decoded)) return [];
    return decoded.value.pages.filter(
      (entry) => entry.perPage > 0 && entry.page > 0 && entry.etag !== "",
    );
  }
  return [{ perPage: CHECKS_PER_PAGE, page: 1, etag: raw }];
};

const formatChecksEtags = (pages: ReadonlyArray<ChecksEtagEntry>): string | null => {
  if (pages.length === 0) return null;
  const [first] = pages;
  if (
    pages.length === 1 &&
    first !== undefined &&
    first.perPage === CHECKS_PER_PAGE &&
    first.page === 1
  )
    return first.etag;
  return encodeChecksEtagPayload({ v: 1, pages });
};
const decodeNotifications = Schema.decodeUnknownOption(Schema.Array(Notification));
const decodeEvents = Schema.decodeUnknownOption(Schema.Array(OwnEvent));
const decodeRepos = Schema.decodeUnknownOption(Schema.Array(RepoEntry));
const decodeMemberships = Schema.decodeUnknownOption(
  Schema.Array(
    Schema.Struct({ role: Schema.String, organization: Schema.Struct({ login: Schema.String }) }),
  ),
);
const decodeIssue = Schema.decodeUnknownOption(Issue);
const decodePull = Schema.decodeUnknownOption(Pull);
const decodeReviewPull = Schema.decodeUnknownOption(
  Schema.Struct({ ...Pull.fields, user: Schema.optional(Schema.NullOr(Login)) }),
);
const decodeOpenIssues = Schema.decodeUnknownOption(Schema.Array(Issue));
const decodeIssueSearch = Schema.decodeUnknownOption(
  Schema.Struct({
    items: Schema.Array(Schema.Struct({ ...Issue.fields, repository_url: Schema.String })),
  }),
);
const decodeComments = Schema.decodeUnknownOption(Schema.Array(Comment));
const decodeChecks = Schema.decodeUnknownOption(CheckRuns);
const decodePermission = Schema.decodeUnknownOption(Permission);
const linear = Schema.is(
  Schema.Struct({
    total_commits: Schema.Int,
    commits: Schema.Array(Schema.Struct({ parents: Schema.Tuple([Schema.Unknown]) })),
  }),
);
const decodeCompare = Schema.decodeUnknownOption(Schema.Struct({ status: Schema.String }));
const decodeIssueEvents = Schema.decodeUnknownOption(Schema.Array(IssueEvent));
const OpenPullNode = Schema.Struct({
  number: Schema.Int,
  isDraft: Schema.Boolean,
  updatedAt: Schema.String,
  headRefOid: Schema.String,
  author: Schema.NullOr(Schema.Struct({ login: Schema.String })),
});
const OpenPullsGraphQL = Schema.Struct({
  data: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        repository: Schema.NullOr(
          Schema.Struct({
            pullRequests: Schema.Struct({
              pageInfo: Schema.Struct({ hasNextPage: Schema.Boolean }),
              nodes: Schema.NullOr(Schema.Array(Schema.NullOr(OpenPullNode))),
            }),
          }),
        ),
      }),
    ),
  ),
  errors: Schema.optional(Schema.Array(Schema.Unknown)),
});
const decodeOpenPullsGraphQL = Schema.decodeUnknownOption(OpenPullsGraphQL);

const OPEN_PULLS_BY_UPDATED_QUERY = `query($owner: String!, $name: String!, $first: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequests(states: OPEN, first: $first, orderBy: { field: UPDATED_AT, direction: DESC }) {
      pageInfo { hasNextPage }
      nodes {
        number
        isDraft
        updatedAt
        headRefOid
        author { login }
      }
    }
  }
}`;

const OPEN_PULLS_BY_CREATED_QUERY = `query($owner: String!, $name: String!, $first: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequests(states: OPEN, first: $first, orderBy: { field: CREATED_AT, direction: DESC }) {
      pageInfo { hasNextPage }
      nodes {
        number
        isDraft
        updatedAt
        headRefOid
        author { login }
      }
    }
  }
}`;

export interface OpenPullSummary {
  readonly number: number;
  readonly draft: boolean;
  readonly updatedAt: string;
  readonly headSha: string;
  readonly authorLogin: string | undefined;
}

export interface OpenPullPage {
  readonly pulls: ReadonlyArray<OpenPullSummary>;
  readonly hasNextPage: boolean;
}

/**
 * Lists open pull requests via GraphQL with only the fields needed for head tracking and review
 * asks, avoiding REST's ~20 KB/PR payload that exceeds AvalonGitHubLogin's 512 KB output cap.
 */
export const listOpenPulls = Effect.fn("AvalonGitHubWatch.listOpenPulls")(function* (
  api: Pick<AvalonGitHubApi["Service"], "call">,
  repo: string,
  options: { readonly orderBy: "UPDATED_AT" | "CREATED_AT"; readonly limit: number },
): Effect.fn.Return<Option.Option<OpenPullPage>> {
  const parts = repo.split("/");
  const [owner, name] = parts;
  if (
    parts.length !== 2 ||
    owner === undefined ||
    name === undefined ||
    owner === "" ||
    name === "" ||
    owner === "." ||
    owner === ".." ||
    name === "." ||
    name === ".."
  )
    return Option.none();
  const answer = yield* api.call({
    method: "POST",
    path: "graphql",
    body: {
      query:
        options.orderBy === "UPDATED_AT"
          ? OPEN_PULLS_BY_UPDATED_QUERY
          : OPEN_PULLS_BY_CREATED_QUERY,
      variables: { owner, name, first: options.limit },
    },
  });
  if (answer.status !== 200 || answer.truncated === true) return Option.none();
  const decoded = decodeOpenPullsGraphQL(answer.body);
  if (Option.isNone(decoded) || (decoded.value.errors?.length ?? 0) > 0) return Option.none();
  const repository = decoded.value.data?.repository;
  if (repository === undefined || repository === null) return Option.none();
  const pulls: ReadonlyArray<OpenPullSummary> = (repository.pullRequests.nodes ?? []).flatMap(
    (node) =>
      node === null
        ? []
        : [
            {
              number: node.number,
              draft: node.isDraft,
              updatedAt: node.updatedAt,
              headSha: node.headRefOid,
              authorLogin: node.author?.login,
            },
          ],
  );
  return Option.some({
    pulls,
    hasNextPage: repository.pullRequests.pageInfo.hasNextPage,
  });
});
const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const decodeEvent = Schema.decodeUnknownEffect(AvalonEvent);

export const FAILED = new Set([
  "failure",
  "timed_out",
  "cancelled",
  "action_required",
  "startup_failure",
]);
const parsed = (text: string) => {
  const at = Date.parse(text);
  return Number.isFinite(at) ? at : 0;
};

const eventIdOf = (orgId: string, key: string) =>
  AvalonEventId.make(
    `github_${Array.from(new TextEncoder().encode(`${orgId.length}:${orgId}${key}`), (byte) => byte.toString(16).padStart(2, "0")).join("")}`,
  );

interface Thread {
  readonly repo: string;
  readonly number: number;
  reviewRequested: boolean;
  /** When GitHub last said something happened on it, where a notification or event says. */
  activeAt?: number;
}

const gitHubRateLimit = (
  { status, headers, text }: ApiAnswer,
  errors?: Parameters<typeof rateLimitTag>[0]["graphqlErrors"],
) =>
  rateLimitTag({
    status,
    headers,
    body: text,
    ...(errors?.length ? { graphqlErrors: errors } : {}),
  });

export const isGitHubRateLimited = (...asked: Parameters<typeof gitHubRateLimit>) =>
  gitHubRateLimit(...asked) !== undefined;

export const refusedFor = (answer: ApiAnswer, now: number) => {
  const limit = gitHubRateLimit(answer);
  return limit && { until: retryAtFrom({ _tag: limit, headers: answer.headers }, now) };
};

const retryFailedRead = Effect.fn("AvalonGitHubWatch.retryFailedRead")(function* (
  answer: ApiAnswer,
  endpoint: string,
) {
  const { status } = answer;
  if (status === 0 || (status >= 500 && status < 600) || isGitHubRateLimited(answer)) return true;
  if (status !== 404 && status !== 410)
    yield* Effect.logWarning("Avalon skipped an unreadable GitHub response", { endpoint, status });
  return false;
});

const readCommentPages = Effect.fn("AvalonGitHubWatch.readComments")(function* (
  get: (path: string) => Effect.Effect<ApiAnswer>,
  endpoint: string,
  since?: number,
  firstPage = 1,
) {
  const collected: Array<typeof Comment.Type> = [];
  let scanned = 0;
  let incomplete = false;
  const maxPages = Math.ceil(COMMENTS_MAX / COMMENTS_PER_PAGE);
  const subPagesPerPage = COMMENTS_PER_PAGE / COMMENTS_FALLBACK_PER_PAGE;
  const suffix = since === undefined ? "" : `&since=${iso(since)}`;
  for (let page = firstPage; page < firstPage + maxPages && scanned < COMMENTS_MAX; page++) {
    const answer = yield* get(`${endpoint}?per_page=${COMMENTS_PER_PAGE}&page=${page}${suffix}`);
    if (answer.truncated === true) {
      yield* Effect.logWarning(
        "AvalonGitHubWatch.readComments: comments response truncated; retrying page with smaller page size",
        {
          endpoint,
          page,
          perPage: COMMENTS_PER_PAGE,
          fallbackPerPage: COMMENTS_FALLBACK_PER_PAGE,
        },
      );
      const startSub = (page - 1) * subPagesPerPage + 1;
      const endSub = page * subPagesPerPage;
      let stop = false;
      for (let sub = startSub; sub <= endSub && scanned < COMMENTS_MAX; sub++) {
        const subAnswer = yield* get(
          `${endpoint}?per_page=${COMMENTS_FALLBACK_PER_PAGE}&page=${sub}${suffix}`,
        );
        if (subAnswer.truncated === true) {
          yield* Effect.logWarning(
            "AvalonGitHubWatch.readComments: comments response still truncated at fallback page size; retrying single items",
            { endpoint, page: sub, perPage: COMMENTS_FALLBACK_PER_PAGE },
          );
          const startItem = (sub - 1) * COMMENTS_FALLBACK_PER_PAGE + 1;
          const endItem = sub * COMMENTS_FALLBACK_PER_PAGE;
          for (let item = startItem; item <= endItem && scanned < COMMENTS_MAX; item++) {
            const itemAnswer = yield* get(`${endpoint}?per_page=1&page=${item}${suffix}`);
            if (itemAnswer.truncated === true) {
              yield* Effect.logWarning(
                "AvalonGitHubWatch.readComments: single comment still truncated at per_page=1; skipping item",
                { endpoint, page: item },
              );
              scanned += 1;
              continue;
            }
            const itemDecoded =
              itemAnswer.status === 200 ? decodeComments(itemAnswer.body) : Option.none();
            if (Option.isNone(itemDecoded)) {
              incomplete = yield* retryFailedRead(itemAnswer, endpoint);
              stop = true;
              break;
            }
            if (itemDecoded.value.length === 0) {
              stop = true;
              break;
            }
            for (const comment of itemDecoded.value) {
              if (scanned >= COMMENTS_MAX) break;
              scanned += 1;
              collected.push(comment);
            }
          }
          if (stop) break;
          continue;
        }
        const decoded = subAnswer.status === 200 ? decodeComments(subAnswer.body) : Option.none();
        if (Option.isNone(decoded)) {
          incomplete = yield* retryFailedRead(subAnswer, endpoint);
          stop = true;
          break;
        }
        for (const comment of decoded.value) {
          if (scanned >= COMMENTS_MAX) break;
          scanned += 1;
          collected.push(comment);
        }
        if (decoded.value.length < COMMENTS_FALLBACK_PER_PAGE) {
          stop = true;
          break;
        }
      }
      if (stop) break;
      continue;
    }
    const decoded = answer.status === 200 ? decodeComments(answer.body) : Option.none();
    if (Option.isNone(decoded)) {
      incomplete = yield* retryFailedRead(answer, endpoint);
      break;
    }
    for (const comment of decoded.value) {
      if (scanned >= COMMENTS_MAX) break;
      scanned += 1;
      collected.push(comment);
    }
    if (decoded.value.length < COMMENTS_PER_PAGE) break;
  }
  // The cap falls partway through a page. Re-read that page next time, deduplicating by comment id.
  const capped = scanned >= COMMENTS_MAX;
  return {
    comments: collected,
    incomplete: incomplete || capped,
    nextPage: capped ? firstPage + Math.floor(scanned / COMMENTS_PER_PAGE) : firstPage,
  };
});

const pullEvent = (issue: typeof Issue.Type, pull: typeof Pull.Type): PullEvent | undefined => {
  if (pull.merged === true) return { did: "merged", at: "" };
  if (issue.state !== "open") return { did: "closed", at: issue.closed_at ?? "" };
  const asked = [...(pull.requested_reviewers ?? []), ...(pull.requested_teams ?? [])];
  return asked.length > 0 && pull.draft !== true
    ? { did: "review_asked", at: pull.head.sha }
    : undefined;
};

type CommentPages = Partial<Record<ThreadComment["kind"], number>>;

/** Only transient failures leave a thread unread, since a retry holds the whole org's cursors. */
export const readThread = Effect.fn("AvalonGitHubWatch.snapshot")(function* (
  get: (path: string) => Effect.Effect<ApiAnswer>,
  thread: Thread,
  since: number,
  pages: CommentPages = {},
) {
  const base = `repos/${thread.repo}`;
  const issuePath = `${base}/issues/${thread.number}`;
  const issueAnswer = yield* get(issuePath);
  const refused = refusedFor(issueAnswer, yield* Clock.currentTimeMillis);
  if (refused !== undefined) return { refused };
  const issue = issueAnswer.status === 200 ? decodeIssue(issueAnswer.body) : Option.none();
  if (Option.isNone(issue))
    return (yield* retryFailedRead(issueAnswer, issuePath)) ? undefined : { thread: undefined };
  const pull = issue.value.pull_request !== undefined;
  let pullFacts: Option.Option<typeof Pull.Type> = Option.none();
  let pullTag: string | undefined;
  if (pull) {
    const pullPath = `${base}/pulls/${thread.number}`;
    const answer = yield* get(pullPath);
    const pullRefused = refusedFor(answer, yield* Clock.currentTimeMillis);
    if (pullRefused !== undefined) return { refused: pullRefused };
    pullFacts = answer.status === 200 ? decodePull(answer.body) : Option.none();
    if (Option.isNone(pullFacts))
      return (yield* retryFailedRead(answer, pullPath)) ? undefined : { thread: undefined };
    pullTag = answer.headers.etag;
  }
  const comments: ThreadComment[] = [];
  const nextPages: CommentPages = {};
  let commentsIncomplete = false;
  for (const kind of pull ? (["issue", "review"] as const) : (["issue"] as const)) {
    const result = yield* readCommentPages(
      get,
      `${base}/${kind === "issue" ? "issues" : "pulls"}/${thread.number}/comments`,
      since,
      pages[kind],
    );
    nextPages[kind] = result.nextPage;
    if (result.incomplete) commentsIncomplete = true;
    for (const comment of result.comments)
      comments.push({
        id: comment.id,
        kind,
        body: comment.body ?? "",
        author: comment.user?.login ?? "ghost",
        bot: comment.user?.type === "Bot",
        association: comment.author_association,
        createdAt: parsed(comment.created_at),
        ...(comment.path === undefined ? {} : { path: comment.path }),
        ...(comment.line === undefined || comment.line === null ? {} : { line: comment.line }),
      });
  }
  const facts = Option.getOrUndefined(pullFacts);
  return {
    merged: facts?.merged === true,
    event: facts === undefined ? undefined : pullEvent(issue.value, facts),
    pullTag,
    commentsIncomplete,
    nextPages,
    thread: {
      repo: thread.repo,
      number: thread.number,
      item: pull ? "pull" : "issue",
      url: issue.value.html_url,
      title: issue.value.title,
      body: issue.value.body ?? "",
      author: issue.value.user?.login ?? "ghost",
      authorBot: issue.value.user?.type === "Bot",
      association: issue.value.author_association,
      open: issue.value.state === "open",
      draft: facts?.draft === true,
      createdAt: parsed(issue.value.created_at),
      labels: issue.value.labels.map((label) => label.name),
      ...(facts === undefined
        ? {}
        : {
            pull: {
              files: facts.changed_files ?? 0,
              additions: facts.additions ?? 0,
              deletions: facts.deletions ?? 0,
              headRef: facts.head.ref,
              baseRef: facts.base.ref,
              headSha: facts.head.sha,
              ...(facts.base.sha === undefined ? {} : { baseSha: facts.base.sha }),
              fork: (facts.head.repo?.full_name ?? "").toLowerCase() !== thread.repo.toLowerCase(),
              ...(facts.updated_at === undefined ? {} : { updatedAt: parsed(facts.updated_at) }),
            },
          }),
      comments,
      reviewRequested: thread.reviewRequested,
    } satisfies ThreadSnapshot,
  };
});

const WRITE_ROLES: ReadonlySet<string> = new Set(["admin", "maintain", "write"]);

/**
 * Whether GitHub says `login` can write to `repo` (write, maintain or admin): who is inside the
 * company, never the author association. Undefined when GitHub didn't say, which is outside.
 */
export const writesTo = Effect.fn("AvalonGitHubWatch.writesTo")(function* (
  get: (path: string) => Effect.Effect<ApiAnswer>,
  repo: string,
  login: string,
) {
  const answer = yield* get(`repos/${repo}/collaborators/${encodeURIComponent(login)}/permission`);
  const found = answer.status === 200 ? decodePermission(answer.body) : Option.none();
  if (Option.isNone(found)) return undefined;
  return WRITE_ROLES.has(found.value.permission) || WRITE_ROLES.has(found.value.role_name ?? "");
});

/** The latest applier of each active wake label, newest first, from the first page of events. */
const labelActors = Effect.fn("AvalonGitHubWatch.labelActor")(function* (
  get: (path: string) => Effect.Effect<ApiAnswer>,
  { repo, number, labels }: ThreadSnapshot,
) {
  const pageSize = 100;
  const answer = yield* get(`repos/${repo}/issues/${number}/events?per_page=${pageSize}`);
  const found = answer.status === 200 ? decodeIssueEvents(answer.body) : Option.none();
  if (Option.isNone(found)) return undefined;
  const active = new Set(labels.filter(isWakeLabel).map((label) => label.toLowerCase()));
  const logins: string[] = [];
  for (let index = found.value.length - 1; index >= 0 && active.size > 0; index--) {
    const event = found.value[index];
    if (event?.event !== "labeled" || event.label === undefined) continue;
    if (active.delete(event.label.name.toLowerCase()) && event.actor?.login !== undefined)
      logins.push(event.actor.login);
  }
  return {
    logins,
    latest: found.value.length < pageSize && !/rel="next"/i.test(answer.headers.link ?? ""),
  };
});

/** A re-review's head Avalon last reviewed, and whether its diff is the whole PR's. */
export interface ReReview {
  readonly from: string;
  readonly whole: boolean;
}

const triggerFacts = (
  thread: ThreadSnapshot,
  trigger: Trigger,
  ownerLogin: string,
  diff: string | undefined,
  reReview: ReReview | undefined,
  ownerAuthored: true | undefined,
): AvalonGithubTrigger => ({
  key: trigger.key,
  kind: trigger.kind,
  item: thread.item,
  number: thread.number,
  url: thread.url,
  title: thread.title,
  author: trigger.author,
  association: trigger.association,
  inside: trigger.inside,
  ...(ownerAuthored === true ? { ownerAuthored } : {}),
  text: trigger.text,
  ...(trigger.path === undefined ? {} : { path: trigger.path }),
  ...(trigger.line === undefined ? {} : { line: trigger.line }),
  ...(thread.pull === undefined
    ? {}
    : {
        pull: {
          files: thread.pull.files,
          additions: thread.pull.additions,
          deletions: thread.pull.deletions,
          headRef: thread.pull.headRef,
          baseRef: thread.pull.baseRef,
          ...(thread.pull.baseSha === undefined ? {} : { baseSha: thread.pull.baseSha }),
          fork: thread.pull.fork,
          ownersOwn: thread.author.toLowerCase() === ownerLogin.toLowerCase(),
          headSha: thread.pull.headSha,
          ...(diff === undefined ? {} : { diff }),
          ...(reReview === undefined ? {} : { reReview }),
        },
      }),
  ...(trigger.kind === "checks" ? { failing: trigger.text.split(", ") } : {}),
});

/**
 * What a triage turn judges a duplicate by: the repo's newest open issues and PRs, plus what
 * GitHub's search finds, open or closed, for any of the title's telling words. No matching here.
 */
const NEWEST = 10;
const SEARCHED = 5;
const RELATED = 12;
const OPENING = 300;
const SEARCH_WORDS = 6;
const PLAIN_WORDS = new Set(
  "about after again also always before being both cannot could does doesn from have here into just like more much never only other over same should some still than that their them then there these they this those very what when where which while will with without would your".split(
    " ",
  ),
);
// In an inside turn only a teammate's text is shown; a stranger's issue is shown by its title.
const INSIDE_TEXT = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

/** The title's longest words, past short and plain ones: what a reworded title most likely keeps. */
const tellingWords = (title: string) =>
  [
    ...new Set(
      (
        title
          .slice(0, 120)
          .toLowerCase()
          .match(/[\p{L}\p{N}]+/gu) ?? []
      ).filter((word) => word.length > 3 && !PLAIN_WORDS.has(word)),
    ),
  ]
    .toSorted((a, b) => b.length - a.length)
    .slice(0, SEARCH_WORDS);

const readRelatedIssues = Effect.fn("AvalonGitHubWatch.relatedIssues")(function* (
  get: (path: string) => Effect.Effect<ApiAnswer>,
  { repo, number, title }: ThreadSnapshot,
  inside: boolean,
) {
  const listed = yield* get(`repos/${repo}/issues?state=open&per_page=${NEWEST + 1}`);
  const newest = listed.status === 200 ? decodeOpenIssues(listed.body) : Option.none();
  const words = tellingWords(title);
  const repositoryUrl = `https://api.github.com/repos/${repo.toLowerCase()}`;
  const searched =
    words.length === 0
      ? Option.none()
      : yield* get(
          `search/issues?q=${encodeURIComponent(`repo:${repo} in:title ${words.join(" OR ")}`)}&per_page=${SEARCHED}`,
        ).pipe(
          Effect.map((answer) =>
            answer.status === 200
              ? Option.map(decodeIssueSearch(answer.body), ({ items }) =>
                  items.filter((item) => item.repository_url.toLowerCase() === repositoryUrl),
                )
              : Option.none(),
          ),
        );
  if (Option.isNone(newest) && Option.isNone(searched)) return undefined;
  const open = Option.getOrElse(newest, () => []).filter((item) => item.number !== number);
  const found = Option.getOrElse(searched, () => []).filter(
    (item) => item.number !== number && !open.some((one) => one.number === item.number),
  );
  const hits = found.slice(0, SEARCHED);
  // Search hits are what the newest list can't show, so they keep their place under the cap.
  const items = [...open.slice(0, Math.min(NEWEST, RELATED - hits.length)), ...hits];
  return items.map((item) => {
    const body =
      !inside || INSIDE_TEXT.has(item.author_association) ? (item.body ?? "").trim() : "";
    const opening = body.slice(0, pieceEnd(body, OPENING));
    return {
      number: item.number,
      title: item.title.slice(0, pieceEnd(item.title, 120)),
      kind: item.pull_request === undefined ? ("issue" as const) : ("pull" as const),
      state: item.state,
      ...(opening === "" ? {} : { opening }),
      author: item.user?.login,
    };
  });
});

const readConversation = Effect.fn("AvalonGitHubWatch.conversation")(function* (
  get: (path: string) => Effect.Effect<ApiAnswer>,
  { repo, number, comments }: ThreadSnapshot,
  context: DecideContext,
  inside: boolean,
  writes?: (login: string) => Effect.Effect<boolean>,
) {
  const { comments: found } = yield* readCommentPages(
    get,
    `repos/${repo}/issues/${number}/comments`,
  );
  const byId = new Map(comments.map((comment) => [comment.id, comment]));
  for (const comment of found)
    byId.set(comment.id, {
      id: comment.id,
      kind: "issue",
      author: comment.user?.login ?? "ghost",
      association: comment.author_association,
      bot: comment.user?.type === "Bot",
      createdAt: parsed(comment.created_at),
      body: comment.body ?? "",
    });
  let left = 12_000;
  const conversation: NonNullable<AvalonGithubTrigger["conversation"]>[number][] = [];
  for (const comment of [...byId.values()].toSorted(
    (a, b) => b.createdAt - a.createdAt || b.id - a.id,
  )) {
    if (left <= 0) break;
    const login = comment.author.toLowerCase();
    // A marker can be copied, so history in an inside turn needs a trusted login.
    if (
      inside &&
      login !== context.ownerLogin.toLowerCase() &&
      login !== context.botLogin?.toLowerCase() &&
      !(writes === undefined ? context.writes(comment.author) : yield* writes(comment.author))
    )
      continue;
    const text = comment.body.slice(0, pieceEnd(comment.body, Math.min(2_000, left)));
    if (text.length === 0) continue;
    left -= text.length;
    conversation.push({
      author: comment.author,
      avalon: isAgentsOwn(comment.body, comment.author, context.botLogin, context.agentPosts),
      text,
    });
  }
  return conversation.reverse();
});

/**
 * Whether a thread's loop guards (`PER_THREAD_HOURLY`, `TRIAGE_REPLIES`) hold for a trigger: always
 * on someone else's repo or with an outsider in the exchange; on the company's own repo, among
 * people who can write to it, only with the host's work limits on.
 */
const loopGuarded = Effect.fn("AvalonGitHubWatch.loopGuarded")(function* (
  orgId: AvalonOrgId,
  repo: string,
  inside: boolean,
) {
  if (!inside || (yield* agentWorkLimits)) return true;
  return (yield* companyRepo(orgId, repo)) === undefined;
});

const repliesLeft = (replies: number, guarded: boolean) =>
  guarded ? TRIAGE_REPLIES - replies : Number.POSITIVE_INFINITY;

const triageHistory = Effect.fn("AvalonGitHubWatch.triageHistory")(function* (
  orgId: AvalonOrgId,
  ref: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const prefix = `triage_reply:${ref}:`;
  const [row] = yield* sql<{ avalonSaid: number | null; replies: number }>`
    SELECT MAX(CASE WHEN outcome = 'posted' THEN at END) AS "avalonSaid",
           COUNT(CASE WHEN outcome = 'woke' THEN 1 END) AS replies
    FROM avalon_github_handled WHERE org_id = ${orgId} AND
      (trigger_key = ${`triaged:${ref}`} OR
        (trigger_key >= ${prefix} AND trigger_key < ${`triage_reply:${ref};`}))`;
  return {
    avalonSaid: row?.avalonSaid ?? undefined,
    replies: row?.replies ?? 0,
  };
});

const escapeDiffControls = (text: string) =>
  text.replace(
    /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g,
    (ch) => `\\x${ch.charCodeAt(0).toString(16).padStart(2, "0")}`,
  );

/**
 * A PR's diff as GitHub gives it, from `base` (a commit, so every read compares the same) to that
 * head; `partial` when GitHub's answer ran past what Avalon keeps of it.
 */
export const wholeDiff = (
  get: (path: string, headers?: Record<string, string>) => Effect.Effect<ApiAnswer>,
  repo: string,
  at: { readonly base: string; readonly headSha: string },
) =>
  get(`repos/${repo}/compare/${encodeURIComponent(at.base)}...${at.headSha}`, {
    Accept: "application/vnd.github.diff",
  }).pipe(
    Effect.map((answer) =>
      answer.status === 200
        ? { text: escapeDiffControls(answer.text), partial: answer.truncated === true }
        : undefined,
    ),
  );

/** Where a piece of `text` read up to `at` ends: never between the two halves of one character. */
export const pieceEnd = (text: string, at: number) =>
  at > 0 && at < text.length && /[\uD800-\uDBFF]/.test(text[at - 1]!) ? at - 1 : at;

/** The most pieces of a diff to read in one step: about 50,000 tokens. */
const DIFF_PIECES = 6;
/** Where each of the next pieces of a diff starts, reading on from `from`. */
export const diffStarts = (text: string, from: number) => {
  const starts: number[] = [];
  let at = from;
  while (at < text.length && starts.length < DIFF_PIECES) {
    starts.push(at);
    at = pieceEnd(text, Math.min(text.length, at + DIFF_CAP));
  }
  return starts;
};
/**
 * Where a diff a turn reads goes on past its prompt. Every step sends the whole turn again, so it
 * names all the calls to make at once.
 */
export const diffGoesOn = (rest: number, starts: ReadonlyArray<number>) =>
  `…[the diff goes on for ${rest} more characters: read on with avalon_github_diff${starts.length > 1 ? ", all in one step" : ""}: ${starts.map((from) => `{"from":${from}}`).join(", ")}]`;
/** Where Avalon's read of a diff stopped short of its end. */
const DIFF_CUT_SHORT =
  "…[GitHub's answer stopped here, so Avalon Flow couldn't read the rest of this diff: your review is partial]";

const promptDiff = (text: string, partial: boolean, canReadOn = true) => {
  if (text.length > DIFF_CAP) {
    const cut = pieceEnd(text, DIFF_CAP);
    const note = canReadOn
      ? diffGoesOn(text.length - cut, diffStarts(text, cut))
      : "…[Avalon Flow only shows the first part of this diff here.]";
    return `${text.slice(0, cut)}\n${note}`;
  }
  return partial ? `${text}\n${DIFF_CUT_SHORT}` : text;
};

/** A PR's diff as the server reads it for a turn with no shell, its first `DIFF_CAP` characters. */
export const readDiff = (
  get: (path: string, headers?: Record<string, string>) => Effect.Effect<ApiAnswer>,
  repo: string,
  at: { readonly base: string; readonly headSha: string; readonly canReadOn?: boolean },
) =>
  wholeDiff(get, repo, at).pipe(
    Effect.map((read) => {
      if (read === undefined) return undefined;
      return promptDiff(reviewText(read.text), read.partial, at.canReadOn);
    }),
  );

/** The head a first review (`review:<repo>#<n>`) read, kept under that head's own key. */
export const FIRST_REVIEW_HEAD = "head";
/** Whether an ask may claim this head again: nothing ran for it, or its cap's hour is over. */
export const reclaimable = (row: { readonly outcome: string; readonly at: number }, now: number) =>
  row.outcome === UNFINISHED ||
  row.outcome === "stale" ||
  (row.outcome === "capped" && row.at <= now - HOUR_MS);

/**
 * The head Avalon last reviewed on a PR: a first review's head, or a review of a head that posted or
 * finished; or that one is still under way. Undefined when Avalon hasn't reviewed it. With
 * `posted`, only a head whose review GitHub took counts.
 */
export const lastReviewed = Effect.fn("AvalonGitHubWatch.lastReviewed")(function* (
  orgId: AvalonOrgId,
  repo: string,
  number: number,
  posted = false,
) {
  const sql = yield* SqlClient.SqlClient;
  const at = `${repo.toLowerCase()}#${number}`;
  const prefix = `review:${at}:`;
  const rows = yield* sql<{ key: string; outcome: string; url: string | null }>`SELECT
      trigger_key AS key, outcome, review_url AS url FROM avalon_github_handled
    WHERE org_id = ${orgId} AND repo = ${repo.toLowerCase()} AND number = ${number}
      AND outcome IN ('woke', ${FIRST_REVIEW_HEAD})
      AND substr(trigger_key, 1, ${prefix.length}) = ${prefix}
    ORDER BY at DESC, trigger_key DESC LIMIT 20`;
  for (const row of rows) {
    const keys = row.outcome === FIRST_REVIEW_HEAD ? [row.key, `review:${at}`] : [row.key];
    const [event] = yield* sql<{ state: string }>`SELECT state FROM avalon_events
      WHERE org_id = ${orgId} AND tag = 'github' AND json_extract(json, '$.trigger.key') IN ${sql.in(keys)}
      ORDER BY queued_at DESC, rowid DESC LIMIT 1`;
    if (event?.state === "queued" || event?.state === "claimed") return { underWay: true } as const;
    if (
      receiptOf(row.url)._tag === "posted" ||
      (!posted && (row.url !== null || event?.state === "done"))
    )
      return { underWay: false, head: row.key.slice(prefix.length) } as const;
  }
  return undefined;
});

/**
 * One re-review of a reviewed PR whose head moved and has been still for `STILL_MS` by GitHub's
 * own `updated_at`: the trigger a re-requested review of that head is, so one key holds per head.
 */
const reReviewOf = (
  thread: ThreadSnapshot,
  last: Effect.Success<ReturnType<typeof lastReviewed>>,
  context: DecideContext,
  now: number,
) => {
  const pull = thread.pull;
  if (last === undefined || last.underWay || pull === undefined || pull.headSha === last.head)
    return undefined;
  if (pull.updatedAt === undefined || now - pull.updatedAt < STILL_MS) return undefined;
  const trigger = decideTriggers(
    { ...thread, comments: [], reviewRequested: true },
    { ...context, since: Number.POSITIVE_INFINITY, draftSeen: false },
  ).find((one) => one.kind === "review_request");
  return trigger === undefined ? undefined : { trigger, from: last.head };
};

/**
 * Stores the trigger once and, when it may, wakes its agent in the same transaction: the watch's
 * every trigger, and a review someone asked for in Avalon (`askedBy`). An ask the caps refuse claims
 * nothing, and one whose turn didn't finish runs again as a new event in the same lane.
 */
export const claimTrigger = Effect.fn("AvalonGitHubWatch.handle")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly thread: ThreadSnapshot;
  readonly trigger: Trigger;
  readonly ownerLogin: string;
  readonly agentId: string;
  readonly now: number;
  readonly happenedAt: number;
  readonly diff: string | undefined;
  readonly askedBy?: AvalonPersonId | undefined;
  /** With `askedBy`: the ask's chat and turn, where its result is told. */
  readonly asked?: { readonly chatId: AvalonChatId; readonly wakeupId: AvalonWakeupId } | undefined;
  readonly reReview?: ReReview | undefined;
  readonly related?: AvalonGithubTrigger["related"];
  readonly conversation?: AvalonGithubTrigger["conversation"];
  readonly ownerAuthored?: true | undefined;
}) {
  const sql = yield* SqlClient.SqlClient;
  const queue = yield* AvalonEventQueue.AvalonEventQueue;
  const { orgId, thread, trigger, now, askedBy } = input;
  const repo = thread.repo.toLowerCase();
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      if (isTriage(trigger.kind) && !(yield* triageIsOn(orgId, repo))) return "off" as const;
      const [already] = yield* sql<{ outcome: string; at: number }>`SELECT outcome, at
        FROM avalon_github_handled WHERE org_id = ${orgId} AND trigger_key = ${trigger.key}`;
      const retry = already !== undefined && askedBy !== undefined && reclaimable(already, now);
      let reask = false;
      if (already !== undefined && !retry) {
        if (askedBy === undefined || already.outcome === "capped") return "seen" as const;
        const keys =
          already.outcome === FIRST_REVIEW_HEAD
            ? [trigger.key, `review:${repo}#${thread.number}`]
            : [trigger.key];
        const [active] = yield* sql<{ state: string }>`SELECT state FROM avalon_events
          WHERE org_id = ${orgId} AND tag = 'github'
            AND json_extract(json, '$.trigger.key') IN ${sql.in(keys)}
            AND state IN ('queued', 'claimed')
          LIMIT 1`;
        if (active !== undefined) return "seen" as const;
        reask = true;
      }
      // A first review and an ask share one identity per head: whichever came first holds it.
      const head =
        trigger.kind === "review" && thread.pull !== undefined
          ? headKey(thread.repo, thread.number, thread.pull.headSha)
          : undefined;
      if (head !== undefined) {
        const [asked] = yield* sql<{
          outcome: string;
          at: number;
        }>`SELECT outcome, at FROM avalon_github_handled
          WHERE org_id = ${orgId} AND trigger_key = ${head}`;
        if (asked !== undefined && !reclaimable(asked, now)) {
          yield* sql`INSERT INTO avalon_github_handled (org_id, trigger_key, repo, number, agent_id,
              outcome, at)
            VALUES (${orgId}, ${trigger.key}, ${repo}, ${thread.number}, ${input.agentId}, 'seen',
              ${now})`;
          return "seen" as const;
        }
      }
      const [recent] = yield* sql<{ count: number }>`SELECT COUNT(*) AS count
        FROM avalon_github_handled WHERE org_id = ${orgId} AND repo = ${repo}
          AND number = ${thread.number} AND outcome = 'woke' AND at > ${now - HOUR_MS}`;
      const guarded = yield* loopGuarded(orgId, repo, trigger.inside);
      if (trigger.kind === "triage_reply") {
        const { avalonSaid, replies } = yield* triageHistory(orgId, `${repo}#${thread.number}`);
        if (avalonSaid === undefined || avalonSaid >= input.happenedAt) return "seen" as const;
        // The loop guard on a public issue: whoever is told, nothing more wakes here.
        if (repliesLeft(replies, guarded) <= 0) return "spent" as const;
      }
      const hourly = guarded ? PER_THREAD_HOURLY : COMPANY_THREAD_HOURLY;
      const outcome = (recent?.count ?? 0) >= hourly ? "capped" : "woke";
      if (askedBy !== undefined && outcome !== "woke") return outcome;
      // On an explicit re-ask, keep the earlier head row (its receipt and block) until a new review posts.
      if (!reask)
        yield* retry
          ? sql`UPDATE avalon_github_handled SET outcome = ${outcome}, agent_id = ${input.agentId},
              at = ${now} WHERE org_id = ${orgId} AND trigger_key = ${trigger.key}`
          : sql`INSERT INTO avalon_github_handled (org_id, trigger_key, repo, number, agent_id,
                outcome, at)
              VALUES (${orgId}, ${trigger.key}, ${repo}, ${thread.number}, ${input.agentId},
                ${outcome}, ${now})`;
      if (outcome !== "woke") return outcome;
      if (head !== undefined)
        yield* sql`INSERT INTO avalon_github_handled (org_id, trigger_key, repo, number, agent_id,
            outcome, at)
          VALUES (${orgId}, ${head}, ${repo}, ${thread.number}, ${input.agentId},
            ${FIRST_REVIEW_HEAD}, ${now})
          ON CONFLICT (org_id, trigger_key) DO UPDATE SET outcome = excluded.outcome,
            agent_id = excluded.agent_id, at = excluded.at, review_url = NULL`;
      const facts = triggerFacts(
        thread,
        trigger,
        input.ownerLogin,
        input.diff,
        input.reReview,
        input.ownerAuthored,
      );
      const repeat = retry || reask;
      const [prior] = repeat
        ? yield* sql<{ count: number }>`SELECT COUNT(*) AS count FROM avalon_events
            WHERE org_id = ${orgId} AND tag = 'github'
              AND dedupe_key LIKE ${`ask:${trigger.key}:%`}`
        : [];
      const attempt = `#${(prior?.count ?? 0) + 1}`;
      const delivery = repeat ? `ask:${trigger.key}:${attempt}` : `poll:${trigger.key}`;
      const eventId = eventIdOf(orgId, repeat ? `${trigger.key}:${attempt}` : trigger.key);
      yield* queue.enqueue(
        yield* decodeEvent({
          _tag: "github",
          orgId,
          agentId: input.agentId,
          eventId,
          receivedAt: iso(now),
          dedupeKey: delivery,
          deliveryId: delivery,
          eventName: trigger.kind,
          repo: thread.repo,
          summary: `${trigger.kind} on ${thread.repo}#${thread.number} by ${trigger.author}`,
          provenance: { _tag: "system" },
          trigger: {
            ...facts,
            ...(input.related === undefined ? {} : { related: input.related }),
            ...(input.conversation === undefined ? {} : { conversation: input.conversation }),
          },
          ...(askedBy === undefined ? {} : { askedBy }),
          ...(askedBy === undefined || input.asked === undefined
            ? {}
            : { chatId: input.asked.chatId, askedIn: [input.asked.wakeupId] }),
        }),
      );
      if (trigger.kind === "review" || trigger.kind === "review_request")
        // Marks a diff that `avalon_github_diff` reads on as the prompt showed it, headers compacted.
        yield* sql`UPDATE avalon_events SET json = json_set(json, '$._reviewDiff', json('{}'))
          WHERE org_id = ${orgId} AND event_id = ${eventId}`;
      if (reask)
        yield* sql`UPDATE avalon_events SET json = json_set(json, '$._reask', 1)
          WHERE org_id = ${orgId} AND event_id = ${eventId}`;
      return outcome;
    }),
  );
});

export class AvalonGitHubWatch extends Context.Service<
  AvalonGitHubWatch,
  {
    /** One look at GitHub for the org, when it is due. */
    readonly poll: (
      orgId: AvalonOrgId,
      options?: { readonly force?: boolean },
    ) => Effect.Effect<void>;
    /**
     * One issue or PR on a watched repo weighed now, as the poll weighs it; the poll's cursors
     * stay where they are, so the next poll finds what this claimed already handled.
     */
    readonly look: (orgId: AvalonOrgId, repo: string, number: number) => Effect.Effect<void>;
  }
>()("t3/avalon/github/GitHubWatch/AvalonGitHubWatch") {}

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const api = yield* AvalonGitHubApi;
  const queue = yield* AvalonEventQueue.AvalonEventQueue;
  // Loaded at build: static imports of these close an import cycle through Avalon's leads.
  const { AvalonChatService } = yield* Effect.promise(() => import("../chat/AvalonChatService.ts"));
  const { closeQuestionsAbout } = yield* Effect.promise(
    () => import("../questions/openQuestions.ts"),
  );
  const chat = yield* Effect.serviceOption(AvalonChatService);
  const chatRepo = yield* Effect.serviceOption(AvalonChatRepository);
  const chatHub = yield* Effect.serviceOption(AvalonChatHub);
  const refresh = yield* AvalonRefreshObserver;
  const app = yield* gitHubApp;
  const config = yield* Effect.serviceOption(ServerConfig);
  const fileSystem = yield* Effect.serviceOption(FileSystem.FileSystem);
  /** Orgs whose repos this server has read; the first look after a start reads them again. */
  const reposReadSinceStart = new Set<AvalonOrgId>();
  /**
   * What agents' shells sent this past week (`ghSign.ts`): their words, signed or not. The log
   * is read on from where the last look stopped; once its first line is past the week it moves
   * to `.1`, and the one before that, older than the week throughout, goes.
   */
  const postLog = {
    keys: new Map<string, number>(),
    offset: 0,
    firstAt: undefined as number | undefined,
    started: false,
  };
  const postsLock = yield* Semaphore.make(1);
  const agentPosts = Effect.gen(function* () {
    if (Option.isNone(config) || Option.isNone(fileSystem)) return undefined;
    const fs = fileSystem.value;
    const path = `${config.value.stateDir}/${STORED_ID.folder}/${GH_APP_FOLDER}/${AGENT_POSTS_FILE}`;
    const keep = (text: string) => {
      for (const [at, key] of agentPostLines(text)) {
        postLog.firstAt ??= at * 1000;
        postLog.keys.set(key, Math.max(at * 1000, postLog.keys.get(key) ?? 0));
      }
    };
    // Whole lines from `offset` on; a line a shell is still writing waits for the next look.
    const readOn = (file: string, offset: number) =>
      Effect.scoped(
        Effect.gen(function* () {
          const handle = yield* fs.open(file, { flag: "r" });
          const size = Number((yield* handle.stat).size);
          const from = size < offset ? 0 : offset;
          if (size === from) return from;
          const bytes = Option.getOrElse(
            yield* handle.readAlloc(size - from, { position: BigInt(from) }),
            () => new Uint8Array(),
          );
          const end = bytes.lastIndexOf(10) + 1;
          keep(new TextDecoder().decode(bytes.subarray(0, end)));
          return from + end;
        }),
      ).pipe(Effect.orElseSucceed(() => offset));
    const now = yield* Clock.currentTimeMillis;
    if (!postLog.started) {
      postLog.started = true;
      yield* readOn(`${path}.1`, 0);
      postLog.firstAt = undefined;
    }
    postLog.offset = yield* readOn(path, postLog.offset);
    if (postLog.firstAt !== undefined && postLog.firstAt < now - POSTS_KEPT_MS) {
      const moved = yield* fs.rename(path, `${path}.1`).pipe(Effect.result);
      if (moved._tag === "Success") {
        // A line a shell added since the read above is in `.1` now.
        yield* readOn(`${path}.1`, postLog.offset);
        postLog.offset = 0;
        postLog.firstAt = undefined;
      }
    }
    for (const [key, at] of postLog.keys) if (at < now - POSTS_KEPT_MS) postLog.keys.delete(key);
    return new Set(postLog.keys.keys());
  }).pipe(postsLock.withPermits(1));
  const pruned = new Map<AvalonOrgId, number>();
  /** Drops spent cap-note rows once a day (`HANDLED_KEPT_MS`); every row a look can meet stays. */
  const prune = Effect.fn("AvalonGitHubWatch.prune")(function* (orgId: AvalonOrgId, now: number) {
    if (now - (pruned.get(orgId) ?? -Infinity) < PRUNE_EVERY_MS) return;
    pruned.set(orgId, now);
    yield* sql`DELETE FROM avalon_github_handled WHERE org_id = ${orgId} AND at < ${now - HANDLED_KEPT_MS}
      AND outcome = 'note' AND trigger_key LIKE 'capnote:%'`;
  });
  /** Avalon's own writes on a repo: as the App where it is installed, else as the owner. */
  const writer = Effect.fn("AvalonGitHubWatch.writer")(function* (repo: string) {
    const asApp = Option.isSome(app) ? yield* app.value.on(repo) : undefined;
    return asApp?.call ?? api.call;
  });

  const get = (path: string, headers?: Record<string, string>) =>
    api.call({ path, ...(headers === undefined ? {} : { headers }) });

  /** The repos his login can push to, owned by him or his organisations. */
  const refreshRepos = Effect.fn("AvalonGitHubWatch.refreshRepos")(function* (
    orgId: AvalonOrgId,
    account: { readonly login: string; readonly orgs: ReadonlyArray<string> },
    now: number,
  ) {
    const owners = new Set([account.login, ...account.orgs].map((name) => name.toLowerCase()));
    // Only an organisation's owners can put an App on it; unknown when GitHub won't say.
    const memberships = yield* get("user/memberships/orgs?state=active&per_page=100");
    const roles = memberships.status === 200 ? decodeMemberships(memberships.body) : Option.none();
    const ownsOrg = (login: string) =>
      Option.map(roles, (list) =>
        list.some(
          (entry) =>
            entry.role === "admin" &&
            entry.organization.login.toLowerCase() === login.toLowerCase(),
        ),
      ).pipe(Option.getOrUndefined);
    const readRepos = Effect.fn("AvalonGitHubWatch.readRepos")(function* (perPage: number) {
      const found: Array<KnownRepo> = [];
      let seen = 0;
      const maxPages = Math.ceil(REPOS_MAX / perPage);
      for (let page = 1; page <= maxPages && seen < REPOS_MAX; page++) {
        const answer = yield* get(
          `user/repos?per_page=${perPage}&page=${page}&affiliation=owner,organization_member&sort=pushed`,
        );
        if (answer.truncated === true)
          return { ok: false as const, truncated: true as const, answer };
        const repos = answer.status === 200 ? decodeRepos(answer.body) : Option.none();
        if (Option.isNone(repos)) return { ok: false as const, truncated: false as const, answer };
        for (const repo of repos.value) {
          if (seen >= REPOS_MAX) break;
          seen += 1;
          if (repo.permissions?.push !== false && owners.has(repo.owner.login.toLowerCase()))
            found.push({
              repo: repo.full_name,
              fork: repo.fork,
              ...(repo.id === undefined ? {} : { id: repo.id }),
              ...(repo.owner.id === undefined ? {} : { ownerId: repo.owner.id }),
              ...(repo.default_branch === undefined ? {} : { branch: repo.default_branch }),
              ...(repo.permissions?.admin === undefined ? {} : { admin: repo.permissions.admin }),
              ...(repo.owner.type === "Organization"
                ? { ownerOrg: true, ownerAdmin: ownsOrg(repo.owner.login) }
                : repo.owner.type === "User"
                  ? { ownerOrg: false }
                  : {}),
            });
        }
        if (repos.value.length < perPage) break;
      }
      return { ok: true as const, found };
    });
    let result = yield* readRepos(REPOS_PER_PAGE);
    if (!result.ok && result.truncated) {
      yield* Effect.logWarning(
        "AvalonGitHubWatch.refreshRepos: user/repos response truncated; retrying with smaller page size",
        { perPage: REPOS_PER_PAGE, fallbackPerPage: REPOS_FALLBACK_PER_PAGE },
      );
      result = yield* readRepos(REPOS_FALLBACK_PER_PAGE);
      if (!result.ok && result.truncated)
        yield* Effect.logWarning(
          "AvalonGitHubWatch.refreshRepos: user/repos response still truncated at fallback page size",
          { perPage: REPOS_FALLBACK_PER_PAGE },
        );
    }
    if (!result.ok) return result.answer;
    yield* sql`UPDATE avalon_github_watch SET repos_json = ${toJson(result.found)},
      repos_at = ${now} WHERE org_id = ${orgId}`;
    return undefined;
  });

  /** Failing check names on an agent's open PR, read only when GitHub says they changed. */
  const failingChecks = Effect.fn("AvalonGitHubWatch.failingChecks")(function* (
    orgId: AvalonOrgId,
    thread: ThreadSnapshot,
  ) {
    if (thread.pull === undefined) return undefined;
    const headSha = thread.pull.headSha;
    const [row] = yield* sql<{ headSha: string; etag: string | null }>`SELECT head_sha AS "headSha",
      checks_etag AS etag FROM avalon_github_agent_pulls
      WHERE org_id = ${orgId} AND repo = ${thread.repo.toLowerCase()} AND number = ${thread.number}`;
    const etag = row?.headSha === headSha ? row.etag : null;
    const cachedPages = parseChecksEtags(etag);
    const singleCachedEtag =
      cachedPages.length === 1 &&
      cachedPages[0]?.perPage === CHECKS_PER_PAGE &&
      cachedPages[0]?.page === 1
        ? cachedPages[0].etag
        : null;
    const save = (nextEtag: string | null) =>
      sql`INSERT INTO avalon_github_agent_pulls (org_id, repo, number, head_sha, checks_etag, open)
        VALUES (${orgId}, ${thread.repo.toLowerCase()}, ${thread.number}, ${headSha},
          ${nextEtag}, ${thread.open ? 1 : 0})
        ON CONFLICT (org_id, repo, number) DO UPDATE SET head_sha = excluded.head_sha,
          checks_etag = excluded.checks_etag, open = excluded.open`;
    const failing: string[] = [];
    const pageEtags: ChecksEtagEntry[] = [];
    let seen = 0;
    let missingEtag = false;
    let skippedTruncated = false;
    let failed = false;
    const recordEtag = (perPage: number, page: number, responseEtag: string | undefined) => {
      if (responseEtag === undefined || responseEtag === "") missingEtag = true;
      else pageEtags.push({ perPage, page, etag: responseEtag });
    };
    const maxPages = Math.ceil(CHECKS_MAX / CHECKS_PER_PAGE);
    const subPagesPerPage = CHECKS_PER_PAGE / CHECKS_FALLBACK_PER_PAGE;
    for (let page = 1; page <= maxPages && seen < CHECKS_MAX; page++) {
      const answer = yield* get(
        `repos/${thread.repo}/commits/${headSha}/check-runs?per_page=${CHECKS_PER_PAGE}&page=${page}`,
        page === 1 && singleCachedEtag !== null ? { "If-None-Match": singleCachedEtag } : undefined,
      );
      if (page === 1 && singleCachedEtag !== null && answer.status === 304) {
        yield* save(answer.headers.etag ?? singleCachedEtag);
        return undefined;
      }
      if (answer.truncated === true) {
        yield* Effect.logWarning(
          "AvalonGitHubWatch.failingChecks: check-runs response truncated; retrying page with smaller page size",
          {
            repo: thread.repo,
            headSha,
            page,
            perPage: CHECKS_PER_PAGE,
            fallbackPerPage: CHECKS_FALLBACK_PER_PAGE,
          },
        );
        const startSub = (page - 1) * subPagesPerPage + 1;
        const endSub = page * subPagesPerPage;
        let stop = false;
        for (let sub = startSub; sub <= endSub && seen < CHECKS_MAX; sub++) {
          const subAnswer = yield* get(
            `repos/${thread.repo}/commits/${headSha}/check-runs?per_page=${CHECKS_FALLBACK_PER_PAGE}&page=${sub}`,
          );
          if (subAnswer.truncated === true) {
            yield* Effect.logWarning(
              "AvalonGitHubWatch.failingChecks: check-runs response still truncated at fallback page size; retrying single items",
              {
                repo: thread.repo,
                headSha,
                page: sub,
                perPage: CHECKS_FALLBACK_PER_PAGE,
              },
            );
            const startItem = (sub - 1) * CHECKS_FALLBACK_PER_PAGE + 1;
            const endItem = sub * CHECKS_FALLBACK_PER_PAGE;
            for (let item = startItem; item <= endItem && seen < CHECKS_MAX; item++) {
              const itemAnswer = yield* get(
                `repos/${thread.repo}/commits/${headSha}/check-runs?per_page=1&page=${item}`,
              );
              if (itemAnswer.truncated === true) {
                yield* Effect.logWarning(
                  "AvalonGitHubWatch.failingChecks: single check-run still truncated at per_page=1; skipping item",
                  { repo: thread.repo, headSha, page: item },
                );
                skippedTruncated = true;
                seen += 1;
                continue;
              }
              const itemDecoded =
                itemAnswer.status === 200 ? decodeChecks(itemAnswer.body) : Option.none();
              if (Option.isNone(itemDecoded)) {
                failed = true;
                stop = true;
                break;
              }
              recordEtag(1, item, itemAnswer.headers.etag);
              if (itemDecoded.value.check_runs.length === 0) {
                stop = true;
                break;
              }
              for (const run of itemDecoded.value.check_runs) {
                if (seen >= CHECKS_MAX) break;
                seen += 1;
                if (FAILED.has(run.conclusion ?? "")) failing.push(run.name);
              }
              if (
                itemDecoded.value.total_count !== undefined &&
                seen >= itemDecoded.value.total_count
              ) {
                stop = true;
                break;
              }
            }
            if (stop) break;
            continue;
          }
          const decoded = subAnswer.status === 200 ? decodeChecks(subAnswer.body) : Option.none();
          if (Option.isNone(decoded)) {
            failed = true;
            stop = true;
            break;
          }
          recordEtag(CHECKS_FALLBACK_PER_PAGE, sub, subAnswer.headers.etag);
          for (const run of decoded.value.check_runs) {
            if (seen >= CHECKS_MAX) break;
            seen += 1;
            if (FAILED.has(run.conclusion ?? "")) failing.push(run.name);
          }
          if (
            decoded.value.check_runs.length < CHECKS_FALLBACK_PER_PAGE ||
            (decoded.value.total_count !== undefined && seen >= decoded.value.total_count)
          ) {
            stop = true;
            break;
          }
        }
        if (stop) break;
        continue;
      }
      const decoded = answer.status === 200 ? decodeChecks(answer.body) : Option.none();
      if (Option.isNone(decoded)) {
        failed = true;
        break;
      }
      recordEtag(CHECKS_PER_PAGE, page, answer.headers.etag);
      for (const run of decoded.value.check_runs) {
        if (seen >= CHECKS_MAX) break;
        seen += 1;
        if (FAILED.has(run.conclusion ?? "")) failing.push(run.name);
      }
      if (
        decoded.value.check_runs.length < CHECKS_PER_PAGE ||
        (decoded.value.total_count !== undefined && seen >= decoded.value.total_count)
      )
        break;
    }
    if (failed) {
      yield* save(etag);
      return undefined;
    }
    if (skippedTruncated) {
      yield* save(null);
      return failing.length > 0 ? failing : undefined;
    }
    yield* save(missingEtag ? null : formatChecksEtags(pageEtags));
    return failing;
  });

  const agentsOf = (orgId: AvalonOrgId) =>
    sql<{
      agentId: string;
      name: string;
    }>`SELECT l.agent_id AS "agentId", l.name FROM avalon_leads l
      JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
        AND a.role = 'lead' AND a.retired_at IS NULL
      WHERE l.org_id = ${orgId} ORDER BY l.agent_id`;

  const handle = (input: Parameters<typeof claimTrigger>[0]) =>
    claimTrigger(input).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.provideService(AvalonEventQueue.AvalonEventQueue, queue),
    );

  const react = (repo: string, number: number, trigger: Trigger) =>
    writer(repo).pipe(
      Effect.flatMap((call) =>
        call({
          method: "POST",
          path:
            trigger.reactTo.type === "issue"
              ? `repos/${repo}/issues/${number}/reactions`
              : `repos/${repo}/${trigger.reactTo.kind === "issue" ? "issues" : "pulls"}/comments/${trigger.reactTo.id}/reactions`,
          body: { content: "eyes" },
        }),
      ),
      Effect.asVoid,
    );

  /** One plain comment when a thread's hourly cap stops an agent; at most one an hour. */
  const capComment = Effect.fn("AvalonGitHubWatch.capComment")(function* (
    orgId: AvalonOrgId,
    thread: ThreadSnapshot,
    agentName: string,
    now: number,
    limit: number,
  ) {
    const key = `capnote:${thread.repo.toLowerCase()}#${thread.number}:${Math.floor(now / HOUR_MS)}`;
    const inserted =
      yield* sql`INSERT INTO avalon_github_handled (org_id, trigger_key, repo, number,
        agent_id, outcome, at)
      VALUES (${orgId}, ${key}, ${thread.repo.toLowerCase()}, ${thread.number}, NULL, 'note', ${now})
      ON CONFLICT DO NOTHING RETURNING trigger_key`;
    if (inserted.length === 0) return;
    const call = yield* writer(thread.repo);
    yield* call({
      method: "POST",
      path: `repos/${thread.repo}/issues/${thread.number}/comments`,
      body: { body: signed(capNote(limit), agentName) },
    });
  });

  const threadUrl = (thread: ThreadSnapshot) =>
    `https://github.com/${thread.repo}/${thread.item === "pull" ? "pull" : "issues"}/${thread.number}`;
  /** A loop guard stopped an agent: the owner reads it once in the agent's chat with them. */
  const guardNotice = Effect.fn("AvalonGitHubWatch.guardNotice")(function* (
    orgId: AvalonOrgId,
    agentId: string,
    id: string,
    body: string,
  ) {
    if (Option.isNone(chatRepo)) return;
    const [lead] = yield* sql<{ chatId: AvalonChatId }>`SELECT owner_chat_id AS "chatId"
      FROM avalon_leads WHERE org_id = ${orgId} AND agent_id = ${agentId}
        AND owner_chat_id IS NOT NULL`;
    if (lead === undefined) return;
    yield* notice(
      { repo: chatRepo.value, hub: chatHub },
      { orgId, chatId: lead.chatId, id, body, now: DateTime.formatIso(yield* DateTime.now) },
    );
  });

  /** Each login's write access per repo, as GitHub said it lately; a failed read isn't kept. */
  const permissions = new Map<string, { readonly writes: boolean; readonly at: number }>();
  const canWrite = Effect.fn("AvalonGitHubWatch.canWrite")(function* (
    orgId: AvalonOrgId,
    repo: string,
    login: string,
    ownerLogin: string,
    now: number,
  ) {
    if (login.toLowerCase() === ownerLogin.toLowerCase()) return true;
    const key = `${orgId}|${repo.toLowerCase()}|${login.toLowerCase()}`;
    const kept = permissions.get(key);
    if (kept !== undefined && now - kept.at < PERMISSION_KEPT_MS) return kept.writes;
    const writes = yield* writesTo(get, repo, login);
    if (writes === undefined) return false;
    permissions.set(key, { writes, at: now });
    return writes;
  });

  interface LookContext {
    readonly orgId: AvalonOrgId;
    readonly now: number;
    readonly account: { readonly login: string };
    readonly startedAt: number;
    readonly since: number;
    readonly watched: ReadonlyMap<
      string,
      {
        readonly repo: string;
        readonly mentions: boolean;
        readonly agentId?: string | null | undefined;
      }
    >;
    readonly triage: ReadonlyMap<string, { readonly outcome: "on" | "off"; readonly at: number }>;
    readonly agents: ReadonlyArray<{ readonly agentId: string; readonly name: string }>;
    readonly bot: string | undefined;
    readonly appOn: (repo: string) => Effect.Effect<boolean | undefined>;
    readonly posts: ReadonlySet<string> | undefined;
    readonly lead: { readonly agentId: string; readonly name: string } | undefined;
  }

  const lookContext = Effect.fn("AvalonGitHubWatch.lookContext")(function* (
    orgId: AvalonOrgId,
    now: number,
    account: { readonly login: string },
    row: WatchRow,
  ) {
    const repos = yield* repoList(orgId);
    const watched = new Map(
      repos.filter((repo) => repo.watched).map((repo) => [repo.repo.toLowerCase(), repo]),
    );
    const service = Option.getOrUndefined(app);
    const appState = yield* service?.state() ?? Effect.undefined;
    const covered = new Set(
      appState?._tag === "ok"
        ? appState.app.installations.flatMap((installation) =>
            installation.suspended ? [] : [...installation.repos],
          )
        : [],
    );
    const checked = new Map<string, boolean | undefined>();
    let warned = false;
    const appOn = Effect.fn("AvalonGitHubWatch.appOn")(function* (repo: string) {
      if (checked.has(repo)) return checked.get(repo);
      const present =
        appState?._tag === "broken" ||
        (appState?._tag === "ok" && appState.coverageUnverified === true)
          ? undefined
          : !covered.has(repo) || service === undefined
            ? false
            : (yield* service.on(repo)) === undefined
              ? undefined
              : true;
      checked.set(repo, present);
      if (present === undefined && !warned) {
        warned = true;
        yield* Effect.logWarning("Avalon deferred outside issue triage", {
          kind: "app_coverage_unavailable",
        });
      }
      return present;
    });
    return {
      orgId,
      now,
      account,
      startedAt: row.startedAt,
      since: row.sinceAt - OVERLAP_MS,
      watched,
      triage: yield* triageStates(orgId, [...watched.keys()], now),
      agents: yield* agentsOf(orgId),
      bot: appState?._tag === "ok" ? appState.app.botLogin : undefined,
      appOn,
      posts: yield* agentPosts,
      lead: yield* liveLead(sql, orgId, { prefer: ENGINEERING_DOMAIN }),
    } satisfies LookContext;
  });

  /** Only the last event window per org, and only PRs already weighed. */
  const lateSeen = new Map<AvalonOrgId, Set<string>>();
  /** Comment pages and completed reads are only valid while the org's cursors stay put. */
  type Progress = { at?: number; pages: CommentPages };
  const weighed = new Map<AvalonOrgId, Map<string, Progress>>();
  /** Each agent PR's ETag as last read, per org, so an unchanged one costs a conditional call. */
  const pullTags = new Map<AvalonOrgId, Map<string, string>>();
  const pullCursor = new Map<AvalonOrgId, number>();
  const pullTagsOf = (orgId: AvalonOrgId) => {
    const known = pullTags.get(orgId);
    if (known !== undefined) return known;
    const made = new Map<string, string>();
    pullTags.set(orgId, made);
    return made;
  };
  /** Whether an agent's open PR changed: its checks first, by the stored ETag, then the PR. */
  const agentPullMoved = Effect.fn("AvalonGitHubWatch.agentPullMoved")(function* (
    orgId: AvalonOrgId,
    pull: {
      readonly repo: string;
      readonly number: number;
      readonly headSha: string;
      readonly etag: string | null;
    },
  ) {
    const cachedPages = parseChecksEtags(pull.etag);
    if (cachedPages.length === 0) return true;
    for (const entry of cachedPages) {
      const checks = yield* get(
        `repos/${pull.repo}/commits/${pull.headSha}/check-runs?per_page=${entry.perPage}&page=${entry.page}`,
        { "If-None-Match": entry.etag },
      );
      if (checks.status !== 304) return true;
    }
    const key = `${pull.repo.toLowerCase()}#${pull.number}`;
    const tags = pullTagsOf(orgId);
    const tag = tags.get(key);
    const answer = yield* get(
      `repos/${pull.repo}/pulls/${pull.number}`,
      tag === undefined ? undefined : { "If-None-Match": tag },
    );
    if (answer.headers.etag !== undefined) tags.set(key, answer.headers.etag);
    return answer.status !== 304;
  });

  /** Watched repos with a PR Avalon reviewed lately, but not one whose last list showed none open. */
  const listedIdle = new Map<string, { readonly at: number; readonly listedAt: number }>();
  const reviewedRepos = Effect.fn("AvalonGitHubWatch.reviewedRepos")(function* (
    orgId: AvalonOrgId,
    now: number,
    watched: ReadonlyMap<string, { readonly repo: string }>,
  ) {
    const rows = yield* sql<{ repo: string; at: number }>`SELECT repo, MAX(at) AS at
      FROM avalon_github_handled WHERE org_id = ${orgId} AND outcome IN ('woke', ${FIRST_REVIEW_HEAD})
        AND substr(trigger_key, 1, 7) = 'review:' AND at > ${now - REVIEWED_KEPT_MS}
      GROUP BY repo ORDER BY repo`;
    return rows.flatMap((row) => {
      const entry = watched.get(row.repo);
      const idle = listedIdle.get(`${orgId}:${row.repo}`);
      // Quiet for a while only: a PR reopened or pushed with no one told is found again.
      const quiet = idle !== undefined && row.at <= idle.at && now - idle.listedAt < IDLE_KEPT_MS;
      return entry === undefined || quiet ? [] : [entry.repo];
    });
  });

  /** Reviewed open PRs whose head has no key yet and has been still long enough: one list call. */
  const movedHeads = Effect.fn("AvalonGitHubWatch.movedHeads")(function* (
    orgId: AvalonOrgId,
    repo: string,
    now: number,
  ) {
    const open = yield* listOpenPulls(api, repo, { orderBy: "UPDATED_AT", limit: LIST_PAGE });
    if (Option.isNone(open)) return [];
    const rows = yield* sql<{ number: number; key: string; outcome: string; at: number }>`SELECT
        number, trigger_key AS key, outcome, at FROM avalon_github_handled
      WHERE org_id = ${orgId} AND repo = ${repo.toLowerCase()} AND substr(trigger_key, 1, 7) = 'review:'
      ORDER BY number, at`;
    const keys = new Set(rows.map((row) => row.key));
    const reviewed = new Set(
      rows
        .filter((row) => row.outcome === "woke" || row.outcome === FIRST_REVIEW_HEAD)
        .map((row) => row.number),
    );
    const listed = open.value.pulls.filter((pull) => reviewed.has(pull.number));
    if (listed.length === 0 && !open.value.hasNextPage)
      listedIdle.set(`${orgId}:${repo.toLowerCase()}`, {
        at: Math.max(0, ...rows.map((row) => row.at)),
        listedAt: now,
      });
    return listed
      .filter(
        (pull) =>
          !pull.draft &&
          !keys.has(headKey(repo, pull.number, pull.headSha)) &&
          now - parsed(pull.updatedAt) >= STILL_MS,
      )
      .map((pull) => pull.number);
  });

  /** What changed since the head Avalon reviewed, else the whole PR at its head; null when neither. */
  const changesSince = Effect.fn("AvalonGitHubWatch.changesSince")(function* (
    thread: ThreadSnapshot,
    from: string,
  ) {
    if (thread.pull === undefined) return null;
    const { headSha, baseRef, baseSha } = thread.pull;
    // A three-dot compare is from where the heads meet: what changed since only when the new
    // head builds on the reviewed one.
    const range = yield* get(`repos/${thread.repo}/compare/${from}...${headSha}`);
    const ahead =
      range.status === 200 &&
      Option.exists(decodeCompare(range.body), (found) => found.status === "ahead");
    // A merge of the base can undo the base's own change and leave the range showing nothing of
    // it, so a range that may hold a merge is reviewed as what the PR changes on its base now.
    const noMerge = linear(range.body) && range.body.total_commits === range.body.commits.length;
    const since =
      ahead && noMerge ? yield* wholeDiff(get, thread.repo, { base: from, headSha }) : undefined;
    if (since !== undefined)
      return {
        diff: promptDiff(reviewText(since.text), since.partial),
        reReview: { from, whole: false },
      };
    const whole = yield* readDiff(get, thread.repo, { base: baseSha ?? baseRef, headSha });
    return whole === undefined ? null : { diff: whole, reReview: { from, whole: true } };
  });

  /** One issue or PR read now and weighed: what it starts is claimed, what it shows is kept. */
  const weigh = Effect.fn("AvalonGitHubWatch.weigh")(function* (
    context: LookContext,
    thread: Thread,
    pages: CommentPages = {},
  ) {
    const { orgId, now, account, since, agents, bot, posts, lead } = context;
    const read = yield* readThread(get, thread, since, pages);
    if (read === undefined || "refused" in read) return { later: true, pages };
    if (read.thread === undefined) return { later: false, pages: {} };
    const tally = { later: read.commentsIncomplete, pages: read.nextPages };
    let current: ThreadSnapshot = read.thread;
    const at = `${current.repo.toLowerCase()}#${current.number}`;
    if (read.event !== undefined)
      yield* followPull({
        orgId,
        repo: current.repo,
        number: current.number,
        event: read.event,
      }).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.catchCause((cause) =>
          Effect.logWarning("Avalon couldn't move Space records for a pull request", { cause }),
        ),
      );
    // A question about it stops waiting; its asker learns as of any closed question, unwoken.
    if (current.item === "pull" && !current.open && Option.isSome(chat))
      yield* closeQuestionsAbout(
        {
          orgId,
          key: pullRequestAbout(current.repo, current.number),
          cards: [],
          sparing: [],
          text: read.merged
            ? "Closed: the pull request was merged."
            : "Closed: the pull request was closed.",
          closedAt: now,
        },
        chat.value,
      ).pipe(
        sql.withTransaction,
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.catchCause((cause) =>
          Effect.logWarning("Avalon couldn't close questions about a pull request", { cause }),
        ),
      );
    const by = (login: string | undefined) =>
      login !== undefined && login !== "" && current.author.toLowerCase() === login.toLowerCase();
    const [recorded] =
      current.item === "pull"
        ? yield* sql`SELECT 1 AS present FROM avalon_github_agent_pulls WHERE org_id = ${orgId}
            AND repo = ${current.repo.toLowerCase()} AND number = ${current.number}`
        : [];
    // Avalon's own PR is the App's, or one an agent opened as the owner; a marker alone is anyone's.
    const avalonsPull =
      current.item === "pull" &&
      (by(bot) ||
        (by(account.login) &&
          (recorded !== undefined || isAgentsOwn(current.body, current.author, bot, posts))));
    if (avalonsPull) {
      if (!current.open) pullTags.get(orgId)?.delete(at);
      else if (read.pullTag !== undefined) pullTagsOf(orgId).set(at, read.pullTag);
      const failing = current.open ? yield* failingChecks(orgId, current) : undefined;
      if (!current.open)
        yield* sql`UPDATE avalon_github_agent_pulls SET open = 0
          WHERE org_id = ${orgId} AND repo = ${current.repo.toLowerCase()} AND number = ${current.number}`;
      current = { ...current, failing };
    } else if (recorded !== undefined && !current.open)
      yield* sql`UPDATE avalon_github_agent_pulls SET open = 0
        WHERE org_id = ${orgId} AND repo = ${current.repo.toLowerCase()} AND number = ${current.number}`;
    if (lead === undefined) return tally;
    const [draft] = yield* sql`SELECT 1 AS present FROM avalon_github_handled
      WHERE org_id = ${orgId} AND trigger_key = ${`draft:${at}`}`;
    if (current.item === "pull" && current.draft && draft === undefined)
      yield* sql`INSERT INTO avalon_github_handled (org_id, trigger_key, repo, number, agent_id, outcome, at)
        VALUES (${orgId}, ${`draft:${at}`}, ${current.repo.toLowerCase()}, ${current.number}, NULL, 'seen', ${now})
        ON CONFLICT DO NOTHING`;
    // A comment is weighed once: a later look, or a switch turned on since, never re-reads it.
    const seenKey = (comment: ThreadComment) =>
      `seen:${at}:${comment.kind === "review" ? "r" : "c"}${comment.id}`;
    const seen =
      current.comments.length === 0
        ? new Set<string>()
        : new Set(
            (yield* sql<{ key: string }>`SELECT trigger_key AS key FROM avalon_github_handled
              WHERE org_id = ${orgId} AND trigger_key IN ${sql.in(current.comments.map(seenKey))}`).map(
              (found) => found.key,
            ),
          );
    const repo = current.repo.toLowerCase();
    const triage = context.triage.get(repo);
    const triageFrom =
      current.item === "issue" && current.open && triage?.outcome === "on" ? triage.at : undefined;
    const history = triageFrom === undefined ? undefined : yield* triageHistory(orgId, at);
    const avalonCommented =
      triageFrom !== undefined &&
      current.comments.some((comment) => isAgentsOwn(comment.body, comment.author, bot, posts));
    const fresh = current.comments.filter((comment) => !seen.has(seenKey(comment)));
    current = { ...current, comments: fresh };
    const configuredAgent = context.watched.get(repo)?.agentId;
    const repoAgentId =
      configuredAgent != null && agents.some((agent) => agent.agentId === configuredAgent)
        ? configuredAgent
        : lead.agentId;
    const base = {
      ownerLogin: account.login,
      agents,
      defaultAgentId: repoAgentId,
      mentions: context.watched.get(current.repo.toLowerCase())?.mentions ?? false,
      since: context.startedAt,
      draftSeen: draft !== undefined,
      botLogin: bot,
      agentPosts: posts,
      avalonsPull,
      triageFrom,
      avalonCommented,
      ...history,
      appOn: triageFrom === undefined ? false : yield* context.appOn(repo),
    };
    // Someone who can't write is re-reviewed only from a head whose review GitHub took.
    const last =
      current.item === "pull"
        ? yield* lastReviewed(orgId, current.repo, current.number)
        : undefined;
    const lastPosted =
      current.item === "pull"
        ? yield* lastReviewed(orgId, current.repo, current.number, true)
        : undefined;
    // Who can write is asked of GitHub only for what this look could still claim.
    const everyone: DecideContext = {
      ...base,
      appOn: base.appOn ?? true,
      writes: () => true,
      labeledBy: "",
    };
    const possible = [...decideTriggers(current, everyone)];
    // A stranger's apparent call can hide a triage candidate in the all-writers pass.
    if (triageFrom !== undefined)
      possible.push(
        ...decideTriggers(current, { ...everyone, writes: () => false }).filter(({ kind }) =>
          isTriage(kind),
        ),
      );
    const possibleAgain = reReviewOf(current, last, everyone, now);
    if (possibleAgain !== undefined) possible.push(possibleAgain.trigger);
    const handled =
      possible.length === 0
        ? new Set<string>()
        : new Set(
            (yield* sql<{ key: string }>`SELECT trigger_key AS key FROM avalon_github_handled
              WHERE org_id = ${orgId} AND trigger_key IN ${sql.in(possible.map((one) => one.key))}`).map(
              (found) => found.key,
            ),
          );
    const open = possible.filter((one) => !handled.has(one.key));
    const logins = new Set(open.map((one) => one.author));
    const replyComments = open.some((one) => one.kind === "triage_reply")
      ? triageReplies(current.comments, base)
      : [];
    if (open.some(({ kind }) => isTriage(kind))) logins.add(current.author);
    for (const comment of replyComments) logins.add(comment.author);
    const label = open.some((one) => one.kind === "label")
      ? yield* labelActors(get, current)
      : undefined;
    for (const login of label?.logins ?? []) logins.add(login);
    const writers = new Set<string>();
    for (const login of logins)
      if (yield* canWrite(orgId, current.repo, login, account.login, now))
        writers.add(login.toLowerCase());
    const decide: DecideContext = {
      ...base,
      writes: (login) => writers.has(login.toLowerCase()),
      labeledBy: label?.logins.find((login) => writers.has(login.toLowerCase())),
      labelActorKnown: label?.latest === true,
    };
    const triggerTime = ({ kind, reactTo }: Trigger) => {
      if (reactTo.type === "comment")
        return current.comments.find(({ id }) => id === reactTo.id)?.createdAt ?? now;
      return kind === "review" || kind === "triage" ? current.createdAt : now;
    };
    const triggers = decideTriggers(current, decide);
    const held = new Set<number>();
    if (base.appOn === undefined)
      for (const trigger of decideTriggers(current, { ...decide, appOn: true })) {
        if (!isTriage(trigger.kind) || trigger.inside || handled.has(trigger.key)) continue;
        tally.later = true;
        if (trigger.kind === "triage_reply")
          for (const comment of replyComments) held.add(comment.id);
      }
    const again =
      current.item === "pull"
        ? reReviewOf(current, decide.writes(current.author) ? last : lastPosted, decide, now)
        : undefined;
    for (const trigger of again === undefined
      ? triggers
      : [...triggers.filter((one) => one.key !== again.trigger.key), again.trigger]) {
      if (handled.has(trigger.key)) continue;
      const agentId = agents.some((agent) => agent.agentId === trigger.agentId)
        ? trigger.agentId
        : lead.agentId;
      const happenedAt = triggerTime(trigger);
      const moved =
        again?.trigger === trigger ? yield* changesSince(current, again.from) : undefined;
      // Changes GitHub wouldn't give are read again on the next look; nothing is claimed.
      if (moved === null) continue;
      const triage = isTriage(trigger.kind);
      // A reply `handle` will answer "seen" or "spent" costs no reads. The history read at the
      // start of this look only grows more spent within it, so this never skips a live reply.
      const exhausted =
        trigger.kind === "triage_reply" &&
        history !== undefined &&
        (history.avalonSaid === undefined ||
          history.avalonSaid >= happenedAt ||
          repliesLeft(history.replies, yield* loopGuarded(orgId, repo, trigger.inside)) <= 0);
      const related =
        triage && !exhausted ? yield* readRelatedIssues(get, current, trigger.inside) : undefined;
      const triageConversation =
        triage && trigger.kind === "triage_reply" && !exhausted
          ? yield* readConversation(get, read.thread, decide, trigger.inside)
          : undefined;
      const ownerLogin = account.login.toLowerCase();
      const byOwner = (login: string | undefined) => login?.toLowerCase() === ownerLogin;
      const ownerAuthored =
        trigger.ownerActed === true &&
        byOwner(current.author) &&
        current.item === "issue" &&
        (related?.every((item) => byOwner(item.author)) ?? true) &&
        (triageConversation?.every((comment) => byOwner(comment.author)) ?? true)
          ? true
          : undefined;
      const hasShell = githubWakeHasShell({
        inside: trigger.inside,
        ownerAuthored,
        item: current.item,
      });
      const diff =
        moved !== undefined
          ? moved.diff
          : !hasShell && current.pull !== undefined
            ? yield* readDiff(get, current.repo, {
                base: current.pull.baseSha ?? current.pull.baseRef,
                headSha: current.pull.headSha,
                canReadOn:
                  !trigger.inside || trigger.kind === "review" || trigger.kind === "review_request",
              })
            : undefined;
      const conversation =
        !triage && trigger.inside && !hasShell
          ? yield* readConversation(get, read.thread, decide, true, (login) =>
              canWrite(orgId, repo, login, account.login, now),
            )
          : triageConversation;
      const outcome = yield* handle({
        orgId,
        thread: current,
        trigger,
        ownerLogin: account.login,
        agentId,
        now,
        happenedAt: moved === undefined ? happenedAt : (current.pull?.updatedAt ?? now),
        diff,
        reReview: moved?.reReview,
        ownerAuthored,
        related: related?.map(({ author: _, ...item }) => item),
        conversation,
      });
      if (outcome === "woke") yield* react(current.repo, current.number, trigger);
      const agentName = agents.find((agent) => agent.agentId === agentId)?.name ?? lead.name;
      if (outcome === "capped") {
        const limit = (yield* loopGuarded(orgId, repo, trigger.inside))
          ? PER_THREAD_HOURLY
          : COMPANY_THREAD_HOURLY;
        yield* capComment(orgId, current, agentName, now, limit);
        yield* guardNotice(
          orgId,
          agentId,
          `${STORED_ID.githubHourly}${repo}#${current.number}:${Math.floor(now / HOUR_MS)}`,
          guardLine.hourly(
            agentName,
            `${current.repo}#${current.number}`,
            threadUrl(current),
            limit,
          ),
        );
      }
      if (outcome === "spent")
        yield* guardNotice(
          orgId,
          agentId,
          `${STORED_ID.githubReplies}${repo}#${current.number}`,
          guardLine.replies(agentName, `${current.repo}#${current.number}`, threadUrl(current)),
        );
    }
    for (const comment of fresh.filter((comment) => !held.has(comment.id)))
      yield* sql`INSERT INTO avalon_github_handled (org_id, trigger_key, repo, number, agent_id, outcome, at)
        VALUES (${orgId}, ${seenKey(comment)}, ${current.repo.toLowerCase()}, ${current.number}, NULL, 'seen', ${now})
        ON CONFLICT DO NOTHING`;
    if (held.size > 0) tally.pages = pages;
    return tally;
  });

  const poll = Effect.fn("AvalonGitHubWatch.poll")(function* (
    orgId: AvalonOrgId,
    options?: { readonly force?: boolean },
  ) {
    const now = yield* Clock.currentTimeMillis;
    const account = yield* api.connected();
    // Signed out: nothing is watched until the owner connects GitHub again.
    if (account === null)
      return yield* sql`UPDATE avalon_github_watch
        SET checked_at = NULL, repos_json = NULL, repos_at = NULL, problem = NULL
        WHERE org_id = ${orgId} AND (checked_at IS NOT NULL OR repos_json IS NOT NULL OR problem IS NOT NULL)`;
    let row = yield* watchRow(orgId);
    if (row === undefined || row.login?.toLowerCase() !== account.login.toLowerCase()) {
      // A new login starts watching from now: nothing from before is new work.
      weighed.delete(orgId);
      yield* sql`INSERT INTO avalon_github_watch (org_id, login, started_at, since_at, next_at)
        VALUES (${orgId}, ${account.login}, ${now}, ${now}, 0)
        ON CONFLICT (org_id) DO UPDATE SET login = excluded.login, started_at = excluded.started_at,
          since_at = excluded.since_at, notifications_modified = NULL, events_etag = NULL,
          repos_json = NULL, repos_at = NULL, problem = NULL, checked_at = NULL, next_at = 0`;
      row = yield* watchRow(orgId);
    }
    if (row === undefined || (options?.force !== true && now < row.nextAt)) return;
    // The Connections screen's watch line: told when it changes, not on every look.
    const fail = Effect.fnUntraced(function* (answer: ApiAnswer) {
      const problem = problemOf(answer);
      yield* sql`UPDATE avalon_github_watch SET problem = ${problem}, next_at = ${now + RETRY_MS}
        WHERE org_id = ${orgId}`;
      if (row?.problem === null) yield* refresh.touch(orgId, "connections");
      // Every watched repo goes quiet until an owner signs in again, so the owners hear once.
      if (problem === SIGNED_OUT)
        yield* tellOwners({
          orgId,
          news: {
            id: `${SIGN_IN_NEWS}:${row?.checkedAt ?? row?.startedAt}`,
            about: SIGN_IN_NEWS,
            title: "Sign in to GitHub again",
            line: "Avalon Flow hears nothing from your repos until you do. It's in Settings › Connections.",
            to: { _tag: "settings" },
          },
        });
    });
    let reposChanged = false;
    // Repos stored before Avalon kept each one's id and account are read again now.
    const known = yield* knownRepos(orgId);
    const factsMissing = known.some(
      (entry) => entry.id === undefined || entry.branch === undefined,
    );
    // An empty list is no answer yet, and a login signed in again (no look since) reads afresh.
    if (
      row.reposAt === null ||
      row.checkedAt === null ||
      known.length === 0 ||
      now - row.reposAt > REPOS_EVERY_MS ||
      factsMissing ||
      !reposReadSinceStart.has(orgId)
    ) {
      const before = row.reposJson;
      const failed = yield* refreshRepos(orgId, account, now);
      if (failed !== undefined) return yield* fail(failed);
      const guardsChanged = yield* checkGuards(api.call, orgId, now);
      reposReadSinceStart.add(orgId);
      reposChanged = guardsChanged || (yield* watchRow(orgId))?.reposJson !== before;
    }
    const repos = yield* repoList(orgId);
    const watched = new Map(
      repos.filter((repo) => repo.watched).map((repo) => [repo.repo.toLowerCase(), repo]),
    );
    const threads = new Map<string, Thread>();
    const keyOf = (repo: string, number: number) => `${repo.toLowerCase()}#${number}`;
    const note = (repo: string, number: number, reviewRequested = false, activeAt?: number) => {
      const entry = watched.get(repo.toLowerCase());
      if (entry === undefined) return;
      const key = keyOf(entry.repo, number);
      const existing = threads.get(key);
      if (existing === undefined)
        threads.set(key, {
          repo: entry.repo,
          number,
          reviewRequested,
          ...(activeAt === undefined ? {} : { activeAt }),
        });
      else {
        existing.reviewRequested ||= reviewRequested;
        if (activeAt !== undefined) existing.activeAt = Math.max(existing.activeAt ?? 0, activeAt);
      }
    };
    const since = row.sinceAt - OVERLAP_MS;

    const notifications = yield* get(
      `notifications?all=true&per_page=50&since=${iso(since)}`,
      row.notificationsModified === null
        ? undefined
        : { "If-Modified-Since": row.notificationsModified },
    );
    if (notifications.status !== 200 && notifications.status !== 304)
      return yield* fail(notifications);
    for (const thread of Option.getOrElse(
      notifications.status === 200 ? decodeNotifications(notifications.body) : Option.none(),
      () => [],
    )) {
      const number = /\/(?:issues|pulls)\/(\d+)$/.exec(thread.subject.url ?? "")?.[1];
      if (number !== undefined)
        note(
          thread.repository.full_name,
          Number(number),
          thread.reason === "review_requested",
          thread.updated_at === undefined ? undefined : parsed(thread.updated_at),
        );
    }

    // His own comments and labels never notify him, so his events carry what he does himself.
    // GitHub lists pushes and branch creations with older dates among newer rows, so an old row
    // is skipped, never taken as the end of what is new.
    const readEvents = Effect.fn("AvalonGitHubWatch.readEvents")(function* () {
      const collected: Array<typeof OwnEvent.Type> = [];
      const late: Array<typeof OwnEvent.Type> = [];
      const take = (event: typeof OwnEvent.Type) => {
        const at = parsed(event.created_at);
        if (at >= since) collected.push(event);
        else if (at >= row.startedAt && event.type === "PullRequestEvent") late.push(event);
      };
      let nextEtag: string | null | undefined = undefined;
      let incomplete = false;
      const maxPages = Math.ceil(EVENTS_MAX / EVENTS_PER_PAGE);
      const subPagesPerPage = EVENTS_PER_PAGE / EVENTS_FALLBACK_PER_PAGE;
      for (let page = 1; page <= maxPages && collected.length < EVENTS_MAX; page++) {
        const headers =
          page === 1 && row.eventsEtag !== null ? { "If-None-Match": row.eventsEtag } : undefined;
        const answer = yield* get(
          `users/${account.login}/events?per_page=${EVENTS_PER_PAGE}&page=${page}`,
          headers,
        );
        if (page === 1 && answer.status === 304)
          return {
            events: collected,
            late: undefined,
            nextEtag: answer.headers.etag ?? row.eventsEtag,
            incomplete: false,
          };
        if (answer.truncated === true) {
          yield* Effect.logWarning(
            "AvalonGitHubWatch.look: user events response truncated; retrying page with smaller page size",
            {
              login: account.login,
              page,
              perPage: EVENTS_PER_PAGE,
              fallbackPerPage: EVENTS_FALLBACK_PER_PAGE,
            },
          );
          const startSub = (page - 1) * subPagesPerPage + 1;
          const endSub = page * subPagesPerPage;
          let stop = false;
          for (let sub = startSub; sub <= endSub && collected.length < EVENTS_MAX; sub++) {
            const subAnswer = yield* get(
              `users/${account.login}/events?per_page=${EVENTS_FALLBACK_PER_PAGE}&page=${sub}`,
            );
            if (subAnswer.truncated === true) {
              yield* Effect.logWarning(
                "AvalonGitHubWatch.look: user events response still truncated at fallback page size; skipping events and holding cursors",
                { login: account.login, page: sub, perPage: EVENTS_FALLBACK_PER_PAGE },
              );
              incomplete = true;
              stop = true;
              break;
            }
            const decoded = subAnswer.status === 200 ? decodeEvents(subAnswer.body) : Option.none();
            if (Option.isNone(decoded)) {
              incomplete = true;
              stop = true;
              break;
            }
            for (const event of decoded.value) {
              if (collected.length >= EVENTS_MAX) break;
              take(event);
            }
            if (decoded.value.length < EVENTS_FALLBACK_PER_PAGE) {
              stop = true;
              break;
            }
          }
          if (stop) break;
          continue;
        }
        const decoded = answer.status === 200 ? decodeEvents(answer.body) : Option.none();
        if (Option.isNone(decoded)) {
          incomplete = true;
          break;
        }
        if (page === 1) nextEtag = answer.headers.etag ?? row.eventsEtag;
        for (const event of decoded.value) {
          if (collected.length >= EVENTS_MAX) break;
          take(event);
        }
        if (decoded.value.length < EVENTS_PER_PAGE) break;
      }
      return { events: collected, late, nextEtag, incomplete };
    });
    const eventsResult = yield* readEvents();
    for (const event of eventsResult.events) {
      const number =
        event.payload.issue?.number ?? event.payload.pull_request?.number ?? event.payload.number;
      if (number !== undefined) note(event.repo.name, number, false, parsed(event.created_at));
    }
    // GitHub can list an event long after its date, behind the cursors: a PR opened since the
    // watch started whose first review was never decided is weighed once more.
    const previous = lateSeen.get(orgId);
    const seenNow = new Set<string>();
    const late = (eventsResult.late ?? []).flatMap((event) => {
      const number = event.payload.pull_request?.number ?? event.payload.number;
      if (number === undefined || !watched.has(event.repo.name.toLowerCase())) return [];
      const seen = `${keyOf(event.repo.name, number)}:${event.created_at}`;
      if (previous?.has(seen)) {
        seenNow.add(seen);
        return [];
      }
      return [{ repo: event.repo.name, number, seen }];
    });
    // A late PR this look leaves for the next one must come back, so its event counts as seen
    // only once the PR was weighed.
    const lateNoted = new Map<string, Array<string>>();
    if (late.length > 0) {
      const decided = new Set(
        (yield* sql<{ key: string }>`SELECT trigger_key AS key FROM avalon_github_handled
          WHERE org_id = ${orgId}
            AND trigger_key IN ${sql.in(late.map((one) => `review:${keyOf(one.repo, one.number)}`))}`).map(
          (found) => found.key,
        ),
      );
      for (const one of late) {
        const key = keyOf(one.repo, one.number);
        if (decided.has(`review:${key}`)) {
          seenNow.add(one.seen);
          continue;
        }
        note(one.repo, one.number);
        lateNoted.set(key, [...(lateNoted.get(key) ?? []), one.seen]);
      }
    }

    // An agent's open PRs, for checks that fail with nothing else changing on the PR: each is
    // read whole only when GitHub says its checks or the PR changed.
    const watchedKeys = [...watched.keys()];
    type AgentPull = { repo: string; number: number; headSha: string; etag: string | null };
    const openPulls: ReadonlyArray<AgentPull> =
      watchedKeys.length === 0
        ? []
        : yield* sql<AgentPull>`SELECT repo, number, head_sha AS "headSha", checks_etag AS etag
            FROM avalon_github_agent_pulls WHERE org_id = ${orgId} AND open = 1
              AND lower(repo) IN ${sql.in(watchedKeys)} ORDER BY repo, number`;
    // Only this org's tags: another org's look must not cost this one its conditional reads.
    const openKeys = new Set(openPulls.map((pull) => keyOf(pull.repo, pull.number)));
    const tags = pullTags.get(orgId);
    if (tags !== undefined) {
      for (const key of tags.keys()) if (!openKeys.has(key)) tags.delete(key);
      if (tags.size === 0) pullTags.delete(orgId);
    }
    let agentPulls = openPulls;
    if (openPulls.length > AGENT_PULLS_PER_LOOK) {
      const start = (pullCursor.get(orgId) ?? 0) % openPulls.length;
      agentPulls = [...openPulls.slice(start), ...openPulls.slice(0, start)].slice(
        0,
        AGENT_PULLS_PER_LOOK,
      );
      pullCursor.set(orgId, (start + AGENT_PULLS_PER_LOOK) % openPulls.length);
    } else pullCursor.delete(orgId);
    for (const pull of agentPulls)
      if (!threads.has(keyOf(pull.repo, pull.number)) && (yield* agentPullMoved(orgId, pull)))
        note(pull.repo, pull.number);

    // New commits notify no one: a reviewed PR's head is read from one list per such repo.
    for (const repo of yield* reviewedRepos(orgId, now, watched))
      for (const number of yield* movedHeads(orgId, repo, now)) note(repo, number);

    yield* prune(orgId, now);
    const context = yield* lookContext(orgId, now, account, row);
    // Past the threads one look reads, the rest wait for the next look over the same cursors;
    // what was read stays read unless GitHub says it changed again.
    const read = weighed.get(orgId) ?? new Map<string, Progress>();
    const due = (thread: Thread) => {
      const at = read.get(keyOf(thread.repo, thread.number))?.at;
      return at === undefined || (thread.activeAt ?? 0) > at;
    };
    const ordered = [...threads.values()].toSorted((a, b) => Number(due(b)) - Number(due(a)));
    let later = eventsResult.incomplete || ordered.slice(THREADS_PER_LOOK).some(due);
    for (const thread of ordered.slice(0, THREADS_PER_LOOK)) {
      const key = keyOf(thread.repo, thread.number);
      const tally = yield* weigh(context, thread, read.get(key)?.pages);
      if (tally.later) {
        later = true;
        read.set(key, { pages: tally.pages });
        continue;
      }
      read.set(key, { at: thread.activeAt ?? 0, pages: tally.pages });
      for (const seen of lateNoted.get(key) ?? []) seenNow.add(seen);
    }
    // A 304 has no replacement window, and a failed read only part of one: both keep what was
    // remembered. A full read forgets events that fell off its pages.
    if (eventsResult.late !== undefined) {
      const kept = eventsResult.incomplete ? new Set([...(previous ?? []), ...seenNow]) : seenNow;
      if (kept.size > 0) lateSeen.set(orgId, kept);
      else lateSeen.delete(orgId);
    }
    if (later) weighed.set(orgId, read);
    else weighed.delete(orgId);
    const asked = Number(notifications.headers["x-poll-interval"]);
    const interval = asked > 0 ? asked * 1000 : DEFAULT_INTERVAL_MS;
    // With work left over, the cursors stay put: the next look reads the same and handles the rest.
    yield* later
      ? sql`UPDATE avalon_github_watch SET problem = NULL, checked_at = ${now}, next_at = ${now + interval}
          WHERE org_id = ${orgId}`
      : sql`UPDATE avalon_github_watch SET problem = NULL, checked_at = ${now}, since_at = ${now},
          next_at = ${now + interval},
          notifications_modified = ${notifications.headers["last-modified"] ?? row.notificationsModified},
          events_etag = ${eventsResult.nextEtag ?? row.eventsEtag}
        WHERE org_id = ${orgId}`;
    if (row.checkedAt === null || row.problem !== null)
      yield* untell({ orgId, about: SIGN_IN_NEWS });
    if (row.checkedAt === null || row.problem !== null || reposChanged)
      yield* refresh.touch(orgId, "connections");
  });

  const lookAt = Effect.fn("AvalonGitHubWatch.lookAt")(function* (
    orgId: AvalonOrgId,
    repo: string,
    number: number,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const account = yield* api.connected();
    const row = yield* watchRow(orgId);
    // Only what the poll would read: the same login, a watched repo (never memory), its own context.
    if (account === null || row === undefined) return;
    if (row.login?.toLowerCase() !== account.login.toLowerCase()) return;
    const context = yield* lookContext(orgId, now, account, row);
    const entry = context.watched.get(repo.toLowerCase());
    if (entry === undefined) return;
    yield* weigh(context, { repo: entry.repo, number, reviewRequested: false });
  });

  return AvalonGitHubWatch.of({
    look: Effect.fn("AvalonGitHubWatch.lookOne")(
      (orgId: AvalonOrgId, repo: string, number: number) => lookAt(orgId, repo, number),
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.catchCause((cause) =>
        Effect.logWarning("Avalon's look at one GitHub thread failed", { cause }),
      ),
    ),
    poll: Effect.fn("AvalonGitHubWatch.look")(
      (orgId: AvalonOrgId, options?: { readonly force?: boolean }) => poll(orgId, options),
      Effect.asVoid,
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.catchCause((cause) => Effect.logWarning("Avalon's GitHub look failed", { cause })),
    ),
  });
});

/**
 * What a review's POST came to: GitHub took it, GitHub refused it (nothing was posted), or no
 * answer said either (it may have posted).
 */
export type Sent =
  | { readonly _tag: "posted"; readonly url: string; readonly asOwner: boolean }
  | {
      readonly _tag: "refused";
      readonly reason: "not_allowed" | "unavailable";
      readonly message: string;
    }
  | { readonly _tag: "unknown"; readonly message: string };

const decodeRepoNow = Schema.decodeUnknownOption(
  Schema.Struct({ full_name: Schema.String, private: Schema.Boolean }),
);

/**
 * Why agents ask before posting on `repo`, or undefined where they post on their own: a private
 * repo of the owner's login, or of an organisation it owns. Told by GitHub, never by an event or an
 * agent, and read at each post: a repo can turn public or move. What can't be read asks.
 */
export const asksFirst = Effect.fn("AvalonGitHubWatch.asksFirst")(function* (
  orgId: AvalonOrgId,
  repo: string,
) {
  const api = yield* AvalonGitHubApi;
  const named = repo.trim().toLowerCase();
  const entry = (yield* knownRepos(orgId)).find((one) => one.repo.toLowerCase() === named);
  const login = (yield* api.connected())?.login.toLowerCase();
  if (entry === undefined || (entry.ownerAdmin !== true && named.split("/")[0] !== login))
    return "GitHub doesn't show that repo as the owner's or their own organisation's";
  const answer = yield* api.call({ path: `repos/${entry.repo}` });
  const found = answer.status === 200 ? decodeRepoNow(answer.body) : Option.none();
  if (Option.isNone(found) || found.value.full_name.toLowerCase() !== named)
    return "Avalon Flow couldn't check on GitHub that the repo is private";
  return found.value.private ? undefined : "That repo is public";
});

/**
 * Posts a review on one of the company's repos, signed by the agent: as Avalon's GitHub App where it
 * is installed and can, else as the owner. Whether to ask first is `postReview`'s (`asksFirst`).
 */
const ownerReview = Effect.fn("AvalonGitHubWatch.review")(
  function* (input: {
    readonly orgId: AvalonOrgId;
    readonly agentName: string;
    readonly repo: string;
    readonly number: number;
    readonly body: string;
    readonly event: "COMMENT" | "REQUEST_CHANGES";
    readonly comments: ReadonlyArray<{
      readonly path: string;
      readonly line: number;
      readonly body: string;
    }>;
    /** The head the review is of: GitHub places it there even after a later push. */
    readonly commitId?: string | undefined;
  }) {
    const api = yield* AvalonGitHubApi;
    const get = (path: string) => api.call({ path });
    const ours = yield* companyRepo(input.orgId, input.repo);
    if (ours === undefined)
      return {
        _tag: "refused",
        reason: "not_allowed",
        message:
          "That repo isn't the company's. Ask the owner in chat before posting there, then post with gh in a turn the owner started.",
      } satisfies Sent as Sent;
    const pullAnswer = yield* get(`repos/${ours.repo}/issues/${input.number}`);
    const issue = pullAnswer.status === 200 ? decodeIssue(pullAnswer.body) : Option.none();
    const account = yield* api.connected();
    const app = yield* gitHubApp;
    const asApp = Option.isSome(app) ? yield* app.value.on(ours.repo) : undefined;
    // GitHub refuses changes requested on one's own PR: a PR by whoever posts gets a comment.
    const eventAs = (login: string | undefined) =>
      Option.isSome(issue) &&
      login !== undefined &&
      issue.value.user?.login.toLowerCase() === login.toLowerCase()
        ? "COMMENT"
        : input.event;
    const body = signed(input.body, input.agentName);
    const at = input.commitId === undefined ? {} : { commit_id: input.commitId };
    const post = (
      call: AvalonGitHubApi["Service"]["call"],
      event: "COMMENT" | "REQUEST_CHANGES",
      comments: typeof input.comments,
    ) =>
      call({
        method: "POST",
        path: `repos/${ours.repo}/pulls/${input.number}/reviews`,
        body: {
          ...at,
          body,
          event,
          // Inline comments carry the marker too, so the watch knows them under either login.
          comments: comments.map((comment) => ({
            ...comment,
            body: signed(comment.body, input.agentName),
            side: "RIGHT",
          })),
        },
      });
    const postAll = Effect.fn("AvalonGitHubWatch.postReview")(function* (
      call: AvalonGitHubApi["Service"]["call"],
      login: string | undefined,
    ) {
      const event = eventAs(login);
      const answer = yield* post(call, event, input.comments);
      if (answer.status !== 422 || input.comments.length === 0) return answer;
      return yield* call({
        method: "POST",
        path: `repos/${ours.repo}/pulls/${input.number}/reviews`,
        body: {
          ...at,
          body: signed(
            [input.body, ...input.comments.map((c) => `**${c.path}:${c.line}**\n${c.body}`)].join(
              "\n\n",
            ),
            input.agentName,
          ),
          event,
        },
      });
    });
    let answer =
      asApp === undefined
        ? yield* postAll(api.call, account?.login)
        : yield* postAll(asApp.call, asApp.login);
    // Where the App can't write, the owner's login posts it, and the agent says so.
    const fellBack = asApp !== undefined && (answer.status === 403 || answer.status === 404);
    if (fellBack) answer = yield* postAll(api.call, account?.login);
    const url =
      typeof answer.body === "object" && answer.body !== null
        ? Reflect.get(answer.body, "html_url")
        : undefined;
    if (answer.status < 300 && typeof url === "string")
      return { _tag: "posted", url, asOwner: fellBack } satisfies Sent as Sent;
    const message = postProblem("review", answer);
    // Only GitHub's own refusal says nothing was posted; no answer, or a server error, doesn't.
    return answer.status >= 400 && answer.status < 500
      ? ({ _tag: "refused", reason: "unavailable", message } satisfies Sent as Sent)
      : ({ _tag: "unknown", message } satisfies Sent as Sent);
  },
  Effect.catchTags({
    SqlError: () =>
      Effect.succeed<Sent>({
        _tag: "refused",
        reason: "unavailable",
        message: "Avalon Flow couldn't read its repo list.",
      }),
  }),
);

/**
 * Every five seconds the scheduler asks; each org is looked at only when its next look is due.
 * With the App's webhook (`appHook.ts`), its deliveries' looks run here, and its set-up is kept.
 */
const runtimeLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const watch = yield* AvalonGitHubWatch;
    const sql = yield* SqlClient.SqlClient;
    const ticks = yield* Scheduler.Scheduler;
    const hook = yield* Effect.serviceOption(AvalonGitHubHook);
    if (Option.isSome(hook)) {
      yield* hook.value.serve(watch.look).pipe(Effect.forkScoped);
      yield* ticks.register("avalon-github-hook", hook.value.tick());
    }
    yield* ticks.register(
      "avalon-github-watch",
      sql<{
        orgId: string;
      }>`SELECT DISTINCT org_id AS "orgId" FROM avalon_leads ORDER BY org_id`.pipe(
        Effect.flatMap((orgs) =>
          Effect.forEach(orgs, (org) => watch.poll(AvalonOrgId.make(org.orgId)), { discard: true }),
        ),
        Effect.catchCause((cause) =>
          Effect.logWarning("Avalon's GitHub watch scan failed", { cause }),
        ),
      ),
    );
  }),
);

export const layer = Layer.effect(AvalonGitHubWatch, make);
export const liveLayer = runtimeLayer.pipe(Layer.provideMerge(layer), Layer.provide(ghApiLayer));

/**
 * A review sent with the owner's GitHub connected, and what came of it; undefined while GitHub
 * isn't connected, when nothing was sent.
 */
export const sendReview = Effect.fn("AvalonGitHubWatch.sendReview")(function* (
  lead: { readonly orgId: AvalonOrgId; readonly agentId: string },
  input: {
    readonly repo: string;
    readonly number: number;
    readonly body?: string | undefined;
    readonly event?: "COMMENT" | "REQUEST_CHANGES" | undefined;
    readonly comments?:
      | ReadonlyArray<{ readonly path: string; readonly line: number; readonly body: string }>
      | undefined;
  },
  commitId?: string,
) {
  const api = yield* AvalonGitHubApi;
  if ((yield* api.connected()) === null) return undefined;
  if (input.body === undefined)
    return yield* new AvalonChatError({
      reason: "invalid_state",
      message: "A review needs a body.",
    });
  const sql = yield* SqlClient.SqlClient;
  const [named] = yield* sql<{ name: string }>`SELECT name FROM avalon_leads
    WHERE org_id = ${lead.orgId} AND agent_id = ${lead.agentId}`.pipe(
    Effect.orElseSucceed(() => []),
  );
  return yield* ownerReview({
    orgId: lead.orgId,
    agentName: named?.name ?? "Agent",
    repo: input.repo,
    number: input.number,
    body: input.body,
    event: input.event ?? "COMMENT",
    comments: input.comments ?? [],
    commitId,
  });
});

const decodePostedComment = Schema.decodeUnknownOption(
  Schema.Struct({
    html_url: Schema.String,
    created_at: Schema.String,
  }),
);

// Words under eval: change them only with the triage cases.
const COMMENT_SEND = {
  notCompany: "That repo isn't the company's. Nothing was posted.",
  app: (repo: string) => `Avalon Flow's GitHub App isn't installed on ${repo}. Nothing was posted.`,
  disconnected: "GitHub isn't connected. The owner connects it in Settings, Connections.",
  rejected: (answer: ApiAnswer) => postProblem("comment", answer),
  unavailable: "Avalon Flow couldn't read its repo list. Nothing was posted.",
};

type SentIssueComment =
  | { readonly _tag: "posted"; readonly url: string; readonly createdAt: number }
  | { readonly _tag: "asks"; readonly why: string }
  | {
      readonly _tag: "refused";
      readonly reason: "not_allowed" | "unavailable";
      readonly message: string;
    }
  | { readonly _tag: "unknown" };

export const sendIssueComment = Effect.fn("AvalonGitHubWatch.sendIssueComment")(
  function* (
    orgId: AvalonOrgId,
    input: {
      readonly repo: string;
      readonly number: number;
      readonly body: string;
      readonly outside: boolean;
    },
  ) {
    const api = yield* AvalonGitHubApi;
    const ours = yield* companyRepo(orgId, input.repo);
    if (ours === undefined)
      return {
        _tag: "refused",
        reason: "not_allowed",
        message: COMMENT_SEND.notCompany,
      } satisfies SentIssueComment as SentIssueComment;
    const why = yield* asksFirst(orgId, ours.repo);
    if (why !== undefined)
      return { _tag: "asks", why } satisfies SentIssueComment as SentIssueComment;
    const app = yield* gitHubApp;
    const asApp = Option.isSome(app) ? yield* app.value.on(ours.repo) : undefined;
    if (input.outside && asApp === undefined)
      return {
        _tag: "refused",
        reason: "not_allowed",
        message: COMMENT_SEND.app(input.repo),
      } satisfies SentIssueComment as SentIssueComment;
    const request = {
      path: `repos/${ours.repo}/issues/${input.number}/comments`,
      method: "POST",
      body: { body: input.body },
    } as const;
    const owner = Effect.fn("AvalonGitHubWatch.sendIssueCommentAsOwner")(function* () {
      if ((yield* api.connected()) === null) return undefined;
      return yield* api.call(request);
    });
    let answer = asApp === undefined ? yield* owner() : yield* asApp.call(request);
    if (!input.outside && asApp !== undefined && (answer?.status === 403 || answer?.status === 404))
      answer = (yield* owner()) ?? answer;
    if (answer === undefined)
      return {
        _tag: "refused",
        reason: "unavailable",
        message: COMMENT_SEND.disconnected,
      } satisfies SentIssueComment as SentIssueComment;
    if (answer.status >= 400 && answer.status < 500)
      return {
        _tag: "refused",
        reason: "unavailable",
        message: COMMENT_SEND.rejected(answer),
      } satisfies SentIssueComment as SentIssueComment;
    const posted =
      answer.status >= 200 && answer.status < 300
        ? decodePostedComment(answer.body)
        : Option.none();
    const createdAt = Option.isSome(posted) ? Date.parse(posted.value.created_at) : NaN;
    return Option.isSome(posted) && Number.isFinite(createdAt)
      ? ({
          _tag: "posted",
          url: posted.value.html_url,
          createdAt,
        } satisfies SentIssueComment as SentIssueComment)
      : ({ _tag: "unknown" } satisfies SentIssueComment as SentIssueComment);
  },
  Effect.catchTags({
    SqlError: () =>
      Effect.succeed<SentIssueComment>({
        _tag: "refused",
        reason: "unavailable",
        message: COMMENT_SEND.unavailable,
      }),
  }),
);

/**
 * What `avalon_github_review` answers for a review GitHub took. A review someone asked for is told to
 * them in their chat (`askedFor.ts`); Avalon's own review of one pull request (`boundReview`) tells the
 * owner only of a block, as its turn's closing line says (`eventPrompt.ts`).
 */
export const postedResult = (
  sent: Extract<Sent, { _tag: "posted" }>,
  review?: "asked" | "kins" | "outside",
  checks?: string,
) => {
  const asOwner = sent.asOwner ? " as the owner: Avalon Flow's GitHub App can't write there" : "";
  return {
    status: "posted" as const,
    url: sent.url,
    next:
      (review === "asked"
        ? `Posted on the PR${asOwner}. Tell the person who asked, in one or two sentences, what it found, with the link.`
        : review === "kins"
          ? `Posted on the PR${asOwner}. If nothing in it blocks, end with avalon_skip; if it blocks, send the owner the one sentence your instructions shape, with the link.`
          : review === "outside"
            ? "Posted on the PR as a comment. Avalon Flow tells the owner itself if it blocks; write nothing more."
            : sent.asOwner
              ? "Posted on the PR as the owner: Avalon Flow's GitHub App can't write there. Tell the owner in one line with the link, and that it went out as them."
              : "Posted on the PR. Tell the owner in one line with the link.") +
      (checks === undefined || review === "outside" || review === "kins"
        ? ""
        : ` Avalon Flow added this line to the review: "${checks}" Say it as written; you ran no tests.`),
  };
};

/**
 * `avalon_github_review` with the owner's GitHub connected: posted on the company's repos and then
 * told, never a card. Undefined while GitHub isn't connected.
 */
export const ownerGitHubReview = Effect.fn("AvalonGitHubWatch.ownerGitHubReview")(function* (
  lead: { readonly orgId: AvalonOrgId; readonly agentId: string; readonly wakeupId?: string },
  input: Parameters<typeof sendReview>[1],
  commitId?: string,
) {
  const api = yield* AvalonGitHubApi;
  const account = yield* api.connected();
  if (account === null) return undefined;
  if (input.body === undefined)
    return yield* new AvalonChatError({
      reason: "invalid_state",
      message: "A review needs a body.",
    });
  const ours = yield* companyRepo(lead.orgId, input.repo);
  if (ours === undefined)
    return yield* new AvalonChatError({
      reason: "not_allowed",
      message:
        "That repo isn't the company's. Ask the owner in chat before posting there, then post with gh in a turn the owner started.",
    });
  const repo = ours.repo;
  const get = (path: string) => api.call({ path });
  const answer = yield* get(`repos/${repo}/pulls/${input.number}`);
  const pull =
    answer.status === 200 && !answer.truncated
      ? Option.getOrUndefined(decodeReviewPull(answer.body))
      : undefined;
  const head = commitId ?? pull?.head.sha;
  if (!head)
    return yield* new AvalonChatError({
      reason: "unavailable",
      message: "Avalon Flow couldn't read the pull request's head. Nothing was posted.",
    });
  const author = pull?.user?.login;
  const inside =
    pull?.head.sha === head &&
    pull.head.repo?.full_name.toLowerCase() === repo.toLowerCase() &&
    author !== undefined &&
    (yield* checkAuthorLinked(lead.orgId, author)) &&
    (author.toLowerCase() === account.login.toLowerCase() ||
      (yield* writesTo(get, repo, author)) === true);
  const checks = yield* checksAt(lead.orgId, repo, head);
  const line = checksLine(checks, head, inside);
  const mayOffer = yield* checksFollowUp({ orgId: lead.orgId, repo, checks });
  const sent = yield* sendReview(lead, { ...input, repo, body: `${input.body}\n\n${line}` }, head);
  if (sent === undefined) return undefined;
  if (sent._tag === "posted") {
    const wakeupId = lead.wakeupId;
    if (wakeupId !== undefined) {
      const { orgId, agentId } = lead;
      const reviewedHead = head;
      yield* Effect.gen(function* () {
        const chat = yield* turnChat({ orgId, agentId: AvalonAgentId.make(agentId), wakeupId });
        if (chat?.asked !== true) return;
        const chats = yield* Effect.serviceOption(AvalonChatRepository);
        if (Option.isNone(chats)) return;
        const hub = yield* Effect.serviceOption(AvalonChatHub);
        const sql = yield* SqlClient.SqlClient;
        yield* sql.withTransaction(
          Effect.gen(function* () {
            const [ownerChat] = yield* sql<{ chatId: AvalonChatId }>`SELECT c.chat_id AS "chatId"
            FROM avalon_leads l JOIN avalon_chats c ON c.org_id = l.org_id AND c.chat_id = l.owner_chat_id
            JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
            WHERE l.org_id = ${orgId} AND l.agent_id = ${agentId} AND c.chat_id = ${chat.chatId}
              AND c.kind = 'direct' AND c.archived_at IS NULL
              AND EXISTS (SELECT 1 FROM avalon_chat_members m WHERE m.org_id = c.org_id
                AND m.chat_id = c.chat_id AND m.principal_kind = 'person'
                AND m.person_id = a.owner_person_id AND m.left_at IS NULL)`;
            if (ownerChat === undefined) return;
            const words = mayOffer ? yield* claimChecksWords(orgId, repo) : undefined;
            const message = yield* chats.value.insertMessage({
              orgId,
              chatId: ownerChat.chatId,
              audience: "chat",
              messageId: AvalonMessageId.make(`${STORED_ID.reviewOwner}${sent.url}`),
              author: { _tag: "system" },
              kind: "system",
              body: `${postedLine(`${repo}#${input.number}`, reviewedHead, sent.url)}\n\n${line}${words === undefined ? "" : `\n\n${words}`}`,
              intent: null,
              mentions: [],
              replyTo: null,
              widgetId: null,
              floorRunId: null,
              status: "posted",
              sentBy: null,
              clientMessageId: null,
              createdAt: DateTime.formatIso(yield* DateTime.now),
              editedAt: null,
            });
            if (Option.isSome(hub))
              yield* sql.afterCommit(hub.value.publish({ type: "message.posted", orgId, message }));
          }),
        );
      }).pipe(
        Effect.catch((error) =>
          Effect.logWarning("Avalon couldn't tell the owner about the review", {
            error: error._tag,
          }),
        ),
      );
    }
    return postedResult(sent, undefined, line);
  }
  return yield* new AvalonChatError({
    reason: sent._tag === "refused" ? sent.reason : "unavailable",
    message: sent.message,
  });
});
