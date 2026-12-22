import { KinChatError, KinEngineProblemLine, NonNegativeInt } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Stream from "effect/Stream";

import { ownerLevel } from "../people/KinAccess.ts";
import { treeOf } from "../spaceEngine/build/body.ts";
import { SpaceBuildHost, type Asker, type SpaceBuild } from "../spaceEngine/build/build.ts";
import { GUIDE, GUIDE_EXAMPLE } from "../spaceEngine/build/guide.ts";
import { commandsOf, figureText, shownRows } from "../spaceEngine/build/records.ts";
import { defsOf } from "../spaceEngine/build/whole.ts";
import { capital, listed as listedNames, manyOf } from "../spaceEngine/build/words.ts";
import type { Def, FieldDef } from "../spaceEngine/lang.ts";
import { rightsOf, type Rights } from "../spaceEngine/service/rights.ts";
import { SpaceRecords } from "../spaceEngine/service/SpaceRecords.ts";
import type { Cmd, Company, FigureAsk, ListAsk, SpaceStore } from "../spaceEngine/types.ts";
import { homeCurrency } from "../work/companyProfile.ts";
import { MATERIAL } from "../you/projection.ts";
import { payloadHash, verifyLiveKey } from "./keyed.ts";
import type { LiveTasksKey, TasksKeyHolder } from "./TasksKeys.ts";

const invalid = (message: string) => new KinChatError({ reason: "invalid_state", message });
const notFound = (message: string) => new KinChatError({ reason: "not_found", message });
const refuse = (message: string) => new KinChatError({ reason: "not_allowed", message });
const unavailable = new KinChatError({
  reason: "unavailable",
  message: "Spaces are unavailable right now.",
});

const isChatError = Schema.is(KinChatError);
const kept = Effect.mapError((error: unknown) => (isChatError(error) ? error : unavailable));

export const KeySpaceId = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,59}$/)).annotate({
  description: "The Space's id, such as loans. Small letters, digits and _.",
});

const FieldValue = Schema.Union([Schema.String, Schema.Number, Schema.Boolean]);
export const KeyFoundRow = Schema.Struct({
  id: Schema.String,
  kind: Schema.String,
  rev: Schema.Number,
  title: Schema.String,
  stage: Schema.optional(Schema.String),
  fields: Schema.Record(Schema.String, Schema.String),
});

export const KeySpaceMapInput = Schema.Struct({
  space: Schema.optional(KeySpaceId).annotate({
    description:
      "Only this Space. For owners with an everything key, also its YAML definition, roles and versions.",
  }),
});
const MapKind = Schema.Struct({
  kind: Schema.String,
  called: Schema.String,
  fields: Schema.Array(Schema.String),
  stages: Schema.optional(Schema.Array(Schema.String)),
  youMay: Schema.Array(Schema.String),
});
const MapSpace = Schema.Struct({
  space: Schema.String,
  name: Schema.String,
  version: Schema.Number,
  paused: Schema.optional(Schema.Literal(true)),
  kinds: Schema.Array(MapKind),
  addsTo: Schema.optional(Schema.Array(Schema.String)),
  figures: Schema.Array(Schema.String),
});
export const KeySpaceMapResult = Schema.Struct({
  spaces: Schema.Array(MapSpace),
  links: Schema.Array(Schema.String),
  drafts: Schema.optional(
    Schema.Array(Schema.Struct({ space: Schema.String, rev: Schema.Number })),
  ),
  definition: Schema.optional(Schema.String),
  rev: Schema.optional(Schema.Number),
  roles: Schema.optional(Schema.Array(Schema.String)),
  versions: Schema.optional(Schema.Array(Schema.String)),
  archived: Schema.optional(Schema.Array(Schema.String)),
  next: Schema.optional(Schema.String),
  material: Schema.String,
});

