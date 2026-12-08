import {
  EnvironmentAuthorizationError,
  KinChatError,
  KinSpaceBody,
  kinOwnerLevel,
  kinSpaceParts,
  type KinOrgId,
  type KinPersonAccess,
  type KinPersonId,
  type KinSpaceChangeInput,
  type KinSpaceInput,
  type KinSpaceRow,
  type KinSpaceScope,
  type KinSpaceShapeInput,
  type KinSpaceValues,
  type KinSpaceView,
  type KinWorkPrincipal,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import type { PersonIdentity } from "../chat/KinIdentity.ts";
import { KinRefreshHub, KinRefreshObserver } from "../chat/KinRefreshHub.ts";
import { coalesced, viewHash } from "../hashedLive.ts";
import * as Operations from "../operations/Operations.ts";
import { accessOf } from "../people/KinAccess.ts";
import { REFUSAL_WORDS } from "../refusalWords.ts";
import { partiesWhere } from "../work/crm.ts";
import { KinRecords } from "../work/KinRecords.ts";
import { parseFields } from "../work/lists.ts";
import * as Clients from "../work/ownerClients.ts";
import { principalOfText } from "../work/projectSpine.ts";
import { toolNamesOf } from "../work/toolNames.ts";
import { KIN_SPACE_PRESETS } from "./presets.ts";

/**
 * Spaces: records shown through a stored definition. Each scope (everyone, members, one person)
 * keeps its own copy as rows in `kin_space_shapes`, one per change; a reader is shown their own
 * copy, else their role's, else everyone's, else the preset. Rows are read per viewer through the
 * list's own read, and every change, to a row or a copy, goes through `Operations.run`.
 */

const BodyJson = Schema.fromJsonString(KinSpaceBody);
const encodeBody = Schema.encodeEffect(BodyJson);
const decodeBody = Schema.decodeUnknownOption(BodyJson);

const invalid = (message: string) => new KinChatError({ reason: "invalid_state", message });
const isChatError = Schema.is(KinChatError);
const isAuthError = Schema.is(EnvironmentAuthorizationError);
const unavailable = new KinChatError({
  reason: "unavailable",
  message: "Avalon Flow couldn't read or save this space just now.",
});
/** A storage failure reaches a client as the space being unavailable, logged here. */
const settled = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.tapError((error) =>
      isChatError(error) || isAuthError(error)
        ? Effect.void
        : Effect.logWarning("Kin space read or write failed", { error: String(error) }),
    ),
    Effect.mapError((error): KinChatError | EnvironmentAuthorizationError =>
      isChatError(error) || isAuthError(error) ? error : unavailable,
    ),
  );
const isoOf = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
const unknownSpace = new KinChatError({ reason: "not_found", message: "There is no such space." });
const conflict = new KinChatError({
  reason: "conflict",
  message: "Someone changed this space just now, so nothing was saved. Look again and save.",
});

/** The scope a copy is stored under, for this person. */
const scopeKey = (scope: KinSpaceScope, personId: KinPersonId) =>
  scope === "mine" ? `person:${personId}` : scope === "members" ? "role:member" : "everyone";

interface Copy {
  readonly rev: number;
  readonly body: KinSpaceBody | null;
  readonly undoTo: number;
}

const latest = Effect.fn("KinSpaces.latest")(function* (
  orgId: KinOrgId,
  space: string,
  scope: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ rev: number; body: string | null; undoTo: number }>`SELECT rev,
      body_json AS body, undo_to AS "undoTo" FROM kin_space_shapes
    WHERE org_id = ${orgId} AND space_id = ${space} AND scope = ${scope}
    ORDER BY rev DESC LIMIT 1`;
  return row === undefined ? null : ({ ...row, body: bodyOf(row.body) } satisfies Copy);
});

const bodyOf = (json: string | null) => (json === null ? null : Option.getOrNull(decodeBody(json)));

/** Every space this company has: the shipped ones and any it defined for everyone. */
const spaceIds = Effect.fn("KinSpaces.ids")(function* (orgId: KinOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const stored = yield* sql<{ id: string }>`SELECT DISTINCT space_id AS id FROM kin_space_shapes
    WHERE org_id = ${orgId} AND scope = 'everyone' ORDER BY space_id`;
  return [...new Set([...Object.keys(KIN_SPACE_PRESETS), ...stored.map((row) => row.id)])];
});

