import { AvalonChatError, type AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { type AvalonWhyEntry } from "./schema.ts";
import * as DateTime from "effect/DateTime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

// The server has no client-runtime dependency; these rules are plain wording over contracts.
import { AVALON_BLOCK_RULES } from "../../../../../packages/client-runtime/src/avalon/avalonBlockRules.ts";
import { AVALON_WHY_ENGLISH } from "./english.ts";
import { HOUR_MS, WEEK_MS } from "../durations.ts";
import { effectiveAudience } from "../lead/Audience.ts";
import type { resolveLead } from "../lead/LeadMemory.ts";
import { secretAsker } from "../lead/secretAddressee.ts";
import { plainMailReason } from "../spaceEngine/feeds/mailReasons.ts";
import { sensitiveShown } from "../work/sensitiveReads.ts";
import { AvalonWhy } from "./AvalonWhy.ts";

const WHY_READ_KINDS = [
  "bank_alert",
  "mail_rule",
  "bill_mail",
  "push",
  "reply",
  "tool_refusal",
  "schedule",
  "connection",
] as const;
type Kind = (typeof WHY_READ_KINDS)[number];
/** A member reads reasons about their own mailboxes and notifications only. */
const OWN_KINDS: ReadonlySet<Kind> = new Set(["connection", "push"]);
export const WHY_READ_CAP = 25;
// With a name to look for, the tables read here go this far back before the answer is cut to the
// cap. Notifications, replies, schedules and mail rules come from `AvalonWhy`, one page of 50 each.
const WHY_SEARCH_CAP = 200;
const MAX_HOURS = 14 * 24;

export const WhyReadInput = Schema.Struct({
  hours: Schema.optional(
    Schema.Int.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(MAX_HOURS)),
  ),
  kind: Schema.optional(Schema.Literals(WHY_READ_KINDS)),
  about: Schema.optional(Schema.String.check(Schema.isMaxLength(120))),
});
const Fact = Schema.Struct({
  at: Schema.String,
  kind: Schema.Literals(WHY_READ_KINDS),
  about: Schema.String,
  why: Schema.String,
  fix: Schema.NullOr(Schema.String),
});
type Fact = typeof Fact.Type;
export const WhyReadResult = Schema.Struct({
  facts: Schema.Array(Fact),
  more: Schema.Boolean,
  note: Schema.NullOr(Schema.String),
});

const WHY_READ_SHARED =
  "Reasons are read only in a person's own chat with you. Tell them to ask you in their direct chat.";
export const WHY_READ_MEMBER =
  "A teammate can read why only for their own mailboxes and notifications; the rest is for the owner.";
const KEPT_A_WEEK = "Most reasons are kept for 7 days, so older ones may be missing.";

const SIGN_IN_COMPANY = "Sign in again in Settings › Connections.";
const SIGN_IN_OWN = "Sign in again in Settings › Connections › Your mailboxes.";
const CONNECTION_WORDS = {
  needs_sign_in: "Its sign-in stopped working, so Avalon Flow can't read it.",
  error: "Avalon Flow couldn't reach it.",
  needs_review: "It changed, and waits for the owner to look at what changed.",
  paused: "It is paused, so agents can't use it.",
} as const;
const CONNECTION_FIX = {
  needs_review: "Look at what changed in Settings › Connections.",
  paused: "Resume it in Settings › Connections.",
} as const;
const MAIL_RULES = "Look at it in its Space, under Manage › From mail.";
const BILL_WORDS: Readonly<Record<string, string>> = {
  not_approved: "The sender isn't an approved biller.",
  gone: "The mail was no longer in the mailbox.",
  unverified: "The mail server did not confirm the sender.",
  same_mail: "The same bill was already read from another copy.",
  removed: "The biller was removed.",
  no_parts: "The mail had no bill to read.",
};

const isoAt = (at: number) => DateTime.formatIso(DateTime.makeUnsafe(at));
const whyOf = (code: string) => {
  const words: Readonly<Partial<Record<string, readonly [string, string]>>> = AVALON_WHY_ENGLISH;
  return (Object.hasOwn(words, code) ? words[code]?.[1] : undefined) ?? code;
};

