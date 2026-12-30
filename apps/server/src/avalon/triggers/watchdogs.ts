import {
  AvalonAgentId,
  AvalonChatId,
  AvalonOrgId,
  AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import {
  AvalonEvent,
  AvalonEventId,
  type AvalonLeadDomain,
  type MemoryItemHead,
} from "@t3tools/contracts/avalonLead";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { AvalonWatchdog } from "@t3tools/contracts/avalonTriggers";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { tellOwners } from "../bell/bell.ts";
import * as SqlError from "effect/sql/SqlError";

import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import { shortHash } from "../shortHash.ts";
import * as Scheduler from "../../scheduling/Scheduler.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import { CHIEF_OF_STAFF_DOMAIN, ENGINEERING_DOMAIN, liveLead } from "../lead/orgLeads.ts";
import { indexIsStale } from "../memory/buildIndex.ts";
import { memoryDateMillis } from "../memory/frontMatter.ts";
import * as Memory from "../memory/Memory.ts";
import * as MemoryCache from "../memory/MemoryCache.ts";
import { endOfDay } from "../work/recordRows.ts";
import { githubRef } from "./deferralGithub.ts";
import { withRuns } from "./deferralRuns.ts";
import { repoList } from "../github/githubWatchStore.ts";
import * as AvalonTriggerInbox from "./AvalonTriggerInbox.ts";
import * as AvalonTriggerService from "./AvalonTriggerService.ts";
import * as AvalonTriggerStore from "./AvalonTriggerStore.ts";
import * as Pings from "./pings.ts";
import { chaseTitle } from "../lead/OutsideContent.ts";
import { textLocale, type TextClock } from "../work/companyProfile.ts";
import { ownerDateTime } from "./deferrals.ts";
import { DAY_MS, HOUR_MS, MINUTE_MS } from "../durations.ts";

const WATCHDOG_EVERY_MS: Readonly<Record<AvalonWatchdog, number>> = {
  github_recheck: 10 * MINUTE_MS,
  stale_review: 30 * MINUTE_MS,
  promise_overdue: 30 * MINUTE_MS,
  objective_at_risk: 6 * HOUR_MS,
  index_freshness: HOUR_MS,
  trigger_reconcile: 15 * MINUTE_MS,
};
const READ_TIMEOUT = "30 seconds";
const PAGE = 100;
const decodeEvent = Schema.decodeUnknownEffect(AvalonEvent);

/** One issue or pull request as GitHub has it now. */
export interface GithubItemState {
  readonly number: number;
  readonly kind: "issue" | "pull";
  readonly state: "open" | "closed" | "merged";
  /** Pending review requests on a pull request, with when each was made (epoch ms). */
  readonly reviewRequests: ReadonlyArray<{ readonly login: string; readonly requestedAt: number }>;
}

export class AvalonWatchdogGithubError extends Schema.TaggedError<AvalonWatchdogGithubError>()(
  "AvalonWatchdogGithubError",
  {
    cause: Schema.optionalKey(Schema.Defect()),
    orgId: AvalonOrgId,
    repo: Schema.String,
    reason: Schema.Literals(["unavailable", "timeout"]),
  },
) {}

export interface AvalonWatchdogGithubReaderShape {
  /** Read-only and batched: one call per repo for all of its numbers. Unknown numbers are left out. */
  readonly readRepo: (
    orgId: AvalonOrgId,
    repo: string,
    numbers: ReadonlyArray<number>,
  ) => Effect.Effect<ReadonlyArray<GithubItemState>, AvalonWatchdogGithubError>;
}

// githubReaders.ts replaces this with reads as the owner's GitHub login. Without it the GitHub
// watchdogs stay off and `github_recheck` requests wait in the inbox.
export const AvalonWatchdogGithubReader = Context.Reference<AvalonWatchdogGithubReaderShape | null>(
  "t3/avalon/triggers/watchdogs/AvalonWatchdogGithubReader",
  { defaultValue: () => null },
);

export class AvalonWatchdogsError extends Schema.TaggedError<AvalonWatchdogsError>()(
  "AvalonWatchdogsError",
  { orgId: AvalonOrgId, watchdog: Schema.String, cause: Schema.Defect() },
) {}

export class AvalonWatchdogs extends Context.Service<
  AvalonWatchdogs,
  {
    readonly run: (
      watchdog: AvalonWatchdog,
      orgId: AvalonOrgId,
    ) => Effect.Effect<void, AvalonWatchdogsError>;
  }
>()("t3/avalon/triggers/watchdogs/AvalonWatchdogs") {}

interface Link {
  readonly repo: string;
  readonly number: number;
}
type Item = MemoryItemHead & { readonly duplicate: boolean };
const refKey = (repo: string, number: number) => `${repo.toLowerCase()}#${number}`;
const githubUrl = (repo: string, state: GithubItemState) =>
  `https://github.com/${repo}/${state.kind === "issue" ? "issues" : "pull"}/${state.number}`;
const isDone = (state: GithubItemState) =>
  state.state === (state.kind === "issue" ? "closed" : "merged");

/** What a condition can test, from an issue or PR's current state rather than an event. */
function conditionFactsFromState(repo: string, state: GithubItemState): GithubConditionFacts {
  return {
    event: state.kind === "pull" ? "pull_request" : "issues",
    action: state.state === "open" ? "opened" : "closed",
    repo,
    number: state.number,
    merged: state.kind === "pull" ? state.state === "merged" : null,
  };
}

/** The repos the owner's watch covers in this org: his and his organisations', minus those he left alone. */
export const watchedRepos = (orgId: AvalonOrgId) =>
  repoList(orgId).pipe(
    Effect.map((repos) => repos.flatMap((repo) => (repo.watched ? [repo.repo] : []))),
    Effect.orElseSucceed((): ReadonlyArray<string> => []),
  );

/** An item's GitHub links, deduplicated. */
function linksOf(item: MemoryItemHead): ReadonlyArray<Link> {
  const seen = new Map<string, Link>();
  for (const link of item.links) {
    const ref = githubRef(link);
    if (ref !== undefined) seen.set(refKey(ref.repo, ref.number), ref);
  }
  return [...seen.values()];
}

/** The repos a condition can be met in: its own, or every repo the owner's watch covers. */
function conditionLinks(item: MemoryItemHead, repos: ReadonlyArray<string>): ReadonlyArray<Link> {
  if (item.on === undefined) return [];
  const { repo, number } = item.on;
  if (repo !== undefined) return [{ repo, number }];
  return repos.map((watched) => ({ repo: watched, number }));
}

/** What a condition can test, built from GitHub's state of an item. */
interface GithubConditionFacts {
  readonly event: string;
  readonly action: string | null;
  readonly repo: string;
  readonly number: number | null;
  readonly merged: boolean | null;
}

/** Open, valid memory items whose `on` condition the facts satisfy. */
function matchConditions(
  facts: GithubConditionFacts,
  items: ReadonlyArray<MemoryItemHead>,
): ReadonlyArray<MemoryItemHead> {
  return items.filter(
    ({ on, status, invalid_at, superseded_by }) =>
      on !== undefined &&
      status === "open" &&
      invalid_at === null &&
      superseded_by === null &&
      on.event === facts.event &&
      on.action === facts.action &&
      on.number === facts.number &&
      (on.merged === undefined || on.merged === facts.merged) &&
      (on.repo === undefined || on.repo.toLowerCase() === facts.repo.toLowerCase()),
  );
}

interface Lead {
  readonly agentId: AvalonAgentId;
  readonly owner: AvalonPersonId;
  readonly chatId: AvalonChatId;
}

/** A memory due as the reminder line writes it: "Fri, 13 Nov, 9:00 am", or the day alone for a date. */
function dueWords(due: string, clock: TextClock) {
  return due.length === 10
    ? formatAvalonWhen(Date.parse(`${due}T12:00:00Z`), "day", { zone: "UTC", locale: clock.locale })
    : ownerDateTime(memoryDateMillis(due), clock);
}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const inbox = yield* AvalonTriggerInbox.AvalonTriggerInbox;
  const store = yield* AvalonTriggerStore.AvalonTriggerStore;
  const triggers = yield* AvalonTriggerService.AvalonTriggerService;
  const queue = yield* AvalonEventQueue.AvalonEventQueue;
  const memory = yield* Memory.Memory;
  const pings = yield* Pings.AvalonPings;
  const cache = yield* MemoryCache.MemoryCache;
  const ticks = yield* Scheduler.Scheduler;
  // GitHub findings go to the engineering lead; overdue promises to the chief of staff.
  const leadOf = Effect.fn("AvalonWatchdogs.lead")(function* (
    orgId: AvalonOrgId,
    prefer: AvalonLeadDomain = ENGINEERING_DOMAIN,
  ) {
    const row = yield* liveLead(sql, orgId, { prefer }).pipe(NodeSqliteClient.readOnly);
    return row === undefined
      ? undefined
      : ({
          agentId: row.agentId,
          owner: row.ownerPersonId,
          chatId: row.ownerChatId,
        } satisfies Lead);
  });

  const openItems = (orgId: AvalonOrgId) =>
    memory
      .query(orgId, { status: "open", excludeInvalid: true })
      .pipe(
        Effect.map((items) =>
          items.filter((item) => !item.duplicate && item.superseded_by === null),
        ),
      );

  /** One bounded read per repo; a repo that fails or times out is reported, not retried here. */
  const readStates = Effect.fn("AvalonWatchdogs.readStates")(function* (
    orgId: AvalonOrgId,
    reader: AvalonWatchdogGithubReaderShape,
    links: ReadonlyArray<Link>,
  ) {
    const byRepo = new Map<string, { readonly repo: string; readonly numbers: Set<number> }>();
    for (const link of links) {
      const key = link.repo.toLowerCase();
      const entry = byRepo.get(key) ?? { repo: link.repo, numbers: new Set<number>() };
      entry.numbers.add(link.number);
      byRepo.set(key, entry);
    }
    const states = new Map<string, GithubItemState>();
    const failed = new Set<string>();
    for (const [key, { repo, numbers }] of [...byRepo].toSorted(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    )) {
      const read = yield* reader
        .readRepo(
          orgId,
          repo,
          [...numbers].toSorted((a, b) => a - b),
        )
        .pipe(
          Effect.timeoutOrElse({
            duration: READ_TIMEOUT,
            orElse: () =>
              Effect.fail(new AvalonWatchdogGithubError({ orgId, repo, reason: "timeout" })),
          }),
          Effect.result,
        );
      if (Result.isFailure(read)) {
        failed.add(key);
        yield* Effect.logWarning("Avalon watchdog GitHub read failed", {
          orgId,
          repo,
          reason: read.failure.reason,
        });
        continue;
      }
      for (const state of read.success)
        if (numbers.has(state.number)) states.set(refKey(repo, state.number), state);
    }
    return {
      failed: (link: Link) => failed.has(link.repo.toLowerCase()),
      state: (link: Link) => states.get(refKey(link.repo, link.number)),
    };
  });

  type Finding = { readonly dedupeKey: string; readonly finding: string; readonly item: Item };
  /** Enqueues code-built findings for the lead, skipping ones already queued under their key. */
  const enqueueFindings = Effect.fn("AvalonWatchdogs.enqueueFindings")(function* (
    orgId: AvalonOrgId,
    lead: Lead,
    findings: ReadonlyArray<Finding>,
    now: number,
  ) {
    for (const { dedupeKey, finding, item } of findings) {
      const [seen] = yield* sql`SELECT event_id FROM avalon_events
        WHERE org_id = ${orgId} AND dedupe_key = ${dedupeKey} ORDER BY event_id LIMIT 1`;
      if (seen !== undefined) continue;
      yield* queue.enqueue(
        yield* decodeEvent({
          _tag: "watchdog",
          orgId,
          eventId: AvalonEventId.make(`watchdog-${shortHash(`${orgId}\0${dedupeKey}`, 32)}`),
          agentId: lead.agentId,
          receivedAt: DateTime.formatIso(DateTime.makeUnsafe(now)),
          dedupeKey,
          // Server-written text; GitHub only supplied states, never prose.
          provenance: { _tag: "system" },
          finding,
          itemIds: [item.id],
        }),
      );
    }
  });

  const githubRecheck = Effect.fn("AvalonWatchdogs.githubRecheck")(function* (orgId: AvalonOrgId) {
    const reader = yield* AvalonWatchdogGithubReader;
    // Without a reader nothing is compared, so the requests wait rather than being consumed.
    if (reader === null) return;
    const now = yield* Clock.currentTimeMillis;
    const requests = yield* inbox.listPending(orgId, PAGE, undefined, ["github_recheck"]);
    // A deferral a tap cancelled is no longer tracked, whatever memory still says.
    const items = (yield* withRuns(orgId, yield* openItems(orgId)).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    )).filter((item) => item.status === "open");
    const tracked = items.filter((item) => item.kind === "commitment" || item.kind === "deferral");
    const conditions = items.filter((item) => item.on !== undefined);
    const repos =
      conditions.length === 0
        ? []
        : yield* watchedRepos(orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql));
    const wanted = [
      ...tracked.flatMap((item) => linksOf(item)),
      ...conditions.flatMap((item) => conditionLinks(item, repos)),
    ];
    const github = yield* readStates(orgId, reader, wanted);

    const findings: Array<Finding> = [];
    for (const item of tracked) {
      const links = linksOf(item);
      if (links.length === 0 || links.some(github.failed)) continue;
      const done = links.flatMap((link) => {
        const state = github.state(link);
        return state !== undefined && isDone(state)
          ? [{ url: githubUrl(link.repo, state), state: state.state }]
          : [];
      });
      if (done.length !== links.length) continue;
      const evidence = done.map(({ url }) => url);
      findings.push({
        item,
        dedupeKey: `watchdog:github_recheck:done:${item.id}:${evidence.join(",")}`,
        finding: `Verified on GitHub by code: ${done.map(({ url, state }) => `${url} is ${state}`).join(", ")}. Mark ${item.kind} ${item.id} done and record ${evidence.length === 1 ? "that link" : "those links"} as its evidence.`,
      });
    }
    for (const item of conditions)
      for (const link of conditionLinks(item, repos)) {
        const state = github.state(link);
        if (state === undefined) continue;
        if (matchConditions(conditionFactsFromState(link.repo, state), [item]).length === 0)
          continue;
        const url = githubUrl(link.repo, state);
        findings.push({
          item,
          dedupeKey: `watchdog:github_recheck:condition:${item.id}:${refKey(link.repo, link.number)}:${state.state}`,
          finding: `GitHub state shows condition met (read from GitHub by code): ${url} is ${state.state}.`,
        });
      }

    const complete = wanted.every((link) => !github.failed(link));
    yield* sql.withTransaction(
      Effect.gen(function* () {
        const lead = yield* leadOf(orgId);
        if (lead === undefined && findings.length > 0)
          yield* Effect.logWarning("Avalon GitHub recheck findings dropped: no active lead", {
            orgId,
            count: findings.length,
          });
        if (lead !== undefined) yield* enqueueFindings(orgId, lead, findings, now);
        // Only a sweep that read every repo answers a request; otherwise it waits for the next.
        if (complete)
          yield* inbox.markConsumed(
            orgId,
            requests.map((fire) => fire.fireId),
          );
      }),
    );
  });

  /**
   * Puts a chase unless this person has one for the item that is active or was stopped after
   * `changedAt`. With `due`, an active one goes on by the promise's date now.
   */
  const chase = Effect.fn("AvalonWatchdogs.chase")(function* (
    orgId: AvalonOrgId,
    lead: Lead,
    item: MemoryItemHead,
    person: AvalonPersonId,
    nextStep: string,
    changedAt: number,
    due?: string,
  ) {
    if (item.chat === undefined)
      return yield* Effect.logDebug("Avalon watchdog chase skipped: item has no chat", {
        orgId,
        itemId: item.id,
      });
    const [existing] = yield* sql<{ stoppedAt: number | null; due: string | null }>`SELECT
        stopped_at AS "stoppedAt", CASE WHEN json_valid(request_json)
          THEN json_extract(request_json, '$.due') END AS due
      FROM avalon_ping_items WHERE org_id = ${orgId} AND person = ${person} AND item_id = ${item.id}
      ORDER BY item_id`.pipe(NodeSqliteClient.readOnly);
    // An answered chase stays answered until what prompted it (a due date, a review request) moves.
    if (
      existing !== undefined &&
      (existing.stoppedAt === null
        ? due === undefined || existing.due === due
        : !(changedAt > existing.stoppedAt))
    )
      return;
    yield* pings
      .put(
        {
          orgId,
          person,
          itemId: item.id,
          chatId: item.chat,
          owner: lead.owner,
          ownerChatId: lead.chatId,
          nextStep,
          ...(due === undefined ? {} : { due }),
        },
        item,
      )
      .pipe(
        Effect.catch((cause) =>
          Effect.logDebug("Avalon watchdog chase failed", {
            orgId,
            itemId: item.id,
            errorTag: cause._tag,
          }),
        ),
      );
  });

  const promiseOverdue = Effect.fn("AvalonWatchdogs.promiseOverdue")(function* (
    orgId: AvalonOrgId,
  ) {
    const lead = yield* leadOf(orgId, CHIEF_OF_STAFF_DOMAIN);
    if (lead === undefined) return;
    const now = yield* Clock.currentTimeMillis;
    const clock = {
      zone: yield* cache.ownerTimeZone(orgId),
      locale: yield* textLocale(orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
    };
    for (const item of yield* openItems(orgId)) {
      const due = item.due;
      const dueAt =
        due === null ? NaN : due.length === 10 ? endOfDay(due, clock.zone) : memoryDateMillis(due);
      if (item.kind !== "commitment" || due === null || !(dueAt < now)) continue;
      const handle = item.owner ?? item.said_by;
      const [person] = yield* sql<{
        personId: string;
        name: string;
        removedAt: number | null;
        here: number;
        leftAt: string | null;
      }>`SELECT p.person_id AS "personId",
          COALESCE(NULLIF(p.display_name, ''), p.handle) AS name, p.removed_at AS "removedAt",
          COUNT(m.member_id) > COUNT(m.left_at) AS here, MAX(m.left_at) AS "leftAt"
        FROM avalon_people p LEFT JOIN avalon_chat_members m ON m.org_id = p.org_id
          AND m.person_id = p.person_id AND m.chat_id = ${item.chat ?? null}
        WHERE p.org_id = ${orgId} AND p.handle = ${handle}
        GROUP BY p.person_id ORDER BY p.person_id`.pipe(NodeSqliteClient.readOnly);
      if (person === undefined) {
        yield* Effect.logDebug("Avalon overdue chase skipped: promiser unknown", {
          orgId,
          itemId: item.id,
        });
        continue;
      }
      const step = `${yield* chaseTitle(orgId, item).pipe(Effect.provideService(SqlClient.SqlClient, sql))} was due ${dueWords(due, clock)}. What's the status?`;
      const gone = person.removedAt !== null || person.here === 0;
      if (!gone) {
        yield* chase(orgId, lead, item, AvalonPersonId.make(person.personId), step, dueAt, due);
        continue;
      }
      // Due after they left: it falls to the owner. What they were being asked then already did
      // (`AvalonPings.sweep`), and what was late before that is in the weekly list.
      const leftAt = person.removedAt ?? (person.leftAt === null ? NaN : Date.parse(person.leftAt));
      if (!(dueAt > leftAt)) continue;
      yield* chase(
        orgId,
        lead,
        { ...item, chat: lead.chatId },
        lead.owner,
        person.personId === lead.owner
          ? step
          : Pings.handedOver(person.name, person.removedAt === null ? "chat" : "company", step),
        dueAt,
        due,
      );
    }
  });

  const staleReview = Effect.fn("AvalonWatchdogs.staleReview")(function* (orgId: AvalonOrgId) {
    const reader = yield* AvalonWatchdogGithubReader;
    if (reader === null) return;
    const lead = yield* leadOf(orgId);
    if (lead === undefined) return;
    const now = yield* Clock.currentTimeMillis;
    const items = (yield* openItems(orgId)).filter((item) => linksOf(item).length > 0);
    const github = yield* readStates(
      orgId,
      reader,
      items.flatMap((item) => linksOf(item)),
    );
    for (const item of items)
      for (const link of linksOf(item)) {
        const state = github.state(link);
        if (state?.kind !== "pull" || state.state !== "open") continue;
        for (const request of state.reviewRequests) {
          if (now - request.requestedAt < DAY_MS) continue;
          const [person] = yield* sql<{ personId: string }>`SELECT person_id AS "personId"
            FROM avalon_people WHERE org_id = ${orgId} AND lower(github_login) = lower(${request.login})
            ORDER BY person_id`.pipe(NodeSqliteClient.readOnly);
          if (person === undefined) continue;
          yield* chase(
            orgId,
            lead,
            item,
            AvalonPersonId.make(person.personId),
            `Your review is requested on ${githubUrl(link.repo, state)} for ${yield* chaseTitle(orgId, item).pipe(Effect.provideService(SqlClient.SqlClient, sql))}. Can you review it?`,
            request.requestedAt,
          );
        }
      }
  });

  const objectiveAtRisk = Effect.fn("AvalonWatchdogs.objectiveAtRisk")(function* (
    orgId: AvalonOrgId,
  ) {
    const reader = yield* AvalonWatchdogGithubReader;
    if (reader === null) return;
    const lead = yield* leadOf(orgId);
    if (lead === undefined) return;
    const now = yield* Clock.currentTimeMillis;
    const soon = (yield* openItems(orgId)).filter((item) => {
      const due = memoryDateMillis(item.due);
      return (
        item.kind === "objective" &&
        due > now &&
        due <= now + 3 * DAY_MS &&
        linksOf(item).length > 0
      );
    });
    if (soon.length === 0) return;
    const clock = {
      zone: yield* cache.ownerTimeZone(orgId),
      locale: yield* textLocale(orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
    };
    const github = yield* readStates(
      orgId,
      reader,
      soon.flatMap((item) => linksOf(item)),
    );
    for (const item of soon) {
      const links = linksOf(item);
      if (links.some(github.failed)) continue;
      const open = links.flatMap((link) => {
        const state = github.state(link);
        return state?.state === "open" ? [`${link.repo}#${link.number}`] : [];
      });
      if (open.length === 0) continue;
      // One flag per objective and due date, whatever its open work looks like on later runs.
      yield* tellOwners({
        orgId,
        news: {
          id: `${STORED_ID.watchdog}objective_at_risk:${item.id}:${memoryDateMillis(item.due)}`,
          title: item.title,
          line: `Due ${dueWords(item.due!, clock)} · Still open: ${open.join(", ")}`,
        },
      }).pipe(Effect.provideService(SqlClient.SqlClient, sql));
    }
  });

  const indexFreshness = Effect.fn("AvalonWatchdogs.indexFreshness")(function* (
    orgId: AvalonOrgId,
  ) {
    yield* memory.withWriterLock(
      orgId,
      Effect.gen(function* () {
        const index = yield* memory
          .readIndex(orgId)
          .pipe(Effect.catchTags({ MemoryError: () => Effect.succeed("") }));
        if (indexIsStale(index, yield* Clock.currentTimeMillis)) yield* memory.rebuildIndex(orgId);
      }),
    );
  });

  const triggerReconcile = Effect.fn("AvalonWatchdogs.triggerReconcile")(function* (
    orgId: AvalonOrgId,
  ) {
    // Keep a commit from syncing a newer head between the watchdog's read and re-arm.
    yield* memory.withWriterLock(
      orgId,
      memory.query(orgId, {}, "triggers").pipe(
        Effect.flatMap((items) => triggers.syncOrg(orgId, items)),
        Effect.catch((cause) =>
          Effect.logWarning("Avalon trigger re-arm failed", { orgId, cause }),
        ),
      ),
    );
  });

  const run = Effect.fn("AvalonWatchdogs.run")(
    function* (watchdog: AvalonWatchdog, orgId: AvalonOrgId) {
      switch (watchdog) {
        case "github_recheck":
          return yield* githubRecheck(orgId);
        case "stale_review":
          return yield* staleReview(orgId);
        case "promise_overdue":
          return yield* promiseOverdue(orgId);
        case "objective_at_risk":
          return yield* objectiveAtRisk(orgId);
        case "index_freshness":
          return yield* indexFreshness(orgId);
        case "trigger_reconcile":
          return yield* triggerReconcile(orgId);
      }
    },
    (effect, watchdog, orgId) =>
      effect.pipe(
        Effect.mapError((cause) =>
          SqlError.isSqlError(cause)
            ? toPersistenceSqlError(`AvalonWatchdogs.${watchdog}`)(cause)
            : cause,
        ),
        Effect.mapError((cause) => new AvalonWatchdogsError({ orgId, watchdog, cause })),
      ),
  );

  const prune = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    yield* inbox.pruneConsumed(now);
    yield* store.pruneFires(now);
  }).pipe(Effect.withSpan("AvalonWatchdogs.prune"));

  // Per process: no backfill, so each watchdog runs at startup and then every interval.
  const nextAt = new Map<AvalonWatchdog, number>();
  yield* ticks.register(
    "avalon-watchdogs",
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const due = AvalonWatchdog.literals.filter((watchdog) => (nextAt.get(watchdog) ?? 0) <= now);
      if (due.length === 0) return;
      for (const watchdog of due) nextAt.set(watchdog, now + WATCHDOG_EVERY_MS[watchdog]);
      if (due.includes("trigger_reconcile"))
        yield* prune.pipe(
          Effect.catch((cause) => Effect.logWarning("Avalon trigger retention failed", { cause })),
        );
      // Scheduler maintenance scans organizations; every watchdog below is org-scoped.
      const orgs = yield* sql<{ orgId: string }>`SELECT org_id AS "orgId" FROM avalon_orgs
        ORDER BY org_id`;
      for (const { orgId } of orgs)
        for (const watchdog of due)
          yield* run(watchdog, AvalonOrgId.make(orgId)).pipe(
            Effect.catch((cause) =>
              Effect.logWarning("Avalon watchdog failed", { orgId, watchdog, cause }),
            ),
          );
    }).pipe(Effect.catch((cause) => Effect.logWarning("Avalon watchdog scan failed", { cause }))),
  );

  return AvalonWatchdogs.of({ run });
});

export const layer = Layer.effect(AvalonWatchdogs, make).pipe(
  Layer.provide(
    Layer.mergeAll(
      Pings.layer,
      Layer.suspend(() => AvalonTriggerService.layer),
    ),
  ),
  Layer.provide(MemoryCache.layer),
);
