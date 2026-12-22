import {
  formatKinMoney,
  type KinAskBlock,
  KinChatError,
  type KinChoiceOutcome,
  type KinOrgId,
  type KinPersonId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { KinServer } from "../../KinServer.ts";
import { ownerLevel } from "../../people/KinAccess.ts";
import { personMiss, personNamed } from "../../people/personNamed.ts";
import { shortHash } from "../../shortHash.ts";
import { capText } from "../../text.ts";
import { SpaceActCmd, type CardDraw, type SpaceActPlan } from "../../widgets/cardPlans.ts";
import { homeCurrency } from "../../work/companyProfile.ts";
import { parseAmount } from "../../work/money.ts";
import { kindOfId, topKind } from "../engine.ts";
import type { C, CKind, FieldDef, T } from "../lang.ts";
import { outlinesFor } from "../service/compose.ts";
import { isPausedFor } from "../service/pageBuilder.ts";
import { rightsOf } from "../service/rights.ts";
import { SpaceRecords } from "../service/SpaceRecords.ts";
import { kindWords, labelOf as wordLabel, optionLabel, readable } from "../service/words.ts";
import { maySet } from "../sight.ts";
import type { Cmd, Company, Raw, RawRow, SpaceStore, Who } from "../types.ts";
import { treeOf } from "./body.ts";
import { SpaceBuildHost } from "./build.ts";
import { capital, listed, moveWord, oneOf, typeOf } from "./words.ts";

const invalid = (message: string) => new KinChatError({ reason: "invalid_state", message });
const notAllowed = (message: string) => new KinChatError({ reason: "not_allowed", message });
const unavailable = new KinChatError({
  reason: "unavailable",
  message: "Spaces are unavailable right now.",
});

const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/** Input accepted by `space.act` preparation: normalized commands, or agent-typed strings with `parse: true`. */
export const SpaceActInput = Schema.Struct({
  commands: Schema.Array(SpaceActCmd).check(Schema.isMinLength(1), Schema.isMaxLength(50)),
  parse: Schema.optionalKey(Schema.Boolean),
});
export type SpaceActInput = typeof SpaceActInput.Type;

export type PreparedActCard = {
  readonly plan: SpaceActPlan;
  readonly question: string;
  readonly detail: string;
  readonly button: string;
  readonly line: string;
  readonly show: ReadonlyArray<KinAskBlock>;
};

export type ActStaleCheck =
  | { readonly ok: true }
  | { readonly ok: false; readonly why: string; readonly text: string };

/** History `via` value recording the agent that proposed the tapped act card. */
export const actCardVia = (agentId: string, agentName: string) =>
  `card:${agentId}:${agentName.trim() || agentId}`;

/** Deterministic request id for a card tap so tapping twice acts once. */
export const actCardRequestId = (widgetId: string, commands: ReadonlyArray<SpaceActCmd>) =>
  `space-act:${widgetId}:${shortHash(toJson(commands), 16)}`;

/** Resolves the live `SpaceStore` from context (`SpaceRecords`, `SpaceBuildHost`, or `KinServer`). */
export const resolveSpaceStore = Effect.gen(function* () {
  const direct = yield* Effect.serviceOption(SpaceRecords);
  if (Option.isSome(direct)) return direct.value;
  const build = yield* Effect.serviceOption(SpaceBuildHost);
  if (Option.isSome(build) && build.value !== undefined) return build.value.store;
  const kin = yield* Effect.serviceOption(KinServer);
  const services = Option.flatMap(kin, (one) => one.services);
  if (Option.isSome(services)) {
    const fromRecords = Context.getOption(services.value, SpaceRecords);
    if (Option.isSome(fromRecords)) return fromRecords.value;
    const fromBuild = Context.get(services.value, SpaceBuildHost);
    if (fromBuild !== undefined) return fromBuild.store;
  }
  return yield* unavailable;
});

/** Reasons why one or more commands must wait for a person's tap rather than running unattended. */
export const tapReasonsFor = (
  c: C,
  commands: ReadonlyArray<Cmd>,
  tapFields?: ReadonlyMap<string, ReadonlySet<string>>,
): ReadonlyArray<{
  readonly step: number;
  readonly kind: string;
  readonly reason: "posted" | "tap_move" | "serial_move" | "tap_field";
  readonly field?: string;
}> => {
  const made = new Map<string, string>();
  const out: Array<{
    readonly step: number;
    readonly kind: string;
    readonly reason: "posted" | "tap_move" | "serial_move" | "tap_field";
    readonly field?: string;
  }> = [];
  for (const [step, cmd] of commands.entries()) {
    const kind =
      cmd.do === "add"
        ? cmd.kind
        : cmd.id.startsWith("$")
          ? made.get(cmd.id.slice(1))
          : kindOfId(cmd.id);
    if (kind === undefined) continue;
    if (cmd.do === "add" && cmd.as !== undefined) made.set(cmd.as, kind);
    const held = c.kinds[kind];
    if (held === undefined) continue;
    if (held.d.posted) {
      out.push({ step, kind, reason: "posted" });
      continue;
    }
    if (cmd.do === "move") {
      const move = held.d.moves?.[cmd.by];
      if (move?.tap) out.push({ step, kind, reason: "tap_move" });
      else if (
        Object.values(held.fields).some(
          (field) => field.d.type === "serial" && field.d.at === cmd.by,
        )
      )
        out.push({ step, kind, reason: "serial_move" });
    }
    const given = "with" in cmd ? (cmd.with ?? {}) : {};
    const extra = tapFields?.get(kind);
    for (const name of Object.keys(given)) {
      const def = held.fields[name]?.d as (FieldDef & { readonly tap?: boolean }) | undefined;
      if (def?.tap === true || extra?.has(name))
        out.push({ step, kind, reason: "tap_field", field: name });
    }
  }
  return out;
};

const personIdOf = Effect.fn("SpaceActCard.personId")(function* (
  orgId: KinOrgId,
  who: Who,
  typed: string,
) {
  if (typed === "me") return who.id;
  const sql = yield* SqlClient.SqlClient;
  const [direct] = yield* sql<{ id: string }>`
    SELECT person_id AS id FROM kin_people WHERE org_id = ${orgId} AND person_id = ${typed}
    UNION ALL SELECT agent_id AS id FROM kin_agents WHERE org_id = ${orgId} AND agent_id = ${typed}
    LIMIT 1`;
  if (direct !== undefined) return direct.id;
  const found = yield* personNamed(orgId, typed);
  return found._tag === "found" ? found.item.id : yield* invalid(personMiss(typed, found));
});

const agentDisplayName = Effect.fn("SpaceActCard.agentName")(function* (
  orgId: KinOrgId,
  agentId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ name: string }>`
    SELECT COALESCE(l.name, a.display_name) AS name
    FROM kin_agents a
    LEFT JOIN kin_leads l ON l.org_id = a.org_id AND l.agent_id = a.agent_id
    WHERE a.org_id = ${orgId} AND a.agent_id = ${agentId}
    LIMIT 1`;
  return row?.name ?? agentId;
});

