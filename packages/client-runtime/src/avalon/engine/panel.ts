import type {
  AvalonEngineBlockView,
  AvalonEngineCell,
  AvalonEngineFigure,
  AvalonEnginePageView,
} from "@t3tools/contracts/avalonEngine";
import { AVALON_READ_STOPPED, avalonEngineBehindPart } from "@t3tools/contracts/avalonEngine";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import { mSource } from "gt-i18n";

import { formatAvalonChartValue } from "../avalonChart.ts";
import { avalonMonthLabel } from "../avalonDays.ts";
import {
  avalonAmountTexts,
  avalonCellText,
  avalonEngineDay,
  avalonEngineMoment,
  avalonEngineToday,
  avalonEvenMoney,
} from "./cells.ts";
import { AVALON_ENGINE_COPY as COPY, avalonPeriodLabel } from "./copy.ts";
import type {
  AvalonBarsLook,
  AvalonBehindLook,
  AvalonFigureLook,
  AvalonLookContext,
  AvalonPageLook,
  AvalonPanelLook,
  AvalonPlotLook,
} from "./lookTypes.ts";

const FIGURE_PLACES = 2;
/** Numbers beside the first that a page starts with; the rest wait in its menu. */
const MOST_BESIDE = 5;
const MOST_CHARTS = 2;
/** Up to here a count is drawn as blocks, one for each. */
const MOST_BLOCKS = 8;
/** Names that fit under a row of months or days; past that, every so many are named. */
const MOST_NAMED = 12;
const MONTH = /^\d{4}-\d\d$/;
const DAY = /^\d{4}-\d\d-\d\d$/;

const resolver = (context: AvalonLookContext) => context.m ?? mSource;
const isNothing = (value: AvalonEngineCell) =>
  value === null ||
  value === "" ||
  value === 0 ||
  (typeof value === "object" &&
    value._tag === "money" &&
    value.amounts.every((one) => one.minor === 0));

/** A number opens what it counts. Nothing, and a read that was stopped, have nothing to open. */
const behindLook = (
  lists: AvalonBehindLook["lists"] | undefined,
  value: AvalonEngineCell,
  what: string,
): AvalonBehindLook | null =>
  lists?.[0] === undefined || isNothing(value) || value === AVALON_READ_STOPPED
    ? null
    : { key: lists[0].block, what, lists };

export function avalonFigureLook(
  figure: AvalonEngineFigure,
  context: AvalonLookContext,
): AvalonFigureLook {
  // The label already says what is counted, and one word can't agree with every number.
  // A worked number carries more places than anyone reads at a glance.
  const type =
    figure.type._tag === "number"
      ? {
          _tag: "number" as const,
          ...(figure.type.unit === "%" ? { unit: "%" } : {}),
          ...(figure.type.places !== undefined && figure.type.places <= FIGURE_PLACES
            ? { places: figure.type.places }
            : {}),
        }
      : figure.type;
  const text = avalonCellText(type, figure.value, context);
  const amounts = avalonAmountTexts(figure.value, context);
  const m = resolver(context);
  const period = avalonPeriodLabel(figure.period, m);
  const partly = figure.partly ? m(COPY.someHidden) : null;
  const isCount = figure.type._tag === "number" && figure.type.unit === undefined;
  const of =
    figure.of === undefined
      ? null
      : m(isCount ? COPY.ofYours(figure.of) : COPY.fromYours(figure.of));
  return {
    name: figure.name,
    label: figure.label,
    text,
    each: amounts.length > 0 ? amounts : text === null ? [] : [text],
    period,
    partly,
    of,
    from: figure.from ?? null,
    late: figure.late === true,
    stopped: figure.value === AVALON_READ_STOPPED,
    behind: behindLook(
      figure.behind,
      figure.value,
      [figure.label, period].filter((one) => one !== null).join(": "),
    ),
    spoken: [
      figure.from,
      figure.label,
      period ?? undefined,
      text ?? m(COPY.none),
      of ?? undefined,
      partly ?? undefined,
      figure.late && figure.label !== m(COPY.late) ? m(COPY.late) : undefined,
    ]
      .filter((one) => one !== undefined)
      .join(", "),
  };
}

/** A new year is the one place a row of months needs its year. */
const monthName = (month: string) =>
  `${avalonMonthLabel(month, true).slice(0, 3)}${month.endsWith("-01") ? ` ’${month.slice(2, 4)}` : ""}`;
