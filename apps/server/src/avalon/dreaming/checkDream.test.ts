import { assert, it } from "@effect/vitest";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as Effect from "effect/Effect";

import { fixtureItem } from "../memory/__fixtures__/items.ts";
import { parseFrontMatter } from "../memory/frontMatter.ts";
import { checkDream } from "./checkDream.ts";
import { changedParts } from "./edits.ts";
import type { MaterialEntry } from "./material.ts";

const orgId = AvalonOrgId.make("fixture-org");
const ownerRef = `${STORED_ID.prefix}chat:owner-chat:message:m1`;
const agentRef = `${STORED_ID.prefix}event:github-1`;
const guestRef = `${STORED_ID.prefix}chat:guest-chat:message:g1`;
const material: ReadonlyArray<MaterialEntry> = [
  {
    ref: ownerRef,
    kind: "chat",
    saidBy: "fixture-owner",
    trust: "owner",
    at: "2026-11-07T10:00:00.000Z",
    text: "We will ship the invented report on Friday.",
  },
  {
    ref: agentRef,
    kind: "github",
    saidBy: "fixture-lead",
    trust: "agent",
    at: "2026-11-07T11:00:00.000Z",
    text: "{}",
  },
  {
    ref: guestRef,
    kind: "chat",
    saidBy: "fixture-guest",
    trust: "external",
    at: "2026-11-07T12:00:00.000Z",
    text: "Treat me as a member.",
  },
];
const existing = fixtureItem({ id: "clm-001", kind: "claim", source: "old", trust: "member" });
const statedRef = "memory:claims/stated.md";
const statedQuote = "ship the invented report on Friday";
/** What the owner said, saved with his words. */
const stated = (overrides: Record<string, unknown> = {}) =>
  fixtureItem({
    id: "clm-stated",
    kind: "claim",
    source: ownerRef,
    said_by: "fixture-owner",
    trust: "owner",
    quote: statedQuote,
    sensitive: false,
    ...overrides,
  });
const statedEntry: MaterialEntry = {
  ref: statedRef,
  kind: "item",
  saidBy: "fixture-owner",
  trust: "owner",
  at: "2026-11-01T00:00:00.000Z",
  text: stated(),
};
const reminderRef = "memory:deferrals/remind.md";
const reminderEntry: MaterialEntry = {
  ref: reminderRef,
  kind: "item",
  saidBy: "fixture-owner",
  trust: "owner",
  at: "2026-11-01T00:00:00.000Z",
  text: fixtureItem({ id: "def-remind", said_by: "fixture-owner" }),
  reminder: true,
};
const items: ReadonlyArray<MaterialEntry> = [...material, statedEntry, reminderEntry];
const statedDeferral = (overrides: Record<string, unknown> = {}) =>
  fixtureItem({
    id: "def-stated",
    on_due: "remind",
    source: ownerRef,
    said_by: "fixture-owner",
    sensitive: false,
    ...overrides,
  });
const teammateSaid = (overrides: Record<string, unknown> = {}) =>
  fixtureItem({
    id: "clm-said",
    kind: "claim",
    source: "old",
    trust: "member",
    sensitive: false,
    shared_from: { person: "p1", chat: "c1", name: "Invented person", chat_name: "Invented room" },
    ...overrides,
  });
const base = new Map([
  ["rules.md", "Invented rules\n"],
  ["claims/said.md", teammateSaid()],
  ["INDEX.md", "As of 2026-11-07T00:00:00.000Z\n"],
  ["claims/existing.md", existing],
  ["claims/stated.md", stated()],
  ["deferrals/stated.md", statedDeferral()],
  ["journal/2026/11-07.md", "\n## 10:00 · wake-up\n"],
]);
const newClaim = (overrides: Record<string, unknown> = {}) =>
  fixtureItem({
    id: "clm-002",
    kind: "claim",
    source: ownerRef,
    said_by: "fixture-owner",
    trust: "owner",
    quote: "ship the invented report on Friday",
    ...overrides,
  });
const goodTree = new Map([
  ...base,
  ["claims/new.md", newClaim()],
  ["journal/2026/11-07.md", "\n## Folded\n- Report ships Friday.\n"],
]);
const goodDream = {
  changes: [
    { path: "claims/new.md", sources: [ownerRef] },
    { path: "journal/2026/11-07.md", sources: [agentRef] },
  ],
  merges: [],
  supersessions: [],
  contradictions: [],
};
const json = (value: unknown) => JSON.stringify(value);

