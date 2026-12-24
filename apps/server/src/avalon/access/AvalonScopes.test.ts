import { assert, it } from "@effect/vitest";
import {
  AVALON_SCOPE_COMPANY,
  AVALON_SCOPE_OWNERS,
  AvalonAgentId,
  AvalonDeptSlug,
  type AvalonScopeId,
  avalonDeptScopeId,
  avalonPrivateScopeId,
  avalonProjectScopeId,
  avalonScopeIdFor,
  parseAvalonScopeId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { scopesLayer, seedCompany, type PersonSeed } from "./AvalonScopes.testkit.ts";
import * as Scopes from "./AvalonScopes.ts";
import { editRecord, holdRoles } from "./studio.testkit.ts";

// Invented company: Odile owns it, Casper co-owns, Fenn has Money, Sana has Clients, Tove leads
// the Harbor project, Ravi is on it, Bram has no place, and Gale's access was removed.
const PEOPLE: ReadonlyArray<PersonSeed> = [
  { id: "odile", access: "owner" },
  { id: "casper", access: "co_owner" },
  { id: "fenn", access: "member", money: true },
  { id: "sana", access: "member", clients: true },
  { id: "tove", access: "member" },
  { id: "ravi", access: "member" },
  { id: "bram", access: "member" },
  { id: "gale", access: "member", money: true },
];
const FINANCE = avalonDeptScopeId("finance");
const SALES = avalonDeptScopeId("sales");
const DOCS = avalonDeptScopeId("docs");

const company = (tag: string) =>
  Effect.gen(function* () {
    const world = yield* seedCompany(tag, PEOPLE);
    yield* world.addHome("harbor", "projects", {
      lead: world.person("tove"),
      crew: [world.person("ravi"), world.person("gale")],
    });
    yield* world.leave("gale");
    yield* world.scopes.syncMemberships(world.orgId);
    yield* world.scopes.openWithRecord(world.orgId, world.record("harbor"));
    const harbor = avalonProjectScopeId(world.record("harbor"));
    const own = (id: string) => avalonPrivateScopeId(world.person(id));
    const scopesOf = (id: string) =>
      world.scopes
        .scopesOfPerson(world.orgId, world.person(id))
        .pipe(Effect.map((scopes) => [...scopes].toSorted()));
    return { ...world, harbor, own, scopesOf };
  });

const sorted = (scopes: ReadonlyArray<AvalonScopeId>) => scopes.toSorted();
const refusal = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.flip(effect).pipe(
    Effect.map((error) => {
      const { reason, message } = error as { reason?: string; message?: string };
      return { reason, message };
    }),
  );

it.effect("a scope id is one of five forms, and anything else names no scope", () =>
  Effect.gen(function* () {
    const { person, record } = yield* seedCompany("ids", PEOPLE);
    for (const ref of [
      { kind: "owners" },
      { kind: "company" },
      { kind: "private", personId: person("fenn") },
      { kind: "project", projectId: record("harbor") },
    ] as const)
      assert.deepStrictEqual(parseAvalonScopeId(avalonScopeIdFor(ref)), ref);
    assert.deepStrictEqual(parseAvalonScopeId(FINANCE), {
      kind: "dept",
      slug: AvalonDeptSlug.make("finance"),
    });
    for (const bad of [
      "",
      "owner",
      "company:x",
      "private:",
      "private: fenn",
      "dept:Finance",
      "dept:",
      "team:eng",
      "project:",
      // An id cut short at a NUL, or split by a line or a space, would name someone else.
      "private:ada\u0000evil",
      "private:ada\nbo",
      "private:ada bo",
      "project:p\u00001",
      "project:p 1",
      "dept:fin\tance",
    ])
      assert.isUndefined(parseAvalonScopeId(bad), bad);
  }).pipe(Effect.provide(scopesLayer)),
);

it.effect("puts each person in the scopes their level, places and projects give them", () =>
  Effect.gen(function* () {
    const w = yield* company("sync");
    const everything = sorted([
      AVALON_SCOPE_COMPANY,
      AVALON_SCOPE_OWNERS,
      FINANCE,
      SALES,
      DOCS,
      w.harbor,
    ]);
    assert.deepStrictEqual(yield* w.scopesOf("odile"), sorted([...everything, w.own("odile")]));
    assert.deepStrictEqual(yield* w.scopesOf("casper"), sorted([...everything, w.own("casper")]));
    assert.deepStrictEqual(
      yield* w.scopesOf("fenn"),
      sorted([AVALON_SCOPE_COMPANY, FINANCE, w.own("fenn")]),
    );
    assert.deepStrictEqual(
      yield* w.scopesOf("sana"),
      sorted([AVALON_SCOPE_COMPANY, SALES, w.own("sana")]),
    );
    assert.deepStrictEqual(
      yield* w.scopesOf("tove"),
      sorted([AVALON_SCOPE_COMPANY, w.harbor, w.own("tove")]),
    );
    assert.deepStrictEqual(
      yield* w.scopesOf("ravi"),
      sorted([AVALON_SCOPE_COMPANY, w.harbor, w.own("ravi")]),
    );
    assert.deepStrictEqual(
      yield* w.scopesOf("bram"),
      sorted([AVALON_SCOPE_COMPANY, w.own("bram")]),
    );
    // Removed: no scope and no membership row, though she was on the project and had Money.
    assert.deepStrictEqual(yield* w.scopesOf("gale"), []);
    const rows = yield* w.members;
    assert.isFalse(rows.some((row) => row.personId === w.person("gale")));
    // A project's lead is one of its people: a member of its scope, as they are.
    const role = (scope: AvalonScopeId, id: string) =>
      rows.find((row) => row.scopeId === scope && row.personId === w.person(id))?.role;
    assert.strictEqual(role(w.harbor, "tove"), "member");
    assert.strictEqual(role(w.harbor, "ravi"), "member");
    assert.strictEqual(role(w.harbor, "odile"), "admin");
    assert.strictEqual(role(AVALON_SCOPE_COMPANY, "bram"), "member");

    // The same again changes nothing, not even when each row was made.
    const before = yield* w.sql`SELECT * FROM avalon_scope_members WHERE org_id = ${w.orgId}
      ORDER BY scope_id, person_id`;
    const scopes = yield* w.scopes.ensureOrgScopes(w.orgId);
    yield* w.scopes.syncMemberships(w.orgId);
    assert.deepStrictEqual(
      yield* w.sql`SELECT * FROM avalon_scope_members WHERE org_id = ${w.orgId}
        ORDER BY scope_id, person_id`,
      before,
    );
    assert.deepStrictEqual(yield* w.scopes.ensureOrgScopes(w.orgId), scopes);
    assert.isFalse(scopes.some((scope) => scope.scopeId === w.own("gale")));
  }).pipe(Effect.provide(scopesLayer)),
);

it.effect("follows a change of level, place, project and access on the next sync", () =>
  Effect.gen(function* () {
    const w = yield* company("resync");
    yield* w.sql`UPDATE avalon_people SET sees_money = 0 WHERE person_id = ${w.person("fenn")}`;
    yield* w.sql`UPDATE avalon_people SET access = 'member' WHERE person_id = ${w.person("casper")}`;
    yield* w.sql`UPDATE avalon_people SET removed_at = 1 WHERE person_id = ${w.person("ravi")}`;
    yield* editRecord(w.orgId, w.record("harbor"), { lead: w.person("bram") });
    // A person let into a scope by hand stays through a sync, but never past their removal,
    // into the owners, or into someone else's own scope.
    const grant = (scope: AvalonScopeId, id: string) =>
      w.sql`INSERT INTO avalon_scope_members (org_id, scope_id, person_id, role, granted_at, granted_by)
        VALUES (${w.orgId}, ${scope}, ${w.person(id)}, 'member', 1, ${w.person("odile")})`;
    yield* grant(FINANCE, "sana");
    yield* grant(SALES, "ravi");
    yield* grant(AVALON_SCOPE_OWNERS, "sana");
    yield* grant(w.own("fenn"), "sana");
    yield* w.scopes.syncMemberships(w.orgId);

    assert.deepStrictEqual(
      yield* w.scopesOf("fenn"),
      sorted([AVALON_SCOPE_COMPANY, w.own("fenn")]),
    );
    assert.deepStrictEqual(
      yield* w.scopesOf("casper"),
      sorted([AVALON_SCOPE_COMPANY, w.own("casper")]),
    );
    assert.deepStrictEqual(yield* w.scopesOf("ravi"), []);
    assert.deepStrictEqual(
      yield* w.scopesOf("tove"),
      sorted([AVALON_SCOPE_COMPANY, w.own("tove")]),
    );
    assert.deepStrictEqual(
      yield* w.scopesOf("bram"),
      sorted([AVALON_SCOPE_COMPANY, w.harbor, w.own("bram")]),
    );
    assert.deepStrictEqual(
      yield* w.scopesOf("sana"),
      sorted([AVALON_SCOPE_COMPANY, FINANCE, SALES, w.own("sana")]),
    );
    assert.isFalse((yield* w.members).some((row) => row.personId === w.person("ravi")));
  }).pipe(Effect.provide(scopesLayer)),
);

it.effect("a grant keeps the role it was given through a promotion and back", () =>
  Effect.gen(function* () {
    const w = yield* company("ratchet");
    const grant = (scope: AvalonScopeId, id: string) =>
      w.sql`INSERT INTO avalon_scope_members (org_id, scope_id, person_id, role, granted_at, granted_by)
        VALUES (${w.orgId}, ${scope}, ${w.person(id)}, 'member', 1, ${w.person("odile")})`;
    const rows = (id: string) =>
      w.sql<{ scope: string; role: string | null; derived: string | null; by: string | null }>`
        SELECT scope_id AS scope, role, derived_role AS derived, granted_by AS "by"
        FROM avalon_scope_members WHERE org_id = ${w.orgId} AND person_id = ${w.person(id)}
          AND scope_id IN ${w.sql.in([FINANCE, w.harbor])} ORDER BY scope_id`;
    const runs = (scope: AvalonScopeId, id: string) =>
      w.members.pipe(
        Effect.map(
          (all) => all.find((row) => row.scopeId === scope && row.personId === w.person(id))?.role,
        ),
      );
    const level = (id: string, access: string) =>
      w.sql`UPDATE avalon_people SET access = ${access} WHERE person_id = ${w.person(id)}`;
    const leads = (id: string) => editRecord(w.orgId, w.record("harbor"), { lead: w.person(id) });
    yield* grant(FINANCE, "sana");
    yield* grant(w.harbor, "bram");
    yield* w.scopes.syncMemberships(w.orgId);
    const granted = [
      { scope: FINANCE, role: "member", derived: null, by: w.person("odile") },
      { scope: w.harbor, role: "member", derived: null, by: w.person("odile") },
    ];
    assert.deepStrictEqual(yield* rows("sana"), granted.slice(0, 1));
    assert.deepStrictEqual(yield* rows("bram"), granted.slice(1));

    // Sana becomes a co-owner and runs the scope while that lasts; Bram leading it is a label.
    yield* level("sana", "co_owner");
    yield* leads("bram");
    yield* w.scopes.syncMemberships(w.orgId);
    assert.strictEqual(yield* runs(FINANCE, "sana"), "admin");
    assert.strictEqual(yield* runs(w.harbor, "bram"), "member");
    assert.strictEqual(yield* runs(w.harbor, "sana"), "admin");
    assert.strictEqual(yield* runs(w.harbor, "tove"), undefined);
    // What the owner gave by hand is still what it was.
    assert.deepStrictEqual(
      (yield* rows("sana")).find((row) => row.scope === FINANCE),
      { ...granted[0]!, derived: "admin" },
    );

    // Both step back: the grants are members again, and nothing derived is left behind.
    yield* level("sana", "member");
    yield* leads("tove");
    yield* w.scopes.syncMemberships(w.orgId);
    assert.deepStrictEqual(yield* rows("sana"), granted.slice(0, 1));
    assert.deepStrictEqual(yield* rows("bram"), granted.slice(1));
    assert.strictEqual(yield* runs(FINANCE, "sana"), "member");
    assert.strictEqual(yield* runs(w.harbor, "bram"), "member");
    assert.strictEqual(yield* runs(w.harbor, "tove"), "member");
    assert.deepStrictEqual(
      yield* refusal(
        w.scopes.transferScope(
          w.orgId,
          { _tag: "person", personId: w.person("sana"), ownTap: true },
          {
            table: "avalon_files",
            entityId: yield* w
              .addFile({ id: "ledger" })
              .pipe(
                Effect.tap(
                  (id) =>
                    w.sql`UPDATE avalon_files SET scope_id = ${FINANCE} WHERE file_id = ${id}`,
                ),
              ),
            nextScopeId: AVALON_SCOPE_COMPANY,
          },
        ),
      ),
      {
        reason: "not_allowed",
        message: "Only an owner or whoever runs this space can change who sees this.",
      },
    );
  }).pipe(Effect.provide(scopesLayer)),
);

it.effect("the rule answers yes or no, never unknown, and seeks rows by their scope", () =>
  Effect.gen(function* () {
    const w = yield* company("rule");
    yield* w.addDoc({ id: "handbook", scope: AVALON_SCOPE_COMPANY });
    yield* w.addDoc({ id: "unscoped" });
    const answers = (people: ReadonlyArray<string>) =>
      w.sql<{ id: string; yes: number | null; no: number | null }>`SELECT r.record_id AS id,
          ${Scopes.inViewerScopesSql(w.sql, w.orgId, people.map(w.person), w.sql`r.scope_id`)} AS yes,
          NOT ${Scopes.inViewerScopesSql(w.sql, w.orgId, people.map(w.person), w.sql`r.scope_id`)} AS no
        FROM avalon_docs r WHERE r.org_id = ${w.orgId}
          AND r.record_id IN ${w.sql.in([w.record("handbook"), w.record("unscoped")])}
        ORDER BY r.record_id`;
    const shut = { yes: 0, no: 1 };
    // A row with no scope, people in no scope at all, and nobody: each a plain no, so asking
    // for what someone can't read finds it.
    assert.deepStrictEqual(yield* answers(["bram"]), [
      { id: w.record("handbook"), yes: 1, no: 0 },
      { id: w.record("unscoped"), ...shut },
    ]);
    for (const people of [["gale"], ["nobody"], ["bram", "gale"], []])
      assert.deepStrictEqual(yield* answers(people), [
        { id: w.record("handbook"), ...shut },
        { id: w.record("unscoped"), ...shut },
      ]);
    const plan = yield* w.sql<{ detail: string }>`EXPLAIN QUERY PLAN
      SELECT r.record_id FROM avalon_docs r INDEXED BY idx_avalon_docs_scope
      WHERE r.org_id = ${w.orgId}
        AND ${Scopes.inViewerScopesSql(w.sql, w.orgId, [w.person("bram")], w.sql`r.scope_id`)}`;
    assert.isTrue(
      plan.some((step) => /SEARCH r USING .*\(org_id=\? AND scope_id=\?\)/.test(step.detail)),
      JSON.stringify(plan),
    );
  }).pipe(Effect.provide(scopesLayer)),
);

it.effect("each of the five kinds is read only by the people in it", () =>
  Effect.gen(function* () {
    const w = yield* company("kinds");
    yield* w.addDoc({ id: "fenn-note", scope: w.own("fenn") });
    yield* w.addDoc({ id: "odile-note", scope: w.own("odile") });
    yield* w.addDoc({ id: "payroll", scope: AVALON_SCOPE_OWNERS });
    // Both filed under the Harbor project: being on the project opens neither.
    yield* w.addDoc({ id: "invoice", project: "harbor", scope: FINANCE });
    yield* w.addDoc({ id: "terms", project: "harbor", scope: AVALON_SCOPE_OWNERS });
    yield* w.addDoc({ id: "lead", scope: SALES });
    yield* w.addDoc({ id: "task", project: "harbor", scope: w.harbor });
    yield* w.addDoc({ id: "handbook", scope: AVALON_SCOPE_COMPANY });
    yield* w.addDoc({ id: "unscoped" });
    yield* w.addDoc({ id: "gale-note", scope: w.own("gale") });

    const ownerLevel = ["handbook", "invoice", "lead", "payroll", "task", "terms"];
    // Even the owner reads no one else's own scope; a co-owner not the owner's.
    assert.deepStrictEqual(yield* w.readBy(["odile"]), [...ownerLevel, "odile-note"].toSorted());
    assert.deepStrictEqual(yield* w.readBy(["casper"]), ownerLevel);
    assert.deepStrictEqual(yield* w.readBy(["fenn"]), ["fenn-note", "handbook", "invoice"]);
    assert.deepStrictEqual(yield* w.readBy(["sana"]), ["handbook", "lead"]);
    assert.deepStrictEqual(yield* w.readBy(["tove"]), ["handbook", "task"]);
    assert.deepStrictEqual(yield* w.readBy(["ravi"]), ["handbook", "task"]);
    assert.deepStrictEqual(yield* w.readBy(["bram"]), ["handbook"]);
    // Removed, unknown and nobody at all read nothing; nothing reads a row with no scope.
    assert.deepStrictEqual(yield* w.readBy(["gale"]), []);
    assert.deepStrictEqual(yield* w.readBy(["nobody"]), []);
    assert.deepStrictEqual(yield* w.readBy([]), []);
  }).pipe(Effect.provide(scopesLayer)),
);

it.effect("several people read only what every one of them reads", () =>
  Effect.gen(function* () {
    const w = yield* company("turn");
    yield* w.addDoc({ id: "invoice", scope: FINANCE });
    yield* w.addDoc({ id: "task", scope: w.harbor });
    yield* w.addDoc({ id: "handbook", scope: AVALON_SCOPE_COMPANY });
    yield* w.addDoc({ id: "payroll", scope: AVALON_SCOPE_OWNERS });
    yield* w.addDoc({ id: "fenn-note", scope: w.own("fenn") });
    const turn = (people: ReadonlyArray<string>, chatScopeId?: AvalonScopeId) =>
      w.scopes
        .effectiveTurnScopes(w.orgId, { people: people.map(w.person), chatScopeId })
        .pipe(Effect.map((scopes) => [...scopes].toSorted()));

    assert.deepStrictEqual(yield* turn(["odile", "fenn"]), sorted([AVALON_SCOPE_COMPANY, FINANCE]));
    assert.deepStrictEqual(yield* w.readBy(["odile", "fenn"]), ["handbook", "invoice"]);
    assert.deepStrictEqual(yield* turn(["tove", "ravi"]), sorted([AVALON_SCOPE_COMPANY, w.harbor]));
    assert.deepStrictEqual(yield* w.readBy(["tove", "ravi"]), ["handbook", "task"]);
    assert.deepStrictEqual(yield* turn(["fenn", "tove"]), [AVALON_SCOPE_COMPANY]);
    assert.deepStrictEqual(yield* w.readBy(["fenn", "tove"]), ["handbook"]);
    assert.deepStrictEqual(
      yield* turn(["odile", "casper"]),
      sorted([AVALON_SCOPE_COMPANY, AVALON_SCOPE_OWNERS, FINANCE, SALES, DOCS, w.harbor]),
    );
    // The same person twice is one person.
    assert.deepStrictEqual(yield* turn(["fenn", "fenn"]), yield* w.scopesOf("fenn"));
    assert.deepStrictEqual(yield* w.readBy(["fenn", "fenn"]), yield* w.readBy(["fenn"]));

    // Anyone removed or unknown among them, or nobody, leaves nothing.
    for (const people of [["odile", "gale"], ["gale"], ["odile", "nobody"], []]) {
      assert.deepStrictEqual(yield* turn(people), []);
      assert.deepStrictEqual(yield* w.readBy(people), []);
    }

    // Access removed since the last sync: the rows are still there and already open nothing.
    yield* w.sql`UPDATE avalon_people SET removed_at = 1 WHERE person_id = ${w.person("ravi")}`;
    assert.isTrue((yield* w.members).some((row) => row.personId === w.person("ravi")));
    assert.deepStrictEqual(yield* w.scopesOf("ravi"), []);
    assert.deepStrictEqual(yield* w.readBy(["ravi"]), []);
    assert.deepStrictEqual(yield* turn(["tove", "ravi"]), []);
    assert.deepStrictEqual(yield* w.readBy(["tove", "ravi"]), []);
    assert.deepStrictEqual(
      yield* turn(["tove"], w.harbor),
      sorted([AVALON_SCOPE_COMPANY, w.harbor]),
    );
    assert.deepStrictEqual(
      yield* refusal(
        w.scopes.transferScope(
          w.orgId,
          { _tag: "person", personId: w.person("ravi"), ownTap: true },
          { table: "avalon_docs", entityId: w.record("task"), nextScopeId: w.harbor },
        ),
      ),
      { reason: "not_found", message: "No such item." },
    );
    yield* w.sql`UPDATE avalon_people SET removed_at = NULL WHERE person_id = ${w.person("ravi")}`;

    // In a chat, only what everyone who reads that chat reads too.
    assert.deepStrictEqual(yield* turn(["odile"], AVALON_SCOPE_COMPANY), [AVALON_SCOPE_COMPANY]);
    assert.deepStrictEqual(
      yield* turn(["odile"], w.harbor),
      sorted([AVALON_SCOPE_COMPANY, w.harbor]),
    );
    assert.deepStrictEqual(yield* turn(["odile"], w.own("odile")), yield* w.scopesOf("odile"));
    assert.deepStrictEqual(yield* turn(["fenn"], FINANCE), sorted([AVALON_SCOPE_COMPANY, FINANCE]));
    assert.deepStrictEqual(yield* turn(["fenn"], w.harbor), [AVALON_SCOPE_COMPANY]);
    // A chat nobody reads, and one whose scope does not exist, open nothing.
    assert.deepStrictEqual(yield* turn(["odile"], w.own("gale")), []);
    assert.deepStrictEqual(yield* turn(["odile"], avalonDeptScopeId("eng")), []);
  }).pipe(Effect.provide(scopesLayer)),
);

it.effect("names a scope for what exists, never wider than who reads it today", () =>
  Effect.gen(function* () {
    const w = yield* company("backfill");
    const add = w.addDoc;
    yield* w.addHome("acme", "clients", { account: w.person("sana") });
    yield* w.addHome("vault", "projects");
    yield* w.addHome("task", "tasks", { holder: w.person("bram"), project: w.record("harbor") });
    yield* add({ id: "quote", category: "quote", project: "harbor", shared: true });
    yield* add({ id: "brief", project: "harbor" });
    yield* add({ id: "brief-client", project: "harbor", client: "acme" });
    yield* add({ id: "brief-marked", project: "harbor", sensitive: true, markedBy: "tove" });
    yield* add({ id: "brief-vault", project: "vault", shared: true });
    yield* add({ id: "handbook", fields: { home: "company" } });
    yield* w.addVersion("handbook", 1);
    yield* add({ id: "brief-money", project: "harbor" });
    yield* w.addVersion("brief-money", 1);
    yield* w.addVersion("brief", 1);
    // Shared with the team, and still not the company's: deleted for good from Files, a client
    // that is gone, a file Avalon kept no facts of.
    yield* add({ id: "purged", shared: true });
    yield* w.addPurge("purged");
    yield* add({ id: "orphan-doc", client: "long-gone", shared: true });
    yield* add({ id: "unread-file", shared: true });
    yield* w.addVersion("unread-file", 1, "shared", null);
    // A doc with a newer version than the one its file holds.
    yield* add({ id: "notes", shared: true });
    yield* w.addVersion("notes", 1);
    yield* w.addVersion("notes", 2);
    // Pictures: the company's only when shared and the latest version was made where others read.
    const picture = (id: string, shared: boolean, fields = {}) =>
      add({ id, shared, fields, origin: `picture:${w.record(id)}` });
    yield* picture("pic-open", true);
    yield* w.addVersion("pic-open", 1, "shared");
    yield* picture("pic-kept", true);
    yield* w.addVersion("pic-kept", 1, "shared");
    yield* w.addVersion("pic-kept", 2, "owner_only");
    yield* picture("pic-unshared", false, { home: "company" });
    yield* w.addVersion("pic-unshared", 1, "shared");
    yield* add({ id: "draft", fields: { draftFor: w.person("bram") } });
    yield* add({ id: "client-doc", client: "acme" });
    yield* add({ id: "loose" });
    yield* add({ id: "owner-turn" });
    yield* w.addOwnerOnlyVersion("owner-turn");
    // Mail: a person's own is theirs alone; the company's, and one from two mailboxes, the owners'.
    yield* add({ id: "sana-mail", shared: true });
    yield* w.addMailVersion("sana-mail", 1, "sana");
    yield* add({ id: "gale-mail" });
    yield* w.addMailVersion("gale-mail", 1, "gale");
    yield* add({ id: "company-mail", shared: true });
    yield* w.addMailVersion("company-mail", 1, null);
    yield* add({ id: "mixed-mail", shared: true });
    yield* w.addMailVersion("mixed-mail", 1, "sana");
    yield* w.addMailVersion("mixed-mail", 2, "fenn");

    const root = yield* w.addFile({ id: "root" });
    const companyFolder = yield* w.addFile({
      id: "company",
      parent: root,
      role: "company",
      audience: "team",
    });
    const money = yield* w.addFile({ id: "money", parent: root, role: "money", ownersOnly: true });
    // Money's folder once, given up since: its own mark opens to the owners alone.
    const moneyOld = yield* w.addFile({
      id: "money-old",
      parent: root,
      role: "money~F-1",
      ownersOnly: true,
    });
    const mail = yield* w.addFile({ id: "mail", parent: root, role: "mail", audience: "owners" });
    const clients = yield* w.addFile({
      id: "clients",
      parent: root,
      role: "clients",
      audience: "team",
    });
    const harborFolder = yield* w.addFile({
      id: "harbor",
      parent: clients,
      role: `project:${w.record("harbor")}`,
    });
    const vaultFolder = yield* w.addFile({
      id: "vault",
      parent: clients,
      role: `project:${w.record("vault")}~F-9`,
    });
    const files = {
      plain: yield* w.addFile({ id: "plain", parent: companyFolder, kind: "file" }),
      bill: yield* w.addFile({ id: "bill", parent: money, kind: "file", ownersOnly: true }),
      billFromMail: yield* w.addFile({
        id: "bill-mail",
        parent: money,
        kind: "file",
        untrusted: true,
      }),
      mailed: yield* w.addFile({ id: "mailed", parent: mail, kind: "file" }),
      plan: yield* w.addFile({ id: "plan", parent: harborFolder, kind: "file" }),
      vaulted: yield* w.addFile({ id: "vaulted", parent: vaultFolder, kind: "file" }),
      hidden: yield* w.addFile({
        id: "hidden",
        parent: companyFolder,
        kind: "file",
        audience: "owners",
      }),
      trashed: yield* w.addFile({
        id: "trashed",
        parent: companyFolder,
        kind: "file",
        trashed: true,
      }),
      sanaMail: yield* w.addFile({
        id: "sana-mail",
        parent: companyFolder,
        kind: "file",
        doc: "sana-mail",
        docVersion: 1,
      }),
      handbook: yield* w.addFile({
        id: "handbook",
        parent: mail,
        kind: "file",
        doc: "handbook",
        docVersion: 1,
      }),
      brief: yield* w.addFile({
        id: "brief",
        parent: harborFolder,
        kind: "file",
        doc: "brief",
        docVersion: 1,
      }),
      briefInMoney: yield* w.addFile({
        id: "brief-2",
        parent: money,
        kind: "file",
        doc: "brief-money",
        docVersion: 1,
      }),
      oldBill: yield* w.addFile({ id: "old-bill", parent: moneyOld, kind: "file" }),
      notes: yield* w.addFile({
        id: "notes",
        parent: companyFolder,
        kind: "file",
        doc: "notes",
        docVersion: 1,
      }),
    };
    const orphan = yield* w.addFile({ id: "orphan", parent: companyFolder, kind: "file" });
    yield* w.sql`UPDATE avalon_files SET chain_json = NULL WHERE file_id = ${orphan}`;

    const chats = {
      fenn: yield* w.addChat({ id: "fenn-direct", kind: "direct", people: ["fenn"] }),
      shared: yield* w.addChat({ id: "shared-direct", kind: "direct", people: ["fenn", "odile"] }),
      empty: yield* w.addChat({ id: "empty-direct", kind: "direct", people: [] }),
      group: yield* w.addChat({
        id: "group",
        kind: "team_group",
        people: PEOPLE.map((one) => one.id),
      }),
      task: yield* w.addChat({
        id: "task-chat",
        kind: "team_group",
        people: ["tove"],
        task: "task",
      }),
      taskGone: yield* w.addChat({
        id: "task-gone-chat",
        kind: "team_group",
        people: ["tove"],
        task: "long-gone",
      }),
    };

    // One the backfill must leave alone: it already has a scope.
    yield* add({ id: "placed", shared: true, scope: w.own("bram") });

    // As a host start does it: a scope for each record something is filed under, then the rest.
    yield* w.scopes.syncMemberships(w.orgId);
    const first = yield* w.scopes.backfillEntityScopes(w.orgId);
    assert.deepStrictEqual(first, { docs: 22, files: 23, chats: 6 });

    const at = (id: string) => avalonProjectScopeId(w.record(id));
    const expected: Record<string, AvalonScopeId> = {
      quote: FINANCE,
      brief: w.harbor,
      "brief-client": w.harbor,
      "brief-marked": AVALON_SCOPE_OWNERS,
      // Its Space lets nobody below the owner level open the project.
      "brief-vault": AVALON_SCOPE_OWNERS,
      // Filed under From mail and under Money: read only where its place in Files is.
      handbook: AVALON_SCOPE_OWNERS,
      "brief-money": AVALON_SCOPE_OWNERS,
      purged: AVALON_SCOPE_OWNERS,
      "orphan-doc": AVALON_SCOPE_OWNERS,
      "unread-file": AVALON_SCOPE_OWNERS,
      // Its older file is the owners'; the doc itself is still read at its latest version.
      notes: AVALON_SCOPE_COMPANY,
      "pic-open": AVALON_SCOPE_COMPANY,
      "pic-kept": AVALON_SCOPE_OWNERS,
      "pic-unshared": AVALON_SCOPE_OWNERS,
      draft: AVALON_SCOPE_OWNERS,
      "client-doc": at("acme"),
      loose: AVALON_SCOPE_OWNERS,
      "owner-turn": AVALON_SCOPE_OWNERS,
      "sana-mail": w.own("sana"),
      "gale-mail": w.own("gale"),
      "company-mail": AVALON_SCOPE_OWNERS,
      "mixed-mail": AVALON_SCOPE_OWNERS,
      placed: w.own("bram"),
    };
    for (const [id, scope] of Object.entries(expected))
      assert.strictEqual(yield* w.scopeOf("avalon_docs", w.record(id)), scope, id);

    const file = (id: string) => w.scopeOf("avalon_files", id);
    assert.strictEqual(yield* file(root), AVALON_SCOPE_COMPANY);
    assert.strictEqual(yield* file(files.plain), AVALON_SCOPE_COMPANY);
    assert.strictEqual(yield* file(money), FINANCE);
    assert.strictEqual(yield* file(files.bill), FINANCE);
    assert.strictEqual(yield* file(files.billFromMail), AVALON_SCOPE_OWNERS);
    assert.strictEqual(yield* file(files.mailed), AVALON_SCOPE_OWNERS);
    assert.strictEqual(yield* file(harborFolder), w.harbor);
    assert.strictEqual(yield* file(files.plan), w.harbor);
    assert.strictEqual(yield* file(files.vaulted), at("vault"));
    assert.strictEqual(yield* file(files.hidden), AVALON_SCOPE_OWNERS);
    assert.strictEqual(yield* file(files.trashed), AVALON_SCOPE_OWNERS);
    assert.strictEqual(yield* file(orphan), AVALON_SCOPE_OWNERS);
    // A doc's file starts where the doc did, narrowed by the folders it sits in.
    assert.strictEqual(yield* file(files.sanaMail), w.own("sana"));
    assert.strictEqual(yield* file(files.handbook), AVALON_SCOPE_OWNERS);
    assert.strictEqual(yield* file(files.brief), w.harbor);
    assert.strictEqual(yield* file(files.briefInMoney), AVALON_SCOPE_OWNERS);
    assert.strictEqual(yield* file(moneyOld), AVALON_SCOPE_OWNERS);
    assert.strictEqual(yield* file(files.oldBill), AVALON_SCOPE_OWNERS);
    assert.strictEqual(yield* file(files.notes), AVALON_SCOPE_OWNERS);

    const chat = (id: string) => w.scopeOf("avalon_chats", id);
    assert.strictEqual(yield* chat(chats.fenn), w.own("fenn"));
    assert.strictEqual(yield* chat(chats.shared), AVALON_SCOPE_OWNERS);
    assert.strictEqual(yield* chat(chats.empty), AVALON_SCOPE_OWNERS);
    assert.strictEqual(yield* chat(chats.group), AVALON_SCOPE_OWNERS);
    assert.strictEqual(yield* chat(chats.task), at("task"));
    assert.strictEqual(yield* chat(chats.taskGone), AVALON_SCOPE_OWNERS);

    // What that means for people: Tove leads Harbor and reads none of its money or labels.
    assert.deepStrictEqual(yield* w.readBy(["tove"]), [
      "brief",
      "brief-client",
      "notes",
      "pic-open",
    ]);
    assert.deepStrictEqual(yield* w.readBy(["fenn"]), ["notes", "pic-open", "quote"]);
    assert.deepStrictEqual(yield* w.readBy(["sana"]), [
      "client-doc",
      "notes",
      "pic-open",
      "sana-mail",
    ]);
    // Nobody is in the scope of someone removed, the owner included.
    assert.isFalse(
      (yield* w.readBy(["odile"])).some((id) => id === "gale-mail" || id === "sana-mail"),
    );

    // Again: nothing left to name, and nothing renamed.
    const snapshot = w.sql`SELECT 'd' AS t, record_id AS id, scope_id FROM avalon_docs
        WHERE org_id = ${w.orgId}
      UNION ALL SELECT 'f', file_id, scope_id FROM avalon_files WHERE org_id = ${w.orgId}
      UNION ALL SELECT 'c', chat_id, scope_id FROM avalon_chats WHERE org_id = ${w.orgId}
      ORDER BY 1, 2`;
    const before = yield* snapshot;
    assert.deepStrictEqual(yield* w.scopes.backfillEntityScopes(w.orgId), {
      docs: 0,
      files: 0,
      chats: 0,
    });
    assert.deepStrictEqual(yield* snapshot, before);
    assert.isFalse(before.some((row) => row.scope_id === null));
  }).pipe(Effect.provide(scopesLayer)),
);

it.effect("names every doc of a list longer than one page", () =>
  Effect.gen(function* () {
    const w = yield* company("pages");
    yield* w.sql`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1100)
      INSERT INTO avalon_docs (org_id, record_id, key, title, owner_kind, owner_id,
        team_shared, created_by_kind, origin_key, created_at, updated_at)
      SELECT ${w.orgId}, 'pages-t' || i, 'PG-' || i, 'Note', 'person',
        ${w.person("bram")}, i % 2, 'system', 'seed:pages:' || i, 1, 1 FROM n`;
    assert.deepStrictEqual(yield* w.scopes.backfillEntityScopes(w.orgId), {
      docs: 1100,
      files: 0,
      chats: 0,
    });
    assert.deepStrictEqual(
      yield* w.sql`SELECT scope_id AS scope, COUNT(*) AS rows FROM avalon_docs
        WHERE org_id = ${w.orgId} GROUP BY scope_id ORDER BY scope_id`,
      [
        { scope: AVALON_SCOPE_COMPANY, rows: 550 },
        { scope: AVALON_SCOPE_OWNERS, rows: 550 },
      ],
    );
  }).pipe(Effect.provide(scopesLayer)),
);

it.effect("moving to another scope takes sight, authority, and a person's tap to widen", () =>
  Effect.gen(function* () {
    const w = yield* company("transfer");
    const lead = AvalonAgentId.make("transfer-lead");
    const tap = (id: string) => ({ _tag: "person" as const, personId: w.person(id), ownTap: true });
    const noTap = (id: string) => ({ ...tap(id), ownTap: false });
    const agent = (...people: ReadonlyArray<string>) => ({
      _tag: "agent" as const,
      agentId: lead,
      people: people.map(w.person),
    });
    const move = (
      actor: ReturnType<typeof tap> | ReturnType<typeof agent>,
      id: string,
      nextScopeId: AvalonScopeId,
    ) =>
      w.scopes.transferScope(w.orgId, actor, {
        table: "avalon_docs",
        entityId: w.record(id),
        nextScopeId,
      });
    const scope = (id: string) => w.scopeOf("avalon_docs", w.record(id));
    yield* w.addDoc({ id: "task", scope: w.harbor });
    yield* w.addDoc({ id: "fenn-note", scope: w.own("fenn") });
    yield* w.addDoc({ id: "handbook", scope: AVALON_SCOPE_COMPANY });
    yield* w.addDoc({ id: "unscoped" });

    // An agent never widens, whoever is behind its turn.
    for (const actor of [agent("odile"), agent("odile", "casper")])
      assert.deepStrictEqual(yield* refusal(move(actor, "task", AVALON_SCOPE_COMPANY)), {
        reason: "not_allowed",
        message: "Only a person can let more people see this, with their own tap in Avalon Flow.",
      });
    assert.deepStrictEqual(yield* refusal(move(agent("fenn"), "fenn-note", AVALON_SCOPE_COMPANY)), {
      reason: "not_allowed",
      message: "Only a person can let more people see this, with their own tap in Avalon Flow.",
    });
    // A person widens only by their own tap, and only with authority over where it is.
    assert.deepStrictEqual(yield* refusal(move(noTap("odile"), "task", AVALON_SCOPE_COMPANY)), {
      reason: "not_allowed",
      message: "Letting more people see this takes your own tap in Avalon Flow.",
    });
    assert.deepStrictEqual(yield* refusal(move(tap("ravi"), "task", AVALON_SCOPE_COMPANY)), {
      reason: "not_allowed",
      message: "Only an owner or whoever runs this space can change who sees this.",
    });
    assert.strictEqual(yield* scope("task"), w.harbor);

    // What the asker can't see answers exactly as what isn't there, and so does an unknown scope.
    const missing = { reason: "not_found", message: "No such item." };
    assert.deepStrictEqual(
      yield* refusal(move(tap("odile"), "fenn-note", AVALON_SCOPE_OWNERS)),
      missing,
    );
    assert.deepStrictEqual(
      yield* refusal(move(tap("bram"), "task", AVALON_SCOPE_COMPANY)),
      missing,
    );
    assert.deepStrictEqual(
      yield* refusal(move(tap("odile"), "nothing", AVALON_SCOPE_OWNERS)),
      missing,
    );
    assert.deepStrictEqual(
      yield* refusal(move(tap("odile"), "unscoped", AVALON_SCOPE_OWNERS)),
      missing,
    );
    assert.deepStrictEqual(
      yield* refusal(move(tap("gale"), "handbook", AVALON_SCOPE_OWNERS)),
      missing,
    );
    assert.deepStrictEqual(yield* refusal(move(agent(), "handbook", AVALON_SCOPE_OWNERS)), missing);
    assert.deepStrictEqual(
      yield* refusal(move(agent("odile", "bram"), "task", AVALON_SCOPE_OWNERS)),
      missing,
    );
    assert.deepStrictEqual(
      yield* refusal(move(tap("odile"), "task", avalonDeptScopeId("eng"))),
      missing,
    );
    assert.strictEqual(yield* scope("fenn-note"), w.own("fenn"));

    // The project's lead is no one who runs its scope: their tap or turn moves nothing.
    for (const actor of [tap("tove"), agent("tove")])
      assert.deepStrictEqual(yield* refusal(move(actor, "task", AVALON_SCOPE_COMPANY)), {
        reason: "not_allowed",
        message: "Only an owner or whoever runs this space can change who sees this.",
      });
    assert.deepStrictEqual(yield* move(tap("odile"), "task", AVALON_SCOPE_COMPANY), {
      previousScopeId: w.harbor,
      scopeId: AVALON_SCOPE_COMPANY,
      widened: true,
    });
    // Taking sight away needs authority too, but no tap: an agent may in an owner's turn only.
    assert.deepStrictEqual(yield* refusal(move(tap("bram"), "task", w.own("bram"))), {
      reason: "not_allowed",
      message: "Only an owner or whoever runs this space can change who sees this.",
    });
    assert.deepStrictEqual(
      (yield* refusal(move(agent("odile", "bram"), "task", AVALON_SCOPE_OWNERS))).reason,
      "not_allowed",
    );
    assert.deepStrictEqual(yield* move(agent("odile", "casper"), "task", AVALON_SCOPE_OWNERS), {
      previousScopeId: AVALON_SCOPE_COMPANY,
      scopeId: AVALON_SCOPE_OWNERS,
      widened: false,
    });
    assert.deepStrictEqual(yield* move(noTap("casper"), "task", AVALON_SCOPE_OWNERS), {
      previousScopeId: AVALON_SCOPE_OWNERS,
      scopeId: AVALON_SCOPE_OWNERS,
      widened: false,
    });
    // A person runs their own scope: their tap shares what was theirs alone.
    assert.deepStrictEqual(
      (yield* refusal(move(noTap("fenn"), "fenn-note", FINANCE))).reason,
      "not_allowed",
    );
    assert.deepStrictEqual(yield* move(tap("fenn"), "fenn-note", FINANCE), {
      previousScopeId: w.own("fenn"),
      scopeId: FINANCE,
      widened: true,
    });
    assert.strictEqual(yield* scope("fenn-note"), FINANCE);

    // The same rules for a chat and a file.
    const chatId = yield* w.addChat({ id: "direct", kind: "direct", people: ["fenn"] });
    const fileId = yield* w.addFile({ id: "root" });
    yield* w.scopes.backfillEntityScopes(w.orgId);
    assert.deepStrictEqual(
      yield* refusal(
        w.scopes.transferScope(w.orgId, agent("fenn"), {
          table: "avalon_chats",
          entityId: chatId,
          nextScopeId: AVALON_SCOPE_COMPANY,
        }),
      ),
      {
        reason: "not_allowed",
        message:
          "A chat with one person stays theirs, and a task's discussion goes where its task does.",
      },
    );
    // A task's discussion is no more moved on its own, by a person's tap either; a group is.
    const talk = yield* w.addChat({
      id: "talk",
      kind: "team_group",
      people: ["odile"],
      task: "task",
    });
    const board = yield* w.addChat({ id: "board", kind: "team_group", people: ["odile"] });
    yield* w.scopes.backfillEntityScopes(w.orgId);
    const moveChat = (actor: ReturnType<typeof tap> | ReturnType<typeof agent>, entityId: string) =>
      w.scopes.transferScope(w.orgId, actor, {
        table: "avalon_chats",
        entityId,
        nextScopeId: AVALON_SCOPE_COMPANY,
      });
    const talkScope = yield* w.scopeOf("avalon_chats", talk);
    assert.deepStrictEqual(yield* refusal(moveChat(tap("odile"), talk)), {
      reason: "not_allowed",
      message:
        "A chat with one person stays theirs, and a task's discussion goes where its task does.",
    });
    assert.strictEqual(yield* w.scopeOf("avalon_chats", talk), talkScope);
    assert.deepStrictEqual(yield* refusal(moveChat(agent("odile"), board)), {
      reason: "not_allowed",
      message: "Only a person can let more people see this, with their own tap in Avalon Flow.",
    });
    assert.strictEqual((yield* moveChat(tap("odile"), board)).widened, true);
    assert.strictEqual(yield* w.scopeOf("avalon_chats", board), AVALON_SCOPE_COMPANY);
    assert.strictEqual(
      (yield* w.scopes.transferScope(w.orgId, agent("odile"), {
        table: "avalon_files",
        entityId: fileId,
        nextScopeId: AVALON_SCOPE_OWNERS,
      })).widened,
      false,
    );
    assert.strictEqual(yield* w.scopeOf("avalon_files", fileId), AVALON_SCOPE_OWNERS);
    assert.strictEqual(yield* w.scopeOf("avalon_chats", chatId), w.own("fenn"));
  }).pipe(Effect.provide(scopesLayer)),
);

it.effect(
  "the same people in both scopes is no way round authority, the tap, or an agent's limit",
  () =>
    Effect.gen(function* () {
      const lead = AvalonAgentId.make("equal-lead");
      const widening = (as: "agent" | "tap") => ({
        reason: "not_allowed",
        message:
          as === "agent"
            ? "Only a person can let more people see this, with their own tap in Avalon Flow."
            : "Letting more people see this takes your own tap in Avalon Flow.",
      });
      const noAuthority = {
        reason: "not_allowed",
        message: "Only an owner or whoever runs this space can change who sees this.",
      };

      // A founder alone: every scope she is in holds exactly her.
      const solo = yield* seedCompany("solo", [{ id: "odile", access: "owner" }]);
      yield* solo.scopes.syncMemberships(solo.orgId);
      const own = avalonPrivateScopeId(solo.person("odile"));
      const mover =
        (w: typeof solo) =>
        (as: "agent" | "tap" | "no-tap", id: string, entry: string, nextScopeId: AvalonScopeId) =>
          w.scopes.transferScope(
            w.orgId,
            as === "agent"
              ? { _tag: "agent", agentId: lead, people: [w.person(id)] }
              : { _tag: "person", personId: w.person(id), ownTap: as === "tap" },
            { table: "avalon_docs", entityId: w.record(entry), nextScopeId },
          );
      const move = mover(solo);
      yield* solo.addDoc({ id: "diary", scope: own });
      yield* solo.addDoc({ id: "payroll", scope: AVALON_SCOPE_OWNERS });
      yield* solo.addDoc({ id: "guide", scope: DOCS });
      for (const [entry, to] of [
        ["diary", AVALON_SCOPE_COMPANY],
        ["diary", AVALON_SCOPE_OWNERS],
        ["payroll", AVALON_SCOPE_COMPANY],
        ["payroll", FINANCE],
        ["guide", FINANCE],
        ["guide", AVALON_SCOPE_COMPANY],
      ] as const) {
        assert.deepStrictEqual(
          yield* refusal(move("agent", "odile", entry, to)),
          widening("agent"),
        );
        assert.deepStrictEqual(yield* refusal(move("no-tap", "odile", entry, to)), widening("tap"));
      }
      assert.strictEqual(yield* solo.scopeOf("avalon_docs", solo.record("diary")), own);
      // Up to the owners from a department lets nobody new in however people change: no tap.
      assert.deepStrictEqual(yield* move("agent", "odile", "guide", AVALON_SCOPE_OWNERS), {
        previousScopeId: DOCS,
        scopeId: AVALON_SCOPE_OWNERS,
        widened: false,
      });
      assert.deepStrictEqual(yield* move("tap", "odile", "payroll", AVALON_SCOPE_COMPANY), {
        previousScopeId: AVALON_SCOPE_OWNERS,
        scopeId: AVALON_SCOPE_COMPANY,
        widened: true,
      });
      assert.deepStrictEqual(yield* move("tap", "odile", "diary", AVALON_SCOPE_OWNERS), {
        previousScopeId: own,
        scopeId: AVALON_SCOPE_OWNERS,
        widened: true,
      });

      // A small team where everyone has Money: Finance and the company hold the same people.
      const small = yield* seedCompany("small", [
        { id: "odile", access: "owner" },
        { id: "fenn", access: "member", money: true },
        { id: "sana", access: "member", money: true },
      ]);
      yield* small.scopes.syncMemberships(small.orgId);
      const smallMove = mover(small);
      yield* small.addDoc({ id: "invoice", scope: FINANCE });
      assert.deepStrictEqual(
        yield* refusal(smallMove("agent", "odile", "invoice", AVALON_SCOPE_COMPANY)),
        widening("agent"),
      );
      assert.deepStrictEqual(
        yield* refusal(smallMove("no-tap", "odile", "invoice", AVALON_SCOPE_COMPANY)),
        widening("tap"),
      );
      for (const as of ["agent", "tap", "no-tap"] as const)
        assert.deepStrictEqual(
          yield* refusal(smallMove(as, "fenn", "invoice", AVALON_SCOPE_COMPANY)),
          noAuthority,
        );
      assert.strictEqual(yield* small.scopeOf("avalon_docs", small.record("invoice")), FINANCE);
      assert.strictEqual(
        (yield* smallMove("tap", "odile", "invoice", AVALON_SCOPE_COMPANY)).widened,
        true,
      );
    }).pipe(Effect.provide(scopesLayer)),
);

it.effect("nothing shared becomes one person's, and where it would go tells nothing", () =>
  Effect.gen(function* () {
    const w = yield* company("targets");
    const lead = AvalonAgentId.make("targets-lead");
    const tap = (id: string) => ({ _tag: "person" as const, personId: w.person(id), ownTap: true });
    const agent = (...people: ReadonlyArray<string>) => ({
      _tag: "agent" as const,
      agentId: lead,
      people: people.map(w.person),
    });
    const move = (
      actor: ReturnType<typeof tap> | ReturnType<typeof agent>,
      id: string,
      nextScopeId: AvalonScopeId,
    ) =>
      w.scopes.transferScope(w.orgId, actor, {
        table: "avalon_docs",
        entityId: w.record(id),
        nextScopeId,
      });
    const scope = (id: string) => w.scopeOf("avalon_docs", w.record(id));
    yield* w.addDoc({ id: "handbook", scope: AVALON_SCOPE_COMPANY });
    yield* w.addDoc({ id: "task", scope: w.harbor });
    yield* w.addDoc({ id: "ledger", scope: FINANCE });
    yield* w.addDoc({ id: "payroll", scope: AVALON_SCOPE_OWNERS });
    // Gale left with something of her own: her scope is there and nobody is in it. So is a
    // department nobody was put in.
    yield* w.addDoc({ id: "gale-note" });
    yield* w.addMailVersion("gale-note", 1, "gale");
    yield* w.scopes.backfillEntityScopes(w.orgId);
    assert.strictEqual(yield* scope("gale-note"), w.own("gale"));
    const empty = avalonDeptScopeId("eng");
    yield* w.sql`INSERT INTO avalon_scopes (org_id, scope_id, kind, label, ref_id, created_at)
      VALUES (${w.orgId}, ${empty}, 'dept', 'Eng', 'eng', 1)`;
    const nowhere = avalonDeptScopeId("nowhere");

    const missing = { reason: "not_found", message: "No such item." };
    const noAuthority = {
      reason: "not_allowed",
      message: "Only an owner or whoever runs this space can change who sees this.",
    };
    const onePerson = {
      reason: "not_allowed",
      message: "What others can see can't be made one person's alone.",
    };

    // Into one person's own scope: theirs, another's, or someone's who left. The owner, a
    // co-owner and an agent are all refused, and the same way for each.
    for (const actor of [tap("odile"), tap("casper"), agent("odile"), agent("odile", "casper")])
      for (const to of [w.own("odile"), w.own("fenn"), w.own("gale"), w.own("nobody")])
        for (const entry of ["handbook", "payroll"])
          assert.deepStrictEqual(yield* refusal(move(actor, entry, to)), onePerson);
    for (const to of [w.own("tove"), w.own("ravi"), w.own("gale")])
      assert.deepStrictEqual(yield* refusal(move(tap("odile"), "task", to)), onePerson);

    // A scope nobody is in would swallow it: it answers as one that isn't there.
    for (const to of [empty, nowhere]) {
      assert.deepStrictEqual(yield* refusal(move(tap("odile"), "handbook", to)), missing);
      assert.deepStrictEqual(yield* refusal(move(agent("odile"), "handbook", to)), missing);
    }

    // Someone with no say over where it is learns nothing about where it could go: a scope
    // that exists, one that doesn't, one nobody is in and a person's own all answer alike.
    for (const to of [FINANCE, SALES, AVALON_SCOPE_OWNERS, empty, nowhere, w.own("gale"), w.harbor])
      for (const actor of [tap("bram"), agent("bram"), agent("odile", "bram")])
        assert.deepStrictEqual(yield* refusal(move(actor, "handbook", to)), noAuthority);
    // Whoever runs the scope it is in moves it only to where they are themselves: a scope they
    // aren't in answers exactly as one that doesn't exist, the owners' included.
    yield* w.addDoc({ id: "bram-note", scope: w.own("bram") });
    for (const to of [FINANCE, SALES, AVALON_SCOPE_OWNERS, empty, nowhere])
      assert.deepStrictEqual(yield* refusal(move(tap("bram"), "bram-note", to)), missing);
    for (const entry of ["handbook", "task", "payroll"])
      assert.strictEqual(
        yield* scope(entry),
        { handbook: AVALON_SCOPE_COMPANY, task: w.harbor, payroll: AVALON_SCOPE_OWNERS }[entry],
      );

    // The owner level is read from the people themselves. Bram is let into Finance by hand and
    // has no say there; made a co-owner, he has it before any sync writes a row for it.
    yield* w.sql`INSERT INTO avalon_scope_members
        (org_id, scope_id, person_id, role, granted_at, granted_by)
      VALUES (${w.orgId}, ${FINANCE}, ${w.person("bram")}, 'member', 1, ${w.person("odile")})`;
    assert.deepStrictEqual(
      yield* refusal(move(tap("bram"), "ledger", AVALON_SCOPE_COMPANY)),
      noAuthority,
    );
    yield* w.sql`UPDATE avalon_people SET access = 'co_owner' WHERE person_id = ${w.person("bram")}`;
    assert.deepStrictEqual(yield* move(tap("bram"), "ledger", AVALON_SCOPE_COMPANY), {
      previousScopeId: FINANCE,
      scopeId: AVALON_SCOPE_COMPANY,
      widened: true,
    });
  }).pipe(Effect.provide(scopesLayer)),
);

it.effect(
  "backfill keeps owner mailbox files private, closes dangling-project docs, and leaves scoped docs alone",
  () =>
    Effect.gen(function* () {
      const w = yield* company("backfill-edge");
      yield* w.addHome("acme", "clients");

      // 1. Owner personal-mailbox attachment created during an owner_only turn stays private to
      // that owner rather than widening to co-owners.
      yield* w.addDoc({ id: "odile-mail" });
      yield* w.addVersion(
        "odile-mail",
        1,
        "owner_only",
        JSON.stringify({ source: { kind: "mail", privateTo: w.person("odile") } }),
      );

      // 1b. Member personal-mailbox attachment later edited in an owner_only turn (non-mail
      // version) closes to owners so the member cannot read the owner-only edit.
      yield* w.addDoc({ id: "sana-mail-owner-edit" });
      yield* w.addMailVersion("sana-mail-owner-edit", 1, "sana");
      yield* w.addVersion("sana-mail-owner-edit", 2, "owner_only");

      // 2. Unfiled docs whose project no longer exists fail closed to owners even when shared,
      // linked to a live client, a picture, or a money doc.
      yield* w.addDoc({
        id: "orphan-proj-shared",
        project: "deleted-project",
        shared: true,
      });
      yield* w.addDoc({
        id: "orphan-proj-client",
        project: "deleted-project",
        client: "acme",
      });
      yield* w.addDoc({
        id: "orphan-proj-pic",
        project: "deleted-project",
        shared: true,
        origin: `picture:${w.record("orphan-proj-pic")}`,
      });
      yield* w.addVersion("orphan-proj-pic", 1, "shared");
      yield* w.addDoc({
        id: "orphan-proj-quote",
        category: "quote",
        project: "deleted-project",
        shared: true,
      });

      // 3. A doc that already has a scope before backfill is not narrowed when an unscoped file
      // mirror under an owners-only folder is later backfilled.
      yield* w.addDoc({ id: "transferred", scope: AVALON_SCOPE_COMPANY });
      yield* w.addVersion("transferred", 1);
      const root = yield* w.addFile({ id: "root" });
      const mailFolder = yield* w.addFile({
        id: "mail",
        parent: root,
        role: "mail",
        audience: "owners",
      });

      const first = yield* w.scopes.backfillEntityScopes(w.orgId);
      assert.deepStrictEqual(first, { docs: 6, files: 2, chats: 0 });
      assert.strictEqual(yield* w.scopeOf("avalon_docs", w.record("odile-mail")), w.own("odile"));
      assert.strictEqual(
        yield* w.scopeOf("avalon_docs", w.record("sana-mail-owner-edit")),
        AVALON_SCOPE_OWNERS,
      );
      assert.strictEqual(
        yield* w.scopeOf("avalon_docs", w.record("orphan-proj-shared")),
        AVALON_SCOPE_OWNERS,
      );
      assert.strictEqual(
        yield* w.scopeOf("avalon_docs", w.record("orphan-proj-client")),
        AVALON_SCOPE_OWNERS,
      );
      assert.strictEqual(
        yield* w.scopeOf("avalon_docs", w.record("orphan-proj-pic")),
        AVALON_SCOPE_OWNERS,
      );
      assert.strictEqual(
        yield* w.scopeOf("avalon_docs", w.record("orphan-proj-quote")),
        AVALON_SCOPE_OWNERS,
      );
      assert.strictEqual(
        yield* w.scopeOf("avalon_docs", w.record("transferred")),
        AVALON_SCOPE_COMPANY,
      );

      yield* w.scopes.syncMemberships(w.orgId);
      assert.include(yield* w.readBy(["odile"]), "odile-mail");
      assert.notInclude(yield* w.readBy(["casper"]), "odile-mail");
      assert.notInclude(yield* w.readBy(["sana"]), "sana-mail-owner-edit");
      assert.include(yield* w.readBy(["casper"]), "sana-mail-owner-edit");

      // Now add an unscoped file mirror pointing at the already-scoped doc under an owners-only
      // folder and re-run backfill: the file is backfilled, the doc keeps its existing scope.
      const mirror = yield* w.addFile({
        id: "transferred-mirror",
        parent: mailFolder,
        kind: "file",
        doc: "transferred",
        docVersion: 1,
      });
      const second = yield* w.scopes.backfillEntityScopes(w.orgId);
      assert.deepStrictEqual(second, { docs: 0, files: 1, chats: 0 });
      assert.strictEqual(yield* w.scopeOf("avalon_files", mirror), AVALON_SCOPE_OWNERS);
      assert.strictEqual(
        yield* w.scopeOf("avalon_docs", w.record("transferred")),
        AVALON_SCOPE_COMPANY,
      );
    }).pipe(Effect.provide(scopesLayer)),
);

it.effect("a doc and a task's chat open and close with the record they are filed under", () =>
  Effect.gen(function* () {
    const w = yield* company("follow");
    yield* w.addHome("acme", "clients", { account: w.person("sana") });
    yield* w.addHome("task", "tasks", { holder: w.person("bram"), project: w.record("harbor") });
    yield* w.addDoc({ id: "brief", project: "harbor" });
    yield* w.addDoc({ id: "terms", client: "acme" });
    yield* w.scopes.followDocFacts(w.orgId, [w.record("brief"), w.record("terms")]);
    const talk = yield* w.addChat({ id: "talk", kind: "team_group", people: [], task: "task" });
    yield* w.scopes.followChatFacts(w.orgId, talk);
    const reads = Effect.fn(function* () {
      const out: Record<string, ReadonlyArray<string>> = {};
      for (const id of ["sana", "tove", "ravi", "bram"]) {
        const [chat] = yield* w.sql`SELECT 1 FROM avalon_chats c WHERE c.chat_id = ${talk}
          AND ${Scopes.inViewerScopesSql(w.sql, w.orgId, [w.person(id)], w.sql`c.scope_id`)}`;
        out[id] = [...(yield* w.readBy([id])), ...(chat === undefined ? [] : ["talk"])];
      }
      return out;
    });
    assert.deepStrictEqual(yield* reads(), {
      sana: ["terms"],
      tove: ["brief", "talk"],
      ravi: ["brief"],
      bram: ["talk"],
    });
    // Each change to a record moves who reads what is under it, in the same write.
    yield* editRecord(w.orgId, w.record("acme"), { account: w.person("ravi") });
    yield* editRecord(w.orgId, w.record("task"), { holder: w.person("sana") });
    assert.deepStrictEqual(yield* reads(), {
      sana: ["talk"],
      tove: ["brief", "talk"],
      ravi: ["brief", "terms"],
      bram: [],
    });
    // So does a role given up in the Space.
    yield* holdRoles(w.orgId, w.person("tove"), []);
    assert.deepStrictEqual((yield* reads()).tove, []);
    assert.deepStrictEqual((yield* reads()).ravi, ["brief", "terms"]);
    // A rule that reads a record further away: the next pass, as `followSpaces` runs it.
    yield* holdRoles(w.orgId, w.person("tove"), ["crew"]);
    yield* editRecord(w.orgId, w.record("harbor"), { lead: w.person("bram"), crew: [] });
    yield* w.scopes.followRecords(w.orgId);
    assert.deepStrictEqual(yield* reads(), {
      sana: ["talk"],
      tove: [],
      ravi: ["terms"],
      bram: ["brief", "talk"],
    });
  }).pipe(Effect.provide(scopesLayer)),
);

it.effect("a chat follows its people, and a turn everyone its chats let in", () =>
  Effect.gen(function* () {
    const w = yield* company("live");
    const { orgId, scopes } = w;
    const chat = (id: string) => w.scopeOf("avalon_chats", id);
    // One person's chat with an agent is theirs alone until a second person is in it.
    const dm = yield* w.addChat({ id: "dm", kind: "direct", people: ["bram"] });
    yield* scopes.followChatFacts(orgId, dm);
    assert.strictEqual(yield* chat(dm), w.own("bram"));
    const join = (chatId: string, id: string) =>
      Effect.gen(function* () {
        const before = yield* scopes.chatFactScope(orgId, chatId);
        yield* w.sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind,
            person_id, role, joined_at)
          VALUES (${`${chatId}:${id}`}, ${orgId}, ${chatId}, 'person', ${w.person(id)}, 'member',
            '2027-01-15T00:00:00.000Z')`;
        yield* scopes.followChatFacts(orgId, chatId, before);
      });
    yield* join(dm, "sana");
    assert.strictEqual(yield* chat(dm), AVALON_SCOPE_OWNERS);

    // A group a person moved stays where they put it when someone joins: its people never
    // decided where it was.
    const crew = yield* w.addChat({ id: "crew", kind: "team_group", people: ["tove", "ravi"] });
    yield* scopes.followChatFacts(orgId, crew);
    assert.strictEqual(yield* chat(crew), AVALON_SCOPE_OWNERS);
    yield* scopes.transferScope(
      orgId,
      { _tag: "person", personId: w.person("odile"), ownTap: true },
      { table: "avalon_chats", entityId: crew, nextScopeId: w.harbor },
    );
    yield* join(crew, "bram");
    assert.strictEqual(yield* chat(crew), w.harbor);

    // A turn reads by everyone its chats let in. In a chat moved to the project that is the
    // project's lead and people too, so only what the whole company shares is left for Bram's
    // turn there; someone removed is no reader. A chat only the owners read adds no one.
    const reach = (chatIds: ReadonlyArray<string>) =>
      scopes
        .turnReach(orgId, { people: [w.person("bram")], chatIds })
        .pipe(
          Effect.map((turn) => ({ scopes: [...turn.scopes].toSorted(), readers: turn.readers })),
        );
    assert.deepStrictEqual(yield* reach([]), {
      scopes: sorted([AVALON_SCOPE_COMPANY, w.own("bram")]),
      readers: [],
    });
    assert.deepStrictEqual(yield* reach([crew]), {
      scopes: [AVALON_SCOPE_COMPANY],
      readers: [w.person("ravi"), w.person("tove")],
    });
    assert.deepStrictEqual(yield* reach([dm]), { scopes: [AVALON_SCOPE_COMPANY], readers: [] });
    // One with no scope yet adds no one and takes nothing away.
    const unnamed = yield* w.addChat({ id: "unnamed", kind: "team_group", people: ["bram"] });
    assert.deepStrictEqual(yield* reach([unnamed]), yield* reach([]));
  }).pipe(Effect.provide(scopesLayer)),
);
