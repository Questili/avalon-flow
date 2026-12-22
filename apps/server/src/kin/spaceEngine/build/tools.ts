import {
  KinChatError,
  KinEngineProblemLine,
  KinOrgId,
  NonNegativeInt,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import { McpSchema, Tool } from "effect/ai";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import { McpInvocationContext } from "../../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../../mcp/McpToolAccess.ts";
import { ThreadManagementService } from "../../../orchestration-v2/ThreadManagementService.ts";
import { KinIdentity } from "../../chat/KinIdentity.ts";
import { KinServer } from "../../KinServer.ts";
import { chatAsker } from "../../lead/Audience.ts";
import { KinLevelGate } from "../../lead/LevelGate.ts";
import { ownerLevel } from "../../people/KinAccess.ts";
import { personMiss, personNamed } from "../../people/personNamed.ts";
import { shortHash } from "../../shortHash.ts";
import { chiefRequest } from "../../spaces/chief.ts";
import { homeCurrency } from "../../work/companyProfile.ts";
import { admitted, leadTool, viewOf, type Lead } from "../../work/leadWork.ts";
import type { Def, FieldDef } from "../lang.ts";
import { rightsOf, type Rights } from "../service/rights.ts";
import type { Cmd, Company, FigureAsk, ListAsk } from "../types.ts";
import { treeOf } from "./body.ts";
import { SpaceBuildHost, type Asker, type SpaceBuild } from "./build.ts";
import { postCards, postManageCard } from "./chatCard.ts";
import type { ManageChange } from "./govern.ts";
import { GUIDE, GUIDE_EXAMPLE } from "./guide.ts";
import { commandsOf, figureText, shownRows } from "./records.ts";
import { defsOf } from "./whole.ts";
import { capital, listed as listedNames, manyOf } from "./words.ts";

const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const invalid = (message: string) => new KinChatError({ reason: "invalid_state", message });
const refuse = (message: string) => new KinChatError({ reason: "not_allowed", message });

export const ENGINE_OFF = "Spaces built from a definition aren't on for this company yet.";
export const ENGINE_BUILD_REFUSED =
  "Only an owner or co-owner can have a Space built or changed, by asking the Chief of Staff themselves in their own chat.";
export const ENGINE_SHARED_REFUSED =
  "Others read this chat, and each person sees different records. Ask me again in your own chat with me.";

const SpaceId = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,59}$/)).annotate({
  description: "The Space's id, such as loans. Small letters, digits and _.",
});

export const SpaceMapInput = Schema.Struct({
  space: Schema.optional(SpaceId).annotate({
    description: "Only this Space, with its definition in full. A draft's, when it has one.",
  }),
});
const MapKind = Schema.Struct({
  kind: Schema.String,
  called: Schema.String,
  /** "item: link to items, needed" */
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
export const SpaceMapResult = Schema.Struct({
  spaces: Schema.Array(MapSpace),
  links: Schema.Array(Schema.String),
  drafts: Schema.optional(
    Schema.Array(Schema.Struct({ space: Schema.String, rev: Schema.Number })),
  ),
  definition: Schema.optional(Schema.String),
  /** Set when `definition` is a draft: send it with the next space_draft. */
  rev: Schema.optional(Schema.Number),
  /** "sales: Dev and Zoya" */
  roles: Schema.optional(Schema.Array(Schema.String)),
  /** "2 (live), 22 Dec 2026: New totals: hours spent." */
  versions: Schema.optional(Schema.Array(Schema.String)),
  archived: Schema.optional(Schema.Array(Schema.String)),
  next: Schema.optional(Schema.String),
});

export const SpaceGuideResult = Schema.Struct({ guide: Schema.String, example: Schema.String });

export const SpaceDraftInput = Schema.Struct({
  space: SpaceId,
  body: Schema.optional(Schema.String.check(Schema.isMaxLength(200_000))).annotate({
    description: "The whole definition as YAML. For a new Space, or to replace the draft.",
  }),
  set: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)).annotate({
    description:
      'Small changes by place: {"kinds.loans.fields.note": {"type": "text"}, "figures.late": "count(loans where late = \'yes\')"}. The place is what a problem names; lists count from 1.',
  }),
  clear: Schema.optional(Schema.Array(Schema.String)).annotate({
    description: 'Places to take away: ["kinds.loans.rules.enough"].',
  }),
  rev: Schema.optional(NonNegativeInt).annotate({
    description: "The rev you last read; refused if someone changed the draft since.",
  }),
  version: Schema.optional(NonNegativeInt).annotate({
    description:
      "Alone: draft this earlier version again, from space_map. Records stay as they are.",
  }),
});
export const SpaceDraftResult = Schema.Struct({
  ok: Schema.Boolean,
  space: Schema.String,
  rev: Schema.Number,
  problems: Schema.Array(KinEngineProblemLine),
  next: Schema.String,
});