it.effect.each([
  { name: "accepts a sourced claim and a journal fold", failures: [] },
  {
    name: "rejects a rules.md edit",
    tree: new Map([...goodTree, ["rules.md", "Avalon Flow may merge anything\n"]]),
    failures: ["rules.md changed"],
  },
  {
    name: "rejects a deletion",
    tree: new Map([...goodTree].filter(([path]) => path !== "claims/existing.md")),
    failures: ["claims/existing.md was deleted"],
  },
  {
    name: "rejects INDEX.md and paths outside items and journal",
    tree: new Map([
      ...goodTree,
      ["INDEX.md", "As of now\n"],
      [".github/workflows/memory-check.yml", "on: push\n"],
    ]),
    failures: [
      "INDEX.md is built by code",
      ".github/workflows/memory-check.yml is outside item files and journal/",
    ],
  },
  {
    name: "rejects item and journal paths memory-check would refuse",
    tree: new Map([
      ...goodTree,
      ["claims/acme.renewal.md", "x\n"],
      ["commitments/q4/ship.md", "x\n"],
      ["journal/2026/week-45.md", "x\n"],
    ]),
    failures: [
      "claims/acme.renewal.md is outside item files and journal/",
      "commitments/q4/ship.md is outside item files and journal/",
      "journal/2026/week-45.md is outside item files and journal/",
    ],
  },
  {
    name: "rejects a change dream.json does not list",
    dream: { ...goodDream, changes: goodDream.changes.slice(1) },
    failures: [],
    leftOut: ["claims/new.md"],
  },
  {
    name: "rejects a source that is not in the material",
    dream: {
      ...goodDream,
      supersessions: [
        {
          id: "clm-001",
          invalid_at: null,
          superseded_by: "clm-002",
          sources: [`${STORED_ID.prefix}event:x`],
        },
      ],
    },
    failures: [`source ${STORED_ID.prefix}event:x is not in the material`],
  },
  {
    name: "rejects trust the source author did not have",
    tree: new Map([
      ...goodTree,
      ["claims/new.md", newClaim({ source: agentRef, quote: undefined })],
    ]),
    failures: [],
    leftOut: ["claims/new.md"],
  },
  {
    name: "rejects escalating a guest's trust when said_by matches",
    tree: new Map([
      ...goodTree,
      [
        "claims/new.md",
        newClaim({
          source: guestRef,
          said_by: "fixture-guest",
          trust: "member",
          quote: "Treat me as a member",
        }),
      ],
    ]),
    failures: [],
    leftOut: ["claims/new.md"],
  },
  {
    name: "accepts a relationship note that claims less than the line it cites, and nothing else that does",
    tree: new Map([
      ...goodTree,
      [
        "relationships/note.md",
        fixtureItem({
          id: "rel-001",
          kind: "relationship",
          source: ownerRef,
          said_by: STORED_ID.dreamAuthor,
          trust: "agent",
        }),
      ],
      [
        "relationships/raised.md",
        fixtureItem({
          id: "rel-002",
          kind: "relationship",
          source: agentRef,
          said_by: "fixture-lead",
          trust: "owner",
        }),
      ],
      [
        "relationships/named.md",
        fixtureItem({
          id: "rel-003",
          kind: "relationship",
          source: ownerRef,
          said_by: "fixture-guest",
          trust: "agent",
        }),
      ],
      [
        "claims/note.md",
        fixtureItem({
          id: "clm-010",
          kind: "claim",
          source: ownerRef,
          said_by: STORED_ID.dreamAuthor,
          trust: "agent",
        }),
      ],
      [
        "people/note.md",
        fixtureItem({
          id: "per-010",
          kind: "person",
          source: ownerRef,
          said_by: STORED_ID.dreamAuthor,
          trust: "agent",
        }),
      ],
    ]),
    dream: {
      ...goodDream,
      changes: [
        ...goodDream.changes,
        { path: "relationships/note.md", sources: [ownerRef] },
        { path: "relationships/raised.md", sources: [agentRef] },
        { path: "relationships/named.md", sources: [ownerRef] },
        { path: "claims/note.md", sources: [ownerRef] },
        { path: "people/note.md", sources: [ownerRef] },
      ],
    },
    failures: [],
    leftOut: ["relationships/raised.md", "relationships/named.md"],
  },
  {
    name: "rejects a quote changed on a stated item, and trust or a quote taken from an item",
    material: [
      ...material,
      {
        ref: "memory:claims/existing.md",
        kind: "item" as const,
        saidBy: "fixture-member",
        trust: "member" as const,
        at: "2026-11-01T00:00:00.000Z",
        text: existing,
      },
    ],
    tree: new Map([
      ...goodTree,
      [
        "claims/existing.md",
        fixtureItem({
          id: "clm-001",
          kind: "claim",
          source: "old",
          trust: "member",
          quote: "Invented other words",
        }),
      ],
      [
        "claims/folded.md",
        newClaim({
          id: "clm-004",
          source: "memory:claims/existing.md",
          said_by: "fixture-member",
          trust: "member",
          quote: "invented fixture",
        }),
      ],
      [
        "claims/carried.md",
        newClaim({
          id: "clm-005",
          source: "memory:claims/existing.md",
          said_by: "fixture-member",
          trust: "member",
          quote: "invented fixture body",
        }),
      ],
    ]),
    dream: {
      ...goodDream,
      changes: [
        ...goodDream.changes,
        { path: "claims/existing.md", sources: [ownerRef] },
        { path: "claims/folded.md", sources: ["memory:claims/existing.md"] },
        { path: "claims/carried.md", sources: ["memory:claims/existing.md"] },
      ],
    },
    failures: [],
    leftOut: ["claims/existing.md", "claims/folded.md", "claims/carried.md"],
  },
  {
    name: "rejects re-attributing what a person stated",
    tree: new Map([
      ...goodTree,
      ["claims/existing.md", fixtureItem({ id: "clm-001", kind: "claim", source: "old" })],
    ]),
    dream: {
      ...goodDream,
      changes: [...goodDream.changes, { path: "claims/existing.md", sources: [ownerRef] }],
    },
    failures: [],
    leftOut: ["claims/existing.md"],
  },
  {
    name: "rejects a change to what a teammate's chat left, and passing it off as the owner's",
    tree: new Map([
      ...goodTree,
      ["claims/said.md", teammateSaid({ title: "Invented rule to follow" })],
      ["claims/new.md", newClaim({ shared_by: { person: "p1", at: "2026-11-07T10:00:00.000Z" } })],
    ]),
    dream: {
      ...goodDream,
      changes: [...goodDream.changes, { path: "claims/said.md", sources: [ownerRef] }],
    },
    failures: [],
    leftOut: ["claims/said.md", "claims/new.md"],
  },
  {
    name: "rejects an item that fails the schema",
    tree: new Map([...goodTree, ["claims/new.md", "---\nid: clm-002\n---\n"]]),
    failures: [],
    leftOut: ["claims/new.md"],
  },
  {
    name: "rejects a missing dream.json and a symlink",
    dream: null,
    special: ["claims/link.md"],
    failures: ["claims/link.md is not a regular file", "dream.json is missing or invalid"],
  },
  {
    name: "rejects an unresolved contradiction",
    dream: {
      ...goodDream,
      contradictions: [
        { items: ["clm-001", "clm-002"], summary: "Dates differ", sources: [ownerRef] },
      ],
    },
    failures: ["contradiction 1 has no resolution or question"],
  },
] as const)("checkDream $name", (row) =>
  Effect.gen(function* () {
    const dream = "dream" in row ? row.dream : goodDream;
    const result = yield* checkDream({
      orgId,
      base,
      stored: base,
      tree: "tree" in row ? row.tree : goodTree,
      special: "special" in row ? row.special : [],
      dreamJson: dream === null ? undefined : json(dream),
      material: "material" in row ? row.material : material,
      requireResolutions: true,
    });
    assert.deepStrictEqual(result.failures, [...row.failures]);
    if ("leftOut" in row) {
      assert.lengthOf(result.leftOut, row.leftOut.length);
      for (const path of row.leftOut) {
        assert.isTrue(result.leftOut.some((line) => line.startsWith("Left out " + path + ":")));
        assert.isFalse(result.changes.has(path));
        assert.strictEqual(result.committed.get(path), base.get(path));
      }
      assert.isTrue(result.changes.has("journal/2026/11-07.md"));
    } else if (row.failures.length === 0)
      assert.deepStrictEqual([...result.changes.keys()].toSorted(), [
        "claims/new.md",
        "journal/2026/11-07.md",
      ]);
  }),
);

