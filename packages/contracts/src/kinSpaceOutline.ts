import { formatKinMoney } from "./kinCurrency.ts";
import {
  kinSpaceAggregate,
  kinSpaceCurrencyOf,
  kinSpaceGroups,
  kinSpaceListOf,
  kinSpaceSourceRows,
  kinSpaceValueKey,
  type KinSpaceBlock,
  type KinSpaceField,
  type KinSpaceRow,
  type KinSpaceSource,
  type KinSpaceValue,
  type KinSpaceView,
} from "./kinSpace.ts";

/**
 * What a person sees in a space, as text and as parts: a space has no free layout, so the
 * definition, the reader and their rows decide the page, and this says it without a screen.
 */

export interface KinSpaceOutlinePart {
  readonly id: string;
  readonly kind: KinSpaceBlock["type"];
  readonly page: string;
  readonly layout?: string;
  /** Rows this reader has in it. */
  readonly count?: number;
  readonly groups?: ReadonlyArray<{ readonly value: string; readonly count: number }>;
  readonly shows?: ReadonlyArray<string>;
  /** What a figure or a total reads. */
  readonly value?: string;
  readonly hidden?: true;
  readonly warnings: ReadonlyArray<string>;
}

export interface KinSpaceOutline {
  readonly text: string;
  readonly parts: ReadonlyArray<KinSpaceOutlinePart>;
  readonly warnings: ReadonlyArray<string>;
}

const TITLES = 3;
const PHONE =
  "On a phone: the side column follows the main one; a board scrolls sideways a column at a time; a table scrolls sideways; an opened record takes the whole screen.";
const DRAWN_LATER = new Set(["chart", "slot", "calendar"]);

const amountText = (one: { readonly amount: number; readonly currency: string | null }) =>
  one.currency === null ? String(one.amount) : formatKinMoney(one.amount, one.currency);

const sumText = (sums: ReadonlyArray<{ amount: number; currency: string | null }>) =>
  `${sums.map(amountText).join(" + ")}${sums.length > 1 ? ` (${sums.length} currencies, no single total)` : ""}`;

/** The rows behind a block for this reader: those its source keeps, in its order. */
export function kinSpaceRowsOf(
  view: KinSpaceView,
  block: KinSpaceBlock,
  now: number,
  param?: string,
): ReadonlyArray<KinSpaceRow> {
  if (!("source" in block)) return [];
  const list = view.lists.find((one) => one.list === block.source.list);
  if (list === undefined) return [];
  return kinSpaceSourceRows(block.source, list.fields, list.rows, { me: view.me, now, param });
}

