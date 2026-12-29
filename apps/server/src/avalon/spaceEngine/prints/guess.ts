// guess.ts: a page for a kind that doesn't say what its page holds, from how its record is shown on screen.
import { walk, type C, type CKind, type Node } from "../lang.ts";
import type { SpaceOutline } from "../service/compose.ts";
import type { Rights } from "../service/rights.ts";
import { isLong, titleOf, typeIn } from "../service/shapes.ts";
import { kindWords, labelOf, partLabel } from "../service/words.ts";
import { formatIsoDay, formatPrintValue } from "./format.ts";
import type { PrintBody, Printing, PrintItem, PrintListSpec, PrintTotal } from "./layout.ts";

type ScreenBlock = {
  readonly record?: ReadonlyArray<string>;
  readonly lead?: ReadonlyArray<string>;
  readonly list?: string;
  readonly show?: ReadonlyArray<string>;
  readonly total?: string;
  readonly words?: unknown;
};

/** The screen some Space draws for one record of this kind, block by block. */
const recordScreenOf = (outlines: ReadonlyArray<SpaceOutline>, kind: string) => {
  for (const outline of outlines)
    for (const [id, screen] of Object.entries(outline.screens))
      if (screen.of === kind)
        return {
          id: `${outline.space}__${id}`,
          blocks: Object.entries(screen).flatMap(([name, held]) =>
            typeof held === "object" && held !== null ? [{ name, block: held as ScreenBlock }] : [],
          ),
        };
  return undefined;
};

/** Its parts (`part: true`), each with the columns its screen gives it. */
export const guessedLists = (
  c: C,
  outlines: ReadonlyArray<SpaceOutline>,
  rights: Rights,
  of: string,
): ReadonlyArray<PrintListSpec> => {
  const screen = recordScreenOf(outlines, of);
  return Object.values(c.kinds).flatMap((part) => {
    if (part.part?.to !== of) return [];
    const linkField = part.part.field;
    if (!rights.opens(part.name) || !rights.reads(part.name, linkField)) return [];
    const match = screen?.blocks.find(({ block }) => block.list === part.name);
    const shown = match?.block.show?.length
      ? match.block.show
      : [...Object.keys(part.fields), ...Object.keys(part.values)];
    const columns = shown.filter((name) => {
      const type = typeIn(part, name);
      if (name === linkField || type === undefined || type.t === "file" || type.t === "files")
        return false;
      return rights.reads(part.name, name);
    });
    const total = match?.block.total;
    return [
      {
        kind: part.name,
        linkField,
        label: match
          ? labelOf(match.name, match.block)
          : kindWords(part.name, part.d as never).many,
        columns: columns.map((show) => ({ show })),
        ...(screen && match ? { listId: `${screen.id}.${match.name}` } : {}),
        ...(total !== undefined && rights.reads(part.name, total) ? { totalColumn: total } : {}),
      },
    ];
  });
};

/** Names mentioned only in a role's `see` formula: helpers of who sees what, never meant for paper. */
const accessHelpers = (c: C, kind: CKind): ReadonlySet<string> => {
  const helpers = new Set<string>();
  for (const grants of Object.values(c.roles)) {
    for (const { see } of grants[kind.name] ?? [])
      if (see)
        walk(see, (node: Node) => {
          if (node.op === "value" && node.kind === kind.name) helpers.add(node.name);
        });
  }
  for (const list of c.lists)
    if (list.kind === kind.name) for (const column of list.show) helpers.delete(column);
  return helpers;
};

const CONTACT = new Set(["address", "email", "phone", "web"]);