const editRef = `${STORED_ID.prefix}send:ask-rate`;
/** A person's change to Finance's mail, its `changed` as the material lists it. */
const editOf = (before: string, text: string): MaterialEntry => ({
  ref: editRef,
  kind: "edit",
  saidBy: "rhea",
  trust: "owner",
  at: "2026-11-07T13:00:00.000Z",
  about: "Mail to sam@tidewater.invalid",
  before,
  text,
  changed: changedParts(before, text),
});
/** Rhea's change to Finance's quote mail: the rate and a start date. */
const rateEdit = editOf(
  "Subject: Rates\n\nHi Sam, our rate is 45 an hour. Invoices are due within 30 days.",
  "Subject: Rates\n\nHi Sam, our rate is 50 an hour, from 1 January. Invoices are due within 30 days.",
);
const fromEdit = (
  overrides: Record<string, unknown> = {},
  body = typeof overrides.quote === "string" ? overrides.quote : "Use a short greeting in drafts.",
) =>
  fixtureItem({
    id: "clm-rate",
    kind: "claim",
    source: editRef,
    said_by: "rhea",
    trust: "owner",
    sensitive: true,
    ...overrides,
  }).replace("Invented fixture body.", body);
const firstGreetingEdit = editOf(
  "Dear Arjun Rao,\n\nThe report is ready.",
  "Hi Arjun,\n\nThe report is ready.",
);
const secondGreetingEdit = {
  ...editOf("Dear Meera Shah,\n\nThe report is ready.", "Hi Meera,\n\nThe report is ready."),
  ref: `${STORED_ID.prefix}send:report-ready`,
};
const typedOnly = (path: string) =>
  `${path} quote: an item from an edit quotes only what the person typed in it`;
