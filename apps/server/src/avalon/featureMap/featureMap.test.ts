import { describe, expect, it } from "@effect/vitest";

import {
  checkFeatureMap,
  type Feature,
  type FeatureMap,
  type Inventory,
  loadFeatureMap,
  readInventory,
} from "./featureMap.ts";
import { type Declared, findOneEnded } from "./oneEnded.ts";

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
    oneEnded: new Map(),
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
      'request "avalon.org.pause" is served, but no app or client-runtime code calls it; connect it, remove it, or list "rpc:avalon.org.pause" under unlisted in feature-map.yaml with why',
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

  it("takes a written reason for a thing with one end, until it has both", () => {
    const problems = (oneEnded: Inventory["oneEnded"], unlisted: Record<string, string>) =>
      checkFeatureMap(
        { features: [base, others], unlisted: { ...pauseUnlisted, ...unlisted } },
        { ...inventory, oneEnded },
        exists,
      );
    const lost = new Map([
      ["signal:shell", 'refresh signal "shell" is declared, but nothing sends it'],
    ]);
    expect(problems(lost, {})).toEqual([
      'refresh signal "shell" is declared, but nothing sends it; connect it, remove it, or list "signal:shell" under unlisted in feature-map.yaml with why',
    ]);
    expect(problems(lost, { "signal:shell": "an old phone follows it" })).toEqual([]);
    expect(problems(new Map(), { "signal:shell": "an old phone follows it" })).toEqual([
      'unlisted: "signal:shell" has both ends now, or is gone; remove it',
    ]);
  });
});

describe("things connected at one end", () => {
  const nothing: Declared = {
    inputs: [],
    settings: [],
    signals: [],
    streams: [],
    events: [],
    senses: [],
    timers: [],
  };
  const server = new Map([
    [
      "server/notes.ts",
      `const write = ({ title }) => title;
       const run = (input) => input.item.body;
       touch(orgId, late ? "notes" : "people");
       hub.changes(orgId).pipe(Stream.map((now) => now.people));
       put({ _tag: "note.saved", sense: late ? "late" : "due", type: "nightly" });
       if (event._tag === "note.saved" || subject.type === "nightly" || event._tag === "note.lost") {}`,
    ],
    [
      "server/settings.ts",
      `sql\`UPDATE people SET nick_name = \${input.nickName}, mood = \${input.mood}\`;`,
    ],
    ["server/greet.ts", "const greet = (row) => row.nick_name;"],
    ["server/rpcHandlers.ts", "const door = (input) => input.colour;"],
  ]);
  const clients = new Map([
    [
      "client/notes.ts",
      `const on = createAvalonRefreshTriggers(runtime);
       on("notes"); on.serves("open"); on.hasTopic("shell"); tab("money");`,
    ],
  ]);
  const missing = (declared: Partial<Declared>) => [
    ...findOneEnded({ ...nothing, ...declared }, server, clients).values(),
  ];

  it.each([
    [
      { inputs: ["note_write.title", "note_write.item.body", "note_write.item.tz"] },
      [/^agent tool input "note_write.item.tz" is offered to agents, but no code .* reads "tz"$/],
    ],
    [
      { settings: ["people.set.nickName", "people.set.mood", "people.set.colour"] },
      [
        /^setting "people.set.mood" can be saved, but only the file that saves it reads "mood" \(server\/settings.ts\)$/,
        /^setting "people.set.colour" can be saved, but no code .* reads "colour"$/,
      ],
    ],
    [
      { signals: ["notes", "people", "shell", "money"] },
      [
        /^refresh signal "shell" is declared, but nothing .* sends it with touch\(orgId, "shell"\)$/,
        /^refresh signal "money" is declared, but nothing .* sends it/,
      ],
    ],
    [
      { streams: ["open", "money"] },
      [/^live read "money" is offered by the server .*, but no client .* asks serves\("money"\)$/],
    ],
    [
      {
        events: ["note.saved", "note.lost"],
        senses: ["late", "due", "gone"],
        timers: ["nightly", "weekly"],
      },
      [
        /^wake event "note.lost" is read by server\/notes.ts, but nothing .* makes one/,
        /^Pulse kind "gone" is declared, but nothing .* makes one/,
        /^timer "weekly" is declared, but nothing .* makes one/,
      ],
    ],
  ] satisfies ReadonlyArray<[Partial<Declared>, ReadonlyArray<RegExp>]>)(
    "names what is missing its other end: %j",
    (declared, problems) => {
      const found = missing(declared);
      expect(found).toHaveLength(problems.length);
      problems.forEach((problem, index) => expect(found[index]).toMatch(problem));
    },
  );

  it("catches a signal sent with nobody following, and an event made with no reader", () => {
    const loud = new Map([
      ["server/loud.ts", 'touch(orgId, "money"); put({ _tag: "note.gone", type: "x" });'],
    ]);
    expect([
      ...findOneEnded(
        { ...nothing, signals: ["money"], events: ["note.gone"] },
        loud,
        clients,
      ).values(),
    ]).toEqual([
      expect.stringMatching(
        /^refresh signal "money" is sent by server\/loud.ts, but nothing follows it/,
      ),
      expect.stringMatching(
        /^wake event "note.gone" is made by server\/loud.ts, but nothing .* reads it$/,
      ),
    ]);
  });
});
