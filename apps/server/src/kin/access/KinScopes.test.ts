import { assert, it } from "@effect/vitest";
import {
  KIN_SCOPE_COMPANY,
  KIN_SCOPE_OWNERS,
  KinAgentId,
  KinDeptSlug,
  type KinScopeId,
  kinDeptScopeId,
  kinPrivateScopeId,
  kinProjectScopeId,
  kinScopeIdFor,
  parseKinScopeId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { scopesLayer, seedCompany, type PersonSeed } from "./KinScopes.testkit.ts";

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
  { id: "gale", access: "member", removed: true, money: true },
];
const FINANCE = kinDeptScopeId("finance");
const SALES = kinDeptScopeId("sales");
const DOCS = kinDeptScopeId("docs");

const company = (tag: string) =>
  Effect.gen(function* () {
    const world = yield* seedCompany(tag, PEOPLE);
    yield* world.addRecord({
      id: "harbor",
      list: "projects",
      owner: "tove",
      fields: { members: [`person:${world.person("ravi")}`, `person:${world.person("gale")}`] },
    });
    yield* world.scopes.syncMemberships(world.orgId);
    const harbor = kinProjectScopeId(world.record("harbor"));
    const own = (id: string) => kinPrivateScopeId(world.person(id));
    const scopesOf = (id: string) =>
      world.scopes
        .scopesOfPerson(world.orgId, world.person(id))
        .pipe(Effect.map((scopes) => [...scopes].toSorted()));
    return { ...world, harbor, own, scopesOf };
  });

const sorted = (scopes: ReadonlyArray<KinScopeId>) => scopes.toSorted();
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
      assert.deepStrictEqual(parseKinScopeId(kinScopeIdFor(ref)), ref);
    assert.deepStrictEqual(parseKinScopeId(FINANCE), {
      kind: "dept",
      slug: KinDeptSlug.make("finance"),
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
    ])
      assert.isUndefined(parseKinScopeId(bad), bad);
  }).pipe(Effect.provide(scopesLayer)),
);

