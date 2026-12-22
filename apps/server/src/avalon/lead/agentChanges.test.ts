import { assert, it } from "@effect/vitest";
import { AvalonChatError, type AvalonSpaceView } from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as AvalonSpaces from "../spaces/AvalonSpaces.ts";
import { agentId, askTurn, layer, orgId, rhea, seed } from "../questions/AvalonAsks.testkit.ts";
import { AVALON_OWNER_LEVEL } from "../work/teamView.ts";
import { agentChanges, ownerLevelUndoAgentChange } from "./agentChanges.ts";

const isChatError = Schema.is(AvalonChatError);

it.effect("undo archives clean clients and projects, but never edits or linked parents", () =>
  Effect.gen(function* () {
    const { records } = yield* seed();
    const writer = { actor: { _tag: "agent", agentId }, via: "lead" } as const;
    const owner = { _tag: "person", personId: rhea.personId } as const;
    for (const list of ["clients", "projects"]) {
      for (const mode of ["clean", "edited", "linked"]) {
        const title = `${list} ${mode}`;
        const { row } = yield* records.create(orgId, writer, {
          list,
          title,
          owner,
          originKey: title,
        });
        const [creation] = yield* agentChanges(AVALON_OWNER_LEVEL, orgId, agentId);
        assert.isTrue(creation!.undo);
        const undo = ownerLevelUndoAgentChange({
          orgId,
          agentId,
          seq: creation!.seq,
          by: rhea.personId,
        });
        if (mode === "clean") {
          yield* undo;
          assert.strictEqual((yield* records.get(orgId, row.key))?.state, "dropped");
          assert.include(yield* Effect.flip(undo), { reason: "invalid_state" });
          continue;
        }
        if (mode === "edited")
          yield* records.update(orgId, writer, row.key, { title: `${title} renamed` });
        else
          yield* records.create(orgId, writer, {
            title: `Child of ${title}`,
            owner,
            originKey: `child:${title}`,
            ...(list === "clients" ? { partyId: row.recordId } : { projectId: row.recordId }),
          });
        const refreshed = (yield* agentChanges(AVALON_OWNER_LEVEL, orgId, agentId)).find(
          (change) => change.seq === creation!.seq,
        );
        assert.include(refreshed, { undo: false, since: true });
        assert.include(yield* Effect.flip(undo), { reason: "invalid_state" });
        assert.strictEqual((yield* records.get(orgId, row.key))?.state, "open");
      }
    }
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "walkthrough: undo respects client links and archiving a Chief Space preserves its pin and layout",
  () =>
    Effect.gen(function* () {
      const { sql, records, direct } = yield* seed();
      yield* sql`UPDATE avalon_leads SET domain = 'chief-of-staff' WHERE agent_id = ${agentId}`;
      const { wakeupId } = yield* askTurn(
        "Create a client, launch project and launch desk",
        direct.chatId,
        rhea,
      );
      const writer = { actor: { _tag: "agent", agentId }, via: "lead", wakeupId } as const;
      const holder = { _tag: "person", personId: rhea.personId } as const;
      const { row: client } = yield* records.create(orgId, writer, {
        list: "clients",
        title: "Invented Cedar",
        owner: holder,
        originKey: "client",
      });
      const { row: project } = yield* records.create(orgId, writer, {
        list: "projects",
        title: "Launch",
        owner: holder,
        originKey: "project",
        partyId: client.recordId,
      });
      const space = "mine-walkthroughdesk01";
      const person = AvalonSpaces.personCaller([rhea], orgId, "avalon.spaces.shape");
      if (isChatError(person)) return yield* person;
      const chief = {
        ...person,
        operations: {
          orgId,
          actor: { kind: "agent" as const, agentId, personId: rhea.personId },
          via: `turn:${wakeupId}`,
          wakeupId,
        },
      };
      const made = yield* AvalonSpaces.shape(
        chief,
        {
          orgId,
          space,
          rev: 0,
          ops: [
            { op: "add", into: "home", part: { id: "tasks", type: "slot", slot: "taskQueue" } },
          ],
        },
        { create: "Launch desk" },
      );
      assert.isTrue(made.ok);
      const pin = `space:${space}`;
      yield* AvalonSpaces.setBar([rhea], { orgId, scope: "personal", rev: 0, tabs: [pin] });

      assert.deepStrictEqual((yield* AvalonSpaces.list([rhea], orgId)).bar.personal.tabs, [pin]);
      const changes = agentChanges(AVALON_OWNER_LEVEL, orgId, agentId);
      const [addedProject, addedClient] = yield* changes;
      const undo = (seq: number) =>
        ownerLevelUndoAgentChange({ orgId, agentId, seq, by: rhea.personId });
      assert.include(addedProject, { key: project.key, undo: true });
      assert.include(addedClient, { key: client.key, undo: false, linkedSince: true });
      const undoClient = undo(addedClient!.seq);
      assert.include(yield* Effect.flip(undoClient), { reason: "invalid_state" });
      yield* undo(addedProject!.seq);
      assert.strictEqual((yield* records.get(orgId, project.key))?.state, "dropped");
      // A dropped project still names the client until explicitly unlinked.
      assert.include(yield* Effect.flip(undoClient), { reason: "invalid_state" });
      yield* records.update(orgId, { actor: holder, via: "owner" }, project.key, { partyId: null });
      assert.isTrue((yield* changes).find((change) => change.seq === addedClient!.seq)?.undo);
      yield* undoClient;
      assert.strictEqual((yield* records.get(orgId, client.key))?.state, "dropped");

      const first = yield* Deferred.make<void>();
      const views: Array<AvalonSpaceView> = [];
      yield* AvalonSpaces.subscribe([rhea], { orgId, space }).pipe(
        Stream.tap((view) => {
          views.push(view);
          return Deferred.succeed(first, undefined);
        }),
        Stream.runDrain,
        Effect.forkChild,
      );
      yield* Deferred.await(first);
      const change = { orgId, space, rev: made.rev, archive: true };
      assert.include(yield* Effect.flip(AvalonSpaces.shape(chief, change)), {
        reason: "not_allowed",
      });
      for (const archive of [true, false]) {
        const rev = archive ? made.rev : made.rev + 1;
        assert.isTrue((yield* AvalonSpaces.shape(person, { orgId, space, rev, archive })).ok);
        yield* TestClock.adjust("2 seconds");
        assert.strictEqual(views.at(-1)?.privateArchived, archive);
        assert.deepStrictEqual(views.at(-1)?.body, views[0]!.body);
        const { spaces, bar } = yield* AvalonSpaces.list([rhea], orgId);
        assert.deepStrictEqual(
          spaces.filter((one) => one.id === space).map((one) => one.dock),
          [!archive],
        );
        assert.deepStrictEqual(bar.personal.tabs, archive ? [] : [pin]);
      }
      assert.deepStrictEqual(
        views.map((view) => view.rev),
        [1, 2, 3],
      );
    }).pipe(Effect.provide(layer)),
);
