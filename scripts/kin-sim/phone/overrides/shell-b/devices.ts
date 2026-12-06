import { reject, replace } from "../../../scenarios/chat-shell/fixture.ts";
import { area, company, failureFamily, malformedHost, shot, tap, unavailable } from "./shared.ts";

const method = "kin.people.listDevices";
const route = company + "/people/kin-default-owner/devices";
const one = {
  sessionId: "fixture-proof-tablet",
  label: "Ambermill fixture tablet",
  deviceType: "mobile",
  boundAt: "2026-12-05T10:00:00.000Z",
  expiresAt: "2099-01-01T00:00:00.000Z",
  revokedAt: null,
  removable: true,
  current: false,
};
const deviceList = replace(method, {
  devices: [
    one,
    {
      ...one,
      sessionId: "fixture-proof-laptop",
      label: "Ambermill fixture laptop",
      deviceType: "desktop",
    },
  ],
});
const empty = replace(method, { devices: [] });

export const deviceRecipes = area("devices", {
  "bad-link": shot(
    malformedHost + "/people/kin-default-owner/devices",
    "Open Your devices from Settings",
  ),
  problem: shot(route, "Linking refused for this fixture", {
    steps: [tap("Link a device")],
    rules: [
      empty,
      reject("kin.people.linkDevice", "invalid_state", "Linking refused for this fixture."),
    ],
  }),
  ...failureFamily("list", ["offline", "busy", "device-refused"], (text, kind) =>
    shot(route, kind === "offline" || kind === "busy" ? "Couldn't load devices. Try again" : text),
  ),
  loading: shot(route, "Link a device", {
    ruleHits: [method + ":hang"],
    witness: {
      text: "Link a device",
      inViewport: true,
      rendered: { host: "ActivityIndicatorView" },
    },
  }),
  many: shot(route, "Ambermill fixture laptop", { rules: [deviceList] }),
  "revoke-confirm": shot(route, "Remove Ambermill fixture tablet?", {
    steps: [tap("Remove Ambermill fixture tablet")],
    rules: [deviceList],
  }),
  none: shot(route, "No devices linked yet", { rules: [empty] }),
  "link-new": shot(route, "Scan this with the new phone", {
    steps: [tap("Link a device")],
    rules: [
      empty,
      replace("kin.people.linkDevice", {
        linkId: "fixture-inert-link",
        secret: "ambermill-inert-fixture",
        expiresAt: "2099-01-01T00:00:00.000Z",
      }),
    ],
  }),
  dropped: unavailable(
    "The linked view needs a prepared HTTP connection to build its QR. Capture has no post-action connection fault and must not record a credential from the real host.",
  ),
});
