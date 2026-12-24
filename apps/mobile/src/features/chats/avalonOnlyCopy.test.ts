import { mSource as m } from "gt-react-native";
import { expect, it } from "vite-plus/test";

import { CONNECT_TO_TEAM, AVALON_JOIN_TEAM, AVALON_SIGNED_OUT } from "./avalonOnlyCopy";

it("tells a phone signed out on purpose to ask the owner to let it back in from Settings", () => {
  expect(m(AVALON_SIGNED_OUT.detail)).toBe(
    "Sign in with a new pairing link from the computer that runs Avalon Flow. If it doesn't work, ask the owner to let this phone back in from Settings.",
  );
});

it("aligns welcome actions to Join with link or QR and Enter pairing code", () => {
  expect(m(AVALON_JOIN_TEAM)).toBe("Join with link or QR");
  expect(m(CONNECT_TO_TEAM)).toBe("Enter pairing code");
});
