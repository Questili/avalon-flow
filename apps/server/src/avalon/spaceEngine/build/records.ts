import { AvalonChatError, type AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonEngineFile } from "@t3tools/contracts/avalonEngineFiles";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { personMiss, personNamed, personOrAgentNamed } from "../../people/personNamed.ts";
import { homeCurrency } from "../../work/companyProfile.ts";
import { parseAgentAmount } from "../../work/money.ts";
import { DECIMALS, kindOfId } from "../engine.ts";
import { parseVia } from "../history/describe.ts";
import type { C, T } from "../lang.ts";
import { near } from "../parse.ts";
import { PROMISES } from "../promises/builtIn.ts";
import { isPausedFor } from "../service/lists.ts";
import { rightsOf } from "../service/rights.ts";
import { formatMoneyValue, UNNAMED_FILE } from "../service/shapes.ts";
import { SAYS_WHERE_TO } from "../textShapes.ts";
import { filesNamedFor } from "../store/held.ts";
import type { Change, Cmd, Company, Raw, RawRow, SpaceStore, Who } from "../types.ts";
import { treeOf } from "./body.ts";
import { fieldWord, manyOf, moveWord, typeOf } from "./words.ts";

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });

export type ShownRow = {
  readonly id: string;
  readonly kind: string;
  readonly rev: number;
  readonly title: string;
  readonly stage?: string;
  readonly fields: Readonly<Record<string, string>>;
};

export type HistoryEntry = {
  readonly seq: number;
  readonly at: string;
  readonly by: string;
  readonly via: string;
  readonly op: Change["op"];
  readonly changed: Readonly<Record<string, { readonly was?: string; readonly became?: string }>>;
};

const peopleLookup = Effect.fn("SpaceRecords.peopleLookup")(function* (orgId: AvalonOrgId) {
  const sql = yield* SqlClient.SqlClient;
  return new Map(
    (yield* sql<{ id: string; name: string }>`
      SELECT person_id AS id, display_name AS name FROM avalon_people WHERE org_id = ${orgId}
      UNION ALL SELECT agent_id AS id, display_name AS name FROM avalon_agents WHERE org_id = ${orgId}`).map(
      (one) => [one.id, one.name] as const,
    ),
  );
});

const formatCell = (
  c: C,
  kind: string,
  currency: string | null,
  home: string,
  titles: ReadonlyMap<string, string>,
  people: ReadonlyMap<string, string>,
  files: ReadonlyMap<string, AvalonEngineFile>,
  name: string,
  value: Raw,
): string => {
  if (name === "stage") return String(value).replace(/_/g, " ");
  const type = typeOf(c, kind, name);
  const person = (id: unknown) => people.get(String(id)) ?? String(id);
  switch (type?.t) {
    case "money":
      return formatMoneyValue(type, value, currency, home);
    case "link":
    case "links":
      return [value]
        .flat()
        .map((id) => {
          const title = titles.get(String(id));
          return title === undefined ? "one you can't open" : `${title} (${String(id)})`;
        })
        .join(", ");
    case "file":
    case "files":
      return [value]
        .flat()
        .map((id) => {
          const file = files.get(String(id));
          return file === undefined ? UNNAMED_FILE : `${file.name} (${file.id})`;
        })
        .join(", ");
    case "person":
      return person(value);
    case "people":
      return (Array.isArray(value) ? value : [value]).map(person).join(", ");
    default:
      return Array.isArray(value) ? value.join(", ") : String(value);
  }
};

/** Every record these rows show: themselves, and by title each one they link to. */
export const namedIn = (c: C, rows: ReadonlyArray<RawRow>) =>
  rows.flatMap((row) => [
    row.id,
    ...Object.entries(row.cells).flatMap(([name, value]) => {
      const type = typeOf(c, row.kind, name)?.t;
      return type === "link" || type === "links" ? [value].flat().map(String) : [];
    }),
  ]);

/** Every file these cells hold. */
const filesIn = (c: C, kind: string, cells: Readonly<Record<string, Raw>>) =>
  Object.entries(cells).flatMap(([name, value]) => {
    const type = typeOf(c, kind, name)?.t;
    return (type === "file" || type === "files") && value !== null
      ? [value].flat().map(String)
      : [];
  });

