import { assert, it, layer } from "@effect/vitest";
import {
  AVALON_SCOPE_COMPANY,
  AVALON_SCOPE_OWNERS,
  AvalonAgentId,
  AvalonPersonId,
  AvalonRecordId,
  type AvalonScopeId,
  avalonDeptScopeId,
  avalonPrivateScopeId,
  avalonProjectScopeId,
  parseAvalonScopeId,
} from "@t3tools/contracts";
import * as Arbitrary from "effect/Arbitrary";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import { scopesLayer, seedCompany } from "./AvalonScopes.testkit.ts";
import {
  chatScope,
  fileScope,
  narrowerScope,
  recordScope,
  type FileNodeFacts,
} from "./scopeBackfill.ts";

const pick = <const L extends ReadonlyArray<string>>(literals: L) =>
  Arbitrary.schema(Schema.Literals(literals));
const pickOrNull = <const L extends ReadonlyArray<string>>(literals: L) =>
  Arbitrary.schema(Schema.NullOr(Schema.Literals(literals)));
const flag = Arbitrary.schema(Schema.Boolean);

const FINANCE = avalonDeptScopeId("finance");
const SALES = avalonDeptScopeId("sales");
const DOCS = avalonDeptScopeId("docs");
const isPrivate = (scope: AvalonScopeId) => parseAvalonScopeId(scope)?.kind === "private";

// Where existing things start: the rules alone, over every combination of facts.

const recordFacts = Arbitrary.all({
  registerId: pick(["work", "milestones", "docs", "projects", "clients", "deals", "invoices"]),
  privateTo: pickOrNull(["ada", "bo"]),
  bank: flag,
  labelled: flag,
  ownersDoc: flag,
  draft: flag,
  closedList: flag,
  purged: flag,
  computedGoal: flag,
  picture: pickOrNull(["open", "kept"]),
  money: flag,
  teamList: flag,
  teamShared: flag,
  companyHome: flag,
  project: pickOrNull(["p1", "gone"]),
  client: pickOrNull(["here", "gone"]),
});

it.prop(
  "an entry that is labelled, owner-only, the bank's or money never starts in the company",
  [recordFacts],
  ([raw]) => {
    const facts = {
      ...raw,
      privateTo: raw.privateTo === null ? null : AvalonPersonId.make(raw.privateTo),
      project:
        raw.project === null
          ? null
          : raw.project === "gone"
            ? ("gone" as const)
            : AvalonRecordId.make(raw.project),
    };
    const scope = recordScope(AvalonRecordId.make("r1"), facts);
    const closed =
      facts.bank ||
      facts.labelled ||
      facts.ownersDoc ||
      facts.draft ||
      facts.closedList ||
      facts.purged ||
      facts.computedGoal ||
      (facts.registerId === "docs" && (facts.project === "gone" || facts.client === "gone"));
    if (facts.privateTo !== null) assert.strictEqual(scope, avalonPrivateScopeId(facts.privateTo));
    else {
      assert.isFalse(isPrivate(scope));
      if (closed) assert.strictEqual(scope, AVALON_SCOPE_OWNERS);
      else if (facts.money) assert.include([FINANCE, AVALON_SCOPE_OWNERS], scope);
    }
    if (scope === AVALON_SCOPE_COMPANY) {
      assert.isFalse(closed || facts.money || facts.privateTo !== null);
      assert.isTrue(facts.teamList || facts.teamShared || facts.companyHome);
      // A picture opens only when shared and its latest version was made where others read.
      if (facts.picture !== null) assert.isTrue(facts.picture === "open" && facts.teamShared);
      // A doc whose project or client is gone opens to no one below the owners.
      assert.isFalse(
        facts.registerId === "docs" &&
          (facts.project === "gone" || facts.client === "gone") &&
          !facts.teamList,
      );
    }
    // A task or milestone shared with the team is the company's, in a project or not.
    if (
      (facts.registerId === "work" || facts.registerId === "milestones") &&
      facts.privateTo === null &&
      !closed &&
      !facts.money &&
      facts.picture === null &&
      facts.teamShared
    )
      assert.strictEqual(scope, AVALON_SCOPE_COMPANY);
    // Being filed under a project opens a project's scope only to what nothing above closed.
    if (parseAvalonScopeId(scope)?.kind === "project" && facts.registerId !== "projects")
      assert.isTrue(facts.project !== null && facts.project !== "gone" && !closed && !facts.money);
  },
);