export const KeySpaceFindInput = Schema.Struct({
  kind: Schema.optional(Schema.String).annotate({
    description: "The kind to look in, from space_map.",
  }),
  id: Schema.optional(Schema.String).annotate({ description: "One record by its id." }),
  search: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
  is: Schema.optional(
    Schema.Record(Schema.String, Schema.Union([FieldValue, Schema.Array(FieldValue)])),
  ).annotate({
    description:
      'Exact values by field: {"stage": "open"} or {"stage": ["open", "late"]}. Links and people take ids, or "me".',
  }),
  sort: Schema.optional(Schema.String).annotate({
    description: 'A field; "-" in front for largest or latest first.',
  }),
  cursor: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
  limit: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 })).annotate({
      description: "Rows on this page, 50 at most (default 20).",
    }),
  ),
  figure: Schema.optional(Schema.String).annotate({
    description: 'A figure from space_map, such as "space.name". Never add rows up yourself.',
  }),
  from: Schema.optional(Schema.String).annotate({
    description: "With figure: first day, YYYY-MM-DD.",
  }),
  before: Schema.optional(Schema.String).annotate({
    description: "With figure: the day after the last, YYYY-MM-DD.",
  }),
});
export const KeySpaceFindResult = Schema.Union([
  Schema.Struct({
    rows: Schema.Array(KeyFoundRow),
    count: Schema.Number,
    next: Schema.optional(Schema.String),
    material: Schema.String,
  }),
  Schema.Struct({
    figure: Schema.String,
    value: Schema.String,
    material: Schema.String,
  }),
]);

export const KeySpaceReadInput = Schema.Struct({
  id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)).annotate({
    description: "The record's id, from space_find.",
  }),
});
export const KeySpaceReadResult = Schema.Struct({
  record: KeyFoundRow,
  youMay: Schema.Array(Schema.String),
  parts: Schema.Array(
    Schema.Struct({
      kind: Schema.String,
      rows: Schema.Array(KeyFoundRow),
      count: Schema.Number,
      more: Schema.Boolean,
    }),
  ),
  material: Schema.String,
});

const Given = Schema.Record(
  Schema.String,
  Schema.NullOr(Schema.Union([FieldValue, Schema.Array(Schema.String)])),
).annotate({
  description:
    'Fields by name. Amounts as people write them ("1,200.50"), days as YYYY-MM-DD, times as YYYY-MM-DDTHH:MM, links by id or "$name" of a record added in this call, people by name or "me". null clears.',
});
export const KeySpaceDoInput = Schema.Struct({
  commands: Schema.Array(
    Schema.Union([
      Schema.Struct({
        do: Schema.Literal("add"),
        kind: Schema.String,
        as: Schema.optional(Schema.String).annotate({
          description: 'A name for later commands here to link to, as "$name".',
        }),
        with: Given,
        notSameAs: Schema.optional(Schema.Array(Schema.String)).annotate({
          description: "Only after the person said it really is another one.",
        }),
      }),
      Schema.Struct({
        do: Schema.Literal("edit"),
        id: Schema.String,
        rev: Schema.optional(NonNegativeInt),
        with: Given,
      }),
      Schema.Struct({
        do: Schema.Literal("move"),
        id: Schema.String,
        rev: Schema.optional(NonNegativeInt),
        by: Schema.String.annotate({ description: "A move from space_map or space_read." }),
        with: Schema.optional(Given),
      }),
    ]),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(50)),
  requestId: Schema.optional(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)).annotate({
      description:
        "Keep this the same on a retry so nothing is saved twice; omit or change it to run again on purpose.",
    }),
  ),
});
export const KeySpaceDoResult = Schema.Union([
  Schema.Struct({
    ok: Schema.Literal(true),
    saved: Schema.Array(KeyFoundRow),
    already: Schema.optional(Schema.Literal(true)),
  }),
  Schema.Struct({
    ok: Schema.Literal(false),
    command: Schema.optional(Schema.Number),
    say: Schema.String,
    like: Schema.optional(Schema.Array(KeyFoundRow)),
    fix: Schema.optional(Schema.Array(KeyFoundRow)),
  }),
]);

export const KeySpaceGuideResult = Schema.Struct({
  guide: Schema.String,
  example: Schema.String,
});

