import { calendarTimeMillis } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { MailEvent } from "./MailProvider.ts";
import { agendaZone, failure } from "./MailTools.ts";

const DATE_TIME =
  /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):\d\d(?::\d\d(?:\.\d{1,3}0*)?)?(Z|[+-]\d\d:?\d\d)?$/i;

const instant = (text: string, timeZone: string | null) => {
  const match = DATE_TIME.exec(text);
  if (!match) return null;
  const offset = match[1];
  // Parse the wall fields as UTC first. Parsing a bare string uses the host's own zone.
  const millis = calendarTimeMillis(offset ? text : text + "Z");
  if (!Number.isFinite(millis)) return null;
  if (!timeZone) return offset ? { text, millis } : null;
  const local = DateTime.makeZoned(millis, {
    timeZone,
    adjustForTimeZone: !offset,
    disambiguation: "reject",
  });
  if (Option.isNone(local)) {
    // Identify the transition for the question, never use a fallback as the event time.
    const earlier = DateTime.makeZonedUnsafe(millis, {
      timeZone,
      adjustForTimeZone: true,
      disambiguation: "earlier",
    });
    const repeated = DateTime.toEpochMillis(earlier) + DateTime.zonedOffset(earlier) === millis;
    const question = repeated
      ? "occurs twice. Do you mean the first or the second time?"
      : "does not exist. What time should I use instead?";
    return { question: `${text} in ${timeZone} ${question}` };
  }
  // UTC names an absolute instant. A nonzero local offset and named zone must agree.
  if (offset) {
    if (
      !/^(?:Z|[+-]00:?00)$/i.test(offset) &&
      DateTime.zonedOffsetIso(local.value).replace(":", "") !== offset.replace(":", "")
    )
      return null;
    return { text, millis };
  }
  return {
    text: DateTime.formatIsoOffset(local.value),
    millis: DateTime.toEpochMillis(local.value),
  };
};

/** Fix both instants before approval. Offset-bearing values stay fixed on replay. */
export const calendarTimes = Effect.fn("KinSending.calendarTimes")(function* (
  event: Pick<MailEvent, "start" | "end"> & { readonly timeZone: unknown },
) {
  const timeZone = typeof event.timeZone === "string" ? event.timeZone.trim() : null;
  if (event.timeZone != null && (!timeZone || /^[+-]/.test(timeZone) || !agendaZone(timeZone)))
    return yield* failure("protocol", "Give a valid named time zone for the event.");
  const start = instant(event.start, timeZone);
  const end = instant(event.end, timeZone);
  if (!start || !end)
    return yield* failure(
      "protocol",
      "Ask the person in one line to confirm the event times and time zone. Wait for their reply before retrying with a matching UTC offset.",
    );
  if (start.question !== undefined || end.question !== undefined)
    return yield* failure(
      "protocol",
      `Ask the person in one line and wait for their reply: ${start.question ?? end.question}`,
    );
  if (end.millis <= start.millis) return yield* failure("protocol", "end is after start.");
  return { start: start.text, end: end.text, timeZone };
});
