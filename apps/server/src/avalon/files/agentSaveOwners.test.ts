import { assert } from "@effect/vitest";
import type { AvalonPersonId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { people } from "./docSeed.testkit.ts";
import { agentOn, flowTest, seedFlow } from "./docFlows.testkit.ts";
import { confirm, itemOf, orgId, shown } from "./files.testkit.ts";
import type { AvalonFiles } from "./AvalonFiles.ts";
import type { FilesActor } from "./visibility.ts";

// The owner's own agent saves into a project folder after its turn read something kept to the
// owners: the file lands, kept to the owners, on every route. Invented company only.

const tap = (personId: AvalonPersonId): FilesActor => ({ _tag: "person", personId, ownTap: true });
const chief = { ...agentOn("owner"), forPerson: people.owner };
const words = (body: string) => () => Effect.succeed(new TextEncoder().encode(body));
const outcome = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  );

/** Whether `personId` reaches `id` by list, open, search, download link or the folder's activity. */
const reaches = Effect.fn("test.reaches")(function* (
  files: AvalonFiles["Service"],
  personId: AvalonPersonId,
  folderId: string,
  id: string,
  name: string,
) {
  const actor = tap(personId);
  const listed = yield* files.list(orgId, actor, { folderId }).pipe(
    Effect.map((page) => page.items.some((item) => item.id === id)),
    Effect.orElseSucceed(() => false),
  );
  const opened = yield* outcome(files.get(orgId, actor, { id }));
  const found = yield* files.search(orgId, actor, name).pipe(
    Effect.map((result) => result.hits.some((hit) => hit.item.id === id)),
    Effect.orElseSucceed(() => false),
  );
  const linked =
    (yield* files.bytesFor(orgId, { _tag: "person", personId, ownTap: false }, id)) !== undefined;
  const logged = yield* files.activity(orgId, actor, { folderId }).pipe(
    Effect.map((page) => page.changes.some((line) => line.item.id === id)),
    Effect.orElseSucceed(() => false),
  );
  return [listed, opened, found, linked, logged];
});

