// oxlint-disable effecttsgo/node-builtin-import -- matches the exact upstream asset silhouettes against screenshots.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import sharp from "sharp";
import { ROOT } from "../../kin-verify/instance.ts";

export interface BrandRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface MarkRegion {
  readonly element: string;
  readonly rect: BrandRect;
}

export function upstreamWordmark() {
  const source = NodeFS.readFileSync(
    NodePath.join(ROOT, "apps/web/src/components/T3Wordmark.tsx"),
    "utf8",
  );
  const viewBox = source.match(/viewBox="([^"]+)"/)?.[1];
  const d = source.match(/\bd="([^"]+)"/)?.[1];
  if (!viewBox || !d)
    throw new Error("Upstream wordmark changed shape; update the reference reader");
  return { viewBox, d };
}

const luminance = (data: Buffer, offset: number) =>
  data[offset]! * 0.2126 + data[offset + 1]! * 0.7152 + data[offset + 2]! * 0.0722;

function normalise(values: ReadonlyArray<number>) {
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
  const length = Math.sqrt(values.reduce((sum, v) => sum + (v - mean) ** 2, 0));
  if (length < Math.sqrt(values.length) * 5) return undefined;
  return values.map((v) => (v - mean) / length);
}

const rasterAssets = [
  ["apps/web/public", /^(?:apple-touch-icon|favicon-\d+x\d+|icon-\d+x\d+)\.png$/],
  ["assets/dev", /^blueprint-web-.*\.png$/],
  ["assets/prod", /^t3-black-web-.*\.png$/],
] as const;

function references() {
  return rasterAssets.flatMap(([folder, include]) =>
    NodeFS.readdirSync(NodePath.join(ROOT, folder))
      .filter((name) => include.test(name))
      .map((name) => ({
        asset: `${folder}/${name}`,
        image: NodeFS.readFileSync(NodePath.join(ROOT, folder, name)),
      })),
  );
}

let rasters: ReturnType<typeof references> | undefined;
const templates = new Map<
  string,
  Promise<
    ReadonlyArray<{
      asset: string;
      positiveOnly: boolean;
      values: ReadonlyArray<number>;
    }>
  >
>();

function referenceTemplates(width: number, height: number, aspect: number) {
  const key = `${width}x${height}:${Math.round(aspect * 100)}`;
  const cached = templates.get(key);
  if (cached) return cached;
  const wordmark = upstreamWordmark();
  const [svgX, svgY, svgWidth, svgHeight] = wordmark.viewBox.split(/\s+/).map(Number) as [
    number,
    number,
    number,
    number,
  ];
  const svgAspect = svgWidth / svgHeight;
  const fittedWidth = Math.max(svgWidth, svgHeight * aspect);
  const fittedHeight = Math.max(svgHeight, svgWidth / aspect);
  const viewBox = [
    svgX - (fittedWidth - svgWidth) / 2,
    svgY - (fittedHeight - svgHeight) / 2,
    fittedWidth,
    fittedHeight,
  ].join(" ");
  // With a square view box the mark can still be centered and letterboxed by SVG.
  const mark = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" preserveAspectRatio="none" viewBox="${viewBox}"><path d="${wordmark.d}" fill="white"/></svg>`,
  );
  const candidates = [
    ...(Math.abs(aspect / svgAspect - 1) <= 0.16 || Math.abs(aspect - 1) <= 0.12
      ? [{ asset: "apps/web/src/components/T3Wordmark.tsx", image: mark, positiveOnly: false }]
      : []),
    ...(Math.abs(aspect - 1) <= 0.12
      ? (rasters ??= references()).map((r) => ({ ...r, positiveOnly: true }))
      : []),
  ];
  const pending = Promise.all(
    candidates.map(async ({ asset, image, positiveOnly }) => {
      const data = await sharp(image)
        .resize(width, height, { fit: "fill" })
        .ensureAlpha()
        .raw()
        .toBuffer();
      return (positiveOnly ? [0, 255] : [0]).flatMap((background) => {
        const values = normalise(
          Array.from({ length: width * height }, (_, i) => {
            const a = data[i * 4 + 3]! / 255;
            return luminance(data, i * 4) * a + background * (1 - a);
          }),
        );
        return values ? [{ asset, positiveOnly, values }] : [];
      });
    }),
  ).then((results) => results.flat());
  if (templates.size >= 256) templates.clear();
  templates.set(key, pending);
  return pending;
}

export async function matchUpstreamMarks(shot: Buffer, regions: ReadonlyArray<MarkRegion>) {
  const { data, info } = await sharp(shot)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const findings = [];
  for (const { rect, element } of regions) {
    const left = Math.round(rect.x);
    const top = Math.round(rect.y);
    const right = Math.round(rect.x + rect.width);
    const bottom = Math.round(rect.y + rect.height);
    if (left < 0 || top < 0 || right > info.width || bottom > info.height) continue;
    const w = right - left;
    const h = bottom - top;
    if (w < 9 || h < 9) continue;
    const width = Math.min(w, 48);
    const height = Math.min(h, 48);
    const refs = await referenceTemplates(width, height, w / h);
    if (!refs.length) continue;
    const values = normalise(
      Array.from({ length: width * height }, (_, i) => {
        const y = top + Math.floor(((Math.floor(i / width) + 0.5) * h) / height);
        const x = left + Math.floor((((i % width) + 0.5) * w) / width);
        return luminance(data, (y * info.width + x) * 4);
      }),
    );
    if (!values) continue;
    let best: { asset: string; similarity: number } | undefined;
    for (const ref of refs) {
      const correlation = values.reduce((sum, v, i) => sum + v * ref.values[i]!, 0);
      const similarity = ref.positiveOnly ? correlation : Math.abs(correlation);
      if (similarity >= (ref.positiveOnly ? 0.94 : 0.81) && similarity > (best?.similarity ?? 0))
        best = { asset: ref.asset, similarity };
    }
    if (best) findings.push({ kind: "image" as const, element, rect, ...best });
  }
  return findings;
}