const linkCurrency = (
  cur: string,
  ownCurrency: string | null,
  values: Readonly<Record<string, unknown>>,
  rows: ReadonlyMap<string, RawRow>,
  addedCurrencies: ReadonlyMap<string, string>,
  home: string,
): string => {
  if (cur === "home") return home;
  if (cur === "@") return ownCurrency ?? home;
  if (cur.startsWith("@")) {
    const path = cur.slice(1).split(".");
    let currentValues: Readonly<Record<string, unknown>> = values;
    let resolved: string | null = null;
    for (const seg of path) {
      const target = currentValues[seg];
      if (typeof target !== "string") return ownCurrency ?? home;
      if (target.startsWith("$")) {
        resolved = addedCurrencies.get(target.slice(1)) ?? null;
        break;
      }
      const linked = rows.get(target);
      if (linked === undefined) return ownCurrency ?? home;
      resolved = linked.currency;
      currentValues = linked.cells;
    }
    if (resolved !== null) return resolved;
  }
  return ownCurrency ?? home;
};

/** Normalizes input commands against the company's live definition, resolving names/amounts when `parse` is set. */
const normalizeCommands = Effect.fn("SpaceActCard.normalize")(function* (
  store: SpaceStore,
  orgId: KinOrgId,
  who: Who,
  company: Company,
  asked: ReadonlyArray<SpaceActCmd>,
  parse: boolean,
) {
  const { c } = company;
  const home = yield* homeCurrency(orgId);
  const out: Array<SpaceActCmd> = [];
  const made = new Map<string, string>();
  const addedCurrencies = new Map<string, string>();
  const rows = new Map<string, RawRow>();
  for (const [step, cmd] of asked.entries()) {
    const at = `Command ${step + 1}: `;
    let kind = cmd.do === "add" ? cmd.kind : made.get(cmd.id.replace(/^\$/, ""));
    let currency: string | null = null;
    if (cmd.do !== "add" && kind === undefined) {
      const existing = rows.get(cmd.id) ?? (yield* store.record(orgId, who, cmd.id));
      if (existing === undefined)
        return yield* invalid(`${at}there is no record ${cmd.id} you can open.`);
      rows.set(cmd.id, existing);
      kind = existing.kind;
      currency = existing.currency;
    }
    const held = kind === undefined ? undefined : c.kinds[kind];
    if (kind === undefined || held === undefined)
      return yield* invalid(
        `${at}there is no kind "${kind ?? ""}". There are ${Object.keys(c.kinds).join(", ") || "none"}.`,
      );
    const paused = isPausedFor(company, kind);
    if (paused !== undefined)
      return yield* invalid(
        `${paused} is paused. Nothing in it changes until an owner turns it back on.`,
      );
    if (cmd.do === "add" && cmd.as !== undefined) {
      made.set(cmd.as, kind);
      const ownCur = typeof cmd.with.currency === "string" ? cmd.with.currency : null;
      addedCurrencies.set(
        cmd.as,
        linkCurrency(held.cur, ownCur, cmd.with, rows, addedCurrencies, home),
      );
    }
    if (!parse || !("with" in cmd) || cmd.with === undefined) {
      out.push(cmd);
      continue;
    }
    const given: Record<string, string | number | boolean | ReadonlyArray<string> | null> = {};
    const own = cmd.with.currency;
    if (typeof own === "string") currency = own;
    // Load any linked records referenced in `with` so `@link` currencies resolve accurately.
    for (const [name, value] of Object.entries(cmd.with)) {
      const ty = held.fields[name]?.ty;
      if (
        ty?.t === "link" &&
        typeof value === "string" &&
        !value.startsWith("$") &&
        !rows.has(value)
      ) {
        const linked = yield* store.record(orgId, who, value);
        if (linked !== undefined) rows.set(value, linked);
      }
    }
    const baseValues =
      cmd.do !== "add" && !cmd.id.startsWith("$")
        ? { ...rows.get(cmd.id)?.cells, ...cmd.with }
        : cmd.with;
    for (const [name, value] of Object.entries(cmd.with)) {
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
      if (field?.ty.t === "money" && value !== null && typeof value === "string") {
        const unit = linkCurrency(field.ty.cur, currency, baseValues, rows, addedCurrencies, home);
        const read = parseAmount(value, unit, field.d.signed === true);
        if ("error" in read) return yield* read.error;
        if (read.money.currency !== unit)
          return yield* invalid(`${at}${name} is in ${unit} here, not ${read.money.currency}.`);
        given[name] = read.money.minor;
      } else if (field?.ty.t === "person" && typeof value === "string") {
        given[name] = yield* personIdOf(orgId, who, value);
      } else if (field?.ty.t === "people" && Array.isArray(value)) {
        given[name] = yield* Effect.forEach(value, (one) => personIdOf(orgId, who, String(one)));
      } else {
        given[name] = value;
      }
    }
    out.push({ ...cmd, with: given } as SpaceActCmd);
  }
  return { commands: out, rows, home, addedCurrencies };
});

const sameRaw = (a: Raw | undefined, b: Raw | undefined) =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const formatMoneyValue = (value: Raw, currency: string): string =>
  typeof value === "number"
    ? formatKinMoney(value, currency)
    : Object.entries(treeOf(value))
        .map(([code, minor]) => formatKinMoney(Number(minor), code))
        .join(" + ");

