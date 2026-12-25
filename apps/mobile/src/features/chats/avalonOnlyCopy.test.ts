import { mSource as m } from "gt-react-native";
import { expect, it } from "vite-plus/test";

import {
  AVALON_JOIN_FIELD,
  AVALON_JOIN_TEAM,
  AVALON_SIGNED_OUT,
  CONNECT_TO_TEAM,
} from "./avalonOnlyCopy";

it("guides a signed-out owner directly without telling them to ask the owner", () => {
  const detail = m(AVALON_SIGNED_OUT.detail);
  expect(detail).not.toMatch(/ask the owner/i);
  expect(detail).toMatch(/recovery code/i);
  expect(detail).toMatch(/Your devices/i);
});

it("aligns the ways in to Join your team, Enter pairing code, and recovery codes", () => {
  expect(m(AVALON_JOIN_TEAM)).toBe("Join your team");
  expect(m(CONNECT_TO_TEAM)).toBe("Enter pairing code");
  expect(m(AVALON_JOIN_FIELD)).toMatch(/recovery code/i);
});
