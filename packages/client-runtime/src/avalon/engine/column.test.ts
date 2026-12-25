import { EnvironmentId, AvalonOrgId, type AvalonEngineRow } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { avalonSessionEnds } from "../avalonSessionEnd.ts";
import {
  avalonColumnKey,
  avalonColumnKeep,
  avalonColumnLeft,
  avalonColumnForget,
  avalonColumnRows,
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

it("drops vanished rows on column refresh while keeping live order for surviving rows", () => {
  const row = (id: string, rev = 1): AvalonEngineRow => ({
    id,
    kind: "tasks",
    rev,
    title: id,
    cells: { what: id },
    can: ["edit"],
  });
  const gone = row("gone", 1);
  const stillOld = row("still", 1);
  const stillUpdated = row("still", 2);
  const added = row("new", 1);

  const next = avalonColumnRows([gone, stillOld], [stillUpdated, added]);
  expect(next.map((r) => [r.id, r.rev])).toEqual([
    ["still", 2],
    ["new", 1],
  ]);
  // Preserves prior screen order for IDs that remain in the latest response.
  const reordered = avalonColumnRows([stillUpdated, added], [added, stillUpdated]);
  expect(reordered.map((r) => r.id)).toEqual(["still", "new"]);
});
