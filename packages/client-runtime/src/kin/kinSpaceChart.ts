import {
  kinChartProblem,
  kinSpaceBucketText,
  type KinChartSpec,
  type KinSpaceChart,
} from "@t3tools/contracts";
import type { M } from "gt-i18n";

import { kinChartView, type KinChartView } from "./kinChart.ts";
import { KIN_SPACE_COPY, kinSpaceBlockTitle } from "./kinSpace.ts";
import { groupName, summaryOf, type KinSpaceDisplay } from "./kinSpaceDisplay.ts";

/** The host groups the full source for this reader. A page of rows cannot replace that summary. */
export function kinSpaceCharts(
  kit: KinSpaceDisplay & { readonly m: M },
  block: KinSpaceChart,
  unread: string,
): ReadonlyArray<KinChartView> | string {
  const list = kit.view.lists.find((one) => one.list === block.source.list);
  if (!list) return unread;
  const summary = summaryOf(kit, block.id);
  if (!summary) return kit.m(KIN_SPACE_COPY.loadFailed);
  if (!summary.count) return kit.m(KIN_SPACE_COPY.nothing);
  if (summary.unseen) return kit.m(KIN_SPACE_COPY.none);
  const { groups, bucket } = summary;
  if (!groups?.length) return kit.m(KIN_SPACE_COPY.loadFailed);

  const { agg } = block;
  const axis = list.fields.find((field) => field.name === block.axis);
  const field = agg.op === "sum" ? list.fields.find((one) => one.name === agg.field) : undefined;
  if (!axis || (agg.op === "sum" && !field)) return unread;
  const labelType =
    (bucket === "day" || bucket === "month") && groups.every((one) => one.value !== null)
      ? bucket
      : "category";
  const labels = groups.map(({ value }) => {
    if (value === null || !bucket) return groupName(kit, axis, value);
    return labelType === "category" ? kinSpaceBucketText(value, bucket) : value;
  });
  const currencies = new Set(
    agg.op === "count"
      ? [null]
      : groups.flatMap((group) =>
          group.unseen ? [] : (group.sums ?? []).map((sum) => sum.currency),
        ),
  );
  const charts: KinChartView[] = [];
  for (const currency of currencies) {
    if (field?.kind === "money" && currency === null) continue;
    const values = groups.map((group) => {
      if (agg.op === "count") return group.count;
      if (group.unseen) return null;
      return group.sums?.find((one) => one.currency === currency)?.amount ?? null;
    });
    const title = kinSpaceBlockTitle(block);
    const spec: KinChartSpec = {
      chart: block.chart,
      title: currencies.size > 1 ? `${title} · ${currency}` : title,
      caption: field?.note ?? null,
      unit: currency === null ? { kind: "count" } : { kind: "money", currency },
      labelType,
      labels,
      series: [{ name: field?.label ?? kit.m(KIN_SPACE_COPY.count), values }],
      comparison: null,
      valueLabels: true,
    };
    if (kinChartProblem(spec)) return kit.m(KIN_SPACE_COPY.drawFailed);
    charts.push(kinChartView(spec));
  }
  return charts.length ? charts : kit.m(KIN_SPACE_COPY.none);
}