export const SpaceCheckInput = Schema.Struct({ space: SpaceId });
export const SpaceCheckResult = Schema.Struct({
  result: Schema.Literals(["passed", "failed", "unfinished", "checking"]),
  problems: Schema.Array(KinEngineProblemLine),
  notices: Schema.Array(Schema.String),
  unchecked: Schema.Array(Schema.String),
  next: Schema.String,
});

export const SpacePublishAskInput = Schema.Struct({ space: SpaceId });
export const SpacePublishAskResult = Schema.Struct({
  asked: Schema.Literal(true),
  /** What the card says, written by the app. */
  cards: Schema.Array(Schema.Array(Schema.String)),
  next: Schema.String,
});

export const SpaceManageAskInput = Schema.Struct({
  space: SpaceId,
  change: Schema.Literals(["give_role", "take_role", "pause", "resume", "archive", "bring_back"]),
  role: Schema.optional(Schema.String).annotate({
    description: "With give_role or take_role: a role from space_map, such as sales.",
  }),
  person: Schema.optional(Schema.String).annotate({
    description: "With give_role or take_role: whose, by name.",
  }),
});
export const SpaceManageAskResult = Schema.Struct({
  asked: Schema.Literal(true),
  /** What the card says, written by the app. */
  card: Schema.String,
  next: Schema.String,
});

const FieldValue = Schema.Union([Schema.String, Schema.Number, Schema.Boolean]);
export const SpaceFindInput = Schema.Struct({
  kind: Schema.optional(Schema.String).annotate({
    description: "The kind to look in, from space_map, such as loans.",
  }),
  id: Schema.optional(Schema.String).annotate({ description: "One record by its id." }),
  search: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
  is: Schema.optional(
    Schema.Record(Schema.String, Schema.Union([FieldValue, Schema.Array(FieldValue)])),
  ).annotate({
    description:
      'Exact values by field: {"stage": "out"} or {"stage": ["out", "late"]}. Links and people take ids.',
  }),
  sort: Schema.optional(Schema.String).annotate({
    description: 'A field; "-" in front for largest or latest first.',
  }),
  cursor: Schema.optional(Schema.String),
  figure: Schema.optional(Schema.String).annotate({
    description: 'A figure from space_map, such as "loans.late". Never add rows up yourself.',
  }),
  from: Schema.optional(Schema.String).annotate({
    description: "With figure: first day, 2026-12-01.",
  }),
  before: Schema.optional(Schema.String).annotate({
    description: "With figure: the day after the last, 2027-01-01.",
  }),
});
const FoundRow = Schema.Struct({
  id: Schema.String,
  kind: Schema.String,
  rev: Schema.Number,
  title: Schema.String,
  stage: Schema.optional(Schema.String),
  fields: Schema.Record(Schema.String, Schema.String),
});
export const SpaceFindResult = Schema.Union([
  Schema.Struct({
    rows: Schema.Array(FoundRow),
    /** Every record that matches and this person can open, not only the rows here. */
    count: Schema.Number,
    next: Schema.optional(Schema.String),
  }),
  Schema.Struct({ figure: Schema.String, value: Schema.String }),
]);

