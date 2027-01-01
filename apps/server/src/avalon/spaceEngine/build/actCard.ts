import type { AvalonAskBlock } from "@t3tools/contracts/avalonAsk";
import {
  AvalonChatError,
  type AvalonChoiceOutcome,
  type AvalonOrgId,
  type AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import type { AvalonEngineFile } from "@t3tools/contracts/avalonEngineFiles";
import type { AvalonOddDay } from "@t3tools/contracts/avalonOddDay";
import { avalonDayName } from "@t3tools/contracts/avalonWhen";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonServer } from "../../AvalonServer.ts";
import { shortHash } from "../../shortHash.ts";
import {
  SpaceActCmd,
  type CardDraw,
  type SpaceActFile,
  type SpaceActPlan,
} from "../../widgets/cardPlans.ts";
import { homeCurrency, textLocale } from "../../work/companyProfile.ts";
import { dayIn } from "../../work/money.ts";
import { ownerZone } from "../../work/recordRows.ts";
import { unreadableBy } from "../../work/teamView.ts";
import { kindOfId } from "../engine.ts";
import type { C, CKind } from "../lang.ts";
import { governingSpaces, outlinesFor } from "../service/compose.ts";
import { goesAfter, goesOutAt, numberYear, oddDaysIn } from "../service/happened.ts";
import { rightsOf } from "../service/rights.ts";
import { amountMarks, type AmountMarks } from "../service/ownAmounts.ts";
import { formatMoneyValue, ownTitle, shownAuto, UNNAMED_FILE } from "../service/shapes.ts";
import { SpaceRecords } from "../service/SpaceRecords.ts";
import { toldOf } from "../service/told.ts";
import { peopleNames } from "../store/titles.ts";
import { labelOf as wordLabel, optionLabel, partLabel } from "../service/words.ts";
import {
  type Cmd,
  confirming,
  type Raw,
  type RawRow,
  type SpaceStore,
  type Who,
} from "../types.ts";
import { fromChat, resolveSpaceFiles } from "./agentFiles.ts";
import { SpaceBuildHost } from "./build.ts";
import { currencyOf } from "./records.ts";
import { addWord, capital, didWord, listed, manyOf, moveWord, oneOf, typeOf } from "./words.ts";

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const notAllowed = (message: string) => new AvalonChatError({ reason: "not_allowed", message });
const unavailable = new AvalonChatError({
  reason: "unavailable",
  message: "Spaces are unavailable right now.",
});

const MOVED = "move";
/** A step named only for where it leads, such as "to interview", is no verb to put before a noun. */
const stepWord = (word: string) => (/^to\b/i.test(word) ? MOVED : word);

const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const sealable = Schema.decodeUnknownEffect(Schema.Array(SpaceActCmd));

/** What an agent sends for `space.act`: commands as it types them, which `commandsOf` reads. */
export const SpaceActInput = Schema.Struct({
  commands: Schema.Array(SpaceActCmd).check(Schema.isMinLength(1), Schema.isMaxLength(50)),
});
export type SpaceActInput = typeof SpaceActInput.Type;

export type PreparedActCard = {
  readonly plan: SpaceActPlan;
  readonly question: string;
  readonly detail: string;
  readonly button: string;
  readonly line: string;
  readonly show: ReadonlyArray<AvalonAskBlock>;
  /** Days it would save that may be a slip, for the apps to say. None of it is in the card's words. */
  readonly oddDays: ReadonlyArray<AvalonOddDay>;
};

export type ActStaleCheck =
  | { readonly ok: true }
  | { readonly ok: false; readonly why: string; readonly text: string };

/** History `via` value recording the turn and the agent that proposed the tapped act card. */
export const actCardVia = (wakeupId: string, agentId: string, agentName: string) =>
  `card:${wakeupId}:${agentId}:${agentName.trim() || agentId}`;

/** Deterministic request id for a card tap so tapping twice acts once. */
const actCardRequestId = (widgetId: string, commands: ReadonlyArray<SpaceActCmd>) =>
  `space-act:${widgetId}:${shortHash(toJson(commands), 16)}`;

/** Resolves the live `SpaceStore` from context (`SpaceRecords`, `SpaceBuildHost`, or `AvalonServer`). */
export const resolveSpaceStore = Effect.gen(function* () {
  const direct = yield* Effect.serviceOption(SpaceRecords);
  if (Option.isSome(direct)) return direct.value;
  const build = yield* Effect.serviceOption(SpaceBuildHost);
  if (Option.isSome(build) && build.value !== undefined) return build.value.store;
  const avalon = yield* Effect.serviceOption(AvalonServer);
  const services = Option.flatMap(avalon, (one) => one.services);
  if (Option.isSome(services)) {
    const fromRecords = Context.getOption(services.value, SpaceRecords);
    if (Option.isSome(fromRecords)) return fromRecords.value;
    const fromBuild = Context.get(services.value, SpaceBuildHost);
    if (fromBuild !== undefined) return fromBuild.store;
  }
  return yield* unavailable;
});

export const agentDisplayName = Effect.fn("SpaceActCard.agentName")(function* (
  orgId: AvalonOrgId,
  agentId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ name: string }>`
    SELECT COALESCE(l.name, a.display_name) AS name
    FROM avalon_agents a
    LEFT JOIN avalon_leads l ON l.org_id = a.org_id AND l.agent_id = a.agent_id
    WHERE a.org_id = ${orgId} AND a.agent_id = ${agentId}
    LIMIT 1`;
  return row?.name ?? agentId;
});

const sameRaw = (a: Raw | undefined, b: Raw | undefined) => toJson(a ?? null) === toJson(b ?? null);
const isBlank = (value: Raw | undefined) =>
  value === null || value === undefined || value === "" || (Array.isArray(value) && !value.length);
