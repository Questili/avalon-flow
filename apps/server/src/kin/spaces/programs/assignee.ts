import { KinChatError, type KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { personMiss, personNamed } from "../../people/personNamed.ts";
import type { Process, Step } from "./model.ts";

/** The same process with each createTask assignee replaced, in steps, branches and routines. */
const mapAssignees = Effect.fn("SpaceProcesses.mapAssignees")(function* <E, R>(
  process: Process,
  rename: (assignee: string) => Effect.Effect<string, E, R>,
) {
  const names = new Map<string, string>();
  const collect = (list: readonly Step[]): void => {
    for (const step of list) {
      if (
        "action" in step &&
        step.action === "createTask" &&
        typeof step.with.assignee === "string"
      )
        names.set(step.with.assignee, step.with.assignee);
      else if ("if" in step) collect([...step.then, ...(step.otherwise ?? [])]);
      else if ("forEach" in step) collect(step.steps);
    }
  };
  collect(process.steps);
  for (const list of Object.values(process.routines ?? {})) collect(list);
  if (names.size === 0) return process;
  for (const name of names.keys()) names.set(name, yield* rename(name));
  const map = (list: readonly Step[]): Step[] =>
    list.map((step) => {
      if (
        "action" in step &&
        step.action === "createTask" &&
        typeof step.with.assignee === "string"
      )
        return { ...step, with: { ...step.with, assignee: names.get(step.with.assignee)! } };
      if ("if" in step)
        return {
          ...step,
          // oxlint-disable-next-line unicorn/no-thenable -- Step contract uses 'then' for branch steps
          then: map(step.then),
          ...(step.otherwise ? { otherwise: map(step.otherwise) } : {}),
        };
      if ("forEach" in step) return { ...step, steps: map(step.steps) };
      return step;
    });
  const routines = process.routines;
  return {
    ...process,
    steps: map(process.steps),
    ...(routines
      ? {
          routines: Object.fromEntries(
            Object.entries(routines).map(([name, list]) => [name, map(list)]),
          ),
        }
      : {}),
  } satisfies Process;
});

/**
 * Names become person ids when a draft is saved, by the lookup the task tools use: an owner-level
 * maker may give a task to anyone in the company. A later rename still finds them.
 */
export const resolveAssignees = (orgId: KinOrgId, process: Process) =>
  mapAssignees(process, (typed) =>
    Effect.flatMap(personNamed(orgId, typed), (found) =>
      found._tag === "found"
        ? Effect.succeed<string>(found.item.id)
        : Effect.fail(
            new KinChatError({ reason: "invalid_state", message: personMiss(typed, found) }),
          ),
    ),
  );

/** For the card: who the task goes to, by today's name. */
export const namedAssignees = (orgId: KinOrgId, process: Process) =>
  mapAssignees(process, (id) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const [row] = yield* sql<{ name: string; removedAt: number | null }>`SELECT
        display_name AS name, removed_at AS "removedAt" FROM kin_people
        WHERE org_id = ${orgId} AND person_id = ${id}`;
      return row && row.removedAt === null ? row.name : "the maker, as that person has left";
    }),
  );
