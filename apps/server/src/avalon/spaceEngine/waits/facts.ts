import { AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { AvalonRecordId } from "@t3tools/contracts/avalonWork";
import * as DateTime from "effect/DateTime";

import { HOUR_MS } from "../../durations.ts";
import type { SensedFact } from "../../pulse/senses/shared.ts";
import { fieldDateAt, startOfDay } from "../../work/recordRows.ts";
import type { SpaceWaitItem } from "./query.ts";

const PREFIX = "space_wait:";
/** Names one record's wait, whatever its date: `space_wait:tasks:tasks:4:waits`. */
export const waitKey = (item: Pick<SpaceWaitItem, "space" | "id" | "wait">) =>
  `${PREFIX}${item.space}:${item.id}:${item.wait}`;
export const isWaitFact = (key: string) => key.startsWith(PREFIX);
/** Whose wait it is: one record's waits all share this. Any other fact's key is its own. */
export const recordOfWait = (key: string) =>
  isWaitFact(key) ? key.split(":").slice(0, 4).join(":") : key;
/** A wait fact's key without the date it was made for. */
export const waitOfFact = (key: string) => key.replace(/:(?:before|soon|due|asked)=.*$/, "");

/**
 * What someone is told about a wait, as a pulse fact. Its key holds the date and which side of it
 * today is, so `avalon_pulse_told` says once each that it is due tomorrow, due today and late, and
 * says it again when the date moves. A question is told once for its day. Reminders, morning pages
 * and check-ins all tell these.
 */
export const waitFact = (
  item: SpaceWaitItem,
  at: number,
  zone: string,
  consequence: string,
): SensedFact => {
  const key = waitKey(item);
  const day = item.by?.slice(0, 10) ?? "";
  // A day is late once it is over; a time, once it has passed.
  const dueAt =
    item.by === null
      ? at
      : item.by.length === 10
        ? startOfDay(item.by, zone)
        : (item.elsewhere?.at ?? fieldDateAt(item.by, zone).at);
  const hours = Math.max(1, Math.floor((at - dueAt) / HOUR_MS));
  return {
    sense: item.state === "open" || item.state === "undated" ? "entry_check" : "entry_late",
    family: "work",
    key:
      item.state === "late"
        ? `${key}:due=${item.by}`
        : item.state === "today"
          ? `${key}:soon=${day}`
          : item.state === "coming"
            ? `${key}:before=${day}`
            : item.asked !== undefined
              ? `${key}:asked=${item.asked}`
              : key,
    subject: {
      kind: "record",
      key: item.id,
      title: item.title,
      recordId: AvalonRecordId.make(item.id),
    },
    scope: {},
    since: DateTime.makeUnsafe(Math.min(dueAt, at)),
    ...(item.state === "late" || item.state === "today"
      ? {
          measure: {
            value: item.state === "late" ? hours : 0,
            unit: "hours",
            threshold: 24,
            from: { _tag: "default" },
          },
        }
      : {}),
    consequence,
    actor:
      item.holders.length === 1
        ? { _tag: "person", personId: AvalonPersonId.make(item.holders[0]!) }
        : { _tag: "people", personIds: item.holders.map((id) => AvalonPersonId.make(id)) },
    sensitive: false,
    wake: "brief",
  };
};