const idsIn = (value: Raw | undefined): ReadonlyArray<string> =>
  typeof value === "string" ? [value] : Array.isArray(value) ? value : [];

const stageWord = (held: CKind, stage: string): string =>
  wordLabel(stage, held.d.stages?.[stage] as { readonly words?: unknown } | undefined);

const fieldLabel = (held: CKind, name: string): string => {
  if (name === "stage") return "Stage";
  return partLabel(held, name);
};

/** Another record may take the number before the tap. */
const numberSays = (number: string) => `${number}, or the next free one`;
/** What the app keeps by itself and nobody asked for, or a "no" that is as if it weren't there. */
const isUnasked = (c: C, field: CKind["fields"][string], value: Raw | undefined, typed: object) =>
  !Object.hasOwn(typed, field.name) &&
  ((field.d.auto === true &&
    !shownAuto(c, field) &&
    (field.ty.t === "choice" || field.ty.t === "num" || field.ty.t === "text")) ||
    (field.ty.t === "choice" && value === "no"));

/** The amounts a record's own page leads with: what a step on it is really about. */
const leadAmounts = (c: C, kind: string): ReadonlyArray<string> =>
  Object.values(c.def.screens ?? {})
    .filter((screen) => screen?.of === kind)
    .flatMap((screen) => Object.values(screen ?? {}))
    .flatMap((block) =>
      Predicate.hasProperty(block, "lead") && Array.isArray(block.lead)
        ? block.lead.filter(Predicate.isString)
        : [],
    )
    .filter((name) => typeOf(c, kind, name)?.t === "money");

type FormatLookup = {
  readonly c: C;
  readonly home: string;
  readonly people: ReadonlyMap<string, string>;
  readonly titles: ReadonlyMap<string, string>;
  readonly files: ReadonlyMap<string, AvalonEngineFile>;
  /** The company's own way to write a day. */
  readonly locale: string;
};
/** The part of a record its values are read with. */
type Holder = Pick<RawRow, "kind" | "currency">;

export const formatValue = (
  { c, home, people, titles, files, locale }: FormatLookup,
  { kind, currency }: Holder,
  name: string,
  value: Raw | undefined,
  blank = "Blank",
): string => {
  if (value === null || value === undefined || isBlank(value)) return blank;
  const held = c.kinds[kind];
  if (name === "stage" && held !== undefined) return stageWord(held, String(value));
  const ty = typeOf(c, kind, name);
  const each = (say: (id: string) => string) => idsIn(value).map(say).join(", ");
  switch (ty?.t) {
    case "money":
      return formatMoneyValue(ty, value, currency, home);
    case "num":
      return ty.unit ? `${String(value)} ${ty.unit}` : String(value);
    case "choice":
      return optionLabel(String(value), held?.fields[name]?.d);
    case "link":
    case "links":
      return each((id) => {
        const title = titles.get(id);
        return title === undefined
          ? "a record you can't open"
          : title || oneOf(c.def, kindOfId(id));
      });
    case "person":
    case "people":
      return each((id) => people.get(id) ?? id);
    case "file":
    case "files":
      return each((id) => files.get(id)?.name ?? UNNAMED_FILE);
    case "date":
      return avalonDayName(String(value), locale);
    default:
      return Array.isArray(value) ? value.join(", ") : String(value);
  }
};

/** The names of every person and record these cells point to, as `who` may read them. */
export const lookupFor = Effect.fn("SpaceActCard.lookup")(function* (
  store: SpaceStore,
  orgId: AvalonOrgId,
  who: Who,
  c: C,
  rows: ReadonlyArray<Pick<RawRow, "id" | "kind" | "cells">>,
) {
  const links: Array<string> = rows.map((row) => row.id);
  const persons: Array<string> = [];
  const held: Array<string> = [];
  for (const row of rows)
    for (const [name, value] of Object.entries(row.cells)) {
      const ty = typeOf(c, row.kind, name)?.t;
      if (ty === "link" || ty === "links") links.push(...idsIn(value));
      if (ty === "person" || ty === "people") persons.push(...idsIn(value));
      if (ty === "file" || ty === "files") held.push(...idsIn(value));
    }
  return {
    c,
    home: yield* homeCurrency(orgId),
    people: yield* peopleNames(orgId, persons),
    titles: yield* store.titles(orgId, who, links),
    files: yield* store.files(orgId, held),
    locale: yield* textLocale(orgId),
  } satisfies FormatLookup;
});

const kindsOf = (plan: Pick<SpaceActPlan, "commands" | "revs">) =>
  new Set([
    ...plan.commands.flatMap((cmd) =>
      cmd.do === "add" ? [cmd.kind] : cmd.id.startsWith("$") ? [] : [kindOfId(cmd.id)],
    ),
    ...plan.revs.map((one) => one.kind),
  ]);

/** The records a move or a reversal takes as they stand: they are agreed to whole, parts and links too. */
const takenWhole = (commands: ReadonlyArray<SpaceActCmd>) =>
  new Set(
    commands.flatMap((cmd) =>
      (cmd.do === "move" || cmd.do === "reverse") && !cmd.id.startsWith("$") ? [cmd.id] : [],
    ),
  );

/** Every part of a record, and of its parts, with every record they link to, as `who` may open them. */
const restOf = Effect.fn("SpaceActCard.rest")(function* (
  store: SpaceStore,
  orgId: AvalonOrgId,
  who: Who,
  c: C,
  record: RawRow,
) {
  const rest = new Map<string, RawRow>();
  const whole = [record];
  for (const row of whole) {
    for (const child of Object.values(c.kinds)) {
      if (child.part?.to !== row.kind) continue;
      let cursor: string | undefined;
      do {
        const page = yield* store.list(orgId, who, {
          kind: child.name,
          linked: { field: child.part.field, to: row.id },
          size: 200,
          ...(cursor === undefined ? {} : { cursor }),
        });
        for (const part of page?.rows ?? []) {
          if (rest.has(part.id)) continue;
          rest.set(part.id, part);
          whole.push(part);
        }
        cursor = page?.next;
      } while (cursor !== undefined);
    }
    for (const [name, value] of Object.entries(row.cells)) {
      const ty = typeOf(c, row.kind, name)?.t;
      if (ty !== "link" && ty !== "links") continue;
      for (const id of idsIn(value)) {
        if (id === record.id || rest.has(id)) continue;
        const linked = yield* store.record(orgId, who, id);
        if (linked !== undefined) rest.set(id, linked);
      }
    }
  }
  return rest;
});

