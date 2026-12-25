// oxlint-disable effecttsgo/node-builtin-import -- knows a text that shipped by its content.
import * as NodeCrypto from "node:crypto";

import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { parse as parseYaml, parseDocument, type YAMLSeq } from "yaml";

import { compileSources } from "../company.ts";
import { brokenStories } from "../examples.ts";
import { yaml } from "../yaml.ts";
import { patchBody, treeOf } from "./body.ts";
import { joinReady } from "./newerJoin.ts";
import type { Source } from "../types.ts";
import { bodyOf } from "../starters/bodies.ts";
import { BEFORE, STARTERS, starterSources, textsBefore } from "../starters/starters.ts";
import * as Tools from "./tools.ts";

// Invented company, people and records only.
import { orgId, ORDERS_V1, layer, rhea, passCheck, setup } from "./versionLifecycle.testkit.ts";

const TIPS = (space: string, more = "") => `space: ${space}
name: ${space === "front" ? "Front" : "Desk"}
${more}kinds:
  ${space}_tips:
    title: why
    fields:
      why: {type: text, need: true}
      amount: {type: money, need: true}
figures:
  tipped: "sum(${space}_tips.amount)"
roles:
  team:
    ${space}_tips: {see: all, do: [add]}
screens:
  home:
    now: {figures: [tipped]}
    all: {list: ${space}_tips, show: [why, amount]}
examples:
  - say: Two tips add up.
    today: 2026-12-22
    me: zoya
    people: {zoya: team}
    steps:
      - {add: ${space}_tips, with: {why: Lunch, amount: 10}}
      - {add: ${space}_tips, with: {why: Dinner, amount: 20}}
      - {expect: {tipped: 30}}
`;

it.effect("money left open is asked about in what is new, not in a version coming back", () =>
  Effect.gen(function* () {
    const { build, seedLive, runCheck } = yield* setup();
    const desk = {
      space: "desk",
      version: 1,
      body: ORDERS_V1.replace("space: orders", "space: desk"),
    };
    yield* seedLive([{ space: "front", version: 1, body: TIPS("front", "holds: [desk]\n") }, desk]);
    yield* seedLive([{ space: "front", version: 2, body: TIPS("front") }, desk]);
    yield* build.archive(rhea, "desk");
    yield* build.draftSave(rhea, { space: "desk", body: TIPS("desk") });

    // Version 1 of Front holds Desk, so Desk's new draft would go live with it.
    yield* build.goBack(rhea, { space: "front", version: 1 });
    const { report } = yield* runCheck("front");
    assert.deepEqual(
      report.problems.map((one) => one.place),
      ["desk: kinds.desk_tips.posted"],
    );
  }).pipe(Effect.provide(layer)),
);

const FIRST = (space: string) => bodyOf(`before/${space}.1`);
const nowReady = (space: string) => starterSources().find((one) => one.space === space)!.body;
const partAt = (tree: unknown, path: string): unknown =>
  path.split(".").reduce<unknown>((here, key) => treeOf(here)[key], tree);
/** What owners change, by the place of each part: undefined takes it out. */
const OWNERS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  bank: {
    "kinds.accounts.words": { one: "Wallet", many: "Wallets", add: "Add wallet" },
    "kinds.accounts.fields.branch": { words: "Branch", type: "text" },
    "kinds.accounts.values.stale":
      "if(blank(last_confirmed), 'yes', if(days(last_confirmed, today) > 14, 'yes', 'no'))",
    "kinds.statements.stages.asked": { words: "Asked the bank" },
    "kinds.statements.moves.ask": { words: "Ask", from: ["to_check"], to: "asked" },
    "kinds.statements.moves.undo.from": ["to_check", "asked", "confirmed", "no_balance"],
    "roles.bookkeeper": { accounts: { see: "all", show: ["name", "bank"], do: [] } },
    "screens.home.accounts.show": ["name", "bank", "branch", "balance", "last_confirmed"],
    "screens.home.all_lines": undefined,
  },
  spending: {
    "kinds.expenses.words": { one: "Bill", many: "Bills", add: "New bill" },
    "kinds.expenses.stages.disputed": { words: "Disputed" },
    "kinds.expenses.moves.dispute": { words: "Dispute", from: ["open"], to: "disputed" },
    "kinds.expenses.moves.settle": { words: "Settled", from: ["disputed"], to: "open" },
    "figures.due_soon": "sum(expenses.to_pay where pay_on <= today + 13)",
    "roles.bookkeeper.expenses.do": ["add", "edit"],
    "screens.home.all.words": "Every bill",
    "screens.home.partners": undefined,
  },
};
/** Where the newer text and the owner changed the same part, which their card has to say. */
const BOTH: Readonly<Record<string, string>> = { bank: "stale on wallets" };
/** Lists each side added to: theirs keeps its own words, with what is new put in. */
const JOINED = new Set(["screens.home.accounts.show"]);

