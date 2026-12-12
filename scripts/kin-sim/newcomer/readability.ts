// oxlint-disable effecttsgo/node-builtin-import -- runs local Tesseract OCR as a free scripted reader.
import * as NodeChildProcess from "node:child_process";
import sharp from "sharp";
import { closerPicture, glancePicture } from "./pictures.ts";

export type TextRegion = {
  readonly id: string;
  readonly kind: "label" | "secondary" | "table-cell";
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly expected: string;
};

export type ReadabilityScreen = {
  readonly id: string;
  readonly heading: string;
  readonly width: number;
  readonly height: number;
  readonly regions: readonly TextRegion[];
};

const xml = (text: string) =>
  text.replace(
    /[<>&"']/g,
    (ch) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[ch]!,
  );

export const readabilityScreens: readonly ReadabilityScreen[] = [
  {
    id: "settings-labels",
    heading: "Workspace settings",
    width: 1440,
    height: 900,
    regions: [
      {
        id: "digest-label",
        kind: "label",
        x: 64,
        y: 150,
        width: 260,
        height: 42,
        expected: "Notification digest",
      },
      {
        id: "quiet-label",
        kind: "label",
        x: 64,
        y: 240,
        width: 260,
        height: 42,
        expected: "Quiet hours start",
      },
      {
        id: "timezone-label",
        kind: "label",
        x: 64,
        y: 330,
        width: 260,
        height: 42,
        expected: "Workspace timezone",
      },
      {
        id: "summary-helper",
        kind: "secondary",
        x: 64,
        y: 420,
        width: 280,
        height: 42,
        expected: "Daily summary at 09:00",
      },
    ],
  },
  {
    id: "activity-secondary",
    heading: "Recent activity",
    width: 1440,
    height: 900,
    regions: [
      {
        id: "assignee",
        kind: "secondary",
        x: 64,
        y: 150,
        width: 300,
        height: 42,
        expected: "Assigned to Priya Patel",
      },
      {
        id: "updated",
        kind: "secondary",
        x: 64,
        y: 240,
        width: 300,
        height: 42,
        expected: "Updated 14 minutes ago",
      },
      {
        id: "pending",
        kind: "secondary",
        x: 64,
        y: 330,
        width: 300,
        height: 42,
        expected: "Review pending approval",
      },
      {
        id: "blocked",
        kind: "secondary",
        x: 64,
        y: 420,
        width: 300,
        height: 42,
        expected: "Blocked on staging deploy",
      },
    ],
  },
  {
    id: "billing-table",
    heading: "Invoices",
    width: 1440,
    height: 900,
    regions: [
      {
        id: "inv-id",
        kind: "table-cell",
        x: 64,
        y: 170,
        width: 180,
        height: 42,
        expected: "INV-4082",
      },
      {
        id: "inv-amount",
        kind: "table-cell",
        x: 280,
        y: 170,
        width: 180,
        height: 42,
        expected: "$1,240.00",
      },
      {
        id: "inv-date",
        kind: "table-cell",
        x: 500,
        y: 170,
        width: 180,
        height: 42,
        expected: "2026-12-15",
      },
      {
        id: "inv-status",
        kind: "table-cell",
        x: 720,
        y: 170,
        width: 180,
        height: 42,
        expected: "Approved",
      },
    ],
  },
];

export async function renderReadabilityScreen(screen: ReadabilityScreen): Promise<Buffer> {
  const items = screen.regions
    .map(
      (region) =>
        `<rect x="${region.x}" y="${region.y}" width="${region.width}" height="${region.height}" fill="#ffffff" stroke="#e4e4e7"/>
         <text x="${region.x + 12}" y="${region.y + 26}" font-size="13" fill="#18181b">${xml(region.expected)}</text>`,
    )
    .join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${screen.width}" height="${screen.height}" font-family="Helvetica,Arial,sans-serif">
    <rect width="${screen.width}" height="${screen.height}" fill="#fafafa"/>
    <text x="64" y="96" font-size="32" font-weight="bold" fill="#09090b">${xml(screen.heading)}</text>
    ${items}
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

export function tesseractRead(png: Buffer, timeoutMs = 5_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = NodeChildProcess.execFile(
      "tesseract",
      ["stdin", "stdout", "--psm", "6", "-l", "eng"],
      { encoding: "utf8", maxBuffer: 4 * 1024 * 1024, timeout: timeoutMs },
      (error, stdout) => {
        if (error) return reject(error);
        resolve(stdout.trim());
      },
    );
    child.stdin?.end(png);
  });
}

const normalize = (value: string) => value.toLowerCase().replace(/\s+/g, " ").trim();

export async function measureSmallTextReadability(
  reader: (png: Buffer) => Promise<string> = tesseractRead,
) {
  const screens: Array<{
    readonly id: string;
    readonly total: number;
    readonly quickLookReadable: number;
    readonly zoomReadable: number;
    readonly regions: ReadonlyArray<{
      readonly id: string;
      readonly kind: TextRegion["kind"];
      readonly expected: string;
      readonly quickLookText: string;
      readonly quickLookReadable: boolean;
      readonly zoomText: string;
      readonly zoomReadable: boolean;
    }>;
  }> = [];

  for (const screen of readabilityScreens) {
    const view = { width: screen.width, height: screen.height };
    const fullPng = await renderReadabilityScreen(screen);
    const glance = await glancePicture(fullPng, view);
    const scaleX = glance.imageWidth / view.width;
    const scaleY = glance.imageHeight / view.height;

    const results = [];
    for (const region of screen.regions) {
      const left = Math.max(0, Math.min(glance.imageWidth - 1, Math.floor(region.x * scaleX)));
      const top = Math.max(0, Math.min(glance.imageHeight - 1, Math.floor(region.y * scaleY)));
      const width = Math.max(
        1,
        Math.min(glance.imageWidth - left, Math.ceil(region.width * scaleX)),
      );
      const height = Math.max(
        1,
        Math.min(glance.imageHeight - top, Math.ceil(region.height * scaleY)),
      );
      const quickCrop = await sharp(glance.png)
        .extract({ left, top, width, height })
        .resize(region.width, region.height, { fit: "fill" })
        .png()
        .toBuffer();
      const zoomed = await closerPicture(fullPng, view, region);
      const [quickLookText, zoomText] = await Promise.all([reader(quickCrop), reader(zoomed.png)]);
      const expectedNorm = normalize(region.expected);
      results.push({
        id: region.id,
        kind: region.kind,
        expected: region.expected,
        quickLookText,
        quickLookReadable: normalize(quickLookText).includes(expectedNorm),
        zoomText,
        zoomReadable: normalize(zoomText).includes(expectedNorm),
      });
    }
    screens.push({
      id: screen.id,
      total: results.length,
      quickLookReadable: results.filter((r) => r.quickLookReadable).length,
      zoomReadable: results.filter((r) => r.zoomReadable).length,
      regions: results,
    });
  }

  const total = screens.reduce((sum, s) => sum + s.total, 0);
  const quickLookReadable = screens.reduce((sum, s) => sum + s.quickLookReadable, 0);
  const zoomReadable = screens.reduce((sum, s) => sum + s.zoomReadable, 0);
  return {
    total,
    quickLookReadable,
    zoomReadable,
    quickLookRate: total ? quickLookReadable / total : 0,
    zoomRate: total ? zoomReadable / total : 0,
    screens,
  };
}

if (import.meta.main) {
  const report = await measureSmallTextReadability();
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
}
