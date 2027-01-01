import { agentWorkLimits } from "../agentWorkLimits.ts";
import {
  AvalonChatError,
  type AvalonWidgetId,
  type AvalonOrgId,
} from "@t3tools/contracts/avalonChat";
import {
  AVALON_MAIL_RULE_CARD_TYPE,
  AvalonMailRuleCardState,
  AvalonMailRuleCreateInput,
  avalonMailRuleHasFilter,
  avalonMailRuleHasRetiredClass,
  avalonMailRuleRetiredOnly,
  type AvalonMailRuleMatch,
  type AvalonMailRuleStoredHold,
  type AvalonMailRule,
  type AvalonMailRuleHistory,
  type AvalonMailRulePreview,
  type AvalonMailRulePreviewInput,
  type AvalonMailRuleRef,
  type AvalonMailRuleResumeInput,
  type AvalonMailRuleRunNow,
  type AvalonMailRuleSetLimitInput,
  AvalonMailRuleUpdateInput,
  type AvalonMailRulesListInput,
  type AvalonMailRulesList,
} from "@t3tools/contracts/avalonMailRules";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { AvalonConnections } from "../connections/ConnectionsService.ts";
import { looksLikeSignInMail } from "../connections/mailSecretGuard.ts";
import { type SenderCheckReason, type SenderCheckVerdict } from "../connections/MailText.ts";
import { DAY_MS } from "../durations.ts";
import { AvalonEventQueue } from "../lead/AvalonEventQueue.ts";
import { holdsSql } from "../people/handoverRows.ts";
import { requireOwnerZone } from "../work/recordRows.ts";
import { mailGapCatchUpOf } from "./mailGapCatchUp.ts";
import { mailRuleContentHash } from "./ruleContent.ts";
import { holdRuleMail, keepLimitHeld, stopQueuedRuleMail } from "./ruleLifecycle.ts";
import { mailRuleMonthStart, monthlyMailRuleLimit } from "./ruleLimit.ts";
import { ruleRunsSince } from "./ruleRunStore.ts";
import { companyRuleMailboxReady, ruleMaker, ruleSetter } from "./ruleAccess.ts";
import { recordManualRuleMail, subjectMatches, wakeRuleMail, type WakeMail } from "./ruleWake.ts";
import {
  mailRuleHeaderFacts,
  mailRuleMatchProblem,
  mailRuleSharedEnding,
  matchMailRule,
} from "./ruleMatch.ts";
import {
  badMailRule as badRule,
  checkMailRuleMaker,
  checkMailRuleOwner as stillOwner,
  companyMailRuleMailbox as companyMailbox,
  mailRuleDirectLead as directLead,
  mailRuleMatchJson as MatchJson,
  mailRuleOwnerOnly as notAllowed,
  prepareMailRule,
  DEFAULT_MAIL_RULE_CAP,
} from "./ruleDraft.ts";
import { iso } from "../dayText.ts";

const PREVIEW_HEADERS = 200;
const RUN_HEADERS = 50;
const KEEP_MS = 30 * DAY_MS;

const failure = (reason: AvalonChatError["reason"], message: string) =>
  new AvalonChatError({ reason, message });
const notFound = failure("not_found", "Avalon Flow can't find that mail rule.");
const changed = failure(
  "invalid_state",
  "This mail rule was changed outside Avalon Flow, so it won't run. Remove it and set it up again.",
);
const unrunnable = failure(
  "invalid_state",
  "This rule can't run because its condition isn't supported anymore. Edit it to choose another condition, or remove it.",
);
const retiredNeedsFilter = failure(
  "invalid_state",
  "This rule's condition, mail from a sender whose bill was filed before, isn't supported anymore. Choose a sender, subject phrase, file or kind of mail to replace it.",
);
const notPaused = failure(
  "invalid_state",
  "This mail rule isn't paused, so there's nothing to resume.",
);
const notReady = failure("invalid_state", "Turn on the mail rule before running it.");
const tapUsed = failure(
  "invalid_state",
  "That tap already turned on a different mail rule. Set this one up again.",
);
const makerCantRead = failure(
  "invalid_state",
  "The person who set up this rule can no longer read its mailbox, so it won't run.",
);
const oldResume = failure("invalid_state", "Tap Resume again to turn on this mail rule.");
const notTheirLead = failure(
  "invalid_state",
  "Only the person who set up this rule can move it to another lead. Remove it, or ask them to resume it.",
);
const unavailable = failure(
  "unavailable",
  "Avalon Flow couldn't load or save mail rules. Try again.",
);
const unreadableMail = failure("unavailable", "Avalon Flow couldn't read that mail.");
const decodeMatch = Schema.decodeUnknownOption(MatchJson);
const decodeRefs = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json));
const isChatError = Schema.is(AvalonChatError);
const isCreate = Schema.is(AvalonMailRuleCreateInput);
const isUpdate = Schema.is(AvalonMailRuleUpdateInput);
const decodeCard = Schema.decodeUnknownEffect(AvalonMailRuleCardState);

type People = ReadonlyArray<PersonIdentity>;
type Method<Input, Result> = (
  people: People,
  input: Input,
) => Effect.Effect<Result, AvalonChatError>;