export const KeySpaceDraftInput = Schema.Struct({
  space: KeySpaceId,
  body: Schema.optional(Schema.String.check(Schema.isMaxLength(200_000))).annotate({
    description: "The whole definition as YAML. For a new Space, or to replace the draft.",
  }),
  set: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)).annotate({
    description: "Small changes by place, using the places a problem names; lists count from 1.",
  }),
  clear: Schema.optional(Schema.Array(Schema.String)).annotate({
    description: "Places to remove from the draft.",
  }),
  rev: Schema.optional(NonNegativeInt).annotate({
    description: "The rev you last read; refused if someone changed the draft since.",
  }),
  version: Schema.optional(NonNegativeInt).annotate({
    description:
      "Alone: draft this earlier version again, from space_map. Records stay as they are.",
  }),
});
export const KeySpaceDraftResult = Schema.Struct({
  ok: Schema.Boolean,
  space: Schema.String,
  rev: Schema.Number,
  problems: Schema.Array(KinEngineProblemLine),
  next: Schema.String,
});

export const KeySpaceCheckInput = Schema.Struct({ space: KeySpaceId });
export const KeySpaceCheckResult = Schema.Struct({
  result: Schema.Literals(["passed", "failed", "unfinished", "checking"]),
  problems: Schema.Array(KinEngineProblemLine),
  notices: Schema.Array(Schema.String),
  unchecked: Schema.Array(Schema.String),
  next: Schema.String,
});

const BUILD_REFUSED = "Only an owner or co-owner with an everything key can draft or check Spaces.";

const storeOf = Effect.fn("KinTasksKeySpaces.store")(function* (): Effect.fn.Return<
  SpaceStore,
  KinChatError,
  never
> {
  const build = yield* SpaceBuildHost;
  if (build !== undefined) return build.store;
  const records = yield* Effect.serviceOption(SpaceRecords);
  if (Option.isSome(records)) return records.value;
  return yield* unavailable;
});

const buildOf = Effect.fn("KinTasksKeySpaces.build")(function* (): Effect.fn.Return<
  SpaceBuild,
  KinChatError,
  never
> {
  const build = yield* SpaceBuildHost;
  if (build === undefined) return yield* unavailable;
  return build;
});

/** True when this key holder is an owner/co-owner on an everything key and Space building is live. */
export const mayBuildSpaces = Effect.fn("KinTasksKeySpaces.mayBuild")(function* (
  holder: LiveTasksKey,
) {
  if (holder.reach !== "everything") return false;
  const build = yield* SpaceBuildHost;
  if (build === undefined) return false;
  return yield* ownerLevel(holder.orgId, holder.personId).pipe(Effect.orElseSucceed(() => false));
});

const resolveAsker = Effect.fn("KinTasksKeySpaces.asker")(function* (holder: TasksKeyHolder) {
  const live = yield* verifyLiveKey(holder);
  const owner = yield* ownerLevel(live.orgId, live.personId).pipe(kept);
  const home = yield* homeCurrency(live.orgId).pipe(kept);
  return {
    live,
    owner,
    home,
    asker: {
      orgId: live.orgId,
      personId: live.personId,
      owner,
      home,
    } satisfies Asker & { readonly home: string },
  };
});

const requireBuilder = Effect.fn("KinTasksKeySpaces.requireBuilder")(function* (
  holder: TasksKeyHolder,
) {
  const resolved = yield* resolveAsker(holder);
  if (!resolved.owner || resolved.live.reach !== "everything") return yield* refuse(BUILD_REFUSED);
  const build = yield* buildOf();
  return { ...resolved, build };
});

const fieldLine = (name: string, field: FieldDef) =>
  `${name}: ${[
    field.type === "link"
      ? `link to ${field.to}${field.many ? ", several" : ""}`
      : field.type === "choice"
        ? `one of ${(field.of ?? []).join(", ")}`
        : `${field.type}${field.many ? ", several" : ""}${field.unit ? ` in ${field.unit}` : ""}`,
    ...(field.need ? ["needed"] : []),
    ...(field.part ? ["its parent"] : []),
  ].join(", ")}`;

