import { describe, expect, it } from "@effect/vitest";

import {
  checkFeatureMap,
  type Feature,
  type FeatureMap,
  type Inventory,
  loadFeatureMap,
  readInventory,
} from "./featureMap.ts";

describe("Avalon feature map", () => {
  it("lists every route, pane, phone screen and agent tool, and every proof exists", () => {
    expect(checkFeatureMap(loadFeatureMap(), readInventory())).toEqual([]);
  });

  const inventory: Inventory = {
    webRoutes: new Map([
      ["tasks", "tasks.tsx"],
      ["settings", "settings.tsx"],
    ]),
    webParams: new Set(["task", "list"]),
    phoneScreens: new Map([
      ["AvalonWorkItem", "sheet"],
      ["AvalonWorkAssign", "sheet"],
      ["AvalonWork", "page"],
      ["SettingsAvalon", "page"],
    ]),
    tools: new Set(["record_assign", "record_get"]),
    rpcs: new Set(["avalon.work.deals", "avalon.org.pause"]),
    calledRpcs: new Set(["avalon.work.deals"]),
  };
  const exists = (path: string) =>
    ["proof.ts", "apps/web/proof.test.ts", "packages/client-runtime/proof.test.ts"].includes(path);
  const pauseUnlisted = { "rpc:avalon.org.pause": "no client offers the stop switch yet" };
  const base: Feature = {
    id: "tasks-assign",
    name: "Give a task to someone",
    tab: "files",
    web: ["tasks", "?task", "sheet:Give it to"],
    phone: ["tab:files", "AvalonWorkItem", "AvalonWorkAssign"],
    roles: { owner: "both", co_owner: "both", lead: "both", member: "none" },
    form: true,
    tools: ["record_assign", "record_get"],
    proof: ["proof.ts", "apps/web/proof.test.ts"],
    walk: ["phone"],
  };
  const others: Feature = {
    ...base,
    id: "others",
    web: ["settings", "?list"],
    phone: ["tab:chats", "SettingsAvalon", "AvalonWork"],
    form: false,
    tools: [],
  };
  const check = (feature: Partial<Feature>, unlisted?: FeatureMap["unlisted"]) =>
    checkFeatureMap(
      { features: [{ ...base, ...feature }, others], unlisted: { ...pauseUnlisted, ...unlisted } },
      inventory,
      exists,
    );

  it("holds for a map that follows the rules", () => {
    expect(check({})).toEqual([]);
  });

  it.each([
    [{ tools: ["record_get"] }, 'agent tool "record_assign" is in no feature'],
    [{ proof: ["gone.ts"] }, "proof file gone.ts is missing"],
    [
      { phone: ["tab:files", "AvalonWorkItem"] },
      'phone screen "AvalonWorkAssign" is in no feature',
    ],
    [
      { phone: ["tab:files", "AvalonWorkItem", "AvalonWorkAssign", "AvalonNope"] },
      'no phone screen "AvalonNope"',
    ],
    [{ web: ["tasks", "?list"] }, "a form that is not a sheet"],
    [
      { phone: ["tab:files", "AvalonWorkItem", "AvalonWorkAssign", "AvalonWork"] },
      "opens a page from a sheet",
    ],
    [{ web: ["tasks", "?task", "sheet:A", "sheet:B", "sheet:C"] }, "4 levels deep (at most 3)"],
    [{ depth_reason: "deep on purpose" }, "depth_reason given, but its paths keep the rule"],
    [{ roles: { ...base.roles, member: "web" }, web: undefined }, "member reaches it on web"],
    [
      { roles: { ...base.roles, lead: "none", member: "both" } },
      "member reaches it on web, but lead",
    ],
    [
      { roles: { ...base.roles, lead: "web", member: "both" } },
      "member reaches it on phone, but lead",
    ],
    [
      { walk: [] },
      "no proof on phone: name a test under apps/mobile/, or put phone in shared or walk",
    ],
    [{ walk: ["phone", "web"] }, "web is proved by test and walk; keep one"],
    [{ walk: [], shared: ["phone"] }, "shared needs a proof file under packages/client-runtime/"],
    [
      { roles: { owner: "web", co_owner: "web", lead: "web", member: "none" } },
      "walk: no role reaches it on phone",
    ],
  ] satisfies ReadonlyArray<[Partial<Feature>, string]>)(
    "catches a broken map: %j",
    (feature, problem) => {
      expect(check(feature).join("\n")).toContain(problem);
    },
  );

  it("takes a shared client-runtime test or the walk as a surface's proof", () => {
    expect(
      check({
        proof: ["packages/client-runtime/proof.test.ts"],
        shared: ["web"],
        walk: ["phone"],
      }),
    ).toEqual([]);
    expect(check({ proof: "none", walk: ["web", "phone"] })).toEqual([]);
  });

  it("asks a reason for every RPC no client calls, and drops it once one does", () => {
    const map = { features: [base, others] };
    const rpcCheck = (unlisted: Record<string, string>) =>
      checkFeatureMap({ ...map, unlisted }, inventory, exists);
    expect(rpcCheck({})).toEqual([
      'RPC "avalon.org.pause" has no client caller; list it under unlisted with why',
    ]);
    expect(rpcCheck({ ...pauseUnlisted, "rpc:avalon.work.deals": "unused" })).toEqual([
      'unlisted: a client calls "avalon.work.deals" now; remove it',
    ]);
    expect(rpcCheck({ ...pauseUnlisted, "rpc:avalon.gone": "removed" })).toEqual([
      'unlisted: "rpc:avalon.gone" is not in the code; remove it',
    ]);
  });

  it("accepts a stated reason for depth and an explained unlisted entry", () => {
    expect(
      check({
        web: ["tasks", "?task", "sheet:A", "sheet:B", "sheet:C"],
        depth_reason: "the calendar sits inside the due menu",
      }),
    ).toEqual([]);
    expect(
      check({ tools: ["record_get"] }, { "tool:record_assign": "reached only by agents" }),
    ).toEqual([]);
  });
});
