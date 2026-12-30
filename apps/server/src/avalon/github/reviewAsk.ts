import {
  AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  type AvalonOrgId,
  AvalonPersonId,
  AvalonWakeupId,
} from "@t3tools/contracts/avalonChat";
import type { AvalonEvent } from "@t3tools/contracts/avalonLead";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { McpInvocationScope } from "../../mcp/McpInvocationContext.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { peopleBehind, SHARED_REFUSAL, turnChat } from "../lead/Audience.ts";
import { teammatesLimited } from "../lead/AvalonBudget.ts";
import * as LeadAccess from "../lead/LeadAccess.ts";
import { resolveLead } from "../lead/LeadMemory.ts";
import * as Reach from "../lead/Reach.ts";
import { toolAdmitted } from "../lead/SharedTools.ts";
import { isOwnerHimself, ownerLevel, ownerLevelAsked } from "../people/AvalonAccess.ts";
import { cutText } from "../text.ts";
import { reviewAccessRefused } from "./askedFor.ts";
import {
  askedOfOwner,
  blocksKey,
  boundReview,
  headKey,
  POSTING,
  receiptOf,
} from "./boundReview.ts";
import {
  type ApiAnswer,
  asksFirst,
  claimTrigger,
  FIRST_REVIEW_HEAD,
  AvalonGitHubApi,
  listOpenPulls,
  ownerGitHubReview,
  PER_THREAD_HOURLY,
  postedResult,
  sendReview,
  DIFF_CAP,
  diffStarts,
  readDiff,
  pieceEnd,
  wholeDiff,
  readThread,
  reclaimable,
  writesTo,
} from "./GitHubWatch.ts";
import { reviewText } from "./reviewDiff.ts";
import type { Trigger } from "./githubTriggers.ts";
import {
  checkAuthorLinked,
  checksAt,
  checksFollowUp,
  checksLine,
  claimChecksWords,
} from "./headChecks.ts";
import { companyRepo, isMemoryRepo, repoList } from "./githubWatchStore.ts";

/**
 * A person's request, in a direct or group chat with an agent, for a review of pull requests on the
 * company's watched repos they can read. It enters the watch's own path (`claimTrigger`) as a
 * re-requested review would: same lane, key and caps, a turn with no shell bound to that pull
 * request and head, and the outcome told to them from the post's receipt (`askedFor.ts`).
 */

export const AskInput = Schema.Struct({
  repo: Schema.optional(Schema.String.annotate({ description: "owner/name." })),
  number: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
});
export const AskResult = Schema.Struct({
  pulls: Schema.Array(
    Schema.Struct({
      repo: Schema.String,
      number: Schema.Int,
      head: Schema.String,
      outcome: Schema.String,
    }),
  ),
  next: Schema.String,
});

const LIST_PAGE = 100;
const QUEUED = "queued";
const NOTHING = "Nothing was started.";
const short = (sha: string) => sha.slice(0, 7);
const REPO_NAME = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const validRepo = (repo: string) =>
  REPO_NAME.test(repo) && !repo.split("/").some((part) => part === "." || part === "..");

export const ASK_REFUSAL = {
  chat: `A review needs one person asking in a direct or group chat with you. ${NOTHING}`,
  restricted: (name: string, agent: string) =>
    `${name} and ${agent} can't message each other. The owner can lift that. ${NOTHING}`,
  limit: (name: string) =>
    `${name} has reached today's limit. They can ask again later. ${NOTHING}`,
  disconnected: `GitHub isn't connected to Avalon Flow. The owner or a co-owner connects it in Settings, Connections, GitHub. ${NOTHING}`,
  unreachable: `Avalon Flow couldn't reach GitHub just now. ${NOTHING}`,
  memory: (repo: string) =>
    `${repo} is Avalon Flow's memory repo, which it never reviews. ${NOTHING}`,
  unreadable: (repo: string) => `Avalon Flow couldn't confirm GitHub access to ${repo}. ${NOTHING}`,
  noLogin: (name: string) =>
    `Avalon Flow can review only named public repos for ${name} until the owner or a co-owner sets or confirms a GitHub username in Team. ${NOTHING}`,
} as const;
export const PULL_REFUSAL = {
  missing: `Avalon Flow can't find this pull request. ${NOTHING}`,
  closed: `It isn't open. ${NOTHING}`,
  capped: `Avalon Flow has worked on it ${PER_THREAD_HOURLY} times this past hour. Ask again later. ${NOTHING}`,
  diff: `Avalon Flow couldn't read that pull request's changes just now. ${NOTHING}`,
  underWay: "a review of this head is already under way",
  refused: "GitHub refused for now",
} as const;
export const POST_REFUSAL = {
  other: (ref: string) =>
    `This turn reviews only ${ref}, the pull request someone asked for. Nothing was posted.`,
  only: (ref: string) => `This turn reviews only ${ref}. Nothing was posted.`,
  chatOnly: (repo: string) =>
    `${repo} isn't one of the company's repositories, so nothing is posted on that repository. Send the review in chat with avalon_send instead.`,
  again: (ref: string) => `The review of ${ref} is already posted. Nothing more was posted.`,
  unsure: (ref: string) =>
    `A review of ${ref} was sent and GitHub never said whether it took it, so Avalon Flow sends no other. Nothing was posted.`,
  unknown: (ref: string) =>
    `GitHub didn't say whether it took the review of ${ref}, so Avalon Flow won't send it again. It may be on the pull request.`,
  askFirst: (why: string) =>
    `${why}, so nothing was posted. Ask the owner in chat before posting there, then post in a turn the owner started.`,
} as const;