const stageWord = (held: CKind, stage: string): string => {
  const stageDef = held.d.stages?.[stage] as { readonly words?: unknown } | undefined;
  return wordLabel(stage, stageDef);
};

const fieldLabel = (held: CKind, name: string): string => {
  if (name === "stage") return "Step";
  if (name === "currency") return "Currency";
  const field = held.fields[name];
  if (field !== undefined) return wordLabel(name, field.d);
  return readable(name);
};

type FormatLookup = {
  readonly c: C;
  readonly home: string;
  readonly people: ReadonlyMap<string, string>;
  readonly titles: ReadonlyMap<string, string>;
  readonly addedTitles: ReadonlyMap<string, string>;
  readonly rows: ReadonlyMap<string, RawRow>;
  readonly addedCurrencies: ReadonlyMap<string, string>;
};

const formatValue = (
  lookup: FormatLookup,
  kind: string,
  name: string,
  value: Raw | undefined,
  currency: string | null,
  recordValues: Readonly<Record<string, unknown>> = {},
  emptyWord = "Blank",
): string => {
  if (value === null || value === undefined || value === "") return emptyWord;
  if (Array.isArray(value) && value.length === 0) return emptyWord;
  const held = lookup.c.kinds[kind];
  if (name === "stage" && held !== undefined) return stageWord(held, String(value));
  const ty: T | undefined = typeOf(lookup.c, kind, name);
  const personName = (id: unknown) => lookup.people.get(String(id)) ?? String(id);
  const linkTitle = (id: unknown) => {
    const key = String(id);
    if (key.startsWith("$")) return lookup.addedTitles.get(key.slice(1)) ?? key.slice(1);
    return lookup.titles.get(key) ?? "a record";
  };
  switch (ty?.t) {
    case "money":
      return formatMoneyValue(
        value,
        linkCurrency(
          ty.cur,
          currency,
          recordValues,
          lookup.rows,
          lookup.addedCurrencies,
          lookup.home,
        ),
      );
    case "num": {
      const unit = ty.unit ? ` ${ty.unit}` : "";
      return `${String(value)}${unit}`;
    }
    case "choice": {
      const def = held?.fields[name]?.d;
      return optionLabel(String(value), def);
    }
    case "link":
      return linkTitle(value);
    case "links":
      return (Array.isArray(value) ? value : [value]).map(linkTitle).join(", ");
    case "person":
      return personName(value);
    case "people":
      return (Array.isArray(value) ? value : [value]).map(personName).join(", ");
    case "texts":
    case "files":
      return (Array.isArray(value) ? value : [value]).join(", ");
    default:
      return Array.isArray(value) ? value.join(", ") : String(value);
  }
};

const peopleLookup = Effect.fn("SpaceActCard.people")(function* (
  orgId: KinOrgId,
  ids: ReadonlyArray<string>,
) {
  const unique = [...new Set(ids.filter((id) => id !== ""))];
  if (unique.length === 0) return new Map<string, string>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ id: string; name: string }>`
    SELECT person_id AS id, display_name AS name FROM kin_people
      WHERE org_id = ${orgId} AND ${sql.in("person_id", unique)}
    UNION ALL
    SELECT agent_id AS id, display_name AS name FROM kin_agents
      WHERE org_id = ${orgId} AND ${sql.in("agent_id", unique)}`;
  return new Map(rows.map((row) => [row.id, row.name] as const));
});

/** Collects every Space whose version governs `commands`: touched kinds' Spaces plus Spaces that use them. */
const sealedSpacesFor = (company: Company, kinds: ReadonlySet<string>) => {
  const outlines = outlinesFor(company);
  const touched = new Set<string>();
  for (const kind of kinds) {
    const held = company.c.kinds[kind];
    if (held !== undefined) touched.add(held.space);
  }
  // Include any Space that adds fields/values/rules onto a touched kind, or whose kind a touched kind links to.
  for (const kind of kinds) {
    const held = company.c.kinds[kind];
    if (held === undefined) continue;
    for (const field of Object.values(held.fields)) {
      if (field.from !== undefined) touched.add(field.from);
      if (field.ty.t === "link" || field.ty.t === "links") {
        const targetSpace = company.c.kinds[field.ty.to]?.space;
        if (targetSpace !== undefined) touched.add(targetSpace);
      }
    }
  }
  for (const held of Object.values(company.c.kinds)) {
    for (const rule of held.rules) {
      if (rule.reads.some((read) => kinds.has(read.kind))) touched.add(held.space);
    }
  }
  return outlines
    .filter((outline) => touched.has(outline.space))
    .map((outline) => ({ space: outline.space, name: outline.name, version: outline.version }));
};

/** Attaches each sealed record's `rev` onto `edit` and `move` commands for atomic store concurrency. */
export const withSealedRevs = (plan: SpaceActPlan): ReadonlyArray<Cmd> => {
  const byId = new Map(plan.revs.map((entry) => [entry.id, entry.rev] as const));
  return plan.commands.map((cmd): Cmd => {
    if (cmd.do === "edit" || cmd.do === "move") {
      const rev = byId.get(cmd.id);
      return rev === undefined ? (cmd as Cmd) : ({ ...cmd, rev } as Cmd);
    }
    return cmd as Cmd;
  });
};

type ActSection = {
  readonly heading: string;
  readonly rows: ReadonlyArray<{
    readonly label: string;
    readonly value: string;
    readonly was?: string;
  }>;
};

const toTableBlock = (rows: ActSection["rows"]): KinAskBlock => {
  const bounded = rows.slice(0, 12).map((row) => ({
    label: capText(row.label, 80),
    value: capText(row.value, 200),
    ...(row.was === undefined ? {} : { was: capText(row.was, 200) }),
  }));
  return {
    type: "table",
    rows: bounded,
    fallback: capText(
      bounded
        .map((row) =>
          row.was === undefined
            ? `${row.label}: ${row.value}`
            : `${row.label}: ${row.was} → ${row.value}`,
        )
        .join("\n"),
      600,
    ),
  };
};

const toHeadingBlock = (text: string): KinAskBlock => ({
  type: "text",
  heading: true,
  text,
  fallback: capText(text, 600),
});

