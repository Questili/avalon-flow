import { AvalonRoleTags } from "@t3tools/contracts/avalonChat";
import {
  type AvalonPeopleUpdateProfileInput,
  AvalonPersonQuietHours,
  AvalonWorkHours,
} from "@t3tools/contracts/avalonPeople";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { wholeDay } from "../triggers/quietHours.ts";

const encodeRoleTags = Schema.encodeEffect(Schema.fromJsonString(AvalonRoleTags));
const encodeWorkHours = Schema.encodeEffect(Schema.fromJsonString(AvalonWorkHours));
const encodeQuietHours = Schema.encodeEffect(Schema.fromJsonString(AvalonPersonQuietHours));

export type ProfileFields = Pick<
  AvalonPeopleUpdateProfileInput,
  | "displayName"
  | "roleTags"
  | "skills"
  | "timeZone"
  | "workHours"
  | "talkStyle"
  | "quietHours"
  | "chatsSettleAfterHours"
  | "chatOpensIn"
  | "awayUntil"
  | "awayFrom"
>;

/** The `avalon_people` assignments for the given profile fields, stamped `profile_updated_at`. */
export const profileSets = Effect.fn("AvalonPeople.profileSets")(function* (
  fields: ProfileFields,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const roleTags =
    fields.roleTags === undefined
      ? undefined
      : yield* encodeRoleTags([...new Set(fields.roleTags)]).pipe(Effect.orDie);
  const workHours =
    fields.workHours === undefined
      ? undefined
      : fields.workHours === null || wholeDay(fields.workHours)
        ? null
        : yield* encodeWorkHours(fields.workHours).pipe(Effect.orDie);
  const quietHours =
    fields.quietHours == null
      ? fields.quietHours
      : yield* encodeQuietHours(fields.quietHours).pipe(Effect.orDie);
  return [
    fields.displayName === undefined ? null : sql`display_name = ${fields.displayName}`,
    roleTags === undefined ? null : sql`role_tags_json = ${roleTags}`,
    fields.skills === undefined ? null : sql`skills = ${fields.skills.trim()}`,
    fields.timeZone === undefined ? null : sql`time_zone = ${fields.timeZone}`,
    workHours === undefined ? null : sql`work_hours_json = ${workHours}`,
    fields.talkStyle === undefined ? null : sql`talk_style = ${fields.talkStyle.trim()}`,
    quietHours === undefined ? null : sql`quiet_hours_json = ${quietHours}`,
    fields.chatsSettleAfterHours === undefined
      ? null
      : sql`chats_settle_after_hours = ${fields.chatsSettleAfterHours}`,
    fields.chatOpensIn === undefined ? null : sql`chat_opens_in = ${fields.chatOpensIn}`,
    ...(fields.awayUntil === undefined
      ? []
      : [
          sql`away_until = ${fields.awayUntil}`,
          sql`away_from = ${fields.awayUntil === null ? null : (fields.awayFrom ?? null)}`,
        ]),
    sql`profile_updated_at = ${now}`,
  ].filter((part) => part !== null);
});
