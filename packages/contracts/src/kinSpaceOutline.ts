import { formatKinMoney } from "./kinCurrency.ts";
import {
  kinSpaceAggregate,
  kinSpaceCurrencyOf,
  kinSpaceDateBucket,
  kinSpaceGroups,
  kinSpaceListOf,
  kinSpaceRowColumns,
  kinSpaceSourceRows,
  kinSpaceValueKey,
  type KinSpaceBlock,
  type KinSpaceBucket,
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
const DRAWN_LATER = new Set(["slot", "calendar"]);

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
/** A date group as words: its day, the week from its Monday, or its month. */
export const kinSpaceBucketText = (value: string, bucket: KinSpaceBucket) =>
  bucket === "week"
    ? `week of ${value}`
    : bucket === "month"
      ? `${MONTHS[Number(value.slice(5, 7)) - 1] ?? value} ${value.slice(0, 4)}`
      : value.slice(0, 10);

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
  return kinSpaceSourceRows(block.source, list.fields, list.rows, {
    me: view.me,
    now,
    param,
    zone: view.zone,
  });
}

export function kinSpaceOutline(view: KinSpaceView, now: number, shared = false): KinSpaceOutline {
  const names = new Map(view.people.map((one) => [one.id, one.name]));
  const context = { me: view.me, now, zone: view.zone };
  // The flag is read only for Prospects, and never by the bottom bar: no other Space mentions it.
  const prospectsInClients = view.space === "prospects" && view.body.dock === false;
  const lines = [
    `${view.body.name} · rev ${view.rev} · ${shared || (view.from === "starter" && view.team?.shown) ? "the team layout" : view.from === "mine" ? "their own layout" : "the starter layout"}${prospectsInClients ? " · prospects show in Clients" : ""}`,
  ];
  const parts: Array<KinSpaceOutlinePart> = [];
  const warnings: Array<string> = [];
  const summaryById = new Map((view.summaries ?? []).map((one) => [one.id, one] as const));
  if (view.summaries === undefined) {
    for (const one of view.lists)
      if (one.more > 0)
        warnings.push(
          `${one.list}: only the first ${one.rows.length} are read here; ${one.more} more are left out.`,
        );
  }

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
    const stack: Array<{ readonly block: KinSpaceBlock; readonly depth: number }> = [];
    for (let i = page.blocks.length - 1; i >= 0; i -= 1)
      stack.push({ block: page.blocks[i]!, depth: 0 });
    while (stack.length > 0) {
      const { block, depth } = stack.pop()!;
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
        continue;
      }
      const drawnLater =
        block.type === "list" && block.layout === "calendar"
          ? "calendar"
          : block.type === "slot" && block.slot !== "dealStages"
            ? "drawn"
            : block.type;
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
      const titles = (
        rows: ReadonlyArray<KinSpaceRow>,
        shows: ReadonlyArray<string>,
        totalCount = rows.length,
      ) => {
        if (rows.length === 0) return "";
        const shown = rows.slice(0, TITLES);
        const text = shown.map((row) => titleOf(row, shows)).join("; ");
        return totalCount > shown.length
          ? `${text} (+${totalCount - shown.length}; showing first ${shown.length} of ${totalCount})`
          : text;
      };
      const missing = (
        rows: ReadonlyArray<KinSpaceRow>,
        name: string,
        then: string,
        totalCount = rows.length,
        serverMissing?: ReadonlyArray<{ readonly field: string; readonly count: number }>,
      ) => {
        const fromServer = serverMissing?.find((one) => one.field === name)?.count;
        const without =
          fromServer ?? rows.filter((row) => kinSpaceValueKey(row.values[name]) === null).length;
        const note = fieldOf(name)?.note;
        if (without > 0)
          warn(
            `${without} of ${totalCount} have no ${label(name)}${note === undefined ? "" : ` (${note})`}, so ${then}`,
          );
      };
      const grouped = (
        rows: ReadonlyArray<KinSpaceRow>,
        source: KinSpaceSource,
        by: string,
        bucket?: KinSpaceBucket,
      ) =>
        list === undefined
          ? []
          : kinSpaceGroups(source, list.fields, rows, by, context).map((one) => ({
              value:
                one.value === null
                  ? "None"
                  : bucket === undefined
                    ? (valueText(fieldOf(by), one.value) ?? one.value)
                    : kinSpaceBucketText(one.value, bucket),
              rows: one.rows,
            }));

      switch (block.type) {
        case "container": {
          lines.push(
            `${named} · ${block.direction === "row" ? "side by side" : "stacked"}, ${block.blocks.length} parts${block.column === "side" ? " · side column" : ""}`,
          );
          parts.push({ id: block.id, kind: "container", page: page.id, warnings: own });
          for (let i = block.blocks.length - 1; i >= 0; i -= 1)
            stack.push({ block: block.blocks[i]!, depth: depth + 1 });
          continue;
        }
        case "list": {
          // As screens draw a row: named by its title first, then the other columns.
          const row = list === undefined ? undefined : kinSpaceRowColumns(block, list.fields);
          const columns = row === undefined ? block.columns : [row.name, ...row.rest];
          const shows = columns.map(label);
          const second = row?.rest[0];
          if (row !== undefined && second !== undefined && block.columns[0] !== row.name)
            warn(
              `rows always start with their name (${label(row.name)}); ${label(second)} shows second`,
            );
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
            continue;
          }
          const summary = summaryById.get(block.id);
          const rows =
            summary?.sampleRows ??
            kinSpaceSourceRows(block.source, list.fields, list.rows, context);
          const count = summary?.count ?? rows.length;
          const total =
            block.total === undefined
              ? undefined
              : sumText(
                  summary?.sums ?? kinSpaceAggregate({ op: "sum", field: block.total }, rows),
                );
          const sort =
            block.source.sort === undefined
              ? ""
              : ` · sorted ${label(block.source.sort.field)} ${block.source.sort.dir === "desc" ? "↓" : "↑"}`;
          const group = block.groupBy;
          lines.push(
            `${named} · ${block.layout}${group === undefined ? "" : ` by ${label(group)}`} of ${block.source.list} · ${count} this person can see${sort}${total === undefined ? "" : ` · total ${total}`} · shows ${shows.join(", ")}`,
          );
          const groups =
            group === undefined
              ? undefined
              : summary?.groups !== undefined
                ? summary.groups.map((one) => {
                    const labelValue =
                      one.value === null
                        ? "None"
                        : (valueText(fieldOf(group), one.value) ?? one.value);
                    const sample =
                      one.sampleRows ??
                      rows.filter((row) => kinSpaceValueKey(row.values[group]) === one.value);
                    return { value: labelValue, count: one.count, rows: sample };
                  })
                : grouped(rows, block.source, group).map((one) => ({
                    value: one.value,
                    count: one.rows.length,
                    rows: one.rows,
                  }));
          if (groups === undefined) {
            const listed = titles(rows, columns, count);
            if (listed !== "") lines.push(`${pad}    ${listed}`);
          } else
            for (const one of groups)
              lines.push(
                `${pad}    ${one.value} ${one.count}${one.rows.length === 0 ? "" : `: ${titles(one.rows, columns.slice(0, 1), one.count)}`}`,
              );
          if (block.total !== undefined)
            missing(rows, block.total, "they add nothing to the total", count, summary?.missing);
          if (block.layout === "calendar")
            missing(rows, block.dateField, "they aren't on it", count, summary?.missing);
          if (block.layout === "board")
            missing(rows, block.groupBy, "they sit under None", count, summary?.missing);
          parts.push({
            id: block.id,
            kind: "list",
            page: page.id,
            layout: block.layout,
            count,
            ...(groups === undefined
              ? {}
              : { groups: groups.map((one) => ({ value: one.value, count: one.count })) }),
            shows,
            ...(total === undefined ? {} : { value: total }),
            warnings: own,
          });
          continue;
        }
        case "figure":
        case "chart": {
          const what = block.agg.op === "count" ? "count" : `sum of ${label(block.agg.field)}`;
          if (list === undefined) {
            lines.push(`${named} · ${what} of ${block.source.list}`);
            parts.push({ id: block.id, kind: block.type, page: page.id, warnings: own });
            continue;
          }
          const rows = kinSpaceSourceRows(block.source, list.fields, list.rows, context);
          const summary = summaryById.get(block.id);
          const count = summary?.count ?? rows.length;
          const currency = summary?.currency ?? kinSpaceCurrencyOf(block.agg, list.rows);
          const value = sumText(summary?.sums ?? kinSpaceAggregate(block.agg, rows, currency));
          const along = block.type === "chart" ? block.axis : block.groupBy;
          const bucket =
            along === undefined || fieldOf(along)?.kind !== "date"
              ? undefined
              : (summary?.bucket ?? kinSpaceDateBucket(rows, along));
          lines.push(
            `${named} · ${what} of ${block.source.list}${along === undefined ? "" : ` by ${label(along)}${bucket === undefined ? "" : `, per ${bucket}`}`} · ${value} over ${count}`,
          );
          const groups =
            along === undefined
              ? undefined
              : summary?.groups !== undefined
                ? summary.groups.map((one) => ({
                    value:
                      one.value === null
                        ? "None"
                        : bucket === undefined
                          ? (valueText(fieldOf(along), one.value) ?? one.value)
                          : kinSpaceBucketText(one.value, bucket),
                    count: one.count,
                    amount: sumText(one.sums ?? [{ amount: one.count, currency: null }]),
                  }))
                : grouped(rows, block.source, along, bucket).map((one) => ({
                    value: one.value,
                    count: one.rows.length,
                    amount: sumText(kinSpaceAggregate(block.agg, one.rows, currency)),
                  }));
          if (groups !== undefined)
            lines.push(`${pad}    ${groups.map((one) => `${one.value} ${one.amount}`).join("; ")}`);
          if (block.agg.op === "sum")
            missing(rows, block.agg.field, "they add nothing", count, summary?.missing);
          parts.push({
            id: block.id,
            kind: block.type,
            page: page.id,
            count,
            value,
            ...(groups === undefined
              ? {}
              : { groups: groups.map((one) => ({ value: one.value, count: one.count })) }),
            warnings: own,
          });
          continue;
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
          continue;
        }
        case "record": {
          const shows = block.fields.map(label);
          lines.push(`${named} of ${block.list} · ${shows.join(", ")}`);
          parts.push({ id: block.id, kind: "record", page: page.id, shows, warnings: own });
          continue;
        }
        case "slot": {
          lines.push(`${named} · ${block.slot}`);
          parts.push({ id: block.id, kind: "slot", page: page.id, warnings: own });
          continue;
        }
      }
    }
  }
  for (const warning of warnings) lines.push(`! ${warning}`);
  lines.push(PHONE);
  return { text: lines.join("\n"), parts, warnings };
}
