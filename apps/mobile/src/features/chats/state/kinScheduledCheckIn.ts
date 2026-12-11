import type { KinCheckIn, KinScheduledDetail, KinScheduledId } from "@t3tools/contracts";

const NATIVE = "native:";

/** The check-in a Scheduled item stands for: Scheduled lists a check-in as `native:<its id>`. */
export const kinScheduledCheckInId = (id: KinScheduledId): string | null =>
  id.startsWith(NATIVE) ? id.slice(NATIVE.length) : null;

/**
 * Scheduled offers no controls on a check-in: its switch is the check-in's own, as in Settings.
 * For someone who may use that switch, the item offers it here too, so a paused check-in has a
 * way back from the page that says it is paused.
 */
export function kinScheduledWithCheckIn(
  detail: KinScheduledDetail,
  checkIn: KinCheckIn | null,
): KinScheduledDetail {
  if (checkIn === null || detail.item.completed) return detail;
  return {
    ...detail,
    item: { ...detail.item, can: { ...detail.item.can, pause: checkIn.on, resume: !checkIn.on } },
  };
}