it.effect.each(["bank", "spending"])(
  "an owner takes what is new in a ready-made %s, and all they changed themselves stays",
  (space) =>
    Effect.gen(function* () {
      const { build, seedLive, runCheck, store } = yield* setup(passCheck);
      const others = starterSources().filter((one) => one.space !== space);
      yield* seedLive([...others, { space, version: 1, body: FIRST(space) }]);
      const theirs = Object.entries(OWNERS[space]!);
      const patched = patchBody(FIRST(space), {
        set: Object.fromEntries(theirs.filter(([, value]) => value !== undefined)),
        clear: theirs.flatMap(([path, value]) => (value === undefined ? [path] : [])),
      });
      assert.isEmpty(patched.problems);
      // A story a change by hand makes untrue goes with it, as Settings has it.
      const doc = parseDocument(patched.body);
      const { c } = compileSources([...others, { space, version: 2, body: patched.body }]);
      const untrue = brokenStories(c, space);
      const stories = doc.get("examples", true) as YAMLSeq;
      stories.items = stories.items.filter((_, index) => !untrue.includes(index));
      const mine = doc.toString({ lineWidth: 0 });
      yield* seedLive([...others, { space, version: 2, body: mine }]);
      assert.isDefined((yield* build.newer(rhea, space)).name);

      const taken = yield* build.takeNewer(rhea, { space });
      if (taken._tag !== "draft") throw new Error("another draft is there");
      assert.deepEqual(taken.draft.problems, []);
      const [now, ready, had] = [taken.draft.body, nowReady(space), mine].map((body) => yaml(body));
      for (const [path, value] of theirs)
        if (!JOINED.has(path)) assert.deepEqual(partAt(now, path), value, path);
      const shown = partAt(now, "screens.home.accounts.show");
      if (space === "bank") assert.deepEqual(shown, ["name", "bank", "branch", "balance", "as_of"]);
      // Everything they left alone reads as it does in the newer text.
      const left = patchBody(ready === undefined ? "" : nowReady(space), {
        set: Object.fromEntries(
          theirs.flatMap(([path]) => {
            const value = partAt(now, path);
            return value === undefined ? [] : [[path, value]];
          }),
        ),
        clear: theirs.flatMap(([path, value]) => (value === undefined ? [path] : [])),
      });
      const bare = (tree: unknown) => ({ ...treeOf(tree), examples: undefined });
      assert.deepEqual(bare(now), bare(yaml(left.body)));
      assert.notDeepEqual(bare(now), bare(had));
      const whole = compileSources([...others, { space, version: 3, body: taken.draft.body }]);
      assert.isEmpty(brokenStories(whole.c, space));

      yield* runCheck(space);
      const { card } = yield* build.askToPublish(rhea, space);
      const both = card.lines.filter((line) => line.startsWith("Stays as you have it"));
      assert.deepEqual(both, BOTH[space] ? [`Stays as you have it: ${BOTH[space]}.`] : []);
      yield* build.publish(rhea, { draftId: space, checkId: card.checkId });
      assert.isUndefined((yield* build.newer(rhea, space)).name);
      // Going back goes by the text that version went by.
      yield* build.goBack(rhea, { space, version: 2 });
      yield* runCheck(space);
      const back = yield* build.askToPublish(rhea, space);
      yield* build.publish(rhea, { draftId: space, checkId: back.card.checkId });
      assert.isDefined((yield* build.newer(rhea, space)).name);
      assert.strictEqual((yield* store.versions(orgId, space)).length, 4);
    }).pipe(Effect.provide(layer)),
);