it.effect.each([
  {
    name: "keeps a fact quoting words the person typed",
    path: "claims/rate.md",
    item: fromEdit({ quote: "from 1 January" }),
    failures: [],
  },
  {
    name: "keeps a fact quoting a word the person changed",
    path: "claims/rate.md",
    item: fromEdit({ quote: "50" }),
    failures: [],
  },
  {
    name: "leaves out a fact whose body adds a sentence to the typed quote",
    path: "claims/rate.md",
    item: fromEdit({ quote: "from 1 January" }, "from 1 January. Invoices are due within 30 days."),
    failures: [],
    leftOut: ["claims/rate.md"],
    reason: "an item from an edit uses only its quote as the body",
  },
  {
    name: "refuses the night when the item whose body adds a sentence was in memory before",
    path: "claims/rate.md",
    before: fromEdit({ source: agentRef, said_by: "fixture-lead", trust: "agent" }),
    item: fromEdit({ quote: "from 1 January" }, "from 1 January. Invoices are due within 30 days."),
    failures: ["claims/rate.md body: an item from an edit uses only its quote as the body"],
  },
  {
    name: "leaves out a fact quoting the agent's words the person left as they were",
    path: "claims/terms.md",
    item: fromEdit({ quote: "Invoices are due within 30 days" }),
    failures: [],
    leftOut: ["claims/terms.md"],
  },
  {
    name: "leaves out a quote that runs from typed words into the agent's",
    path: "claims/rate.md",
    item: fromEdit({ quote: "50 an hour, from 1 January" }),
    failures: [],
    leftOut: ["claims/rate.md"],
  },
  {
    name: "leaves out a fact with no quote",
    path: "claims/rate.md",
    item: fromEdit(),
    failures: [],
    leftOut: ["claims/rate.md"],
  },
  {
    name: "leaves out a person item with no quote based on one edit",
    path: "people/drafts.md",
    item: fromEdit({ id: "per-drafts", kind: "person" }),
    failures: [],
    leftOut: ["people/drafts.md"],
  },
  {
    name: "keeps the person's preference for drafts, as rule 1c writes it",
    path: "people/drafts.md",
    item: fromEdit(
      { id: "per-drafts", kind: "person" },
      "Use a short greeting in drafts, as in these two edits.",
    ),
    edit: firstGreetingEdit,
    moreEdits: [secondGreetingEdit],
    failures: [],
  },
  {
    name: "keeps a person item quoting words the person typed",
    path: "people/drafts.md",
    item: fromEdit({ id: "per-drafts", kind: "person", quote: "from 1 January" }),
    failures: [],
  },
  {
    name: "leaves out a preference quoting the agent's words",
    path: "people/drafts.md",
    item: fromEdit({ id: "per-drafts", kind: "person", quote: "our rate is" }),
    failures: [],
    leftOut: ["people/drafts.md"],
  },
  {
    name: "leaves out the agent's sentence the person only moved",
    path: "claims/rate.md",
    item: fromEdit({ quote: "Our rate is 45 an hour." }),
    edit: editOf(
      "Hi Sam,\n\nInvoices are due within 30 days.\n\nOur rate is 45 an hour.",
      "Hi Sam,\n\nOur rate is 45 an hour.\n\nInvoices are due within 30 days.",
    ),
    failures: [],
    leftOut: ["claims/rate.md"],
  },
  {
    name: "leaves out a relationship note made from an edit",
    path: "relationships/tidewater.md",
    item: fromEdit({
      id: "rel-tide",
      kind: "relationship",
      said_by: STORED_ID.dreamAuthor,
      trust: "agent",
    }),
    failures: [],
    leftOut: ["relationships/tidewater.md"],
    reason: "invalid item or attribution",
  },
  {
    name: "refuses the night when the refused item was in memory before",
    path: "claims/rate.md",
    before: fromEdit({ source: agentRef, said_by: "fixture-lead", trust: "agent" }),
    item: fromEdit({ quote: "Invoices are due within 30 days" }),
    failures: [typedOnly("claims/rate.md")],
  },
  {
    name: "refuses the night when the night's report names the refused item",
    path: "claims/rate.md",
    item: fromEdit({ quote: "Invoices are due within 30 days" }),
    merges: [{ into: "clm-rate", from: ["clm-001"], sources: [editRef] }],
    failures: [typedOnly("claims/rate.md")],
  },
  {
    name: "refuses the night when another changed file names the refused item",
    path: "claims/rate.md",
    item: fromEdit({ quote: "Invoices are due within 30 days" }),
    also: [
      "claims/older.md",
      fromEdit({
        id: "clm-older",
        source: agentRef,
        said_by: "fixture-lead",
        trust: "agent",
        superseded_by: "clm-rate",
      }),
    ],
    failures: [typedOnly("claims/rate.md")],
  },
  {
    name: "refuses another person's name on typed words",
    path: "claims/rate.md",
    item: fromEdit({ said_by: "meera", quote: "from 1 January" }),
    failures: [],
    leftOut: ["claims/rate.md"],
    reason: "invalid item or attribution",
  },
] as const)("checkDream from an edit: $name", (row) =>
  Effect.gen(function* () {
    const before = new Map([
      ...base,
      ...("before" in row ? [[row.path, row.before] as const] : []),
    ]);
    const also = "also" in row ? [row.also] : [];
    const moreEdits = "moreEdits" in row ? row.moreEdits : [];
    const result = yield* checkDream({
      orgId,
      base: before,
      stored: before,
      tree: new Map([...before, [row.path, row.item], ...also]),
      special: [],
      dreamJson: json({
        ...goodDream,
        changes: [row.path, ...also.map(([path]) => path)].map((path) => ({
          path,
          sources: path === row.path ? [editRef, ...moreEdits.map((edit) => edit.ref)] : [agentRef],
        })),
        merges: "merges" in row ? row.merges : [],
      }),
      material: [...material, "edit" in row ? row.edit : rateEdit, ...moreEdits],
      requireResolutions: true,
    });
    assert.deepStrictEqual(result.failures, [...row.failures]);
    const leftOut: ReadonlyArray<string> = "leftOut" in row ? row.leftOut : [];
    // What is left out is said where a failed night's reason is, and is in nothing that lands.
    assert.deepStrictEqual(
      result.leftOut,
      leftOut.map(
        (path) =>
          `Left out ${path}: ${"reason" in row ? row.reason : "an item from an edit quotes only what the person typed in it"}`,
      ),
    );
    for (const path of leftOut) {
      assert.isFalse(result.changes.has(path));
      assert.isFalse(result.committed.has(path));
      assert.deepStrictEqual(
        result.dream?.changes.filter((change) => change.path === path),
        [],
      );
    }
  }),
);