/** Rows as words, with ids beside anything a later command may need to name. */
export const shownRows = Effect.fn("SpaceRecords.shown")(function* (
  store: SpaceStore,
  orgId: AvalonOrgId,
  who: Who,
  c: C,
  rows: ReadonlyArray<RawRow>,
) {
  const anyone = rows.some((row) =>
    Object.entries(row.cells).some(([name, value]) => {
      const type = typeOf(c, row.kind, name)?.t;
      return (type === "person" || type === "people") && value !== null;
    }),
  );
  const titles = yield* store.titles(orgId, who, namedIn(c, rows));
  const home = yield* homeCurrency(orgId);
  const people = anyone ? yield* peopleLookup(orgId) : new Map<string, string>();
  const files = yield* store.files(
    orgId,
    rows.flatMap((row) => filesIn(c, row.kind, row.cells)),
  );
  return rows.map((row): ShownRow => {
    const fields: Record<string, string> = {};
    for (const [name, value] of Object.entries(row.cells))
      if (
        value !== null &&
        value !== "" &&
        name !== "stage" &&
        !Object.hasOwn(c.kinds[row.kind]!.facts, name)
      )
        fields[name] = formatCell(
          c,
          row.kind,
          row.currency,
          home,
          titles,
          people,
          files,
          name,
          value,
        );
    return {
      id: row.id,
      kind: row.kind,
      rev: row.rev,
      title: titles.get(row.id) || row.id,
      ...(row.stage === null ? {} : { stage: row.stage }),
      fields,
    };
  });
});

/** How many changes a history answer holds: the rest are counted, not dropped quietly. */
export const HISTORY_SHOWN = 25;

/** Formats a record's newest changes in plain words, newest first, strictly over viewer-readable fields. */
export const formatHistory = Effect.fn("SpaceRecords.history")(function* (
  store: SpaceStore,
  orgId: AvalonOrgId,
  who: Who,
  c: C,
  row: RawRow,
  changes: ReadonlyArray<Change>,
  others: ReadonlyArray<Who> = [],
) {
  const recent = [...changes].reverse().slice(0, HISTORY_SHOWN);
  const links: string[] = [];
  for (const change of recent)
    for (const side of [change.was, change.became])
      for (const [name, value] of Object.entries(side)) {
        const type = typeOf(c, row.kind, name)?.t;
        if ((type === "link" || type === "links") && value !== null)
          links.push(...[value].flat().map(String));
      }
  const titles = links.length ? yield* store.titles(orgId, who, links) : new Map<string, string>();
  const home = yield* homeCurrency(orgId);
  const people = yield* peopleLookup(orgId);
  const files = yield* filesNamedFor(
    orgId,
    [who, ...others],
    recent.flatMap(({ was, became }) => [
      ...filesIn(c, row.kind, was),
      ...filesIn(c, row.kind, became),
    ]),
  );
  return recent.map((change): HistoryEntry => {
    const names = [...new Set([...Object.keys(change.was), ...Object.keys(change.became)])];
    const changed: Record<string, { readonly was?: string; readonly became?: string }> = {};
    for (const name of names) {
      const cur = row.currencies?.[name] ?? row.currency;
      const show = (value: Raw | undefined) =>
        value === undefined || value === null || value === ""
          ? undefined
          : formatCell(c, row.kind, cur, home, titles, people, files, name, value);
      const was = show(change.was[name]);
      const became = show(change.became[name]);
      if (was !== undefined || became !== undefined)
        changed[name] = {
          ...(was === undefined ? {} : { was }),
          ...(became === undefined ? {} : { became }),
        };
    }
    return {
      seq: change.seq,
      at: DateTime.formatIso(DateTime.makeUnsafe(change.at)),
      by: people.get(change.by) ?? change.by,
      via: parseVia(change.via).kind === "own" ? "app" : change.via,
      op: change.op,
      changed,
    };
  });
});