/** The copy this person is shown, whose it is, and each scope's revision. */
const resolve = Effect.fn("KinSpaces.resolve")(function* (
  orgId: KinOrgId,
  space: string,
  personId: KinPersonId,
  access: KinPersonAccess | undefined,
) {
  const mine = yield* latest(orgId, space, scopeKey("mine", personId));
  const members = yield* latest(orgId, space, "role:member");
  const everyone = yield* latest(orgId, space, "everyone");
  const revs = { mine: mine?.rev ?? 0, members: members?.rev ?? 0, everyone: everyone?.rev ?? 0 };
  const preset = KIN_SPACE_PRESETS[space];
  const shared = everyone?.body ?? preset ?? null;
  if (mine?.body != null) return { body: mine.body, from: "mine" as const, revs, shared };
  if (access === "member" && members?.body != null)
    return { body: members.body, from: "members" as const, revs, shared };
  if (everyone?.body != null)
    return { body: everyone.body, from: "everyone" as const, revs, shared };
  if (preset !== undefined) return { body: preset, from: "preset" as const, revs, shared };
  return yield* unknownSpace;
});

/** Fields a clients row has for a space, as text; a field the list doesn't have reads null. */
const CLIENT_READS: Readonly<Record<string, (row: ClientRow) => string | null>> = {
  title: (row) => row.title,
  stage: (row) => text(parseFields(row.fieldsJson).stage),
  source: (row) => text(parseFields(row.fieldsJson).source),
  tags: (row) => {
    const tags = parseFields(row.fieldsJson).tags;
    return Array.isArray(tags) ? tags.join(", ") : null;
  },
  owner: (row) => `${row.ownerKind}:${row.ownerId}`,
  notes: (row) => (row.notes === "" ? null : row.notes),
  created: (row) => isoOf(row.createdAt),
  updated: (row) => isoOf(row.updatedAt),
};
/** What a space may change on a client, by field name. */
const CLIENT_WRITES = ["title", "stage", "source", "owner", "notes"] as const;
const text = (value: unknown) => (typeof value === "string" && value !== "" ? value : null);

interface ClientRow {
  readonly key: string;
  readonly rev: number;
  readonly title: string;
  readonly notes: string;
  readonly ownerKind: string;
  readonly ownerId: string;
  readonly fieldsJson: string;
  readonly sensitive: number;
  readonly createdAt: number;
  readonly updatedAt: number;
}

/** A body is checked against itself and the list it reads: every name it uses must exist. */
const checkBody = (body: KinSpaceBody, shared: KinSpaceBody | null, scope: KinSpaceScope) => {
  if (scope !== "everyone" && shared !== null) {
    if (JSON.stringify(body.records) !== JSON.stringify(shared.records))
      return invalid("A copy for one person or the members shows the same records as everyone's.");
  }
  const names = new Set(body.fields.map((field) => field.name));
  const unknown = body.fields.find((field) => !(field.name in CLIENT_READS));
  if (unknown !== undefined)
    return invalid(
      `A client has no field ${unknown.name}. Fields: ${Object.keys(CLIENT_READS).join(", ")}.`,
    );
  const ids = new Set<string>();
  for (const part of kinSpaceParts(body)) {
    if (ids.has(part.id)) return invalid(`Two parts are called ${part.id}; each needs its own id.`);
    ids.add(part.id);
    const used =
      part.type === "list"
        ? [
            ...part.show,
            ...(part.where ?? []).map((where) => where.field),
            ...(part.sort === undefined ? [] : [part.sort.field]),
            ...(part.group === undefined ? [] : [part.group]),
          ]
        : [...(part.fields ?? [])];
    const missing = used.find((name) => !names.has(name));
    if (missing !== undefined)
      return invalid(`${part.id} uses ${missing}, which isn't one of the space's fields.`);
  }
  return undefined;
};

