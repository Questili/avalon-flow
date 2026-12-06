import { otherWebProof } from "./proof-expectations.ts";
import { KinPeopleListDevicesResult } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { replace } from "./list-variants.ts";
import { hang, readFault } from "./read-faults.ts";
import type { SimScenario } from "./types.local.ts";

const method = "kin.people.listDevices";
const link = "kin.people.linkDevice";
const open = {
  web: "/kin?settings=profile",
  phone: "Open Settings, then Your devices",
};
const target = "Link a device";
const as = "teammate";

export const devicesFailed = {
  id: "other.devices.read-failed",
  title: "Your devices: first read failed",
  covers: [
    "web.your-devices.failed-failed-held-null-asyncresult-isfailure-result",
    "web.your-devices.failed-removal-failed",
  ],
  as,
  open,
  rules: [readFault(method, "offline")],
  settle: { text: "Couldn't load devices" },
} satisfies SimScenario;

export const devicesEmpty = {
  ...devicesFailed,
  id: "other.devices.empty",
  title: "Your devices: no linked devices",
  covers: ["web.your-devices.empty-removal-shown-length-0"],
  rules: [replace(method, { devices: [] })],
  settle: { text: "No devices linked yet." },
} satisfies SimScenario;

export const devicesLinkPending = {
  ...devicesFailed,
  id: "other.devices.link-pending",
  webProof: otherWebProof("other.devices.link-pending"),
  title: "Your devices: making the one-time link",
  covers: ["web.your-devices.pending"],
  rules: [hang(link)],
  steps: [{ do: "tap", target }],
  settle: { text: target },
} satisfies SimScenario;

const expiredLink = replace(link, {
  linkId: "sim-expired-link",
  secret: "not-a-real-invite",
  expiresAt: "2025-12-01T10:00:00.000Z",
});
export const devicesExpired = {
  ...devicesFailed,
  id: "other.devices.link-expired",
  title: "Your devices: a link expired without being used",
  covers: [
    "web.your-devices.dialog-kin-devices-copy-link",
    "web.your-devices.banner-warning-kin-devices-copy-expireddetail",
    "web.your-devices.loading-left-expired-props-joined-null",
  ],
  rules: [expiredLink],
  steps: [{ do: "tap", target }],
  settle: { text: "Make a new link" },
} satisfies SimScenario;

export const devicesRenewPending = {
  ...devicesExpired,
  id: "other.devices.renew-pending",
  title: "Your devices: renewing is still pending",
  covers: ["web.your-devices.pending-kin-devices-copy-renew"],
  rules: [{ ...expiredLink, times: 1 }, hang(link)],
  steps: [...devicesExpired.steps, { do: "tap", target: "Make a new link" }],
} satisfies SimScenario;

export const devicesRenewFailed = {
  ...devicesRenewPending,
  id: "other.devices.renew-failed",
  title: "Your devices: the renewal is refused",
  covers: ["web.your-devices.banner-error"],
  rules: [{ ...expiredLink, times: 1 }, readFault(link, "refused")],
  settle: { text: "Your account can't link devices here." },
} satisfies SimScenario;

const decodeDevices = Schema.decodeUnknownSync(Schema.toCodecJson(KinPeopleListDevicesResult));
const linked = "Ambermill review browser";
export const devicesLinked = {
  ...devicesExpired,
  id: "other.devices.linked",
  title: "Your devices: the link has been used",
  covers: ["web.your-devices.variant-props-joined-null", "web.your-devices.banner-success"],
  rules: [
    expiredLink,
    replace(
      method,
      decodeDevices({
        devices: [
          {
            sessionId: "sim-ambermill-review-browser",
            label: linked,
            deviceType: "browser",
            boundAt: "2026-12-01T10:00:00.000Z",
            expiresAt: "2027-02-01T10:00:00.000Z",
            revokedAt: null,
            linkId: "sim-expired-link",
          },
        ],
      }),
    ),
  ],
  settle: { text: `${linked} is linked and signed in as you.` },
} satisfies SimScenario;

const reviewBrowser = {
  sessionId: "sim-ambermill-review-browser",
  label: linked,
  deviceType: "browser",
  boundAt: "2026-12-01T10:00:00.000Z",
  expiresAt: "2029-01-06T10:00:00.000Z",
  revokedAt: null,
} as const;

export const devicesRemovable = {
  ...devicesEmpty,
  id: "other.devices.removable",
  title: "Your devices: a signed-in browser can be removed",
  covers: ["web.your-devices.variant-kindeviceremovable-device"],
  rules: [replace(method, decodeDevices({ devices: [reviewBrowser] }))],
  settle: { text: `Remove ${linked}` },
} satisfies SimScenario;

export const devicesLinkLocalWarning = {
  ...devicesExpired,
  id: "other.devices.link-local-warning",
  title: "Your devices: an unused link warns that a loopback address is local",
  covers: ["web.your-devices.banner-warning"],
  rules: [
    replace(link, {
      linkId: "sim-local-link",
      secret: "not-a-real-invite",
      expiresAt: "2031-01-06T10:00:00.000Z",
    }),
  ],
  settle: {
    text: "This link uses an address that only works on this device, so it won't open on anyone else's. Open Avalon Flow at the address your team can reach, then make the link there.",
  },
} satisfies SimScenario;