export function kinSpaceOutline(view: KinSpaceView, now: number): KinSpaceOutline {
  const names = new Map(view.people.map((one) => [one.id, one.name]));
  const context = { me: view.me, now };
  const lines = [
    `${view.body.name} · rev ${view.rev} · ${view.from === "mine" ? "their own layout" : "the starter layout"}${view.body.dock === false ? " · left out of the dock" : ""}`,
  ];
  const parts: Array<KinSpaceOutlinePart> = [];
  const warnings: Array<string> = [];
  for (const one of view.lists)
    if (one.more > 0)
      warnings.push(
        `${one.list}: only the first ${one.rows.length} are read here; ${one.more} more are left out.`,
      );

  const valueText = (field: KinSpaceField | undefined, value: KinSpaceValue | undefined) => {
    if (value === null || value === undefined || value === "") return null;
    if (typeof value === "number") return String(value);
    if (typeof value === "object")
      return "title" in value ? value.title : formatKinMoney(value.minor, value.currency);
    if (field?.kind === "person") return names.get(value) ?? value;
    if (field?.kind === "choice")
      return field.options?.find((option) => option.id === value)?.name ?? value;
    if (field?.kind === "date") return value.slice(0, 10);
    return value;
  };

  for (const [index, page] of view.body.pages.entries()) {
    lines.push(
      `Page ${page.id}${page.title === undefined ? "" : ` "${page.title}"`}${index === 0 ? " (opens first)" : ""}${page.param === undefined ? "" : " · one record, opened from a list"}`,
    );
    const draw = (block: KinSpaceBlock, depth: number) => {
      const pad = "  ".repeat(depth);
      const named = `${pad}[${block.id}] ${block.type}${block.title === undefined ? "" : ` "${block.title}"`}`;
      const own: Array<string> = [];
      const warn = (text: string) => {
        own.push(text);
        warnings.push(`[${block.id}] ${text}`);
      };
      if (block.hidden === true) {
        lines.push(`${named} · hidden`);
        parts.push({ id: block.id, kind: block.type, page: page.id, hidden: true, warnings: [] });
        return;
      }
      const drawnLater =
        block.type === "list" && block.layout === "calendar" ? "calendar" : block.type;
      if (DRAWN_LATER.has(drawnLater))
        warn(`screens don't draw a ${drawnLater} yet; they ask to update Avalon Flow`);
      const listName = kinSpaceListOf(block);
      const list = listName === null ? undefined : view.lists.find((one) => one.list === listName);
      if (listName !== null && list === undefined)
        warn(`reads ${listName}, which this person can't read, so it stays empty`);
      const fieldOf = (name: string | undefined) =>
        name === undefined ? undefined : list?.fields.find((field) => field.name === name);
      const label = (name: string) => fieldOf(name)?.label ?? name;
      const titleOf = (row: KinSpaceRow, shows: ReadonlyArray<string>) =>
        row.sensitive === true
          ? "(private)"
          : shows
              .map((name) => valueText(fieldOf(name), row.values[name]))
              .filter((text): text is string => text !== null)
              .join(" · ") || row.key;
      const titles = (rows: ReadonlyArray<KinSpaceRow>, shows: ReadonlyArray<string>) =>
        rows.length === 0
          ? ""
          : `${rows
              .slice(0, TITLES)
              .map((row) => titleOf(row, shows))
              .join("; ")}${rows.length > TITLES ? ` (+${rows.length - TITLES})` : ""}`;
      const missing = (rows: ReadonlyArray<KinSpaceRow>, name: string, then: string) => {
        const without = rows.filter((row) => kinSpaceValueKey(row.values[name]) === null).length;
        const note = fieldOf(name)?.note;
        if (without > 0)
          warn(
            `${without} of ${rows.length} have no ${label(name)}${note === undefined ? "" : ` (${note})`}, so ${then}`,
          );
      };
      const grouped = (rows: ReadonlyArray<KinSpaceRow>, source: KinSpaceSource, by: string) =>
        list === undefined
          ? []
          : kinSpaceGroups(source, list.fields, rows, by, context).map((one) => ({
              value: one.value === null ? "None" : (valueText(fieldOf(by), one.value) ?? one.value),
              rows: one.rows,
            }));

      switch (block.type) {
        case "container": {
          lines.push(
            `${named} · ${block.direction === "row" ? "side by side" : "stacked"}, ${block.blocks.length} parts${block.column === "side" ? " · side column" : ""}`,
          );
          parts.push({ id: block.id, kind: "container", page: page.id, warnings: own });
          for (const child of block.blocks) draw(child, depth + 1);
          return;
        }
        case "list": {
          const shows = block.columns.map(label);
          if (list === undefined || page.param !== undefined) {
            lines.push(
              `${named} · ${block.layout} of ${block.source.list}${page.param === undefined ? "" : " · for the open record"} · shows ${shows.join(", ")}`,
            );
            parts.push({
              id: block.id,
              kind: "list",
              page: page.id,
              layout: block.layout,
              shows,
              warnings: own,
            });
            return;
          }
          const rows = kinSpaceSourceRows(block.source, list.fields, list.rows, context);
          const total =
            block.total === undefined
              ? undefined
              : sumText(kinSpaceAggregate({ op: "sum", field: block.total }, rows));
          const sort =
            block.source.sort === undefined
              ? ""
              : ` · sorted ${label(block.source.sort.field)} ${block.source.sort.dir === "desc" ? "↓" : "↑"}`;
          const group = block.groupBy;
          lines.push(
            `${named} · ${block.layout}${group === undefined ? "" : ` by ${label(group)}`} of ${block.source.list} · ${rows.length} this person can see${sort}${total === undefined ? "" : ` · total ${total}`} · shows ${shows.join(", ")}`,
          );
          const groups = group === undefined ? undefined : grouped(rows, block.source, group);
          if (groups === undefined) {
            const listed = titles(rows, block.columns);
            if (listed !== "") lines.push(`${pad}    ${listed}`);
          } else
            for (const one of groups)
              lines.push(
                `${pad}    ${one.value} ${one.rows.length}${one.rows.length === 0 ? "" : `: ${titles(one.rows, block.columns.slice(0, 1))}`}`,
              );
          if (block.total !== undefined)
            missing(rows, block.total, "they add nothing to the total");
          if (block.layout === "calendar") missing(rows, block.dateField, "they aren't on it");
          if (block.layout === "board") missing(rows, block.groupBy, "they sit under None");
          parts.push({
            id: block.id,
            kind: "list",
            page: page.id,
            layout: block.layout,
            count: rows.length,
            ...(groups === undefined
              ? {}
              : { groups: groups.map((one) => ({ value: one.value, count: one.rows.length })) }),
            shows,
            ...(total === undefined ? {} : { value: total }),
            warnings: own,
          });
          return;
        }
        case "figure":
        case "chart": {
          const what = block.agg.op === "count" ? "count" : `sum of ${label(block.agg.field)}`;
          if (list === undefined) {
            lines.push(`${named} · ${what} of ${block.source.list}`);
            parts.push({ id: block.id, kind: block.type, page: page.id, warnings: own });
            return;
          }
          const rows = kinSpaceSourceRows(block.source, list.fields, list.rows, context);
          const currency = kinSpaceCurrencyOf(block.agg, list.rows);
          const value = sumText(kinSpaceAggregate(block.agg, rows, currency));
          const along = block.type === "chart" ? block.axis : block.groupBy;
          lines.push(
            `${named} · ${what} of ${block.source.list}${along === undefined ? "" : ` by ${label(along)}`} · ${value} over ${rows.length}`,
          );
          const groups =
            along === undefined
              ? undefined
              : grouped(rows, block.source, along).map((one) => ({
                  value: one.value,
                  count: one.rows.length,
                  amount: sumText(kinSpaceAggregate(block.agg, one.rows, currency)),
                }));
          if (groups !== undefined)
            lines.push(`${pad}    ${groups.map((one) => `${one.value} ${one.amount}`).join("; ")}`);
          if (block.agg.op === "sum") missing(rows, block.agg.field, "they add nothing");
          parts.push({
            id: block.id,
            kind: block.type,
            page: page.id,
            count: rows.length,
            value,
            ...(groups === undefined
              ? {}
              : { groups: groups.map((one) => ({ value: one.value, count: one.count })) }),
            warnings: own,
          });
          return;
        }
        case "actions": {
          lines.push(
            `${named} · ${block.items.map((item) => `"${item.label}" adds to ${item.list}`).join("; ")}`,
          );
          for (const item of block.items)
            if (list !== undefined && !view.can.add.includes(item.list))
              warn(
                `"${item.label}" adds to ${item.list}, which this person can't add to, so it doesn't show`,
              );
          parts.push({ id: block.id, kind: "actions", page: page.id, warnings: own });
          return;
        }
        case "record": {
          const shows = block.fields.map(label);
          lines.push(`${named} of ${block.list} · ${shows.join(", ")}`);
          parts.push({ id: block.id, kind: "record", page: page.id, shows, warnings: own });
          return;
        }
        case "slot": {
          lines.push(`${named} · ${block.slot}`);
          parts.push({ id: block.id, kind: "slot", page: page.id, warnings: own });
          return;
        }
      }
    };
    for (const block of page.blocks) draw(block, 0);
  }
  for (const warning of warnings) lines.push(`! ${warning}`);
  lines.push(PHONE);
  return { text: lines.join("\n"), parts, warnings };
}