const feedKind = (entry: AvalonWhyEntry): Kind | null => {
  switch (entry.kind) {
    case "push":
      return "push";
    case "mail_rule":
      return "mail_rule";
    case "trigger":
    case "offline":
    case "delivery":
      return "schedule";
    case "turn":
    case "event":
    case "message":
    case "held_post":
    case "ask":
    case "connection_ask":
    case "profile_change":
      return "reply";
  }
};

const entryAbout = (entry: AvalonWhyEntry, mailbox: string | undefined) => {
  const agent = entry.agentName ?? "an agent";
  switch (entry.kind) {
    case "push":
      return `A notification to ${entry.personName ?? "someone"}${entry.platform === null ? "" : ` (${entry.platform})`}`;
    case "mail_rule":
      return `A mail rule of ${agent}${mailbox === undefined ? "" : ` on ${mailbox}`}`;
    case "message":
      return `A message from ${entry.personName ?? "someone"}`;
    case "trigger":
    case "offline":
      return `${entry.subject === null ? "Scheduled work" : entry.subject.replaceAll("_", " ")} of ${agent}`;
    default:
      return entry.personName === null
        ? `${agent}'s work`
        : `${agent}'s work for ${entry.personName}`;
  }
};

/**
 * "Why didn't that happen?" for an agent: what was skipped, held, refused or failed, newest
 * first. Owner level reads the company's reasons in a turn only
 * they read; anyone else, alone in their own chat, reads their own mailboxes and notifications.
 * No mail text, sender address or subject is returned, so the read takes in nothing from outside.
 */
export const readWhy = Effect.fn("AvalonWhy.readForTurn")(function* (
  turn: Effect.Success<ReturnType<typeof resolveLead>>,
  input: typeof WhyReadInput.Type,
) {
  const asker = yield* secretAsker(turn);
  if (asker === undefined)
    return yield* new AvalonChatError({ reason: "not_allowed", message: WHY_READ_SHARED });
  const company = asker.ownerLevel && (yield* effectiveAudience(turn)) === "owner_only";
  if (!company && input.kind !== undefined && !OWN_KINDS.has(input.kind))
    return yield* new AvalonChatError({ reason: "not_allowed", message: WHY_READ_MEMBER });
  // The company's reasons name banks, bills and teammates' mailboxes: what this turn then writes
  // down stays the owner's, as after `avalon_computer`.
  if (company) yield* sensitiveShown(turn);
  return yield* whyFacts(turn.orgId, company ? null : asker.personId, input);
});

