import { EnvironmentId, AvalonOrgId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { avalonSessionEnds } from "../avalonSessionEnd.ts";
import {
  avalonColumnKey,
  avalonColumnKeep,
  avalonColumnLeft,
  avalonColumnForget,
} from "./column.ts";

const target = { environmentId: EnvironmentId.make("host"), orgId: AvalonOrgId.make("org") };
const place = { space: "tasks", screen: "open" };

it("keeps two viewers' column drafts separate on the same list", () => {
  expect(avalonColumnKey(target, place, "rows", null, {})).toBeNull();
  const first = avalonColumnKey(target, place, "rows", "a", {});
  expect(avalonColumnKey(target, place, "rows", "b", {})).not.toBe(first);
  expect(avalonColumnKey(target, place, "rows", "a", { search: "due" })).not.toBe(first);
});

it.each(["sign_out", "removed"] as const)(
  "drops only the departing company's fields on %s",
  async (reason) => {
    const other = { ...target, environmentId: EnvironmentId.make("other") };
    const key = avalonColumnKey(target, place, "rows", "a", {})!;
    const second = avalonColumnKey(other, place, "rows", "a", {})!;
    const cells = new Map([["one", { value: "private", over: "" }]]);
    avalonColumnKeep(key, "title", cells);
    avalonColumnKeep(key, "name", cells);
    avalonColumnKeep(second, "name", cells);
    avalonColumnForget(key, "name");
    expect(avalonColumnLeft(key)).toBe("title");
    await avalonSessionEnds.end(target.environmentId, "session_lapsed");
    expect(avalonColumnLeft(key)).toBe("title");
    await avalonSessionEnds.end(target.environmentId, reason, "b");
    expect(avalonColumnLeft(key)).toBeUndefined();
    expect(avalonColumnLeft(second)).toBe("name");
    avalonColumnForget(second, "name");
  },
);