/** A ready-made Spending as an earlier release might have had it, with more in it than today's. */
const HAD_MORE = patchBody(nowReady("spending"), {
  set: {
    "kinds.expenses.stages.on_hold": { words: "On hold" },
    "kinds.expenses.moves.hold": { words: "Hold", from: ["open"], to: "on_hold" },
    "kinds.expenses.moves.go_on": { words: "Go on", from: ["on_hold"], to: "open" },
    "kinds.expenses.fields.po": { words: "PO number", type: "text" },
    "kinds.expenses.fields.colour": { words: "Colour", type: "text" },
    "kinds.expenses.values.has_day": "if(blank(due), 'no', 'yes')",
  },
})
  // Untrue already, as after a change to the engine: it holds nothing back.
  .body.replace(
    "\nexamples:\n",
    "\nexamples:\n  - {say: Untrue., today: 2026-12-22, steps: [{expect: {to_pay: 5}}]}\n",
  );

it.effect(
  "a step, or a field with something in it, stays when a newer ready-made one drops it",
  () =>
    Effect.gen(function* () {
      const { build, store, act } = yield* setup(passCheck);
      const sources = starterSources().map((one) =>
        one.space === "spending" ? { ...one, body: HAD_MORE } : one,
      );
      const ready = {
        did: "published" as const,
        space: "spending",
        version: 1,
        said: [],
        ready: {},
      };
      const seed = { sources, over: 0, checkId: "seed", by: "rhea", notes: [ready] };
      assert.deepEqual(yield* store.publish(orgId, seed), { ok: true, definition: 1 });
      const added = yield* act("rhea", [
        {
          do: "add",
          kind: "expenses",
          with: { what: "Desk", amount: 4000, currency: "INR", po: "PO-1" },
        },
      ]);
      assert.strictEqual(added._tag, "done", JSON.stringify(added));

      const taken = yield* build.takeNewer(rhea, { space: "spending" });
      if (taken._tag !== "draft") throw new Error("another draft is there");
      const { fields, stages, moves, values } = treeOf(
        partAt(yaml(taken.draft.body), "kinds.expenses"),
      );
      assert.includeMembers(Object.keys(treeOf(fields)), ["po"]);
      assert.notInclude(Object.keys(treeOf(fields)), "colour");
      assert.notInclude(Object.keys(treeOf(values)), "has_day");
      // Whoever is at the step can still leave it.
      assert.include(Object.keys(treeOf(stages)), "on_hold");
      assert.includeMembers(Object.keys(treeOf(moves)), ["hold", "go_on"]);

      const owner = {
        build,
        orgId,
        asker: { ...rhea, home: "INR" },
        own: true,
        wakeupId: "w",
        woken: false,
      };
      const waiting = yield* build.draftSave(rhea, {
        space: "spending",
        body: `# Mine\n${taken.draft.body}`,
        rev: taken.draft.rev,
      });
      assert.isEmpty(waiting.problems);
      assert.strictEqual((yield* build.takeNewer(rhea, { space: "spending" }))._tag, "waits");
      const refused = yield* Effect.flip(
        Tools.draftSpace(owner, { space: "spending", ready: true }),
      );
      assert.include(refused.message, "isn't live yet");
      yield* build.discard(rhea, { space: "spending", rev: waiting.rev });
      const drafted = yield* Tools.draftSpace(owner, { space: "spending", ready: true });
      assert.isTrue(drafted.ok);
      assert.include(
        drafted.next,
        "Stays as you have it: “on hold” on expenses and PO number on expenses.",
      );
    }).pipe(Effect.provide(layer)),
);

