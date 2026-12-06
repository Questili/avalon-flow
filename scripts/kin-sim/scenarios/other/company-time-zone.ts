import { otherWebProof } from "./proof-expectations.ts";
import { KinOwnerTimeZoneRead } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { replace } from "./list-variants.ts";
import { hang, readFault } from "./read-faults.ts";
import type { SimHandle, SimRule, SimScenario } from "./types.local.ts";

const open = { web: "/kin?settings=company&at=kin-time-zone" };
const read = "kin.triggers.getTimeZone";
const decodeZone = Schema.decodeUnknownSync(Schema.toCodecJson(KinOwnerTimeZoneRead));
const offered =
  (extra: ReadonlyArray<SimRule> = []) =>
  async (sim: SimHandle) => {
    const held = decodeZone(await sim.rpc("owner", read));
    await sim.setRules([replace(read, { ...held, fromHost: true }), ...extra]);
  };
const timeZone = "kin.triggers.setTimeZone";
const useZone = "Use UTC";

export const timeZoneOffer = {
  id: "other.company-time-zone.offer",
  title: "Company: offer to adopt this browser's time zone",
  covers: ["web.company-time-zone.variant-offer"],
  as: "owner",
  open,
  setup: offered(),
  settle: { text: useZone },
} satisfies SimScenario;

export const timeZonePending = {
  ...timeZoneOffer,
  id: "other.company-time-zone.pending",
  webProof: otherWebProof("other.company-time-zone.pending"),
  title: "Company: set time zone still pending",
  covers: ["web.company-time-zone.pending"],
  setup: offered([hang(timeZone)]),
  steps: [{ do: "tap", target: useZone }],
} satisfies SimScenario;

export const timeZoneFailure = {
  ...timeZoneOffer,
  id: "other.company-time-zone.refused",
  title: "Company: change time zone is refused",
  covers: ["web.company-time-zone.failed-state-failed"],
  setup: offered([readFault(timeZone, "refused")]),
  steps: [{ do: "tap", target: useZone }],
  settle: { text: "You cannot read this part of the studio." },
} satisfies SimScenario;