type Line = { readonly label: string; readonly value: string; readonly was?: string };
type Section = { readonly heading: string; readonly lines: ReadonlyArray<Line> };
/** What is done to one record, before many alike are put together. */
type Doing = {
  readonly verbs: string;
  readonly kind: string;
  readonly title: string;
  readonly removes: boolean;
  readonly lines: ReadonlyArray<Line>;
};

/** "Close client" already names the record; "Close" needs it said after. */
const withNoun = (verbs: string, noun: string) =>
  verbs.toLowerCase().endsWith(` ${noun.toLowerCase()}`) ? verbs : `${verbs} ${noun}`;

/** The same done to several records of a kind is one list with a line for each, and all it says. */
const sectionsOf = (c: C, doings: ReadonlyArray<Doing>): ReadonlyArray<Section> => {
  const alike = new Map<string, Array<Doing>>();
  for (const one of doings) {
    const key = `${one.verbs}\0${one.kind}`;
    const same = alike.get(key);
    if (same) same.push(one);
    else alike.set(key, [one]);
  }
  return [...alike.values()].flatMap((some): ReadonlyArray<Section> => {
    const [{ verbs, kind }] = some as [Doing];
    const noun = oneOf(c.def, kind);
    if (some.length === 1 || some.some((one) => one.title === ""))
      return some.map(({ title, lines }) => ({
        heading: title ? `${withNoun(verbs, noun)}: ${title}` : withNoun(verbs, noun),
        lines,
      }));
    return [
      {
        heading: `${withNoun(verbs, noun).slice(0, -noun.length)}${some.length} ${manyOf(c.def, kind)}`,
        lines: some.map(({ title, removes, lines }) => ({
          label: title,
          value:
            lines
              .filter(
                (line) =>
                  !title.split(" · ").includes(line.value) && !(removes && line.label === "Status"),
              )
              .map((line) => lineText(line).replace(": ", " "))
              .join(" · ") || capital(noun),
        })),
      },
    ];
  });
};

const lineText = (line: Line) =>
  line.was === undefined
    ? `${line.label}: ${line.value}`
    : `${line.label}: ${line.was} → ${line.value}`;
const textBlock = ({ say }: AmountMarks, text: string, heading?: true): AvalonAskBlock => ({
  type: "text",
  text: say(text),
  ...(heading === undefined ? {} : { heading }),
  fallback: say(text, 600),
});

const detailOf = (sections: ReadonlyArray<Section>) =>
  sections
    .map((section) =>
      [
        ...(sections.length > 1 || section.lines.length === 0 ? [section.heading] : []),
        ...section.lines.map(lineText),
      ].join("\n"),
    )
    .join("\n\n");

/** What fits a card's table is a table. What doesn't is written out: a person agrees to all of it. */
const blocksOf = (
  marks: AmountMarks,
  sections: ReadonlyArray<Section>,
): ReadonlyArray<AvalonAskBlock> => {
  const { full, say } = marks;
  const blocks = sections.flatMap((section): Array<AvalonAskBlock> => {
    const short = (line: Line) =>
      full(line.label).length <= 80 &&
      full(line.value).length <= 200 &&
      full(line.was ?? "").length <= 200;
    const rows = section.lines.filter(short);
    const long = section.lines.filter((line) => !short(line));
    const tables: Array<AvalonAskBlock> = [];
    for (let at = 0; at < rows.length; at += 12) {
      const some = rows.slice(at, at + 12);
      tables.push({
        type: "table",
        rows: some.map(({ label, value, was }) => ({
          label: say(label),
          value: say(value),
          ...(was === undefined ? {} : { was: say(was) }),
        })),
        fallback: say(some.map(lineText).join("\n"), 600),
      });
    }
    return [
      ...(sections.length > 1 || section.lines.length === 0
        ? [textBlock(marks, section.heading, true)]
        : []),
      ...tables,
      ...(long.length ? [textBlock(marks, long.map(lineText).join("\n\n"))] : []),
    ];
  });
  return blocks.length <= 12 ? blocks : [textBlock(marks, detailOf(sections))];
};

/** One record the commands write, with all they do to it. */
type Touched = {
  readonly kind: string;
  readonly verbs: Array<string>;
  /** The acts of a role these are, such as add. */
  readonly acts: Array<string>;
  readonly before: RawRow | undefined;
  readonly typed: Record<string, Raw>;
  readonly reversed: boolean;
};

/**
 * Validates, dry-runs and seals Space commands, amounts and names already read (`commandsOf`), into
 * one card. It shows the difference between each record now and as the dry run would save it.
 */