/** Without its year, which each day of last year would say in January, over the next one's name. */
const dayName = (day: string, { locale }: AvalonLookContext) =>
  formatAvalonWhen(Date.parse(day), "date", { zone: "UTC", locale });
const nextMonth = (month: string) => {
  const [year = 0, number = 1] = month.split("-").map(Number);
  return number === 12 ? `${year + 1}-01` : `${year}-${String(number + 1).padStart(2, "0")}`;
};
const OVER: ReadonlySet<string | undefined> = new Set(["Last month", "7 days ending yesterday"]);
/** Every month from the first that holds something to `now`, so a quiet one is a gap and not left out. */
function monthsBetween(keys: ReadonlyArray<string>, now: string): ReadonlyArray<string> {
  const held = keys.filter((key) => MONTH.test(key)).sort();
  const [first] = held;
  const last = held.at(-1);
  if (first === undefined || last === undefined) return keys;
  const end = last < now ? now : last;
  const all: string[] = [];
  for (let at = first; at <= end; at = nextMonth(at)) all.push(at);
  return [...all, ...keys.filter((key) => !MONTH.test(key))];
}

function barsLook(
  block: Extract<AvalonEngineBlockView, { readonly _tag: "bars" }>,
  given: AvalonLookContext,
): AvalonBarsLook {
  const m = resolver(given);
  const parts = block.series.flatMap((figure) => figure.parts ?? []);
  const context = avalonEvenMoney(
    given,
    parts.map((part) => part.value),
  );
  // A blank part that comes to nothing says nothing. A month does: nothing happened in it.
  const written = [...new Set(parts.map((part) => part.key))].filter(
    (key) => key !== "" || parts.some((part) => part.key === key && !isNothing(part.value)),
  );
  const dated = written.filter((key) => key !== "");
  const isMonths = dated.length > 0 && dated.every((key) => MONTH.test(key));
  const isDays = dated.length > 0 && dated.every((key) => DAY.test(key));
  const upright = isMonths || isDays;
  const keys = isMonths
    ? monthsBetween(
        written,
        // What counts a time that is over has no month after it.
        block.series.every((one) => OVER.has(one.period))
          ? ""
          : avalonEngineToday(given).slice(0, 7),
      )
    : isDays
      ? [...written].sort()
      : // Most have none of most things: a row for each nought hides the few that count.
        written.filter((key) => parts.some((part) => part.key === key && !isNothing(part.value)));
  const names = new Map(parts.map((part) => [part.key, part.label]));
  const labelOf = (key: string) =>
    key === ""
      ? m(upright ? COPY.noDate : COPY.none)
      : (names.get(key) ??
        (MONTH.test(key) ? monthName(key) : DAY.test(key) ? dayName(key, context) : key));
  const fullOf = (key: string) =>
    MONTH.test(key)
      ? avalonMonthLabel(key)
      : DAY.test(key)
        ? avalonEngineDay(key, context, true)
        : labelOf(key);
  const currencies = new Set<string | null>();
  for (const { value } of parts)
    if (typeof value === "number") currencies.add(null);
    else if (value !== null && typeof value === "object" && value._tag === "money")
      for (const one of value.amounts) currencies.add(one.currency);

  const plots = [...currencies].map((currency): AvalonPlotLook => {
    // A count has no place on an amount's scale.
    const series = block.series.filter(
      (one) => (one.type._tag === "money") === (currency !== null),
    );
    const sizeOf = (figure: AvalonEngineFigure, key: string) => {
      const value = figure.parts?.find((part) => part.key === key)?.value;
      if (typeof value === "number") return value;
      return value !== null && typeof value === "object" && value._tag === "money"
        ? (value.amounts.find((one) => one.currency === currency)?.minor ?? 0)
        : 0;
    };
    const sizes = keys.flatMap((key) => series.map((one) => sizeOf(one, key)));
    const most = Math.max(0, ...sizes);
    const least = Math.min(0, ...sizes);
    const isSmallCount =
      currency === null &&
      least === 0 &&
      most <= MOST_BLOCKS &&
      sizes.every((size) => Number.isInteger(size));
    const span = upright ? most - least : Math.max(most, -least);
    const peak = Math.max(...sizes.map(Math.abs));
    // Which Space it is from is worth its room only where two would read the same.
    const nameOf = (one: AvalonEngineFigure) =>
      one.from !== undefined && series.some((other) => other !== one && other.label === one.label)
        ? `${one.from}: ${one.label}`
        : one.label;
    const step = Math.ceil(keys.length / MOST_NAMED);
    const groups = keys.map((key, at) => ({
      key,
      label: labelOf(key),
      // Counted from the newest, which is always named.
      named: !upright || (keys.length - 1 - at) % step === 0,
      bars: series.map((one) => {
        const size = sizeOf(one, key);
        const cell =
          currency === null
            ? size
            : { _tag: "money" as const, amounts: [{ minor: size, currency }] };
        const text = avalonCellText(one.type, cell, context) ?? "";
        const unit =
          currency !== null
            ? ({ kind: "money", currency } as const)
            : one.type._tag === "number" && one.type.unit === "%"
              ? ({ kind: "percent" } as const)
              : ({ kind: "count" } as const);
        return {
          key: one.name,
          text,
          short: formatAvalonChartValue(unit, size, "compact"),
          share: span === 0 ? 0 : size / span,
          blocks: isSmallCount ? size : null,
          peak: size !== 0 && Math.abs(size) === peak,
          behind: behindLook(
            one.behind?.map((list) => ({
              ...list,
              // Each currency's bar stands for its own amounts.
              block: avalonEngineBehindPart(
                list.block,
                key,
                currencies.size > 1 && currency !== null ? currency : undefined,
              ),
            })),
            cell,
            [
              `${nameOf(one)}: ${fullOf(key)}`,
              ...(currencies.size > 1 && currency !== null ? [currency] : []),
            ].join(", "),
          ),
          spoken: [nameOf(one), fullOf(key), text].join(", "),
        };
      }),
    }));
    return {
      key: currency ?? "",
      label: currencies.size > 1 ? currency : null,
      upright,
      blocks: isSmallCount ? most : null,
      step,
      below: upright && span > 0 ? -least / span : 0,
      series: series.map((one) => ({
        name: one.name,
        label: nameOf(one),
        total: avalonCellText(one.type, one.value, context),
        late: one.late === true,
      })),
      // What there is most of leads; time keeps its own order.
      groups: upright
        ? groups
        : [...groups].sort((a, b) => (b.bars[0]?.share ?? 0) - (a.bars[0]?.share ?? 0)),
    };
  });
  // "Months" alone doesn't say of what.
  const [only, another] = block.series;
  const isUnsaid =
    upright &&
    only !== undefined &&
    another === undefined &&
    !block.label.toLocaleLowerCase().includes(only.label.toLocaleLowerCase());
  const notes = new Set([
    ...(isUnsaid ? [only.label] : []),
    ...block.series.flatMap((one) => {
      const look = avalonFigureLook(one, context);
      return [look.period, look.of, look.partly].flatMap((note) => note ?? []);
    }),
  ]);
  return {
    id: block.id,
    label: block.label,
    notes: [...notes],
    plots,
  };
}