const mapOf = (company: Company, rights: Rights, only?: string) => {
  const { c } = company;
  const defs = defsOf(company.sources);
  const links: string[] = [];
  const spaces = company.sources.flatMap((source) => {
    const def: Def | undefined = defs.get(source.space);
    if (def === undefined || (only !== undefined && only !== source.space)) return [];
    const kinds = Object.keys(def.kinds).flatMap((kind) => {
      const held = c.kinds[kind];
      if (held === undefined || !rights.opens(kind)) return [];
      const fields = Object.values(held.fields).filter((field) => rights.reads(kind, field.name));
      for (const field of fields)
        if (field.ty.t === "link" || field.ty.t === "links")
          links.push(`${kind}.${field.name} → ${field.ty.to}`);
      const acts = held.d.posted
        ? ["add", "reverse"]
        : ["add", "edit", ...Object.keys(held.d.moves ?? {})];
      return [
        {
          kind,
          called: capital(manyOf(c.def, kind)),
          fields: [
            ...fields.map((field) => fieldLine(field.name, field.d)),
            ...Object.keys(held.values)
              .filter((name) => rights.reads(kind, name))
              .map((name) => `${name}: worked out`),
          ],
          ...(held.stages.length ? { stages: held.stages } : {}),
          youMay: acts.filter((act) => rights.may(kind, act)),
        },
      ];
    });
    const figures = Object.keys(def.figures ?? {}).filter((name) =>
      rights.figure(`${source.space}__${name}`),
    );
    if (!kinds.length && !figures.length) return [];
    const uses = Object.entries(treeOf(treeOf(def).uses)).flatMap(([kind, adds]) =>
      [...Object.keys(treeOf(treeOf(adds).fields)), ...Object.keys(treeOf(treeOf(adds).values))]
        .filter((name) => rights.reads(kind, name))
        .map((name) => `${kind}.${name}`),
    );
    return [
      {
        space: source.space,
        name: def.name,
        version: source.version,
        ...(company.paused.has(source.space) ? { paused: true as const } : {}),
        kinds,
        ...(uses.length ? { addsTo: uses } : {}),
        figures: figures.map((name) => `${source.space}.${name}`),
      },
    ];
  });
  return { spaces, links };
};

export const spaceMap = Effect.fn("KinTasksKeySpaces.map")(function* (
  holder: TasksKeyHolder,
  input: typeof KeySpaceMapInput.Type,
) {
  const { live, owner, asker } = yield* resolveAsker(holder);
  const store = yield* storeOf();
  const company = yield* store.company(live.orgId).pipe(kept);
  const who = yield* store.who(live.orgId, { id: live.personId, owner }).pipe(kept);
  const map = mapOf(company, rightsOf(company.c, who), input.space);
  const build = yield* SpaceBuildHost;
  if (!owner || live.reach !== "everything" || build === undefined) {
    if (input.space !== undefined && !map.spaces.length)
      return yield* invalid(`There is no Space "${input.space}" you can open.`);
    return { ...map, material: MATERIAL };
  }
  const drafts = yield* build.drafts(asker).pipe(kept);
  const away = (yield* build.archived(asker).pipe(kept)).spaces;
  const archived = away.length ? { archived: away.map((one) => one.space) } : {};
  const listed = drafts
    .filter((one) => !company.sources.some((s) => s.body === one.body))
    .filter((one) => !away.some((put) => put.space === one.space))
    .map(({ space, rev }) => ({ space, rev }));
  if (input.space === undefined)
    return {
      ...map,
      ...(listed.length ? { drafts: listed } : {}),
      ...archived,
      next: map.spaces.length
        ? "Link to these kinds rather than making a second one. Read space_guide before you draft."
        : "Nothing is built yet. Read space_guide, then space_draft.",
      material: MATERIAL,
    };
  const draft = drafts.find((one) => one.space === input.space);
  const liveSpace = company.sources.find((one) => one.space === input.space);
  const definition = draft?.body ?? liveSpace?.body;
  if (definition === undefined)
    return yield* invalid(
      `There is no Space or draft "${input.space}". There are ${[...new Set([...company.sources, ...drafts].map((one) => one.space))].join(", ") || "none yet"}.`,
    );
  const held =
    liveSpace === undefined ? undefined : yield* build.people(asker, input.space).pipe(kept);
  const roles = held?.roles.map(
    (one) => `${one.role}: ${listedNames(one.people.map((person) => person.name)) || "nobody"}`,
  );
  const past =
    liveSpace === undefined && !away.some((one) => one.space === input.space)
      ? []
      : (yield* build.versions(asker, input.space).pipe(kept)).versions;
  const versions = past
    .slice(0, 10)
    .map(
      (one) =>
        `${one.version}${one.live ? " (live)" : ""}, ${DateTime.formatIsoDateUtc(DateTime.makeUnsafe(one.at))}: ${one.says.join(" ") || "first kept"}`,
    );
  return {
    ...map,
    definition,
    ...(draft === undefined ? {} : { rev: draft.rev }),
    ...(roles?.length ? { roles } : {}),
    ...(versions.length ? { versions } : {}),
    material: MATERIAL,
  };
});

