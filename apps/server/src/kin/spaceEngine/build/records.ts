import { formatKinMoney, KinChatError, type KinOrgId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { personMiss, personNamed } from "../../people/personNamed.ts";
import { homeCurrency } from "../../work/companyProfile.ts";
import { parseAmount } from "../../work/money.ts";
import { DECIMALS } from "../engine.ts";
import type { C, T } from "../lang.ts";
import { near } from "../parse.ts";
import { isPausedFor } from "../service/pageBuilder.ts";
import type { Change, Cmd, Company, Raw, RawRow, SpaceStore, Who } from "../types.ts";
import { treeOf } from "./body.ts";
import { fieldWord, manyOf, moveWord, oneOf, typeOf } from "./words.ts";

const invalid = (message: string) => new KinChatError({ reason: "invalid_state", message });

const amounts = (value: Raw, currency: string): string =>
  typeof value === "number"
    ? formatKinMoney(value, currency)
    : Object.entries(treeOf(value))
        .map(([code, minor]) => formatKinMoney(Number(minor), code))
        .join(" + ");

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

export type TapPrompt = {
  readonly question: string;
  readonly detail: string;
  readonly yes: string;
  readonly reasons: ReadonlyArray<string>;
};

const peopleLookup = Effect.fn("SpaceRecords.peopleLookup")(function* (orgId: KinOrgId) {
  const sql = yield* SqlClient.SqlClient;
  return new Map(
    (yield* sql<{ id: string; name: string }>`
      SELECT person_id AS id, display_name AS name FROM kin_people WHERE org_id = ${orgId}
      UNION ALL SELECT agent_id AS id, display_name AS name FROM kin_agents WHERE org_id = ${orgId}`).map(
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
  name: string,
  value: Raw,
): string => {
  if (name === "stage") return String(value).replace(/_/g, " ");
  const type = typeOf(c, kind, name);
  const person = (id: unknown) => people.get(String(id)) ?? String(id);
  switch (type?.t) {
    case "money":
      return amounts(value, type.cur === "home" ? home : (currency ?? home));
    case "link":
    case "links":
      return [value]
        .flat()
        .map((id) => {
          const title = titles.get(String(id));
          return title === undefined ? "one you can't open" : `${title} (${String(id)})`;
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

/** Rows as words, with ids beside anything a later command may need to name. */
export const shownRows = Effect.fn("SpaceRecords.shown")(function* (
  store: SpaceStore,
  orgId: KinOrgId,
  who: Who,
  c: C,
  rows: ReadonlyArray<RawRow>,
) {
  const links: string[] = rows.map((row) => row.id);
  let anyone = false;
  for (const row of rows)
    for (const [name, value] of Object.entries(row.cells)) {
      const type = typeOf(c, row.kind, name)?.t;
      if (type === "link" || type === "links") links.push(...[value].flat().map(String));
      if ((type === "person" || type === "people") && value !== null) anyone = true;
    }
  const titles = yield* store.titles(orgId, who, links);
  const home = yield* homeCurrency(orgId);
  const people = anyone ? yield* peopleLookup(orgId) : new Map<string, string>();
  return rows.map((row): ShownRow => {
    const fields: Record<string, string> = {};
    for (const [name, value] of Object.entries(row.cells))
      if (value !== null && value !== "" && name !== "stage")
        fields[name] = formatCell(c, row.kind, row.currency, home, titles, people, name, value);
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

/** Formats a record's change log in plain words, newest first, strictly over viewer-readable fields. */
export const formatHistory = Effect.fn("SpaceRecords.history")(function* (
  store: SpaceStore,
  orgId: KinOrgId,
  who: Who,
  c: C,
  row: RawRow,
  changes: ReadonlyArray<Change>,
) {
  const recent = [...changes].reverse().slice(0, 25);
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
  return recent.map((change): HistoryEntry => {
    const names = [...new Set([...Object.keys(change.was), ...Object.keys(change.became)])];
    const changed: Record<string, { readonly was?: string; readonly became?: string }> = {};
    for (const name of names) {
      const prev = change.was[name];
      const next = change.became[name];
      const was =
        prev === undefined || prev === null || prev === ""
          ? undefined
          : formatCell(c, row.kind, row.currency, home, titles, people, name, prev);
      const became =
        next === undefined || next === null || next === ""
          ? undefined
          : formatCell(c, row.kind, row.currency, home, titles, people, name, next);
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
      via: change.via,
      op: change.op,
      changed,
    };
  });
});

/** Resolves a filter value for `space_find`, turning person names or "me" into ids. */
export const filterValuesOf = Effect.fn("SpaceRecords.filterValues")(function* (
  orgId: KinOrgId,
  who: Who,
  ty: T | undefined,
  raw: ReadonlyArray<string | number | boolean>,
) {
  if (ty?.t !== "person" && ty?.t !== "people")
    return raw.map((one) => (one === "me" ? who.id : one));
  const people = yield* peopleLookup(orgId);
  return yield* Effect.forEach(raw, (one) =>
    Effect.gen(function* () {
      const text = String(one);
      if (text === "me") return who.id;
      if (people.has(text)) return text;
      const found = yield* personNamed(orgId, text);
      return found._tag === "found" ? found.item.id : yield* invalid(personMiss(text, found));
    }),
  );
});

const hasMoney = (c: C, kind: string) =>
  Object.values(c.kinds[kind]?.fields ?? {}).some((field) => field.ty.t === "money");

const sameRaw = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

type MadeMeta = {
  readonly kind: string;
  readonly currency: string | null;
  readonly fields: Readonly<Record<string, unknown>>;
};

/** Resolves the currency a money field uses, following links through this batch or stored records. */
const currencyOf = Effect.fn("SpaceRecords.currency")(function* (
  store: SpaceStore,
  orgId: KinOrgId,
  who: Who,
  home: string,
  curPath: string,
  ownCurrency: string | null,
  ownFields: Readonly<Record<string, unknown>>,
  made: ReadonlyMap<string, MadeMeta>,
) {
  if (curPath === "home") return home;
  if (curPath === "@") return ownCurrency ?? home;
  const hops = curPath.slice(1).split(".").filter(Boolean);
  let fields: Readonly<Record<string, unknown>> = ownFields;
  let cur: string | null = ownCurrency;
  for (const link of hops) {
    const target = fields[link];
    if (typeof target !== "string") return home;
    if (target.startsWith("$")) {
      const ref = made.get(target.slice(1));
      if (ref === undefined) return home;
      fields = ref.fields;
      cur = ref.currency;
    } else {
      const row = yield* store.record(orgId, who, target);
      if (row === undefined) return home;
      fields = row.cells;
      cur = row.currency;
    }
  }
  return cur ?? home;
});

/** A model's command as the engine takes it: names become ids and amounts become minor units. */
export const commandsOf = Effect.fn("SpaceRecords.commands")(function* (
  store: SpaceStore,
  orgId: KinOrgId,
  who: Who,
  company: Company,
  asked: ReadonlyArray<Cmd>,
) {
  const { c } = company;
  const home = yield* homeCurrency(orgId);
  const out: Cmd[] = [];
  const made = new Map<string, MadeMeta>();
  const reasons: string[] = [];
  const detailLines: string[] = [];
  let question: string | undefined;
  let yes = "Save";
  const allKinds = Object.keys(c.kinds);

  for (const [step, command] of asked.entries()) {
    const at = `Command ${step + 1}: `;
    const fromMade =
      command.do !== "add" && command.id.startsWith("$")
        ? made.get(command.id.slice(1))
        : undefined;
    let kind = command.do === "add" ? command.kind : fromMade?.kind;
    let existing: RawRow | undefined;
    let currency: string | null = fromMade?.currency ?? null;

    if (command.do !== "add" && kind === undefined) {
      const row = yield* store.record(orgId, who, command.id);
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
    const held = kind === undefined ? undefined : c.kinds[kind];
    if (kind === undefined || held === undefined) {
      const close = kind ? near(kind, allKinds) : allKinds.slice(0, 6);
      const pick = close[0] ?? allKinds[0];
      return yield* invalid(
        `${at}there is no kind "${kind}". Available: ${allKinds.join(", ") || "none"}.${
          pick ? ` Try {"do": "add", "kind": "${pick}", "with": {...}}.` : ""
        }`,
      );
    }
    const paused = isPausedFor(company, kind);
    if (paused !== undefined)
      return yield* invalid(
        `${paused} is paused. Nothing in it changes until an owner resumes it with space_manage_ask({"space": "${held.space}", "change": "resume"}).`,
      );
    if (command.do === "reverse" && !held.d.posted) {
      const moves = Object.keys(held.d.moves ?? {});
      const alt = moves.length
        ? `{"do": "move", "id": "${command.id}", "by": "${moves[0]}"}`
        : `{"do": "edit", "id": "${command.id}", "with": {...}}`;
      return yield* invalid(
        `${at}${kind} is not a posted kind, so it can't be reversed. Use edit or a move instead: ${alt}.`,
      );
    }
    if (command.do === "move") {
      const moves = Object.keys(held.d.moves ?? {});
      if (!held.d.moves?.[command.by]) {
        const close = near(command.by, moves);
        const pick = close[0] ?? moves[0];
        return yield* invalid(
          `${at}${kind} has no move "${command.by}". Available: ${moves.join(", ") || "none"}.${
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
      const field = held.fields[name];
      if (field === undefined && name !== "currency") {
        const names = Object.values(held.fields)
          .filter((one) => one.d.type !== "serial" && !one.d.auto)
          .map((one) => one.name);
        if (held.values[name] !== undefined)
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
          field.ty.cur,
          currency,
          baseFields,
          made,
        );
        const read = parseAmount(String(value), unit, field.d.signed === true);
        if ("error" in read) return yield* read.error;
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
        given[name] = yield* personId(orgId, who, value);
      else if (field?.ty.t === "people" && Array.isArray(value))
        given[name] = yield* Effect.forEach(value, (one) => personId(orgId, who, String(one)));
      else given[name] = value;
    }

    if (command.do === "add" && command.as !== undefined)
      made.set(command.as, { kind, currency, fields: given });

    const many = manyOf(c.def, kind);
    const one = oneOf(c.def, kind);
    const title =
      (held.d.title && typeof given[held.d.title] === "string"
        ? String(given[held.d.title])
        : undefined) ??
      (existing && held.d.title && typeof existing.cells[held.d.title] === "string"
        ? String(existing.cells[held.d.title])
        : undefined) ??
      one;

    // 1. Posted money kinds always wait for a person's own tap (add or reverse).
    if (held.d.posted && hasMoney(c, kind)) {
      const verb = command.do === "reverse" ? "Reversing" : "Adding";
      reasons.push(`${verb} ${many} waits for a person's tap: once saved, it is never edited.`);
      question ??=
        command.do === "reverse" ? `Reverse ${one} (${title})?` : `Record ${one} (${title})?`;
      yes = command.do === "reverse" ? "Reverse" : "Record";
      for (const [name, value] of Object.entries(given)) {
        const field = held.fields[name];
        if (field === undefined || value === null) continue;
        const text =
          field.ty.t === "money"
            ? formatKinMoney(
                Number(value),
                yield* currencyOf(
                  store,
                  orgId,
                  who,
                  home,
                  field.ty.cur,
                  currency,
                  baseFields,
                  made,
                ),
              )
            : Array.isArray(value)
              ? value.join(", ")
              : String(value);
        detailLines.push(`${fieldWord(c.def, kind, name)}: ${text}`);
      }
      if (command.do === "reverse") detailLines.push(`Reverse ${one}: ${title}`);
    }

    // 2. Moves marked tap: true or assigning a serial number wait for a tap.
    if (command.do === "move") {
      const move = held.d.moves?.[command.by];
      const numbered = Object.values(held.fields).some(
        (field) => field.d.type === "serial" && field.d.at === command.by,
      );
      if (move !== undefined && (move.tap || numbered)) {
        const label = moveWord(c.def, kind, command.by);
        reasons.push(`“${label}” on ${many} waits for a person's tap.`);
        question ??= `${label} ${title}?`;
        yes = label;
        detailLines.push(`${label}: ${title}`);
      }
    }

    // 3. E16: any field marked tap: true written or changed by an agent waits for a tap.
    for (const [name, value] of Object.entries(given)) {
      const field = held.fields[name];
      if (!field?.d.tap) continue;
      const before = existing?.cells[name] ?? null;
      if (command.do === "add" ? value === null || value === undefined : sameRaw(before, value))
        continue;
      const label = fieldWord(c.def, kind, name);
      const formatted =
        value === null
          ? "blank"
          : field.ty.t === "money"
            ? formatKinMoney(
                Number(value),
                yield* currencyOf(
                  store,
                  orgId,
                  who,
                  home,
                  field.ty.cur,
                  currency,
                  baseFields,
                  made,
                ),
              )
            : Array.isArray(value)
              ? value.join(", ")
              : String(value);
      reasons.push(`Setting ${label} on ${many} waits for a person's tap.`);
      question ??= command.do === "add" ? `Add ${one} ${title}?` : `Save changes to ${title}?`;
      detailLines.push(`${label}: ${formatted}`);
    }

    out.push(
      "with" in command && command.with !== undefined
        ? ({ ...command, with: given } as Cmd)
        : command,
    );
  }

  const uniqueReasons = [...new Set(reasons)];
  const tap: TapPrompt | undefined = uniqueReasons.length
    ? {
        question: question ?? "Save this change?",
        detail: [...new Set(detailLines)].slice(0, 8).join("\n") || uniqueReasons.join("\n"),
        yes,
        reasons: uniqueReasons,
      }
    : undefined;
  return { commands: out, ...(tap === undefined ? {} : { tap }) };
});

const personId = Effect.fn("SpaceRecords.person")(function* (
  orgId: KinOrgId,
  who: Who,
  typed: string,
) {
  if (typed === "me") return who.id;
  const found = yield* personNamed(orgId, typed);
  return found._tag === "found" ? found.item.id : yield* invalid(personMiss(typed, found));
});

export const figureText = (c: C, name: string, value: Raw, home: string): string => {
  const type = c.figures[name]?.node.ty;
  if (value === null) return "Not filled in";
  if (type?.t === "money") return amounts(value, home) || formatKinMoney(0, home);
  return String(value);
};