export const prepareActCard = Effect.fn("SpaceActCard.prepare")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly askerId: AvalonPersonId;
  readonly owner: boolean;
  readonly draw: CardDraw;
  readonly commands: ReadonlyArray<Cmd>;
  readonly files?: ReadonlyArray<SpaceActFile>;
  /** It goes to the asker's own chat with the agent, which nobody else reads. */
  readonly ownChat?: boolean;
}) {
  const { orgId, files = [] } = input;
  const store = yield* resolveSpaceStore;
  const company = yield* store.company(orgId);
  const { c } = company;
  const who = yield* store.who(orgId, { id: input.askerId, owner: input.owner });
  const asked = yield* sealable(input.commands).pipe(
    Effect.mapError(() => invalid("One of these values can't go on a card. Write it as text.")),
  );

  const live = new Map<string, RawRow>();
  const read = Effect.fnUntraced(function* (id: string) {
    const row = live.get(id) ?? (yield* store.record(orgId, who, id));
    if (row !== undefined) live.set(id, row);
    return row;
  });
  const targets = new Set<string>();
  const commands: Array<SpaceActCmd> = [];
  for (const cmd of asked) {
    if (cmd.do === "add" || cmd.id.startsWith("$")) {
      commands.push(cmd);
      continue;
    }
    const row = yield* read(cmd.id);
    if (row === undefined) return yield* invalid(`There is no record ${cmd.id} you can open.`);
    targets.add(row.id);
    commands.push(cmd.do === "reverse" ? cmd : { ...cmd, rev: row.rev });
  }

  // As the asker: never post a card for an invalid or forbidden act.
  const dry = yield* store.act(orgId, who, {
    requestId: `dry:${shortHash(toJson([who.id, commands]), 16)}`,
    via: "dry",
    commands,
    dry: true,
    shown: Object.fromEntries(
      [...new Set(commands.map((cmd) => (cmd.do === "add" ? cmd.kind : kindOfId(cmd.id))))].flatMap(
        (kind) => (c.kinds[kind] === undefined ? [] : [[kind, leadAmounts(c, kind)]]),
      ),
    ),
    newFiles: new Set(files.map((one) => one.key)),
  });
  if ("no" in dry) return yield* dry.rule === "role" ? notAllowed(dry.no) : invalid(dry.no);
  if ("ask" in dry)
    return yield* invalid(
      "It looks like one that is already here. Confirm with the person whether it is the same.",
    );
  if (dry.would === undefined) return yield* unavailable;
  const would = dry.would;

  // The store writes each record once, in the order the commands first name them.
  const touched = new Map<string, Touched>();
  for (const [at, cmd] of commands.entries()) {
    const key = cmd.do === "add" ? `$${cmd.as ?? ` ${at}`}` : cmd.id;
    const before = live.get(key);
    const kind = cmd.do === "add" ? cmd.kind : (touched.get(key)?.kind ?? kindOfId(cmd.id));
    const one = touched.get(key) ?? {
      kind,
      verbs: [],
      acts: [],
      before,
      typed: {},
      reversed: cmd.do === "reverse",
    };
    touched.set(key, one);
    one.acts.push(cmd.do === "move" ? cmd.by : cmd.do);
    const verb =
      cmd.do === "move"
        ? stepWord(moveWord(c.def, kind, cmd.by))
        : cmd.do === "edit"
          ? "update"
          : cmd.do === "reverse"
            ? "remove"
            : cmd.do;
    // Its "Stage" line says where it went, so an unworded step adds nothing beside "Add".
    const isSaid = one.verbs.includes(verb) || (verb === MOVED && one.verbs.length > 0);
    if (!isSaid) one.verbs.push(verb);
    if (cmd.do !== "reverse") Object.assign(one.typed, cmd.with);
  }
  const groups = [...touched.values()].map((one, at) => ({ ...one, after: would[at]! }));
  if (groups.some((one) => one.after?.kind !== one.kind)) return yield* unavailable;

  // A record that isn't there yet is found by the id the dry run gave it, or by its "$name".
  const made = new Map<string, { currency: string | null; fields: RawRow["cells"] }>();
  const futureTitles = new Map<string, string>();
  for (const [at, key] of [...touched.keys()].entries()) {
    const { before, typed, after, kind } = groups[at]!;
    if (before !== undefined) continue;
    const fields = { ...typed, ...after.cells };
    const title = ownTitle(c.kinds[kind]!, fields);
    for (const id of [key, after.id]) {
      made.set(id, { currency: after.currency, fields });
      futureTitles.set(id, title || oneOf(c.def, kind));
    }
  }
  const home = yield* homeCurrency(orgId);
  const rows: Array<{ readonly row: RawRow; readonly typed: Record<string, Raw> }> = [];
  for (const one of groups) {
    const { currency: _, ...typed } = one.typed;
    const cells: Record<string, Raw> = { ...typed, ...one.after.cells };
    for (const [name, value] of Object.entries(cells)) {
      const ty = typeOf(c, one.kind, name);
      if (ty?.t !== "money" || !ty.cur.startsWith("@") || ty.cur === "@") continue;
      if (typeof value !== "number") continue;
      const unit = yield* currencyOf(
        store,
        orgId,
        who,
        home,
        { name, cur: ty.cur },
        { currency: one.after.currency, fields: cells },
        made,
        c,
        one.before,
      );
      if (unit !== undefined) cells[name] = { [unit]: value };
      else if (name in typed)
        return yield* invalid(
          `${fieldLabel(c.kinds[one.kind]!, name)} takes its currency from a record you can't open.`,
        );
      else cells[name] = one.before?.cells[name] ?? null;
    }
    rows.push({ row: { ...one.after, cells }, typed });
  }
  const known = yield* lookupFor(store, orgId, who, c, [
    ...live.values(),
    ...rows.map(({ row }) => row),
  ]);
  const lookup = {
    ...known,
    titles: new Map([...known.titles, ...futureTitles]),
    files: new Map([
      ...known.files,
      ...files.map(({ key, name }) => [key, { id: key, name }] as const),
    ]),
  };

  const today = dayIn(yield* Clock.currentTimeMillis, yield* ownerZone(orgId));
  const facts = store.details && (yield* store.details(orgId));
  const oddDays: Array<AvalonOddDay> = [];
  for (const [at, { acts, before, kind }] of groups.entries()) {
    const { cells } = rows[at]!.row;
    // The day it goes out on counts from that step, also where its draft already had it.
    const [out] = acts.flatMap((step) => goesOutAt(c.kinds[kind]!, step) ?? []);
    const [number] = acts.flatMap(
      (step) => numberYear(c.kinds[kind]!, step, today, facts, before?.cells) ?? [],
    );
    const set = Object.fromEntries(
      Object.entries(cells).filter(
        ([name, value]) => name === out || !sameRaw(before?.cells[name], value),
      ),
    );
    const id = before === undefined ? cells[goesAfter(c, c.kinds[kind]!)?.link ?? ""] : undefined;
    const row = typeof id !== "string" || made.has(id) ? undefined : yield* read(id);
    const first = row && { row, title: lookup.titles.get(row.id) ?? "" };
    oddDays.push(...oddDaysIn(c, kind, set, today, { first, out, number }));
  }

  const reworded = rewordedIn(c, commands);
  const marks = amountMarks();
  const { say } = marks;
  const doings: Array<Doing> = [];
  const days: Array<string> = [];
  const said: Array<{
    readonly verbs: string;
    /** The same verbs once done; undefined where a step's own word has no past here. */
    readonly did: string | undefined;
    readonly noun: string;
    readonly title: string;
    /** What a record known by its day alone is for: "Laptop, ₹94,000". */
    readonly about: string;
    /** The kind's own words for adding one, "mark paid", where they can be said as done. */
    readonly add: { readonly verbs: string; readonly did: string } | undefined;
  }> = [];
  for (const [at, one] of groups.entries()) {
    const held = c.kinds[one.kind]!;
    const { row, typed } = rows[at]!;
    const { before } = one;
    const cells = (one.reversed ? before : undefined)?.cells ?? row.cells;
    const value = (name: string, of: Raw | undefined, blank?: string) => {
      const text = formatValue(lookup, row, name, of, blank);
      if (isBlank(of) || typeOf(c, one.kind, name)?.t !== "money") return text;
      const isSet = Object.hasOwn(typed, name) && sameRaw(of, cells[name]);
      return marks.mark(
        {
          kind: one.kind,
          field: name,
          ...(before === undefined ? {} : { id: before.id }),
          ...(isSet ? { set: one.acts } : {}),
        },
        text,
      );
    };
    const title =
      before !== undefined
        ? (lookup.titles.get(before.id) ?? "")
        : // Known by its day alone, as a payment is, it has no name: the day is on a line below.
          held.title.every((name) => typeOf(c, one.kind, name)?.t === "date")
          ? ""
          : held.title
              .map((name) => value(name, cells[name], ""))
              .filter((said) => said.trim() !== "")
              .join(" · ");
    const lines: Array<Line> = [];
    if (one.reversed)
      lines.push({
        label: "Status",
        was: held.d.posted ? "Posted" : value("stage", before?.cells.stage, "Kept"),
        value: "Removed",
      });
    if (typeof one.typed.currency === "string")
      lines.push({ label: "Currency", value: one.typed.currency });
    const wasStage = before === undefined ? held.stages[0] : before.cells.stage;
    if (!one.reversed && !sameRaw(wasStage, cells.stage))
      lines.push({
        label: "Stage",
        was: value("stage", wasStage),
        value: value("stage", cells.stage),
      });
    for (const field of Object.values(held.fields)) {
      const { name } = field;
      const next = cells[name];
      const prior = before?.cells[name];
      const label = fieldLabel(held, name);
      if (one.reversed || before === undefined) {
        if (isBlank(next) || isUnasked(c, field, next, typed)) continue;
        if (field.d.type === "serial" && before === undefined)
          lines.push({ label, value: numberSays(value(name, next)) });
        else lines.push({ label, value: value(name, next) });
      } else if (!sameRaw(prior, next)) {
        if (isUnasked(c, field, next, typed)) continue;
        if (field.d.type === "serial") lines.push({ label, value: numberSays(value(name, next)) });
        else if (isBlank(prior)) lines.push({ label, value: value(name, next, "Cleared") });
        else lines.push({ label, was: value(name, prior), value: value(name, next, "Cleared") });
      }
    }
    if (!one.reversed && !(before !== undefined && reworded.has(before.id)))
      for (const name of leadAmounts(c, one.kind)) {
        const amount = cells[name];
        const label = fieldLabel(held, name);
        if (isBlank(amount) || lines.some((line) => line.label === label)) continue;
        const was = before?.cells[name];
        lines.unshift({
          label,
          ...(isBlank(was) || sameRaw(was, amount) ? {} : { was: value(name, was) }),
          value: value(name, amount),
        });
      }
    if (lines.length === 0 && Object.keys(typed).length > 0)
      lines.push({ label: "Change", value: "Nothing. It already says this." });
    const verbs = capital(listed(one.verbs));
    const noun = oneOf(c.def, one.kind);
    const did = one.verbs.map(didWord);
    const names = Object.keys(held.fields);
    const filled = (type: "link" | "money", among: ReadonlyArray<string>) =>
      among.find((name) => typeOf(c, one.kind, name)?.t === type && !isBlank(cells[name]));
    const about =
      title === ""
        ? [
            filled("link", names),
            filled("money", leadAmounts(c, one.kind)) ?? filled("money", names),
          ]
            .flatMap((name) => (name === undefined ? [] : [value(name, cells[name])]))
            .join(", ")
        : "";
    const add =
      before === undefined && one.verbs.length === 1 ? addWord(c.def, one.kind) : undefined;
    const added = add === undefined ? undefined : didWord(add);
    said.push({
      verbs,
      did: did.every((word) => word !== undefined) ? capital(listed(did)) : undefined,
      noun,
      title,
      about,
      add:
        add === undefined || added === undefined
          ? undefined
          : { verbs: capital(add), did: capital(added) },
    });
    doings.push({ verbs, kind: one.kind, title, removes: one.reversed, lines });
    const dated = Object.keys(held.fields).find(
      (name) => typeOf(c, one.kind, name)?.t === "date" && !isBlank(cells[name]),
    );
    days.push(dated === undefined ? "" : value(dated, cells[dated]));
  }
  // Two of one name, such as a client's two bookings, are told apart by their day.
  const sections = sectionsOf(
    c,
    doings.map((one, at) =>
      one.title !== "" &&
      days[at] !== "" &&
      doings.some((two, i) => i !== at && two.title === one.title)
        ? { ...one, title: `${one.title} · ${days[at]}` }
        : one,
    ),
  );

  // Everything the person looks at or agrees to by tapping: any of it changing calls the tap off.
  const whole = takenWhole(commands);
  const sealed = new Map<string, RawRow>();
  const named = commands.flatMap((cmd) =>
    cmd.do === "reverse"
      ? []
      : Object.entries(cmd.with ?? {}).flatMap(([name, value]) => {
          const ty = c.kinds[cmd.do === "add" ? cmd.kind : kindOfId(cmd.id)]?.fields[name]?.ty.t;
          return ty === "link" || ty === "links" ? idsIn(value) : [];
        }),
  );
  for (const id of new Set([...targets, ...named])) {
    if (id.startsWith("$")) continue;
    // One another target links to is sealed already, but not its parts.
    const row = sealed.get(id) ?? (yield* read(id));
    if (row === undefined) continue;
    sealed.set(id, row);
    if (whole.has(id))
      for (const [other, rest] of yield* restOf(store, orgId, who, c, row))
        if (!sealed.has(other)) sealed.set(other, rest);
  }
  const titles = yield* store.titles(orgId, who, [...sealed.keys()]);
  const revs = [...sealed.values()].map((row) => ({
    id: row.id,
    kind: row.kind,
    rev: row.rev,
    title: titles.get(row.id) || capital(oneOf(c.def, row.kind)),
    stage: row.stage,
    target: targets.has(row.id),
    cells: agreedOf(c, row),
  }));
  const spaces = governingSpaces(company, kindsOf({ commands, revs }));

  const naming = (doing: string, { title, about }: (typeof said)[number]) =>
    title ? `${doing} “${title}”` : about ? `${doing}: ${about}` : doing;
  const asks = (one: (typeof said)[number]) => one.add?.verbs ?? withNoun(one.verbs, one.noun);
  const summary = said.map((one) => naming(asks(one), one));
  const summaryDid = said.map((one) => {
    const did = one.add?.did ?? (one.did === undefined ? undefined : withNoun(one.did, one.noun));
    return did === undefined ? `Done: ${naming(asks(one), one)}` : naming(did, one);
  });
  const [first, ...others] = said;
  const parts = groups.slice(1);
  const partKinds = new Set(parts.map((one) => one.kind));
  const addsParts =
    parts.length > 0 &&
    groups.every((one) => one.before === undefined) &&
    [...partKinds].every((kind) => c.kinds[kind]!.part !== undefined);
  const [partKind] = partKinds;
  let button = `Make ${groups.length} changes`;
  // Not every sealed Space: one they can't open may have a rule on these records.
  const written = new Set(groups.map((one) => c.kinds[one.kind]!.space));
  const names = spaces.filter((one) => written.has(one.space)).map((one) => one.name);
  let question = `Make ${groups.length} changes in ${listed(names)}?`;
  let title = `Made ${groups.length} changes in ${listed(names)}`;
  if (sections.length === 1 && doings.length > 1) {
    button = say(sections[0]!.heading, 40);
    question = `${sections[0]!.heading} in ${listed(names)}?`;
    const { did, verbs } = said[0]!;
    title =
      did === undefined
        ? `Done: ${sections[0]!.heading}`
        : `${did}${sections[0]!.heading.slice(verbs.length)}`;
  }
  if (first !== undefined && (others.length === 0 || addsParts)) {
    button = say(asks(first), 40);
    const count = parts.length === 1 ? oneOf(c.def, partKind!) : manyOf(c.def, partKind ?? "");
    const withParts = addsParts
      ? ` with ${parts.length} ${partKinds.size === 1 ? count : "parts"}`
      : "";
    question = `${summary[0]}${withParts}?`;
    title = `${summaryDid[0]}${withParts}`;
  }
  const lineOf = doings.length === 1 ? sections[0]!.lines.map(lineText).join(", ") : "";
  const shown = {
    question: say(question),
    detail: say(detailOf(sections)),
    show: blocksOf(marks, sections),
    line: say(lineOf ? `${summary[0]} (${lineOf})` : summary.join("; "), 200),
    did: {
      title: say(title, 160),
      text: say(lineOf ? `${summaryDid[0]} (${lineOf})` : summaryDid.join("; "), 200),
    },
  };
  const own = input.ownChat === true && !input.owner ? marks.sealed(input.askerId) : undefined;
  const plan: SpaceActPlan = {
    kind: "space_act",
    commands,
    spaces,
    definition: company.definition,
    revs,
    ...(files.length === 0 ? {} : { files }),
    button,
    line: shown.line,
    did: shown.did,
    ...(own === undefined ? {} : { own }),
    agentName: yield* agentDisplayName(orgId, input.draw.agentId),
    draw: input.draw,
  };
  return {
    plan,
    question: shown.question,
    detail: shown.detail,
    button,
    line: plan.line,
    show: shown.show,
    oddDays,
  } satisfies PreparedActCard;
});