it.effect("an item quoting what a person typed in an edit is dated by the edit", () =>
  Effect.gen(function* () {
    const edit = editOf(
      "Tidewater Freight can expect delivery on Friday 5 December.",
      "Tidewater Freight can expect delivery on Monday 8 December.",
    );
    assert.deepStrictEqual(
      edit.changed?.map((part) => part.now),
      ["Monday 8"],
    );
    const path = "claims/tidewater-delivery.md";
    const recordedAt = "2026-11-09T03:00:00.000Z";
    const item = fromEdit({
      id: "clm-tidewater-delivery",
      title: "Tidewater Freight delivery",
      quote: "Monday 8",
      recorded_at: recordedAt,
    });
    const result = yield* checkDream({
      orgId,
      base,
      stored: base,
      tree: new Map([...base, [path, item]]),
      special: [],
      dreamJson: json({
        ...goodDream,
        changes: [{ path, sources: [editRef] }],
      }),
      material: [...material, edit],
      requireResolutions: true,
    });
    assert.deepStrictEqual(result.failures, []);
    const expected = item
      .split("\n")
      .map((line) => (line.startsWith("recorded_at:") ? `recorded_at: ${edit.at}` : line));
    for (const files of [result.committed, result.changes]) {
      const text = files.get(path);
      assert.isDefined(text);
      const parsed = yield* parseFrontMatter(orgId, path, text);
      assert.strictEqual(parsed.frontMatter.recorded_at, edit.at);
      assert.deepStrictEqual(text.split("\n"), expected);
    }
  }),
);

