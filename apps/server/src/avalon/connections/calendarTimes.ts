import { calendarTimeMillis, isCalendarDay } from "@t3tools/contracts/avalonMoney";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { MailEvent } from "./MailProvider.ts";
import { agendaZone, failure } from "./MailTools.ts";

const DATE_TIME =
  /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):\d\d(?::\d\d(?:\.\d{1,3}0*)?)?(Z|[+-]\d\d:?\d\d)?$/i;

const instant = (field: "start" | "end", text: string, timeZone: string | null) => {
  const match = DATE_TIME.exec(text);
  if (!match) {
    if (text[10] === " ") return { problem: `${field} needs a T between the date and time.` };
    if (/\.\d{4}/.test(text))
      return { problem: `${field} must use at most three fractional digits.` };
    return { problem: `${field} must be a valid timestamp in YYYY-MM-DDTHH:mm:ss format.` };
  }
  const offset = match[1];
  // Parse the wall fields as UTC first. Parsing a bare string uses the host's own zone.
  const millis = calendarTimeMillis(offset ? text : text + "Z");
  if (!Number.isFinite(millis))
    return {
      problem: isCalendarDay(text.slice(0, 10))
        ? `${field} has an invalid time or offset.`
        : `${field} is not a real date.`,
    };
  if (!timeZone) return offset ? { text, millis } : { problem: `${field} is missing timeZone.` };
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
    return { repeated, question: `${text} in ${timeZone} ${question}` };
  }
  // UTC names an absolute instant. A nonzero local offset and named zone must agree.
  if (offset) {
    if (
      !/^(?:Z|[+-]00:?00)$/i.test(offset) &&
      DateTime.zonedOffsetIso(local.value).replace(":", "") !== offset.replace(":", "")
    )
      return { problem: `The ${field} offset does not match ${timeZone} on that date.` };
    return { text, millis };
  }
  return {
    text: DateTime.formatIsoOffset(local.value),
    millis: DateTime.toEpochMillis(local.value),
  };
};

/** Fix both instants before approval. Offset-bearing values stay fixed on replay. */
export const calendarTimes = Effect.fn("AvalonSending.calendarTimes")(function* (
  event: Pick<MailEvent, "start" | "end"> & { readonly timeZone: unknown },
  audience: "agent" | "person" = "agent",
) {
  const correct = (problem: string) =>
    failure(
      "protocol",
      audience === "person"
        ? "The event time or time zone is invalid. Ask your agent to set it again."
        : `${problem} Send local wall time with a named timeZone and no offset (YYYY-MM-DDTHH:mm:ss). Ask the person only if the intended time or zone is unclear.`,
    );
  const timeZone =
    typeof event.timeZone === "string" ? event.timeZone.trim() || null : (event.timeZone ?? null);
  if (
    timeZone !== null &&
    (typeof timeZone !== "string" || /^[+-]/.test(timeZone) || !agendaZone(timeZone))
  )
    return yield* correct("timeZone is not a valid named time zone.");
  const start = instant("start", event.start, timeZone);
  const end = instant("end", event.end, timeZone);
  if (start.problem !== undefined) return yield* correct(start.problem);
  if (end.problem !== undefined) return yield* correct(end.problem);
  if (start.question !== undefined || end.question !== undefined)
    return yield* failure(
      "protocol",
      audience === "agent"
        ? `Ask the person in one line and wait for their reply: ${start.question ?? end.question}`
        : (start.repeated ?? end.repeated)
          ? "This time happens twice on that date. Ask your agent to set it again."
          : "The clocks skip this time on that date. Ask your agent to set it again.",
    );
  if (end.millis <= start.millis) return yield* failure("protocol", "end is after start.");
  return { start: start.text, end: end.text, timeZone };
});