/** `own` null reads the company's reasons; a person reads only their own. */
export const whyFacts = Effect.fn("AvalonWhy.facts")(function* (
  orgId: Effect.Success<ReturnType<typeof resolveLead>>["orgId"],
  own: AvalonPersonId | null,
  input: typeof WhyReadInput.Type,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const hours = input.hours ?? 24;
  const since = now - hours * HOUR_MS;
  const wants = (kind: Kind) =>
    (input.kind === undefined || input.kind === kind) && (own === null || OWN_KINDS.has(kind));
  const facts: Array<Fact> = [];
  const named = new Set<Fact>();
  let more = false;
  const needle = input.about?.trim().toLowerCase();
  const take = needle === undefined || needle === "" ? WHY_READ_CAP : WHY_SEARCH_CAP;

  // A person's own mailbox shows its address only to that person.
  const mailboxName = (row: {
    label: string;
    account: string | null;
    personId: string | null;
    personName: string | null;
  }) =>
    row.personId === null || row.personId === own
      ? (row.account ?? row.label)
      : `${row.personName ?? "a teammate"}'s own mailbox`;

  if (wants("connection")) {
    const rows = yield* sql<{
      label: string;
      account: string | null;
      personId: string | null;
      personName: string | null;
      state: string;
      paused: number;
      at: number;
    }>`SELECT c.label, c.account_label AS account, c.person_id AS "personId",
        p.display_name AS "personName", c.state, c.paused_at IS NOT NULL AS paused, c.updated_at AS at
      FROM avalon_connections c LEFT JOIN avalon_people p ON p.org_id = c.org_id AND p.person_id = c.person_id
      WHERE c.org_id = ${orgId} AND c.removed_at IS NULL
        AND (c.state <> 'active' OR c.paused_at IS NOT NULL)
        ${own === null ? sql`` : sql`AND c.person_id = ${own}`}
      ORDER BY c.updated_at DESC, c.connection_id LIMIT ${take + 1}`;
    more ||= rows.length > take;
    for (const row of rows.slice(0, take)) {
      const state = row.state === "needs_sign_in" ? row.state : row.paused ? "paused" : row.state;
      if (
        state !== "needs_sign_in" &&
        state !== "error" &&
        state !== "needs_review" &&
        state !== "paused"
      )
        continue;
      facts.push({
        at: isoAt(row.at),
        kind: "connection",
        about: mailboxName(row),
        why: CONNECTION_WORDS[state],
        fix:
          state === "needs_sign_in"
            ? row.personId === null
              ? SIGN_IN_COMPANY
              : row.personId === own
                ? SIGN_IN_OWN
                : `Only ${row.personName ?? "that person"} can sign in again, in their own Settings.`
            : state === "error"
              ? null
              : CONNECTION_FIX[state],
      });
    }
  }

  // Mail that becomes a Space's records, a bank's alerts among them. A rule on a person's own
  // mailbox is unknown to everyone else, owners too, so only the company's are read.
  if (wants("bank_alert")) {
    const from = needle === undefined || needle === "" ? null : needle;
    const rows = yield* sql<{
      at: number;
      state: "waiting" | "held" | "skipped" | "paused";
      why: string | null;
      kind: string;
      named: number;
      mailbox: string | null;
    }>`SELECT * FROM (
        SELECT COALESCE(i.done_at, i.received_at) AS at, i.state, i.why, i.item_id AS id,
          json_extract(f.plan_json, '$.kind') AS kind, COALESCE(c.account_label, c.label) AS mailbox,
          instr(lower(f.address), ${from ?? ""}) > 0 AS named
        FROM avalon_engine_feed_items i JOIN avalon_engine_feeds f USING (org_id, feed_id)
        LEFT JOIN avalon_connections c ON c.org_id = i.org_id AND c.connection_id = i.connection_id
          AND c.person_id IS NULL
        WHERE i.org_id = ${orgId} AND f.person_id IS NULL AND f.state <> 'removed'
          AND i.state <> 'made'
        UNION ALL
        SELECT f.updated_at, f.state, NULL, f.feed_id, json_extract(f.plan_json, '$.kind'), NULL,
          instr(lower(f.address), ${from ?? ""}) > 0
        FROM avalon_engine_feeds f
        WHERE f.org_id = ${orgId} AND f.person_id IS NULL AND f.state = 'paused')
      WHERE at >= ${since} OR state = 'paused' OR state = 'waiting'
      ORDER BY at DESC, id DESC LIMIT ${take + 1}`;
    more ||= rows.length > take;
    for (const row of rows.slice(0, take)) {
      const made = row.kind.replaceAll("_", " ");
      const fact: Fact = {
        at: isoAt(row.at),
        kind: "bank_alert",
        about:
          row.state === "paused"
            ? `The mail rule for ${made}`
            : `A mail for ${made}${row.mailbox === null ? "" : ` on ${row.mailbox}`}`,
        why:
          row.state === "paused"
            ? "The rule is stopped, so its mail doesn't become records."
            : plainMailReason(row.state, row.why),
        fix: row.state === "waiting" ? null : MAIL_RULES,
      };
      facts.push(fact);
      // Found by its sender's address too, which is not said: it is from outside.
      if (from !== null && row.named === 1) named.add(fact);
    }
  }

  if (wants("bill_mail")) {
    const rows = yield* sql<{
      at: number;
      reason: string | null;
      label: string;
      account: string | null;
    }>`
      SELECT b.done_at AS at, b.reason, c.label, c.account_label AS account
      FROM avalon_bill_mail b JOIN avalon_connections c ON c.org_id = b.org_id AND c.connection_id = b.connection_id
      WHERE b.org_id = ${orgId} AND b.state = 'skipped' AND b.done_at >= ${since} AND c.person_id IS NULL
      ORDER BY b.done_at DESC, b.message_id DESC LIMIT ${take + 1}`;
    more ||= rows.length > take;
    for (const row of rows.slice(0, take))
      facts.push({
        at: isoAt(row.at),
        kind: "bill_mail",
        about: `A bill mail on ${row.account ?? row.label}`,
        why: (row.reason === null ? undefined : BILL_WORDS[row.reason]) ?? whyOf("unknown"),
        fix: null,
      });
  }

  if (wants("tool_refusal")) {
    const rows = yield* sql<{
      at: number;
      rule: string;
      attempted: string;
      agentName: string | null;
      personName: string | null;
    }>`SELECT h.at, h.rule, h.attempted, a.display_name AS "agentName", p.display_name AS "personName"
      FROM avalon_gate_hits h
      LEFT JOIN avalon_agents a ON a.org_id = h.org_id AND a.agent_id = h.agent_id
      LEFT JOIN avalon_people p ON p.org_id = h.org_id AND p.person_id = h.person_id
      WHERE h.org_id = ${orgId} AND h.at >= ${since}
      ORDER BY h.at DESC, h.rowid DESC LIMIT ${take + 1}`;
    more ||= rows.length > take;
    for (const row of rows.slice(0, take)) {
      const rule = Object.hasOwn(AVALON_BLOCK_RULES, row.rule)
        ? AVALON_BLOCK_RULES[row.rule]
        : undefined;
      facts.push({
        at: isoAt(row.at),
        kind: "tool_refusal",
        about: `${row.agentName ?? "An agent"} tried ${row.attempted}${row.personName === null ? "" : ` for ${row.personName}`}`,
        why: rule === undefined ? whyOf("unknown") : `${rule.name}: ${rule.stops}`,
        fix: null,
      });
    }
  }

  const why = yield* Effect.serviceOption(AvalonWhy);
  if (Option.isSome(why)) {
    const feeds: Array<ReturnType<AvalonWhy["Service"]["push"]>> = [];
    if (wants("push"))
      feeds.push(why.value.push(own === null ? { orgId } : { orgId, personId: own }));
    if (own === null && (wants("reply") || wants("schedule") || wants("mail_rule"))) {
      if (wants("reply")) feeds.push(why.value.turns({ orgId }), why.value.held({ orgId }));
      if (wants("schedule") || wants("mail_rule")) feeds.push(why.value.triggers({ orgId }));
    }
    for (const page of yield* Effect.all(feeds, { concurrency: 1 })) {
      const inWindow = page.entries.filter((entry) => DateTime.toEpochMillis(entry.at) >= since);
      more ||= page.next !== null && inWindow.length === page.entries.length;
      for (const entry of inWindow) {
        const kind = feedKind(entry);
        if (kind === null || !wants(kind)) continue;
        // Sent pushes answer "did it ring?", noise unless notifications were asked about.
        if (kind === "push" && input.kind === undefined && entry.pushOutcome === "sent") continue;
        // A turn still working, this one included, is neither skipped nor held.
        if (entry.code === "working") continue;
        let mailbox: string | undefined;
        if (entry.kind === "mail_rule") {
          const [row] = yield* sql<{
            label: string;
            account: string | null;
            personId: string | null;
            personName: string | null;
          }>`SELECT c.label, c.account_label AS account, c.person_id AS "personId", NULL AS "personName"
            FROM avalon_arrivals a JOIN avalon_connections c ON c.org_id = a.org_id AND c.connection_id = a.connection_id
            WHERE a.org_id = ${orgId} AND a.arrival_id = ${entry.id.split(":").at(-1) ?? ""}`;
          mailbox = row === undefined ? undefined : mailboxName(row);
        }
        facts.push({
          at: DateTime.formatIso(entry.at),
          kind,
          about: entryAbout(entry, mailbox),
          why: whyOf(entry.code),
          fix: null,
        });
      }
    }
  }

  const matched = (
    needle === undefined || needle === ""
      ? facts
      : facts.filter((fact) => named.has(fact) || fact.about.toLowerCase().includes(needle))
  ).toSorted((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return {
    facts: matched.slice(0, WHY_READ_CAP),
    more: more || matched.length > WHY_READ_CAP,
    note: hours * HOUR_MS > WEEK_MS ? KEPT_A_WEEK : null,
  };
});