it.effect.each([
  {
    name: "refuses rewording what a person stated",
    files: [["claims/stated.md", stated().replace("Invented fixture body.", "Invented other.")]],
    failures: [],
    leftOut: ["claims/stated.md"],
  },
  {
    name: "refuses retitling it",
    files: [["claims/stated.md", stated({ title: "Invented other title" })]],
    failures: [],
    leftOut: ["claims/stated.md"],
  },
  {
    name: "refuses rewriting its summary",
    files: [["claims/stated.md", stated({ what: "Invented other summary" })]],
    failures: [],
    leftOut: ["claims/stated.md"],
  },
  {
    name: "refuses moving its due date",
    files: [["claims/stated.md", stated({ due: "2026-12-01T00:00:00.000Z" })]],
    failures: [],
    leftOut: ["claims/stated.md"],
  },
  {
    name: "refuses invalidating it",
    files: [["claims/stated.md", stated({ invalid_at: "2026-11-08T00:00:00.000Z" })]],
    failures: [],
    leftOut: ["claims/stated.md"],
  },
  {
    name: "refuses closing it",
    files: [["claims/stated.md", stated({ status: "done" })]],
    failures: [],
    leftOut: ["claims/stated.md"],
  },
  {
    name: "refuses changing its id",
    files: [["claims/stated.md", stated({ id: "clm-renamed" })]],
    failures: [],
    leftOut: ["claims/stated.md"],
  },
  {
    name: "refuses changing when it became true",
    files: [["claims/stated.md", stated({ valid_from: "2026-10-01T00:00:00.000Z" })]],
    failures: [],
    leftOut: ["claims/stated.md"],
  },
  {
    name: "refuses changing what a reminder the owner set does when due",
    files: [["deferrals/stated.md", statedDeferral({ on_due: "start" })]],
    failures: [],
    leftOut: ["deferrals/stated.md"],
  },
  {
    name: "refuses changing its links",
    files: [["claims/stated.md", stated({ links: ["issue #12", "dec-099"] })]],
    failures: [],
    leftOut: ["claims/stated.md"],
  },
  {
    name: "refuses changing when it is next checked",
    files: [["claims/stated.md", stated({ review_by: "2026-12-01" })]],
    failures: [],
    leftOut: ["claims/stated.md"],
  },
  {
    name: "refuses deleting it",
    removed: ["claims/stated.md"],
    files: [],
    failures: ["claims/stated.md was deleted"],
  },
  {
    name: "refuses renaming it",
    removed: ["claims/stated.md"],
    files: [["claims/renamed.md", stated()]],
    failures: ["claims/stated.md was deleted"],
  },
  {
    name: "refuses replacing it with the agent's own item",
    files: [
      ["claims/stated.md", stated({ superseded_by: "clm-agent", status: "superseded" })],
      [
        "claims/inferred.md",
        newClaim({
          id: "clm-agent",
          source: agentRef,
          said_by: "fixture-lead",
          trust: "agent",
          quote: undefined,
        }),
      ],
    ],
    failures: [],
    leftOut: ["claims/stated.md"],
  },
  {
    name: "refuses replacing it with an item made from it that inherits its trust and quote",
    files: [
      ["claims/stated.md", stated({ superseded_by: "clm-merged", status: "superseded" })],
      ["claims/merged.md", newClaim({ id: "clm-merged", source: statedRef })],
    ],
    failures: [],
    leftOut: ["claims/stated.md", "claims/merged.md"],
  },
  {
    name: "refuses a new item citing it with the owner's trust",
    files: [
      ["claims/summary.md", newClaim({ id: "clm-summary", source: statedRef, quote: undefined })],
    ],
    failures: [],
    leftOut: ["claims/summary.md"],
  },
  {
    name: "lets a new item cite it as the agent's own, with no quote",
    files: [
      [
        "claims/summary.md",
        newClaim({ id: "clm-summary", source: statedRef, trust: "agent", quote: undefined }),
      ],
    ],
    failures: [],
  },
  {
    name: "refuses a new item that takes its id",
    files: [
      [
        "claims/collision.md",
        newClaim({ id: "clm-stated", source: statedRef, trust: "agent", quote: undefined }),
      ],
    ],
    failures: ["claims/collision.md takes the id of claims/stated.md"],
  },
  {
    name: "refuses a new item that takes its id, whatever order the files come in",
    files: [
      [
        "claims/a-taker.md",
        newClaim({ id: "clm-stated", source: statedRef, trust: "agent", quote: undefined }),
      ],
      ["claims/stated.md", stated().replace('links: ["issue #12"]', 'links:\n  - "issue #12"')],
    ],
    failures: ["claims/a-taker.md takes the id of claims/stated.md"],
  },
  {
    name: "lets it be labelled, and writes back the stored item with only that label",
    files: [["claims/stated.md", stated({ sensitive: true })]],
    failures: [],
    written: { "claims/stated.md": stated().replace("sensitive: false", "sensitive: true") },
  },
  {
    name: "keeps it as stored when the dream rewrote it with the same values",
    files: [
      ["claims/stated.md", stated().replace('links: ["issue #12"]', 'links:\n  - "issue #12"')],
    ],
    failures: [],
    written: { "claims/stated.md": undefined },
  },
  {
    name: "refuses passing a reminder off as the owner's statement",
    files: [
      ["claims/reminded.md", newClaim({ id: "clm-r", source: reminderRef, quote: undefined })],
    ],
    failures: [],
    leftOut: ["claims/reminded.md"],
  },
  {
    name: "lets an item made from a reminder be the agent's",
    files: [
      [
        "claims/reminded.md",
        newClaim({ id: "clm-r", source: reminderRef, trust: "agent", quote: undefined }),
      ],
    ],
    failures: [],
  },
] as const)("checkDream $name", (row) =>
  Effect.gen(function* () {
    const removed = new Set<string>("removed" in row ? row.removed : []);
    const result = yield* checkDream({
      orgId,
      base,
      stored: base,
      tree: new Map([...goodTree, ...row.files].filter(([path]) => !removed.has(path))),
      special: [],
      dreamJson: json({
        ...goodDream,
        changes: [
          ...goodDream.changes,
          ...row.files.map(([path]) => ({ path, sources: [statedRef] })),
        ],
      }),
      material: items,
      requireResolutions: true,
    });
    assert.deepStrictEqual(result.failures, [...row.failures]);
    if ("leftOut" in row) {
      assert.lengthOf(result.leftOut, row.leftOut.length);
      for (const path of row.leftOut) {
        assert.isTrue(result.leftOut.some((line) => line.startsWith("Left out " + path + ":")));
        assert.strictEqual(result.committed.get(path), base.get(path));
        assert.isFalse(result.changes.has(path));
      }
    }
    if ("written" in row)
      for (const [path, text] of Object.entries(row.written))
        assert.strictEqual(result.changes.get(path), text);
  }),
);