/** Resolves a filter value for `space_find`, turning person names or "me" into ids. */
export const filterValuesOf = Effect.fn("SpaceRecords.filterValues")(function* (
  orgId: AvalonOrgId,
  who: Who,
  name: string,
  ty: T | undefined,
  raw: ReadonlyArray<string | number | boolean>,
  home: string,
) {
  if (ty?.t === "money") {
    if (ty.cur === "each") return yield* invalid("Filter by an amount in a single currency.");
    const amounts: Raw[] = [];
    for (const value of raw) {
      const read = parseAgentAmount(value, home, true);
      if ("error" in read) return yield* read.error;
      const { currency, minor } = read.money;
      if (ty.cur === "home" && currency !== home)
        return yield* invalid(`This amount is in ${home}, not ${currency}.`);
      amounts.push(ty.cur === "home" ? minor : { [currency]: minor });
    }
    return amounts;
  }
  if (ty?.t === "choice") {
    for (const one of raw)
      if (typeof one !== "string" || !ty.of.includes(one)) {
        const close = near(String(one), ty.of);
        return yield* invalid(
          `"${String(one)}" isn't one of ${name}'s choices.${
            close.length ? ` Did you mean ${close.slice(0, 3).join(", ")}?` : ""
          } Available: ${ty.of.join(", ")}.`,
        );
      }
  }
  if (ty?.t === "num" && raw.some((one) => typeof one !== "number" || !Number.isFinite(one)))
    return yield* invalid(`"${name}" needs a number.`);
  if (ty?.t === "bool" && raw.some((one) => typeof one !== "boolean"))
    return yield* invalid(`"${name}" needs true or false.`);
  if (ty?.t !== "person" && ty?.t !== "people")
    return raw.map((one) => (one === "me" ? who.id : one));
  return yield* Effect.forEach(raw, (one) => personId(orgId, who, String(one), true));
});

const hasMoney = (c: C, kind: string) =>
  Object.values(c.kinds[kind]?.fields ?? {}).some((field) => field.ty.t === "money");

const sameRaw = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Whether an id is of a kind that exists. `constructor:1` would find what every object carries. */
export const isIdHere = (c: C, id: string) => Object.hasOwn(c.kinds, kindOfId(id));

/** A record this same request adds, by "$name" or by the id a dry run gave it. */
type Made = {
  readonly currency: string | null;
  readonly fields: Readonly<Record<string, unknown>>;
};

/**
 * The currency a money field is kept in, following links through this batch or stored records.
 * Undefined when it hangs on a record this person can't open: nobody guesses what it is.
 */
export const currencyOf = Effect.fn("SpaceRecords.currency")(function* (
  store: SpaceStore,
  orgId: AvalonOrgId,
  who: Who,
  home: string,
  field: { readonly name: string; readonly cur: string },
  own: Made,
  made: ReadonlyMap<string, Made>,
  c: C,
  /** The record as it is now, when it isn't new. */
  before: RawRow | undefined,
) {
  if (field.cur === "home") return home;
  const links = field.cur.slice(1).split(".").filter(Boolean);
  const [first] = links;
  // Its link is as it was, perhaps one they may not see: the amount already there names its currency.
  if (before !== undefined && first !== undefined && own.fields[first] === before.cells[first]) {
    const kept = Object.keys(treeOf(before.cells[field.name]));
    if (kept.length === 1) return kept[0];
    if (!(first in before.cells)) return undefined;
  }
  let at = own;
  for (const link of links) {
    const target = at.fields[link];
    if (typeof target !== "string") return home;
    const next =
      made.get(target) ??
      (isIdHere(c, target) ? yield* store.record(orgId, who, target) : undefined);
    if (next === undefined) return undefined;
    at = "cells" in next ? { currency: next.currency, fields: next.cells } : next;
  }
  return at.currency ?? home;
});

/**
 * A model's command as the engine takes it: names become ids and amounts become minor units. A kind,
 * field, move or Space this person can't open answers as one that isn't there.
 */