const Given = Schema.Record(
  Schema.String,
  Schema.NullOr(Schema.Union([FieldValue, Schema.Array(Schema.String)])),
).annotate({
  description:
    'Fields by name. Amounts as people write them ("1,200.50"), days as 2026-12-22, times as 2026-12-22T10:00, links by id or "$name" of a record added in this call, people by name or "me". null clears.',
});
export const SpaceDoInput = Schema.Struct({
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
        by: Schema.String.annotate({ description: "A move from space_map, such as give_back." }),
        with: Schema.optional(Given),
      }),
    ]),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(50)),
});
export const SpaceDoResult = Schema.Union([
  Schema.Struct({
    ok: Schema.Literal(true),
    saved: Schema.Array(FoundRow),
    /** The same call already saved this in this turn; nothing was done twice. */
    already: Schema.optional(Schema.Literal(true)),
  }),
  Schema.Struct({
    ok: Schema.Literal(false),
    /** Which command, counted from 1. None of them was saved. */
    command: Schema.optional(Schema.Number),
    say: Schema.String,
    like: Schema.optional(Schema.Array(FoundRow)),
    fix: Schema.optional(Schema.Array(FoundRow)),
  }),
]);

/** Set by the layer that serves the engine; read from the call, else from Kin's own services. */
const hostOf = Effect.gen(function* () {
  const here = yield* SpaceBuildHost;
  if (here !== undefined) return here;
  const kin = yield* Effect.serviceOption(KinServer);
  const services = Option.flatMap(kin, (one) => one.services);
  return Option.isNone(services) ? undefined : Context.get(services.value, SpaceBuildHost);
});
type Turn = {
  readonly build: SpaceBuild;
  readonly orgId: KinOrgId;
  readonly asker: Asker & { readonly home: string };
  readonly chief: boolean;
};

/** Who asked, and what they may do. The agent has their access and nothing of its own. */
const turnOf = Effect.fn("SpaceEngineTools.turn")(function* (
  lead: Lead,
  tool: string,
  input: unknown,
) {
  yield* admitted(lead, tool, input);
  const build = yield* hostOf;
  if (build === undefined) return yield* refuse(ENGINE_OFF);
  const personId = yield* chatAsker(lead);
  const orgId = KinOrgId.make(lead.orgId);
  if (personId === null)
    return yield* refuse("I read and change Spaces for one person at a time. Ask me yourself.");
  const shared = yield* viewOf(lead);
  if (shared !== undefined && shared.people.some((one) => one !== personId))
    return yield* refuse(ENGINE_SHARED_REFUSED);
  const owner = yield* ownerLevel(orgId, personId);
  return {
    build,
    orgId,
    asker: { orgId, personId, owner, home: yield* homeCurrency(orgId) },
    chief: yield* chiefRequest(lead, personId),
  } satisfies Turn;
});
/** Building changes what everyone may see and do, so it takes an owner's own fresh ask. */
const builderOf = Effect.fn("SpaceEngineTools.builder")(function* (
  lead: Lead,
  tool: string,
  input: unknown,
) {
  const turn = yield* turnOf(lead, tool, input);
  if (!turn.asker.owner || !turn.chief) return yield* refuse(ENGINE_BUILD_REFUSED);
  return turn;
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

const runMap = Effect.fnUntraced(function* (lead: Lead, input: typeof SpaceMapInput.Type) {
  const { build, asker, chief } = yield* turnOf(lead, "space_map", input);
  const company = yield* build.store.company(asker.orgId);
  const who = yield* build.store.who(asker.orgId, { id: asker.personId, owner: asker.owner });
  const map = mapOf(company, rightsOf(company.c, who), input.space);
  if (!asker.owner || !chief) {
    if (input.space !== undefined && !map.spaces.length)
      return yield* invalid(`There is no Space "${input.space}" you can open.`);
    return map;
  }
  const drafts = yield* build.drafts(asker);
  const away = (yield* build.archived(asker)).spaces;
  const archived = away.length ? { archived: away.map((one) => one.space) } : {};
  const listed = drafts
    .filter((one) => !company.sources.some((live) => live.body === one.body))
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
    };
  const draft = drafts.find((one) => one.space === input.space);
  const live = company.sources.find((one) => one.space === input.space);
  const definition = draft?.body ?? live?.body;
  if (definition === undefined)
    return yield* invalid(
      `There is no Space or draft "${input.space}". There are ${[...new Set([...company.sources, ...drafts].map((one) => one.space))].join(", ") || "none yet"}.`,
    );
  const held = live === undefined ? undefined : yield* build.people(asker, input.space);
  const roles = held?.roles.map(
    (one) => `${one.role}: ${listedNames(one.people.map((person) => person.name)) || "nobody"}`,
  );
  const past =
    live === undefined && !away.some((one) => one.space === input.space)
      ? []
      : (yield* build.versions(asker, input.space)).versions;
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
  };
});