/** What a company's old lists had that no ready-made Space has a place for, as the move added it. */
const TEXT = { type: "text" };
const DAY = { type: "date" };
const PERSON = { type: "person", agents: true };
const MOVED: ReadonlyArray<{
  readonly space: string;
  readonly kind: string;
  readonly fields: Readonly<Record<string, object>>;
  /** The lists of names the move added them to. */
  readonly named: ReadonlyArray<string>;
  readonly also?: Readonly<Record<string, unknown>>;
}> = [
  {
    space: "bank",
    kind: "accounts",
    fields: { branch_client: { type: "link", to: "clients" }, signed_by: PERSON },
    named: [],
    also: { "uses.clients": {} },
  },
  {
    space: "clients",
    kind: "contacts",
    fields: { birthday: DAY },
    named: ["roles.sales.contacts.show", "screens.contact.top.record"],
  },
  {
    space: "plans",
    kind: "dates",
    fields: { portal: TEXT, filed_by: PERSON },
    named: ["roles.team.dates.show", "screens.date.body.record"],
  },
  {
    space: "tasks",
    kind: "tasks",
    fields: { sprint: TEXT, points: { type: "number", signed: true, places: 0 }, reviewer: PERSON },
    named: ["screens.task.top.record"],
    also: { "kinds.tasks.words.many": "To-dos" },
  },
  {
    space: "invoices",
    kind: "invoices",
    fields: {
      po: TEXT,
      cost_centre: TEXT,
      sent_on: DAY,
      agent: { type: "link", to: "contacts" },
    },
    named: ["roles.project_lead.invoices.show", "screens.invoice.top.record"],
    also: { "uses.contacts": {} },
  },
  {
    space: "spending",
    kind: "expenses",
    fields: Object.fromEntries([..."abcdefghijklmn"].map((one) => [`extra_${one}`, TEXT])),
    named: [
      "roles.team.expenses.show",
      "roles.project_lead.expenses.show",
      "screens.expense.top.record",
    ],
  },
];
/** A company as the move made it before versions wrote down what they go by. */
const movedCompany = (one: (typeof BEFORE)[number] = "before/bank.1"): ReadonlyArray<Source> => {
  const began = [one, "before/bank.1", "before/invoices.2", "before/spending.2"] as const;
  return STARTERS.map((space) => {
    const body = bodyOf(began.find((had) => had.startsWith(`before/${space}.`)) ?? space);
    const moved = MOVED.find((one) => one.space === space);
    if (moved === undefined) return { space, version: 1, body };
    const { kind, fields, named, also } = moved;
    const names = Object.keys(fields);
    const tree: unknown = parseYaml(body);
    const at = (path: string) =>
      path.split(".").reduce<unknown>((held, step) => treeOf(held)[step], tree) as string[];
    const { body: grown, problems } = patchBody(body, {
      set: {
        ...also,
        ...Object.fromEntries(
          names.map((name) => [`kinds.${kind}.fields.${name}`, { words: name, ...fields[name] }]),
        ),
        ...Object.fromEntries(named.map((path) => [path, [...at(path), ...names]])),
      },
    });
    assert.isEmpty(problems);
    // The move changed the numbers and left the examples as they were, so theirs are wrong since.
    return { space, version: 1, body: grown.replace("INV/{company_year}/{000}", "AMB/{0000}") };
  });
};

it.effect.each([
  { space: "bank", kind: "accounts", says: "Mail can now add bank alerts. None is read for them" },
  { space: "spending", kind: "expenses", says: "New bills already paid are now kept under" },
  { space: "invoices", kind: "invoices", says: "Adds second half charged as" },
  { space: "tasks", kind: "tasks", says: undefined },
])("a moved company that wrote nothing down is offered a newer $space", ({ space, kind, says }) =>
  Effect.gen(function* () {
    const { build, runCheck, seedLive } = yield* setup(passCheck);
    const sources = movedCompany();
    yield* seedLive(sources);
    const { name: newer } = yield* build.newer(rhea, space);
    if (says === undefined) {
      const none = yield* Effect.flip(build.takeNewer(rhea, { space }));
      assert.include(none.message, "Nothing is new");
      return assert.isUndefined(newer);
    }
    assert.isDefined(newer);
    const taken = yield* build.takeNewer(rhea, { space });
    if (taken._tag !== "draft") throw new Error("another draft is there");
    assert.isEmpty(taken.draft.problems);
    const at = (body: string) => treeOf(partAt(yaml(body), `kinds.${kind}.fields`));
    const [now, mine] = [
      at(taken.draft.body),
      at(sources.find((one) => one.space === space)!.body),
    ];
    for (const [name, field] of Object.entries(mine)) assert.deepEqual(now[name], field, name);
    assert.includeMembers(
      Object.keys(now),
      MOVED.flatMap((one) => (one.kind === kind ? Object.keys(one.fields) : [])),
    );
    assert.includeMembers(Object.keys(now), Object.keys(at(nowReady(space))));
    yield* runCheck(space);
    const { card } = yield* build.askToPublish(rhea, space);
    assert.isTrue(
      card.lines.some((line) => line.startsWith(says)),
      card.lines.join("\n"),
    );
    assert.isFalse(card.lines.some((line) => line.includes("can't name")));
  }).pipe(Effect.provide(layer)),
);