export const spaceFind = Effect.fn("KinTasksKeySpaces.find")(function* (
  holder: TasksKeyHolder,
  input: typeof KeySpaceFindInput.Type,
) {
  const { live, owner, home } = yield* resolveAsker(holder);
  const store = yield* storeOf();
  const { c } = yield* store.company(live.orgId).pipe(kept);
  const who = yield* store.who(live.orgId, { id: live.personId, owner }).pipe(kept);
  const rights = rightsOf(c, who);
  if (input.figure !== undefined) {
    const name = input.figure.replace(".", "__");
    const ask: FigureAsk = {
      name,
      ...(input.from === undefined ? {} : { from: input.from }),
      ...(input.before === undefined ? {} : { before: input.before }),
    };
    const answer = yield* store.figure(live.orgId, who, ask).pipe(kept);
    const open = Object.keys(c.figures).filter(rights.figure);
    if (answer === undefined)
      return yield* invalid(
        `There is no figure "${input.figure}" you can open. There are ${open.map((one) => one.replace("__", ".")).join(", ") || "none"}.`,
      );
    const value = figureText(c, name, answer.value, home);
    return { figure: input.figure, value, material: MATERIAL };
  }
  if (input.id !== undefined) {
    const row = yield* store.record(live.orgId, who, input.id).pipe(kept);
    if (row === undefined) return yield* notFound("There is no such record you can open.");
    return {
      rows: yield* shownRows(store, live.orgId, who, c, [row]).pipe(kept),
      count: 1,
      material: MATERIAL,
    };
  }
  const kinds = Object.keys(c.kinds).filter(rights.opens);
  const { kind } = input;
  if (kind === undefined || !kinds.includes(kind))
    return yield* invalid(`Say which kind: ${kinds.join(", ") || "you can't open any yet"}.`);
  const known = [
    ...(c.kinds[kind]!.stages.length ? ["stage"] : []),
    ...[...Object.keys(c.kinds[kind]!.fields), ...Object.keys(c.kinds[kind]!.values)].filter(
      (name) => rights.reads(kind, name),
    ),
  ];
  const sort = input.sort?.replace(/^-/, "");
  for (const name of [...Object.keys(input.is ?? {}), ...(sort === undefined ? [] : [sort])])
    if (!known.includes(name))
      return yield* invalid(`${kind} has no "${name}". It has ${known.join(", ")}.`);
  const ask: ListAsk = {
    kind,
    size: input.limit ?? 20,
    ...(input.search === undefined ? {} : { search: input.search }),
    ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
    ...(sort === undefined
      ? {}
      : { sort: { name: sort, down: input.sort?.startsWith("-") === true } }),
    ...(input.is === undefined
      ? {}
      : {
          filters: Object.entries(input.is).map(([name, value]) => ({
            name,
            is: (Array.isArray(value) ? value : [value]).map((one) =>
              one === "me" ? who.id : one,
            ),
          })),
        }),
  };
  const found = yield* store.list(live.orgId, who, ask).pipe(kept);
  if (found === undefined) return { rows: [], count: 0, material: MATERIAL };
  return {
    rows: yield* shownRows(store, live.orgId, who, c, found.rows).pipe(kept),
    count: found.count,
    ...(found.next === undefined ? {} : { next: found.next }),
    material: MATERIAL,
  };
});

