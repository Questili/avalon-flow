import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonEngineFeedPlan } from "@t3tools/contracts/avalonEngineFeeds";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { shortHash } from "../../shortHash.ts";
import {
  dayMeant,
  type MailMeaningReply,
  type MeaningAsk,
  monthsNamed,
  placesOf,
  wholeOf,
} from "./readMeaning.ts";

/**
 * A shop's receipts are one mail with other figures in it. Once a model read two of a shape the same
 * way, the next is read by where those values stood. A shape is all of the mail's words, so one other
 * word anywhere is another shape and goes to the model. Only its hash and the places are kept.
 */

/** What changes from one receipt to the next: links, numbers and days, codes, months, am and pm. */
const CHANGES = /https?:\/\/[^\s<>"')\]]+|[\p{L}\p{N}]+(?:[-_][\p{L}\p{N}]+)*|\s+/gu;
const NUMBER = /^\d+$/u;
type Shape = {
  readonly text: string;
  /** Where each character of `text` stands in the mail, and the mail's end. */
  readonly from: ReadonlyArray<number>;
  /** Places inside something that changes: no value can begin or end there. */
  readonly inside: ReadonlySet<number>;
};
const unitOf = (part: string) => {
  if (/^\s/u.test(part)) return " ";
  if (/^https?:/u.test(part)) return "\u0001";
  if (NUMBER.test(part)) return "\u0002";
  if (/\p{N}/u.test(part)) return "\u0003";
  if (/^[ap]m$/iu.test(part)) return "\u0004";
  return monthsNamed(part.toLowerCase()) === undefined ? undefined : "\u0005";
};
const shapeOf = (mail: string): Shape => {
  let text = "";
  const from: Array<number> = [];
  const inside = new Set<number>();
  let at = 0;
  const copy = (to: number) => {
    for (; at < to; at += 1) {
      from.push(at);
      text += mail[at];
    }
  };
  for (const hit of mail.matchAll(CHANGES)) {
    const unit = unitOf(hit[0]);
    if (unit === undefined) continue;
    copy(hit.index);
    // "1,500.00" and "15.00" are both one number: what joins two figures goes with them.
    const joins = unit === "\u0002" && /\u0002[.,:/'’-]$/u.test(text) && at === hit.index;
    if (joins) {
      text = text.slice(0, -1);
      from.pop();
      inside.add(at - 1);
      inside.add(at);
    } else {
      from.push(at);
      text += unit;
    }
    const end = hit.index + hit[0].length;
    for (let one = at + 1; one < end; one += 1) inside.add(one);
    at = end;
  }
  copy(mail.length);
  from.push(mail.length);
  return { text, from, inside };
};

const Place = Schema.Tuple([Schema.Int, Schema.Int]);
const Read = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("other") }),
  Schema.Struct({
    kind: Schema.Literal("record"),
    fields: Schema.Array(
      Schema.Struct({
        field: Schema.String,
        /** Every place the value was printed in. All have to say the same again. */
        at: Schema.Array(Place),
        /** Of a choice, the one meant: the words that said so are part of the shape. */
        means: Schema.NullOr(Schema.String),
        /** A day to be read again, or the one the mail came. */
        day: Schema.optionalKey(Schema.Literals(["printed", "came"])),
      }),
    ),
  }),
]);
type Read = typeof Read.Type;
const ReadJson = Schema.fromJsonString(Read);
const encodeRead = Schema.encodeSync(ReadJson);
const decodeRead = Schema.decodeUnknownOption(ReadJson);

/** Past this it is no receipt. */
const LONGEST = 20_000;
/** How many a model has to have read the same way first. */
const SURE = 2;
const figureOf = (kind: MeaningAsk["fields"][number]["kind"] | undefined) =>
  kind === "money" || kind === "number"
    ? "amount"
    : kind === "date" || kind === "datetime"
      ? "day"
      : undefined;

/** The mail as a shape to look up, or undefined for one that is no use to know. */
const shapeIn = (ask: MeaningAsk) => {
  const whole = wholeOf(ask.mail);
  if (whole.length > LONGEST) return undefined;
  // When it came stands last, and is no part of what the mail says.
  const shape = shapeOf(whole.slice(0, whole.length - ask.mail.received.length));
  // Asked for other fields, or read as another record, the same mail has another answer.
  const asked = ask.fields.map(({ name, kind, choices, need }) => [
    name,
    kind,
    need,
    choices?.map((one) => one.label),
  ]);
  return {
    whole,
    shape,
    key: shortHash(JSON.stringify([ask.record, asked, shape.text]), 40),
  };
};
type Known = NonNullable<ReturnType<typeof shapeIn>>;

