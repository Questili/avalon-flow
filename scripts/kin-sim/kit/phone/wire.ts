import type { Box, KitFile } from "../../types.ts";

type Edges = readonly [left: number, top: number, right: number, bottom: number];

export interface PhoneMeasurement {
  readonly viewportPoints: readonly [number, number];
  readonly typeCensus: ReadonlyArray<{
    readonly effectiveSizePtEstimate: number | null;
    readonly fontWeight: string | number;
    readonly color?: string;
    readonly count: number;
  }>;
  readonly spacing: {
    readonly leftEdges: Readonly<Record<string, number>>;
    readonly horizontalGaps: Readonly<Record<string, number>>;
    readonly verticalGaps: Readonly<Record<string, number>>;
  };
  readonly targets: ReadonlyArray<{
    readonly label: string;
    readonly visibleBox: Edges;
    readonly hitBox: Edges | null;
  }>;
  readonly layersPaintOrder: ReadonlyArray<{
    readonly host: string;
    readonly box: Edges;
    readonly fill?: string | null;
    readonly opacity: number;
  }>;
  readonly bars: ReadonlyArray<unknown>;
  readonly barsHeightPct: number;
  readonly emptyRectangles: ReadonlyArray<{ readonly box: Edges }>;
  readonly findings: ReadonlyArray<{
    readonly kind: string;
    readonly box: Edges;
    readonly evidence?: string;
    readonly target?: string;
    readonly text?: string;
    readonly texts?: ReadonlyArray<string>;
  }>;
}

const box = ([x, y, right, bottom]: Edges): Box => [x, y, right - x, bottom - y];
const weight = (value: string | number) =>
  value === "bold" ? 700 : value === "normal" ? 400 : Number(value) || 400;
const frequencies = (values: Readonly<Record<string, number>>) =>
  Object.entries(values).map(([px, count]) => ({ px: Number(px), count }));

export function phoneKitFile(kit: PhoneMeasurement): KitFile {
  const [width, height] = kit.viewportPoints;
  return {
    version: 1,
    surface: "phone",
    viewport: { width, height },
    details: kit,
    type: kit.typeCensus.flatMap((entry) =>
      entry.effectiveSizePtEstimate === null
        ? []
        : [
            {
              size: entry.effectiveSizePtEstimate,
              weight: weight(entry.fontWeight),
              color: entry.color ?? "unknown",
              count: entry.count,
            },
          ],
    ),
    spacing: {
      gaps: [...frequencies(kit.spacing.horizontalGaps), ...frequencies(kit.spacing.verticalGaps)],
      leftEdges: frequencies(kit.spacing.leftEdges),
    },
    targets: kit.targets.map((target) => ({
      label: target.label,
      box: box(target.visibleBox),
      ...(target.hitBox === null
        ? { problems: ["Hit area not measured"] }
        : { hit: box(target.hitBox) }),
    })),
    layers: kit.layersPaintOrder.map((layer) => ({
      name: layer.host,
      box: box(layer.box),
      ...(layer.fill == null ? {} : { fill: layer.fill }),
      opacity: layer.opacity,
    })),
    bars: { count: kit.bars.length, heightShare: kit.barsHeightPct / 100 },
    emptyRects: kit.emptyRectangles.map((one) => box(one.box)),
    findings: kit.findings.map((one) => ({
      severity: /clipped|unsafe|keyboard/.test(one.kind)
        ? "high"
        : /small|contrast/.test(one.kind)
          ? "medium"
          : "low",
      kind: one.kind,
      message: [one.kind.replaceAll("-", " "), one.target ?? one.text, one.evidence]
        .filter(Boolean)
        .join(": "),
      box: box(one.box),
    })),
  };
}
