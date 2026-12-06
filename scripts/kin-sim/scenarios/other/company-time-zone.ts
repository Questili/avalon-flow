import { replace } from "./list-variants.ts";
import { hang, readFault } from "./read-faults.ts";
import type { SimScenario } from "./types.local.ts";

const open = { web: "/kin?settings=company&at=kin-time-zone" };
const offer = replace("kin.triggers.getTimeZone", {
  orgId: "kin-default",
  timeZone: "Asia/Kolkata",
  fromHost: true,
});
const timeZone = "kin.triggers.setTimeZone";
const useZone = "Use UTC";

export const timeZoneOffer = {
  id: "other.company-time-zone.offer",
  title: "Company: offer to adopt this browser's time zone",
  covers: ["web.company-time-zone.variant-offer"],
  as: "owner",
  open,
  rules: [offer],
  settle: { text: useZone },
} satisfies SimScenario;

export const timeZonePending = {
  ...timeZoneOffer,
  id: "other.company-time-zone.pending",
  title: "Company: set time zone still pending",
  covers: ["web.company-time-zone.pending"],
  rules: [offer, hang(timeZone)],
  steps: [{ do: "tap", target: useZone }],
} satisfies SimScenario;

export const timeZoneFailure = {
  ...timeZoneOffer,
  id: "other.company-time-zone.refused",
  title: "Company: change time zone is refused",
  covers: ["web.company-time-zone.failed-state-failed"],
  rules: [offer, readFault(timeZone, "refused")],
  steps: [{ do: "tap", target: useZone }],
  settle: { text: "You cannot read this part of the studio." },
} satisfies SimScenario;
