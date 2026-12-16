import { KinSpaceBody, KinSpaceId, type KinOrgId, type KinPersonId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { KIN_OWNER_LEVEL } from "../../work/teamView.ts";
import { KIN_SPACE_PRESETS } from "../presets.ts";
import { spaceHomeOpenTo } from "../spaceOpen.ts";
import { decode, saved, type Saved } from "./store.ts";
import { parseWorkflowOrigin } from "./work.ts";

const TEAM = "";
const StoredBody = Schema.fromJsonString(
  Schema.Struct({
    ...KinSpaceBody.fields,
    archived: Schema.optional(Schema.Boolean),
  }),
);
const decodeStored = Schema.decodeUnknownOption(StoredBody);

const latestShape = Effect.fn("SpaceProcesses.latestShape")(function* (
  orgId: KinOrgId,
  space: string,
  personId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ body: string | null }>`SELECT body_json AS body
    FROM kin_space_shapes
    WHERE org_id = ${orgId} AND space_id = ${space} AND person_id = ${personId}
    ORDER BY rev DESC LIMIT 1`;
  if (row === undefined || row.body === null) return null;
  return Option.getOrNull(decodeStored(row.body));
});

const teamStarter = Effect.fn("SpaceProcesses.teamStarter")(function* (
  orgId: KinOrgId,
  space: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ body: string | null }>`SELECT body_json AS body
    FROM kin_space_shapes
    WHERE org_id = ${orgId} AND space_id = ${space} AND person_id = ${TEAM} AND rev = 1
    LIMIT 1`;
  if (row === undefined || row.body === null) return null;
  return Option.getOrNull(decodeStored(row.body));
});

const openSpaceName = Effect.fn("SpaceProcesses.openSpaceName")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  space: KinSpaceId,
) {
  const stored = yield* latestShape(orgId, space, personId);
  const team = yield* latestShape(orgId, space, TEAM);
  if (stored?.archived === true || team?.archived === true) return null;
  const preset = Object.hasOwn(KIN_SPACE_PRESETS, space) ? KIN_SPACE_PRESETS[space] : undefined;
  const body = stored ?? team ?? preset;
  if (body === undefined) return null;
  const starter = space.startsWith("team-")
    ? ((yield* teamStarter(orgId, space)) ?? undefined)
    : undefined;
  if (!(yield* spaceHomeOpenTo(orgId, KIN_OWNER_LEVEL, space, starter))) return null;
  return body.name;
});

/** The live workflow and its Space's name when every one of `readers` may see its card and open its Space. */
const openTo = Effect.fn("SpaceProcesses.openTo")(function* (
  orgId: KinOrgId,
  processId: string,
  space: KinSpaceId,
  readers: ReadonlyArray<KinPersonId>,
) {
  let row: Saved | undefined;
  let spaceName: string | null = null;
  for (const personId of readers) {
    const found = yield* saved({ orgId, personId, space }, processId, "owners").pipe(
      Effect.orElseSucceed(() => [] as ReadonlyArray<Saved>),
    );
    if (found[0] === undefined || found[0].status === "removed") return undefined;
    const name = yield* openSpaceName(orgId, personId, space).pipe(
      Effect.orElseSucceed(() => null),
    );
    if (name === null) return undefined;
    row ??= found[0];
    spaceName ??= name;
  }
  return row === undefined || spaceName === null ? undefined : { row, spaceName };
});

/**
 * The `workflows`' names for a chat's `readers`: each one every reader can open (`openTo`), the
 * rest counted as others, which is true for every reader.
 */
export const workflowNamesFor = Effect.fn("SpaceProcesses.workflowNamesFor")(function* (
  orgId: KinOrgId,
  workflows: ReadonlyArray<{ readonly id: string; readonly name: string; readonly space: string }>,
  readers: ReadonlyArray<KinPersonId>,
) {
  const names: Array<string> = [];
  for (const one of workflows)
    if ((yield* openTo(orgId, one.id, KinSpaceId.make(one.space), readers)) !== undefined)
      names.push(one.name);
  const others = workflows.length - names.length;
  return [
    ...names,
    ...(others === 0 ? [] : [`${others} other ${others === 1 ? "workflow" : "workflows"}`]),
  ].join(", ");
});

export type TaskWorkflowOrigin =
  | {
      readonly openable: true;
      readonly name: string;
      readonly space: KinSpaceId;
      readonly spaceName: string;
      readonly status: Exclude<Saved["status"], "removed">;
    }
  | { readonly openable: false };

/**
 * Resolves a workflow-created task's provenance for `readers` (every live owner-level person
 * reading the result, or `null` for teammates/keyed/shared turns). Reuses `saved(..., "owners")`
 * and `spaceHomeOpenTo` so only readers who may see the live workflow's card and open its Space
 * receive the name and link; removed workflows always return the bare fact only.
 */
export const taskWorkflowOrigin = Effect.fn("SpaceProcesses.taskWorkflowOrigin")(function* (
  orgId: KinOrgId,
  originKey: string,
  readers: ReadonlyArray<KinPersonId> | null,
) {
  const parsed = parseWorkflowOrigin(originKey);
  if (parsed === null) return undefined;
  if (readers === null) return { openable: false as const };
  const open = yield* openTo(orgId, parsed.processId, parsed.spaceId, readers);
  if (open === undefined) return { openable: false as const };
  const { row, spaceName } = open;
  if (row.status === "removed") return { openable: false as const };
  const def = yield* decode(row.body).pipe(Effect.orElseSucceed(() => null));
  if (def === null) return { openable: false as const };
  return {
    openable: true as const,
    name: def.name,
    space: parsed.spaceId,
    spaceName,
    status: row.status,
  } satisfies TaskWorkflowOrigin;
});