const decodeVisibility = Schema.decodeUnknownOption(Schema.Struct({ private: Schema.Boolean }));

const refuse = (message: string) =>
  Effect.fail(new AvalonChatError({ reason: "not_allowed", message }));

/**
 * Whether a person may see `repo` on GitHub: it is public, or the GitHub username on their Avalon
 * profile is a collaborator there; the owner's own ask reads as the connected login. GitHub's
 * answer when it gave none. The one check for both a review ask and `avalon_github_read`.
 */
type GitHubViewer = { readonly himself: boolean; readonly login: string | null };

const maySeeTogether = Effect.fn("AvalonGitHubReviewAsk.maySeeTogether")(function* (
  get: (path: string) => Effect.Effect<ApiAnswer>,
  repo: string,
  people: ReadonlyArray<GitHubViewer>,
) {
  const viewers = people.filter((person) => !person.himself);
  if (viewers.length === 0) return "yes" as const;
  const answer = yield* get(`repos/${repo}`);
  const visibility = answer.status === 200 ? decodeVisibility(answer.body) : Option.none();
  if (Option.isNone(visibility)) return answer;
  if (!visibility.value.private) return "yes" as const;
  for (const { login } of viewers) {
    if (login === null) return "no" as const;
    const member = yield* get(`repos/${repo}/collaborators/${encodeURIComponent(login)}`);
    if (member.status === 404) return "no" as const;
    if (member.status !== 204) return member;
  }
  return "yes" as const;
});

export const maySee = (
  get: (path: string) => Effect.Effect<ApiAnswer>,
  repo: string,
  who: GitHubViewer,
) => maySeeTogether(get, repo, [who]);

const mayReadAskedReview = Effect.fn("AvalonGitHubReviewAsk.mayRead")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly agentId: string;
  readonly askedBy: string;
  readonly repo: string;
}) {
  if (yield* isMemoryRepo(input.repo)) return false;
  const sql = yield* SqlClient.SqlClient;
  const [asker] = yield* sql<{ login: string | null; owner: string }>`SELECT
      p.github_login AS login, a.owner_person_id AS owner
    FROM avalon_people p JOIN avalon_agents a ON a.org_id = p.org_id AND a.agent_id = ${input.agentId}
    WHERE p.org_id = ${input.orgId} AND p.person_id = ${input.askedBy} AND p.removed_at IS NULL`;
  if (asker === undefined) return false;
  const api = yield* AvalonGitHubApi;
  if ((yield* api.connected()) === null) return false;
  const himself = isOwnerHimself({ personId: asker.owner }, input.askedBy);
  const get = (path: string) => api.call({ path });
  if ((yield* maySee(get, input.repo, { himself, login: asker.login })) !== "yes") return false;
  // The connected login must still reach the repo before a queued excerpt is used.
  return !himself || (yield* get(`repos/${input.repo}`)).status === 200;
});

