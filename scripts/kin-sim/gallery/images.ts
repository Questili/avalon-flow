// @effect-diagnostics nodeBuiltinImport:off - writes thumbnails, difference pictures and contact sheets beside a run.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import sharp, { type OverlayOptions } from "sharp";

import type { Capture } from "./run.ts";

export const ASSETS = "gallery-assets";
const THUMB_WIDTH = 360;
/** Per channel, out of 255; the look book's rendering noise (`scripts/kin-lookbook/compare.ts`). */
const NOISE = 16;

export const slugOf = (key: string) => key.replaceAll(/[^A-Za-z0-9._-]+/g, "__");

export async function pool<T, R>(
  items: ReadonlyArray<T>,
  limit: number,
  work: (item: T) => Promise<R>,
) {
  const results: Array<R> = Array.from({ length: items.length });
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const at = next++;
      results[at] = await work(items[at]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

export interface Picture {
  readonly shot: string | null;
  readonly thumb: string | null;
  readonly width: number;
  readonly height: number;
}

const fresh = (made: string, from: string) =>
  NodeFS.existsSync(made) && NodeFS.statSync(made).mtimeMs >= NodeFS.statSync(from).mtimeMs;

/** A small copy of each shot for the grid; made again only when the shot is newer. */
export async function thumbnails(runDir: string, captures: ReadonlyArray<Capture>) {
  const out = NodePath.join(runDir, ASSETS, "thumbs");
  NodeFS.mkdirSync(out, { recursive: true });
  const pictures = await pool(captures, 8, async (capture): Promise<Picture> => {
    const shot = NodePath.join(runDir, capture.dir, "shot.png");
    if (!NodeFS.existsSync(shot)) return { shot: null, thumb: null, width: 0, height: 0 };
    const thumb = NodePath.join(out, `${slugOf(capture.key)}.webp`);
    const meta = await sharp(shot).metadata();
    if (!fresh(thumb, shot))
      await sharp(shot)
        .resize({ width: THUMB_WIDTH, withoutEnlargement: true })
        .webp({ quality: 78 })
        .toFile(thumb);
    return {
      shot: `${capture.dir}/shot.png`,
      thumb: `${ASSETS}/thumbs/${slugOf(capture.key)}.webp`,
      width: meta.width ?? 0,
      height: meta.height ?? 0,
    };
  });
  return new Map(captures.map((capture, at) => [capture.key, pictures[at]!]));
}

export interface Raw {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

const rawOf = async (path: string): Promise<Raw> => {
  const { data, info } = await sharp(path)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data: new Uint8Array(data) };
};

/** Share of pixels that differ beyond rendering noise, and a picture: the new shot faded to grey with the changes in magenta. */
export function diffPicture(
  a: Raw,
  b: Raw,
): { readonly share: number; readonly picture: Raw | null } {
  if (a.width !== b.width || a.height !== b.height) return { share: 1, picture: null };
  const picture = new Uint8Array(b.data.length);
  let differing = 0;
  for (let at = 0; at < b.data.length; at += 4) {
    const changed =
      Math.abs(a.data[at]! - b.data[at]!) > NOISE ||
      Math.abs(a.data[at + 1]! - b.data[at + 1]!) > NOISE ||
      Math.abs(a.data[at + 2]! - b.data[at + 2]!) > NOISE ||
      Math.abs(a.data[at + 3]! - b.data[at + 3]!) > NOISE;
    if (changed) {
      differing++;
      picture.set([236, 0, 140, 255], at);
    } else {
      const grey = Math.round(
        (b.data[at]! * 0.3 + b.data[at + 1]! * 0.59 + b.data[at + 2]! * 0.11) * 0.25 + 190,
      );
      picture.set([grey, grey, grey, 255], at);
    }
  }
  return {
    share: differing / (b.width * b.height),
    picture: { width: b.width, height: b.height, data: picture },
  };
}

export interface Against {
  /** The other run's shot, relative to this run. */
  readonly shot: string;
  readonly diff: string | null;
  readonly share: number;
}

/** Each capture against the same capture of another run. */
export async function compareRuns(
  runDir: string,
  otherDir: string,
  captures: ReadonlyArray<Capture>,
  otherCaptures: ReadonlyArray<Capture>,
) {
  const out = NodePath.join(runDir, ASSETS, "diff");
  NodeFS.mkdirSync(out, { recursive: true });
  const others = new Map(otherCaptures.map((one) => [one.key, one]));
  const results = await pool(captures, 4, async (capture): Promise<Against | null> => {
    const other = others.get(capture.key);
    if (other === undefined) return null;
    const mine = NodePath.join(runDir, capture.dir, "shot.png");
    const theirs = NodePath.join(otherDir, other.dir, "shot.png");
    if (!NodeFS.existsSync(mine) || !NodeFS.existsSync(theirs)) return null;
    const { share, picture } = diffPicture(await rawOf(theirs), await rawOf(mine));
    let diff: string | null = null;
    if (picture !== null && share > 0) {
      diff = `${ASSETS}/diff/${slugOf(capture.key)}.png`;
      await sharp(Buffer.from(picture.data), {
        raw: { width: picture.width, height: picture.height, channels: 4 },
      })
        .png()
        .toFile(NodePath.join(runDir, diff));
    }
    return {
      shot: NodePath.relative(runDir, theirs).split(NodePath.sep).join("/"),
      diff,
      share,
    };
  });
  return new Map(captures.map((capture, at) => [capture.key, results[at]!]));
}

const escapeXml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

export const SHEET_WIDTH = 2000;
export const SHEET_CELLS = 12;
const PAD = 20;
const HEADER = 76;
const LABEL = 64;

export interface Sheet {
  readonly file: string;
  readonly screen: string;
  readonly surface: string;
  readonly size: string;
  readonly keys: ReadonlyArray<string>;
}

/** One sheet per screen, surface and size, at most twelve states each, labelled so a model reading the picture knows which is which. */
export function planSheets(
  captures: ReadonlyArray<Capture>,
  pictures: ReadonlyMap<string, Picture>,
) {
  const groups = new Map<string, Array<Capture>>();
  for (const capture of captures) {
    if (pictures.get(capture.key)?.shot == null) continue;
    const id = `${capture.screen}\u0000${capture.surface}\u0000${capture.size}`;
    groups.set(id, [...(groups.get(id) ?? []), capture]);
  }
  const sheets: Array<{
    sheet: Sheet;
    captures: ReadonlyArray<Capture>;
    part: number;
    parts: number;
  }> = [];
  for (const group of groups.values()) {
    const parts = Math.ceil(group.length / SHEET_CELLS);
    for (let part = 0; part < parts; part++) {
      const slice = group.slice(part * SHEET_CELLS, (part + 1) * SHEET_CELLS);
      const first = slice[0]!;
      sheets.push({
        sheet: {
          file: `sheets/${first.screen
            .toLowerCase()
            .replaceAll(/[^a-z0-9]+/g, "-")
            .replaceAll(
              /^-|-$/g,
              "",
            )}--${first.surface}-${first.size}${parts > 1 ? `-${part + 1}` : ""}.png`,
          screen: first.screen,
          surface: first.surface,
          size: first.size,
          keys: slice.map((one) => one.key),
        },
        captures: slice,
        part,
        parts,
      });
    }
  }
  return sheets;
}

const severityLine = (capture: Capture) => {
  const parts = (["high", "medium", "low"] as const)
    .filter((severity) => capture.counts[severity] > 0)
    .map((severity) => `${capture.counts[severity]} ${severity}`);
  return parts.length === 0 ? (capture.kitMissing ? "no kit" : "no findings") : parts.join(", ");
};

export async function writeSheets(
  runDir: string,
  captures: ReadonlyArray<Capture>,
  pictures: ReadonlyMap<string, Picture>,
  commit: string,
) {
  const sheetsDir = NodePath.join(runDir, "sheets");
  NodeFS.mkdirSync(sheetsDir, { recursive: true });
  for (const old of NodeFS.readdirSync(sheetsDir))
    if (old.endsWith(".png")) NodeFS.rmSync(NodePath.join(sheetsDir, old));
  const planned = planSheets(captures, pictures);
  await pool(planned, 3, async ({ sheet, captures: cells, part, parts }) => {
    const shapes = cells.map((one) => pictures.get(one.key)!);
    const aspect = Math.max(...shapes.map((one) => one.height / Math.max(1, one.width)));
    const columns = aspect < 1 ? Math.min(3, cells.length) : 6;
    const cellWidth = Math.floor((SHEET_WIDTH - PAD * (columns + 1)) / columns);
    const imageHeight = Math.round(cellWidth * aspect);
    const rows = Math.ceil(cells.length / columns);
    const height = HEADER + rows * (imageHeight + LABEL + PAD) + PAD;
    const composites: Array<OverlayOptions> = [];
    const labels: Array<string> = [];
    await Promise.all(
      cells.map(async (capture, at) => {
        const x = PAD + (at % columns) * (cellWidth + PAD);
        const y = HEADER + Math.floor(at / columns) * (imageHeight + LABEL + PAD);
        const input = await sharp(NodePath.join(runDir, capture.dir, "shot.png"))
          .resize({ width: cellWidth, height: imageHeight, fit: "contain", background: "#e4e4e7" })
          .png()
          .toBuffer();
        composites.push({ input, left: x, top: y });
        const warn = capture.counts.high > 0 ? "#b91c1c" : "#52525b";
        labels.push(
          `<rect x="${x - 1}" y="${y - 1}" width="${cellWidth + 2}" height="${imageHeight + 2}" fill="none" stroke="#d4d4d8"/>`,
          `<text x="${x}" y="${y + imageHeight + 24}" font-size="20" font-weight="700" fill="#18181b">${at + 1}. ${escapeXml(capture.state)}</text>`,
          `<text x="${x}" y="${y + imageHeight + 48}" font-size="15" fill="${warn}">${escapeXml(`${capture.theme}, ${capture.role}, ${severityLine(capture)}`)}</text>`,
        );
      }),
    );
    const title = `${sheet.screen}: ${sheet.surface} ${sheet.size}${parts > 1 ? `, sheet ${part + 1} of ${parts}` : ""}`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SHEET_WIDTH}" height="${height}" font-family="Helvetica, Arial, sans-serif">
<text x="${PAD}" y="44" font-size="30" font-weight="700" fill="#18181b">${escapeXml(title)}</text>
<text x="${SHEET_WIDTH - PAD}" y="44" font-size="18" text-anchor="end" fill="#71717a">${escapeXml(`run ${commit}, ${cells.length} states`)}</text>
${labels.join("\n")}
</svg>`;
    await sharp({ create: { width: SHEET_WIDTH, height, channels: 4, background: "#ffffff" } })
      .composite([...composites, { input: Buffer.from(svg), left: 0, top: 0 }])
      .png({ compressionLevel: 8 })
      .toFile(NodePath.join(runDir, sheet.file));
  });
  const sheets = planned.map((one) => one.sheet);
  const byKey = new Map(captures.map((one) => [one.key, one]));
  const index = [
    `# Contact sheets, run ${commit}`,
    "",
    "Each sheet shows one screen on one surface and size; cells are numbered left to right, top to bottom.",
    "",
    ...sheets.flatMap((sheet) => [
      `## ${sheet.file}`,
      "",
      ...sheet.keys.map((key, at) => {
        const one = byKey.get(key)!;
        return `${at + 1}. ${one.state} (${one.theme}, ${one.role}): \`${key}\`, ${severityLine(one)}`;
      }),
      "",
    ]),
  ].join("\n");
  NodeFS.writeFileSync(NodePath.join(runDir, "sheets", "index.md"), index);
  return sheets;
}
