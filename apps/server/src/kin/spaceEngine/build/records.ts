import { formatKinMoney, KinChatError, type KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { personMiss, personNamed } from "../../people/personNamed.ts";
import { homeCurrency } from "../../work/companyProfile.ts";
import { parseAmount } from "../../work/money.ts";
import type { C } from "../lang.ts";
import { isPausedFor } from "../service/pageBuilder.ts";
import type { Cmd, Company, Raw, RawRow, SpaceStore, Who } from "../types.ts";
import { treeOf } from "./body.ts";
import { manyOf, moveWord, typeOf } from "./words.ts";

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
  const sql = yield* SqlClient.SqlClient;
  const people = new Map(
    anyone
      ? (yield* sql<{ id: string; name: string }>`
          SELECT person_id AS id, display_name AS name FROM kin_people WHERE org_id = ${orgId}
          UNION ALL SELECT agent_id AS id, display_name AS name FROM kin_agents WHERE org_id = ${orgId}`).map(
          (one) => [one.id, one.name] as const,
        )
      : [],
  );
  const words = (row: RawRow, name: string, value: Raw): string => {
    const type = typeOf(c, row.kind, name);
    const person = (id: unknown) => people.get(String(id)) ?? String(id);
    switch (type?.t) {
      case "money":
        return amounts(value, type.cur === "home" ? home : (row.currency ?? home));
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
  return rows.map((row): ShownRow => {
    const fields: Record<string, string> = {};
    for (const [name, value] of Object.entries(row.cells))
      if (value !== null && value !== "" && name !== "stage")
        fields[name] = words(row, name, value);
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

/** Something only a person's own tap may do, in words that say where. */
const needsTap = (c: C, kind: string, act: string): string | undefined => {
  const held = c.kinds[kind];
  if (held === undefined) return undefined;
  const many = manyOf(c.def, kind);
  if (held.d.posted)
    return `${act === "reverse" ? "Reversing" : "Adding"} ${many} is a person's own tap: once saved, it is never edited. Tell them what to enter and to open the Space.`;
  const move = held.d.moves?.[act];
  const numbered = Object.values(held.fields).some(
    (field) => field.d.type === "serial" && field.d.at === act,
  );
  return move !== undefined && (move.tap || numbered)
    ? `“${moveWord(c.def, kind, act)}” on ${many} needs a person's own tap. Ask them to open the record and do it.`
    : undefined;
};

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
  const made = new Map<string, string>();
  const taps: string[] = [];
  for (const [step, command] of asked.entries()) {
    const at = `Command ${step + 1}: `;
    let kind = command.do === "add" ? command.kind : made.get(command.id.replace(/^\$/, ""));
    let currency: string | null = null;
    if (command.do !== "add" && kind === undefined) {
      const row = yield* store.record(orgId, who, command.id);
      if (row === undefined)
        return yield* invalid(
          `${at}there is no record ${command.id} here. Find its id with space_find.`,
        );
      kind = row.kind;
      currency = row.currency;
    }
    const held = kind === undefined ? undefined : c.kinds[kind];
    if (kind === undefined || held === undefined)
      return yield* invalid(
        `${at}there is no kind "${kind}". There are ${Object.keys(c.kinds).join(", ")}.`,
      );
    const paused = isPausedFor(company, kind);
    if (paused !== undefined)
      return yield* invalid(
        `${paused} is paused. Nothing in it changes until an owner turns it back on.`,
      );
    if (command.do === "add" && command.as !== undefined) made.set(command.as, kind);
    const tap = needsTap(c, kind, command.do === "move" ? command.by : command.do);
    if (tap !== undefined) taps.push(tap);
    const given: Record<string, unknown> = {};
    const own = "with" in command ? command.with?.currency : undefined;
    if (typeof own === "string") currency = own;
    for (const [name, value] of Object.entries("with" in command ? (command.with ?? {}) : {})) {
      const field = held.fields[name];
      if (field === undefined && name !== "currency") {
        const names = Object.values(held.fields)
          .filter((one) => one.d.type !== "serial")
          .map((one) => one.name);
        return yield* invalid(
          held.values[name] === undefined
            ? `${at}${kind} has no "${name}". It has ${names.join(", ")}.`
            : `${at}"${name}" is worked out, so nobody types it.`,
        );
      }
      if (field?.ty.t === "money" && value !== null) {
        const unit = field.ty.cur === "home" ? home : (currency ?? home);
        const read = parseAmount(String(value), unit, field.d.signed === true);
        if ("error" in read) return yield* read.error;
        if (read.money.currency !== unit)
          return yield* invalid(`${at}${name} is in ${unit} here, not ${read.money.currency}.`);
        given[name] = read.money.minor;
      } else if (field?.ty.t === "person" && typeof value === "string")
        given[name] = yield* personId(orgId, who, value);
      else if (field?.ty.t === "people" && Array.isArray(value))
        given[name] = yield* Effect.forEach(value, (one) => personId(orgId, who, String(one)));
      else given[name] = value;
    }
    out.push(
      "with" in command && command.with !== undefined
        ? ({ ...command, with: given } as Cmd)
        : command,
    );
  }
  return { commands: out, taps: [...new Set(taps)] };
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
