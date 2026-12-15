import {
  KIN_CHOICE_CARD_TTL_MS,
  KinChatError,
  type KinOrgId,
  type KinPersonId,
  formatKinWhen,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { shortHash } from "../shortHash.ts";
import { holds } from "../people/KinHandovers.ts";
import { accessSql, isOwnerHimself, ownerLevel } from "../people/KinAccess.ts";
import { textLocale } from "../work/companyProfile.ts";
import { RecommendChange } from "../widgets/cardPlans.ts";
import { ownerZone } from "../work/recordRows.ts";
import { DAILY_LIMIT, type RuleContext } from "./rules.ts";

/*
 * The stored side of recommendations (`kin_recommendations`): what Kin asked and offered, what
 * the owner answered, and whether a rule stays quiet until its facts change. Never the chat.
 */

type Row = {
  readonly recId: string;
  readonly rule: string;
  readonly subject: string;
  readonly widgetId: string;
  readonly changeJson: string;
  readonly noticed: string;
  readonly state: "open" | "done" | "declined" | "stale";
  readonly postedAt: number;
  readonly endedAt: number | null;
  readonly decidedAt: number | null;
  readonly quietUntil: number | null;
};
export type StoredRow = Omit<Row, "changeJson"> & {
  /** What Do it changes; undefined only on a row this build can't read. */
  readonly change: RecommendChange | undefined;
};

const ChangeJson = Schema.fromJsonString(RecommendChange);
const decodeChange = Schema.decodeUnknownOption(ChangeJson);
export const encodeChange = Schema.encodeEffect(ChangeJson);

const columns = `r.rec_id AS "recId", r.rule, r.subject, r.widget_id AS "widgetId",
  r.change_json AS "changeJson", r.noticed, r.state, r.posted_at AS "postedAt",
  r.ended_at AS "endedAt", r.decided_at AS "decidedAt", r.quiet_until AS "quietUntil"`;

export const storedRows = Effect.fn("KinRecommendLedger.rows")(function* (
  orgId: KinOrgId,
  where: { readonly recId?: string; readonly rule?: string; readonly subject?: string },
  limit: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<Row>`SELECT ${sql.literal(columns)} FROM kin_recommendations r
    WHERE r.org_id = ${orgId}
      ${where.recId === undefined ? sql`` : sql`AND r.rec_id = ${where.recId}`}
      ${where.rule === undefined ? sql`` : sql`AND r.rule = ${where.rule}`}
      ${where.subject === undefined ? sql`` : sql`AND r.subject = ${where.subject}`}
    ORDER BY r.posted_at DESC, r.rowid DESC LIMIT ${limit}`;
  return rows.map(({ changeJson, ...row }): StoredRow => ({
    ...row,
    change: Option.getOrUndefined(decodeChange(changeJson)),
  }));
});

/**
 * When an open row's card stopped taking taps unanswered: its chat cleared, or its time limit
 * (the card is never redrawn, so it ran from posting). Undefined while it still waits.
 */
export const ranOutAt = (row: Pick<StoredRow, "state" | "postedAt" | "endedAt">, at: number) => {
  if (row.state !== "open") return undefined;
  const expires = row.postedAt + KIN_CHOICE_CARD_TTL_MS;
  if (row.endedAt !== null) return Math.min(row.endedAt, expires);
  return expires <= at ? expires : undefined;
};

/** Stable domain-fact hash: excludes volatile timestamps so unchanged facts stay quiet. */
export const factFingerprint = (change: RecommendChange): string => {
  switch (change.kind) {
    case "daily_limit":
      return shortHash(
        `daily_limit\0${change.fromLeadUnits}\0${change.fromWorkerUnits}\0${change.toLeadUnits}\0${change.toWorkerUnits}`,
        32,
      );
    case "connection_resume":
      return shortHash(`connection_resume\0${change.connectionId}\0${change.pausedAt}`, 32);
    case "agent_resume":
      return shortHash(`agent_resume\0${change.agentId}\0${change.pausedAt}`, 32);
    case "bank_ending":
      return shortHash(`bank_ending\0${change.address}\0${change.ending}`, 32);
    case "bank_sender":
      return shortHash(
        `bank_sender\0${change.address}\0${change.bankName}\0${[...change.accounts].toSorted().join(",")}\0${change.siblingAddress ?? ""}`,
        32,
      );
    case "lead_access":
      return shortHash(`lead_access\0${change.personId}\0${change.agentId}`, 32);
  }
};

/**
 * Whether a settled or ran-out row is currently silenced for its facts: declined or unanswered
 * rows stay quiet until facts change or the owner taps Ask again (which sets `quiet_until = at`).
 */
export const isQuieted = (row: StoredRow, at: number): boolean => {
  if (row.state === "open") {
    if (ranOutAt(row, at) === undefined) return false;
    return row.quietUntil === null || row.quietUntil > at;
  }
  if (row.state === "declined") return row.quietUntil === null || row.quietUntil > at;
  return false;
};

/**
 * Whether `row` (the latest for this rule and subject) silences a candidate with `change` at `at`.
 * An open card always holds it; a quieted row holds only while its stable domain facts match.
 */
export const quietForCandidate = (
  row: StoredRow | undefined,
  change: RecommendChange,
  at: number,
): boolean => {
  if (row === undefined) return false;
  if (row.state === "open" && ranOutAt(row, at) === undefined) return true;
  if (!isQuieted(row, at)) return false;
  if (row.change === undefined) return true;
  return factFingerprint(row.change) === factFingerprint(change);
};

const currentOwner = Effect.fn("KinRecommendLedger.currentOwner")(function* (orgId: KinOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ personId: string }>`SELECT p.person_id AS "personId" FROM kin_people p
    WHERE p.org_id = ${orgId} AND p.removed_at IS NULL AND ${sql.literal(accessSql("p"))} = 'owner'
    ORDER BY p.access = 'owner' DESC, p.person_id LIMIT 1`;
  return row;
});

/** The company's suggestions are delivered to the org owner's lead. */
export const isOwner = Effect.fn("KinRecommendLedger.isOwner")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
) {
  const owner = yield* currentOwner(orgId);
  return owner !== undefined && isOwnerHimself(owner, personId);
});

export const requireRecommendationAccess = Effect.fn(
  "KinRecommendLedger.requireRecommendationAccess",
)(function* (orgId: KinOrgId, personId: KinPersonId, rule?: string) {
  if (yield* ownerLevel(orgId, personId)) return {};
  // Other suggestions cover bank alerts, agent access and connections.
  if ((rule === undefined || rule === DAILY_LIMIT) && (yield* holds(orgId, personId, "company")))
    return { rule: DAILY_LIMIT };
  return yield* new KinChatError({
    reason: "not_allowed",
    message: "Only the owner or a co-owner can answer this.",
  });
});

export const ruleContext = Effect.fn("KinRecommendLedger.context")(function* (
  orgId: KinOrgId,
  ownerId: KinPersonId,
  at: number,
) {
  return {
    orgId,
    at,
    ownerId,
    zone: yield* ownerZone(orgId),
    locale: yield* textLocale(orgId),
  } satisfies RuleContext;
});

/** "12 Nov", on the owner's clock. */
export const dayOf = (ctx: RuleContext, at: number) =>
  formatKinWhen(at, "date", { zone: ctx.zone, locale: ctx.locale });