/**
 * On a card that only rewords records, those, each with the text fields it sets: nothing is worked
 * out from them, so a change elsewhere on the record leaves what the person agreed to as it was. A
 * card that does more may lean on the rest of them.
 */
const rewordedIn = (c: C, commands: ReadonlyArray<SpaceActCmd>) => {
  const fields = new Map<string, Set<string>>();
  for (const cmd of commands) {
    const names = cmd.do === "edit" ? Object.keys(cmd.with ?? {}) : [];
    if (cmd.do !== "edit" || names.length === 0) return new Map<string, Set<string>>();
    const kind = c.kinds[kindOfId(cmd.id)];
    if (!names.every((name) => kind?.fields[name]?.ty.t === "text"))
      return new Map<string, Set<string>>();
    fields.set(cmd.id, new Set([...(fields.get(cmd.id) ?? []), ...names]));
  }
  return fields;
};
/** The commands as they run now: one that only rewords goes on from the record as it is. */
const onNow = (
  c: C,
  commands: ReadonlyArray<SpaceActCmd>,
  now: ReadonlyMap<string, { readonly rev: number }>,
) => {
  const reworded = rewordedIn(c, commands);
  return commands.map((cmd) =>
    cmd.do === "edit" && reworded.has(cmd.id) && now.has(cmd.id)
      ? { ...cmd, rev: now.get(cmd.id)!.rev }
      : cmd,
  );
};