export const spaceRead = Effect.fn("KinTasksKeySpaces.read")(function* (
  holder: TasksKeyHolder,
  input: typeof KeySpaceReadInput.Type,
) {
  const { live, owner } = yield* resolveAsker(holder);
  const store = yield* storeOf();
  const { c } = yield* store.company(live.orgId).pipe(kept);
  const who = yield* store.who(live.orgId, { id: live.personId, owner }).pipe(kept);
  const row = yield* store.record(live.orgId, who, input.id).pipe(kept);
  if (row === undefined) return yield* notFound("There is no such record you can open.");
  const [record] = yield* shownRows(store, live.orgId, who, c, [row]).pipe(kept);
  if (record === undefined) return yield* notFound("There is no such record you can open.");
  const held = c.kinds[row.kind];
  const rights = rightsOf(c, who);
  const acts = held?.d.posted
    ? ["reverse"]
    : [
        "edit",
        ...Object.entries(held?.d.moves ?? {})
          .filter(
            ([, move]) =>
              row.stage === null ||
              move.from === undefined ||
              (Array.isArray(move.from) ? move.from.includes(row.stage) : move.from === row.stage),
          )
          .map(([name]) => name),
      ];
  const youMay = acts.filter((act) => rights.mayWith(row, act));
  const parts: Array<{
    readonly kind: string;
    readonly rows: ReadonlyArray<typeof KeyFoundRow.Type>;
    readonly count: number;
    readonly more: boolean;
  }> = [];
  for (const [childKind, childDef] of Object.entries(c.kinds)) {
    if (childDef.part?.to !== row.kind || !rights.opens(childKind)) continue;
    if (!rights.reads(childKind, childDef.part.field)) continue;
    const found = yield* store
      .list(live.orgId, who, {
        kind: childKind,
        linked: { field: childDef.part.field, to: row.id },
        size: 50,
      })
      .pipe(kept);
    if (found === undefined || found.count === 0) continue;
    parts.push({
      kind: childKind,
      rows: yield* shownRows(store, live.orgId, who, c, found.rows).pipe(kept),
      count: found.count,
      more: found.next !== undefined,
    });
  }
  return { record, youMay, parts, material: MATERIAL };
});

export const spaceDo = Effect.fn("KinTasksKeySpaces.do")(function* (
  holder: TasksKeyHolder,
  input: typeof KeySpaceDoInput.Type,
) {
  const { live, owner } = yield* resolveAsker(holder);
  const store = yield* storeOf();
  const company = yield* store.company(live.orgId).pipe(kept);
  const { c } = company;
  const who = yield* store.who(live.orgId, { id: live.personId, owner }).pipe(kept);
  const { commands, taps } = yield* commandsOf(
    store,
    live.orgId,
    who,
    company,
    input.commands as ReadonlyArray<Cmd>,
  ).pipe(kept);
  if (taps.length) return { ok: false as const, say: `Nothing was saved. ${taps.join(" ")}` };
  const rows = Effect.fnUntraced(function* (ids: ReadonlyArray<string>) {
    const found = yield* Effect.forEach([...new Set(ids)], (id) =>
      store.record(live.orgId, who, id).pipe(kept),
    );
    return yield* shownRows(
      store,
      live.orgId,
      who,
      c,
      found.flatMap((row) => (row === undefined ? [] : [row])),
    ).pipe(kept);
  });
  const requestId =
    input.requestId === undefined
      ? `key-${live.sessionId}-${SecureRandom.uuidV4Unsafe()}`
      : `key-${live.sessionId}-${payloadHash([input.requestId, commands]).slice(0, 32)}`;
  const done = yield* store
    .act(live.orgId, who, {
      requestId,
      via: `key:${live.sessionId}`,
      commands,
    })
    .pipe(kept);
  if ("ok" in done)
    return {
      ok: true as const,
      saved: yield* rows(done.wrote.map((one) => one.id)),
      ...(done.repeat ? { already: true as const } : {}),
    };
  if ("ask" in done)
    return {
      ok: false as const,
      command: done.step + 1,
      say: "Nothing was saved. It looks like one that is already here. Ask the person whether it is the same.",
      like: yield* rows(done.ask),
    };
  return {
    ok: false as const,
    command: done.step + 1,
    say: `Nothing was saved. ${done.no}${done.field === undefined ? "" : ` (${done.field})`}`,
    ...(done.fix?.length ? { fix: yield* rows(done.fix) } : {}),
  };
});