export const commandsOf = Effect.fn("SpaceRecords.commands")(function* (
  store: SpaceStore,
  orgId: AvalonOrgId,
  who: Who,
  company: Company,
  asked: ReadonlyArray<Cmd>,
  /** The turn read words from outside, so what it was told may be theirs and not the asker's. */
  readOutside = false,
) {
  const { c } = company;
  const home = yield* homeCurrency(orgId);
  const out: Cmd[] = [];
  const made = new Map<string, Made & { readonly kind: string }>();
  const reasons: string[] = [];
  const rights = rightsOf(c, who);
  // The list every company has comes last, so an example names one of their own.
  const allKinds = Object.keys(c.kinds)
    .filter(rights.opens)
    .toSorted((a, b) => Number(a === PROMISES) - Number(b === PROMISES));

  for (const [step, command] of asked.entries()) {
    const at = `Command ${step + 1}: `;
    const fromMade =
      command.do !== "add" && command.id.startsWith("$") ? made.get(command.id) : undefined;
    let kind = command.do === "add" ? command.kind : fromMade?.kind;
    let existing: RawRow | undefined;
    let currency: string | null = fromMade?.currency ?? null;

    if (command.do !== "add" && kind === undefined) {
      const row = isIdHere(c, command.id) ? yield* store.record(orgId, who, command.id) : undefined;
      if (row === undefined) {
        const hint = allKinds[0]
          ? ` Find its id first: space_find({"kind": "${allKinds[0]}"}).`
          : " Find its id first with space_find.";
        return yield* invalid(`${at}there is no record "${command.id}" you can open.${hint}`);
      }
      existing = row;
      kind = row.kind;
      currency = row.currency;
    }
    const held = kind === undefined || !allKinds.includes(kind) ? undefined : c.kinds[kind];
    if (kind === undefined || held === undefined) {
      const close = kind ? near(kind, allKinds) : allKinds.slice(0, 6);
      const pick = close[0] ?? allKinds[0];
      return yield* invalid(
        `${at}there is no kind "${kind}" you can open. Available: ${allKinds.join(", ") || "none"}.${
          pick ? ` Try {"do": "add", "kind": "${pick}", "with": {...}}.` : ""
        }`,
      );
    }
    const moves = Object.keys(held.d.moves ?? {}).filter((move) => rights.may(kind, move));
    const paused = isPausedFor(company, who, kind);
    if (paused !== undefined)
      return yield* invalid(
        `${paused} is paused. Nothing in it changes until an owner resumes it with space_manage_ask({"space": "${held.space}", "change": "resume"}).`,
      );
    if (command.do === "move") {
      if (!moves.includes(command.by)) {
        const close = near(command.by, moves);
        const pick = close[0] ?? moves[0];
        return yield* invalid(
          `${at}${kind} has no move "${command.by}" you can make. Available: ${moves.join(", ") || "none"}.${
            pick ? ` Try {"do": "move", "id": "${command.id}", "by": "${pick}"}.` : ""
          }`,
        );
      }
    }

    const rawWith = "with" in command ? (command.with ?? {}) : {};
    const given: Record<string, unknown> = {};
    const own = rawWith.currency;
    if (typeof own === "string") currency = own;
    const baseFields: Record<string, unknown> = {
      ...existing?.cells,
      ...fromMade?.fields,
      ...rawWith,
    };

    for (const [name, value] of Object.entries(rawWith)) {
      const here = Object.hasOwn(held.fields, name) || Object.hasOwn(held.values, name);
      const open = here && rights.reads(kind, name);
      const field = open ? held.fields[name] : undefined;
      if (field === undefined && name !== "currency") {
        const names = Object.values(held.fields)
          .filter((one) => one.d.type !== "serial" && !one.d.auto && rights.reads(kind, one.name))
          .map((one) => one.name);
        if (open)
          return yield* invalid(
            `${at}"${name}" is worked out by a formula, so omit it from \`with\`. Editable fields on ${kind}: ${names.join(", ")}.`,
          );
        const close = near(name, names);
        return yield* invalid(
          `${at}${kind} has no field "${name}".${
            close.length ? ` Did you mean ${close.slice(0, 3).join(", ")}?` : ""
          } Fields on ${kind}: ${names.join(", ")}.`,
        );
      }
      if (field?.ty.t === "money" && value !== null) {
        const unit = yield* currencyOf(
          store,
          orgId,
          who,
          home,
          { name, cur: field.ty.cur },
          { currency, fields: baseFields },
          made,
          c,
          existing,
        );
        if (unit === undefined)
          return yield* invalid(
            `${at}${name} takes its currency from a record you can't open, so its amount can't be read.`,
          );
        const read = parseAgentAmount(value, unit, field.d.signed === true);
        if ("error" in read) return yield* invalid(`${at}${read.error.message}`);
        if (read.money.currency !== unit) {
          const major = (read.money.minor / 10 ** (DECIMALS[read.money.currency] ?? 2)).toString();
          const curHint =
            field.ty.cur === "@" && command.do === "add" && rawWith.currency === undefined
              ? ` Include "currency": "${read.money.currency}" in \`with\`, or send ${unit} such as "${major}".`
              : ` Send a plain number or ${unit}, such as "${major}".`;
          return yield* invalid(
            `${at}${name} is in ${unit} here, not ${read.money.currency}.${curHint}`,
          );
        }
        given[name] = read.money.minor;
      } else if (field?.ty.t === "person" && typeof value === "string")
        given[name] = yield* personId(orgId, who, value, field.d.agents);
      else if (field?.ty.t === "people" && Array.isArray(value))
        given[name] = yield* Effect.forEach(value, (one) =>
          personId(orgId, who, String(one), field.d.agents),
        );
      else given[name] = value;
    }

    if (command.do === "add" && command.as !== undefined)
      made.set(`$${command.as}`, { kind, currency, fields: given });

    const many = manyOf(c.def, kind);

    // 1. Posted money kinds always wait for a person's own tap (add or reverse).
    if (held.d.posted && hasMoney(c, kind)) {
      const verb = command.do === "reverse" ? "Reversing" : "Adding";
      reasons.push(`${verb} ${many} waits for a person's tap: once saved, it is never edited.`);
    }

    // Taking a record away is a person's to do.
    else if (command.do === "reverse" && !held.d.posted)
      reasons.push(`Removing ${many} waits for a person's tap.`);

    // Words from outside never change or close what is owed by themselves.
    if (readOutside && kind === PROMISES && existing !== undefined && command.do !== "reverse")
      reasons.push(
        `Changing ${many} waits for a person's tap, as this turn read text from outside.`,
      );

    // 2. Moves marked tap: true or assigning a serial number wait for a tap.
    if (command.do === "move") {
      const numbered = Object.values(held.fields).some(
        (field) => field.d.type === "serial" && field.d.at === command.by,
      );
      if (held.d.moves?.[command.by]?.tap || numbered)
        reasons.push(`“${moveWord(c.def, kind, command.by)}” on ${many} waits for a person's tap.`);
    }

    // 3. E16: any field marked tap: true written or changed by an agent waits for a tap.
    for (const [name, value] of Object.entries(given)) {
      const field = held.fields[name];
      const lured = readOutside && field?.d.as !== undefined && SAYS_WHERE_TO.has(field.d.as);
      if (!field?.d.tap && !lured) continue;
      const before = existing?.cells[name] ?? null;
      if (command.do === "add" ? value === null || value === undefined : sameRaw(before, value))
        continue;
      reasons.push(
        `Setting ${fieldWord(c.def, kind, name)} on ${many} waits for a person's tap${lured && !field.d.tap ? ", as this turn read text from outside" : ""}.`,
      );
    }

    out.push(
      "with" in command && command.with !== undefined
        ? ({ ...command, with: given } as Cmd)
        : command,
    );
  }

  /** Why these wait for a person's own tap. None when they may run now. */
  return { commands: out, tap: [...new Set(reasons)] };
});

const personId = Effect.fn("SpaceRecords.person")(function* (
  orgId: AvalonOrgId,
  who: Who,
  typed: string,
  /** The field takes an agent too, by the name people call it. */
  agents = false,
) {
  if (typed === "me") return who.id;
  const sql = yield* SqlClient.SqlClient;
  const [direct] = yield* sql<{ id: string }>`
    SELECT person_id AS id FROM avalon_people WHERE org_id = ${orgId} AND person_id = ${typed}
    UNION ALL SELECT agent_id AS id FROM avalon_agents WHERE org_id = ${orgId} AND agent_id = ${typed}
    LIMIT 1`;
  if (direct !== undefined) return direct.id;
  if (agents) {
    const resolved = yield* personOrAgentNamed(orgId, typed);
    return resolved._tag === "agent" ? resolved.agentId : resolved.personId;
  }
  const found = yield* personNamed(orgId, typed);
  return found._tag === "found" ? found.item.id : yield* invalid(personMiss(typed, found));
});

export const figureText = (c: C, name: string, value: Raw, home: string): string => {
  const type = c.figures[name]?.node.ty;
  if (value === null) return "Not filled in";
  if (type?.t === "money") return formatMoneyValue(type, value, null, home);
  return String(value);
};
