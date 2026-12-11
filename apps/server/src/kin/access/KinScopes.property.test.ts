import { assert, it, layer } from "@effect/vitest";
import {
  KIN_SCOPE_COMPANY,
  KIN_SCOPE_OWNERS,
  KinAgentId,
  KinPersonId,
  KinRecordId,
  type KinScopeId,
  kinDeptScopeId,
  kinPrivateScopeId,
  kinProjectScopeId,
  parseKinScopeId,
} from "@t3tools/contracts";
import * as Arbitrary from "effect/Arbitrary";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import { scopesLayer, seedCompany } from "./KinScopes.testkit.ts";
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

const FINANCE = kinDeptScopeId("finance");
const SALES = kinDeptScopeId("sales");
const DOCS = kinDeptScopeId("docs");
const isPrivate = (scope: KinScopeId) => parseKinScopeId(scope)?.kind === "private";

// Where existing things start: the rules alone, over every combination of facts.

const recordFacts = Arbitrary.all({
  registerId: pick(["work", "milestones", "docs", "projects", "clients", "deals", "invoices"]),
  privateTo: pickOrNull(["ada", "bo"]),
  bank: flag,
  labelled: flag,
  ownersDoc: flag,
  draft: flag,
  money: flag,
  teamList: flag,
  teamShared: flag,
  companyHome: flag,
  projectId: pickOrNull(["p1"]),
  hasClient: flag,
});

it.prop(
  "an entry that is labelled, owner-only, the bank's or money never starts in the company",
  [recordFacts],
  ([raw]) => {
    const facts = {
      ...raw,
      privateTo: raw.privateTo === null ? null : KinPersonId.make(raw.privateTo),
      projectId: raw.projectId === null ? null : KinRecordId.make(raw.projectId),
    };
    const scope = recordScope(KinRecordId.make("r1"), facts);
    const closed = facts.bank || facts.labelled || facts.ownersDoc || facts.draft;
    if (facts.privateTo !== null) assert.strictEqual(scope, kinPrivateScopeId(facts.privateTo));
    else {
      assert.isFalse(isPrivate(scope));
      if (closed) assert.strictEqual(scope, KIN_SCOPE_OWNERS);
      else if (facts.money) assert.include([FINANCE, KIN_SCOPE_OWNERS], scope);
    }
    if (scope === KIN_SCOPE_COMPANY) {
      assert.isFalse(closed || facts.money || facts.privateTo !== null);
      assert.isTrue(facts.teamList || facts.teamShared || facts.companyHome);
    }
    // Being filed under a project opens a project's scope only to what nothing above closed.
    if (parseKinScopeId(scope)?.kind === "project" && facts.registerId !== "projects")
      assert.isTrue(facts.projectId !== null && !closed && !facts.money);
  },
);

const SCOPES = {
  company: KIN_SCOPE_COMPANY,
  owners: KIN_SCOPE_OWNERS,
  finance: FINANCE,
  sales: SALES,
  project: kinProjectScopeId(KinRecordId.make("p1")),
} as const;
const scopeKeyOrNull = pickOrNull(["company", "owners", "finance", "sales", "project"]);
const GATES = ["project:p1", "client:c1~F-2", "task:t1"] as const;
const node = Arbitrary.all({
  audience: pickOrNull(["team", "owners"]),
  ownersOnly: flag,
  role: pickOrNull(["money", "mail", "found", "company", ...GATES]),
  trashed: flag,
});
const fileFacts = Arbitrary.all({
  chain: Arbitrary.array(node, { maxLength: 4 }),
  broken: flag,
  untrusted: flag,
  doc: pick(["none", "unscoped", "private", "company", "owners", "finance", "sales", "project"]),
  gates: Arbitrary.all([scopeKeyOrNull, scopeKeyOrNull, scopeKeyOrNull]),
});