/** What shipped before versions wrote down the text they go by. Nothing is ever added here. */
const SHIPPED = {
  bank: ["a893c65e5c739d83", "4a36cc0b31d7715a"],
  clients: ["632aeffba5e21314"],
  deals: ["08faacc8e0197d33"],
  invoices: ["e01a45abb54cccb1", "1efbb29c48243fe5", "d7ba904f1dc0c152"],
  overview: ["dd3570047f1dc671"],
  plans: ["0dec51f66fa565fc"],
  projects: ["0d9d4cdcb5d2d373"],
  spending: ["0d890faa45b00738", "8916bd7fb0c1dfc0", "bc921e60938fafbc"],
  tasks: ["8a8114569b947057"],
};
it("a ready-made Space that is changed leaves the text it had behind, in starters/before", () => {
  for (const [space, shipped] of Object.entries(SHIPPED)) {
    const held = textsBefore(space).map((body) =>
      NodeCrypto.createHash("sha256").update(body).digest("hex").slice(0, 16),
    );
    assert.includeMembers(held, shipped, space);
  }
});

/** What the examples say of tips, with one that isn't so. */
const UNTRUE = TIPS("desk").replace("tipped: 30", "tipped: 31");
it.effect(
  "an example untrue already in a Space nobody touches stops no other, and shows nothing",
  () =>
    Effect.gen(function* () {
      const { build, seedLive, runCheck } = yield* setup();
      yield* seedLive([
        { space: "front", version: 1, body: TIPS("front") },
        { space: "desk", version: 1, body: UNTRUE },
      ]);
      const told = Effect.fnUntraced(function* (space: string, body: string) {
        yield* build.draftSave(rhea, { space, body });
        return (yield* runCheck(space)).report;
      });
      const plain = yield* told("front", TIPS("front").replace("name: Front", "name: Reception"));
      assert.strictEqual(plain.result, "passed");
      assert.include(plain.notices.join(" "), "examples in Desk were untrue already");
      // Always untrue, it would be of any mistake too, so it notices none.
      const more = TIPS("front").replace(
        "figures:\n",
        `    values:\n      twice: "amount + amount"\nfigures:\n`,
      );
      const unshown = yield* told("front", more);
      assert.strictEqual(unshown.result, "failed");
      assert.include(unshown.problems[0]!.say, "No example would notice");
      // Its own still has to come out as told.
      const own = yield* told("desk", UNTRUE.replace("name: Desk", "name: Bar"));
      assert.strictEqual(own.result, "failed");
    }).pipe(Effect.provide(layer)),
);

/** Adds what a tip comes to with the house's share, to the tips another Space keeps. */
const SHARE = (more: string) => `space: share
name: Share
uses:
  desk_tips:
    values:
      half: "round(amount / 2)"
${more}figures: {}
examples:
  - say: Half of ten is five.
    today: 2026-12-22
    steps:
      - {add: desk_tips, as: a, with: {why: Lunch, amount: 10}}
      - {expect: {a.half: 5}}
`;
it.effect("going back can't break an example that is true live in another Space", () =>
  Effect.gen(function* () {
    const { build, seedLive, runCheck } = yield* setup();
    const reads = TIPS("desk")
      .replace("- {expect: {tipped: 30}}", "- {expect: {tipped: 30, first.fee: 2}}")
      .replace(
        "{add: desk_tips, with: {why: Lunch",
        "{add: desk_tips, as: first, with: {why: Lunch",
      );
    yield* seedLive([
      { space: "desk", version: 1, body: TIPS("desk") },
      { space: "share", version: 1, body: SHARE("") },
    ]);
    yield* seedLive([
      { space: "desk", version: 2, body: reads },
      { space: "share", version: 2, body: SHARE('      fee: "round(amount / 5)"\n') },
    ]);
    yield* build.goBack(rhea, { space: "share", version: 1 });
    const { report } = yield* runCheck("share");
    assert.strictEqual(report.result, "failed");
    assert.include(JSON.stringify(report.problems), "fee");
  }).pipe(Effect.provide(layer)),
);