const SCOPES = {
  company: AVALON_SCOPE_COMPANY,
  owners: AVALON_SCOPE_OWNERS,
  finance: FINANCE,
  sales: SALES,
  project: avalonProjectScopeId(AvalonRecordId.make("p1")),
} as const;
const OWN = [
  avalonPrivateScopeId(AvalonPersonId.make("ada")),
  avalonPrivateScopeId(AvalonPersonId.make("bo")),
] as const;
const anyScope = pick(["company", "owners", "finance", "sales", "project", "ada", "bo"]);
const scopeAt = (key: keyof typeof SCOPES | "ada" | "bo") =>
  key === "ada" ? OWN[0] : key === "bo" ? OWN[1] : SCOPES[key];

it.prop(
  "the narrower of two scopes is the same either way round and never one person's by chance",
  [anyScope, anyScope],
  ([left, right]) => {
    const a = scopeAt(left);
    const b = scopeAt(right);
    const narrower = narrowerScope(a, b);
    assert.strictEqual(narrower, narrowerScope(b, a));
    // One person's own scope is the answer only when it is one of the two and the other is not
    // someone else's: two people share nobody, and that goes to the owners.
    if (isPrivate(a) && isPrivate(b) && a !== b)
      return assert.strictEqual(narrower, AVALON_SCOPE_OWNERS);
    assert.strictEqual(narrowerScope(narrower, a), narrower);
    assert.strictEqual(narrowerScope(narrower, b), narrower);
    if (isPrivate(a)) assert.strictEqual(narrower, a);
    else if (isPrivate(b)) assert.strictEqual(narrower, b);
    else assert.isFalse(isPrivate(narrower));
  },
);

const scopeKeyOrNull = pickOrNull(["company", "owners", "finance", "sales", "project"]);
const GATES = ["project:p1", "client:c1~F-2", "task:t1"] as const;
const node = Arbitrary.all({
  audience: pickOrNull(["team", "owners"]),
  ownersOnly: flag,
  role: pickOrNull(["money", "money~F-1", "mail", "found", "company", ...GATES]),
  trashed: flag,
});
const fileFacts = Arbitrary.all({
  chain: Arbitrary.array(node, { maxLength: 4 }),
  broken: flag,
  untrusted: flag,
  stale: flag,
  doc: pick(["none", "unscoped", "private", "company", "owners", "finance", "sales", "project"]),
  gates: Arbitrary.all([scopeKeyOrNull, scopeKeyOrNull, scopeKeyOrNull]),
});

it.prop(
  "a file never starts wider than its doc, its folders or what they stand for",
  [fileFacts],
  ([raw]) => {
    const own = avalonPrivateScopeId(AvalonPersonId.make("ada"));
    const docScope =
      raw.doc === "none"
        ? undefined
        : raw.doc === "unscoped"
          ? null
          : raw.doc === "private"
            ? own
            : SCOPES[raw.doc];
    const gateOf = (role: string) => {
      const key = raw.gates[GATES.findIndex((gate) => gate.split("~")[0] === role)];
      return key == null ? undefined : SCOPES[key];
    };
    const chain: ReadonlyArray<FileNodeFacts> | null = raw.broken ? null : raw.chain;
    const scope = fileScope({
      chain,
      untrusted: raw.untrusted,
      docScope,
      stale: raw.stale,
      gateScope: gateOf,
    });

    if (chain === null || docScope === null) return assert.strictEqual(scope, AVALON_SCOPE_OWNERS);
    // Only a person's own doc is ever private, and it stays theirs wherever it is filed.
    assert.strictEqual(isPrivate(scope), docScope === own);
    if (docScope === own) return assert.strictEqual(scope, own);
    if (docScope !== undefined) assert.strictEqual(narrowerScope(scope, docScope), scope);
    const roles = chain.flatMap((one) => (one.role === null ? [] : [one.role.split("~")[0]!]));
    for (const role of roles)
      if (/^(?:client|project|task):/.test(role))
        assert.strictEqual(narrowerScope(scope, gateOf(role) ?? AVALON_SCOPE_OWNERS), scope);
    if (
      raw.stale ||
      chain.some((one) => one.trashed || one.audience === "owners") ||
      roles.some((role) => role === "mail" || role === "found")
    )
      assert.strictEqual(scope, AVALON_SCOPE_OWNERS);
    if (chain.some((one) => one.ownersOnly)) {
      assert.include([FINANCE, AVALON_SCOPE_OWNERS], scope);
      // Money's people open it only under the Money folder itself, not one given up.
      if (raw.untrusted || !chain.some((one) => one.role === "money"))
        assert.strictEqual(scope, AVALON_SCOPE_OWNERS);
    }
  },
);