/** Before the prompt receives the queued excerpt. The queue's settlement tells the asker. */
export const askedReviewMayStart = Effect.fn("AvalonGitHubReviewAsk.mayStart")(function* (
  event: Extract<AvalonEvent, { _tag: "github" }>,
  wakeupId: AvalonWakeupId,
) {
  if (event.askedBy === undefined) return true;
  if (yield* mayReadAskedReview({ ...event, askedBy: event.askedBy })) return true;
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE avalon_events SET json = json_set(json, '$._reviewAccessRefusedIn', ${wakeupId})
    WHERE org_id = ${event.orgId} AND event_id = ${event.eventId}
      AND wakeup_id = ${wakeupId} AND state = 'claimed'`;
  return false;
});

/** The one person whose own direct chat with this agent the turn answers, or undefined. */
export const askerOf = Effect.fn("AvalonGitHubReviewAsk.asker")(function* (turn: {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly wakeupId: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const chat = yield* turnChat(turn);
  if (chat === undefined || !chat.asked) return undefined;
  const suffix = `:${turn.agentId}`;
  const [direct] = yield* sql<{ key: string | null }>`SELECT direct_key AS key FROM avalon_chats
    WHERE org_id = ${turn.orgId} AND chat_id = ${chat.chatId} AND kind = 'direct'
      AND archived_at IS NULL`;
  if (direct?.key == null || !direct.key.endsWith(suffix)) return undefined;
  const personId = AvalonPersonId.make(direct.key.slice(0, -suffix.length));
  const behind = yield* peopleBehind(turn);
  if (
    behind === undefined ||
    !behind.askers.has(personId) ||
    [...behind.readers, ...behind.askers].some((person) => person !== personId)
  )
    return undefined;
  const [person] = yield* sql<{ name: string; login: string | null }>`SELECT
      display_name AS name, github_login AS login FROM avalon_people
    WHERE org_id = ${turn.orgId} AND person_id = ${personId} AND removed_at IS NULL`;
  return person === undefined
    ? undefined
    : { personId, chatId: AvalonChatId.make(chat.chatId), owner: behind.owner, ...person };
});

const reviewAsker = Effect.fn("AvalonGitHubReviewAsk.reviewAsker")(function* (
  turn: Parameters<typeof askerOf>[0],
) {
  const direct = yield* askerOf(turn);
  if (direct !== undefined) return { ...direct, group: false, readers: [] };
  const chat = yield* turnChat(turn);
  if (chat === undefined || !chat.asked) return undefined;
  const behind = yield* peopleBehind(turn);
  if (behind === undefined || behind.askers.size !== 1) return undefined;
  const [personId] = behind.askers;
  if (personId === undefined) return undefined;
  const sql = yield* SqlClient.SqlClient;
  const [person] = yield* sql<{ name: string; login: string | null }>`SELECT
      p.display_name AS name, p.github_login AS login
    FROM avalon_chats c JOIN avalon_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
    JOIN avalon_people p ON p.org_id = m.org_id AND p.person_id = m.person_id
    WHERE c.org_id = ${turn.orgId} AND c.chat_id = ${chat.chatId}
      AND c.kind IN ('team_group', 'project_group') AND c.archived_at IS NULL
      AND m.principal_kind = 'person' AND m.role <> 'guest' AND m.left_at IS NULL
      AND p.person_id = ${personId} AND p.removed_at IS NULL
      AND EXISTS (SELECT 1 FROM avalon_chat_members a WHERE a.org_id = c.org_id
        AND a.chat_id = c.chat_id AND a.principal_kind = 'agent'
        AND a.agent_id = ${turn.agentId} AND a.left_at IS NULL)
    ORDER BY m.member_id LIMIT 1`;
  if (person === undefined) return undefined;
  const others = [...behind.readers].filter((reader) => reader !== personId);
  const readers =
    others.length === 0
      ? []
      : yield* sql<{ personId: string; login: string | null }>`SELECT person_id AS "personId",
          CASE WHEN removed_at IS NULL THEN github_login END AS login
        FROM avalon_people WHERE org_id = ${turn.orgId} AND person_id IN ${sql.in(others)}
        ORDER BY person_id`;
  if (readers.length !== others.length) return undefined;
  return {
    ...person,
    personId,
    chatId: AvalonChatId.make(chat.chatId),
    owner: behind.owner,
    group: true,
    readers,
  };
});

export const maySeeInChat = Effect.fn("AvalonGitHubReviewAsk.maySeeInChat")(function* (
  turn: Parameters<typeof askerOf>[0],
  repo: string,
) {
  const asker = yield* reviewAsker(turn);
  if (asker === undefined) return false;
  if (!(yield* Reach.reaches(turn.orgId, Reach.person(asker.personId), Reach.agent(turn.agentId))))
    return false;
  const api = yield* AvalonGitHubApi;
  if ((yield* api.connected()) === null) return false;
  const viewers = [asker, ...asker.readers].map((reader) => ({
    himself: reader.personId === asker.owner,
    login: reader.login,
  }));
  return (yield* maySeeTogether((path) => api.call({ path }), repo, viewers)) === "yes";
});

/**
 * Which pull requests a person's ask names, checked, and each one that passes queued as the watch
 * queues a re-requested review. The server decides which and whether; the model only asks.
 */
export const askReview = Effect.fn("AvalonGitHubReviewAsk.ask")(function* (
  scope: McpInvocationScope,
  input: typeof AskInput.Type,
) {
  const lead = yield* resolveLead(scope);
  if (!(yield* toolAdmitted(lead, "avalon_github_review_ask", input)))
    return yield* refuse(SHARED_REFUSAL);
  const sql = yield* SqlClient.SqlClient;
  const { orgId } = lead;
  const agentId = AvalonAgentId.make(lead.agentId);
  const asker = yield* reviewAsker(lead);
  if (asker === undefined) return yield* refuse(ASK_REFUSAL.chat);
  const [agent] = yield* sql<{ name: string; ownerPersonId: string }>`SELECT l.name,
      a.owner_person_id AS "ownerPersonId" FROM avalon_leads l
    JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
    WHERE l.org_id = ${orgId} AND l.agent_id = ${agentId}`;
  const agentName = agent?.name ?? "this agent";
  const owner = { personId: agent?.ownerPersonId ?? "" };
  if (
    (yield* Reach.mayReach(orgId, Reach.person(asker.personId), Reach.agent(agentId))) !== "allowed"
  )
    return yield* refuse(ASK_REFUSAL.restricted(asker.name, agentName));
  const now = yield* Clock.currentTimeMillis;
  // Each review is a turn of theirs, counted as ChatWake counts their messages, owner-level never.
  const exempt = yield* ownerLevel(orgId, asker.personId);
  const dailyTurns = yield* LeadAccess.dailyTurns;
  const overLimit = exempt
    ? Effect.succeed(false)
    : Effect.gen(function* () {
        if (!(yield* teammatesLimited(orgId))) return false;
        const used = yield* LeadAccess.recentTurns({ orgId, personId: asker.personId, now });
        return used.turns >= dailyTurns;
      });
  if (yield* overLimit) return yield* refuse(ASK_REFUSAL.limit(asker.name));

  const api = yield* AvalonGitHubApi;
  const account = yield* api.connected();
  if (account === null) return yield* refuse(ASK_REFUSAL.disconnected);
  const get = (path: string, headers?: Record<string, string>) =>
    api.call({ path, ...(headers === undefined ? {} : { headers }) });
  // The connected login is the owner's: his own ask reads as him, anyone else's as themselves.
  const himself = isOwnerHimself(owner, asker.personId);
  const login = asker.login ?? (himself ? account.login : null);
  // A self-entered name can filter public pulls in this person's own chat, not authorize a read.
  const [selection] =
    login === null && !asker.group
      ? yield* sql<{
          pending: string | null;
        }>`SELECT github_login_pending AS pending FROM avalon_people
        WHERE org_id = ${orgId} AND person_id = ${asker.personId} AND removed_at IS NULL`
      : [];
  const pullAuthor = login ?? selection?.pending ?? null;
  const viewers = [
    { himself, login },
    ...asker.readers.map((reader) => ({
      himself: isOwnerHimself(owner, reader.personId),
      login: reader.login,
    })),
  ];
  const mayAsk = (repo: string) =>
    maySeeTogether(get, repo, viewers).pipe(
      Effect.map((may) =>
        typeof may === "string" ? may : may.status === 404 ? ("no" as const) : ("error" as const),
      ),
    );
  const notAllowed = (repo: string) =>
    login === null ? ASK_REFUSAL.noLogin(asker.name) : ASK_REFUSAL.unreadable(repo);
  const known = yield* repoList(orgId);
  const repos: Array<string> = [];
  let chatOnly = false;
  if (input.repo !== undefined) {
    const repo = input.repo.trim();
    if (!validRepo(repo)) return yield* refuse(notAllowed(repo));
    if (yield* isMemoryRepo(repo)) return yield* refuse(ASK_REFUSAL.memory(repo));
    const entry = known.find((one) => one.repo.toLowerCase() === repo.toLowerCase());
    chatOnly = entry === undefined;
    const target = entry?.repo ?? repo;
    const may = yield* mayAsk(target);
    if (may === "error") return yield* refuse(ASK_REFUSAL.unreachable);
    if (may === "no") return yield* refuse(notAllowed(repo));
    repos.push(target);
  } else {
    if (pullAuthor === null) return yield* refuse(ASK_REFUSAL.noLogin(asker.name));
    for (const entry of known) {
      if (!entry.watched) continue;
      const may = yield* mayAsk(entry.repo);
      if (may === "error") return yield* refuse(ASK_REFUSAL.unreachable);
      if (may === "yes") repos.push(entry.repo);
    }
  }

  // One PR by repo and number; otherwise the open ones there, theirs unless Avalon has no login.
  const candidates: Array<{ repo: string; number: number; head: string }> = [];
  const cut: Array<string> = [];
  if (input.repo !== undefined && input.number !== undefined)
    candidates.push({ repo: repos[0]!, number: input.number, head: "" });
  else
    for (const repo of repos) {
      const open = yield* listOpenPulls(api, repo, { orderBy: "CREATED_AT", limit: LIST_PAGE });
      if (Option.isNone(open)) return yield* refuse(ASK_REFUSAL.unreachable);
      if (open.value.hasNextPage) cut.push(repo);
      for (const pull of open.value.pulls)
        if (
          (pullAuthor === null || pull.authorLogin?.toLowerCase() === pullAuthor.toLowerCase()) &&
          (input.number === undefined || pull.number === input.number)
        )
          candidates.push({ repo, number: pull.number, head: pull.headSha });
    }
  candidates.sort((a, b) => a.repo.localeCompare(b.repo) || a.number - b.number);

  /** What is known of a head: undefined while it may be claimed, else what to tell them. */
  const told = Effect.fn("AvalonGitHubReviewAsk.told")(function* (
    repo: string,
    number: number,
    head: string,
  ) {
    const key = headKey(repo, number, head);
    const [row] = yield* sql<{ outcome: string; at: number }>`
      SELECT outcome, at FROM avalon_github_handled
      WHERE org_id = ${orgId} AND trigger_key = ${key}`;
    if (row === undefined || reclaimable(row, now)) return undefined;
    if (row.outcome === "capped") return PULL_REFUSAL.capped;
    // The watch's first look at a PR holds its head under the PR's own first-review key.
    const keys =
      row.outcome === FIRST_REVIEW_HEAD ? [key, `review:${repo.toLowerCase()}#${number}`] : [key];
    const [event] = yield* sql<{ state: string }>`
      SELECT state FROM avalon_events
      WHERE org_id = ${orgId} AND tag = 'github' AND json_extract(json, '$.trigger.key') IN ${sql.in(keys)}
      ORDER BY queued_at DESC, rowid DESC LIMIT 1`;
    return event?.state === "queued" || event?.state === "claimed"
      ? PULL_REFUSAL.underWay
      : undefined;
  });
  /** The checks line recorded by an earlier posted review of this head, for re-asks. */
  const priorChecksOf = Effect.fn("AvalonGitHubReviewAsk.priorChecks")(function* (
    repo: string,
    number: number,
    head: string,
  ) {
    const key = headKey(repo, number, head);
    const [row] = yield* sql<{ outcome: string; url: string | null }>`
      SELECT outcome, review_url AS url FROM avalon_github_handled
      WHERE org_id = ${orgId} AND trigger_key = ${key}`;
    if (row === undefined || receiptOf(row.url)._tag !== "posted") return undefined;
    const keys =
      row.outcome === FIRST_REVIEW_HEAD ? [key, `review:${repo.toLowerCase()}#${number}`] : [key];
    const [event] = yield* sql<{ checks: string | null; offer: number | null }>`
      SELECT json_extract(json, '$._reviewChecks.line') AS checks,
        json_extract(json, '$._reviewChecks.offer') AS offer
      FROM avalon_events
      WHERE org_id = ${orgId} AND tag = 'github'
        AND json_extract(json, '$.trigger.key') IN ${sql.in(keys)}
        AND json_extract(json, '$._reviewChecks.line') IS NOT NULL
      ORDER BY queued_at DESC, rowid DESC LIMIT 1`;
    if (event?.checks == null) return undefined;
    const words = event.offer === 1 ? yield* claimChecksWords(orgId, repo) : undefined;
    return `${event.checks}${words === undefined ? "" : `\n\n${words}`}`;
  });
  const pulls: Array<(typeof AskResult.Type)["pulls"][number]> = [];
  let queued = 0;
  let replyChat = asker.group ? undefined : asker.chatId;
  // Once GitHub refuses Avalon for now, the rest aren't asked of it: each reads as refused.
  let refused: { readonly until: number | undefined } | undefined;
  for (const candidate of candidates) {
    const line = (outcome: string, head = candidate.head) =>
      pulls.push({ repo: candidate.repo, number: candidate.number, head: short(head), outcome });
    if (refused !== undefined) {
      line(PULL_REFUSAL.refused);
      continue;
    }
    // A head already handled reads as that with no call to GitHub.
    const known =
      candidate.head === ""
        ? undefined
        : yield* told(candidate.repo, candidate.number, candidate.head);
    if (known !== undefined) {
      line(known);
      continue;
    }
    if (yield* overLimit) {
      line(ASK_REFUSAL.limit(asker.name));
      continue;
    }
    const read = yield* readThread(
      get,
      { repo: candidate.repo, number: candidate.number, reviewRequested: true },
      now,
    );
    if (read !== undefined && "refused" in read) {
      refused = read.refused;
      line(PULL_REFUSAL.refused);
      continue;
    }
    const thread = read?.thread;
    if (thread === undefined || thread.item !== "pull" || thread.pull === undefined) {
      line(PULL_REFUSAL.missing);
      continue;
    }
    const pull = thread.pull;
    const facts = (outcome: string) => line(outcome, pull.headSha);
    if (!thread.open) {
      facts(PULL_REFUSAL.closed);
      continue;
    }
    const inside =
      !chatOnly &&
      (thread.author.toLowerCase() === account.login.toLowerCase() ||
        (yield* writesTo(get, thread.repo, thread.author)) === true);
    const trigger: Trigger = {
      key: headKey(thread.repo, thread.number, pull.headSha),
      kind: "review_request",
      agentId,
      inside,
      author: thread.author,
      association: thread.association,
      text: cutText(thread.body, 4_000),
      reactTo: { type: "issue" },
    };
    const before = yield* told(thread.repo, thread.number, pull.headSha);
    if (before !== undefined) {
      facts(before);
      continue;
    }
    // This turn has no shell: the server reads the diff of the head it admits.
    const diff = yield* readDiff(get, thread.repo, {
      base: pull.baseSha ?? pull.baseRef,
      headSha: pull.headSha,
    });
    if (diff === undefined) {
      facts(PULL_REFUSAL.diff);
      continue;
    }
    if (!(yield* toolAdmitted(lead, "avalon_github_review_ask", input)))
      return yield* refuse(SHARED_REFUSAL);
    if (replyChat === undefined) {
      const chats = yield* AvalonChatService;
      const direct = yield* chats.createDirect(
        { _tag: "person", orgId, personId: asker.personId },
        { orgId, agentId },
      );
      replyChat = direct.chatId;
    }
    const priorChecks = yield* priorChecksOf(thread.repo, thread.number, pull.headSha);
    const outcome = yield* claimTrigger({
      orgId,
      thread,
      trigger,
      ownerLogin: account.login,
      agentId,
      now,
      happenedAt: now,
      diff,
      askedBy: asker.personId,
      asked: { chatId: replyChat, wakeupId: AvalonWakeupId.make(lead.wakeupId) },
    });
    if (outcome === "woke") queued += 1;
    facts(
      outcome === "woke"
        ? priorChecks === undefined
          ? QUEUED
          : `${QUEUED}\n\n${priorChecks}`
        : outcome === "seen"
          ? ((yield* told(thread.repo, thread.number, pull.headSha)) ?? PULL_REFUSAL.underWay)
          : PULL_REFUSAL.capped,
    );
  }
  const refusedNote =
    refused === undefined
      ? ""
      : ` GitHub refused Avalon Flow's requests for now, so ${pulls
          .filter((pull) => pull.outcome === PULL_REFUSAL.refused)
          .map((pull) => `${pull.repo}#${pull.number}`)
          .join(", ")} weren't queued${
          refused.until === undefined
            ? ""
            : `; GitHub takes requests again in about ${Math.max(1, Math.ceil((refused.until - now) / 60_000))} minutes`
        }: tell them so, and to ask again then.`;
  const cutNote =
    cut.length === 0
      ? ""
      : ` ${cut.join(", ")} has more than ${LIST_PAGE} open pull requests and Avalon Flow read only the newest ${LIST_PAGE}: for another, ask by number.`;
  const where = asker.group ? "their direct chat with you" : "this chat";
  return {
    pulls,
    next:
      (pulls.length === 0
        ? `${asker.name} has no open pull requests there. ${NOTHING}`
        : queued > 0
          ? chatOnly
            ? `Tell them each line as it reads. You haven't read a queued one yet: the review comes to ${where}; nothing is posted on that repository.`
            : `Tell them each line as it reads. You haven't read a queued one yet: Avalon Flow tells them in ${where} when its review is posted, or that it didn't finish.`
          : "Tell them each line as it reads.") +
      refusedNote +
      cutNote,
  };
});