export class AvalonMailRules extends Context.Service<
  AvalonMailRules,
  {
    readonly createFromTap: (
      people: People,
      input: AvalonMailRuleCreateInput,
      expectedHash?: string,
    ) => Effect.Effect<AvalonMailRule, AvalonChatError>;
    readonly pause: Method<AvalonMailRuleRef, AvalonMailRule>;
    readonly setLimit: Method<AvalonMailRuleSetLimitInput, AvalonMailRule>;
    readonly update: Method<AvalonMailRuleUpdateInput, AvalonMailRule>;
    readonly resume: Method<AvalonMailRuleResumeInput, AvalonMailRule>;
    readonly remove: Method<AvalonMailRuleRef, AvalonMailRule>;
    readonly list: Method<AvalonMailRulesListInput, AvalonMailRulesList>;
    readonly history: Method<AvalonMailRuleRef, AvalonMailRuleHistory>;
    readonly preview: Method<AvalonMailRulePreviewInput, AvalonMailRulePreview>;
    readonly runNow: Method<AvalonMailRuleRef, AvalonMailRuleRunNow>;
  }
>()("t3/avalon/arrivals/AvalonMailRules") {}

type RuleRow = Omit<
  AvalonMailRule,
  | "match"
  | "atLimit"
  | "month"
  | "setterDemoted"
  | "setterReads"
  | "editorDemoted"
  | "lastRanAt"
  | "lead"
  | "mailboxLabel"
  | "mailboxUnavailable"
> & {
  readonly demoted: 0 | 1;
  readonly setterReads: 0 | 1;
  readonly editorDemoted: 0 | 1;
  readonly mailboxLabel: string | null;
  readonly mailboxUnavailable: 0 | 1;
  readonly leadName: string | null;
  readonly leadRetired: 0 | 1;
  readonly lastStartedAt: number | null;
  readonly matchJson: string;
  readonly contentHash: string;
  readonly month: string | null;
  readonly sourceEvent: string;
  readonly activation: number;
};
type Candidate = WakeMail & {
  readonly connectionId: string;
  readonly messageId: string;
  readonly noticedAt: number;
  readonly class: string | null;
  readonly hasFile: 0 | 1 | null;
  readonly senderCheck: SenderCheckVerdict | null;
  readonly senderCheckReason: SenderCheckReason | null;
};

type HeaderFacts = Pick<
  Parameters<typeof matchMailRule>[1],
  "subject" | "fromAddress" | "senderCheck" | "senderCheckReason"
>;

