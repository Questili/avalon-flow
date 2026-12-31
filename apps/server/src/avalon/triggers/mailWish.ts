import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AvalonWorkHours } from "@t3tools/contracts/avalonPeople";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { MAIL_PRESETS } from "../connections/mailProviders.ts";
import { everyText } from "../dayText.ts";
import { wholeDay, workingAt } from "./quietHours.ts";

/**
 * What a person asked to hear about from their own mailbox (`avalon_schedules.own_mail_json`): a
 * private schedule that new mail starts, not a time. Its title and words are kept here alone; the
 * native task, which T3's own screens list, holds neither. A small model reads new mail by the
 * words each hour (`arrivals/ownMailWatch.ts`), and only mail that fits wakes the agent.
 */
const MailWish = Schema.Struct({
  title: Schema.String,
  words: Schema.String,
  /** The days and hours they said, on their own clock; mail from outside them waits. */
  when: Schema.optionalKey(AvalonWorkHours),
  /**
   * Where each mailbox was read to, by connection. One not here starts at the next check, from
   * then on: a new wish, one switched back on, a mailbox connected since. `since` is that start.
   */
  read: Schema.Record(
    Schema.String,
    Schema.Struct({ position: Schema.String, at: Schema.Number, since: Schema.Number }),
  ),
  /**
   * Mailboxes that couldn't be checked, by connection, until a check works again: since when, how
   * many tries in a row, and when their person was told.
   */
  failing: Schema.optionalKey(
    Schema.Record(
      Schema.String,
      Schema.Struct({
        since: Schema.Number,
        tries: Schema.Number,
        /** Why the last try failed, where it is known. */
        why: Schema.optionalKey(Schema.Literals(["no model", "model", "mailbox"])),
        told: Schema.optionalKey(Schema.Number),
      }),
    ),
  ),
});
export type MailWish = typeof MailWish.Type;
/** In place of a time in `SaveInput.every`. */
export type OnMail = Pick<MailWish, "when"> & { readonly onMail: true };

const MailWishJson = Schema.fromJsonString(MailWish);
const decode = Schema.decodeUnknownOption(MailWishJson);
export const encodeWish = Schema.encodeEffect(MailWishJson);

export const wishOf = (row: { readonly ownMail: string | null }): MailWish | undefined =>
  row.ownMail === null ? undefined : Option.getOrUndefined(decode(row.ownMail));

/** Whether they want to hear now, by the days and hours they said. */
export const wantedAt = ({ when }: Pick<MailWish, "when">, zone: string, now: number) =>
  when === undefined || workingAt(when, zone, now);

/** "Monday and Friday, 09:00 to 17:00": the days and hours they said, as a card says them. */
export const wantedText = (when: AvalonWorkHours) =>
  [
    ...(when.days.length === 7 ? [] : [everyText(when.days, "").split(" at ")[0]!.slice(6)]),
    ...(wholeDay({ ...when, days: [0, 1, 2, 3, 4, 5, 6] }) ? [] : [`${when.start} to ${when.end}`]),
  ].join(", ") || "any day";

const anew = (sql: SqlClient.SqlClient) =>
  sql`json_remove(json_set(own_mail_json, '$.read', json('{}')), '$.failing')`;
/** Columns that make a wish start anew from now, and take its place in the mailbox at once. */
export const wishAfresh = (sql: SqlClient.SqlClient, now: number) =>
  sql`own_mail_json = ${anew(sql)},
    run_now_at = CASE WHEN own_mail_json IS NULL THEN run_now_at ELSE ${now} END`;

/**
 * A wish ends with the last of its person's own mailboxes, or when they leave. One switched off
 * on T3's own page, which knows no wish, loses its place, so it too starts anew when back on.
 */
export const tendWishes = Effect.fn("AvalonMailWish.tend")(function* (
  orgId: AvalonOrgId,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE avalon_schedules AS s SET deleted_at = ${now}, updated_at = ${now},
      run_now_at = NULL
    WHERE s.org_id = ${orgId} AND s.own_mail_json IS NOT NULL AND s.deleted_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM avalon_connections c
        JOIN avalon_people p ON p.org_id = c.org_id AND p.person_id = c.person_id
          AND p.removed_at IS NULL
        WHERE c.org_id = s.org_id AND c.person_id = s.said_by AND c.removed_at IS NULL
          AND c.preset IN ${sql.in(MAIL_PRESETS)})`;
  yield* sql`UPDATE avalon_schedules AS s
    SET own_mail_json = ${anew(sql)}
    WHERE s.org_id = ${orgId} AND s.own_mail_json IS NOT NULL
      AND (json_extract(s.own_mail_json, '$.read') <> '{}'
        OR json_extract(s.own_mail_json, '$.failing') IS NOT NULL)
      AND EXISTS (SELECT 1 FROM scheduled_tasks n WHERE n.task_id = s.task_id AND n.enabled = 0)`;
});
