import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { agentId, layer, orgId, rhea, seed } from "../questions/KinAsks.testkit.ts";
import { KIN_OWNER_LEVEL } from "../work/teamView.ts";
import { agentChanges, ownerLevelUndoAgentChange } from "./agentChanges.ts";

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
        const [creation] = yield* agentChanges(KIN_OWNER_LEVEL, orgId, agentId);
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
        const refreshed = (yield* agentChanges(KIN_OWNER_LEVEL, orgId, agentId)).find(
          (change) => change.seq === creation!.seq,
        );
        assert.include(refreshed, { undo: false, since: true });
        assert.include(yield* Effect.flip(undo), { reason: "invalid_state" });
        assert.strictEqual((yield* records.get(orgId, row.key))?.state, "open");
      }
    }
  }).pipe(Effect.provide(layer)),
);
