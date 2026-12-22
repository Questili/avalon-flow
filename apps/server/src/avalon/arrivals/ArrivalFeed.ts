import { AVALON_TEXT_LOCALE, avalonMailGapText, AvalonOrgId } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as Scheduler from "../../scheduling/Scheduler.ts";
import { AvalonAttachmentStore } from "../chat/AvalonAttachmentStore.ts";
import { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { AvalonConnections, MAIL_FEED_WINDOW } from "../connections/ConnectionsService.ts";
import { type MailArrival, receivedAmong } from "../connections/MailProvider.ts";
import { normalizeAddress } from "../connections/MailSignals.ts";
import { senderCheckSummary } from "../connections/MailText.ts";
import { MAIL_PRESETS } from "../connections/mailProviders.ts";
import { cappedBackoffMs, DAY_MS, MINUTE_MS } from "../durations.ts";
import { AvalonHostCare } from "../host/AvalonHostCare.ts";
import { AvalonBudget } from "../lead/AvalonBudget.ts";
import { AvalonEventQueue } from "../lead/AvalonEventQueue.ts";
import { mailLine } from "../pulse/outside.ts";
import { sectionOnFor } from "../shell/AvalonShell.ts";
import { billsOnMail, pruneHeldBillMail } from "../work/billMail/billSenderArrivals.ts";
import { offer } from "../work/billMail/billSenderCards.ts";
import { readBillMail } from "../work/billMail/billMailReads.ts";
import { AvalonRecords } from "../work/AvalonRecords.ts";
import { ownerZone } from "../work/recordRows.ts";
import { quietBankSenderAddresses } from "../work/statements/bankSenderRows.ts";
import * as ArrivalStore from "./ArrivalStore.ts";
import { catchUpMailGap, finishExpiredMailGaps, gapErrorKind } from "./mailGapCatchUp.ts";
import { type ArrivalRows, classify, senderOf } from "./classify.ts";
import { companyRuleMailbox } from "./ruleAccess.ts";
import { mailRuleHeaderFacts, matchMailRule } from "./ruleMatch.ts";
import { digestHeldMail, digestOwnMail, mailDigester } from "./mailDigest.ts";
import {
  holdForDigest,
  playbookRoute,
  routeLateRuleHolds,
  takeHeldRulePlaybook,
  type PlaybookMail,
} from "./rulePlaybook.ts";
import {
  activeRuleIds,
  alreadyClaimedRuleMail,
  claimRuleMail,
  flushRuleMail,
  matchingRules,
} from "./ruleWake.ts";

/** Each mailbox is read once a minute; a host with no public address can't be told sooner. */
const FEED_EVERY_MS = MINUTE_MS;
/** A failing read (a vendor's rate limit, an outage) waits longer each time, up to this. */
const BACK_OFF_MAX_MS = 30 * MINUTE_MS;
const PRUNE_EVERY_MS = DAY_MS;

type FeedRead = {
  /** The mailbox's mail reads are off, so nothing was read. */
  readonly off: boolean;
  /** More of the change record waits; the next read goes on at once. */
  readonly more: boolean;
  /** The arrivals this read classified for the first time. */
  readonly recorded: ReadonlyArray<string>;
};

/** A mailbox's read failed before it committed: nothing moved, and the next read tries again. */
class AvalonArrivalFeedError extends Schema.TaggedError<AvalonArrivalFeedError>()(
  "AvalonArrivalFeedError",
  {
    connectionId: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return "Avalon Flow couldn't read a mailbox's new mail.";
  }
}

const isArrivalFeedError = Schema.is(AvalonArrivalFeedError);

export class AvalonArrivalFeed extends Context.Service<
  AvalonArrivalFeed,
  {
    /**
     * One read of one mailbox's change record. What it names that is new mail becomes one
     * arrival, classified by code. Mail watches use the arrivals committed by that read.
     */
    readonly read: (
      orgId: AvalonOrgId,
      connectionId: string,
      moneyOn?: boolean,
    ) => Effect.Effect<FeedRead, AvalonArrivalFeedError>;
    readonly catchUpGap: (
      orgId: AvalonOrgId,
      connectionId: string,
      now: number,
    ) => Effect.Effect<void, AvalonArrivalFeedError>;
  }
>()("t3/avalon/arrivals/ArrivalFeed/AvalonArrivalFeed") {}

const make = Effect.gen(function* () {
  const connections = yield* AvalonConnections;
  const queue = yield* AvalonEventQueue;
  const repo = yield* AvalonChatRepository;
  const hub = yield* AvalonChatHub;
  const sql = yield* SqlClient.SqlClient;
  // The scheduler's tick runs outside Avalon's layers, so rule history moves use this one.
  const refresh = yield* AvalonRefreshObserver;

  // Per-message work shares the mailbox read's span.
  const arrive = Effect.fnUntraced(function* (input: {
    readonly orgId: AvalonOrgId;
    readonly connectionId: string;
    readonly rows: ArrivalRows;
    readonly quiet: ReturnType<typeof quietBankSenderAddresses>;
    readonly connected: boolean;
    readonly moneyOn: boolean;
    readonly arrival: MailArrival;
    readonly parked: ArrivalStore.Parked | undefined;
    readonly now: number;
  }) {
    const { orgId, arrival, parked, now } = input;
    const classified = classify(arrival, input.rows);
    const arrivalId =
      parked?.arrivalId ?? ArrivalStore.arrivalIdOf(orgId, input.connectionId, arrival.messageId);
    const billArrival = {
      orgId,
      connectionId: input.connectionId,
      mail: arrival,
      moneyOn: input.moneyOn,
      now,
    };
    // A company address already approved for bills is independent of ordinary arrival classes.
    if (classified.class === "own") {
      yield* billsOnMail({ ...billArrival, candidateAllowed: false });
      if (parked !== undefined)
        yield* ArrivalStore.settleNothing(orgId, arrivalId, classified.reason, now);
      return undefined;
    }
    const facts = mailRuleHeaderFacts(arrival);
    const from = arrival.fromAddress?.toLowerCase() ?? facts.fromAddress;
    const mailKey = from === null ? null : ArrivalStore.mailKeyOf(orgId, from, arrival.internetId);
    const elsewhere = yield* ArrivalStore.recordedElsewhere(orgId, mailKey, arrivalId);
    const look =
      elsewhere ||
      !input.connected ||
      (classified.look !== undefined &&
        (yield* input.quiet).has(normalizeAddress(arrival.fromAddress) ?? ""))
        ? undefined
        : classified.look;
    const made = yield* ArrivalStore.claim(
      orgId,
      {
        arrivalId,
        connectionId: input.connectionId,
        messageId: arrival.messageId,
        threadId: arrival.threadId,
        mailKey: elsewhere ? null : mailKey,
        fromAddress: from,
        receivedAt: arrival.receivedAt,
        class: classified.class,
        reason: elsewhere ? "also recorded in another connected mailbox" : classified.reason,
        needsLook: look !== undefined,
        hasFile: facts.hasFile,
        senderCheck: facts.senderCheck,
        senderCheckReason: facts.senderCheckReason,
      },
      now,
      parked !== undefined,
    );
    if (!made) return undefined;
    if (classified.class !== "sign_in") yield* billsOnMail(billArrival);
    return {
      arrivalId,
      class: classified.class,
      look,
      facts,
      mailKey,
    };
  });

  const read = Effect.fn("AvalonArrivalFeed.read")(
    function* (orgId: AvalonOrgId, connectionId: string, tickMoneyOn?: boolean) {
      const found = yield* connections.changes(orgId, connectionId);
      if (found._tag === "off") return { off: true, more: false, recorded: [] } satisfies FeedRead;
      const now = yield* Clock.currentTimeMillis;
      // A vendor can name one message twice in a page (added, then labelled Inbox again).
      const named = new Map(found.changes.map((change) => [change.messageId, change]));
      const seen = yield* ArrivalStore.known(orgId, connectionId, [...named.keys()]);
      const fresh = [...named.values()].filter((change) => !seen.has(change.messageId));
      const parked = yield* ArrivalStore.parkedDue(orgId, connectionId, now);
      // Reads go out before the transaction; only what they found is written, in one commit.
      const messageIds = [
        ...fresh.map((change) => change.messageId),
        ...parked.map((one) => one.messageId),
      ];
      const startedOn =
        messageIds.length === 0 ? new Set<string>() : yield* activeRuleIds(orgId, connectionId);
      const moneyOn =
        tickMoneyOn ?? (messageIds.length > 0 && (yield* sectionOnFor(orgId, "money")));
      const approved = new Set(
        !moneyOn || messageIds.length === 0
          ? []
          : (yield* sql<{ address: string }>`SELECT address FROM avalon_bill_senders
              WHERE org_id = ${orgId} AND state = 'approved'`).map((row) => row.address),
      );
      const reads =
        messageIds.length === 0
          ? []
          : yield* connections.arrivals(
              orgId,
              connectionId,
              messageIds,
              (arrival) => !approved.has(normalizeAddress(arrival.fromAddress) ?? ""),
            );
      return yield* sql.withTransaction(
        Effect.gen(function* () {
          let rows: ArrivalRows | undefined;
          const connection = yield* companyRuleMailbox(orgId, connectionId);
          const quiet = yield* Effect.cached(quietBankSenderAddresses(orgId, moneyOn));
          const recorded: Array<string> = [];
          const playbook = new Map<string, PlaybookMail>();
          const ruleCandidates = new Set<string>();
          const rules = yield* matchingRules(orgId, connectionId);
          for (const [index, result] of reads.entries()) {
            const retried = index >= fresh.length ? parked[index - fresh.length] : undefined;
            const change = fresh[index];
            if (result._tag === "unreadable") {
              if (retried !== undefined) yield* ArrivalStore.parkedAgain(orgId, retried, now);
              else if (change !== undefined)
                yield* ArrivalStore.park(orgId, connectionId, change, now);
              continue;
            }
            if (result._tag === "gone") {
              if (retried !== undefined)
                yield* ArrivalStore.settleNothing(
                  orgId,
                  retried.arrivalId,
                  "the mail was gone before Avalon Flow could read it",
                  now,
                );
              continue;
            }
            // Received well before the feed's last read: an update or a move back, not new mail.
            // Nor is anything received while the mailbox was someone's own, put back or parked.
            const floor = Math.max(
              retried === undefined ? found.floor : retried.noticedAt - MAIL_FEED_WINDOW.marginMs,
              found.ownUntil === null ? Number.NEGATIVE_INFINITY : found.ownUntil + 1,
            );
            if (result.arrival.receivedAt < floor) {
              if (retried !== undefined)
                yield* ArrivalStore.settleNothing(
                  orgId,
                  retried.arrivalId,
                  "older mail, not new",
                  now,
                );
              continue;
            }
            rows ??= yield* ArrivalStore.rowsFor(
              orgId,
              connectionId,
              found.addresses,
              reads.flatMap((read) => ("arrival" in read ? [senderOf(read.arrival)] : [])),
            );
            const arrived = yield* arrive({
              orgId,
              connectionId,
              rows,
              quiet,
              connected: connection !== undefined,
              moneyOn,
              arrival: result.arrival,
              parked: retried,
              now,
            });
            if (arrived === undefined) continue;
            recorded.push(arrived.arrivalId);
            const { class: mailClass, look } = arrived;
            const arrivalId = arrived.arrivalId;
            const ordinary: PlaybookMail | undefined =
              connection !== undefined && look !== undefined
                ? {
                    line: {
                      ...mailLine(connection.label, connection.account, {
                        ...result.arrival,
                        receivedBy: receivedAmong(
                          { account: connection.account, addresses: found.addresses },
                          result.arrival.deliveredTo,
                        ),
                        senderCheck: senderCheckSummary(
                          arrived.facts.senderCheck,
                          arrived.facts.senderCheckReason,
                        ),
                      }),
                      matched: look.matched,
                    },
                    ...(typeof look.by === "string"
                      ? { domain: look.by }
                      : { domain: "chief" as const, replyAgentId: look.by.agentId }),
                    ...(look.clientId === undefined ? {} : { clientId: look.clientId }),
                    arrivalId,
                    mailClass,
                  }
                : undefined;
            if (ordinary !== undefined) playbook.set(arrivalId, ordinary);

            // The oldest rule that runs on the mail claims it; else the oldest that holds it.
            let runs: (typeof rules)[number]["rule"] | undefined;
            let holds: typeof runs;
            for (const { rule, filter } of rules) {
              if (rule.state !== "on" && !startedOn.has(rule.ruleId)) continue;
              const resultOfRule = matchMailRule(filter, {
                ...arrived.facts,
                connectionId,
                class: mailClass,
                subject: result.arrival.subject,
              });
              if (resultOfRule === "no_match") continue;
              if (yield* alreadyClaimedRuleMail(rule, arrived.mailKey)) continue;
              if (resultOfRule === "match") {
                runs = rule;
                break;
              }
              holds ??= rule;
            }
            if (runs !== undefined) {
              yield* claimRuleMail(
                runs,
                arrivalId,
                arrived.mailKey,
                "match",
                playbookRoute(ordinary),
              );
              ruleCandidates.add(arrivalId);
            } else if (holds !== undefined) {
              yield* claimRuleMail(holds, arrivalId, arrived.mailKey, "held_unverified", null);
            }
          }
          yield* flushRuleMail(rules, yield* Clock.currentTimeMillis).pipe(
            Effect.provideService(AvalonEventQueue, queue),
            Effect.provideService(AvalonChatRepository, repo),
            Effect.provideService(AvalonChatHub, hub),
          );
          const held = yield* takeHeldRulePlaybook(orgId, connectionId, playbook);
          const heldIds = new Set(held.map(({ arrivalId }) => arrivalId));
          const eligible = [
            ...held.filter(({ arrivalId }) => !playbook.has(arrivalId)),
            ...Array.from(playbook.values()).filter(
              ({ arrivalId }) => !ruleCandidates.has(arrivalId) || heldIds.has(arrivalId),
            ),
          ];
          yield* holdForDigest(orgId, eligible);
          if (connection !== undefined) {
            if (found.gap !== null)
              yield* ArrivalStore.gap(
                orgId,
                connectionId,
                found.gap,
                avalonMailGapText(
                  { mailbox: connection.account ?? connection.label, ...found.gap },
                  { zone: yield* ownerZone(orgId), locale: AVALON_TEXT_LOCALE },
                ),
              );
            yield* connections.changesSeen(orgId, connectionId, found.cursor);
          }
          return {
            off: false,
            more: connection !== undefined && found.more,
            recorded,
          } satisfies FeedRead;
        }),
      );
    },
    (effect, _orgId, connectionId) =>
      effect.pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.provideService(AvalonRefreshObserver, refresh),
        Effect.mapError((cause) => new AvalonArrivalFeedError({ connectionId, cause })),
      ),
  );

  const context = yield* Effect.context<AvalonConnections | SqlClient.SqlClient>();
  const catchUpGap: AvalonArrivalFeed["Service"]["catchUpGap"] = (orgId, connectionId, now) =>
    catchUpMailGap(orgId, connectionId, now).pipe(
      Effect.provideContext(context),
      Effect.provideService(AvalonRefreshObserver, refresh),
      Effect.mapError((cause) => new AvalonArrivalFeedError({ connectionId, cause })),
    );
  return AvalonArrivalFeed.of({ read, catchUpGap });
});

