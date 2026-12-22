import * as Schema from "effect/Schema";
import { TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ScheduledTaskUpsertSchedule } from "./scheduledTask.ts";

// The upstream description sits on the decoded side, which tool lists never show.
export const TimeOfDay = ScheduledTaskUpsertSchedule.members[1].fields.timeOfDay.pipe(
  Schema.annotateEncoded({ description: "Local time as HH:MM, such as 09:30." }),
);

// The result follows the runtime's ICU data (Node 25 resolves Asia/Kolkata to Asia/Calcutta).
export const canonicalTimeZone = (timeZone: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone }).resolvedOptions().timeZone;

export const TimeZone = TrimmedNonEmptyString.check(
  Schema.makeFilter((timeZone) => {
    try {
      const resolved = canonicalTimeZone(timeZone);
      return !/^[+-]/.test(resolved) || "Expected an IANA time zone.";
    } catch {
      return "Expected an IANA time zone.";
    }
  }),
);
