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
  title: "Your devices: making the one-time link",
  covers: ["web.your-devices.pending"],
  rules: [hang(link)],
  steps: [{ do: "tap", target }],
  settle: { text: target },
} satisfies SimScenario;

export const devicesExpired = {
  ...devicesFailed,
  id: "other.devices.link-expired",
  title: "Your devices: a link expired without being used",
  covers: [
    "web.your-devices.dialog-kin-devices-copy-link",
    "web.your-devices.banner-warning-kin-devices-copy-expireddetail",
    "web.your-devices.loading-left-expired-props-joined-null",
  ],
  rules: [
    replace(link, {
      linkId: "sim-expired-link",
      secret: "not-a-real-invite",
      expiresAt: "2025-12-01T10:00:00.000Z",
    }),
  ],
  steps: [{ do: "tap", target }],
  settle: { text: "Make a new link" },
} satisfies SimScenario;
