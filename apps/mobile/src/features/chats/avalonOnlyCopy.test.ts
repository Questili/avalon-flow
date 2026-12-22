import { mSource as m } from "gt-react-native";
import { expect, it } from "vite-plus/test";

import { AVALON_SIGNED_OUT } from "./avalonOnlyCopy";

it("tells a phone signed out on purpose to ask the owner to let it back in from Settings", () => {
  expect(m(AVALON_SIGNED_OUT.detail)).toBe(
    "Your Avalon Flow ended this phone's sign-in. If it went unused for 30 days, sign in again with a new pairing link from the computer that runs it. If someone signed it out on purpose, ask the owner to let this phone back in from Settings first; then a new link works.",
  );
});