const buildBlocks = (sections: ReadonlyArray<ActSection>): ReadonlyArray<KinAskBlock> => {
  const blocks: Array<KinAskBlock> = [];
  const multiple = sections.length > 1;
  let overflow = 0;
  for (const section of sections) {
    const need = (multiple ? 1 : 0) + (section.rows.length > 0 ? 1 : 0);
    // Keep room for a final overflow summary block within KinAskBlocks' 12-block limit.
    if (blocks.length + need > 11) {
      overflow += 1;
      continue;
    }
    if (multiple) blocks.push(toHeadingBlock(section.heading));
    if (section.rows.length > 0) blocks.push(toTableBlock(section.rows));
  }
  if (overflow > 0) {
    const text = `And ${overflow} more ${overflow === 1 ? "change" : "changes"}.`;
    blocks.push({ type: "text", text, fallback: text });
  }
  return blocks;
};

const renderDetail = (sections: ReadonlyArray<ActSection>, intro?: string): string => {
  const lines: Array<string> = [];
  if (intro !== undefined && intro.trim() !== "") lines.push(intro.trim());
  const multiple = sections.length > 1;
  for (const section of sections) {
    if (multiple || section.rows.length === 0) lines.push(section.heading);
    for (const row of section.rows) {
      lines.push(
        row.was === undefined
          ? `${row.label}: ${row.value}`
          : `${row.label}: ${row.was} → ${row.value}`,
      );
    }
  }
  return capText(lines.join("\n"), 2000);
};

const recordTitle = (c: C, row: RawRow, titles: ReadonlyMap<string, string>) => {
  const fromTitles = titles.get(row.id);
  if (fromTitles !== undefined && fromTitles !== "") return fromTitles;
  const titleField = c.kinds[row.kind]?.d.title;
  if (titleField !== undefined) {
    const raw = row.cells[titleField];
    if (typeof raw === "string" && raw.trim() !== "") return raw.trim();
  }
  return capital(oneOf(c.def, row.kind));
};

const addedTitleOf = (
  c: C,
  kind: string,
  values: Readonly<Record<string, unknown>>,
): string | undefined => {
  const titleField = c.kinds[kind]?.d.title;
  if (titleField === undefined) return undefined;
  const raw = values[titleField];
  return typeof raw === "string" && raw.trim() !== "" ? raw.trim() : undefined;
};

/**
 * Validates, dry-runs and seals one or more Space commands into a `space_act` card proposal with
 * plain-words before-and-after diffs (`show` blocks and `detail` text).
 */