export const layer = Layer.effect(AvalonArrivalFeed, make);

/**
 * On the shared scheduler: each signed-in, unpaused mailbox whose mail reads are on is read once
 * a minute, sooner while a long change record pages, later after a failure; the cursor moves
 * only with what a read committed, so a back-off loses nothing.
 */
const runtimeLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const feed = yield* AvalonArrivalFeed;
    const sql = yield* SqlClient.SqlClient;
    const ticks = yield* Scheduler.Scheduler;
    const chat = yield* AvalonChatService;
    const connections = yield* AvalonConnections;
    const queue = yield* AvalonEventQueue;
    const refresh = yield* AvalonRefreshObserver;
    const store = yield* Effect.serviceOption(AvalonAttachmentStore);
    const repo = yield* Effect.serviceOption(AvalonChatRepository);
    const hub = yield* Effect.serviceOption(AvalonChatHub);
    const records = yield* Effect.serviceOption(AvalonRecords);
    const care = Option.getOrUndefined(yield* Effect.serviceOption(AvalonHostCare));
    const digest = {
      connections,
      digester: yield* mailDigester,
      budget: yield* Effect.serviceOption(AvalonBudget),
    };
    const ownDigest = { ...digest, chats: Option.some(chat), retryAt: new Map<string, number>() };
    const mailboxStopped = care?.mailboxStopped;
    const mailboxesRead = care?.mailboxesRead;
    const drain =
      Option.isSome(store) && Option.isSome(repo) && Option.isSome(hub) && Option.isSome(records)
        ? (orgId: AvalonOrgId, now: number, moneyOn: boolean) =>
            readBillMail(orgId, now, moneyOn).pipe(
              Effect.provideService(AvalonConnections, connections),
              Effect.provideService(AvalonEventQueue, queue),
              Effect.provideService(AvalonAttachmentStore, store.value),
              Effect.provideService(AvalonChatRepository, repo.value),
              Effect.provideService(AvalonChatHub, hub.value),
              Effect.provideService(AvalonRecords, records.value),
            )
        : () => Effect.logDebug("Avalon bill mail reader services are unavailable");
    const due = new Map<
      string,
      { readonly at: number; readonly failures: number; readonly stoppedSince?: number }
    >();
    let moneyWasOff = new Set<AvalonOrgId>();
    let pruned = Number.NEGATIVE_INFINITY;
    // A person's own mailbox is theirs alone (`turnMailbox.ts`): never read for the company.
    const watched = sql`preset IN ${sql.in(MAIL_PRESETS)} AND removed_at IS NULL
      AND paused_at IS NULL AND person_id IS NULL`;
    let nextGapPass = Number.NEGATIVE_INFINITY;
    yield* ticks.register(
      "avalon-mail-gaps",
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        if (now < nextGapPass) return;
        nextGapPass = now + FEED_EVERY_MS;
        yield* finishExpiredMailGaps(now).pipe(
          Effect.provideService(AvalonRefreshObserver, refresh),
        );
        const rows = yield* sql<{ orgId: AvalonOrgId; connectionId: string }>`SELECT
            c.org_id AS "orgId", c.connection_id AS "connectionId"
          FROM avalon_connections c WHERE ${watched} AND c.state = 'active' AND EXISTS (
            SELECT 1 FROM avalon_arrivals g WHERE g.org_id = c.org_id
              AND g.connection_id = c.connection_id AND g.class = 'gap'
              AND g.state = 'settled' AND g.retry_at <= ${now})
          ORDER BY c.org_id, c.created_at, c.connection_id`.pipe(NodeSqliteClient.readOnly);
        for (const { orgId, connectionId } of rows) {
          yield* feed.catchUpGap(orgId, connectionId, yield* Clock.currentTimeMillis).pipe(
            Effect.catchCause((cause) => {
              if (Cause.hasInterruptsOnly(cause)) return Effect.void;
              const error = Cause.squash(cause);
              return Effect.logWarning("Avalon couldn't catch up a mailbox gap", {
                orgId,
                connectionId,
                failed: gapErrorKind(isArrivalFeedError(error) ? error.cause : error),
              });
            }),
          );
        }
      }).pipe(
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.void
            : Effect.logWarning("Avalon couldn't catch up a mailbox gap", {
                failed: gapErrorKind(Cause.squash(cause)),
              }),
        ),
      ),
    );
    yield* ticks.register(
      "avalon-arrivals",
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        if (now - pruned >= PRUNE_EVERY_MS) {
          pruned = now;
          yield* Effect.andThen(ArrivalStore.prune(now), pruneHeldBillMail(now)).pipe(
            Effect.catch((cause) => Effect.logWarning("Avalon couldn't prune arrivals", { cause })),
          );
        }
        yield* routeLateRuleHolds().pipe(
          Effect.catch((cause) => Effect.logWarning("Avalon couldn't route held mail", { cause })),
        );
        // Scheduler maintenance: every org's live mail connections; each read is org-scoped.
        const rows = yield* sql<{ orgId: AvalonOrgId; connectionId: string; since: number }>`SELECT
            org_id AS "orgId", connection_id AS "connectionId", COALESCE(last_ok_at, created_at) AS since
          FROM avalon_connections WHERE ${watched} AND state = 'active'
          ORDER BY org_id, created_at, connection_id`.pipe(NodeSqliteClient.readOnly);
        const companies = new Map<AvalonOrgId, { moneyOn: boolean; billWorkDue: boolean } | null>();
        const active = new Set<string>();
        for (const { orgId: company, connectionId, since } of rows) {
          const key = `${company}\0${connectionId}`;
          active.add(key);
          let scan = companies.get(company);
          if (scan === undefined) {
            scan = yield* sectionOnFor(company, "money").pipe(
              // A waiting bill can resume before the next mailbox read is due.
              Effect.map((moneyOn) => ({
                moneyOn,
                billWorkDue: moneyOn && moneyWasOff.has(company),
              })),
              Effect.catch((cause) =>
                Effect.logWarning("Avalon couldn't read a company's Money setting", {
                  orgId: company,
                  cause,
                }).pipe(Effect.as(null)),
              ),
            );
            companies.set(company, scan);
          }
          if (scan === null) continue;
          const next = due.get(key);
          if (next !== undefined && now < next.at) continue;
          const exit = yield* Effect.exit(feed.read(company, connectionId, scan.moneyOn));
          if (Exit.isSuccess(exit)) {
            if (!exit.value.off)
              // Five minutes limits writes, not when a mailbox is considered stopped.
              yield* sql`UPDATE avalon_connections SET last_ok_at = ${now}
                WHERE org_id = ${company} AND connection_id = ${connectionId}
                  AND ${watched} AND state = 'active'
                  AND (last_ok_at IS NULL OR last_ok_at < ${now - 5 * MINUTE_MS})`.pipe(
                Effect.catch((cause) =>
                  Effect.logWarning("Avalon couldn't record a mailbox's good read", {
                    orgId: company,
                    connectionId,
                    cause,
                  }),
                ),
              );
            scan.billWorkDue = true;
            due.set(key, {
              at: now + (exit.value.more ? 0 : FEED_EVERY_MS),
              failures: 0,
            });
            continue;
          }
          const failures = (next?.failures ?? 0) + 1;
          const stoppedSince =
            next?.stoppedSince ?? (now - since >= BACK_OFF_MAX_MS ? since : undefined);
          due.set(key, {
            at: now + cappedBackoffMs(FEED_EVERY_MS, failures, BACK_OFF_MAX_MS),
            failures,
            ...(stoppedSince === undefined ? {} : { stoppedSince }),
          });
          yield* Effect.logWarning("Avalon couldn't read a mailbox's new mail", {
            orgId: company,
            connectionId,
            failures,
            cause: exit.cause,
          });
        }
        if (mailboxStopped !== undefined && mailboxesRead !== undefined) {
          // Recheck eligibility after I/O: a read can lose sign-in, or the owner can pause it.
          const health = yield* sql<{
            orgId: AvalonOrgId;
            connectionId: string | null;
            name: string;
            state: string;
            since: number;
          }>`SELECT org_id AS "orgId", connection_id AS "connectionId", label AS name, state,
                updated_at AS since, created_at
              FROM avalon_connections WHERE ${watched} AND state IN ('active', 'needs_sign_in')
            UNION ALL
            SELECT org_id, NULL, '', '', 0, 0 FROM avalon_troubles
              WHERE cause = 'connection' AND closed_at IS NULL
            UNION ALL
            SELECT org_id, NULL, '', '', 0, 0 FROM avalon_host_status
              WHERE area = 'connections' AND state = 'failing'
            ORDER BY "orgId", created_at, "connectionId"`.pipe(NodeSqliteClient.readOnly);
          const stopped = new Map<
            AvalonOrgId,
            Array<{ connectionId: string; name: string; since: number; needsSignIn: boolean }>
          >();
          for (const { orgId, connectionId, name, state, since } of health) {
            if (connectionId === null) {
              if (!stopped.has(orgId)) stopped.set(orgId, []);
              continue;
            }
            const key = `${orgId}\0${connectionId}`;
            const signedOut = state === "needs_sign_in";
            if (signedOut) active.delete(key);
            const stoppedSince = signedOut ? since : due.get(key)?.stoppedSince;
            if (stoppedSince === undefined) continue;
            const mailbox = { connectionId, name, since: stoppedSince, needsSignIn: signedOut };
            const mailboxes = stopped.get(orgId);
            if (mailboxes === undefined) stopped.set(orgId, [mailbox]);
            else mailboxes.push(mailbox);
          }
          for (const [orgId, connections] of stopped) {
            if (connections.length > 0) yield* mailboxStopped({ orgId, connections });
            else if (companies.get(orgId) !== null) yield* mailboxesRead({ orgId });
          }
        }
        for (const key of due.keys()) if (!active.has(key)) due.delete(key);
        const moneyOff = new Set<AvalonOrgId>();
        for (const [company, scan] of companies) {
          if (scan === null) {
            if (moneyWasOff.has(company)) moneyOff.add(company);
            continue;
          }
          const { moneyOn, billWorkDue } = scan;
          if (!moneyOn) moneyOff.add(company);
          if (!billWorkDue) continue;
          yield* Effect.gen(function* () {
            yield* offer(company, now, moneyOn).pipe(
              Effect.provideService(AvalonChatService, chat),
              Effect.catch(() => Effect.logWarning("Avalon couldn't offer billing sender cards")),
            );
            yield* drain(company, now, moneyOn);
          }).pipe(Effect.catchCause(() => Effect.logWarning("Avalon couldn't drain bill mail")));
        }
        moneyWasOff = moneyOff;
        // Last, so the digest has this tick's mail and its reads never delay a bill or a rule.
        yield* digestHeldMail(digest, now).pipe(
          Effect.provideService(AvalonEventQueue, queue),
          Effect.catch((cause) => Effect.logWarning("Avalon couldn't digest held mail", { cause })),
        );
        yield* digestOwnMail(ownDigest, now).pipe(
          Effect.provideService(AvalonEventQueue, queue),
          Effect.catch((cause) => Effect.logWarning("Avalon couldn't digest own mail", { cause })),
        );
      }).pipe(Effect.catch((cause) => Effect.logWarning("Avalon arrival scan failed", { cause }))),
    );
  }),
);

/** Only where connections are built (Avalon's own layers); without them no mailbox is watched. */
export const liveLayer = Layer.unwrap(
  Effect.map(Effect.serviceOption(AvalonConnections), (connections) =>
    Option.isNone(connections)
      ? Layer.empty
      : runtimeLayer.pipe(
          Layer.provide(layer),
          Layer.provide(Layer.succeed(AvalonConnections, connections.value)),
        ),
  ),
);
