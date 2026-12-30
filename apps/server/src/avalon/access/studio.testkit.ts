import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { systemWho } from "../spaceEngine/service/chatRefs.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import type { Cmd } from "../spaceEngine/types.ts";

/**
 * A small Space for tests of what the app files under a record. Someone holding `crew` opens the
 * clients they look after, the projects they lead or are on, and their own tasks with those of a
 * project they lead; someone holding `team`, every one not `kept`, and changes none. The owner level opens them all.
 */
const STUDIO = `
space: studio
name: Studio
kinds:
  clients:
    title: name
    words: { one: Client, many: Clients, add: New client }
    fields:
      name: { type: text, need: true }
      email: { type: text, as: email }
      account: { type: person }
      kept: { type: choice, of: ["yes", "no"], start: "'no'" }
  projects:
    title: name
    words: { one: Project, many: Projects, add: New project }
    fields:
      name: { type: text, need: true }
      lead: { type: person }
      crew: { type: person, many: true }
      client: { type: link, to: clients }
      kept: { type: choice, of: ["yes", "no"], start: "'no'" }
  tasks:
    title: title
    words: { one: Task, many: Tasks, add: New task }
    fields:
      title: { type: text, need: true }
      holder: { type: person }
      project: { type: link, to: projects }
      kept: { type: choice, of: ["yes", "no"], start: "'no'" }
    stages: { open: {}, done: {} }
    moves:
      finish: { from: [open], to: done }
      reopen: { from: [done], to: open }
    done: "stage = 'done'"
roles:
  crew:
    clients: { see: "account = me", show: all, do: [edit] }
    projects: { see: "lead = me or crew has me", show: all, do: [edit] }
    tasks: { see: "holder = me or project.lead = me", show: all, do: [add, edit, finish, reopen] }
  team:
    clients: { see: "kept = 'no'", show: all, do: [] }
    projects: { see: "kept = 'no'", show: all, do: [] }
    tasks: { see: "kept = 'no' and (blank(project) or project.kept = 'no')", show: all, do: [add, edit, finish, reopen] }
`;

let asked = 0;
const act = Effect.fn("AvalonScopes.testAct")(function* (
  orgId: AvalonOrgId,
  commands: ReadonlyArray<Cmd>,
) {
  const done = yield* (yield* spaceStore()).act(orgId, systemWho(), {
    requestId: `test-${(asked += 1)}`,
    via: "test",
    commands,
  });
  return "ok" in done && done.ok ? done.wrote : yield* Effect.die(done);
});
type Fields = Readonly<Record<string, unknown>>;

/** Adds a record and answers its id, such as `projects:1`. */
export const addRecord = (
  orgId: AvalonOrgId,
  kind: "clients" | "projects" | "tasks",
  fields: Fields,
) => act(orgId, [{ do: "add", kind, with: fields }]).pipe(Effect.map((wrote) => wrote[0]!.id));

export const editRecord = (orgId: AvalonOrgId, id: string, fields: Fields) =>
  act(orgId, [{ do: "edit", id, with: fields }]).pipe(Effect.asVoid);

/** Closes a record to everyone holding `team`, or opens it to them again. */
export const keepRecord = (orgId: AvalonOrgId, id: string, kept = true) =>
  editRecord(orgId, id, { kept: kept ? "yes" : "no" });

export const holdRoles = Effect.fn("AvalonScopes.testRoles")(function* (
  orgId: AvalonOrgId,
  person: string,
  roles: ReadonlyArray<"crew" | "team">,
) {
  yield* (yield* spaceStore()).setRoles(orgId, { space: "studio", person, roles, by: "test" });
});

/** The company with the studio Space live and everyone in it holding `roles`. */
export const openStudio = Effect.fn("AvalonScopes.testStudio")(function* (
  orgId: AvalonOrgId,
  ...roles: ReadonlyArray<"crew" | "team">
) {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* spaceStore();
  const { definition } = yield* store.company(orgId);
  const live = yield* store.publish(orgId, {
    sources: [{ space: "studio", version: 1, body: STUDIO }],
    over: definition,
    checkId: "test",
    by: "test",
  });
  if (!live.ok) return yield* Effect.die(live.say);
  const people = yield* sql<{ id: string }>`SELECT person_id AS id FROM avalon_people
    WHERE org_id = ${orgId} AND removed_at IS NULL ORDER BY person_id`;
  for (const { id } of people) yield* holdRoles(orgId, id, roles);
});