export const prepareActCard = Effect.fn("SpaceActCard.prepare")(function* (input: {
  readonly orgId: KinOrgId;
  readonly askerId: KinPersonId;
  readonly owner: boolean;
  readonly draw: CardDraw;
  readonly commands: ReadonlyArray<SpaceActCmd>;
  readonly parse?: boolean;
  readonly intro?: string;
}) {
  const store = yield* resolveSpaceStore;
  const company = yield* store.company(input.orgId);
  const who = yield* store.who(input.orgId, { id: input.askerId, owner: input.owner });
  const { commands, rows, home, addedCurrencies } = yield* normalizeCommands(
    store,
    input.orgId,
    who,
    company,
    input.commands,
    input.parse === true,
  );
  const { c } = company;

  // Gather every existing record referenced by a command (targets + linked ids).
  const targetIds = new Set<string>();
  const refIds = new Set<string>();
  const touchedKinds = new Set<string>();
  const addedNames = new Map<string, { readonly kind: string; readonly title?: string }>();
  const personIds: Array<string> = [];

  for (const cmd of commands) {
    const kind =
      cmd.do === "add"
        ? cmd.kind
        : cmd.id.startsWith("$")
          ? addedNames.get(cmd.id.slice(1))?.kind
          : (rows.get(cmd.id)?.kind ?? kindOfId(cmd.id));
    if (kind === undefined || c.kinds[kind] === undefined)
      return yield* invalid(`There is no kind "${kind ?? ""}".`);
    touchedKinds.add(kind);
    if (cmd.do === "add" && cmd.as !== undefined) {
      const title = addedTitleOf(c, kind, cmd.with);
      addedNames.set(cmd.as, { kind, ...(title === undefined ? {} : { title }) });
    }
    if (cmd.do !== "add" && !cmd.id.startsWith("$")) {
      targetIds.add(cmd.id);
      refIds.add(cmd.id);
    }
    const given = "with" in cmd ? (cmd.with ?? {}) : {};
    const held = c.kinds[kind]!;
    for (const [name, value] of Object.entries(given)) {
      const ty = held.fields[name]?.ty;
      if (value === null || value === undefined) continue;
      if (ty?.t === "link" && typeof value === "string" && !value.startsWith("$"))
        refIds.add(value);
      if (ty?.t === "links" && Array.isArray(value))
        for (const id of value) if (!id.startsWith("$")) refIds.add(id);
      if (ty?.t === "person" && typeof value === "string") personIds.push(value);
      if (ty?.t === "people" && Array.isArray(value)) personIds.push(...value);
    }
  }

  for (const id of refIds) {
    if (!rows.has(id)) {
      const found = yield* store.record(input.orgId, who, id);
      if (found !== undefined) rows.set(id, found);
    }
  }
  for (const row of rows.values()) {
    touchedKinds.add(row.kind);
    for (const [name, value] of Object.entries(row.cells)) {
      const ty = typeOf(c, row.kind, name);
      if (value === null || value === undefined) continue;
      if (ty?.t === "link" && typeof value === "string") refIds.add(value);
      if (ty?.t === "links" && Array.isArray(value)) for (const id of value) refIds.add(id);
      if (ty?.t === "person" && typeof value === "string") personIds.push(value);
      if (ty?.t === "people" && Array.isArray(value)) personIds.push(...value);
    }
  }

  // Seal exact revs onto edit/move commands before dry-run.
  const sealedCommands: Array<SpaceActCmd> = commands.map((cmd) => {
    if ((cmd.do === "edit" || cmd.do === "move") && !cmd.id.startsWith("$")) {
      const row = rows.get(cmd.id);
      if (row !== undefined) return { ...cmd, rev: row.rev };
    }
    return cmd;
  });

  // Dry-run against the live store as the asker: never post a card for an invalid or forbidden act.
  const dry = yield* store.act(input.orgId, who, {
    requestId: `dry:${shortHash(toJson([who.id, sealedCommands]), 16)}`,
    via: "dry",
    commands: sealedCommands as ReadonlyArray<Cmd>,
    dry: true,
  });
  if ("no" in dry) {
    if (dry.rule === "role") return yield* notAllowed(dry.no);
    return yield* invalid(dry.no);
  }
  if ("ask" in dry)
    return yield* invalid(
      "It looks like one that is already here. Confirm with the person whether it is the same.",
    );

  const titles = yield* store.titles(input.orgId, who, [...refIds]);
  const people = yield* peopleLookup(input.orgId, personIds);
  const addedTitles = new Map<string, string>();
  for (const [alias, info] of addedNames) {
    addedTitles.set(alias, info.title ?? capital(oneOf(c.def, info.kind)));
  }
  const lookup: FormatLookup = {
    c,
    home,
    people,
    titles,
    addedTitles,
    rows,
    addedCurrencies,
  };

  // Build sealed record snapshots (targets + existing linked records referenced by commands).
  const revs: Array<SpaceActPlan["revs"][number]> = [];
  const sealedRecordIds = new Set<string>();
  for (const id of [...targetIds, ...refIds]) {
    if (sealedRecordIds.has(id)) continue;
    const row = rows.get(id);
    if (row === undefined) continue;
    // Seal targets plus direct linked records passed in command fields.
    const isTarget = targetIds.has(id);
    const directlyReferenced =
      isTarget ||
      commands.some((cmd) => {
        if (!("with" in cmd) || cmd.with === undefined) return false;
        return Object.values(cmd.with).some((v) => (Array.isArray(v) ? v.includes(id) : v === id));
      });
    if (!directlyReferenced) continue;
    sealedRecordIds.add(id);
    revs.push({
      id: row.id,
      kind: row.kind,
      rev: row.rev,
      title: recordTitle(c, row, titles),
      stage: row.stage,
      target: isTarget,
      cells: { ...row.cells },
    });
  }

  const kindForCmd = (cmd: SpaceActCmd): string =>
    cmd.do === "add"
      ? cmd.kind
      : cmd.id.startsWith("$")
        ? (addedNames.get(cmd.id.slice(1))?.kind ?? kindOfId(cmd.id))
        : (rows.get(cmd.id)?.kind ?? kindOfId(cmd.id));
  const titleForCmd = (cmd: Exclude<SpaceActCmd, { readonly do: "add" }>, kind: string): string => {
    if (cmd.id.startsWith("$"))
      return addedTitles.get(cmd.id.slice(1)) ?? capital(oneOf(c.def, kind));
    const row = rows.get(cmd.id);
    return row === undefined ? cmd.id : recordTitle(c, row, titles);
  };

  // Build human-readable sections with before & after rows.
  const sections: Array<ActSection> = [];
  const summaryParts: Array<string> = [];
  for (const cmd of sealedCommands) {
    if (cmd.do === "add") {
      const held = c.kinds[cmd.kind]!;
      const noun = kindWords(cmd.kind, held.d).one;
      const title = addedTitleOf(c, cmd.kind, cmd.with);
      const currency = linkCurrency(
        held.cur,
        typeof cmd.with.currency === "string" ? cmd.with.currency : null,
        cmd.with,
        rows,
        addedCurrencies,
        home,
      );
      const heading =
        title === undefined ? `Add ${noun.toLowerCase()}` : `Add ${noun.toLowerCase()}: ${title}`;
      const fieldRows: Array<{ label: string; value: string; was?: string }> = [];
      for (const [name, value] of Object.entries(cmd.with)) {
        if (value === null || value === undefined || value === "") continue;
        fieldRows.push({
          label: fieldLabel(held, name),
          value: formatValue(lookup, cmd.kind, name, value, currency, cmd.with),
        });
      }
      if (held.d.posted) {
        fieldRows.push({ label: "Record", value: "Posted (cannot be edited later)" });
      }
      sections.push({ heading, rows: fieldRows });
      summaryParts.push(
        title === undefined ? `Add ${noun.toLowerCase()}` : `Add ${noun.toLowerCase()} “${title}”`,
      );
    } else if (cmd.do === "edit") {
      const row = rows.get(cmd.id);
      const kind = kindForCmd(cmd);
      const held = c.kinds[kind]!;
      const noun = kindWords(kind, held.d).one;
      const title = titleForCmd(cmd, kind);
      const heading = `Update ${noun.toLowerCase()}: ${title}`;
      const fieldRows: Array<{ label: string; value: string; was?: string }> = [];
      const mergedValues = { ...row?.cells, ...cmd.with };
      for (const [name, nextVal] of Object.entries(cmd.with)) {
        const beforeVal = row?.cells[name];
        if (sameRaw(beforeVal, nextVal)) continue;
        fieldRows.push({
          label: fieldLabel(held, name),
          was: formatValue(lookup, kind, name, beforeVal, row?.currency ?? null, row?.cells),
          value: formatValue(
            lookup,
            kind,
            name,
            nextVal,
            row?.currency ?? null,
            mergedValues,
            "Cleared",
          ),
        });
      }
      if (fieldRows.length === 0) {
        for (const [name, nextVal] of Object.entries(cmd.with)) {
          fieldRows.push({
            label: fieldLabel(held, name),
            value: formatValue(lookup, kind, name, nextVal, row?.currency ?? null, mergedValues),
          });
        }
      }
      sections.push({ heading, rows: fieldRows });
      summaryParts.push(`Update ${noun.toLowerCase()} “${title}”`);
    } else if (cmd.do === "move") {
      const row = rows.get(cmd.id);
      const kind = kindForCmd(cmd);
      const held = c.kinds[kind]!;
      const noun = kindWords(kind, held.d).one;
      const move = held.d.moves?.[cmd.by];
      const verb = capital(moveWord(c.def, kind, cmd.by));
      const title = titleForCmd(cmd, kind);
      const heading = `${verb} ${noun.toLowerCase()}: ${title}`;
      const fieldRows: Array<{ label: string; value: string; was?: string }> = [];
      const beforeStage = row?.stage ?? held.stages[0] ?? null;
      if (move !== undefined && beforeStage !== move.to) {
        fieldRows.push({
          label: "Step",
          was: beforeStage ? stageWord(held, beforeStage) : "Blank",
          value: stageWord(held, move.to),
        });
      }
      const moveValues = { ...row?.cells, ...cmd.with };
      for (const [name, nextVal] of Object.entries(cmd.with ?? {})) {
        const beforeVal = row?.cells[name];
        if (sameRaw(beforeVal, nextVal)) continue;
        fieldRows.push({
          label: fieldLabel(held, name),
          was: formatValue(lookup, kind, name, beforeVal, row?.currency ?? null, row?.cells),
          value: formatValue(
            lookup,
            kind,
            name,
            nextVal,
            row?.currency ?? null,
            moveValues,
            "Cleared",
          ),
        });
      }
      for (const field of Object.values(held.fields)) {
        if (field.d.type === "serial" && field.d.at === cmd.by && row?.cells[field.name] == null) {
          fieldRows.push({
            label: fieldLabel(held, field.name),
            value: "Numbered when you tap",
          });
        }
      }
      sections.push({ heading, rows: fieldRows });
      summaryParts.push(`${verb} ${noun.toLowerCase()} “${title}”`);
    } else {
      const row = rows.get(cmd.id);
      const kind = kindForCmd(cmd);
      const held = c.kinds[kind]!;
      const noun = kindWords(kind, held.d).one;
      const title = titleForCmd(cmd, kind);
      const heading = `Reverse ${noun.toLowerCase()}: ${title}`;
      const fieldRows: Array<{ label: string; value: string; was?: string }> = [
        { label: "Status", was: "Posted", value: "Reversed" },
      ];
      if (row !== undefined) {
        let added = 0;
        for (const [name, value] of Object.entries(row.cells)) {
          if (added >= 4 || value === null || value === "" || name === "stage") continue;
          if (held.fields[name] === undefined) continue;
          fieldRows.push({
            label: fieldLabel(held, name),
            value: formatValue(lookup, kind, name, value, row.currency, row.cells),
          });
          added += 1;
        }
      }
      sections.push({ heading, rows: fieldRows });
      summaryParts.push(`Reverse ${noun.toLowerCase()} “${title}”`);
    }
  }

  const spaces = sealedSpacesFor(company, touchedKinds);
  const spaceNames = spaces.map((s) => s.name);

  // Derive concise question, button and action line from the commands.
  const first = sealedCommands[0]!;
  let button: string;
  let question: string;
  if (sealedCommands.length === 1) {
    if (first.do === "add") {
      const noun = oneOf(c.def, first.kind);
      const title = addedTitleOf(c, first.kind, first.with);
      button = capText(`Add ${noun}`, 40);
      question = title === undefined ? `Add ${noun}?` : `Add ${noun} “${title}”?`;
    } else if (first.do === "edit") {
      const row = rows.get(first.id);
      const kind = row?.kind ?? kindOfId(first.id);
      const noun = oneOf(c.def, kind);
      const title = row === undefined ? noun : recordTitle(c, row, titles);
      button = capText(`Update ${title}`, 40);
      question = `Update ${noun} “${title}”?`;
    } else if (first.do === "move") {
      const row = rows.get(first.id);
      const kind = row?.kind ?? kindOfId(first.id);
      const noun = oneOf(c.def, kind);
      const verb = capital(moveWord(c.def, kind, first.by));
      const title = row === undefined ? noun : recordTitle(c, row, titles);
      button = capText(`${verb} ${title}`, 40);
      question = `${verb} ${noun} “${title}”?`;
    } else {
      const row = rows.get(first.id);
      const kind = row?.kind ?? kindOfId(first.id);
      const noun = oneOf(c.def, kind);
      const title = row === undefined ? noun : recordTitle(c, row, titles);
      button = capText(`Reverse ${title}`, 40);
      question = `Reverse ${noun} “${title}”?`;
    }
  } else if (
    first.do === "add" &&
    first.as !== undefined &&
    sealedCommands
      .slice(1)
      .every((cmd) => cmd.do === "add" && c.kinds[cmd.kind]?.part !== undefined)
  ) {
    const noun = oneOf(c.def, first.kind);
    const title = addedTitleOf(c, first.kind, first.with);
    const partCount = sealedCommands.length - 1;
    button = capText(`Add ${noun}`, 40);
    question =
      title === undefined
        ? `Add ${noun} with ${partCount} ${partCount === 1 ? "item" : "items"}?`
        : `Add ${noun} “${title}” with ${partCount} ${partCount === 1 ? "item" : "items"}?`;
  } else {
    button = `Apply ${sealedCommands.length} changes`;
    const where = spaceNames.length > 0 ? ` in ${listed(spaceNames)}` : "";
    question = `Apply ${sealedCommands.length} changes${where}?`;
  }

  const line = capText(
    sections.length === 1 && sections[0]!.rows.length > 0
      ? `${summaryParts[0]} (${sections[0]!.rows
          .slice(0, 3)
          .map((row) =>
            row.was === undefined
              ? `${row.label}: ${row.value}`
              : `${row.label}: ${row.was} → ${row.value}`,
          )
          .join(", ")})`
      : summaryParts.join("; "),
    200,
  );
  const show = [
    ...(input.intro === undefined || input.intro.trim() === ""
      ? []
      : [
          {
            type: "text" as const,
            text: input.intro.trim(),
            fallback: capText(input.intro.trim(), 600),
          },
        ]),
    ...buildBlocks(sections),
  ].slice(0, 12);
  const detail = renderDetail(sections, input.intro);
  const agentName = yield* agentDisplayName(input.orgId, input.draw.agentId);

  const plan: SpaceActPlan = {
    kind: "space_act",
    commands: sealedCommands,
    spaces,
    definition: company.definition,
    revs,
    button,
    line,
    agentName,
    draw: input.draw,
  };
  return { plan, question, detail, button, line, show } satisfies PreparedActCard;
});