export const guessed = (page: Printing): PrintBody => {
  const { ctx, kind, reads, say, isEmpty, serial, serialField } = page;
  const { c, outlines, rights, row, linkedRows, lookup, locale, zone } = ctx;
  const blocks = recordScreenOf(outlines, kind.name)?.blocks ?? [];
  const onScreen = blocks.flatMap(({ block }) => block.record ?? []);
  const lead = blocks.flatMap(({ block }) => block.lead ?? []);
  const helpers = accessHelpers(c, kind);
  const all = [...Object.keys(kind.fields), ...Object.keys(kind.values)];
  /** Where a record stands is for the people who work on it, not for whoever is handed the page. */
  const isState = (name: string) => {
    const type = typeIn(kind, name);
    if (name === "stage" || type?.t === "bool") return true;
    if (type?.t !== "choice") return false;
    // One the Space keeps by itself is its own mark, and nobody on paper asked for it.
    const isKept = kind.values[name] !== undefined || kind.fields[name]?.d.auto === true;
    return isKept || row.cells[name] === "no";
  };
  const names = (onScreen.length > 0 ? onScreen : all.filter((name) => !helpers.has(name))).filter(
    (name) => reads(name) && !isState(name),
  );
  const used = new Set<string>(serialField ? [serialField.name] : []);

  const dates: Array<PrintItem> = [];
  for (const name of new Set([...names, ...Object.keys(kind.fields)])) {
    if (used.has(name) || !reads(name) || typeIn(kind, name)?.t !== "date") continue;
    const value = say(name);
    if (value === null) continue;
    used.add(name);
    // Two names for one day, such as a day given and the same day worked out, are told once.
    if (dates.length < 3 && dates.every((one) => one.value !== value))
      dates.push({ label: partLabel(kind, name), value });
  }

  const own = Object.values(kind.fields).filter(
    (field) => field.d.as !== undefined && CONTACT.has(field.d.as) && reads(field.name),
  );
  const link = [...new Set([...names, ...Object.keys(kind.fields)])].find(
    (name) =>
      reads(name) && typeIn(kind, name)?.t === "link" && typeof row.cells[name] === "string",
  );
  let party: PrintBody["party"] = null;
  const partyName = link === undefined ? null : say(link);
  if (link !== undefined) used.add(link);
  if (link !== undefined && partyName !== null) {
    const lines: Array<string> = [];
    const told = new Set<string>();
    for (const field of own) {
      const text = say(field.name);
      if (text === null) continue;
      lines.push(text);
      told.add(field.d.as!);
      used.add(field.name);
    }
    const target = linkedRows.get(row.cells[link] as string);
    const of = target && c.kinds[target.kind]!;
    for (const field of Object.values(of?.fields ?? {})) {
      const as = field.d.as;
      if (!target || !of || as === undefined || !CONTACT.has(as) || told.has(as)) continue;
      if (!rights.reads(of.name, field.name)) continue;
      const text = formatPrintValue(
        of,
        field.name,
        target.cells[field.name],
        target.currency,
        lookup,
        locale,
        zone,
        ctx.whole,
        page.numberLocale,
      );
      if (text === null) continue;
      lines.push(text);
      told.add(as);
    }
    party = {
      label: partLabel(kind, link),
      name: partyName,
      lines: lines.flatMap((text) => text.split(/\r?\n/)),
    };
  }

  // What someone opens the record to find out comes last, where a page's total is looked for.
  const worked = names.filter(
    (name) => kind.values[name] !== undefined && typeIn(kind, name)?.t === "money",
  );
  for (const name of worked) used.add(name);
  const amounts = worked.filter((name) => !isEmpty(name));
  const main = lead.find((name) => amounts.includes(name)) ?? amounts.at(-1);
  const totals = [...amounts.filter((name) => name !== main), ...(main ? [main] : [])].map(
    (name): PrintTotal => ({
      label: partLabel(kind, name),
      value: say(name)!,
      big: name === main,
    }),
  );

  const notes: Array<PrintItem> = [];
  const facts: Array<PrintItem> = [];
  for (const name of names) {
    if (used.has(name) || name === kind.title[0]) continue;
    const value = isEmpty(name) ? null : say(name);
    if (value === null) continue;
    (isLong(kind, name) ? notes : facts).push({ label: partLabel(kind, name), value });
    used.add(name);
  }
  const title = titleOf(c, row, lookup);
  return {
    heading: ctx.variant.label,
    title: title === serial || title === ctx.variant.label ? null : title,
    stamp: null,
    dates,
    party,
    facts,
    tables: ctx.lists.flatMap((list) => (list.rows.length === 0 ? [] : (page.table(list) ?? []))),
    totals,
    inWords: null,
    below: [],
    notes,
    foot: null,
    printedOn: formatIsoDay(ctx.today, locale),
  };
};