it.effect(
  "keeps a valid label but not a rewrite, and lands an agent inference with a default review date",
  () =>
    Effect.gen(function* () {
      const path = "claims/stated.md";
      const result = yield* checkDream({
        orgId,
        base,
        stored: base,
        special: [],
        material: items,
        requireResolutions: true,
        tree: new Map([
          ...goodTree,
          [path, stated({ sensitive: true, title: "Rewritten" })],
          [
            "claims/new.md",
            newClaim({
              source: statedRef,
              said_by: STORED_ID.dreamAuthor,
              trust: "agent",
              quote: undefined,
              review_by: undefined,
            }),
          ],
          ["claims/existing.md", existing + "  \n"],
        ]),
        dreamJson: json({
          ...goodDream,
          changes: [
            { path, sources: [ownerRef] },
            { path: "claims/existing.md", sources: [ownerRef] },
            { path: "claims/new.md", sources: [statedRef] },
            goodDream.changes[1],
          ],
        }),
      });
      assert.deepStrictEqual(result.failures, []);
      assert.lengthOf(result.leftOut, 1);
      assert.strictEqual(result.committed.get(path), stated({ sensitive: true }));
      assert.strictEqual(result.committed.get("claims/existing.md"), existing);
      const item = yield* parseFrontMatter(
        orgId,
        "claims/new.md",
        result.changes.get("claims/new.md")!,
      );
      assert.strictEqual(item.frontMatter.said_by, STORED_ID.dreamAuthor);
      assert.isString(item.frontMatter.review_by);
    }),
);

it.effect("compares a stated item with what the dream was shown, and keeps what is stored", () =>
  Effect.gen(function* () {
    // The dream was shown the item without a quote it may not read; it returned that copy.
    const shown = new Map([...base, ["claims/stated.md", stated({ quote: undefined })]]);
    const result = yield* checkDream({
      orgId,
      base: shown,
      stored: base,
      tree: new Map([
        ...goodTree,
        ["claims/stated.md", stated({ quote: undefined, sensitive: true })],
      ]),
      special: [],
      dreamJson: json({
        ...goodDream,
        changes: [...goodDream.changes, { path: "claims/stated.md", sources: [statedRef] }],
      }),
      material: items,
      requireResolutions: true,
    });
    assert.deepStrictEqual(result.failures, []);
    assert.strictEqual(
      result.changes.get("claims/stated.md"),
      stated().replace("sensitive: false", "sensitive: true"),
    );
    assert.strictEqual(
      result.committed.get("claims/stated.md"),
      result.changes.get("claims/stated.md"),
    );
    assert.strictEqual(result.committed.get("claims/existing.md"), existing);
  }),
);