it.prop(
  "a file never starts wider than its doc, its folders or what they stand for",
  [fileFacts],
  ([raw]) => {
    const own = kinPrivateScopeId(KinPersonId.make("ada"));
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
    const scope = fileScope({ chain, untrusted: raw.untrusted, docScope, gateScope: gateOf });

    if (chain === null || docScope === null) return assert.strictEqual(scope, KIN_SCOPE_OWNERS);
    // Only a person's own doc is ever private, and it stays theirs wherever it is filed.
    assert.strictEqual(isPrivate(scope), docScope === own);
    if (docScope === own) return assert.strictEqual(scope, own);
    if (docScope !== undefined) assert.strictEqual(narrowerScope(scope, docScope), scope);
    const roles = chain.flatMap((one) => (one.role === null ? [] : [one.role.split("~")[0]!]));
    for (const role of roles)
      if (/^(?:client|project|task):/.test(role))
        assert.strictEqual(narrowerScope(scope, gateOf(role) ?? KIN_SCOPE_OWNERS), scope);
    if (
      chain.some((one) => one.trashed || one.audience === "owners") ||
      roles.some((role) => role === "mail" || role === "found")
    )
      assert.strictEqual(scope, KIN_SCOPE_OWNERS);
    if (chain.some((one) => one.ownersOnly)) {
      assert.include([FINANCE, KIN_SCOPE_OWNERS], scope);
      if (raw.untrusted || !roles.includes("money")) assert.strictEqual(scope, KIN_SCOPE_OWNERS);
    }
  },
);

const chatFacts = Arbitrary.all({
  kind: pick(["direct", "team_group", "project_group", "router"]),
  people: Arbitrary.array(pick(["ada", "bo", "cy"]), { maxLength: 4 }),
  task: pick(["none", "unscoped", "company", "owners", "finance", "sales", "project"]),
});

it.prop("a chat starts as one person's own, its task's, or the owners'", [chatFacts], ([raw]) => {
  const people = raw.people.map((id) => KinPersonId.make(id));
  const taskScope =
    raw.task === "none" ? undefined : raw.task === "unscoped" ? null : SCOPES[raw.task];
  const scope = chatScope({ kind: raw.kind, people, taskScope });
  const distinct = [...new Set(people)];
  if (raw.kind === "direct")
    assert.strictEqual(
      scope,
      distinct.length === 1 ? kinPrivateScopeId(distinct[0]!) : KIN_SCOPE_OWNERS,
    );
  else assert.strictEqual(scope, taskScope ?? KIN_SCOPE_OWNERS);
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
    inScope(key, name) &&
    (top(name) ||
      key.startsWith("own:") ||
      w.projects[PROJECTS.indexOf(key as (typeof PROJECTS)[number])]?.lead === name);
  const members = (key: ScopeKey) => NAMES.filter((name) => inScope(key, name));
  const shared = (people: ReadonlyArray<Name>) =>
    people.length === 0
      ? []
      : SCOPE_KEYS.filter((key) => people.every((name) => inScope(key, name)));
  return { top, inScope, runs, members, shared };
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
    const scope = (key: ScopeKey): KinScopeId =>
      key === "owners"
        ? KIN_SCOPE_OWNERS
        : key === "company"
          ? KIN_SCOPE_COMPANY
          : key === "finance"
            ? FINANCE
            : key === "sales"
              ? SALES
              : key === "docs"
                ? DOCS
                : key.startsWith("own:")
                  ? kinPrivateScopeId(seeded.person(key.slice(4)))
                  : kinProjectScopeId(seeded.record(key));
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
    "no move lets anyone new in without a person's tap and authority, and never an agent's",
    [world],
    ([w]) =>
      Effect.gen(function* () {
        const s = yield* install(w);
        const model = modelOf(w);
        const placed = [...w.entries];
        const lead = KinAgentId.make("scopes-lead");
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
              table: "kin_records",
              entityId: s.record(`e${at}`),
              nextScopeId: s.scope(move.to),
            }),
          );
          const now = yield* s.scopeOf("kin_records", s.record(`e${at}`));
          if (Exit.isFailure(exit)) {
            assert.strictEqual(now, from === null ? null : s.scope(from));
            continue;
          }
          assert.strictEqual(now, s.scope(move.to));
          // It moved, so: they all saw it; anyone it changed sight for had someone in charge
          // asking; and anyone new came in by a person's own tap.
          assert.isTrue(from !== null && by.length > 0);
          if (from === null) continue;
          assert.isTrue(by.every((name) => model.inScope(from, name)));
          const had = model.members(from);
          const has = model.members(move.to);
          const widened = has.some((name) => !had.includes(name));
          const changed = widened || had.some((name) => !has.includes(name));
          assert.strictEqual(exit.value.widened, widened);
          if (changed) assert.isTrue(by.every((name) => model.runs(from, name)));
          if (widened) assert.strictEqual(move.as, "tap");
          placed[at] = move.to;
        }
      }),
  );
});
