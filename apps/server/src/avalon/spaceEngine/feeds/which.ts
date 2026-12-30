import {
  type AvalonChoiceOutcome,
  type AvalonOrgId,
  AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as SqlClient from "effect/sql/SqlClient";

import { cutText } from "../../text.ts";
import type { SpaceWhichAdd, SpaceWhichPlan } from "../../widgets/cardPlans.ts";
import { fold } from "../../work/nameMatch.ts";
import { formatValue, lookupFor, resolveSpaceStore } from "../build/actCard.ts";
import { typeOf } from "../build/words.ts";
import { everyRow, isRowDone } from "../service/chatRefs.ts";
import type { SpaceAsker } from "../service/SpaceEngine.ts";
import type { C, CKind } from "../lang.ts";
import { loadNames } from "../transfer/matching.ts";
import { labelOf as wordLabel } from "../service/words.ts";
import type { Company, RawRow } from "../types.ts";

/**
 * The records a mail's new record could point at, when the mail doesn't say which. Nothing here
 * knows what the kinds are: a record fits when its Space would save the new one linked to it.
 */

const SHOWN = 4;
/** Records asked of the Space for one mail, likeliest first. Past these the card says there are more. */
const TRIED = 25;

export type Fit = {
  readonly command: SpaceWhichAdd;
  readonly title: string;
  readonly line: string;
};

const cellsOf = (c: C, row: Pick<RawRow, "kind" | "cells">, type: string) =>
  Object.entries(row.cells).filter(
    ([name, value]) => value !== null && typeOf(c, row.kind, name)?.t === type,
  );
/** Amounts in minor units, whatever they are in: this only puts likely records first. */
const minorsOf = (value: unknown): ReadonlyArray<number> =>
  (typeof value === "object" && value !== null ? Object.values(value) : [value]).filter(
    (one): one is number => typeof one === "number" && one !== 0,
  );

/** What a record's own page leads with; else its first amount and day. */
const leading = (c: C, kind: CKind, row: RawRow) => {
  const led = Object.values(c.def.screens ?? {})
    .filter((screen) => screen?.of === kind.name)
    .flatMap((screen) => Object.values(screen ?? {}))
    .flatMap((block) => (Predicate.hasProperty(block, "lead") ? [block.lead].flat() : []))
    .filter((name): name is string => typeof name === "string");
  if (led.length > 0) return led;
  return ["money", "date"].flatMap((type) => cellsOf(c, row, type)[0]?.[0] ?? []);
};

export const recordsThatFit = Effect.fn("SpaceFeeds.recordsThatFit")(function* <E, R>(input: {
  readonly asker: SpaceAsker;
  readonly kind: string;
  /** The mail's own words, to put records it names first. */
  readonly text: string;
  /** Only these, when the mail names several alike. */
  readonly among?: ReadonlyArray<string> | undefined;
  /** The new record linked to this one, or undefined when its Space wouldn't save it. */
  readonly linkedTo: (id: string) => Effect.Effect<SpaceWhichAdd | undefined, E, R>;
}) {
  const { among, asker, linkedTo } = input;
  const { store, orgId, who } = asker;
  const company = yield* store.company(orgId);
  const held = company.c.kinds[input.kind];
  if (held === undefined) return { fits: [], more: false };
  const open = (yield* everyRow(orgId, who, { kind: input.kind })).filter((row) =>
    among === undefined ? !isRowDone(held, row) : among.includes(row.id),
  );
  const lookup = yield* lookupFor(store, orgId, who, company.c, open);
  const text = ` ${fold(input.text)} `;
  const names = (row: RawRow) =>
    [row.id, ...cellsOf(company.c, row, "link").map(([, id]) => String(id))]
      .map((id) => fold(lookup.titles.get(id) ?? ""))
      .filter((name) => name.length > 2);
  const named = (row: RawRow) => names(row).some((name) => text.includes(` ${name} `));

  const fits = new Map<string, SpaceWhichAdd>();
  let tried = 0;
  const ask = Effect.fnUntraced(function* (row: RawRow) {
    tried += 1;
    const command = yield* linkedTo(row.id);
    if (command !== undefined) fits.set(row.id, command);
    return command;
  });
  const byName = open.toSorted((a, b) => Number(named(b)) - Number(named(a)));
  // The first that fits tells what amounts the mail came to, which then puts equal ones first.
  let first: SpaceWhichAdd | undefined;
  while (first === undefined && tried < Math.min(TRIED, byName.length))
    first = yield* ask(byName[tried]!);
  if (first === undefined) return { fits: [], more: open.length > tried };
  const seen = new Set(byName.slice(0, tried).map((row) => row.id));
  const amounts = new Set(
    Object.entries(first.with).flatMap(([name, value]) =>
      typeOf(company.c, first.kind, name)?.t === "money" ? minorsOf(value) : [],
    ),
  );
  const rank = (row: RawRow) =>
    Number(
      cellsOf(company.c, row, "money").some(([, value]) =>
        minorsOf(value).some((one) => amounts.has(one)),
      ),
    ) *
      2 +
    Number(named(row));
  const ranked = open.toSorted((a, b) => rank(b) - rank(a));
  for (const row of ranked) {
    if (tried >= TRIED) break;
    if (!seen.has(row.id)) yield* ask(row);
  }
  const best = ranked.filter((row) => fits.has(row.id));
  const say = (row: RawRow): Fit => {
    const facts = [
      ...cellsOf(company.c, row, "link").map(([name]) => name),
      ...leading(company.c, held, row),
    ].map((name) => formatValue(lookup, row, name, row.cells[name], ""));
    return {
      command: fits.get(row.id)!,
      title: lookup.titles.get(row.id) || row.id,
      line: cutText([...new Set(facts)].filter((fact) => fact !== "").join(", "), 200),
    };
  };
  return {
    fits: best.slice(0, SHOWN).map(say),
    more: best.length > SHOWN || open.length > tried,
  };
});

/** A number with its hidden part masked, as "XX4821" or "**4821", is what shows of it. */
const MASK = /^[\p{L}*•.#\s-]*?[xX*•.#]{2,}[\s-]*(?=\d+$)/u;

/** The records whose title, or one of whose texts, is exactly these words. Never one that is only near. */
export const recordsCalled = Effect.fn("SpaceFeeds.recordsCalled")(function* (
  asker: SpaceAsker,
  c: C,
  kind: string,
  words: string,
) {
  const said = [...new Set([words, words.replace(MASK, "")].map((one) => one.trim()))];
  const alike = new Set(said.map(fold).filter((one) => one !== ""));
  const ids = new Set(
    (yield* loadNames(asker, c, kind))
      .filter(({ name }) => alike.has(fold(name)))
      .map(({ id }) => id),
  );
  // A word many records may hold, such as a town, names none of them. A number or an address does.
  const texts = /[\p{N}@]/u.test(words) ? Object.values(c.kinds[kind]?.fields ?? {}) : [];
  for (const { name, ty } of texts) {
    if (ty.t !== "text" && ty.t !== "texts") continue;
    const page = yield* asker.store.list(asker.org, asker.who, {
      kind,
      size: SHOWN,
      filters: [{ name, is: said }],
    });
    for (const row of page?.rows ?? []) ids.add(row.id);
  }
  return [...ids];
});

/**
 * A number the mail prints that tells this record apart from others of its kind, and isn't its own:
 * a name may be on several, and what makes one `unique` is on one. `read` is said for other fields.
 */
export const otherNumber = Effect.fn("SpaceFeeds.otherNumber")(function* (
  asker: SpaceAsker,
  c: C,
  kind: string,
  id: string,
  mail: string,
  read: ReadonlyArray<string>,
) {
  const row = yield* asker.store.record(asker.org, asker.who, id);
  const own = (c.kinds[kind]?.unique?.fields ?? []).flatMap((name) => {
    const value = row?.cells[name];
    return typeof value === "string" && c.kinds[kind]!.fields[name]?.ty.t === "text"
      ? (value.match(/\d{3,}/gu) ?? [])
      : [];
  });
  if (own.length === 0) return undefined;
  const rest = read.reduce((text, one) => (one === "" ? text : text.replaceAll(one, " ")), mail);
  const printed = rest.match(/(?<!\d)(?<!\d[-./:,])\d+(?!\d)(?![-./:,]\d)/gu) ?? [];
  if (printed.some((one) => own.some((code) => one.endsWith(code)))) return undefined;
  // A year is no other record's number, though an account's own last digits may look like one.
  return printed.find(
    (one) => own.some((code) => one.length >= code.length) && !/^20\d\d$/u.test(one),
  );
});

const TYPED = new Set(["money", "num", "date", "choice", "link"]);

/** The new record's links, amounts, days and choices, as its card shows them, without `except`. */
export const typedFacts = Effect.fn("SpaceFeeds.typedFacts")(function* (
  asker: SpaceAsker,
  company: Company,
  command: SpaceWhichAdd,
  except?: string,
) {
  const { store, orgId, who } = asker;
  const { c } = company;
  const kind = c.kinds[command.kind]!;
  const tried = yield* store.act(orgId, who, {
    requestId: "feed-which",
    via: "feed-which",
    commands: [command],
    dry: true,
  });
  const row = "ok" in tried ? tried.would?.[0] : undefined;
  if (row === undefined) return [];
  const lookup = yield* lookupFor(store, orgId, who, c, [row]);
  return Object.values(kind.fields).flatMap(({ name, d, ty, start }) => {
    const value = row.cells[name];
    if (
      name === except ||
      start?.op === "now" ||
      value == null ||
      !(name in command.with) ||
      !TYPED.has(ty.t)
    )
      return [];
    return [`${wordLabel(name, d)}: ${formatValue(lookup, row, name, value)}`];
  });
});

/** Whether the mail still waits for this answer, and the Space would still save the record. */
export const whichWaits = Effect.fn("SpaceFeeds.whichWaits")(function* (
  tap: { readonly orgId: AvalonOrgId; readonly personId: string; readonly owner: boolean },
  plan: SpaceWhichPlan,
) {
  const sql = yield* SqlClient.SqlClient;
  const [item] = yield* sql`SELECT 1 FROM avalon_engine_feed_items WHERE org_id = ${tap.orgId}
    AND feed_id = ${plan.feedId} AND item_id = ${plan.itemId} AND state = 'held'`;
  if (item === undefined) return "this mail no longer waits for an answer";
  if (plan.command === null) return undefined;
  const store = yield* resolveSpaceStore;
  const tried = yield* store.act(
    tap.orgId,
    yield* store.who(tap.orgId, { id: tap.personId, owner: tap.owner }),
    { requestId: "feed-which", via: "feed-which", commands: [plan.command], dry: true },
  );
  if ("ok" in tried) return undefined;
  return "no" in tried
    ? `${plan.title} can't take it now (${tried.no.replace(/\.$/, "")})`
    : "a record like it is already there";
});

/** Makes the mail's record as the tapper, linked to the one they chose, in the tap's transaction. */
export const runWhich = Effect.fn("SpaceFeeds.runWhich")(function* (
  tap: {
    readonly orgId: AvalonOrgId;
    readonly personId: string;
    readonly owner: boolean;
    readonly now: number;
  },
  plan: SpaceWhichPlan,
) {
  if (plan.command === null)
    return {
      title: "Left as it is",
      text: `Nothing was added. The mail stays in ${plan.spaceName} under Manage, From mail.`,
    } satisfies AvalonChoiceOutcome;
  const { orgId } = tap;
  const store = yield* resolveSpaceStore;
  const saved = yield* store.act(
    orgId,
    yield* store.who(orgId, { id: tap.personId, owner: tap.owner }),
    {
      // The feed's own id for this mail, so no other road makes its record twice.
      requestId: `feed:${plan.feedId}:${plan.itemId}`,
      via: `feed:${plan.feedId}`,
      outside: plan.outside,
      commands: [plan.command],
    },
  );
  const made = "ok" in saved ? saved.wrote[0] : undefined;
  if (made === undefined)
    return {
      title: "Nothing was done",
      text: `${"no" in saved ? saved.no : "A record like it is already there."} Nothing was added. The mail stays in ${plan.spaceName} under Manage, From mail.`,
      refused: true as const,
    } satisfies AvalonChoiceOutcome;
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE avalon_engine_feed_items SET state = 'made', why = NULL, record_id = ${made.id},
      done_at = ${tap.now}, done_by = ${AvalonPersonId.make(tap.personId)}
    WHERE org_id = ${orgId} AND feed_id = ${plan.feedId} AND item_id = ${plan.itemId}`;
  return { title: "Added", text: `Saved on ${plan.title}.` } satisfies AvalonChoiceOutcome;
});