/** Who is asking, as a person: their own session, or the person an agent's turn works for. */
export type SpaceCaller = {
  readonly people: ReadonlyArray<PersonIdentity>;
  readonly person: PersonIdentity;
  readonly operations: Operations.OperationCaller;
};

export const personCaller = (
  people: ReadonlyArray<PersonIdentity>,
  orgId: KinOrgId,
  rpcTag: "kin.spaces.change" | "kin.spaces.shape",
): SpaceCaller | KinChatError => {
  const person = people.find((one) => one.orgId === orgId);
  if (person === undefined)
    return new KinChatError({ reason: "not_allowed", message: REFUSAL_WORDS.ownerOnly });
  return {
    people,
    person,
    operations: { orgId, actor: { kind: "person", personId: person.personId }, via: "rpc", rpcTag },
  };
};

/**
 * A new copy of one scope's definition, an Undo of its last change, or dropping it. One's own
 * copy is anyone's to change; the members' and everyone's are the owner level's, which the
 * runner checks for every door.
 */
export const shape = Effect.fn("KinSpaces.shape")(function* (
  caller: SpaceCaller,
  input: KinSpaceShapeInput,
) {
  const sql = yield* SqlClient.SqlClient;
  const refresh = yield* KinRefreshObserver;
  const { orgId, space } = input;
  const { personId } = caller.person;
  const scope = scopeKey(input.scope, personId);
  const ops = yield* Operations.resolve();
  const outcome = yield* ops.run(
    input.scope === "mine" ? "space.shape" : "space.publish",
    caller.operations,
    {
      target: `${space}:${input.scope}`,
      args: { space, scope: input.scope, change: input.change._tag },
      execute: Effect.fn("KinSpaces.writeShape")(function* () {
        const access = yield* accessOf(orgId, personId);
        const { shared } = yield* resolve(orgId, space, personId, access);
        const current = yield* latest(orgId, space, scope);
        if (input.rev !== (current?.rev ?? 0)) return yield* conflict;
        const rev = (current?.rev ?? 0) + 1;
        const next = yield* nextCopy(orgId, space, scope, current, input, shared);
        const at = yield* Clock.currentTimeMillis;
        const bodyJson = next.body === null ? null : yield* encodeBody(next.body);
        yield* sql`INSERT INTO kin_space_shapes
              (org_id, space_id, scope, rev, body_json, undo_to, set_by, set_at, why)
            VALUES (${orgId}, ${space}, ${scope}, ${rev}, ${bodyJson}, ${next.undoTo},
              ${caller.operations.actor.kind === "agent" ? `agent:${caller.operations.actor.agentId}` : `person:${personId}`},
              ${at}, ${input.change._tag === "set" ? (input.change.why ?? null) : input.change._tag})`;
        // A space is part of how the company is laid out: screens drawing one hear the shell.
        yield* refresh.touch(orgId, "shell");
        return { rev };
      }),
    },
  );
  return outcome.value;
}, settled);

const nextCopy = Effect.fn("KinSpaces.nextCopy")(function* (
  orgId: KinOrgId,
  space: string,
  scope: string,
  current: Copy | null,
  input: KinSpaceShapeInput,
  shared: KinSpaceBody | null,
) {
  const change = input.change;
  switch (change._tag) {
    case "set": {
      const refused = checkBody(change.body, shared, input.scope);
      if (refused !== undefined) return yield* refused;
      return { body: change.body, undoTo: current?.rev ?? 0 };
    }
    case "clear":
      return { body: null, undoTo: current?.rev ?? 0 };
    case "undo": {
      if (current === null) return yield* invalid("Nothing to undo here.");
      if (current.undoTo === 0) return { body: null, undoTo: 0 };
      const sql = yield* SqlClient.SqlClient;
      const [back] = yield* sql<{ body: string | null; undoTo: number }>`SELECT body_json AS body,
          undo_to AS "undoTo" FROM kin_space_shapes
        WHERE org_id = ${orgId} AND space_id = ${space} AND scope = ${scope}
          AND rev = ${current.undoTo}`;
      return { body: bodyOf(back?.body ?? null), undoTo: back?.undoTo ?? 0 };
    }
  }
});