const toPreviewMail = ({ arrivalId, fromAddress, receivedAt }: Candidate) => ({
  arrivalId,
  fromAddress,
  receivedAt,
});

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const connections = yield* AvalonConnections;
  const queue = yield* AvalonEventQueue;
  const repo = yield* AvalonChatRepository;
  const hub = yield* AvalonChatHub;
  // Read once here: a caller's context, such as an RPC's, holds only the no-op default.
  const refresh = yield* AvalonRefreshObserver;
  const zoneFor = (orgId: AvalonOrgId) =>
    requireOwnerZone(orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql));
  const settle = <A, E>(effect: Effect.Effect<A, E, SqlClient.SqlClient>) =>
    effect.pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.mapError((error) => (isChatError(error) ? error : unavailable)),
    );
  const personIn = (people: People, orgId: AvalonOrgId) =>
    people.find((one) => one._tag === "person" && one.orgId === orgId);
  const owner = Effect.fn("AvalonMailRules.owner")(function* (people: People, orgId: AvalonOrgId) {
    const person = personIn(people, orgId);
    if (person === undefined) return yield* notAllowed;
    yield* stillOwner(orgId, person.personId);
    return person.personId;
  });
  const rules = sql`SELECT r.org_id AS "orgId", r.rule_id AS "ruleId",
    r.connection_id AS "connectionId", r.match_json AS "matchJson", r.what,
    r.agent_id AS "agentId", r.chat_id AS "chatId", r.said_by AS "saidBy",
    COALESCE(p.display_name, '') AS "setterName", r.source_event AS "sourceEvent", r.activation,
    CASE WHEN p.person_id IS NOT NULL AND p.removed_at IS NULL AND NOT ${sql.literal(
      holdsSql("p.org_id", "p.person_id", "mailbox", "r.connection_id"),
    )} THEN 1 ELSE 0 END AS demoted,
    CASE WHEN p.person_id IS NOT NULL AND p.removed_at IS NULL AND ${sql.literal(
      holdsSql("p.org_id", "p.person_id", "mailbox", "r.connection_id"),
    )} THEN 1 ELSE 0 END AS "setterReads",
    CASE WHEN e.person_id IS NOT NULL AND e.removed_at IS NULL AND NOT ${sql.literal(
      holdsSql("e.org_id", "e.person_id", "mailbox", "r.connection_id"),
    )} THEN 1 ELSE 0 END AS "editorDemoted",
    r.content_sha256 AS "contentHash", r.state, r.paused_why AS "pausedWhy",
    r.monthly_cap AS "monthlyCap", r.month, r.fired, r.last_wake_at AS "lastWakeAt",
    r.created_at AS "createdAt", r.updated_at AS "updatedAt",
    (SELECT COALESCE(c.account_label, c.label) FROM avalon_connections c WHERE c.org_id = r.org_id
      AND c.connection_id = r.connection_id AND c.removed_at IS NULL) AS "mailboxLabel",
    NOT EXISTS (SELECT 1 FROM avalon_connections c WHERE c.org_id = r.org_id
      AND c.connection_id = r.connection_id AND ${companyRuleMailboxReady(sql)}) AS "mailboxUnavailable",
    (SELECT l.name FROM avalon_leads l WHERE l.org_id = r.org_id AND l.agent_id = r.agent_id) AS "leadName",
    EXISTS (SELECT 1 FROM avalon_agents a WHERE a.org_id = r.org_id AND a.agent_id = r.agent_id
      AND a.retired_at IS NOT NULL) AS "leadRetired",
    (SELECT MAX(w.started_at) FROM avalon_mail_rule_runs run
      JOIN avalon_wakeups w ON w.org_id = run.org_id AND w.wakeup_id = run.wakeup_id
      WHERE run.org_id = r.org_id AND run.rule_id = r.rule_id AND run.outcome IS NOT 'held'
    ) AS "lastStartedAt"
    FROM avalon_mail_rules r LEFT JOIN avalon_people p ON p.org_id = r.org_id AND p.person_id = r.said_by
    LEFT JOIN avalon_people e ON e.org_id = r.org_id AND e.person_id = r.edited_by`;
  const one = Effect.fn("AvalonMailRules.one")(function* ({ orgId, ruleId }: AvalonMailRuleRef) {
    const [row] = yield* sql<RuleRow>`${rules} WHERE r.org_id = ${orgId} AND r.rule_id = ${ruleId}`;
    if (row === undefined) return yield* notFound;
    return row;
  });
  /** The owner level, or the person whose own rule this is: a teammate manages only theirs. */
  const ownerOrMaker = Effect.fn("AvalonMailRules.ownerOrMaker")(function* (
    people: People,
    ref: AvalonMailRuleRef,
  ) {
    const person = personIn(people, ref.orgId);
    if (person === undefined) return yield* notAllowed;
    const row = yield* one(ref);
    const level = yield* ruleSetter(ref.orgId, person.personId);
    if (level === undefined) return yield* notAllowed;
    if (!level.owner && row.saidBy !== person.personId) return yield* notAllowed;
    return { personId: person.personId, owner: level.owner, row };
  });
  const checkedMatch = (row: RuleRow) =>
    mailRuleContentHash(row.matchJson, row.what) === row.contentHash
      ? Option.getOrUndefined(decodeMatch(row.matchJson))
      : undefined;
  const toView = (row: RuleRow, at: number, zone: string, limited: boolean, runs: number) => {
    const period = monthlyMailRuleLimit(row, at, zone);
    const match = checkedMatch(row) ?? null;
    const {
      matchJson: _matchJson,
      contentHash: _contentHash,
      sourceEvent: _sourceEvent,
      activation: _activation,
      demoted,
      setterReads,
      editorDemoted,
      lastStartedAt,
      leadName,
      leadRetired,
      mailboxLabel,
      mailboxUnavailable,
      ...view
    } = row;
    return {
      ...view,
      // The wake's own check (`ruleMaker`): on the team, no longer reading the mailbox.
      ...(demoted === 1 ? { setterDemoted: true as const } : {}),
      ...(setterReads === 1 ? { setterReads: true as const } : {}),
      ...(editorDemoted === 1 ? { editorDemoted: true as const } : {}),
      ...(lastStartedAt === null ? {} : { lastRanAt: iso(lastStartedAt) }),
      ...(mailboxLabel === null ? {} : { mailboxLabel }),
      ...(mailboxUnavailable === 1 ? { mailboxUnavailable: true as const } : {}),
      ...(leadName === null
        ? {}
        : { lead: { name: leadName, ...(leadRetired === 1 ? { retired: true as const } : {}) } }),
      match,
      wordingChanged: match === null,
      ...period,
      // "Allow more runs" starts the limit's own count again; the month's runs still happened.
      fired: Math.max(period.fired, runs),
      atLimit: limited && period.atLimit,
    } satisfies AvalonMailRule;
  };
  const views = Effect.fn("AvalonMailRules.views")(function* (
    orgId: AvalonOrgId,
    rows: ReadonlyArray<RuleRow>,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const zone = yield* zoneFor(orgId);
    const limited = yield* agentWorkLimits;
    const runs = yield* ruleRunsSince(orgId, mailRuleMonthStart(now, zone));
    return rows.map((row) => toView(row, now, zone, limited, runs.get(row.ruleId) ?? 0));
  });
  const view = Effect.fn("AvalonMailRules.read")(function* (input: AvalonMailRuleRef) {
    const [rule] = yield* views(input.orgId, [yield* one(input)]);
    return rule!;
  });
  const transaction = <A, E>(effect: Effect.Effect<A, E, SqlClient.SqlClient>) =>
    settle(sql.withTransaction(effect));

  /** The checks every way of writing a rule's filters and instruction runs, then its stored form. */
  const checkedContent = Effect.fn("AvalonMailRules.checkedContent")(function* (
    input: Pick<AvalonMailRuleCreateInput, "match" | "what" | "monthlyCap">,
  ) {
    const shared = input.match.from.flatMap((sender) =>
      sender.address === undefined ? (mailRuleSharedEnding(sender.domain) ?? []) : [],
    )[0];
    if (shared !== undefined)
      return yield* failure(
        "invalid_state",
        `${shared} is a domain ending that many companies share, so a rule can't match all mail under it. Name the sender's own domain instead.`,
      );
    return yield* prepareMailRule(input);
  });

  const createFromTap = Effect.fn("AvalonMailRules.createFromTap")(function* (
    people: People,
    input: AvalonMailRuleCreateInput,
    expectedHash?: string,
  ) {
    const { orgId, connectionId, agentId, chatId, what, tapId } = input;
    const person = personIn(people, orgId);
    if (person === undefined) return yield* notAllowed;
    const { personId } = person;
    yield* checkMailRuleMaker(orgId, personId, connectionId);
    if (!isCreate(input)) return yield* badRule;
    const { matchJson, contentSha256: hash, monthlyCap } = yield* checkedContent(input);
    if (expectedHash !== undefined && hash !== expectedHash) return yield* changed;
    const ruleId = `rule_${mailRuleContentHash(`${personId.length}:${personId}`, tapId)}`;
    const now = yield* Clock.currentTimeMillis;
    yield* companyMailbox(orgId, connectionId);
    yield* directLead(orgId, personId, agentId, chatId);
    const made =
      yield* sql`INSERT INTO avalon_mail_rules (org_id, rule_id, connection_id, match_json,
      what, agent_id, chat_id, said_by, source_event, content_sha256, state, monthly_cap, created_at, updated_at)
      VALUES (${orgId}, ${ruleId}, ${connectionId}, ${matchJson}, ${what}, ${agentId}, ${chatId},
        ${personId}, ${tapId}, ${hash}, 'on', ${monthlyCap}, ${now}, ${now})
      ON CONFLICT (org_id, rule_id) DO NOTHING RETURNING rule_id`;
    if (made.length === 0) {
      const old = yield* one({ orgId, ruleId });
      if (
        old.contentHash !== hash ||
        old.connectionId !== connectionId ||
        old.saidBy !== personId ||
        old.sourceEvent !== tapId ||
        old.agentId !== agentId ||
        old.chatId !== chatId ||
        old.monthlyCap !== monthlyCap ||
        old.state === "removed"
      )
        return yield* tapUsed;
    } else yield* refresh.touch(orgId, "connections");
    return yield* view({ orgId, ruleId });
  }, transaction);

  const markCardsRemoved = Effect.fn("AvalonMailRules.markCardsRemoved")(function* (
    { orgId, ruleId }: AvalonMailRuleRef,
    removedAt: string,
    monthlyCap: number,
  ) {
    const cards = yield* sql<{ widgetId: AvalonWidgetId }>`SELECT widget_id AS "widgetId"
      FROM avalon_widgets WHERE org_id = ${orgId} AND type = ${AVALON_MAIL_RULE_CARD_TYPE}
        AND json_extract(state_json, '$.decision.status') = 'on'
        AND json_extract(state_json, '$.decision.ruleId') = ${ruleId}
        AND json_extract(state_json, '$.decision.removedAt') IS NULL`;
    for (const { widgetId } of cards) {
      const found = yield* repo.getWidget({ orgId, widgetId });
      if (Option.isNone(found)) continue;
      const card = found.value;
      const state = yield* decodeCard(card.state);
      if (state.decision.status !== "on") continue;
      const widget = yield* repo.updateWidget({
        ...card,
        audience: "chat",
        expectedRevision: card.revision,
        state: { ...state, monthlyCap, decision: { ...state.decision, removedAt } },
        updatedAt: removedAt,
      });
      yield* sql.afterCommit(hub.publish({ type: "widget.updated", orgId, widget }));
    }
  });
  const turnOff = Effect.fn("AvalonMailRules.turnOff")(function* (
    people: People,
    input: AvalonMailRuleRef,
    state: "paused" | "removed",
  ) {
    const { row } = yield* ownerOrMaker(people, input);
    if (row.state === "removed" && state !== "removed") return yield* notFound;
    if (row.state !== state) {
      const now = yield* Clock.currentTimeMillis;
      yield* sql`UPDATE avalon_mail_rules SET state = ${state},
        paused_why = ${state === "paused" ? "person" : null}, updated_at = ${now}
        WHERE org_id = ${input.orgId} AND rule_id = ${input.ruleId}`;
      const reason = state === "paused" ? "paused" : "removed";
      yield* holdRuleMail(input.orgId, [input.ruleId], "held_paused", reason, now);
      yield* stopQueuedRuleMail(input.orgId, [input.ruleId], reason, now);
      if (state === "removed") yield* markCardsRemoved(input, iso(now), row.monthlyCap);
      yield* refresh.touch(input.orgId, "connections");
    }
    return yield* view(input);
  }, transaction);
  const setLimit = Effect.fn("AvalonMailRules.setLimit")(function* (
    people: People,
    { orgId, ruleId, monthlyCap }: AvalonMailRuleSetLimitInput,
  ) {
    yield* owner(people, orgId);
    const ref = { orgId, ruleId };
    const row = yield* one(ref);
    if (row.state === "removed") return yield* notFound;
    if (row.state === "proposed") return yield* notReady;
    if (row.monthlyCap !== monthlyCap) {
      const now = yield* Clock.currentTimeMillis;
      yield* sql`UPDATE avalon_mail_rules SET monthly_cap = ${monthlyCap}, updated_at = ${now}
        WHERE org_id = ${orgId} AND rule_id = ${ruleId}`;
      yield* refresh.touch(orgId, "connections");
    }
    return yield* view(ref);
  }, transaction);
  /** Keeps the rule's id, setter, lead, chat, limit, state and history; queued mail runs the new words. */
  const update = Effect.fn("AvalonMailRules.update")(function* (
    people: People,
    input: AvalonMailRuleUpdateInput,
  ) {
    const { orgId, ruleId } = input;
    const personId = yield* owner(people, orgId);
    if (!isUpdate(input)) return yield* badRule;
    const ref = { orgId, ruleId };
    const row = yield* one(ref);
    if (row.state === "removed") return yield* notFound;
    if (row.state === "proposed") return yield* notReady;
    const stored = checkedMatch(row);
    if (stored === undefined) return yield* changed;
    // Dropping a retired condition and naming nothing else would widen the rule to every mail.
    if (avalonMailRuleRetiredOnly(stored) && !avalonMailRuleHasFilter(input.match))
      return yield* retiredNeedsFilter;
    const { matchJson, contentSha256: hash } = yield* checkedContent(input);
    if (hash !== row.contentHash || matchJson !== row.matchJson || input.what !== row.what) {
      const now = yield* Clock.currentTimeMillis;
      yield* sql`UPDATE avalon_mail_rules SET match_json = ${matchJson}, what = ${input.what},
        content_sha256 = ${hash}, edited_by = ${personId}, updated_at = ${now}
        WHERE org_id = ${orgId} AND rule_id = ${ruleId}`;
      if (!subjectMatches(stored.subjectHas, input.match.subjectHas))
        yield* keepLimitHeld(orgId, ruleId, now);
      yield* refresh.touch(orgId, "connections");
    }
    return yield* view(ref);
  }, transaction);
  const resume = Effect.fn("AvalonMailRules.resume")(function* (
    people: People,
    input: AvalonMailRuleResumeInput,
  ) {
    const { orgId, ruleId, agentId, chatId, tapId } = input;
    const { personId, row } = yield* ownerOrMaker(people, input);
    const match = checkedMatch(row);
    if (match === undefined) return yield* changed;
    if (avalonMailRuleHasRetiredClass(match)) return yield* unrunnable;
    // An owner resuming a teammate's rule leaves it theirs while they can read its mailbox.
    const keeps =
      row.saidBy !== personId &&
      (yield* ruleMaker(orgId, row.saidBy, row.connectionId))?.reads === true;
    const maker = keeps ? row.saidBy : personId;
    const lead = keeps ? { agentId: row.agentId, chatId: row.chatId } : { agentId, chatId };
    if (
      row.state === "on" &&
      row.sourceEvent === tapId &&
      row.saidBy === maker &&
      row.agentId === lead.agentId &&
      row.chatId === lead.chatId
    )
      return yield* view(input);
    if (row.state !== "paused") return yield* notPaused;
    if (row.sourceEvent === tapId) return yield* oldResume;
    if (keeps && agentId !== row.agentId) return yield* notTheirLead;
    yield* companyMailbox(orgId, row.connectionId);
    yield* checkMailRuleMaker(orgId, maker, row.connectionId);
    yield* directLead(orgId, maker, lead.agentId, lead.chatId);
    const now = yield* Clock.currentTimeMillis;
    // Whoever resumes it has read its wording, so an editor who left, or lost
    // the mailbox, no longer holds it back.
    yield* sql`UPDATE avalon_mail_rules SET state = 'on', paused_why = NULL, said_by = ${maker},
      edited_by = (SELECT p.person_id FROM avalon_people p WHERE p.org_id = avalon_mail_rules.org_id
        AND p.person_id = avalon_mail_rules.edited_by AND p.removed_at IS NULL
        AND ${sql.literal(
          holdsSql("p.org_id", "p.person_id", "mailbox", "avalon_mail_rules.connection_id"),
        )}),
      agent_id = ${lead.agentId}, chat_id = ${lead.chatId}, source_event = ${tapId}, updated_at = ${now},
      activation = activation + 1
      WHERE org_id = ${orgId} AND rule_id = ${ruleId}`;
    yield* refresh.touch(orgId, "connections");
    return yield* view(input);
  }, transaction);
  const list = Effect.fn("AvalonMailRules.list")(function* (
    people: People,
    { orgId, connectionId, removed }: AvalonMailRulesListInput,
  ) {
    const person = personIn(people, orgId);
    const level = person === undefined ? undefined : yield* ruleSetter(orgId, person.personId);
    if (person === undefined || level === undefined) return yield* notAllowed;
    const whose = level.owner ? sql`` : sql`AND r.said_by = ${person.personId}`;
    const recentRemoval =
      removed === true
        ? sql`r.state = 'removed' AND r.updated_at >= ${(yield* Clock.currentTimeMillis) - KEEP_MS}`
        : sql`r.state != 'removed'`;
    const rows =
      yield* sql<RuleRow>`${rules} WHERE r.org_id = ${orgId} AND ${recentRemoval} ${whose}
      ${connectionId === undefined ? sql`` : sql`AND r.connection_id = ${connectionId}`}
      ORDER BY r.created_at, r.rule_id`;
    return { rules: yield* views(orgId, rows), limitsOn: yield* agentWorkLimits };
  }, transaction);
  const history = Effect.fn("AvalonMailRules.history")(function* (
    people: People,
    input: AvalonMailRuleRef,
  ) {
    const { personId, row } = yield* ownerOrMaker(people, input);
    // Its runs name the mailbox's senders: only while its maker still reads that mailbox.
    yield* checkMailRuleMaker(input.orgId, personId, row.connectionId);
    const since = (yield* Clock.currentTimeMillis) - KEEP_MS;
    type Entry = AvalonMailRuleHistory["entries"][number];
    type MailEntry = Extract<Entry, { kind: "mail" }>;
    // `recent`: mail held for longer is in the list by the day it ran.
    // `counted_only`: a long run names its first mails to the agent and only counts the rest.
    const rows = yield* sql<
      Omit<MailEntry, "kind" | "refs" | "manual" | "holdReason" | "countedOnly"> & {
        holdReason: AvalonMailRuleStoredHold | null;
        class: string;
        hasFile: 0 | 1 | null;
        countedOnly: 0 | 1;
        refsJson: string | null;
        manual: 0 | 1;
        gapRefs: string | null;
        retryAt: number | null;
        mailbox: string | null;
      }
    >`
      WITH recent AS (
        SELECT * FROM avalon_arrivals WHERE org_id = ${input.orgId}
          AND connection_id = ${row.connectionId} AND (noticed_at >= ${since} OR arrival_id IN (
            SELECT r.arrival_id FROM avalon_mail_rule_runs r JOIN avalon_events e
              ON e.org_id = r.org_id AND e.event_id = r.event_id AND e.received_at >= ${since}
            WHERE r.org_id = ${input.orgId} AND r.rule_id = ${row.ruleId}))
      ), attempts AS (
        SELECT a.arrival_id, r.event_id, r.wakeup_id, r.settled_at,
          CASE WHEN r.outcome = 'held' THEN 'held_paused' ELSE r.state END AS state,
          CASE r.outcome WHEN 'nothing' THEN 'nothing' WHEN 'raised_card' THEN 'draft' END AS outcome,
          NULL AS refs_json, r.hold_reason, r.outcome AS run_outcome, r.manual,
          COALESCE(json_extract(e.json, '$.outsideNotListed') > 0 AND NOT EXISTS (
            SELECT 1 FROM json_each(e.json, '$.outside') named
              WHERE json_extract(named.value, '$.id') = a.arrival_id), 0) AS counted_only
        FROM recent a JOIN avalon_mail_rule_runs r ON r.org_id = a.org_id
          AND r.arrival_id = a.arrival_id AND r.rule_id = ${row.ruleId}
        LEFT JOIN avalon_events e ON e.org_id = r.org_id AND e.event_id = r.event_id
        UNION ALL
        SELECT a.arrival_id, a.event_id, a.wakeup_id,
          COALESCE(a.rule_held_at, CASE WHEN a.event_id IS NOT NULL THEN a.settled_at END),
          a.rule_state, CASE WHEN a.rule_hold_reason IS NULL AND a.event_id IS NOT NULL THEN a.outcome END,
          CASE WHEN a.rule_hold_reason IS NULL AND a.event_id IS NOT NULL THEN a.refs_json END,
          a.rule_hold_reason, CASE WHEN a.rule_hold_reason IS NOT NULL THEN 'held' END, 0, 0
        FROM recent a WHERE (a.class = 'gap' AND a.noticed_at > ${row.createdAt}) OR (a.rule_id = ${row.ruleId}
          AND a.rule_state IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM avalon_mail_rule_runs r WHERE r.org_id = a.org_id
              AND r.event_id = a.event_id AND r.arrival_id = a.arrival_id AND r.manual = 0
          ))
      )
      SELECT a.arrival_id AS "arrivalId", a.from_address AS "fromAddress",
        a.received_at AS "receivedAt", a.noticed_at AS "noticedAt", a.class, a.has_file AS "hasFile",
        r.state, r.outcome, r.counted_only AS "countedOnly",
        r.event_id AS "eventId", r.wakeup_id AS "wakeupId", r.settled_at AS "settledAt",
        r.refs_json AS "refsJson", r.hold_reason AS "holdReason", r.run_outcome AS "runOutcome", r.manual,
        CASE WHEN a.class = 'gap' THEN a.refs_json END AS "gapRefs", a.retry_at AS "retryAt",
        COALESCE(c.account_label, c.label) AS mailbox
      FROM attempts r JOIN recent a ON a.arrival_id = r.arrival_id
        LEFT JOIN avalon_connections c ON c.org_id = a.org_id AND c.connection_id = a.connection_id
      ORDER BY a.noticed_at DESC, a.arrival_id DESC, r.settled_at DESC, r.event_id DESC`;
    const match = checkedMatch(row);
    const entries = rows.map(
      ({
        class: kind,
        hasFile,
        countedOnly,
        refsJson,
        manual,
        gapRefs,
        retryAt,
        mailbox,
        holdReason,
        ...entry
      }): Entry => {
        // Held at the limit, and no longer the rule's mail (`keepLimitHeld`, `releaseLimitHeld`).
        const ruleChanged =
          entry.state === "held_cap" &&
          (holdReason === null ||
            (match !== undefined &&
              matchMailRule(
                { connectionId: row.connectionId, ...match },
                {
                  connectionId: row.connectionId,
                  fromAddress: entry.fromAddress,
                  class: kind,
                  hasFile: hasFile === null ? null : hasFile === 1,
                  senderCheck: null,
                },
                { subject: "defer" },
              ) === "no_match"));
        if (kind !== "gap")
          return {
            kind: "mail",
            ...entry,
            ...(ruleChanged ? { ruleChanged: true as const } : {}),
            ...(countedOnly === 1 && entry.state === "batched"
              ? { countedOnly: true as const }
              : {}),
            ...(holdReason === "condition_retired"
              ? { holdReason: "wording_changed" as const, conditionRetired: true as const }
              : { holdReason }),
            ...(manual === 1 ? { manual: true as const } : {}),
            refs: Option.getOrNull(decodeRefs(refsJson)),
          };
        const catchUp = mailGapCatchUpOf({ retryAt, refsJson: gapRefs });
        return {
          kind: "gap",
          arrivalId: entry.arrivalId,
          from: entry.receivedAt ?? entry.noticedAt,
          to: entry.noticedAt,
          ...(mailbox === null ? {} : { mailbox }),
          ...(catchUp === undefined ? {} : { catchUp }),
        };
      },
    );
    return { entries };
  }, transaction);

  const candidates = Effect.fn("AvalonMailRules.candidates")(function* (
    orgId: AvalonOrgId,
    connectionId: string,
  ) {
    const since = (yield* Clock.currentTimeMillis) - KEEP_MS;
    return yield* sql<Candidate>`SELECT arrival_id AS "arrivalId", connection_id AS "connectionId",
      message_id AS "messageId", from_address AS "fromAddress", received_at AS "receivedAt",
      thread_id AS "threadId", COALESCE(rule_mail_key, mail_key) AS "mailKey",
      noticed_at AS "noticedAt", class, has_file AS "hasFile", sender_check AS "senderCheck",
      sender_check_reason AS "senderCheckReason"
      FROM avalon_arrivals WHERE org_id = ${orgId} AND connection_id = ${connectionId}
        AND class NOT IN ('gap', 'own', 'sign_in', 'failed_checks') AND noticed_at >= ${since}
        AND COALESCE(received_at, noticed_at) >= ${since}
      ORDER BY COALESCE(received_at, noticed_at) DESC, arrival_id DESC`;
  });

  const select = (
    rule: AvalonMailRuleMatch & { readonly connectionId: string },
    row: Candidate,
    options: { readonly subject?: "defer" },
    facts?: Partial<HeaderFacts>,
  ) =>
    matchMailRule(
      rule,
      {
        ...row,
        hasFile: row.hasFile === null ? null : row.hasFile === 1,
        ...facts,
      },
      options,
    );

  const preview = Effect.fn("AvalonMailRules.preview")(function* (
    people: People,
    input: AvalonMailRulePreviewInput,
  ) {
    const orgId = input.orgId;
    const { rule, match, rows, snapshot } = yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* owner(people, orgId);
        const snapshot = "ruleId" in input ? yield* one(input) : undefined;
        const rule = snapshot === undefined ? input : (yield* views(orgId, [snapshot]))[0];
        if (rule === undefined || !("match" in rule)) return yield* notFound;
        if (snapshot?.state === "removed") return yield* notFound;
        if (rule.match === null) return yield* changed;
        const problem = mailRuleMatchProblem(rule.match);
        if (problem !== undefined) return yield* problem === "retired_class" ? unrunnable : badRule;
        yield* companyMailbox(orgId, rule.connectionId);
        const filter = { connectionId: rule.connectionId, ...rule.match };
        const rows = (yield* candidates(orgId, rule.connectionId)).filter(
          (row) => select(filter, row, { subject: "defer" }) !== "no_match",
        );
        return { rule, match: rule.match, rows, snapshot };
      }),
    );
    const filter = { connectionId: rule.connectionId, ...match };
    const hasPhrases = match.subjectHas.length > 0;
    const checked = hasPhrases ? rows.slice(0, PREVIEW_HEADERS) : rows;
    const headers =
      hasPhrases && checked.length > 0
        ? yield* connections.arrivals(
            orgId,
            rule.connectionId,
            checked.map((row) => row.messageId),
          )
        : [];
    const unread = headers.filter((header) => header._tag === "unreadable").length;
    if (unread > 0 && unread === headers.length) return yield* unreadableMail;
    const zone = yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* owner(people, orgId);
        yield* companyMailbox(orgId, rule.connectionId);
        if (snapshot !== undefined) {
          const current = yield* one(snapshot);
          if (
            checkedMatch(current) === undefined ||
            current.contentHash !== snapshot.contentHash ||
            current.state !== snapshot.state ||
            current.monthlyCap !== snapshot.monthlyCap
          )
            return yield* changed;
        }
        return yield* zoneFor(orgId);
      }),
    );
    const subjects = new Map(
      headers.flatMap((header) =>
        header._tag === "read" ? [[header.messageId, header.arrival.subject] as const] : [],
      ),
    );
    const matches: Array<AvalonMailRulePreview["matches"][number]> = [];
    let counter = { month: "", fired: 0 };
    for (const row of [...checked].reverse()) {
      const subject = subjects.get(row.messageId);
      if (subject !== undefined && looksLikeSignInMail(subject, "")) continue;
      const match = select(filter, row, {}, subject === undefined ? undefined : { subject });
      if (match === "no_match") continue;
      const limit = monthlyMailRuleLimit(
        { ...counter, monthlyCap: rule.monthlyCap ?? DEFAULT_MAIL_RULE_CAP },
        row.receivedAt ?? row.noticedAt,
        zone,
      );
      const state =
        match === "match" && limit.atLimit && (yield* agentWorkLimits) ? "held_cap" : match;
      counter = { month: limit.month, fired: limit.fired + (state === "match" ? 1 : 0) };
      matches.push({ ...toPreviewMail(row), subject: subject ?? null, state });
    }
    return {
      matches: matches.reverse(),
      subjectCheckLimit: hasPhrases ? PREVIEW_HEADERS : null,
      partial: hasPhrases && (rows.length > checked.length || unread > 0),
    } satisfies AvalonMailRulePreview;
  }, settle);

  const runNow = Effect.fn("AvalonMailRules.runNow")(function* (
    people: People,
    input: AvalonMailRuleRef,
  ) {
    const { orgId } = input;
    const runnable = Effect.fn("AvalonMailRules.manualRule")(function* () {
      yield* owner(people, orgId);
      const row = yield* one(input);
      if (row.state !== "on") return yield* notReady;
      const match = checkedMatch(row);
      if (match === undefined) return yield* changed;
      if (avalonMailRuleHasRetiredClass(match)) return yield* unrunnable;
      yield* checkMailRuleMaker(orgId, row.saidBy, row.connectionId).pipe(
        Effect.catchTags({ AvalonChatError: () => makerCantRead }),
      );
      const mailbox = yield* companyMailbox(orgId, row.connectionId);
      yield* directLead(orgId, row.saidBy, row.agentId, row.chatId);
      return { row, mailbox, filter: { connectionId: row.connectionId, ...match } };
    });
    const { row, filter, eligible, checksSender } = yield* sql.withTransaction(
      Effect.gen(function* () {
        const { row, filter } = yield* runnable();
        const checksSender = filter.from.length > 0;
        // A stored verdict cannot admit or eliminate a sender-filtered candidate.
        const eligible = (yield* candidates(orgId, filter.connectionId)).filter((candidate) => {
          const result = select(
            filter,
            candidate,
            { subject: "defer" },
            checksSender ? { senderCheck: null } : undefined,
          );
          return checksSender ? result !== "no_match" : result === "match";
        });
        return { row, filter, eligible, checksSender };
      }),
    );
    let chosen: { candidate: Candidate; facts?: Partial<HeaderFacts> } | undefined;
    let unread = 0;
    if (checksSender || filter.subjectHas.length > 0) {
      for (const candidate of eligible.slice(0, RUN_HEADERS)) {
        const read = connections.arrivals(
          orgId,
          filter.connectionId,
          [candidate.messageId],
          checksSender ? () => false : undefined,
        );
        const [header] = yield* checksSender
          ? read.pipe(Effect.mapError(() => unreadableMail))
          : read;
        if (header?._tag !== "read") {
          if (checksSender) return yield* unreadableMail;
          if (header?._tag !== "gone") unread += 1;
          continue;
        }
        const { subject } = header.arrival;
        if (looksLikeSignInMail(subject, "")) continue;
        const sender = checksSender ? mailRuleHeaderFacts(header.arrival) : undefined;
        const facts =
          sender === undefined
            ? { subject }
            : {
                subject,
                fromAddress: sender.fromAddress,
                senderCheck: sender.senderCheck,
                senderCheckReason: sender.senderCheckReason,
              };
        if (select(filter, candidate, {}, facts) === "match") {
          chosen = { candidate, facts };
          break;
        }
      }
    } else if (eligible[0] !== undefined) {
      chosen = { candidate: eligible[0] };
    }
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const { row: current, mailbox } = yield* runnable();
        if (
          current.contentHash !== row.contentHash ||
          current.activation !== row.activation ||
          current.agentId !== row.agentId ||
          current.chatId !== row.chatId ||
          current.saidBy !== row.saidBy ||
          current.sourceEvent !== row.sourceEvent ||
          current.state !== row.state
        )
          return yield* changed;
        if (chosen === undefined) {
          const none =
            eligible.length > RUN_HEADERS
              ? `None of the newest ${RUN_HEADERS} emails match this rule. Older ones weren't checked.`
              : "No matching mail found.";
          return {
            status: "no_match",
            message:
              unread === 0
                ? none
                : `${none} ${unread === 1 ? "1 email" : `${unread} emails`} couldn't be read.`,
          } satisfies AvalonMailRuleRunNow;
        }
        const arrivalId = chosen.candidate.arrivalId;
        const [stored] = yield* sql<Candidate>`SELECT arrival_id AS "arrivalId",
        connection_id AS "connectionId", message_id AS "messageId", thread_id AS "threadId",
        COALESCE(rule_mail_key, mail_key) AS "mailKey", from_address AS "fromAddress", received_at AS "receivedAt",
        noticed_at AS "noticedAt", class, has_file AS "hasFile", sender_check AS "senderCheck",
        sender_check_reason AS "senderCheckReason"
        FROM avalon_arrivals WHERE org_id = ${orgId} AND arrival_id = ${arrivalId}
          AND connection_id = ${current.connectionId}`;
        if (
          stored === undefined ||
          (checksSender && stored.messageId !== chosen.candidate.messageId) ||
          select(filter, stored, { subject: "defer" }, chosen.facts) !== "match"
        )
          return {
            status: "no_match",
            message: "No matching mail found.",
          } satisfies AvalonMailRuleRunNow;
        const now = yield* Clock.currentTimeMillis;
        const eventId = yield* wakeRuleMail(
          current,
          mailbox,
          { ...stored, ...chosen.facts },
          [],
          0,
          now,
          true,
        );
        if (eventId === undefined) return yield* unavailable;
        yield* recordManualRuleMail(current, arrivalId, eventId);
        yield* refresh.touch(orgId, "connections");
        return {
          status: "queued",
          arrivalId,
          eventId,
          ...(unread === 0
            ? {}
            : { message: "Queued. A newer email couldn't be read, so this uses an older one." }),
        } satisfies AvalonMailRuleRunNow;
      }).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.provideService(AvalonEventQueue, queue),
      ),
    );
  }, settle);

  return AvalonMailRules.of({
    createFromTap,
    pause: Effect.fn("AvalonMailRules.pause")((people, input) => turnOff(people, input, "paused")),
    setLimit,
    update,
    resume,
    remove: Effect.fn("AvalonMailRules.remove")((people, input) =>
      turnOff(people, input, "removed"),
    ),
    list,
    history,
    preview,
    runNow,
  });
});

export const layer = Layer.effect(AvalonMailRules, make);