it.effect("puts each person in the scopes their level, places and projects give them", () =>
  Effect.gen(function* () {
    const w = yield* company("sync");
    const everything = sorted([
      KIN_SCOPE_COMPANY,
      KIN_SCOPE_OWNERS,
      FINANCE,
      SALES,
      DOCS,
      w.harbor,
    ]);
    assert.deepStrictEqual(yield* w.scopesOf("odile"), sorted([...everything, w.own("odile")]));
    assert.deepStrictEqual(yield* w.scopesOf("casper"), sorted([...everything, w.own("casper")]));
    assert.deepStrictEqual(
      yield* w.scopesOf("fenn"),
      sorted([KIN_SCOPE_COMPANY, FINANCE, w.own("fenn")]),
    );
    assert.deepStrictEqual(
      yield* w.scopesOf("sana"),
      sorted([KIN_SCOPE_COMPANY, SALES, w.own("sana")]),
    );
    assert.deepStrictEqual(
      yield* w.scopesOf("tove"),
      sorted([KIN_SCOPE_COMPANY, w.harbor, w.own("tove")]),
    );
    assert.deepStrictEqual(
      yield* w.scopesOf("ravi"),
      sorted([KIN_SCOPE_COMPANY, w.harbor, w.own("ravi")]),
    );
    assert.deepStrictEqual(yield* w.scopesOf("bram"), sorted([KIN_SCOPE_COMPANY, w.own("bram")]));
    // Removed: no scope and no membership row, though she was on the project and had Money.
    assert.deepStrictEqual(yield* w.scopesOf("gale"), []);
    const rows = yield* w.members;
    assert.isFalse(rows.some((row) => row.personId === w.person("gale")));
    // A project's lead runs its scope; the people on it read it.
    const role = (scope: KinScopeId, id: string) =>
      rows.find((row) => row.scopeId === scope && row.personId === w.person(id))?.role;
    assert.strictEqual(role(w.harbor, "tove"), "admin");
    assert.strictEqual(role(w.harbor, "ravi"), "member");
    assert.strictEqual(role(w.harbor, "odile"), "admin");
    assert.strictEqual(role(KIN_SCOPE_COMPANY, "bram"), "member");

    // The same again changes nothing, not even when each row was made.
    const before = yield* w.sql`SELECT * FROM kin_scope_members WHERE org_id = ${w.orgId}
      ORDER BY scope_id, person_id`;
    const scopes = yield* w.scopes.ensureOrgScopes(w.orgId);
    yield* w.scopes.syncMemberships(w.orgId);
    assert.deepStrictEqual(
      yield* w.sql`SELECT * FROM kin_scope_members WHERE org_id = ${w.orgId}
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
    yield* w.sql`UPDATE kin_people SET sees_money = 0 WHERE person_id = ${w.person("fenn")}`;
    yield* w.sql`UPDATE kin_people SET access = 'member' WHERE person_id = ${w.person("casper")}`;
    yield* w.sql`UPDATE kin_people SET removed_at = 1 WHERE person_id = ${w.person("ravi")}`;
    yield* w.sql`UPDATE kin_records SET owner_id = ${w.person("bram")}
      WHERE record_id = ${w.record("harbor")}`;
    // A person let into a scope by hand stays through a sync, but never past their removal,
    // into the owners, or into someone else's own scope.
    const grant = (scope: KinScopeId, id: string) =>
      w.sql`INSERT INTO kin_scope_members (org_id, scope_id, person_id, role, granted_at, granted_by)
        VALUES (${w.orgId}, ${scope}, ${w.person(id)}, 'member', 1, ${w.person("odile")})`;
    yield* grant(FINANCE, "sana");
    yield* grant(SALES, "ravi");
    yield* grant(KIN_SCOPE_OWNERS, "sana");
    yield* grant(w.own("fenn"), "sana");
    yield* w.scopes.syncMemberships(w.orgId);

    assert.deepStrictEqual(yield* w.scopesOf("fenn"), sorted([KIN_SCOPE_COMPANY, w.own("fenn")]));
    assert.deepStrictEqual(
      yield* w.scopesOf("casper"),
      sorted([KIN_SCOPE_COMPANY, w.own("casper")]),
    );
    assert.deepStrictEqual(yield* w.scopesOf("ravi"), []);
    assert.deepStrictEqual(yield* w.scopesOf("tove"), sorted([KIN_SCOPE_COMPANY, w.own("tove")]));
    assert.deepStrictEqual(
      yield* w.scopesOf("bram"),
      sorted([KIN_SCOPE_COMPANY, w.harbor, w.own("bram")]),
    );
    assert.deepStrictEqual(
      yield* w.scopesOf("sana"),
      sorted([KIN_SCOPE_COMPANY, FINANCE, SALES, w.own("sana")]),
    );
    assert.isFalse((yield* w.members).some((row) => row.personId === w.person("ravi")));
  }).pipe(Effect.provide(scopesLayer)),
);

it.effect("each of the five kinds is read only by the people in it", () =>
  Effect.gen(function* () {
    const w = yield* company("kinds");
    yield* w.addRecord({ id: "fenn-note", list: "docs", scope: w.own("fenn") });
    yield* w.addRecord({ id: "odile-note", list: "docs", scope: w.own("odile") });
    yield* w.addRecord({ id: "payroll", list: "docs", scope: KIN_SCOPE_OWNERS });
    // Both filed under the Harbor project: being on the project opens neither.
    yield* w.addRecord({ id: "invoice", list: "invoices", project: "harbor", scope: FINANCE });
    yield* w.addRecord({ id: "terms", list: "docs", project: "harbor", scope: KIN_SCOPE_OWNERS });
    yield* w.addRecord({ id: "lead", list: "clients", scope: SALES });
    yield* w.addRecord({ id: "task", list: "work", project: "harbor", scope: w.harbor });
    yield* w.addRecord({ id: "handbook", list: "docs", scope: KIN_SCOPE_COMPANY });
    yield* w.addRecord({ id: "unscoped", list: "docs" });
    yield* w.addRecord({ id: "gale-note", list: "docs", scope: w.own("gale") });
    yield* w.sql`UPDATE kin_records SET scope_id = ${w.harbor} WHERE record_id = ${w.record("harbor")}`;

    const ownerLevel = ["handbook", "harbor", "invoice", "lead", "payroll", "task", "terms"];
    // Even the owner reads no one else's own scope; a co-owner not the owner's.
    assert.deepStrictEqual(yield* w.readBy(["odile"]), [...ownerLevel, "odile-note"].toSorted());
    assert.deepStrictEqual(yield* w.readBy(["casper"]), ownerLevel);
    assert.deepStrictEqual(yield* w.readBy(["fenn"]), ["fenn-note", "handbook", "invoice"]);
    assert.deepStrictEqual(yield* w.readBy(["sana"]), ["handbook", "lead"]);
    assert.deepStrictEqual(yield* w.readBy(["tove"]), ["handbook", "harbor", "task"]);
    assert.deepStrictEqual(yield* w.readBy(["ravi"]), ["handbook", "harbor", "task"]);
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
    yield* w.addRecord({ id: "invoice", list: "invoices", scope: FINANCE });
    yield* w.addRecord({ id: "task", list: "work", scope: w.harbor });
    yield* w.addRecord({ id: "handbook", list: "docs", scope: KIN_SCOPE_COMPANY });
    yield* w.addRecord({ id: "payroll", list: "docs", scope: KIN_SCOPE_OWNERS });
    yield* w.addRecord({ id: "fenn-note", list: "docs", scope: w.own("fenn") });
    const turn = (people: ReadonlyArray<string>, chatScopeId?: KinScopeId) =>
      w.scopes
        .effectiveTurnScopes(w.orgId, { people: people.map(w.person), chatScopeId })
        .pipe(Effect.map((scopes) => [...scopes].toSorted()));

    assert.deepStrictEqual(yield* turn(["odile", "fenn"]), sorted([KIN_SCOPE_COMPANY, FINANCE]));
    assert.deepStrictEqual(yield* w.readBy(["odile", "fenn"]), ["handbook", "invoice"]);
    assert.deepStrictEqual(yield* turn(["tove", "ravi"]), sorted([KIN_SCOPE_COMPANY, w.harbor]));
    assert.deepStrictEqual(yield* w.readBy(["tove", "ravi"]), ["handbook", "task"]);
    assert.deepStrictEqual(yield* turn(["fenn", "tove"]), [KIN_SCOPE_COMPANY]);
    assert.deepStrictEqual(yield* w.readBy(["fenn", "tove"]), ["handbook"]);
    assert.deepStrictEqual(
      yield* turn(["odile", "casper"]),
      sorted([KIN_SCOPE_COMPANY, KIN_SCOPE_OWNERS, FINANCE, SALES, DOCS, w.harbor]),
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
    yield* w.sql`UPDATE kin_people SET removed_at = 1 WHERE person_id = ${w.person("ravi")}`;
    assert.isTrue((yield* w.members).some((row) => row.personId === w.person("ravi")));
    assert.deepStrictEqual(yield* w.scopesOf("ravi"), []);
    assert.deepStrictEqual(yield* w.readBy(["ravi"]), []);
    assert.deepStrictEqual(yield* turn(["tove", "ravi"]), []);
    assert.deepStrictEqual(yield* w.readBy(["tove", "ravi"]), []);
    assert.deepStrictEqual(yield* turn(["tove"], w.harbor), sorted([KIN_SCOPE_COMPANY, w.harbor]));
    assert.deepStrictEqual(
      yield* refusal(
        w.scopes.transferScope(
          w.orgId,
          { _tag: "person", personId: w.person("ravi"), ownTap: true },
          { table: "kin_records", entityId: w.record("task"), nextScopeId: w.harbor },
        ),
      ),
      { reason: "not_found", message: "No such item." },
    );
    yield* w.sql`UPDATE kin_people SET removed_at = NULL WHERE person_id = ${w.person("ravi")}`;

    // In a chat, only what everyone who reads that chat reads too.
    assert.deepStrictEqual(yield* turn(["odile"], KIN_SCOPE_COMPANY), [KIN_SCOPE_COMPANY]);
    assert.deepStrictEqual(yield* turn(["odile"], w.harbor), sorted([KIN_SCOPE_COMPANY, w.harbor]));
    assert.deepStrictEqual(yield* turn(["odile"], w.own("odile")), yield* w.scopesOf("odile"));
    assert.deepStrictEqual(yield* turn(["fenn"], FINANCE), sorted([KIN_SCOPE_COMPANY, FINANCE]));
    assert.deepStrictEqual(yield* turn(["fenn"], w.harbor), [KIN_SCOPE_COMPANY]);
    // A chat nobody reads, and one whose scope does not exist, open nothing.
    assert.deepStrictEqual(yield* turn(["odile"], w.own("gale")), []);
    assert.deepStrictEqual(yield* turn(["odile"], kinDeptScopeId("eng")), []);
  }).pipe(Effect.provide(scopesLayer)),
);

it.effect("names a scope for what exists, never wider than who reads it today", () =>
  Effect.gen(function* () {
    const w = yield* company("backfill");
    const add = w.addRecord;
    yield* add({ id: "acme", list: "clients" });
    yield* add({ id: "secret-co", list: "clients", sensitive: true, markedBy: "odile" });
    yield* add({ id: "vault", list: "projects", sensitive: true, markedBy: "odile" });
    yield* add({ id: "deal", list: "deals", client: "acme" });
    // Money: the bank is the owners'; an invoice is Finance's once shared, in a project or not.
    yield* add({ id: "bank-row", list: "bank_transactions", shared: true });
    yield* add({
      id: "invoice",
      list: "invoices",
      sensitive: true,
      project: "harbor",
      shared: true,
    });
    yield* add({ id: "invoice-held", list: "invoices", sensitive: true, project: "harbor" });
    yield* add({
      id: "invoice-marked",
      list: "invoices",
      sensitive: true,
      markedBy: "odile",
      shared: true,
    });
    yield* add({
      id: "invoice-secret",
      list: "invoices",
      sensitive: true,
      client: "secret-co",
      shared: true,
    });
    yield* add({ id: "quote", list: "docs", category: "quote", project: "harbor", shared: true });
    // Tasks and docs.
    yield* add({ id: "task", list: "work", project: "harbor" });
    yield* add({
      id: "task-marked",
      list: "work",
      project: "harbor",
      sensitive: true,
      markedBy: "tove",
    });
    yield* add({ id: "task-shared", list: "work", shared: true });
    yield* add({ id: "task-own", list: "work", owner: "bram" });
    yield* add({ id: "task-orphan", list: "work", project: "long-gone", shared: true });
    yield* add({ id: "brief", list: "docs", project: "harbor" });
    yield* add({ id: "brief-vault", list: "docs", project: "vault", shared: true });
    yield* add({ id: "handbook", list: "docs", fields: { home: "company" } });
    yield* add({ id: "draft", list: "docs", fields: { draftFor: w.person("bram") } });
    yield* add({ id: "client-doc", list: "docs", client: "acme" });
    yield* add({ id: "loose", list: "docs" });
    yield* add({ id: "owner-turn", list: "docs" });
    yield* w.addOwnerOnlyVersion("owner-turn");
    // Mail: a person's own is theirs alone; the company's, and one from two mailboxes, the owners'.
    yield* add({ id: "sana-mail", list: "docs", shared: true });
    yield* w.addMailVersion("sana-mail", 1, "sana");
    yield* add({ id: "gale-mail", list: "docs" });
    yield* w.addMailVersion("gale-mail", 1, "gale");
    yield* add({ id: "company-mail", list: "docs", shared: true });
    yield* w.addMailVersion("company-mail", 1, null);
    yield* add({ id: "mixed-mail", list: "docs", shared: true });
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
      }),
      handbook: yield* w.addFile({ id: "handbook", parent: mail, kind: "file", doc: "handbook" }),
      brief: yield* w.addFile({ id: "brief", parent: harborFolder, kind: "file", doc: "brief" }),
      briefInMoney: yield* w.addFile({ id: "brief-2", parent: money, kind: "file", doc: "task" }),
    };
    const orphan = yield* w.addFile({ id: "orphan", parent: companyFolder, kind: "file" });
    yield* w.sql`UPDATE kin_files SET chain_json = NULL WHERE file_id = ${orphan}`;

    const chats = {
      fenn: yield* w.addChat({ id: "fenn-direct", kind: "direct", people: ["fenn"] }),
      shared: yield* w.addChat({ id: "shared-direct", kind: "direct", people: ["fenn", "odile"] }),
      empty: yield* w.addChat({ id: "empty-direct", kind: "direct", people: [] }),
      group: yield* w.addChat({
        id: "group",
        kind: "team_group",
        people: PEOPLE.map((one) => one.id),
      }),
      room: yield* w.addChat({
        id: "room",
        kind: "team_group",
        people: ["odile"],
        teamId: "team-room",
      }),
      task: yield* w.addChat({
        id: "task-chat",
        kind: "team_group",
        people: ["tove"],
        task: "task",
      }),
      taskMarked: yield* w.addChat({
        id: "task-marked-chat",
        kind: "team_group",
        people: ["tove"],
        task: "task-marked",
      }),
    };

    // One the backfill must leave alone: it already has a scope.
    yield* add({ id: "placed", list: "docs", shared: true, scope: w.own("bram") });

    const first = yield* w.scopes.backfillEntityScopes(w.orgId);
    assert.deepStrictEqual(first, { records: 27, files: 20, chats: 7 });

    const record = (id: string) => w.scopeOf("kin_records", w.record(id));
    const expected: Record<string, KinScopeId> = {
      harbor: w.harbor,
      acme: SALES,
      "secret-co": KIN_SCOPE_OWNERS,
      vault: KIN_SCOPE_OWNERS,
      deal: SALES,
      "bank-row": KIN_SCOPE_OWNERS,
      invoice: FINANCE,
      "invoice-held": KIN_SCOPE_OWNERS,
      "invoice-marked": KIN_SCOPE_OWNERS,
      "invoice-secret": KIN_SCOPE_OWNERS,
      quote: FINANCE,
      task: w.harbor,
      "task-marked": KIN_SCOPE_OWNERS,
      "task-shared": KIN_SCOPE_COMPANY,
      "task-own": KIN_SCOPE_OWNERS,
      "task-orphan": KIN_SCOPE_COMPANY,
      brief: w.harbor,
      "brief-vault": KIN_SCOPE_OWNERS,
      handbook: KIN_SCOPE_COMPANY,
      draft: KIN_SCOPE_OWNERS,
      "client-doc": SALES,
      loose: KIN_SCOPE_OWNERS,
      "owner-turn": KIN_SCOPE_OWNERS,
      "sana-mail": w.own("sana"),
      "gale-mail": w.own("gale"),
      "company-mail": KIN_SCOPE_OWNERS,
      "mixed-mail": KIN_SCOPE_OWNERS,
      placed: w.own("bram"),
    };
    for (const [id, scope] of Object.entries(expected))
      assert.strictEqual(yield* record(id), scope, id);

    const file = (id: string) => w.scopeOf("kin_files", id);
    assert.strictEqual(yield* file(root), KIN_SCOPE_COMPANY);
    assert.strictEqual(yield* file(files.plain), KIN_SCOPE_COMPANY);
    assert.strictEqual(yield* file(money), FINANCE);
    assert.strictEqual(yield* file(files.bill), FINANCE);
    assert.strictEqual(yield* file(files.billFromMail), KIN_SCOPE_OWNERS);
    assert.strictEqual(yield* file(files.mailed), KIN_SCOPE_OWNERS);
    assert.strictEqual(yield* file(harborFolder), w.harbor);
    assert.strictEqual(yield* file(files.plan), w.harbor);
    assert.strictEqual(yield* file(files.vaulted), KIN_SCOPE_OWNERS);
    assert.strictEqual(yield* file(files.hidden), KIN_SCOPE_OWNERS);
    assert.strictEqual(yield* file(files.trashed), KIN_SCOPE_OWNERS);
    assert.strictEqual(yield* file(orphan), KIN_SCOPE_OWNERS);
    // A doc's file starts where the doc did, narrowed by the folders it sits in.
    assert.strictEqual(yield* file(files.sanaMail), w.own("sana"));
    assert.strictEqual(yield* file(files.handbook), KIN_SCOPE_OWNERS);
    assert.strictEqual(yield* file(files.brief), w.harbor);
    assert.strictEqual(yield* file(files.briefInMoney), KIN_SCOPE_OWNERS);

    const chat = (id: string) => w.scopeOf("kin_chats", id);
    assert.strictEqual(yield* chat(chats.fenn), w.own("fenn"));
    assert.strictEqual(yield* chat(chats.shared), KIN_SCOPE_OWNERS);
    assert.strictEqual(yield* chat(chats.empty), KIN_SCOPE_OWNERS);
    assert.strictEqual(yield* chat(chats.group), KIN_SCOPE_OWNERS);
    assert.strictEqual(yield* chat(chats.room), KIN_SCOPE_OWNERS);
    assert.strictEqual(yield* chat(chats.task), w.harbor);
    assert.strictEqual(yield* chat(chats.taskMarked), KIN_SCOPE_OWNERS);

    // What that means for people: Tove leads Harbor and reads none of its money or labels.
    yield* w.scopes.syncMemberships(w.orgId);
    assert.deepStrictEqual(yield* w.readBy(["tove"]), [
      "brief",
      "handbook",
      "harbor",
      "task",
      "task-orphan",
      "task-shared",
    ]);
    assert.deepStrictEqual(yield* w.readBy(["fenn"]), [
      "handbook",
      "invoice",
      "quote",
      "task-orphan",
      "task-shared",
    ]);
    assert.deepStrictEqual(yield* w.readBy(["sana"]), [
      "acme",
      "client-doc",
      "deal",
      "handbook",
      "sana-mail",
      "task-orphan",
      "task-shared",
    ]);
    // Nobody is in the scope of someone removed, the owner included.
    assert.isFalse(
      (yield* w.readBy(["odile"])).some((id) => id === "gale-mail" || id === "sana-mail"),
    );

    // Again: nothing left to name, and nothing renamed.
    const snapshot = w.sql`SELECT 'r' AS t, record_id AS id, scope_id FROM kin_records
        WHERE org_id = ${w.orgId}
      UNION ALL SELECT 'f', file_id, scope_id FROM kin_files WHERE org_id = ${w.orgId}
      UNION ALL SELECT 'c', chat_id, scope_id FROM kin_chats WHERE org_id = ${w.orgId}
      ORDER BY 1, 2`;
    const before = yield* snapshot;
    assert.deepStrictEqual(yield* w.scopes.backfillEntityScopes(w.orgId), {
      records: 0,
      files: 0,
      chats: 0,
    });
    assert.deepStrictEqual(yield* snapshot, before);
    assert.isFalse(before.some((row) => row.scope_id === null));
  }).pipe(Effect.provide(scopesLayer)),
);

it.effect("names every row of a list longer than one page", () =>
  Effect.gen(function* () {
    const w = yield* company("pages");
    yield* w.sql`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1100)
      INSERT INTO kin_records (org_id, record_id, register_id, key, title, owner_kind, owner_id,
        team_shared, created_by_kind, origin_key, created_at, updated_at)
      SELECT ${w.orgId}, 'pages-t' || i, 'work', 'PG-' || i, 'Task', 'person',
        ${w.person("bram")}, i % 2, 'system', 'seed:pages:' || i, 1, 1 FROM n`;
    assert.deepStrictEqual(yield* w.scopes.backfillEntityScopes(w.orgId), {
      records: 1101,
      files: 0,
      chats: 0,
    });
    assert.deepStrictEqual(
      yield* w.sql`SELECT scope_id AS scope, COUNT(*) AS rows FROM kin_records
        WHERE org_id = ${w.orgId} GROUP BY scope_id ORDER BY scope_id`,
      [
        { scope: KIN_SCOPE_COMPANY, rows: 550 },
        { scope: KIN_SCOPE_OWNERS, rows: 550 },
        { scope: w.harbor, rows: 1 },
      ],
    );
  }).pipe(Effect.provide(scopesLayer)),
);

it.effect("moving to another scope takes sight, authority, and a person's tap to widen", () =>
  Effect.gen(function* () {
    const w = yield* company("transfer");
    const lead = KinAgentId.make("transfer-lead");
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
      nextScopeId: KinScopeId,
    ) =>
      w.scopes.transferScope(w.orgId, actor, {
        table: "kin_records",
        entityId: w.record(id),
        nextScopeId,
      });
    const scope = (id: string) => w.scopeOf("kin_records", w.record(id));
    yield* w.addRecord({ id: "task", list: "work", scope: w.harbor });
    yield* w.addRecord({ id: "fenn-note", list: "docs", scope: w.own("fenn") });
    yield* w.addRecord({ id: "handbook", list: "docs", scope: KIN_SCOPE_COMPANY });
    yield* w.addRecord({ id: "unscoped", list: "docs" });

    // An agent never widens, whoever is behind its turn.
    for (const actor of [agent("odile"), agent("odile", "casper"), agent("tove")])
      assert.deepStrictEqual(yield* refusal(move(actor, "task", KIN_SCOPE_COMPANY)), {
        reason: "not_allowed",
        message: "Only a person can let more people see this, with their own tap in Avalon Flow.",
      });
    assert.deepStrictEqual(yield* refusal(move(agent("fenn"), "fenn-note", KIN_SCOPE_COMPANY)), {
      reason: "not_allowed",
      message: "Only a person can let more people see this, with their own tap in Avalon Flow.",
    });
    // A person widens only by their own tap, and only with authority over where it is.
    assert.deepStrictEqual(yield* refusal(move(noTap("odile"), "task", KIN_SCOPE_COMPANY)), {
      reason: "not_allowed",
      message: "Letting more people see this takes your own tap in Avalon Flow.",
    });
    assert.deepStrictEqual(yield* refusal(move(tap("ravi"), "task", KIN_SCOPE_COMPANY)), {
      reason: "not_allowed",
      message: "Only the owner, a co-owner or whoever runs this space can change who sees this.",
    });
    assert.strictEqual(yield* scope("task"), w.harbor);

    // What the asker can't see answers exactly as what isn't there, and so does an unknown scope.
    const missing = { reason: "not_found", message: "No such item." };
    assert.deepStrictEqual(
      yield* refusal(move(tap("odile"), "fenn-note", KIN_SCOPE_OWNERS)),
      missing,
    );
    assert.deepStrictEqual(yield* refusal(move(tap("bram"), "task", KIN_SCOPE_COMPANY)), missing);
    assert.deepStrictEqual(
      yield* refusal(move(tap("odile"), "nothing", KIN_SCOPE_OWNERS)),
      missing,
    );
    assert.deepStrictEqual(
      yield* refusal(move(tap("odile"), "unscoped", KIN_SCOPE_OWNERS)),
      missing,
    );
    assert.deepStrictEqual(
      yield* refusal(move(tap("gale"), "handbook", KIN_SCOPE_OWNERS)),
      missing,
    );
    assert.deepStrictEqual(yield* refusal(move(agent(), "handbook", KIN_SCOPE_OWNERS)), missing);
    assert.deepStrictEqual(
      yield* refusal(move(agent("odile", "bram"), "task", KIN_SCOPE_OWNERS)),
      missing,
    );
    assert.deepStrictEqual(
      yield* refusal(move(tap("odile"), "task", kinDeptScopeId("eng"))),
      missing,
    );
    assert.strictEqual(yield* scope("fenn-note"), w.own("fenn"));

    // The project's lead, by tap, lets the company in.
    assert.deepStrictEqual(yield* move(tap("tove"), "task", KIN_SCOPE_COMPANY), {
      previousScopeId: w.harbor,
      scopeId: KIN_SCOPE_COMPANY,
      widened: true,
    });
    // Taking sight away needs authority too, but no tap: an agent may in an owner's turn only.
    assert.deepStrictEqual(yield* refusal(move(tap("bram"), "task", w.own("bram"))), {
      reason: "not_allowed",
      message: "Only the owner, a co-owner or whoever runs this space can change who sees this.",
    });
    assert.deepStrictEqual(
      (yield* refusal(move(agent("odile", "bram"), "task", KIN_SCOPE_OWNERS))).reason,
      "not_allowed",
    );
    assert.deepStrictEqual(yield* move(agent("odile", "casper"), "task", KIN_SCOPE_OWNERS), {
      previousScopeId: KIN_SCOPE_COMPANY,
      scopeId: KIN_SCOPE_OWNERS,
      widened: false,
    });
    assert.deepStrictEqual(yield* move(noTap("casper"), "task", KIN_SCOPE_OWNERS), {
      previousScopeId: KIN_SCOPE_OWNERS,
      scopeId: KIN_SCOPE_OWNERS,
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
          table: "kin_chats",
          entityId: chatId,
          nextScopeId: KIN_SCOPE_COMPANY,
        }),
      ),
      {
        reason: "not_allowed",
        message: "Only a person can let more people see this, with their own tap in Avalon Flow.",
      },
    );
    assert.strictEqual(
      (yield* w.scopes.transferScope(w.orgId, agent("odile"), {
        table: "kin_files",
        entityId: fileId,
        nextScopeId: KIN_SCOPE_OWNERS,
      })).widened,
      false,
    );
    assert.strictEqual(yield* w.scopeOf("kin_files", fileId), KIN_SCOPE_OWNERS);
    assert.strictEqual(yield* w.scopeOf("kin_chats", chatId), w.own("fenn"));
  }).pipe(Effect.provide(scopesLayer)),
);