/** The space for this person: its definition, whose copy it is, and the rows they may read. */
export const view = Effect.fn("KinSpaces.view")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: KinSpaceInput,
) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId } = input;
  // Clients' own gate: anyone besides the owner level needs the Clients place.
  const viewer = yield* Clients.reader(people, orgId);
  const person = people.find((one) => one.orgId === orgId)!;
  const access = yield* accessOf(orgId, person.personId);
  const ownerLevel = viewer._tag === "ownerLevel";
  const works = yield* Clients.switchedOn(orgId, viewer);
  const found = yield* resolve(orgId, input.space, person.personId, access);
  const { body } = found;
  const where = yield* partiesWhere(
    orgId,
    body.records.kind === "prospect"
      ? { prospect: true, active: true }
      : {
          active: true,
          ...(body.records.kind === undefined ? {} : { kind: body.records.kind as "client" }),
        },
    viewer,
  );
  const stored = yield* sql<ClientRow>`SELECT c.key, c.rev, c.title, c.notes,
      c.owner_kind AS "ownerKind", c.owner_id AS "ownerId", c.fields_json AS "fieldsJson",
      c.sensitive, c.created_at AS "createdAt", c.updated_at AS "updatedAt"
    FROM kin_records c
    WHERE ${sql.and([sql`c.org_id = ${orgId}`, sql`c.register_id = 'clients'`, ...where])}
    ORDER BY c.updated_at DESC, c.key LIMIT 500`;
  const me = `person:${person.personId}`;
  // Without the Clients switch, a row is its name: what Clients shows them.
  const shown = works ? body.fields.map((field) => field.name) : ["title"];
  const rows: ReadonlyArray<KinSpaceRow> = stored.map((row) => {
    const values: Record<string, string | null> = {};
    for (const name of shown) values[name] = CLIENT_READS[name]?.(row) ?? null;
    const theirs = `${row.ownerKind}:${row.ownerId}` === me;
    return {
      key: row.key as KinSpaceRow["key"],
      rev: row.rev,
      values,
      ...(row.sensitive === 1 ? { sensitive: true as const } : {}),
      can: { edit: ownerLevel || (works && theirs), remove: ownerLevel },
    };
  });
  const names = yield* toolNamesOf(orgId, null);
  return {
    space: input.space,
    body,
    from: found.from,
    revs: found.revs,
    can: {
      add: ownerLevel || (works && body.records.kind === "prospect"),
      publish: kinOwnerLevel(access),
    },
    me,
    people: [
      ...[...names.people].map(([id, name]) => ({ id: `person:${id}`, name })),
      ...[...names.agents].map(([id, name]) => ({ id: `agent:${id}`, name })),
    ],
    rows,
  } satisfies KinSpaceView;
}, settled);

/** The spaces this person can open, by the name they are shown. */
export const list = Effect.fn("KinSpaces.list")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: KinOrgId,
) {
  const person = people.find((one) => one.orgId === orgId);
  if (person === undefined) return { spaces: [] };
  const reads = yield* Clients.reader(people, orgId).pipe(
    Effect.as(true),
    Effect.catchIf(
      (error) => error.reason === "not_allowed",
      () => Effect.succeed(false),
    ),
  );
  if (!reads) return { spaces: [] };
  const access = yield* accessOf(orgId, person.personId);
  const spaces = [];
  for (const id of yield* spaceIds(orgId)) {
    const found = yield* resolve(orgId, id, person.personId, access).pipe(Effect.option);
    if (Option.isSome(found)) spaces.push({ id, name: found.value.body.name });
  }
  return { spaces };
}, settled);

const fieldWrites = (values: KinSpaceValues) => {
  const unknown = Object.keys(values).find(
    (name) => !(CLIENT_WRITES as ReadonlyArray<string>).includes(name),
  );
  if (unknown !== undefined)
    return invalid(`${unknown} can't be changed here; it changes on its own or in Clients.`);
  const owner = values.owner == null ? undefined : principalOfText(values.owner);
  if (values.owner != null && owner === null)
    return invalid("Looks after is a person or an agent of the company.");
  return {
    ...(values.title == null ? {} : { name: values.title }),
    ...(values.stage === undefined ? {} : { stage: values.stage }),
    ...(values.source === undefined ? {} : { source: values.source }),
    ...(values.notes === undefined ? {} : { notes: values.notes ?? "" }),
    ...(owner == null ? {} : { owner: owner as KinWorkPrincipal }),
  };
};

