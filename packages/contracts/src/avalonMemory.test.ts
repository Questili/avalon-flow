import { expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import { AvalonMemorySetVisibilityInput } from "./avalonMemory.ts";

const visibility = Schema.decodeUnknownExit(AvalonMemorySetVisibilityInput);
const item = { orgId: "org-1", itemId: "item-1" };

// Review of e1460657a0: a yes without the listed version let the team know words never shown.
it("letting the team know needs the version the owner was shown", () => {
  expect(visibility({ ...item, onlyOwner: true })._tag).toBe("Success");
  expect(visibility({ ...item, onlyOwner: false, version: "v1" })._tag).toBe("Success");
  expect(visibility({ ...item, onlyOwner: false })._tag).toBe("Failure");
});