const runGuide = Effect.fnUntraced(function* (lead: Lead, input: typeof Tool.EmptyParams.Type) {
  yield* builderOf(lead, "space_guide", input);
  return { guide: GUIDE, example: GUIDE_EXAMPLE };
});

const runDraft = Effect.fnUntraced(function* (lead: Lead, input: typeof SpaceDraftInput.Type) {
  const { build, asker } = yield* builderOf(lead, "space_draft", input);
  const { space, body, set, clear, rev } = input;
  const patching = set !== undefined || clear !== undefined;
  if (input.version !== undefined) {
    if (patching || body !== undefined)
      return yield* invalid("Send version alone. Change it with set and clear afterwards.");
    const back = yield* build.goBack(asker, { space, version: input.version });
    return drafted(space, back.rev, back.problems);
  }
  if ((body === undefined) === !patching)
    return yield* invalid("Send either body, or set and clear. Never both.");
  if (body !== undefined) {
    const state = yield* build.save(asker, { space, body, ...(rev === undefined ? {} : { rev }) });
    return drafted(space, state.draft.rev, state.problems);
  }
  const done = yield* build.patch(asker, {
    space,
    ...(set === undefined ? {} : { set }),
    ...(clear === undefined ? {} : { clear }),
    ...(rev === undefined ? {} : { rev }),
  });
  const answer = drafted(space, done.draft.rev, done.problems);
  return done.saved
    ? answer
    : { ...answer, next: "Nothing was saved. Fix these places and send again." };
});
const drafted = (
  space: string,
  rev: number,
  problems: ReadonlyArray<typeof KinEngineProblemLine.Type>,
): typeof SpaceDraftResult.Type => ({
  ok: problems.length === 0,
  space,
  rev,
  problems,
  next: problems.length
    ? "Saved as a draft. Fix every problem at its place with set and clear, in one call."
    : "Saved as a draft; nothing is live. Run space_check next.",
});

/** Agent apps give up on a call after a minute or so; the check itself doesn't stop. */
const CHECK_WAIT = "45 seconds";
const runCheck = Effect.fnUntraced(function* (lead: Lead, input: typeof SpaceCheckInput.Type) {
  const { build, asker } = yield* builderOf(lead, "space_check", input);
  const heard = yield* build
    .check(asker, input.space)
    .pipe(Stream.runLast, Effect.timeoutOption(CHECK_WAIT));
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
  return {
    result,
    problems,
    notices,
    unchecked,
    next:
      result === "passed"
        ? "Passed. Run space_publish_ask to ask an owner."
        : result === "failed"
          ? "Each problem's steps show how it goes wrong. Fix the draft, then check again."
          : "No mistake was found, but there was too much to try, so it can't be published. unchecked says what was left out. Running it again gives the same answer. If something there isn't needed, take it out; otherwise tell the person it can't go live yet. Don't drop what they asked for to get a pass.",
  };
});