const chatFacts = Arbitrary.all({
  kind: pick(["direct", "team_group", "project_group", "router"]),
  people: Arbitrary.array(pick(["ada", "bo", "cy"]), { maxLength: 4 }),
  task: pick(["none", "unscoped", "company", "owners", "finance", "sales", "project"]),
});

it.prop("a chat starts as one person's own, its task's, or the owners'", [chatFacts], ([raw]) => {
  const people = raw.people.map((id) => AvalonPersonId.make(id));
  const taskScope =
    raw.task === "none" ? undefined : raw.task === "unscoped" ? null : SCOPES[raw.task];
  const scope = chatScope({ kind: raw.kind, people, taskScope });
  const distinct = [...new Set(people)];
  if (raw.kind === "direct")
    assert.strictEqual(
      scope,
      distinct.length === 1 ? avalonPrivateScopeId(distinct[0]!) : AVALON_SCOPE_OWNERS,
    );
  else assert.strictEqual(scope, taskScope ?? AVALON_SCOPE_OWNERS);
});

// The rule itself, against a model that knows nothing of the SQL.

const NAMES = ["ada", "bo", "cy", "di", "eli"] as const;
type Name = (typeof NAMES)[number];
const PROJECTS = ["p1", "p2"] as const;
const someOf = Arbitrary.all([flag, flag, flag, flag, flag]).pipe(
  Arbitrary.map((on) => NAMES.filter((_, at) => on[at])),
);
// A company has one owner: the first person, whatever else is drawn for them.
const personArb = Arbitrary.all({
  access: pick(["co_owner", "member"]),
  removed: flag,
  money: flag,
  clients: flag,
  docs: flag,
});
const SCOPE_KEYS = [
  "owners",
  "company",
  "finance",
  "sales",
  "docs",
  ...PROJECTS,
  ...NAMES.map((name) => `own:${name}` as const),
] as const;
type ScopeKey = (typeof SCOPE_KEYS)[number];
const scopeKeys = pick(SCOPE_KEYS);
const world = Arbitrary.all({
  people: Arbitrary.all([personArb, personArb, personArb, personArb, personArb]),
  projects: Arbitrary.all([
    Arbitrary.all({ lead: pick(NAMES), members: someOf }),
    Arbitrary.all({ lead: pick(NAMES), members: someOf }),
  ]),
  entries: Arbitrary.array(pickOrNull(SCOPE_KEYS), { minLength: 1, maxLength: 10 }),
  turns: Arbitrary.array(Arbitrary.all({ people: someOf, chat: pickOrNull(SCOPE_KEYS) }), {
    minLength: 1,
    maxLength: 4,
  }),
  moves: Arbitrary.array(
    Arbitrary.all({
      entry: pick(["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"]),
      to: scopeKeys,
      by: someOf,
      as: pick(["agent", "tap", "no-tap"]),
    }),
    { maxLength: 6 },
  ),
});
type World = typeof world extends Arbitrary.Arbitrary<infer A> ? A : never;

const peopleOf = (w: World) =>
  w.people.map((one, at) => ({ ...one, access: at === 0 ? ("owner" as const) : one.access }));

