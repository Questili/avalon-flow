// oxlint-disable effecttsgo/node-builtin-import -- builds a labeled evidence PNG from local screenshots.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import sharp, { type OverlayOptions } from "sharp";
import type { SessionPaths } from "./journal.ts";
import { hostAudit } from "../capture/host-audit.ts";
import { taskPictures, validId } from "./tasks.ts";

const xml = (value: string) =>
  value
    .replace(
      /[<>&"']/g,
      (char) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[char]!,
    )
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "\uFFFD");

const wrap = (text: string) =>
  text.split(/\r?\n/).flatMap((line) => {
    const lines: string[] = [];
    let current = "";
    for (const word of line.split(/\s+/)) {
      if (current && current.length + word.length + 1 > 56) {
        lines.push(current);
        current = "";
      }
      if (word.length > 56) {
        const parts = word.match(/.{1,56}/gu) ?? [];
        current = parts.pop() ?? "";
        lines.push(...parts);
      } else current += (current ? " " : "") + word;
    }
    return [...lines, current];
  });

type Entries = Awaited<ReturnType<typeof taskPictures>>[number]["entries"];
const imageWidth = 640;
const imageHeight = (after: Entries[number]["after"]) =>
  Math.min(1080, Math.round((imageWidth * after.height) / after.width));
const captionLines = (entry: Entries[number]) => {
  const lines = entry.expect === null ? [] : wrap(entry.expect);
  return lines.length > 12 ? [...lines.slice(0, 11), "(More in the journal.)"] : lines;
};
const cellHeight = (entry: Entries[number]) =>
  imageHeight(entry.after) + 29 + captionLines(entry).length * 21;

export async function writeSheet(paths: SessionPaths, id: string) {
  if (!validId(id)) throw new Error("Invalid task ID");
  const attempts = await taskPictures(paths, id);
  const files: string[] = [];
  const audit = attempts.some(({ entries }) => entries.some(({ after }) => after.unit))
    ? await hostAudit()
    : undefined;
  for (const { attempt, entries } of attempts) {
    let chunk: Entries = [];
    let height = 54;
    let part = 1;
    for (let index = 0; index < entries.length; index += 2) {
      const row = entries.slice(index, index + 2);
      const nextHeight = Math.max(...row.map(cellHeight)) + 20;
      if (height + nextHeight > 6000) {
        files.push(await renderSheet(paths, id, attempt, part++, chunk, audit));
        chunk = [];
        height = 54;
      }
      chunk.push(...row);
      height += nextHeight;
    }
    if (chunk.length) files.push(await renderSheet(paths, id, attempt, part, chunk, audit));
  }
  if (!files.length) throw new Error(`Task ${id} has no after-pictures`);
  return files;
}

async function renderSheet(
  paths: SessionPaths,
  id: string,
  attempt: number,
  part: number,
  entries: Entries,
  audit?: Awaited<ReturnType<typeof hostAudit>>,
) {
  const pad = 20;
  const columns = Math.min(entries.length, 2);
  const width = columns * imageWidth + (columns + 1) * pad;
  const composites: OverlayOptions[] = [];
  const labels: string[] = [
    `<text x="${pad}" y="34" font-size="21" font-weight="bold">${xml(id)} · Attempt ${attempt} · Part ${part}</text>`,
  ];
  let y = 54;
  for (let row = 0; row < entries.length; row += columns) {
    let rowHeight = 0;
    for (let column = 0; column < columns; column++) {
      const entry = entries[row + column];
      if (!entry) break;
      const x = pad + column * (imageWidth + pad);
      const { after, pointer } = entry;
      if (
        NodePath.dirname(after.picture) !== paths.truthDir ||
        !NodePath.basename(after.picture).startsWith(NodePath.basename(paths.dir) + "-") ||
        !/^\d+-(before|after)\.png$/.test(
          NodePath.basename(after.picture).slice(NodePath.basename(paths.dir).length + 1),
        )
      )
        throw new Error("Picture is outside this session");
      const height = imageHeight(after);
      const scaledWidth = Math.round((height * after.width) / after.height);
      const input = await sharp(after.picture).resize(scaledWidth, height).png().toBuffer();
      composites.push({ input, left: x, top: y });
      if (
        pointer &&
        pointer.x >= 0 &&
        pointer.y >= 0 &&
        pointer.x < after.width &&
        pointer.y < after.height
      ) {
        const cx = x + (pointer.x * scaledWidth) / after.width;
        const cy = y + (pointer.y * height) / after.height;
        labels.push(`<circle cx="${cx}" cy="${cy}" r="8" fill="none" stroke="#ffffff" stroke-width="5"/>
                     <circle cx="${cx}" cy="${cy}" r="8" fill="none" stroke="#b91c1c" stroke-width="3"/>`);
      }
      const caption = y + height + 25;
      labels.push(
        `<text x="${x}" y="${caption}" font-size="18" font-weight="bold">#${entry.seq} ${xml(entry.command)}</text>`,
      );
      const lines = captionLines(entry);
      lines.forEach((line, index) =>
        labels.push(
          `<text x="${x}" y="${caption + 22 + index * 21}" fill="#3f3f46" font-size="16">${xml(line)}</text>`,
        ),
      );
      rowHeight = Math.max(rowHeight, cellHeight(entry));
    }
    y += rowHeight + pad;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${y}" font-family="Helvetica,Arial,sans-serif" fill="#18181b">${labels.join("")}</svg>`;
  const file = NodePath.join(
    paths.truthDir,
    `${NodePath.basename(paths.dir)}-${id}-attempt-${attempt}-${part}.png`,
  );
  const sheet = await sharp({ create: { width, height: y, channels: 3, background: "#fafafa" } })
    .composite([...composites, { input: Buffer.from(svg), left: 0, top: 0 }])
    .png()
    .toBuffer();
  await audit?.(sheet);
  await NodeFSP.writeFile(file, sheet, { mode: 0o600 });
  return file;
}