/** One bar is a number, and the figures say those: a chart is for telling some apart. */
const comparesSome = (chart: AvalonBarsLook) =>
  chart.plots.some(
    (plot) => plot.groups.filter((one) => one.bars.some((bar) => bar.share !== 0)).length > 1,
  );

/** A page's figures and charts as one panel, or null when they have nothing to say. */
export function avalonPanelLook(
  page: Pick<AvalonEnginePageView, "blocks" | "changed">,
  context: AvalonLookContext,
): AvalonPanelLook | null {
  const figures = page.blocks.flatMap((one) => (one._tag === "figures" ? one.items : []));
  const bars = page.blocks.flatMap((one) => (one._tag === "bars" ? [one] : []));
  const charts = bars
    .map((one) => barsLook(one, context))
    .filter((one) => one.plots.some((plot) => plot.groups.length > 0));
  // A total of nothing says nothing beside one that adds something up, nor above a list or a chart.
  // Alone, they are all the page has to say, and a record's page has no menu to keep them in.
  const isNone = ({ partly, value }: AvalonEngineFigure) => partly !== true && isNothing(value);
  const isAll =
    page.blocks.some((one) => one._tag === "record") ||
    (figures.every(isNone) &&
      charts.length === 0 &&
      !page.blocks.some((one) => one._tag === "list"));
  const said = isAll ? figures : figures.filter((one) => !isNone(one));
  const lookOf = (one: AvalonEngineFigure) => {
    const look = avalonFigureLook(one, context);
    // Which Space it is from is worth its room only where two would read the same.
    return figures.some((other) => other !== one && other.label === one.label)
      ? look
      : { ...look, from: null };
  };
  const looks = said.map(lookOf);
  const block = page.blocks.find((one) => one._tag === "figures" || one._tag === "bars");
  if (block === undefined || (looks.length === 0 && charts.length === 0)) return null;
  const lead =
    looks.find((one, at) => !one.stopped && !isNone(said[at]!)) ??
    looks.find((one) => !one.stopped) ??
    null;
  // What each is a part of, and that it leaves some out, is said once: by the first it is so for.
  const told = new Set<string | null>([null]);
  const first = (note: string | null) => {
    if (told.has(note)) return null;
    told.add(note);
    return note;
  };
  const once = (one: AvalonFigureLook): AvalonFigureLook => ({
    ...one,
    of: first(one.of),
    partly: first(one.partly),
  });
  const m = resolver(context);
  const leading = lead === null ? null : once(lead);
  return {
    _tag: "panel",
    id: block.id,
    lead: leading,
    rest: looks.filter((one) => one !== lead).map(once),
    none: figures.filter((one) => !said.includes(one)).map((one) => once(lookOf(one))),
    charts: charts.map((one) => ({
      ...one,
      notes: one.notes.filter((note) => !told.has(note)),
    })),
    fresh:
      page.changed === undefined
        ? null
        : [
            m(
              page.changed.by === undefined
                ? COPY.lastChanged
                : page.changed.by.id === context.me
                  ? COPY.lastChangedByYou
                  : COPY.lastChangedBy(page.changed.by.name),
            ),
            avalonEngineMoment(page.changed.at, context),
          ].join(" · "),
  };
}