/** Who is in each scope and who runs it, worked out from the world alone. */
const modelOf = (w: World) => {
  const of = (name: Name) => peopleOf(w)[NAMES.indexOf(name)]!;
  const active = (name: Name) => !of(name).removed;
  const top = (name: Name) => active(name) && of(name).access !== "member";
  const inScope = (key: ScopeKey, name: Name): boolean => {
    if (!active(name)) return false;
    if (key.startsWith("own:")) return key === `own:${name}`;
    if (top(name) || key === "company") return true;
    if (key === "owners") return false;
    if (key === "finance") return of(name).money;
    if (key === "sales") return of(name).clients;
    if (key === "docs") return of(name).docs;
    const project = w.projects[PROJECTS.indexOf(key as (typeof PROJECTS)[number])]!;
    return project.lead === name || project.members.includes(name);
  };
  const runs = (key: ScopeKey, name: Name) =>
    inScope(key, name) && (top(name) || key.startsWith("own:"));
  const members = (key: ScopeKey) => NAMES.filter((name) => inScope(key, name));
  /** Everyone in `to` is in `from` whoever the people are: out of the company, or up to the owners. */
  const within = (from: ScopeKey, to: ScopeKey) =>
    from === to ||
    (!to.startsWith("own:") &&
      to !== "company" &&
      (from === "company" || (to === "owners" && !from.startsWith("own:") && from !== "owners")));
  const shared = (people: ReadonlyArray<Name>) =>
    people.length === 0
      ? []
      : SCOPE_KEYS.filter((key) => people.every((name) => inScope(key, name)));
  return { top, inScope, runs, members, shared, within };
};

let companies = 0;
const install = (w: World) =>
  Effect.gen(function* () {
    companies += 1;
    const tag = `w${companies}`;
    const seeded = yield* seedCompany(
      tag,
      NAMES.map((id, at) => ({ id, ...peopleOf(w)[at]! })),
    );
    for (const [at, id] of PROJECTS.entries())
      yield* seeded.addRecord({
        id,
        list: "projects",
        owner: w.projects[at]!.lead,
        fields: { members: w.projects[at]!.members.map((name) => `person:${seeded.person(name)}`) },
      });
    yield* seeded.scopes.syncMemberships(seeded.orgId);
    const scope = (key: ScopeKey): AvalonScopeId =>
      key === "owners"
        ? AVALON_SCOPE_OWNERS
        : key === "company"
          ? AVALON_SCOPE_COMPANY
          : key === "finance"
            ? FINANCE
            : key === "sales"
              ? SALES
              : key === "docs"
                ? DOCS
                : key.startsWith("own:")
                  ? avalonPrivateScopeId(seeded.person(key.slice(4)))
                  : avalonProjectScopeId(seeded.record(key));
    for (const [at, key] of w.entries.entries())
      yield* seeded.addRecord({
        id: `e${at}`,
        list: "docs",
        ...(key === null ? {} : { scope: scope(key) }),
      });
    return { ...seeded, scope };
  });