export const DiffInput = Schema.Struct({
  from: Schema.optional(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).annotate({
      description: "The character to read on from, as the diff or the last answer names it.",
    }),
  ),
});
export const DiffResult = Schema.Struct({
  diff: Schema.String,
  from: Schema.Int,
  to: Schema.Int,
  length: Schema.Int,
  next: Schema.String,
});
export const DIFF_REFUSAL = {
  unbound:
    "avalon_github_diff reads only the pull request a review turn is for; read any other with gh. Nothing was read.",
  unread: "Avalon Flow couldn't read that pull request's changes just now. Nothing was read.",
} as const;
/** How `avalon_github_diff` ends: the diff's end, or as far as GitHub's answer went. */
export const DIFF_NEXT = {
  end: "That is the end of the diff.",
  partial:
    "That is as far as Avalon Flow could read: GitHub's answer stopped there, so the rest of the diff stays unread and your review is partial.",
} as const;
/** What a piece says when more follows it: the calls left, which may already be under way. */
export const diffFollows = (starts: ReadonlyArray<number>) =>
  `More follows, from ${starts.join(", ")}: call for ${starts.length > 1 ? "all you haven't yet, in one step" : "it if you haven't yet"}.`;
const decodeRange = Schema.decodeUnknownOption(
  Schema.Struct({
    baseRef: Schema.String,
    baseSha: Schema.NullOr(Schema.String),
    from: Schema.NullOr(Schema.String),
    whole: Schema.NullOr(Schema.Number),
    plan: Schema.NullOr(
      Schema.fromJsonString(Schema.Struct({ selection: Schema.optional(Schema.Unknown) })),
    ),
  }),
);

