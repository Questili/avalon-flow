import { AvalonPersonId, type AvalonOrgId } from "@t3tools/contracts/avalonChat";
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
  const store = yield* spaceStore();
  const out = yield* store.publish(orgId, {
    sources: starterSources(),
    over: (yield* store.company(orgId)).definition,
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

const AUDIT = `space: audit
name: Audit
kinds:
  things:
    title: [name, branch]
    words: { one: Thing, many: Things, add: Add thing }
    fields:
      name: { type: text, need: true }
      branch: { type: text }
      holder: { type: person }
      due: { type: date }
    stages: { counting: {}, counted: {} }
    moves: { finish: { from: [counting], to: counted } }
    done: stage = 'counted'
    waits: { on: holder, by: due }
roles:
  viewer:
    things: { see: all, show: [name] }
  keeper:
    things: { see: all, show: all }
screens:
  home:
    all: { list: things, show: [name] }
`;

/**
 * One record called "Mug · Andheri", late, on a step and held by `by`, of which `reader` is shown
 * only the name: whatever else reaches them of it leaked.
 */
export const addHalfShown = Effect.fn("tasksTestkit.addHalfShown")(function* (
  orgId: AvalonOrgId,
  by: AvalonPersonId,
  reader: AvalonPersonId,
) {
  const store = yield* spaceStore();
  const { sources, definition } = yield* store.company(orgId);
  const out = yield* store.publish(orgId, {
    sources: [...sources, { space: "audit", version: 1, body: AUDIT }],
    over: definition,
    checkId: "check-audit",
    by,
  });
  if (!out.ok) return yield* Effect.die(out);
  yield* store.setRoles(orgId, { space: "audit", person: reader, roles: ["viewer"], by });
  const [id] = yield* writeAs(orgId, by, [
    {
      do: "add",
      kind: "things",
      with: { name: "Mug", branch: "Andheri", holder: by, due: "1969-12-30" },
    },
  ]);
  return id!;
});