layer(scopesLayer)("access scopes", (it) => {
  it.effect.prop(
    "people read by scope exactly what the model says every one of them reads",
    [world],
    ([w]) =>
      Effect.gen(function* () {
        const s = yield* install(w);
        const model = modelOf(w);
        const sorted = (keys: ReadonlyArray<ScopeKey>) => keys.map(s.scope).toSorted();
        const entries = (keys: ReadonlyArray<ScopeKey>) =>
          w.entries.flatMap((key, at) => (key !== null && keys.includes(key) ? [`e${at}`] : []));

        for (const name of NAMES) {
          const mine = model.shared([name]);
          assert.deepStrictEqual(
            [...(yield* s.scopes.scopesOfPerson(s.orgId, s.person(name)))].toSorted(),
            sorted(mine),
            name,
          );
          // Their own scope is theirs alone: no one else's is ever in what they read.
          assert.isFalse(mine.some((key) => key.startsWith("own:") && key !== `own:${name}`));
          assert.deepStrictEqual(
            (yield* s.readBy([name])).filter((id) => id.startsWith("e")),
            entries(mine).toSorted(),
          );
        }

        for (const turn of w.turns) {
          const together = model.shared(turn.people);
          const read = yield* s.scopes.effectiveTurnScopes(s.orgId, {
            people: turn.people.map(s.person),
          });
          assert.deepStrictEqual([...read].toSorted(), sorted(together));
          // Nothing any one of them lacks, and nothing at all with someone removed among them.
          for (const name of turn.people)
            for (const key of together) assert.isTrue(model.inScope(key, name));
          assert.deepStrictEqual(
            (yield* s.readBy(turn.people)).filter((id) => id.startsWith("e")),
            entries(together).toSorted(),
          );

          if (turn.chat === null) continue;
          const readers = model.members(turn.chat);
          const inChat = yield* s.scopes.effectiveTurnScopes(s.orgId, {
            people: turn.people.map(s.person),
            chatScopeId: s.scope(turn.chat),
          });
          assert.deepStrictEqual(
            [...inChat].toSorted(),
            sorted(
              // Nobody asking, or a chat nobody reads, opens nothing.
              turn.people.length === 0 || readers.length === 0
                ? []
                : model.shared([...new Set([...turn.people, ...readers])]),
            ),
          );
          for (const scope of inChat) assert.isTrue(read.has(scope));
        }

        // The same sync again changes no row.
        const before = yield* s.members;
        yield* s.scopes.syncMemberships(s.orgId);
        assert.deepStrictEqual(yield* s.members, before);
      }),
  );

  it.effect.prop(
    "a move happens exactly when the model allows it: sight, authority, and a tap to widen",
    [world],
    ([w]) =>
      Effect.gen(function* () {
        const s = yield* install(w);
        const model = modelOf(w);
        const placed = [...w.entries];
        const lead = AvalonAgentId.make("scopes-lead");
        for (const move of w.moves) {
          const at = Number(move.entry) % placed.length;
          const from = placed[at]!;
          const by = move.as === "agent" ? move.by : move.by.slice(0, 1);
          const actor =
            move.as === "agent"
              ? { _tag: "agent" as const, agentId: lead, people: by.map(s.person) }
              : by[0] === undefined
                ? undefined
                : {
                    _tag: "person" as const,
                    personId: s.person(by[0]),
                    ownTap: move.as === "tap",
                  };
          if (actor === undefined) continue;
          const exit = yield* Effect.exit(
            s.scopes.transferScope(s.orgId, actor, {
              table: s.tableOf(`e${at}`),
              entityId: s.record(`e${at}`),
              nextScopeId: s.scope(move.to),
            }),
          );
          const now = yield* s.scopeOf(s.tableOf(`e${at}`), s.record(`e${at}`));
          const sees = from !== null && by.length > 0 && by.every((n) => model.inScope(from, n));
          const same = from === move.to;
          // Widening is by how the two scopes are made as well as by who is in them today: the
          // same people in both is no reason to skip the tap.
          const widened =
            from !== null &&
            (!model.within(from, move.to) ||
              model.members(move.to).some((name) => !model.members(from).includes(name)));
          const allowed =
            sees &&
            (same ||
              (from !== null &&
                by.every((name) => model.runs(from, name)) &&
                !move.to.startsWith("own:") &&
                by.every((name) => model.inScope(move.to, name)) &&
                (!widened || move.as === "tap")));
          assert.strictEqual(Exit.isSuccess(exit), allowed, JSON.stringify({ move, from }));
          if (Exit.isFailure(exit)) {
            assert.strictEqual(now, from === null ? null : s.scope(from));
            continue;
          }
          assert.strictEqual(now, s.scope(move.to));
          assert.strictEqual(exit.value.widened, !same && widened);
          // Whatever the model said: nobody new without a person's tap, and nobody loses it who
          // was not asked through someone in charge. The owner level never loses what it had.
          if (!same && widened) assert.strictEqual(move.as, "tap");
          if (!same) assert.isTrue(from !== null && by.every((name) => model.runs(from, name)));
          if (from !== null && !from.startsWith("own:"))
            for (const name of NAMES)
              if (model.top(name)) assert.isTrue(model.inScope(move.to, name));
          placed[at] = move.to;
        }
      }),
  );
});