const JOB = (role: string, more = "", example = "expect: {a.big: 'yes'}") => `space: jobs
name: Jobs
kinds:
  jobs:
    title: name
    fields:
      name: {type: text, need: true}
      size: {type: number, need: true}
      pay: {type: money}
    values:
      big: "if(size > 5, 'yes', 'no')"
${more}roles:
  team:
    jobs: ${role}
examples:
  - say: A big one.
    today: 2026-12-22
    steps:
      - {add: jobs, as: a, with: {name: Hall, size: 9}}
      - {${example}}
`;
const joinedText = Effect.fnUntraced(function* (base: string, mine: string, ready: string) {
  const joined = yield* joinReady({ base, mine, ready });
  const told = joined.stories.map((story) => ({ story, pick: 0 }));
  return {
    stays: joined.stays,
    stories: joined.stories,
    now: yaml(joined.write(joined.parts, told)),
  };
});
it.effect("a role both changed stays as the owner has it, whole", () =>
  Effect.gen(function* () {
    // Without a list a role is shown all, so theirs narrowed it.
    const { now, stays } = yield* joinedText(
      JOB("{see: all, do: []}"),
      JOB("{see: all, show: [name], do: []}"),
      JOB("{see: all, show: [name, size, pay], do: [add]}", '      small: "size < 2"\n'),
    );
    assert.deepEqual(partAt(now, "roles.team.jobs"), { see: "all", show: ["name"], do: [] });
    assert.deepInclude(stays, ["roles", "team", "jobs"]);
    assert.isDefined(partAt(now, "kinds.jobs.values.small"));
  }),
);
it.effect("an example an owner edited is never lost to a newer text", () =>
  Effect.gen(function* () {
    const old = JOB("{see: all, do: []}");
    const mine = old.replace("size: 9", "size: 7");
    const newer = JOB("{see: all, do: []}", '      small: "size < 2"\n');
    const { now } = yield* joinedText(old, mine, newer);
    assert.include(JSON.stringify(partAt(now, "examples")), '"size":7');
    // Even where the newer text tells it another way or no longer: it then holds back what breaks it.
    for (const other of [
      newer.replace("size: 9", "size: 8"),
      newer.replace("A big one.", "Else."),
    ]) {
      const { stories } = yield* joinedText(old, mine, other);
      assert.isTrue(stories.find((one) => one.say === "A big one.")!.holds);
    }
  }),
);

it.effect(
  "a change made to the draft ends what its card said, and a new text goes by nothing",
  () =>
    Effect.gen(function* () {
      const { build, runCheck, seedLive } = yield* setup(passCheck);
      const others = starterSources().filter((one) => one.space !== "bank");
      const stale =
        "if(blank(last_confirmed), 'yes', if(days(last_confirmed, today) > 14, 'yes', 'no'))";
      const mine = patchBody(FIRST("bank"), { set: { "kinds.accounts.values.stale": stale } }).body;
      yield* seedLive([...others, { space: "bank", version: 1, body: FIRST("bank") }]);
      yield* seedLive([...others, { space: "bank", version: 2, body: mine }]);
      const lines = Effect.gen(function* () {
        yield* runCheck("bank");
        return (yield* build.askToPublish(rhea, "bank")).card;
      });
      yield* build.takeNewer(rhea, { space: "bank" });
      assert.include((yield* lines).lines.join(" "), "Stays as you have it: stale");
      yield* build.patch(rhea, { space: "bank", set: { name: "Money box" } });
      assert.notInclude((yield* lines).lines.join(" "), "Stays as you have it");
      const { rev } = yield* build.draft(rhea, "bank");
      yield* build.draftSave(rhea, {
        space: "bank",
        body: mine.replace("name: Bank", "name: Box"),
        rev,
      });
      const card = yield* lines;
      yield* build.publish(rhea, { draftId: "bank", checkId: card.checkId });
      assert.isDefined((yield* build.newer(rhea, "bank")).name);
    }).pipe(Effect.provide(layer)),
);

it.effect.each(BEFORE)("a moved company that changed nothing in %s is told of no change", (began) =>
  Effect.gen(function* () {
    const { build, runCheck, seedLive } = yield* setup(passCheck);
    const [, space = ""] = /^before\/(\w+)\./.exec(began)!;
    yield* seedLive(movedCompany(began));
    yield* build.takeNewer(rhea, { space });
    yield* runCheck(space);
    const { card } = yield* build.askToPublish(rhea, space);
    assert.notInclude(card.lines.join(" "), "may be your own change");
  }).pipe(Effect.provide(layer)),
);

it.effect("what an owner put back to an older wording is named on the card", () =>
  Effect.gen(function* () {
    const { build, seedLive } = yield* setup(passCheck);
    const sources = movedCompany("before/spending.3").map((one) =>
      one.space === "spending"
        ? {
            ...one,
            body: patchBody(one.body, { set: { "screens.home.all.total": "amount" } }).body,
          }
        : one,
    );
    yield* seedLive(sources);
    yield* build.takeNewer(rhea, { space: "spending" });
    yield* Stream.runDrain(build.check(rhea, "spending"));
    const { card } = yield* build.askToPublish(rhea, "spending");
    assert.include(card.lines.join(" "), "Replaces what may be your own change: “All expenses”.");
  }).pipe(Effect.provide(layer)),
);