/** Said already by the last bar of a chart beside it: "Received this month" by Received by month. */
const inChart = (charts: ReadonlyArray<AvalonBarsLook>) => {
  const months = new Set(
    charts.flatMap(({ plots }) =>
      plots.flatMap(({ series }) =>
        series.flatMap(({ name }) => (name.endsWith(" by month") ? [name.split(" ")[0]] : [])),
      ),
    ),
  );
  return ({ name }: AvalonFigureLook) => {
    const [figure, how, period] = name.split(" ");
    return how === "in" && period === "this_month" && months.has(figure);
  };
};

/**
 * The page with what its panel starts with: what is late or couldn't be read first, then the rest as far
 * as they say something of their own. `held` is how many wait in the page's menu. A figure counts
 * everything, whatever a search finds, so none stands above what it found. A record's own page has no
 * such menu, so it keeps all of its own.
 */
export function avalonPanelShown(
  look: AvalonPageLook,
  asked: { readonly all?: boolean; readonly searching?: boolean } = {},
): { readonly look: AvalonPageLook; readonly held: number } {
  const panel = look.blocks.find((one) => one._tag === "panel");
  if (panel === undefined || look.blocks.some((one) => one._tag === "record"))
    return { look, held: 0 };
  const put = (next: AvalonPanelLook | null): AvalonPageLook => ({
    ...look,
    blocks: look.blocks.flatMap((one) => (one !== panel ? [one] : next === null ? [] : [next])),
  });
  const whole = put({ ...panel, rest: [...panel.rest, ...panel.none] });
  // With nothing below it, the panel is all there is to the page.
  if (!look.blocks.some((one) => one._tag === "list"))
    return { look: asked.all === true ? whole : look, held: panel.none.length };
  if (asked.searching === true) return { look: put(null), held: 0 };
  const charts = panel.charts.filter(comparesSome).slice(0, MOST_CHARTS);
  const isCharted = inChart(charts);
  const wanted = panel.rest.filter((one) => one.late || one.stopped || !isCharted(one));
  const kept = new Set(
    [
      ...wanted.filter((one) => one.late || one.stopped),
      ...wanted.filter((one) => !one.late && !one.stopped),
    ].slice(0, MOST_BESIDE),
  );
  const rest = panel.rest.filter((one) => kept.has(one));
  const held =
    panel.rest.length - rest.length + panel.none.length + panel.charts.length - charts.length;
  if (asked.all === true) return { look: whole, held };
  const isEmpty = panel.lead === null && rest.length === 0 && charts.length === 0;
  return { look: put(isEmpty ? null : { ...panel, rest, charts }), held };
}
