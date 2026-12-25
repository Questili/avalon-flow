import { expect, it } from "vite-plus/test";

import { avalonDictationMissing } from "./avalonDictationMissing";

const phoneCannot = {
  enabled: true,
  ready: false,
  destination: null,
  phoneCan: false,
  reachable: false,
  supported: false,
} as const;
const onComputer = { ...phoneCannot, destination: "environment", reachable: true } as const;

it.each([
  ["a phone that can't do it itself", phoneCannot, "phone"],
  ["a phone still being checked", { ...phoneCannot, phoneCan: null }, null],
  ["dictation the person turned off", { ...phoneCannot, enabled: false }, null],
  ["dictation that is ready", { ...phoneCannot, ready: true }, null],
  ["a chosen computer that is away", { ...onComputer, reachable: false }, "offline"],
  ["a chosen computer with no model", { ...onComputer, supported: true }, "model"],
  ["a chosen computer that can't", onComputer, "unsupported"],
  ["a chosen service with no key", { ...onComputer, destination: "cloud" }, "key"],
] as const)("names what is missing for %s", (_name, input, missing) => {
  expect(avalonDictationMissing(input)).toBe(missing);
});
