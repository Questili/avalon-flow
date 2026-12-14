import {
  KinSpaceBody,
  kinSpaceListsRead,
  type KinOrgId,
  type KinPersonId,
  type KinSpaceId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { sectionOnFor } from "../../shell/KinShell.ts";
import { KIN_OWNER_LEVEL } from "../../work/teamView.ts";
import { isSpaceRegister, resolveCustomRegister } from "../customRegisterSource.ts";
import { KIN_SPACE_PRESETS } from "../presets.ts";
import { escape } from "./describe.ts";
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

/** Mirrors `KinSpaces.checkProcessSpace` without importing `KinSpaces` (which depends on `ownerWork`). */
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

  let kind: string = space;
  if (space.startsWith("team-")) {
    const starter = yield* teamStarter(orgId, space);
    if (starter === null) return null;
    const details = starter.pages
      .find((page) => page.id === "entry")
      ?.blocks.find((block) => block.id === "details");
    if (details?.type === "record" && isSpaceRegister(details.list)) {
      const register = yield* resolveCustomRegister(orgId, KIN_OWNER_LEVEL, details.list);
      return register === null ? null : body.name;
    }
    if (details?.type === "record") kind = details.list === "invoices" ? "money" : details.list;
    else if (!starter.composed && kinSpaceListsRead(starter).includes("clients")) kind = "clients";
  }
  if (kind === "projects" && !(yield* sectionOnFor(orgId, "clients"))) return null;
  if ((kind === "clients" || kind === "money") && !(yield* sectionOnFor(orgId, kind))) return null;
  return body.name;
});

export type TaskWorkflowOrigin =
  | {
      readonly openable: true;
      readonly name: string;
      readonly space: KinSpaceId;
      readonly spaceName: string;
      readonly status: Saved["status"];
    }
  | { readonly openable: false };

/**
 * Resolves a workflow-created task's provenance for `readers` (every live owner-level person
 * reading the result, or `null` for teammates/keyed/shared turns). Reuses `saved(..., "owners")`
 * so only readers who may see the workflow's card and open its Space receive the name and link.
 */
export const taskWorkflowOrigin = Effect.fn("SpaceProcesses.taskWorkflowOrigin")(function* (
  orgId: KinOrgId,
  originKey: string,
  readers: ReadonlyArray<KinPersonId> | null,
) {
  const parsed = parseWorkflowOrigin(originKey);
  if (parsed === null) return undefined;
  if (readers === null || readers.length === 0) return { openable: false as const };

  let row: Saved | undefined;
  let spaceName: string | null = null;
  for (const personId of readers) {
    const found = yield* saved(
      { orgId, personId, space: parsed.spaceId },
      parsed.processId,
      "owners",
    ).pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<Saved>));
    if (found[0] === undefined) return { openable: false as const };
    const name = yield* openSpaceName(orgId, personId, parsed.spaceId).pipe(
      Effect.orElseSucceed(() => null),
    );
    if (name === null) return { openable: false as const };
    row ??= found[0];
    spaceName ??= name;
  }
  if (row === undefined || spaceName === null) return { openable: false as const };
  const def = yield* decode(row.body).pipe(Effect.orElseSucceed(() => null));
  if (def === null) return { openable: false as const };
  return {
    openable: true as const,
    name: escape(def.name, '"'),
    space: parsed.spaceId,
    spaceName,
    status: row.status,
  } satisfies TaskWorkflowOrigin;
});