/**
 * A record added, changed, moved (its group's field changed), removed or brought back, through
 * the list's own writer under the runner. Removing closes it; nothing is deleted.
 */
export const change = Effect.fn("KinSpaces.change")(function* (
  caller: SpaceCaller,
  input: KinSpaceChangeInput,
) {
  const { orgId } = input;
  const { person } = caller;
  const access = yield* accessOf(orgId, person.personId);
  const { body } = yield* resolve(orgId, input.space, person.personId, access);
  const prospect = body.records.kind === "prospect";
  const ops = yield* Operations.resolve();
  const c = input.change;
  switch (c._tag) {
    case "add": {
      const fields = fieldWrites(c.values);
      if (isChatError(fields)) return yield* fields;
      if (fields.name === undefined) return yield* invalid("A new one needs a name.");
      const { name, ...rest } = fields;
      const outcome = yield* ops.run("record.add", caller.operations, {
        target: input.space,
        args: { space: input.space, fields: Object.keys(c.values).sort() },
        execute: () =>
          Clients.createParty(caller.people, {
            orgId,
            name,
            ...(prospect ? { prospect: true } : {}),
            ...(rest.stage == null ? {} : { stage: rest.stage }),
            ...(rest.source == null ? {} : { source: rest.source }),
            ...(rest.notes === undefined || rest.notes === "" ? {} : { notes: rest.notes }),
            ...(rest.owner === undefined ? {} : { owner: rest.owner }),
            clientRequestId: c.clientRequestId,
          }),
      });
      return { key: outcome.value.key, rev: outcome.value.rev };
    }
    case "edit": {
      const fields = fieldWrites(c.values);
      if (isChatError(fields)) return yield* fields;
      const outcome = yield* ops.run("record.edit", caller.operations, {
        target: c.key,
        args: { space: input.space, key: c.key, fields: Object.keys(c.values).sort() },
        execute: () =>
          Clients.updateParty(caller.people, { orgId, key: c.key, rev: c.rev, ...fields }),
      });
      return { key: outcome.value.key, rev: outcome.value.rev };
    }
    case "remove":
    case "restore": {
      const outcome = yield* ops.run("record.edit", caller.operations, {
        operation: c._tag === "remove" ? "record.remove" : "record.restore",
        target: c.key,
        args: { space: input.space, key: c.key },
        execute: () =>
          Clients.updateParty(caller.people, {
            orgId,
            key: c.key,
            rev: c.rev,
            active: c._tag === "restore",
          }),
      });
      return { key: outcome.value.key, rev: outcome.value.rev };
    }
  }
}, settled);

const BATCH_WINDOW = Duration.millis(50);
const hashOf = (built: KinSpaceView) => viewHash(JSON.stringify(built));

/**
 * `kin.spaces.subscribe`: the view at once, then again whenever a record or the definition moves
 * and the viewer's view differs from what they hold. Built per viewer each time, so access taken
 * away takes its rows with the next build.
 */
export const subscribe = (people: ReadonlyArray<PersonIdentity>, input: KinSpaceInput) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const records = yield* KinRecords;
      const hub = yield* KinRefreshHub;
      let sent: string | null = null;
      const build = Effect.gen(function* () {
        const built = yield* view(people, input);
        const hash = hashOf(built);
        if (hash === sent) return [];
        sent = hash;
        return [built];
      });
      let started = false;
      const moved = Stream.merge(
        records.changes(input.orgId).pipe(
          Stream.map(() => {
            if (started) return "tick" as const;
            started = true;
            return "start" as const;
          }),
        ),
        hub.changes(input.orgId).pipe(Stream.map(() => "topic" as const)),
      );
      return coalesced(
        moved,
        () => build,
        (asked) => (asked.includes("start") ? undefined : BATCH_WINDOW),
      );
    }),
  );