const sensitiveTurn = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_wakeup_sensitive_reads (org_id, wakeup_id, read_at)
    VALUES (${orgId}, ${chief.wakeupId}, 1)`;
});

flowTest("a turn that read nothing private saves a file the project's people reach", () =>
  Effect.gen(function* () {
    const { files } = yield* seedFlow;
    const folder = yield* files.folderFor(orgId, "project:projects:1");
    const saved = yield* files.saveForAgent(
      orgId,
      Effect.succeed(chief),
      { parentId: folder, name: "Slipway notes.md" },
      "plain",
      words("Measured at low tide."),
    );
    assert.isUndefined(saved.message);
    assert.isUndefined(saved.keptToOwners);
    assert.strictEqual(
      (yield* files.get(orgId, tap(people.owner), { id: saved.id })).item.audience,
      "team",
    );
    for (const person of [people.lead, people.member])
      assert.deepStrictEqual(yield* reaches(files, person, folder, saved.id, "Slipway"), [
        true,
        true,
        true,
        true,
        true,
      ]);
  }),
);

flowTest(
  "a file saved after a private read is the owners' alone on every route until an owner lifts it",
  () =>
    Effect.gen(function* () {
      const { files } = yield* seedFlow;
      const folder = yield* files.folderFor(orgId, "project:projects:1");
      yield* sensitiveTurn;
      const saved = yield* files.saveForAgent(
        orgId,
        Effect.succeed(chief),
        { parentId: folder, name: "Margin plan.md" },
        "private",
        words("Our margin on the refit."),
      );
      assert.strictEqual(saved.name, "Margin plan.md");
      assert.isTrue(saved.keptToOwners);
      assert.strictEqual(
        (yield* files.get(orgId, tap(people.owner), { id: saved.id })).item.audience,
        "owners",
      );
      for (const person of [people.owner, people.coOwner])
        assert.deepStrictEqual(yield* reaches(files, person, folder, saved.id, "Margin"), [
          true,
          true,
          true,
          true,
          true,
        ]);
      for (const person of [people.lead, people.member, people.projectPerson, people.teammate])
        assert.deepStrictEqual(
          yield* reaches(files, person, folder, saved.id, "Margin"),
          [false, false, false, false, false],
          person,
        );

      // Lifting the mark asks first, as for any owners-only file, and then the project reaches it.
      const lift = (plan?: string) => files.label(orgId, tap(people.owner), saved.id, null, plan);
      const asked = shown(yield* lift());
      assert.strictEqual(asked._tag, "wider");
      yield* confirm(lift);
      assert.deepStrictEqual(yield* reaches(files, people.member, folder, saved.id, "Margin"), [
        true,
        true,
        true,
        true,
        true,
      ]);
    }),
);

flowTest("a place already the owners' takes a private turn's file as it always did", () =>
  Effect.gen(function* () {
    const { files } = yield* seedFlow;
    const project = yield* files.folderFor(orgId, "project:projects:1");
    const folder = itemOf(yield* files.makeFolder(orgId, tap(people.owner), project, "Owners")).id;
    itemOf(yield* files.setAudience(orgId, tap(people.owner), folder, "owners"));
    yield* sensitiveTurn;
    const saved = yield* files.saveForAgent(
      orgId,
      Effect.succeed(chief),
      { parentId: folder, name: "Board.md" },
      "owners-place",
      words("Board notes."),
    );
    assert.isUndefined(saved.message);
    assert.isUndefined(saved.keptToOwners);
    // Its own mark stays clear: the folder keeps it to the owners, as before.
    assert.isNull(
      (yield* files.own.chainOf(orgId, saved.id)).at(-1)!.audience,
      "no mark of its own",
    );
  }),
);

flowTest("a turn a teammate is behind that read something private is refused, as before", () =>
  Effect.gen(function* () {
    const { files } = yield* seedFlow;
    const folder = yield* files.folderFor(orgId, "project:projects:1");
    const sql = yield* SqlClient.SqlClient;
    const memberTurn = { ...agentOn("member"), forPerson: people.member };
    yield* sql`INSERT INTO avalon_wakeup_sensitive_reads (org_id, wakeup_id, read_at)
      VALUES (${orgId}, ${memberTurn.wakeupId}, 1)`;
    const refused = yield* Effect.flip(
      files.saveForAgent(
        orgId,
        Effect.succeed(memberTurn),
        { parentId: folder, name: "Notes.md" },
        "member",
        () => Effect.die("Refuse before rendering"),
      ),
    );
    assert.strictEqual(refused.reason, "not_allowed");
    assert.strictEqual(
      refused.message,
      "This turn saw private information and can't save a file here.",
    );
    // The owner with a teammate behind the same turn is refused too.
    const shared = { ...chief, people: [people.owner, people.member] };
    yield* sensitiveTurn;
    assert.strictEqual(
      (yield* Effect.flip(
        files.saveForAgent(
          orgId,
          Effect.succeed(shared),
          { parentId: folder, name: "Notes.md" },
          "shared",
          () => Effect.die("Refuse before rendering"),
        ),
      )).reason,
      "not_allowed",
    );
    // A co-owner's turn saves, kept to the owners.
    const coOwnerTurn = { ...agentOn("coOwner"), forPerson: people.coOwner };
    yield* sql`INSERT INTO avalon_wakeup_sensitive_reads (org_id, wakeup_id, read_at)
      VALUES (${orgId}, ${coOwnerTurn.wakeupId}, 1)`;
    const saved = yield* files.saveForAgent(
      orgId,
      Effect.succeed(coOwnerTurn),
      { parentId: folder, name: "Notes.md" },
      "co-owner",
      words("Co-owner's notes."),
    );
    assert.isTrue(saved.keptToOwners);
    assert.strictEqual(
      (yield* files.get(orgId, tap(people.coOwner), { id: saved.id })).item.audience,
      "owners",
    );
  }),
);