/**
 * `avalon_github_diff`: the diff a review turn's prompt shows, read on in pieces from where it was
 * cut, of the same range at the same head, so a review with no shell can read all of it.
 */
export const readReviewDiff = Effect.fn("AvalonGitHubReviewAsk.diff")(function* (
  lead: { readonly orgId: AvalonOrgId; readonly agentId: string; readonly wakeupId: string },
  input: typeof DiffInput.Type,
) {
  const bound = yield* boundReview(lead);
  if (bound === undefined || bound.head === undefined) return yield* refuse(DIFF_REFUSAL.unbound);
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{
    askedBy: string | null;
    baseRef: string;
    baseSha: string | null;
    from: string | null;
    whole: number | null;
    plan: string | null;
  }>`SELECT json_extract(json, '$.askedBy') AS "askedBy",
      json_extract(json, '$.trigger.pull.baseRef') AS "baseRef",
      json_extract(json, '$.trigger.pull.baseSha') AS "baseSha",
      json_extract(json, '$.trigger.pull.reReview.from') AS "from",
      json_extract(json, '$.trigger.pull.reReview.whole') AS whole,
      json_extract(json, '$._reviewDiff') AS plan
    FROM avalon_events WHERE org_id = ${lead.orgId} AND event_id = ${bound.eventId}`;
  const range = decodeRange(row);
  if (Option.isNone(range)) return yield* refuse(DIFF_REFUSAL.unread);
  if (
    row?.askedBy != null &&
    !(yield* mayReadAskedReview({ ...lead, repo: bound.repo, askedBy: row.askedBy }))
  )
    return yield* refuse(reviewAccessRefused(`${bound.repo}#${bound.number}`));
  const api = yield* AvalonGitHubApi;
  const read = yield* wholeDiff(
    (path, headers) => api.call({ path, ...(headers === undefined ? {} : { headers }) }),
    bound.repo,
    {
      base:
        range.value.from !== null && range.value.whole !== 1
          ? range.value.from
          : (range.value.baseSha ?? range.value.baseRef),
      headSha: bound.head,
    },
  );
  if (read === undefined) return yield* refuse(DIFF_REFUSAL.unread);
  // A review queued before compact diffs reads the original text; one queued with a selection
  // of a merge's range, before re-reviews of merges read the whole PR, can't be read on.
  const { plan } = range.value;
  if (plan?.selection !== undefined) return yield* refuse(DIFF_REFUSAL.unread);
  const text = plan === null ? read.text : reviewText(read.text);
  const from = Math.min(input.from ?? 0, text.length);
  const to = pieceEnd(text, Math.min(text.length, from + DIFF_CAP));
  return {
    diff: text.slice(from, to),
    from,
    to,
    length: text.length,
    next:
      to < text.length
        ? diffFollows(diffStarts(text, to))
        : read.partial
          ? DIFF_NEXT.partial
          : DIFF_NEXT.end,
  };
});