const resolveKinds = (commands: ReadonlyArray<SpaceActCmd>) => {
  const added = new Map<string, string>();
  return commands.map((cmd) => {
    if (cmd.do === "add") {
      if (cmd.as !== undefined) added.set(cmd.as, cmd.kind);
      return cmd.kind;
    }
    return cmd.id.startsWith("$") ? added.get(cmd.id.slice(1)) : kindOfId(cmd.id);
  });
};

/** Checks whether `who` has Space-level rights to attempt every command, before inspecting record state. */
const hasKindRights = (c: C, who: Who, commands: ReadonlyArray<SpaceActCmd>): boolean => {
  if (who.owner) return true;
  const rights = rightsOf(c, who);
  const addedKinds = new Set<string>();
  const kinds = resolveKinds(commands);
  for (const [index, cmd] of commands.entries()) {
    const kind = kinds[index];
    if (kind === undefined) return false;
    const held = c.kinds[kind];
    if (held === undefined) return false;
    if (cmd.do === "add" && cmd.as !== undefined) addedKinds.add(kind);
    if (held.part !== undefined) {
      const parentKind = topKind(c, kind);
      const canParent =
        rights.may(parentKind, "edit") ||
        (addedKinds.has(parentKind) && rights.may(parentKind, "add"));
      if (!canParent) return false;
      continue;
    }
    const act = cmd.do === "move" ? cmd.by : cmd.do;
    if (!rights.opens(kind) || !rights.may(kind, act)) return false;
    if (cmd.do === "add" || cmd.do === "edit") {
      const names = Object.keys(cmd.with).filter((name) => name !== "currency");
      const grants = who.roles.flatMap((role) => c.roles[role]?.[kind] ?? []);
      const allowed = grants.some(
        (grant) => grant.do.has(act) && names.every((name) => maySet(c, grant, kind, name)),
      );
      if (!allowed) return false;
    }
  }
  return true;
};