/** What a tap agrees to: what is kept, and the amounts it leads with, or all of them. The rest follows from it. */
const agreedOf = (c: C, row: RawRow) => {
  const held = c.kinds[row.kind]!;
  const own = leadAmounts(c, row.kind);
  const leads =
    own.length > 0
      ? own
      : Object.keys(held.values).filter((name) => typeOf(c, row.kind, name)?.t === "money");
  return Object.fromEntries(
    Object.entries(row.cells).filter(
      ([name]) => !Object.hasOwn(held.values, name) || leads.includes(name),
    ),
  );
};

const describeRecordDiff = Effect.fn("SpaceActCard.diff")(function* (
  store: SpaceStore,
  orgId: AvalonOrgId,
  who: Who,
  c: C,
  sealed: SpaceActPlan["revs"][number],
  live: RawRow,
  /** A teammate's card names an amount only in its field, so what is said of it here has none. */
  sums: boolean,
  only?: ReadonlySet<string>,
) {
  const held = c.kinds[sealed.kind];
  if (held === undefined) return ["it changed"];
  // Only what both the person it was made for and whoever taps may read. When it last changed
  // would tell them of a change to something hidden.
  const changed = Object.keys(live.cells).filter(
    (name) =>
      !Object.hasOwn(held.facts, name) &&
      Object.hasOwn(sealed.cells, name) &&
      (only?.has(name) ?? true) &&
      !sameRaw(sealed.cells[name], live.cells[name]),
  );
  if (changed.length === 0) return [];
  const lookup = yield* lookupFor(store, orgId, who, c, [sealed, live]);
  const say = (name: string, value: Raw | undefined) => formatValue(lookup, live, name, value);
  return [
    ...changed.slice(0, 3).map((name) => {
      const label = fieldLabel(held, name).toLowerCase();
      return !sums && typeOf(c, sealed.kind, name)?.t === "money"
        ? `${label} changed`
        : `${label} is now ${say(name, live.cells[name])}, was ${say(name, sealed.cells[name])}`;
    }),
    ...(changed.length > 3 ? [`${changed.length - 3} more changed`] : []),
  ];
});