/** A review for no asked pull request: where agents ask first, only in a turn an owner started. */
const unaskedReview = Effect.fn("AvalonGitHubReviewAsk.unasked")(function* (
  lead: { readonly orgId: AvalonOrgId; readonly agentId: string; readonly wakeupId: string },
  input: Parameters<typeof sendReview>[1],
) {
  if ((yield* (yield* AvalonGitHubApi).connected()) === null) return undefined;
  const why = yield* asksFirst(lead.orgId, input.repo);
  if (why !== undefined && !(yield* ownerLevelAsked(lead.orgId, lead.agentId, lead.wakeupId)))
    return yield* refuse(POST_REFUSAL.askFirst(why));
  return yield* ownerGitHubReview(lead, input);
});

/**
 * `avalon_github_review`. A turn bound to one pull request at one head (`boundReview`) posts there
 * once, its receipt on the head's row, the head claimed before anything is sent and kept unless
 * GitHub refused it. An outside review is a comment only. One nobody asked for posts only where
 * agents needn't ask (`asksFirst`).
 */
export const postReview = Effect.fn("AvalonGitHubReviewAsk.post")(function* (
  lead: { readonly orgId: AvalonOrgId; readonly agentId: string; readonly wakeupId: string },
  input: Parameters<typeof sendReview>[1],
) {
  const bound = yield* boundReview(lead);
  if (bound === undefined) return yield* unaskedReview(lead, input);
  const sql = yield* SqlClient.SqlClient;
  const ref = `${bound.repo}#${bound.number}`;
  if (input.repo.trim().toLowerCase() !== bound.repo.toLowerCase() || input.number !== bound.number)
    return bound.asked
      ? yield* refuse(POST_REFUSAL.other(ref))
      : bound.outside
        ? yield* refuse(POST_REFUSAL.only(ref))
        : yield* unaskedReview(lead, input);
  const ours = yield* companyRepo(lead.orgId, bound.repo);
  if (ours === undefined)
    return yield* refuse(
      bound.asked
        ? POST_REFUSAL.chatOnly(bound.repo)
        : "That repo isn't the company's. Ask the owner in chat before posting there, then post with gh in a turn the owner started.",
    );
  const receipt = bound.reask ? receiptOf(bound.eventUrl) : receiptOf(bound.url);
  if (receipt._tag !== "none")
    return yield* refuse(
      receipt._tag === "posted" ? POST_REFUSAL.again(ref) : POST_REFUSAL.unsure(ref),
    );
  if (bound.head === undefined || bound.head === "")
    return yield* refuse("Avalon Flow couldn't read the pull request's head. Nothing was posted.");
  const why = bound.asked ? undefined : yield* asksFirst(lead.orgId, ours.repo);
  if (why !== undefined) {
    if (!bound.outside) return yield* refuse(POST_REFUSAL.askFirst(why));
    yield* sql`UPDATE avalon_events SET json = json_set(json, '$._reviewAsks', 1)
      WHERE org_id = ${lead.orgId} AND event_id = ${bound.eventId}`;
    return yield* refuse(askedOfOwner(why));
  }
  const claimed = bound.reask
    ? yield* sql`UPDATE avalon_events SET json = json_set(json, '$._reviewReceipt', ${POSTING})
        WHERE org_id = ${lead.orgId} AND event_id = ${bound.eventId}
          AND json_extract(json, '$._reviewReceipt') IS NULL
        RETURNING event_id`
    : yield* sql`UPDATE avalon_github_handled SET review_url = ${POSTING}
        WHERE org_id = ${lead.orgId} AND trigger_key = ${bound.key} AND review_url IS NULL
        RETURNING trigger_key`;
  if (claimed.length === 0) return yield* refuse(POST_REFUSAL.again(ref));
  // The queue sees the turn acted, so a failure after this isn't run again.
  yield* sql`INSERT INTO avalon_lead_tool_calls (org_id, wakeup_id, call_key, request_hash)
    VALUES (${lead.orgId}, ${lead.wakeupId}, ${`github-review:${bound.eventId}`},
      ${input.event ?? "COMMENT"})
    ON CONFLICT DO NOTHING`;
  // What the agent meant, by the head, which a requeued event keeps: a block is told (`askedFor.ts`).
  // On a re-ask, keep the earlier block intact until the replacement review is actually posted.
  if (!bound.reask && input.event === "REQUEST_CHANGES")
    yield* sql`INSERT INTO avalon_github_handled (org_id, trigger_key, repo, number, agent_id, outcome, at)
      VALUES (${lead.orgId}, ${blocksKey(bound.key)}, ${bound.repo.toLowerCase()}, ${bound.number},
        ${lead.agentId}, 'blocks', ${yield* Clock.currentTimeMillis})
      ON CONFLICT DO NOTHING`;
  const giveBack = bound.reask
    ? sql`UPDATE avalon_events SET json = json_remove(json, '$._reviewReceipt')
        WHERE org_id = ${lead.orgId} AND event_id = ${bound.eventId}
          AND json_extract(json, '$._reviewReceipt') = ${POSTING}`.pipe(
        Effect.andThen(
          sql`DELETE FROM avalon_lead_tool_calls WHERE org_id = ${lead.orgId}
            AND wakeup_id = ${lead.wakeupId} AND call_key = ${`github-review:${bound.eventId}`}`,
        ),
      )
    : sql`UPDATE avalon_github_handled SET review_url = NULL
        WHERE org_id = ${lead.orgId} AND trigger_key = ${bound.key} AND review_url = ${POSTING}`.pipe(
        Effect.andThen(
          sql`DELETE FROM avalon_lead_tool_calls WHERE org_id = ${lead.orgId}
            AND wakeup_id = ${lead.wakeupId} AND call_key = ${`github-review:${bound.eventId}`}`,
        ),
        Effect.andThen(
          sql`DELETE FROM avalon_github_handled WHERE org_id = ${lead.orgId}
            AND trigger_key = ${blocksKey(bound.key)}`,
        ),
      );
  // Nothing left this server before a failure here: the head is given back. An outsider's pull
  // request gets a comment only; whether it blocks is kept above, for the owner.
  const checks =
    input.body === undefined ? undefined : yield* checksAt(lead.orgId, ours.repo, bound.head);
  const [event] = yield* sql<{ author: string | null }>`
    SELECT json_extract(json, '$.trigger.author') AS author FROM avalon_events
    WHERE org_id = ${lead.orgId} AND event_id = ${bound.eventId}
      AND json_extract(json, '$.trigger.inside') = 1
      AND json_extract(json, '$.trigger.pull.fork') = 0
  `.pipe(Effect.orElseSucceed(() => []));
  const inside = event?.author != null && (yield* checkAuthorLinked(lead.orgId, event.author));
  const line = checks === undefined ? undefined : checksLine(checks, bound.head, inside);
  const offer =
    checks !== undefined && (yield* checksFollowUp({ orgId: lead.orgId, repo: ours.repo, checks }));
  const sent = yield* sendReview(
    lead,
    {
      ...input,
      ...(line === undefined ? {} : { body: `${input.body}\n\n${line}` }),
      ...(bound.outside ? { event: "COMMENT" } : {}),
    },
    bound.head,
  ).pipe(Effect.tapError(() => giveBack));
  if (sent === undefined) {
    yield* giveBack;
    return undefined;
  }
  switch (sent._tag) {
    case "posted": {
      const postedAt = yield* Clock.currentTimeMillis;
      yield* sql.withTransaction(
        Effect.gen(function* () {
          if (bound.reask) {
            yield* sql`UPDATE avalon_github_handled
              SET outcome = 'woke', agent_id = ${lead.agentId}, at = ${postedAt}, review_url = ${sent.url}
              WHERE org_id = ${lead.orgId} AND trigger_key = ${bound.key}`;
            if (input.event === "REQUEST_CHANGES")
              yield* sql`INSERT INTO avalon_github_handled (org_id, trigger_key, repo, number, agent_id, outcome, at)
                VALUES (${lead.orgId}, ${blocksKey(bound.key)}, ${bound.repo.toLowerCase()}, ${bound.number},
                  ${lead.agentId}, 'blocks', ${postedAt})
                ON CONFLICT (org_id, trigger_key) DO UPDATE SET agent_id = excluded.agent_id, at = excluded.at`;
            else
              yield* sql`DELETE FROM avalon_github_handled
                WHERE org_id = ${lead.orgId} AND trigger_key = ${blocksKey(bound.key)}`;
            yield* sql`UPDATE avalon_events
              SET json = json_set(json, '$._reviewReceipt', ${sent.url}, '$._reviewBlocks', ${input.event === "REQUEST_CHANGES" ? 1 : 0})
              WHERE org_id = ${lead.orgId} AND event_id = ${bound.eventId}`;
          } else {
            yield* sql`UPDATE avalon_github_handled SET review_url = ${sent.url}
              WHERE org_id = ${lead.orgId} AND trigger_key = ${bound.key}`;
          }
          if (line !== undefined)
            yield* sql`UPDATE avalon_events
              SET json = json_set(json, '$._reviewChecks', json_object('line', ${line}, 'offer',
                ${offer ? 1 : 0} AND json_extract(json, '$.trigger.inside') = 1))
              WHERE org_id = ${lead.orgId} AND event_id = ${bound.eventId}`;
        }),
      );
      return postedResult(sent, bound.asked ? "asked" : bound.outside ? "outside" : "kins", line);
    }
    case "refused":
      yield* giveBack;
      return yield* new AvalonChatError({ reason: sent.reason, message: sent.message });
    case "unknown":
      return yield* new AvalonChatError({
        reason: "unavailable",
        message: POST_REFUSAL.unknown(ref),
      });
  }
});