const describeRecordDiff = Effect.fn("SpaceActCard.diff")(function* (
  store: SpaceStore,
  orgId: KinOrgId,
  who: Who,
  c: C,
  sealed: SpaceActPlan["revs"][number],
  live: RawRow,
) {
  const held = c.kinds[sealed.kind];
  if (held === undefined) return [`${sealed.title} changed`];
  const home = yield* homeCurrency(orgId);
  const linkIds: Array<string> = [];
  const personIds: Array<string> = [];
  const changedNames: Array<string> = [];
  // Inspect only keys present in BOTH `sealed.cells` (drawer's sight) and `live.cells` (tapper's sight).
  for (const name of Object.keys(live.cells)) {
    if (name === "stage" || !Object.hasOwn(sealed.cells, name)) continue;
    if (sameRaw(sealed.cells[name], live.cells[name])) continue;
    changedNames.push(name);
    const ty = typeOf(c, sealed.kind, name);
    for (const val of [sealed.cells[name], live.cells[name]]) {
      if (val === null || val === undefined) continue;
      if (ty?.t === "link" && typeof val === "string") linkIds.push(val);
      if (ty?.t === "links" && Array.isArray(val)) linkIds.push(...val);
      if (ty?.t === "person" && typeof val === "string") personIds.push(val);
      if (ty?.t === "people" && Array.isArray(val)) personIds.push(...val);
    }
  }
  const titles = linkIds.length > 0 ? yield* store.titles(orgId, who, linkIds) : new Map();
  const people = yield* peopleLookup(orgId, personIds);
  const lookup: FormatLookup = {
    c,
    home,
    people,
    titles,
    addedTitles: new Map(),
    rows: new Map(),
    addedCurrencies: new Map(),
  };
  const diffs: Array<string> = [];
  if (
    Object.hasOwn(sealed.cells, "stage") &&
    Object.hasOwn(live.cells, "stage") &&
    sealed.stage !== live.stage &&
    held.stages.length > 0
  ) {
    const wasStage = sealed.stage ? stageWord(held, sealed.stage) : "Blank";
    const nowStage = live.stage ? stageWord(held, live.stage) : "Blank";
    diffs.push(`step is now ${nowStage}, was ${wasStage}`);
  }
  for (const name of changedNames.slice(0, 3)) {
    const label = fieldLabel(held, name).toLowerCase();
    const was = formatValue(lookup, sealed.kind, name, sealed.cells[name], live.currency);
    const now = formatValue(lookup, sealed.kind, name, live.cells[name], live.currency);
    diffs.push(`${label} is now ${now}, was ${was}`);
  }
  if (changedNames.length > 3) diffs.push(`${changedNames.length - 3} more changed`);
  return diffs;
});

