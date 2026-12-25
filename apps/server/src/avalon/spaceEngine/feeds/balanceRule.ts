import type { AvalonEngineFeedPlan, AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { DAY_MS } from "../../durations.ts";
import { shortHash } from "../../shortHash.ts";
import { fold } from "../../work/nameMatch.ts";
import type { CKind } from "../lang.ts";
import { amountsIn, figureOf } from "./amounts.ts";
import type { FeedMail } from "./readMail.ts";

/**
 * Whoever pays writes the remark, so no mail proves its own balance. One beside a payment counts when
 * no third amount is printed, three mails or more of two payers word it alike, and none of that format
 * leaves it out; and once a feed is on, only in a wording an owner was shown. Payers teach it none.
 */

/** Mails a format is known by, this one included. */
const KNOWN_BY = 3;
/** How long a mail tells what its sender's format is: a bank changes its words now and then. */
const TELLS_MS = 180 * DAY_MS;

/** What is kept of a mail to know its format again: marks of its words, never the words. */
const Shape = Schema.Struct({
  format: Schema.String,
  /** The words around the payment and after the balance, which another layout has otherwise. */
  frame: Schema.String,
  /** What stands before each amount. */
  leads: Schema.Array(Schema.String),
  /** What stands before the only other amount, when there is one and no more. */
  lead: Schema.NullOr(Schema.String),
  /** That amount. */
  other: Schema.NullOr(Schema.String),
  /** The names read from it, by field. */
  names: Schema.Record(Schema.String, Schema.String),
});
type Shape = typeof Shape.Type;
const ShapeJson = Schema.fromJsonString(Shape);
const encodeShape = Schema.encodeSync(ShapeJson);
const decodeShape = Schema.decodeUnknownOption(ShapeJson);

type Read = {
  readonly kind: CKind;
  /** The field that holds the balance. */
  readonly lone: string;
  readonly mail: Pick<FeedMail, "subject" | "text">;
  /** What was read of the mail, as it is printed there. */
  readonly values: Readonly<Record<string, string>>;
};
const mark = (words: string) => shortHash(fold(words), 16);

export const shapeOf = ({ kind, lone, mail, values }: Read): Shape => {
  const read = (type: string) =>
    Object.values(kind.fields).flatMap(({ name, ty }) =>
      ty.t === type && name !== lone && values[name] ? [[name, values[name]] as const] : [],
    );
  const paid = new Set(read("money").map(([, value]) => figureOf(value)));
  const amounts = amountsIn(mail.text, mail.subject);
  const others = amounts.filter(({ figure }) => !paid.has(figure));
  const leadsOf = (some: typeof amounts) => [
    ...new Set(some.map(({ lead }) => (lead === undefined ? "" : mark(lead)))),
  ];
  const [other, ...more] = new Set(others.map(({ figure }) => figure));
  const [lead = "", ...leads] = leadsOf(others);
  const isPair =
    paid.size === 1 &&
    amounts.length > others.length &&
    more.length === 0 &&
    leads.length === 0 &&
    lead !== "" &&
    // Words that stand before the payment are in every mail, so they tell of nothing else.
    !leadsOf(amounts.filter(({ figure }) => paid.has(figure))).includes(lead);
  return {
    // What is said of a payment in can be left out of one sent, under the same subject.
    format: mark(
      [
        ...mail.subject.split(/\s+/u).filter((word) => !/\d/u.test(word)),
        ...read("choice").map(([name, value]) => `${name}:${value}`),
      ].join(" "),
    ),
    frame: mark(
      [amounts.find(({ figure }) => paid.has(figure)), others[0]]
        .map((one, at) => `${at === 0 ? (one?.lead ?? "") : ""}|${one?.tail ?? ""}`)
        .join("|"),
    ),
    leads: leadsOf(amounts),
    lead: isPair ? lead : null,
    other: isPair ? (other ?? null) : null,
    // A number is new with every mail, so it tells no payer from another.
    names: Object.fromEntries(
      read("text").flatMap(([name, value]) => (/\d/u.test(value) ? [] : [[name, mark(value)]])),
    ),
  };
};

/** Two payers: every name read from both is another. */
const areTwo = (a: Shape, b: Shape) => {
  const both = Object.keys(a.names).filter((name) => b.names[name] !== undefined);
  return both.length > 0 && both.every((name) => a.names[name] !== b.names[name]);
};

/** Names how a mail words its payment and balance. */
export const wordingOf = ({ format, frame, lead }: Shape) =>
  lead === null ? null : `${format}.${frame}.${lead}`;

/** Whether this mail's balance is the bank's own, by what its sender's other mails look like. */
export const isBanksOwn = (one: Shape, balance: string, others: ReadonlyArray<Shape>) => {
  const { lead } = one;
  if (lead === null || figureOf(balance) !== one.other) return false;
  const alike = others.filter(({ format }) => format === one.format);
  if (!alike.every(({ leads }) => leads.includes(lead))) return false;
  const known = [one, ...alike.filter((other) => wordingOf(other) === wordingOf(one))];
  return known.length >= KNOWN_BY && known.some((a) => known.some((b) => areTwo(a, b)));
};

export const ensureShapes = Effect.fn("SpaceFeeds.ensureShapes")(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_mail_shapes (
    org_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    address TEXT NOT NULL,
    mail TEXT NOT NULL,
    shape_json TEXT NOT NULL,
    received_at INTEGER NOT NULL,
    PRIMARY KEY (org_id, kind, address, mail)
  ) STRICT, WITHOUT ROWID`;
});

type Sent = {
  readonly orgId: AvalonOrgId;
  readonly plan: Pick<AvalonEngineFeedPlan, "kind" | "address">;
  /** Names the mail wherever it was received. */
  readonly mail: string;
};
export const noteShape = Effect.fn("SpaceFeeds.noteShape")(function* (
  { orgId, plan, mail }: Sent,
  receivedAt: number,
  shape: Shape,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_engine_mail_shapes (org_id, kind, address, mail, shape_json,
      received_at)
    VALUES (${orgId}, ${plan.kind}, ${plan.address}, ${shortHash(mail, 24)}, ${encodeShape(shape)},
      ${receivedAt})
    ON CONFLICT DO UPDATE SET shape_json = excluded.shape_json`;
  yield* sql`DELETE FROM avalon_engine_mail_shapes WHERE org_id = ${orgId} AND kind = ${plan.kind}
    AND address = ${plan.address} AND received_at < ${receivedAt - 2 * TELLS_MS}`;
});
export const shapesBeside = Effect.fn("SpaceFeeds.shapesBeside")(function* (
  { orgId, plan, mail }: Sent,
  receivedAt: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ json: string }>`SELECT shape_json AS json FROM avalon_engine_mail_shapes
    WHERE org_id = ${orgId} AND kind = ${plan.kind} AND address = ${plan.address}
      AND mail <> ${shortHash(mail, 24)} AND received_at >= ${receivedAt - TELLS_MS}`;
  return rows.flatMap(({ json }) => Option.toArray(decodeShape(json)));
});
/** The wordings believed among this sender's newest mails, which is what an owner was just shown. */
export const wordingsShown = Effect.fn("SpaceFeeds.wordingsShown")(function* (
  { orgId, plan }: Pick<Sent, "orgId" | "plan">,
  most: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ json: string }>`SELECT shape_json AS json FROM avalon_engine_mail_shapes
    WHERE org_id = ${orgId} AND kind = ${plan.kind} AND address = ${plan.address}
    ORDER BY received_at DESC, mail`;
  const shapes = rows.flatMap(({ json }) => Option.toArray(decodeShape(json)));
  return [
    ...new Set(
      shapes.slice(0, most).flatMap((one) => {
        const wording = wordingOf(one);
        const others = shapes.filter((other) => other !== one);
        return wording !== null && one.other !== null && isBanksOwn(one, one.other, others)
          ? [wording]
          : [];
      }),
    ),
  ];
});