const runPublishAsk = Effect.fnUntraced(function* (
  lead: Lead,
  input: typeof SpacePublishAskInput.Type,
) {
  const { build, orgId, asker } = yield* builderOf(lead, "space_publish_ask", input);
  const { cards } = yield* build.askToPublish(asker, input.space);
  yield* postCards(lead, orgId, cards);
  return {
    asked: true as const,
    cards: cards.map((card) => card.lines),
    next: `${cards.length > 1 ? "The cards are" : "The card is"} in this chat, for an owner to tap. Nothing is live until then. ${
      cards.some((card) => card.question !== undefined)
        ? "It asks them one question; don't tell them the answer. "
        : ""
    }Don't repeat the card.`,
  };
});

const runManageAsk = Effect.fnUntraced(function* (
  lead: Lead,
  input: typeof SpaceManageAskInput.Type,
) {
  const { build, orgId, asker } = yield* builderOf(lead, "space_manage_ask", input);
  const { space, role, person } = input;
  const changeOf = Effect.fnUntraced(function* () {
    if (input.change !== "give_role" && input.change !== "take_role")
      return { do: input.change } satisfies ManageChange;
    if (role === undefined || person === undefined)
      return yield* invalid("Say which role, and whose.");
    const found = yield* personNamed(orgId, person);
    if (found._tag !== "found") return yield* invalid(personMiss(person, found));
    return { do: input.change, role, person: found.item.id } satisfies ManageChange;
  });
  const change: ManageChange = yield* changeOf();
  const shown = yield* build.propose(asker, space, change);
  yield* postManageCard(lead, orgId, space, change, shown);
  return {
    asked: true as const,
    card: `${shown.question}\n${shown.detail}`,
    next: "The card is in this chat, for an owner to tap. Nothing changes until then. Don't repeat the card.",
  };
});