/** Checks rights first (no hidden leakage), then Space versions, record revs/diffs, and dry-run. */
export const checkActPlan = Effect.fn("SpaceActCard.check")(function* (
  tap: { readonly orgId: KinOrgId; readonly personId: KinPersonId; readonly owner?: boolean },
  plan: SpaceActPlan,
) {
  const store = yield* resolveSpaceStore;
  const owner = tap.owner === undefined ? yield* ownerLevel(tap.orgId, tap.personId) : tap.owner;
  const who = yield* store.who(tap.orgId, { id: tap.personId, owner });
  const company = yield* store.company(tap.orgId);

  // 1. Check live Space-level rights FIRST so an unauthorized person never learns what changed.
  const resolvedKinds = resolveKinds(plan.commands);
  const liveKindsOk = resolvedKinds.every(
    (kind) => kind !== undefined && company.c.kinds[kind] !== undefined,
  );
  if (liveKindsOk && !hasKindRights(company.c, who, plan.commands)) {
    return yield* notAllowed("You don't have permission to make this change.");
  }

  // Check the proposing agent is not retired (if present in kin_agents).
  const sql = yield* SqlClient.SqlClient;
  const [agent] = yield* sql<{ retiredAt: string | null }>`
    SELECT retired_at AS "retiredAt" FROM kin_agents
    WHERE org_id = ${tap.orgId} AND agent_id = ${plan.draw.agentId} LIMIT 1`;
  if (agent !== undefined && agent.retiredAt !== null) {
    const why = "the agent that offered this is retired";
    return { ok: false, why, text: `${capital(why)}, so nothing was done.` };
  }

  // 2. Check every sealed Space's version and paused/live state.
  const outlines = new Map(outlinesFor(company).map((one) => [one.space, one] as const));
  for (const sealed of plan.spaces) {
    const live = outlines.get(sealed.space);
    if (live === undefined) {
      const why = `${sealed.name} is no longer live`;
      return { ok: false, why, text: `${why}, so nothing was done.` };
    }
    if (company.paused.has(sealed.space)) {
      const why = `${sealed.name} is paused`;
      return {
        ok: false,
        why,
        text: `${why}, so nothing was done. Resume it and ask again.`,
      };
    }
    if (live.version !== sealed.version) {
      const why = `${sealed.name} changed from version ${sealed.version} to version ${live.version}`;
      return {
        ok: false,
        why,
        text: `${why}, so nothing was done. Ask again to confirm with the updated Space.`,
      };
    }
  }
  // If another Space affecting any touched kind was added or changed since draw, catch that too.
  if (company.definition !== plan.definition) {
    const touchedKinds = new Set(
      resolvedKinds.filter((kind): kind is string => kind !== undefined),
    );
    const nowSpaces = sealedSpacesFor(company, touchedKinds);
    const prevBySpace = new Map(plan.spaces.map((s) => [s.space, s] as const));
    for (const current of nowSpaces) {
      const before = prevBySpace.get(current.space);
      if (before === undefined || before.version !== current.version) {
        const why =
          before === undefined
            ? `${current.name} was added since this card was made`
            : `${current.name} changed from version ${before.version} to version ${current.version}`;
        return {
          ok: false,
          why,
          text: `${why}, so nothing was done. Ask again to confirm with the updated Space.`,
        };
      }
    }
  }

  // 3. Check every sealed record's version and visible values (strictly inside `who`'s sight).
  for (const sealed of plan.revs) {
    const live = yield* store.record(tap.orgId, who, sealed.id);
    if (live === undefined) {
      // Non-owner who wasn't in the draw may simply lack row-level sight -> refuse without leaking.
      if (!who.owner && !plan.draw.people.includes(tap.personId)) {
        return yield* notAllowed("You don't have permission to make this change.");
      }
      const why = `${sealed.title} is no longer available as shown`;
      return {
        ok: false,
        why,
        text: `${why}, so nothing was done. Ask again if you still want this.`,
      };
    }
    const diffs = yield* describeRecordDiff(store, tap.orgId, who, company.c, sealed, live);
    if (live.rev !== sealed.rev || diffs.length > 0) {
      const why =
        diffs.length > 0
          ? `${sealed.title} changed (${diffs.join("; ")})`
          : `${sealed.title} changed since this card was made`;
      return {
        ok: false,
        why,
        text: `${why}, so nothing was done. Ask again to confirm with the updated details.`,
      };
    }
  }

  // 4. Dry-run as the tapper: enforces row-level roles, rules, unique/apart, and cross-Space rules.
  const commands = withSealedRevs(plan);
  const dry = yield* store.act(tap.orgId, who, {
    requestId: `dry:${shortHash(toJson([who.id, commands]), 16)}`,
    via: "dry",
    commands,
    dry: true,
  });
  if ("no" in dry) {
    if (dry.rule === "role") return yield* notAllowed(dry.no);
    const why = dry.no.replace(/\.$/, "");
    return {
      ok: false,
      why,
      text: `${dry.no} Nothing was done. Ask again if you still want this.`,
    };
  }
  if ("ask" in dry) {
    const why = "a similar record was added since this card was made";
    return {
      ok: false,
      why,
      text: `${capital(why)}, so nothing was done. Ask again if you still want this.`,
    };
  }
  return { ok: true as const } satisfies ActStaleCheck;
});

/** Executes a verified `space_act` plan as the tapper, idempotently, naming the agent in history. */
export const runActPlan = Effect.fn("SpaceActCard.run")(function* (
  tap: {
    readonly orgId: KinOrgId;
    readonly personId: KinPersonId;
    readonly widgetId: string;
    readonly owner?: boolean;
  },
  plan: SpaceActPlan,
) {
  const store = yield* resolveSpaceStore;
  const owner = tap.owner === undefined ? yield* ownerLevel(tap.orgId, tap.personId) : tap.owner;
  const who = yield* store.who(tap.orgId, { id: tap.personId, owner });
  const commands = withSealedRevs(plan);
  const outcome = yield* store.act(tap.orgId, who, {
    requestId: actCardRequestId(tap.widgetId, plan.commands),
    via: actCardVia(plan.draw.agentId, plan.agentName),
    commands,
  });
  if ("ok" in outcome) {
    const count = outcome.wrote.length;
    return {
      outcome: {
        title: "Done",
        text: count === 1 ? `${plan.line}.` : `${plan.line} (${count} records saved).`,
      } satisfies KinChoiceOutcome,
    };
  }
  if ("no" in outcome) {
    if (outcome.rule === "role") return yield* notAllowed(outcome.no);
    return {
      stale: true as const,
      outcome: {
        title: "Nothing was done",
        text: `${outcome.no} Nothing was done. Ask again if you still want this.`,
        refused: true as const,
      } satisfies KinChoiceOutcome,
    };
  }
  return {
    stale: true as const,
    outcome: {
      title: "Nothing was done",
      text: "A similar record was added since this card was made, so nothing was done. Ask again if you still want this.",
      refused: true as const,
    } satisfies KinChoiceOutcome,
  };
});

/** Re-prepares the same commands against the live state after a stale tap, if the act is still valid. */
export const reprepareStaleAct = Effect.fn("SpaceActCard.reprepare")(function* (input: {
  readonly orgId: KinOrgId;
  readonly tapperId: KinPersonId;
  readonly owner: boolean;
  readonly plan: SpaceActPlan;
  readonly changedWhy: string;
}) {
  // Strip old sealed `rev` values so `prepareActCard` seals the fresh record versions.
  const freshCommands: Array<SpaceActCmd> = input.plan.commands.map((cmd) => {
    if (cmd.do === "edit") {
      const { rev: _, ...rest } = cmd;
      return rest;
    }
    if (cmd.do === "move") {
      const { rev: _, ...rest } = cmd;
      return rest;
    }
    return cmd;
  });
  return yield* prepareActCard({
    orgId: input.orgId,
    askerId: input.tapperId,
    owner: input.owner,
    draw: input.plan.draw,
    commands: freshCommands,
    intro: `Changed since the last card: ${input.changedWhy}. Confirm the updated change below.`,
  }).pipe(Effect.option);
});
