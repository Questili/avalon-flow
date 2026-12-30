import {
  AvalonChartColor,
  AvalonChartKind,
  AvalonChartLabelType,
  AvalonChartScatter,
  AvalonChartSeries,
  AvalonChartTarget,
  AvalonChartUnit,
  avalonChartProblem,
  type AvalonChartCardState,
} from "@t3tools/contracts/avalonChart";
import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import { AvalonTrimmedText } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { oneLine as line } from "../text.ts";
import { knownArguments } from "../mcp/knownArguments.ts";

const ChartSeriesInput = knownArguments("Chart series", AvalonChartSeries);
const ScatterSeries = AvalonChartScatter.fields.series.value;
const ScatterPoint = ScatterSeries.fields.points.value;
const ScatterInput = knownArguments(
  "Scatter",
  Schema.Struct({
    ...AvalonChartScatter.fields,
    xUnit: Schema.optional(AvalonChartUnit),
    series: Schema.Array(
      knownArguments(
        "Scatter series",
        Schema.Struct({
          ...ScatterSeries.fields,
          points: Schema.Array(knownArguments("Scatter point", ScatterPoint)),
        }),
      ),
    ),
  }),
);

/**
 * What `avalon_chart` takes. Only shapes are checked here: `chartCardState` applies every limit, so
 * a refusal can say how to fix the call.
 */
export const ChartInput = Schema.Struct({
  chart: AvalonChartKind,
  title: Schema.String,
  unit: AvalonChartUnit,
  labels: Schema.optional(Schema.Array(Schema.String)),
  labelType: Schema.optional(AvalonChartLabelType),
  series: Schema.optional(Schema.Array(ChartSeriesInput)),
  comparison: Schema.optional(knownArguments("Chart comparison", AvalonChartSeries)),
  caption: Schema.optional(Schema.String),
  colors: Schema.optional(Schema.Array(Schema.NullOr(AvalonChartColor))),
  target: Schema.optional(knownArguments("Chart target", AvalonChartTarget)),
  valueLabels: Schema.optional(Schema.Boolean),
  scatter: Schema.optional(ScatterInput),
});
export type ChartInput = typeof ChartInput.Type;
export const ChartResult = Schema.Union([
  Schema.Struct({ widgetId: AvalonTrimmedText, messageId: AvalonTrimmedText, next: Schema.String }),
  Schema.Struct({ figure: AvalonTrimmedText, next: Schema.String }),
]);

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const currencies: ReadonlySet<string> = new Set(Intl.supportedValuesOf("currency"));
// JSON has no negative zero, and a chart has no use for one.
const plain = (value: number | null) => (value === null ? null : value + 0);
const series = (one: AvalonChartSeries): AvalonChartSeries => ({
  name: line(one.name),
  values: one.values.map(plain),
  ...(one.color === undefined ? {} : { color: one.color }),
});
const scatter = (input: NonNullable<ChartInput["scatter"]>): AvalonChartScatter => ({
  xName: line(input.xName),
  yName: line(input.yName),
  xUnit: input.xUnit ?? { kind: "count" },
  series: input.series.map((one) => ({
    name: line(one.name),
    ...(one.color === undefined ? {} : { color: one.color }),
    points: one.points.map((point) => ({
      x: plain(point.x),
      y: plain(point.y),
      ...(point.label === undefined ? {} : { label: line(point.label) }),
    })),
  })),
});

/** The stored card, or a refusal that tells the agent what to change. */
export const chartCardState = Effect.fn("AvalonChartCard.state")(function* (input: ChartInput) {
  const title = line(input.title);
  if (title === "") return yield* invalid("A chart needs a title that says what it shows.");
  const caption = input.caption === undefined ? "" : line(input.caption);
  const state: AvalonChartCardState = {
    chart: input.chart,
    title,
    caption: caption === "" ? null : caption,
    unit: input.unit,
    labelType: input.labelType ?? "category",
    labels: (input.labels ?? []).map(line),
    series: (input.series ?? []).map(series),
    comparison: input.comparison === undefined ? null : series(input.comparison),
    ...(input.colors === undefined ? {} : { colors: input.colors }),
    ...(input.target === undefined
      ? {}
      : { target: { name: line(input.target.name), value: input.target.value + 0 } }),
    ...(input.valueLabels === true ? { valueLabels: true } : {}),
    ...(input.scatter === undefined ? {} : { scatter: scatter(input.scatter) }),
  };
  const problem = avalonChartProblem(state);
  if (problem !== null) return yield* invalid(problem);
  for (const unit of [state.unit, ...(state.scatter === undefined ? [] : [state.scatter.xUnit])])
    if (unit.kind === "money" && !currencies.has(unit.currency))
      return yield* invalid(
        `"${unit.currency}" is not a currency code: use the ISO 4217 code, such as "USD" or "EUR".`,
      );
  return state;
});