/** Where a model's answer stood, or undefined when it can't be told from this shape alone. */
const placesRead = (
  ask: MeaningAsk,
  { whole, shape }: Known,
  reply: MailMeaningReply,
): Read | undefined => {
  if (reply.kind !== "record") return reply.kind === "other" ? { kind: "other" } : undefined;
  const place = new Map(shape.from.map((raw, at) => [raw, at]));
  const placeOf = (raw: number) => (shape.inside.has(raw) ? undefined : place.get(raw));
  const fields: Array<Extract<Read, { kind: "record" }>["fields"][number]> = [];
  for (const { field, printed, means } of reply.fields) {
    if (printed.trim() === "") continue;
    const kind = ask.fields.find((one) => one.name === field)?.kind;
    if (kind === undefined) continue;
    const figure = figureOf(kind);
    // As the model gave it, not the same word in an address, unless it is written no other way.
    const hits = placesOf(whole, printed, figure);
    const exact = hits.filter((hit) => hit[0] === printed.trim());
    const at = (exact.length > 0 ? exact : hits).flatMap((hit) => {
      const [from, to] = [placeOf(hit.index), placeOf(hit.index + hit[0].length)];
      return from === undefined || to === undefined ? [] : [[from, to] as const];
    });
    if (at.length === 0 && figure === "day" && ask.mail.received.startsWith(printed.trim())) {
      fields.push({ field, at: [], means: null, day: "came" });
      continue;
    }
    if (at.length === 0) return undefined;
    fields.push({
      field,
      at,
      means: figure === "day" ? null : means,
      ...(figure === "day" ? { day: "printed" as const } : {}),
    });
  }
  return { kind: "record", fields };
};

/** The same answer for another mail of the shape, as a model would have given it. */
const readPlaces = (
  { whole, shape }: Known,
  read: Read,
  received: string,
  order: AvalonEngineFeedPlan["dateFormat"],
): MailMeaningReply | undefined => {
  if (read.kind === "other") return { kind: "other" };
  const fields = [];
  for (const { field, at, means, day } of read.fields) {
    if (day === "came") {
      fields.push({ field, printed: received, means: received.slice(0, 10) });
      continue;
    }
    const said = new Set(
      at.map(([from, to]) => whole.slice(shape.from[from], shape.from[to]).trim()),
    );
    const [printed, ...others] = said;
    if (!printed || others.length > 0) return undefined;
    const meant = day === "printed" ? dayMeant(printed, received, order) : means;
    if (meant === undefined) return undefined;
    fields.push({ field, printed, means: meant });
  }
  return { kind: "record", fields };
};

/** What is known of this mail's shape, and what a model made of one more of it. */
export const makeMailShapes = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const known = Effect.fn("SpaceFeeds.knownShape")(function* (
    orgId: AvalonOrgId,
    feedId: string,
    ask: MeaningAsk,
    order: AvalonEngineFeedPlan["dateFormat"],
  ) {
    const mail = shapeIn(ask);
    if (mail === undefined) return undefined;
    const [row] = yield* sql<{ readsJson: string }>`SELECT reads_json AS "readsJson"
      FROM avalon_engine_feed_shapes WHERE org_id = ${orgId} AND feed_id = ${feedId}
        AND shape = ${mail.key} AND seen >= ${SURE}`;
    const read = row === undefined ? undefined : Option.getOrUndefined(decodeRead(row.readsJson));
    return read === undefined ? undefined : readPlaces(mail, read, ask.mail.received, order);
  });
  const learn = Effect.fn("SpaceFeeds.learnShape")(function* (
    orgId: AvalonOrgId,
    feedId: string,
    ask: MeaningAsk,
    reply: MailMeaningReply,
  ) {
    const mail = shapeIn(ask);
    const read = mail === undefined ? undefined : placesRead(ask, mail, reply);
    if (mail === undefined || read === undefined) return;
    // Read another way than last time, it has to be read twice again.
    yield* sql`INSERT INTO avalon_engine_feed_shapes (org_id, feed_id, shape, reads_json, seen)
      VALUES (${orgId}, ${feedId}, ${mail.key}, ${encodeRead(read)}, 1)
      ON CONFLICT DO UPDATE SET reads_json = excluded.reads_json,
        seen = CASE WHEN reads_json = excluded.reads_json THEN seen + 1 ELSE 1 END`;
  });
  return { known, learn };
});
