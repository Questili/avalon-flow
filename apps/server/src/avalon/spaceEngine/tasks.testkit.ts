import { AvalonPersonId, type AvalonOrgId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { senseAfresh } from "../pulse/lastTick.ts";
import type { Cmd } from "./engine.ts";
import { spaceStore } from "./service/SpaceRecords.ts";
import { starterSources } from "./starters/starters.ts";

let requests = 0;

/** The starter Spaces, published. */
export const publishStarters = Effect.fn("tasksTestkit.publish")(function* (
  orgId: AvalonOrgId,
  by: AvalonPersonId,
) {
  const out = yield* (yield* spaceStore()).publish(orgId, {
    sources: starterSources(),
    over: 0,
    checkId: "check-1",
    by,
  });
  if (!out.ok) return yield* Effect.die(out);
});

/** This person works in Tasks: sees all but private ones, and does their own. */
export const worksInTasks = Effect.fn("tasksTestkit.worksIn")(function* (
  orgId: AvalonOrgId,
  person: AvalonPersonId,
  by: AvalonPersonId,
) {
  yield* (yield* spaceStore()).setRoles(orgId, {
    space: "tasks",
    person,
    roles: ["team", "task_worker"],
    by,
  });
});

/** Writes as an owner; the ids it wrote, in order. */
export const writeAs = Effect.fn("tasksTestkit.write")(function* (
  orgId: AvalonOrgId,
  by: AvalonPersonId,
  commands: ReadonlyArray<Cmd>,
) {
  const out = yield* (yield* spaceStore()).act(
    orgId,
    { id: by, owner: true, roles: [] },
    { requestId: `testkit-${(requests += 1)}`, via: "app", commands },
  );
  if (!("ok" in out)) return yield* Effect.die(out);
  yield* senseAfresh(orgId);
  return out.wrote.map((one) => one.id);
});

/** One task; publishes the starter Spaces on the first. Its holder gets the role that sees it. */
export const addTask = Effect.fn("tasksTestkit.add")(function* (
  orgId: AvalonOrgId,
  by: AvalonPersonId,
  task: {
    readonly title: string;
    readonly ownerId?: string;
    readonly dueAt?: number;
    readonly also?: Record<string, string | ReadonlyArray<string>>;
  },
) {
  const store = yield* spaceStore();
  if ((yield* store.company(orgId)).c.kinds.tasks === undefined) yield* publishStarters(orgId, by);
  const holder = task.ownerId ?? by;
  const sql = yield* SqlClient.SqlClient;
  const people = yield* sql`SELECT 1 FROM avalon_people
    WHERE org_id = ${orgId} AND person_id = ${holder}`;
  if (holder !== by && people.length > 0)
    yield* worksInTasks(orgId, AvalonPersonId.make(holder), by);
  const [id] = yield* writeAs(orgId, by, [
    {
      do: "add",
      kind: "tasks",
      with: {
        what: task.title,
        owner: holder,
        ...(task.dueAt === undefined
          ? {}
          : { due: DateTime.formatIsoDateUtc(DateTime.makeUnsafe(task.dueAt)) }),
        ...task.also,
      },
    },
  ]);
  return id!;
});

/** Clients by name, `clients:1` first. `seenBy` see them all; the first of them looks after them. */
export const addClients = Effect.fn("tasksTestkit.clients")(function* (
  orgId: AvalonOrgId,
  by: AvalonPersonId,
  names: ReadonlyArray<string>,
  seenBy: ReadonlyArray<string> = [],
) {
  const store = yield* spaceStore();
  if ((yield* store.company(orgId)).c.kinds.clients === undefined)
    yield* publishStarters(orgId, by);
  for (const person of seenBy)
    yield* store.setRoles(orgId, {
      space: "clients",
      person: AvalonPersonId.make(person),
      roles: ["sales", "client_keeper"],
      by,
    });
  return yield* writeAs(
    orgId,
    by,
    names.map((name) => ({
      do: "add",
      kind: "clients",
      with: { name, looks_after: seenBy[0] ?? by },
    })),
  );
});