/**
 * What a rule or a role answered a tap with, unless the teammate the card was made for may not read
 * it in a chat: the card would then be hidden from them.
 */
const saidOn = Effect.fnUntraced(function* (orgId: AvalonOrgId, plan: SpaceActPlan, no: string) {
  if (plan.draw.ceiling === "owner") return no;
  for (const person of plan.draw.people)
    if ((yield* unreadableBy(orgId, person as AvalonPersonId, no)) !== undefined)
      return "This can't be saved as things stand now.";
  return no;
});

const offered = (why: string, then = "Ask again if you still want this.") =>
  ({ ok: false, why, text: `${why}, so nothing was done. ${then}` }) as const;

/** Whoever taps: the person the card was made for, or an owner saying yes to what they asked. */
const tapperOf = Effect.fnUntraced(function* (
  store: SpaceStore,
  tap: { readonly orgId: AvalonOrgId; readonly personId: AvalonPersonId; readonly owner: boolean },
  { people, askers }: SpaceActPlan["draw"],
) {
  const who = yield* store.who(tap.orgId, { id: tap.personId, owner: tap.owner });
  return confirming(who, people.includes(who.id) ? who.id : (askers[0] ?? people[0] ?? who.id));
});

/**
 * Whether the card still says what a tap would do. It is for the person it was made for, or an
 * owner; anyone else is refused before a word about the record, and the card stays open.
 */