export const spaceGuide = Effect.fn("KinTasksKeySpaces.guide")(function* (holder: TasksKeyHolder) {
  yield* requireBuilder(holder);
  return { guide: GUIDE, example: GUIDE_EXAMPLE };
});

const drafted = (
  space: string,
  rev: number,
  problems: ReadonlyArray<typeof KinEngineProblemLine.Type>,
): typeof KeySpaceDraftResult.Type => ({
  ok: problems.length === 0,
  space,
  rev,
  problems,
  next: problems.length
    ? "Saved as a draft. Fix every problem at its place with set and clear, in one call."
    : "Saved as a draft; nothing is live. Run space_check next.",
});

export const spaceDraft = Effect.fn("KinTasksKeySpaces.draft")(function* (
  holder: TasksKeyHolder,
  input: typeof KeySpaceDraftInput.Type,
) {
  const { asker, build } = yield* requireBuilder(holder);
  const { space, body, set, clear, rev } = input;
  const patching = set !== undefined || clear !== undefined;
  if (input.version !== undefined) {
    if (patching || body !== undefined)
      return yield* invalid("Send version alone. Change it with set and clear afterwards.");
    const back = yield* build.goBack(asker, { space, version: input.version }).pipe(kept);
    return drafted(space, back.rev, back.problems);
  }
  if ((body === undefined) === !patching)
    return yield* invalid("Send either body, or set and clear. Never both.");
  if (body !== undefined) {
    const state = yield* build
      .save(asker, { space, body, ...(rev === undefined ? {} : { rev }) })
      .pipe(kept);
    return drafted(space, state.draft.rev, state.problems);
  }
  const done = yield* build
    .patch(asker, {
      space,
      ...(set === undefined ? {} : { set }),
      ...(clear === undefined ? {} : { clear }),
      ...(rev === undefined ? {} : { rev }),
    })
    .pipe(kept);
  const answer = drafted(space, done.draft.rev, done.problems);
  return done.saved
    ? answer
    : { ...answer, next: "Nothing was saved. Fix these places and send again." };
});

const CHECK_WAIT = "45 seconds";

export const spaceCheck = Effect.fn("KinTasksKeySpaces.check")(function* (
  holder: TasksKeyHolder,
  input: typeof KeySpaceCheckInput.Type,
) {
  const { asker, build } = yield* requireBuilder(holder);
  const heard = yield* build
    .check(asker, input.space)
    .pipe(Stream.runLast, Effect.timeoutOption(CHECK_WAIT), kept);
  if (Option.isNone(heard))
    return {
      result: "checking" as const,
      problems: [],
      notices: [],
      unchecked: [],
      next: "Still checking; it carries on by itself. Run space_check again for the answer. Changing the draft starts it over.",
    };
  const last = heard.value;
  if (Option.isNone(last) || last.value._tag !== "finished")
    return yield* invalid("The check stopped before it finished. Run it again.");
  const { result, problems, notices, unchecked } = last.value.report;
  if (result === "passed") {
    const view = yield* build.draft(asker, input.space).pipe(kept);
    if (view.card === null && view.live !== true)
      yield* build.askToPublish(asker, input.space).pipe(kept);
  }
  return {
    result,
    problems,
    notices,
    unchecked,
    next:
      result === "passed"
        ? "Passed. Open the draft in Avalon Flow to review and publish it. Nothing is live until an owner taps Publish."
        : result === "failed"
          ? "Each problem's steps show how it goes wrong. Fix the draft, then check again."
          : "No mistake was found, but there was too much to try, so it can't be published. unchecked says what was left out. Running it again gives the same answer. If something there isn't needed, take it out; otherwise tell the person it can't go live yet. Don't drop what they asked for to get a pass.",
  };
});