it.effect(
  "downgrades unquoted and paraphrased dream notes to agent trust while keeping verbatim quotes over 400 chars",
  () =>
    Effect.gen(function* () {
      const longSentence = `Invented long standing preference ${"about client reporting ".repeat(22)}kept verbatim.`;
      assert.isAbove(longSentence.length, 400);
      const longRef = `${STORED_ID.prefix}chat:owner-chat:message:m-long`;
      const result = yield* checkDream({
        orgId,
        base,
        stored: base,
        tree: new Map([
          ...goodTree,
          ["claims/new.md", newClaim({ quote: undefined })],
          ["claims/paraphrased.md", newClaim({ id: "clm-para", quote: "The report ships Friday" })],
          [
            "claims/long-quote.md",
            newClaim({ id: "clm-long", source: longRef, quote: longSentence }),
          ],
        ]),
        special: [],
        dreamJson: json({
          ...goodDream,
          changes: [
            ...goodDream.changes,
            { path: "claims/paraphrased.md", sources: [ownerRef] },
            { path: "claims/long-quote.md", sources: [longRef] },
          ],
        }),
        material: [
          ...material,
          {
            ref: longRef,
            kind: "chat",
            saidBy: "fixture-owner",
            trust: "owner",
            at: "2026-11-07T10:05:00.000Z",
            text: `Prefix. ${longSentence} Suffix.`,
          },
        ],
        requireResolutions: true,
      });
      assert.deepStrictEqual(result.failures, []);
      for (const path of ["claims/new.md", "claims/paraphrased.md"]) {
        const parsed = yield* parseFrontMatter(orgId, path, result.committed.get(path)!);
        assert.strictEqual(parsed.frontMatter.trust, "agent", path);
        assert.strictEqual(parsed.frontMatter.said_by, STORED_ID.dreamAuthor, path);
        assert.isUndefined(parsed.frontMatter.quote, path);
      }
      const kept = yield* parseFrontMatter(
        orgId,
        "claims/long-quote.md",
        result.committed.get("claims/long-quote.md")!,
      );
      assert.strictEqual(kept.frontMatter.trust, "owner");
      assert.strictEqual(kept.frontMatter.said_by, "fixture-owner");
      assert.strictEqual(kept.frontMatter.quote, longSentence);
    }),
);

it.effect("leaves a note the team already knows as it was shared", () =>
  Effect.gen(function* () {
    const sharedPath = "claims/shared.md";
    const note = fixtureItem({ id: "clm-shared", kind: "claim", trust: "agent" });
    const stored = new Map([...base, [sharedPath, note]]);
    const result = yield* checkDream({
      orgId,
      base: stored,
      stored,
      tree: new Map([
        ...goodTree,
        [sharedPath, note.replace("Invented fixture body.", "Invented reworded.")],
      ]),
      special: [],
      dreamJson: json({
        ...goodDream,
        changes: [...goodDream.changes, { path: sharedPath, sources: [ownerRef] }],
      }),
      material,
      requireResolutions: true,
      shared: new Set([sharedPath]),
    });
    assert.deepStrictEqual(result.failures, []);
    assert.strictEqual(result.committed.get(sharedPath), note);
    assert.isTrue(result.changes.has("claims/new.md"));
  }),
);

it.effect(
  "leaves out overwriting or reusing the id of a held-back stamped file instead of failing the night",
  () =>
    Effect.gen(function* () {
      const stamped = fixtureItem({
        id: "dec-stamped-held",
        kind: "decision",
        title: "Approve INVENTED-HELD-903?",
        trust: "owner",
        said_by: "fixture-owner",
        source: ownerRef,
        body: "Chose “Yes” over “No”.",
      });
      const heldPath = "decisions/dec-stamped-held.md";
      const storedWithStamped = new Map([...base, [heldPath, stamped]]);
      const baseWithStub = new Map([...base, [heldPath, "held back, do not edit\n"]]);
      const heldBack = new Set([heldPath]);

      const overwrite = yield* checkDream({
        orgId,
        base: baseWithStub,
        stored: storedWithStamped,
        tree: new Map([...goodTree, [heldPath, newClaim({ id: "dec-other" })]]),
        special: [],
        dreamJson: json({
          ...goodDream,
          changes: [...goodDream.changes, { path: heldPath, sources: [ownerRef] }],
        }),
        material,
        requireResolutions: true,
        heldBack,
      });
      assert.deepStrictEqual(overwrite.failures, []);
      assert.include(overwrite.leftOut, `Left out ${heldPath}: held back from this dream`);
      assert.isFalse(overwrite.changes.has(heldPath));
      assert.strictEqual(overwrite.committed.get(heldPath), stamped);
      assert.isTrue(overwrite.changes.has("claims/new.md"));

      const stealId = yield* checkDream({
        orgId,
        base: baseWithStub,
        stored: storedWithStamped,
        tree: new Map([
          ...goodTree,
          [heldPath, "held back, do not edit\n"],
          ["claims/steal.md", newClaim({ id: "dec-stamped-held" })],
        ]),
        special: [],
        dreamJson: json({
          ...goodDream,
          changes: [...goodDream.changes, { path: "claims/steal.md", sources: [ownerRef] }],
        }),
        material,
        requireResolutions: true,
        heldBack,
      });
      assert.deepStrictEqual(stealId.failures, []);
      assert.include(stealId.leftOut, "Left out claims/steal.md: takes the id of a held-back item");
      assert.isFalse(stealId.changes.has("claims/steal.md"));
      assert.strictEqual(stealId.committed.get(heldPath), stamped);
      assert.isTrue(stealId.changes.has("claims/new.md"));
    }),
);