export const checkActPlan = Effect.fn("SpaceActCard.check")(function* (
  tap: { readonly orgId: AvalonOrgId; readonly personId: AvalonPersonId; readonly owner: boolean },
  plan: SpaceActPlan,
) {
  const { orgId } = tap;
  if (!tap.owner && !plan.draw.people.includes(tap.personId))
    return yield* notAllowed("This card was made for someone else. Ask me yourself.");
  const store = yield* resolveSpaceStore;
  const who = yield* tapperOf(store, tap, plan.draw);
  // What this says stays on the asker's card, so it is read as they read it, whoever taps.
  const eyes =
    plan.draw.ceiling === "owner" ? who : yield* store.who(orgId, { id: who.id, owner: false });
  const company = yield* store.company(orgId);

  // 1. Every sealed record is still one they may open.
  const now = new Map<string, RawRow>();
  const whole = takenWhole(plan.commands);
  const added: Array<{ readonly to: string; readonly kind: string }> = [];
  for (const one of plan.revs.toSorted((a, b) => Number(b.target) - Number(a.target))) {
    const row = now.get(one.id) ?? (yield* store.record(orgId, eyes, one.id));
    if (row === undefined) return offered(`${one.title} is no longer available as shown`);
    now.set(one.id, row);
    if (!whole.has(one.id)) continue;
    for (const [id, rest] of yield* restOf(store, orgId, eyes, company.c, row)) {
      now.set(id, rest);
      if (
        company.c.kinds[rest.kind]?.part !== undefined &&
        !plan.revs.some((known) => known.id === id)
      )
        added.push({ to: one.title, kind: rest.kind });
    }
  }

  // 2. Every Space these records live under is as it was, and running.
  const outlines = new Map(outlinesFor(company).map((one) => [one.space, one] as const));
  const rights = rightsOf(company.c, eyes);
  const nameOf = (one: { readonly space: string; readonly name: string }) =>
    eyes.owner || outlines.get(one.space)?.kinds.some(rights.opens)
      ? one.name
      : "A Space these records depend on";
  const updated = "Ask again to confirm with the updated Space.";
  for (const sealed of plan.spaces) {
    const live = outlines.get(sealed.space);
    if (live === undefined) return offered(`${nameOf(sealed)} is no longer live`);
    if (company.paused.has(sealed.space))
      return offered(
        `${nameOf(sealed)} is paused`,
        tap.owner ? "Resume it and ask again." : "Ask again once an owner resumes it.",
      );
    if (live.version !== sealed.version)
      return offered(
        `${nameOf(sealed)} changed from version ${sealed.version} to version ${live.version}`,
        updated,
      );
  }
  if (company.definition !== plan.definition)
    for (const current of governingSpaces(company, kindsOf(plan)))
      if (!plan.spaces.some((one) => one.space === current.space))
        return offered(`${nameOf(current)} was added since this card was made`, updated);

  // 3. Every sealed record says what it said.
  const details = "Ask again to confirm with the updated details.";
  const [extra] = added;
  if (extra !== undefined)
    return offered(
      `${extra.to} changed (${added.length} ${
        added.length === 1
          ? `${oneOf(company.c.def, extra.kind)} was`
          : `${manyOf(company.c.def, extra.kind)} were`
      } added)`,
      details,
    );
  const reworded = rewordedIn(company.c, plan.commands);
  for (const sealed of plan.revs) {
    const live = now.get(sealed.id)!;
    const only = reworded.get(sealed.id);
    const diffs = yield* describeRecordDiff(
      store,
      orgId,
      eyes,
      company.c,
      sealed,
      live,
      plan.draw.ceiling === "owner",
      only,
    );
    if ((only === undefined && live.rev !== sealed.rev) || diffs.length > 0)
      return offered(
        diffs.length > 0
          ? `${sealed.title} changed (${diffs.join("; ")})`
          : `${sealed.title} changed since this card was made`,
        details,
      );
  }

  // 4. A dry run as the tapper: their own rights, the rules, and what must be unique.
  const dry = yield* store.act(orgId, who, {
    requestId: `dry:${shortHash(toJson([who.id, plan.commands]), 16)}`,
    via: "dry",
    commands: onNow(company.c, plan.commands, now),
    dry: true,
    newFiles: new Set((plan.files ?? []).map((one) => one.key)),
  });
  if ("no" in dry) {
    if (dry.rule === "role") return yield* notAllowed(dry.no);
    const no = yield* saidOn(orgId, plan, dry.no);
    return {
      ok: false,
      why: no.replace(/\.$/, ""),
      text: `${no} Nothing was done. Ask again if you still want this.`,
    } satisfies ActStaleCheck;
  }
  if ("ask" in dry) return offered("A similar record was added since this card was made");
  return { ok: true } satisfies ActStaleCheck;
});

/** Runs a checked plan as the tapper, once, naming the agent in history. In the check's transaction. */
export const runActPlan = Effect.fn("SpaceActCard.run")(function* (
  tap: {
    readonly orgId: AvalonOrgId;
    readonly personId: AvalonPersonId;
    readonly widgetId: string;
    readonly owner: boolean;
  },
  plan: SpaceActPlan,
) {
  const store = yield* resolveSpaceStore;
  const who = yield* tapperOf(store, tap, plan.draw);
  const { c } = yield* store.company(tap.orgId);
  const now = new Map<string, RawRow>();
  for (const id of rewordedIn(c, plan.commands).keys()) {
    const row = yield* store.record(tap.orgId, who, id);
    if (row !== undefined) now.set(id, row);
  }
  const act = {
    requestId: actCardRequestId(tap.widgetId, plan.commands),
    via: actCardVia(plan.draw.wakeupId, plan.draw.agentId, plan.agentName),
    commands: onNow(c, plan.commands, now),
  };
  const { agentId, wakeupId } = plan.draw;
  const outcome =
    plan.files === undefined
      ? yield* store.act(tap.orgId, who, act)
      : yield* (yield* resolveSpaceFiles).agentAct({
          ...act,
          orgId: tap.orgId,
          who,
          turn: { agentId, wakeupId },
          files: fromChat(plan.files),
        });
  if ("ok" in outcome) {
    const count = toldOf(outcome.wrote).length;
    // A card posted before its plan said this has only the words it asked with.
    const did = plan.did ?? { title: `Done: ${plan.button}`, text: plan.line };
    return {
      stale: false as const,
      outcome: {
        title: did.title,
        text: count === 1 ? `${did.text}.` : `${did.text} (${count} records saved).`,
      } satisfies AvalonChoiceOutcome,
    };
  }
  if ("no" in outcome && outcome.rule === "role") return yield* notAllowed(outcome.no);
  const why =
    "no" in outcome
      ? yield* saidOn(tap.orgId, plan, outcome.no)
      : "A similar record was added since this card was made.";
  return {
    stale: true as const,
    outcome: {
      title: "Nothing was done",
      text: `${why} Nothing was done. Ask again if you still want this.`,
      refused: true as const,
    } satisfies AvalonChoiceOutcome,
  };
});