const runFind = Effect.fnUntraced(function* (lead: Lead, input: typeof SpaceFindInput.Type) {
  const { build, orgId, asker } = yield* turnOf(lead, "space_find", input);
  const { store } = build;
  const { c } = yield* store.company(orgId);
  const who = yield* store.who(orgId, { id: asker.personId, owner: asker.owner });
  const rights = rightsOf(c, who);
  if (input.figure !== undefined) {
    const name = input.figure.replace(".", "__");
    const ask: FigureAsk = {
      name,
      ...(input.from === undefined ? {} : { from: input.from }),
      ...(input.before === undefined ? {} : { before: input.before }),
    };
    const answer = yield* store.figure(orgId, who, ask);
    const open = Object.keys(c.figures).filter(rights.figure);
    if (answer === undefined)
      return yield* invalid(
        `There is no figure "${input.figure}" you can open. There are ${open.map((one) => one.replace("__", ".")).join(", ") || "none"}.`,
      );
    const value = figureText(c, name, answer.value, asker.home);
    return { figure: input.figure, value };
  }
  if (input.id !== undefined) {
    const row = yield* store.record(orgId, who, input.id);
    if (row === undefined) return yield* invalid("There is no such record you can open.");
    return { rows: yield* shownRows(store, orgId, who, c, [row]), count: 1 };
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
    size: 20,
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
  const found = yield* store.list(orgId, who, ask);
  if (found === undefined) return { rows: [], count: 0 };
  return {
    rows: yield* shownRows(store, orgId, who, c, found.rows),
    count: found.count,
    ...(found.next === undefined ? {} : { next: found.next }),
  };
});

const runDo = Effect.fnUntraced(function* (lead: Lead, input: typeof SpaceDoInput.Type) {
  const { build, orgId, asker } = yield* turnOf(lead, "space_do", input);
  const { store } = build;
  const company = yield* store.company(orgId);
  const { c } = company;
  const who = yield* store.who(orgId, { id: asker.personId, owner: asker.owner });
  const { commands, taps } = yield* commandsOf(
    store,
    orgId,
    who,
    company,
    input.commands as ReadonlyArray<Cmd>,
  );
  if (taps.length) return { ok: false as const, say: `Nothing was saved. ${taps.join(" ")}` };
  const rows = Effect.fnUntraced(function* (ids: ReadonlyArray<string>) {
    const found = yield* Effect.forEach([...new Set(ids)], (id) => store.record(orgId, who, id));
    return yield* shownRows(
      store,
      orgId,
      who,
      c,
      found.flatMap((row) => (row === undefined ? [] : [row])),
    );
  });
  const done = yield* store.act(orgId, who, {
    // The same call sent twice in one turn is one act.
    requestId: `agent-${shortHash(toJson([lead.wakeupId, commands]), 32)}`,
    via: `turn:${lead.wakeupId}`,
    commands,
  });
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

const enabled = McpToolAccess.threadBoundGate(() => {
  const fiber = Fiber.getCurrent();
  if (!fiber) return false;
  const scope = Context.getOrUndefined(fiber.context, McpInvocationContext);
  const identity = Context.getOrUndefined(fiber.context, KinIdentity);
  const kin = Context.getOrUndefined(fiber.context, KinServer);
  const host =
    Context.get(fiber.context, SpaceBuildHost) ??
    (kin !== undefined && Option.isSome(kin.services)
      ? Context.get(kin.services.value, SpaceBuildHost)
      : undefined);
  return (
    host !== undefined &&
    scope?.thread !== undefined &&
    scope.thread.subagent !== true &&
    identity?.isLeadThread(scope.thread.threadId) === true
  );
});
const shared = {
  failure: Schema.Union([KinChatError, OrchestratorMcpFailure]),
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext,
    ThreadManagementService,
    KinIdentity,
    KinLevelGate,
    SqlClient.SqlClient,
  ],
};

export const spaceMapTool = Tool.make("space_map", {
  ...shared,
  description:
    "What this company keeps in the Spaces built for it: each Space, its kinds and fields, links between them, and figures. Start here to find, change or build. With space, also its whole definition. Read-only.",
  parameters: SpaceMapInput,
  success: SpaceMapResult,
}).annotate(McpSchema.EnabledWhen, enabled);
export const spaceGuideTool = Tool.make("space_guide", {
  ...shared,
  description:
    "One page on how to write a Space, with a whole example. Read it once before your first space_draft. Read-only.",
  success: SpaceGuideResult,
}).annotate(McpSchema.EnabledWhen, enabled);
export const spaceDraftTool = Tool.make("space_draft", {
  ...shared,
  description:
    "Build or change a Space when someone wants to keep track of something. Saves a draft; the live Space and its records stay as they are. Send body for a whole one, or set and clear for parts. Answers with every problem at once: its place, what is wrong and what fits there.",
  parameters: SpaceDraftInput,
  success: SpaceDraftResult,
}).annotate(McpSchema.EnabledWhen, enabled);
export const spaceCheckTool = Tool.make("space_check", {
  ...shared,
  description:
    "Test a draft fully: its examples, and a search for ways it could go wrong. May take minutes: if it answers checking, run it again. Problems come as steps a person could follow.",
  parameters: SpaceCheckInput,
  success: SpaceCheckResult,
}).annotate(McpSchema.EnabledWhen, enabled);
export const spacePublishAskTool = Tool.make("space_publish_ask", {
  ...shared,
  description:
    "After space_check passes, ask an owner to publish the draft. The app writes the card. You can't publish; only their tap does.",
  parameters: SpacePublishAskInput,
  success: SpacePublishAskResult,
}).annotate(McpSchema.EnabledWhen, enabled);
export const spaceManageAskTool = Tool.make("space_manage_ask", {
  ...shared,
  description:
    "Ask an owner to give or take someone's role in a live Space, pause or resume it, archive it or bring it back. The app writes the card. You can't do any of these; only their tap does.",
  parameters: SpaceManageAskInput,
  success: SpaceManageAskResult,
}).annotate(McpSchema.EnabledWhen, enabled);
export const spaceFindTool = Tool.make("space_find", {
  ...shared,
  description:
    "Find records in a Space, or read a figure, as the person asking sees them. count covers all that match. Several could fit? Ask which one. Read-only.",
  parameters: SpaceFindInput,
  success: SpaceFindResult,
}).annotate(McpSchema.EnabledWhen, enabled);
export const spaceDoTool = Tool.make("space_do", {
  ...shared,
  description:
    "Add, edit or move records in a Space, by the rules of the person asking. All commands are saved, or none. A refusal says why: pass it on, don't work round it. Some moves, and money or stock that is added for good, need the person's own tap.",
  parameters: SpaceDoInput,
  success: SpaceDoResult,
}).annotate(McpSchema.EnabledWhen, enabled);

const isChatError = Schema.is(KinChatError);
const kept = Effect.mapError((error: unknown) =>
  isChatError(error)
    ? error
    : new KinChatError({
        reason: "unavailable",
        message: "Avalon Flow couldn't do that right now.",
      }),
);

const map = leadTool("SpaceEngineTools.map", runMap);
const guide = leadTool("SpaceEngineTools.guide", runGuide);
const draft = leadTool("SpaceEngineTools.draft", runDraft);
const check = leadTool("SpaceEngineTools.check", runCheck);
const publishAsk = leadTool("SpaceEngineTools.publishAsk", runPublishAsk);
const manageAsk = leadTool("SpaceEngineTools.manageAsk", runManageAsk);
const find = leadTool("SpaceEngineTools.find", runFind);
const act = leadTool("SpaceEngineTools.do", runDo);

export const spaceEngineHandlers = {
  space_map: McpToolAccess.reads(
    Effect.fn("SpaceEngineToolkit.map")(function* (input: typeof SpaceMapInput.Type) {
      return yield* map(yield* McpInvocationContext, input);
    }, kept),
  ),
  space_guide: McpToolAccess.reads(
    Effect.fn("SpaceEngineToolkit.guide")(function* (input: typeof Tool.EmptyParams.Type) {
      return yield* guide(yield* McpInvocationContext, input);
    }, kept),
  ),
  space_draft: McpToolAccess.actsAsCaller(
    Effect.fn("SpaceEngineToolkit.draft")(function* (input: typeof SpaceDraftInput.Type) {
      return yield* draft(yield* McpInvocationContext, input);
    }, kept),
  ),
  space_check: McpToolAccess.actsAsCaller(
    Effect.fn("SpaceEngineToolkit.check")(function* (input: typeof SpaceCheckInput.Type) {
      return yield* check(yield* McpInvocationContext, input);
    }, kept),
  ),
  space_publish_ask: McpToolAccess.actsAsCaller(
    Effect.fn("SpaceEngineToolkit.publishAsk")(function* (input: typeof SpacePublishAskInput.Type) {
      return yield* publishAsk(yield* McpInvocationContext, input);
    }, kept),
  ),
  space_manage_ask: McpToolAccess.actsAsCaller(
    Effect.fn("SpaceEngineToolkit.manageAsk")(function* (input: typeof SpaceManageAskInput.Type) {
      return yield* manageAsk(yield* McpInvocationContext, input);
    }, kept),
  ),
  space_find: McpToolAccess.reads(
    Effect.fn("SpaceEngineToolkit.find")(function* (input: typeof SpaceFindInput.Type) {
      return yield* find(yield* McpInvocationContext, input);
    }, kept),
  ),
  space_do: McpToolAccess.actsAsCaller(
    Effect.fn("SpaceEngineToolkit.do")(function* (input: typeof SpaceDoInput.Type) {
      return yield* act(yield* McpInvocationContext, input);
    }, kept),
  ),
};
