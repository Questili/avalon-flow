// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - writes a fake capture run so the gallery can be built before CAPTURE lands.
//   node scripts/kin-sim/gallery/fixture.ts <out dir> [--variant b] [--scale <n>]
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import sharp from "sharp";

import { pool } from "./images.ts";
import type {
  CatalogueEntry,
  KitFile,
  MotionFile,
  Box,
  Role,
  CaptureIdentity,
  CaptureManifest,
  Variant,
  Surface,
} from "../types.ts";

interface FixtureScenario {
  readonly id: string;
  readonly screen: string;
  readonly state: string;
  readonly as: Role;
  readonly surfaces: ReadonlyArray<Surface>;
  readonly motion?: boolean;
}

const SCENARIOS: ReadonlyArray<FixtureScenario> = [
  {
    id: "chats.list.loading",
    screen: "Chats",
    state: "loading",
    as: "owner",
    surfaces: ["web", "phone"],
    motion: true,
  },
  { id: "chats.list.empty", screen: "Chats", state: "empty", as: "teammate", surfaces: ["web"] },
  { id: "chats.list.offline", screen: "Chats", state: "offline", as: "owner", surfaces: ["phone"] },
  {
    id: "chat.thread.streaming-reply",
    screen: "Chat thread",
    state: "streaming",
    as: "owner",
    surfaces: ["web", "phone"],
    motion: true,
  },
  {
    id: "chat.thread.failed-send",
    screen: "Chat thread",
    state: "failed:send",
    as: "lead",
    surfaces: ["web", "phone"],
  },
  { id: "chat.thread.huge", screen: "Chat thread", state: "huge", as: "owner", surfaces: ["web"] },
  {
    id: "tasks.board.many",
    screen: "Tasks",
    state: "many",
    as: "co-owner",
    surfaces: ["web", "phone"],
  },
  {
    id: "tasks.board.refused-role",
    screen: "Tasks",
    state: "refused:role",
    as: "teammate",
    surfaces: ["phone"],
  },
  {
    id: "money.overview.failed-load",
    screen: "Money",
    state: "failed:load",
    as: "owner",
    surfaces: ["web"],
  },
  {
    id: "settings.team.many",
    screen: "Settings, Team",
    state: "many",
    as: "owner",
    surfaces: ["web", "phone"],
  },
  {
    id: "signin.pairing.failed",
    screen: "Sign in",
    state: "failed:pairing",
    as: "teammate",
    surfaces: ["phone"],
  },
];

const FAILED: CaptureManifest["failed"] = [
  {
    scenario: "money.overview.failed-load",
    title: "Money: failed:load",
    as: "owner",
    covers: [],
    state: "failed:load",
    surface: "web",
    theme: "dark",
    size: 390,
    error: 'settle timed out after 20 s waiting for text "Could not load"',
  },
  {
    scenario: "chats.list.reconnecting",
    title: "Chats: reconnecting",
    as: "owner",
    covers: [],
    state: "reconnecting",
    surface: "phone",
    theme: "light",
    size: "largest",
    error: "agent-device: app closed during capture",
  },
  {
    scenario: "tasks.board.held",
    title: "Tasks: held",
    as: "owner",
    covers: [],
    state: "held",
    surface: "web",
    theme: "light",
    size: 1440,
    error: "setup: kin.tasks.hold refused (no permission)",
  },
] as const;

const SIZES: Readonly<Record<Surface, ReadonlyArray<Variant["size"]>>> = {
  web: [1440, 390],
  desktop: [1440],
  phone: ["normal", "largest"],
};

const viewportOf = (surface: Surface, size: string) =>
  surface === "phone"
    ? { width: 402, height: 874 }
    : size === "390"
      ? { width: 390, height: 844 }
      : { width: 1440, height: 900 };

const random = (seed: string) => {
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
};

const escapeXml = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

interface Drawn {
  readonly svg: string;
  readonly texts: ReadonlyArray<Box>;
  readonly targets: ReadonlyArray<{ label: string; box: Box }>;
}

function draw(scenario: FixtureScenario, capture: CaptureIdentity, variant: string): Drawn {
  const { width, height } = viewportOf(capture.surface, String(capture.size));
  const rnd = random(`${capture.scenario}/${capture.surface}-${capture.theme}-${capture.size}`);
  const dark = capture.theme === "dark";
  const bg = dark ? "#000000" : "#fafafa";
  const panel = dark ? "#0a0a0a" : "#ffffff";
  const ink = dark ? "#f1f3f7" : "#18181b";
  const line = dark ? "#262626" : "#e4e4e7";
  const bar = dark ? "#2a2a2e" : "#d4d4d8";
  const accent = dark ? "#6b8cff" : "#3b5bdb";
  const big = capture.size === "largest" ? 1.45 : 1;
  const wide = width > 800;
  const side = wide ? 260 : 0;
  const top = capture.surface === "phone" ? 54 : 0;
  const shift = variant === "b" && rnd() < 0.4 ? 12 : 0;
  const parts: Array<string> = [`<rect width="${width}" height="${height}" fill="${bg}"/>`];
  const texts: Array<Box> = [];
  const targets: Array<{ label: string; box: Box }> = [];
  const text = (x: number, y: number, w: number, h: number, fill = bar) => {
    parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" fill="${fill}"/>`);
    texts.push([x, y, w, h]);
  };
  if (wide) {
    parts.push(
      `<rect width="${side}" height="${height}" fill="${panel}"/><rect x="${side}" width="1" height="${height}" fill="${line}"/>`,
    );
    for (let at = 0; at < 9; at++) text(20, 70 + at * 36, 120 + rnd() * 90, 10);
  }
  const header = top + 56 * big;
  parts.push(
    `<rect x="${side}" y="${top}" width="${width - side}" height="${56 * big}" fill="${panel}"/><rect x="${side}" y="${header}" width="${width - side}" height="1" fill="${line}"/>`,
  );
  parts.push(
    `<text x="${side + 20}" y="${top + 35 * big}" font-family="Helvetica, Arial" font-size="${18 * big}" font-weight="700" fill="${ink}">${escapeXml(scenario.screen)}</text>`,
  );
  texts.push([side + 20, top + 20 * big, 120, 20 * big]);
  targets.push({
    label: "New",
    box: [width - 60, top + 10, capture.surface === "phone" ? 37 : 44, 36],
  });
  parts.push(
    `<rect x="${width - 60}" y="${top + 10}" width="${capture.surface === "phone" ? 37 : 44}" height="36" rx="8" fill="${accent}"/>`,
  );
  const contentX = side + 20;
  const contentW = width - side - 40;
  let y = header + 20 + shift;
  const banner = (fill: string, label: string) => {
    parts.push(
      `<rect x="${contentX}" y="${y}" width="${contentW}" height="${44 * big}" rx="8" fill="${fill}" opacity="0.9"/>`,
    );
    parts.push(
      `<text x="${contentX + 14}" y="${y + 28 * big}" font-family="Helvetica, Arial" font-size="${14 * big}" font-weight="600" fill="#ffffff">${escapeXml(label)}</text>`,
    );
    texts.push([contentX + 14, y + 12, 200, 16 * big]);
    targets.push({ label: "Retry", box: [contentX + contentW - 70, y + 6, 60, 32] });
    y += 60 * big;
  };
  const kind = scenario.state.split(":")[0];
  if (kind === "failed")
    banner(
      variant === "b" ? "#b91c1c" : "#dc2626",
      `Could not ${scenario.state.split(":")[1]}. Try again.`,
    );
  if (kind === "offline") banner("#d97706", "Offline. Changes will send when you reconnect.");
  if (kind === "refused") banner("#52525b", "Only owners and leads can open this.");
  const rows =
    kind === "empty" ? 0 : kind === "loading" ? 6 : kind === "many" || kind === "huge" ? 14 : 5;
  for (let at = 0; at < rows && y < height - 120; at++) {
    const fill = kind === "loading" ? (dark ? "#1c1c1f" : "#ececef") : bar;
    const rowH = (kind === "huge" ? 76 : 52) * big;
    parts.push(`<circle cx="${contentX + 16}" cy="${y + 18}" r="14" fill="${fill}"/>`);
    text(contentX + 42, y + 8, Math.min(contentW - 60, 120 + rnd() * 240), 10 * big, fill);
    text(
      contentX + 42,
      y + 26 * big,
      Math.min(contentW - 60, 160 + rnd() * (kind === "huge" ? 900 : 300)),
      8 * big,
      fill,
    );
    if (kind === "huge")
      text(contentX + 42, y + 44 * big, Math.min(contentW - 60, 400 + rnd() * 500), 8 * big, fill);
    targets.push({ label: `Row ${at + 1}`, box: [contentX, y, contentW, rowH - 8] });
    y += rowH;
  }
  if (kind === "empty") {
    parts.push(
      `<text x="${side + (width - side) / 2}" y="${height / 2}" text-anchor="middle" font-family="Helvetica, Arial" font-size="${15 * big}" fill="${dark ? "#a3a3a3" : "#71717a"}">No chats yet. Start one with New.</text>`,
    );
    texts.push([side + (width - side) / 2 - 130, height / 2 - 14, 260, 18]);
  }
  if (kind === "streaming") {
    parts.push(
      `<rect x="${contentX}" y="${y}" width="${Math.min(contentW, 520)}" height="${90 * big}" rx="14" fill="${panel}" stroke="${line}"/>`,
    );
    text(contentX + 16, y + 18, Math.min(contentW - 40, 420), 9 * big);
    text(contentX + 16, y + 38, Math.min(contentW - 40, 300), 9 * big);
    parts.push(
      `<rect x="${contentX + 16 + Math.min(contentW - 40, 300) + 6}" y="${y + 36}" width="3" height="${14 * big}" fill="${accent}"/>`,
    );
  }
  const composer = capture.scenario.startsWith("chat.");
  if (composer) {
    const cy = height - (capture.surface === "phone" ? 34 : 0) - 64 * big;
    parts.push(
      `<rect x="${contentX}" y="${cy}" width="${contentW}" height="${48 * big}" rx="12" fill="${panel}" stroke="${line}"/>`,
    );
    targets.push({ label: "Send", box: [contentX + contentW - 44, cy + 8, 32, 32] });
  }
  if (capture.surface === "phone") {
    parts.push(
      `<text x="28" y="36" font-family="Helvetica, Arial" font-size="15" font-weight="600" fill="${ink}">9:41</text>`,
    );
    parts.push(
      `<rect x="${width / 2 - 67}" y="${height - 14}" width="134" height="5" rx="2.5" fill="${ink}"/>`,
    );
    parts.push(
      `<rect y="${height - 84}" width="${width}" height="50" fill="${panel}"/><rect y="${height - 84}" width="${width}" height="1" fill="${line}"/>`,
    );
    for (let at = 0; at < 4; at++)
      targets.push({
        label: ["Chats", "Tasks", "Money", "More"][at]!,
        box: [at * (width / 4) + 20, height - 80, width / 4 - 40, 42],
      });
  }
  parts.push(
    `<text x="${width - 12}" y="${height - (capture.surface === "phone" ? 92 : 12)}" text-anchor="end" font-family="Menlo, monospace" font-size="11" fill="${dark ? "#525252" : "#a1a1aa"}">fixture ${escapeXml(capture.scenario)}</text>`,
  );
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${parts.join("")}</svg>`,
    texts,
    targets,
  };
}

function kitOf(capture: CaptureIdentity, drawn: Drawn): KitFile {
  const viewport = viewportOf(capture.surface, String(capture.size));
  const rnd = random(`kit ${capture.scenario}/${capture.surface}-${capture.theme}-${capture.size}`);
  const pool = [11, 12, 13, 14, 15, 16, 18, 20, 24];
  const sizes = pool.filter(() => rnd() < 0.55);
  if (sizes.length < 3) sizes.push(13, 15, 18);
  const type = [...new Set(sizes)].map((size, at) => ({
    size: capture.size === "largest" ? Math.round(size * 1.35) : size,
    weight: [400, 500, 600, 700][at % (rnd() < 0.5 ? 3 : 4)]!,
    color: ["#18181b", "#71717a", "#a1a1aa", "#3b5bdb"][at % 4]!,
    count: 1 + Math.floor(rnd() * 30),
    boxes: drawn.texts.filter((_, index) => index % sizes.length === at).slice(0, 12),
  }));
  const gapPool = [2, 4, 6, 8, 10, 12, 15, 16, 20, 24, 32];
  const targets = drawn.targets.map((one) => {
    const hit: Box | undefined =
      one.label === "Send" && rnd() < 0.6 ? [one.box[0] + 4, one.box[1] + 4, 24, 24] : undefined;
    return {
      label: one.label,
      box: one.box,
      ...(hit === undefined ? {} : { hit }),
      problems:
        one.box[2] < 44 || one.box[3] < 44
          ? [`small: ${Math.round(one.box[2])}x${Math.round(one.box[3])} pt, under 44`]
          : [],
    };
  });
  const kit: KitFile = {
    version: 1,
    surface: capture.surface,
    viewport,
    type,
    spacing: {
      gaps: gapPool
        .filter(() => rnd() < 0.5)
        .map((px) => ({ px, count: 1 + Math.floor(rnd() * 20) })),
      leftEdges: (viewport.width > 800 ? [20, 280, 322] : [20, 62]).map((px) => ({
        px,
        count: 2 + Math.floor(rnd() * 12),
      })),
    },
    targets,
    layers: [
      {
        name: "page",
        box: [0, 0, viewport.width, viewport.height],
        fill: capture.theme === "dark" ? "#000" : "#fafafa",
      },
      ...(viewport.width > 800
        ? [{ name: "sidebar", box: [0, 0, 260, viewport.height] as Box, fill: "#fff" }]
        : []),
      {
        name: "header",
        box: [viewport.width > 800 ? 260 : 0, 0, viewport.width, 56],
        fill: "#fff",
        shadow: "none",
      },
      ...(capture.surface === "phone"
        ? [
            {
              name: "tab bar",
              box: [0, viewport.height - 84, viewport.width, 50] as Box,
              opacity: 0.94,
            },
          ]
        : []),
    ],
    bars: {
      count: capture.surface === "phone" ? 2 : 1,
      heightShare: capture.surface === "phone" ? 0.16 : 0.06,
    },
    emptyRects: [
      [
        viewport.width > 800 ? 300 : 20,
        viewport.height * 0.55,
        viewport.width * 0.5,
        viewport.height * 0.3,
      ],
    ],
    smallText: rnd() < 0.3 ? 1 + Math.floor(rnd() * 4) : 0,
    lowContrast: rnd() < 0.25 ? 1 + Math.floor(rnd() * 3) : 0,
    clipped: capture.scenario.includes("huge") ? 3 : 0,
    underSystemBars:
      capture.surface === "phone" && capture.size === "largest" && rnd() < 0.4 ? 1 : 0,
  };
  if (rnd() < 0.5) return kit;
  return {
    ...kit,
    findings: [
      ...targets
        .filter((one) => one.problems.length > 0)
        .map((one) => ({
          severity: "medium" as const,
          kind: "target",
          message: `${one.label} is ${Math.round(one.box[2])}×${Math.round(one.box[3])}, under 44 pt`,
          box: one.box,
        })),
      ...(kit.lowContrast
        ? [
            {
              severity: "high" as const,
              kind: "contrast",
              message: `${kit.lowContrast} texts are below 4.5:1 contrast`,
            },
          ]
        : []),
      ...(kit.clipped
        ? [
            {
              severity: "high" as const,
              kind: "clipped",
              message: `${kit.clipped} lines are cut off at the right edge`,
            },
          ]
        : []),
    ],
  };
}

const motionOf = (capture: CaptureIdentity): MotionFile => {
  const rnd = random(
    `motion ${capture.scenario}/${capture.surface}-${capture.theme}-${capture.size}`,
  );
  return {
    fps: 30,
    taps: [1, 2].map((tap) => ({
      tap,
      atMs: 1200 + tap * 3000,
      firstResponseMs: Math.round(80 + rnd() * 420),
      settledMs: Math.round(500 + rnd() * 900),
      stalledFramesAtMs: rnd() < 0.5 ? [Math.round(300 + rnd() * 500)] : [],
      lateChanges:
        rnd() < 0.4 ? [{ fromMs: 3900, toMs: 4250, areaPct: Math.round(rnd() * 60) }] : [],
    })),
  };
};

export const catalogueOf = (): { web: Array<CatalogueEntry>; phone: Array<CatalogueEntry> } => {
  const web: Array<CatalogueEntry> = [];
  const phone: Array<CatalogueEntry> = [];
  const add = (
    surface: "web" | "phone",
    key: string,
    screen: string,
    state: string,
    roles: ReadonlyArray<Role>,
    scenario?: string,
  ) =>
    (surface === "web" ? web : phone).push({
      id: `${surface}.${key}`,
      surface,
      screen,
      reach: surface === "web" ? `/${key.split(".")[0]}` : `kin://${key.split(".")[0]}`,
      state,
      roles,
      source: `apps/${surface === "web" ? "web" : "mobile"}/src/kin/${screen.replace(/\W+/g, "")}.tsx:${10 + key.length * 7}`,
      cause: `fixture: ${state} on ${screen}`,
      ...(scenario === undefined ? {} : { scenario }),
    });
  for (const one of SCENARIOS)
    for (const surface of one.surfaces)
      if (surface !== "desktop") add(surface, one.id, one.screen, one.state, [one.as], one.id);
  const uncovered: ReadonlyArray<[string, string, string]> = [
    ["chats.list.reconnecting", "Chats", "reconnecting"],
    ["chats.list.huge", "Chats", "huge"],
    ["chat.thread.held", "Chat thread", "held"],
    ["chat.thread.empty", "Chat thread", "empty"],
    ["tasks.board.loading", "Tasks", "loading"],
    ["tasks.board.held", "Tasks", "held"],
    ["money.overview.empty", "Money", "empty"],
    ["money.invoice.failed-send", "Money", "failed:send"],
    ["settings.team.refused-role", "Settings, Team", "refused:role"],
    ["signin.pairing.offline", "Sign in", "offline"],
  ];
  for (const [key, screen, state] of uncovered) {
    add("web", key, screen, state, ["owner", "lead"]);
    add("phone", key, screen, state, ["owner", "teammate"]);
  }
  return { web, phone };
};

export async function writeFixture(outDir: string, variant = "a", scale = 1) {
  NodeFS.mkdirSync(outDir, { recursive: true });
  const captures: Array<CaptureIdentity & { readonly drawnFor: FixtureScenario }> = [];
  for (let copy = 0; copy < scale; copy++)
    for (const one of SCENARIOS)
      for (const surface of one.surfaces)
        for (const theme of ["light", "dark"] as const)
          for (const size of SIZES[surface]) {
            const scenario = copy === 0 ? one.id : `${one.id}-${copy}`;
            if (
              FAILED.some(
                (f) =>
                  f.scenario === scenario &&
                  f.surface === surface &&
                  f.theme === theme &&
                  f.size === size,
              )
            )
              continue;
            if (variant === "b" && scenario === "chats.list.empty" && size === 390) continue;
            captures.push({
              scenario,
              title: `${one.screen}: ${one.state}`,
              screen: one.screen,
              state: one.state,
              covers: [`${surface}.${one.id}`],
              as: one.as,
              surface,
              theme,
              size,
              drawnFor: one,
            });
          }
  await pool(captures, 8, async (capture) => {
    const dir = NodePath.join(
      outDir,
      capture.scenario,
      `${capture.surface}-${capture.theme}-${capture.size}`,
    );
    NodeFS.mkdirSync(dir, { recursive: true });
    const drawn = draw(capture.drawnFor, capture, variant);
    await sharp(Buffer.from(drawn.svg)).png().toFile(NodePath.join(dir, "shot.png"));
    NodeFS.writeFileSync(
      NodePath.join(dir, "kit.json"),
      `${JSON.stringify(kitOf(capture, drawn), null, 2)}\n`,
    );
    if (
      capture.drawnFor.motion === true &&
      (capture.surface === "phone" || capture.size === 1440) &&
      capture.theme === "light"
    ) {
      const motionDir = NodePath.join(dir, "motion");
      NodeFS.mkdirSync(motionDir, { recursive: true });
      NodeFS.writeFileSync(
        NodePath.join(motionDir, "motion.json"),
        `${JSON.stringify(motionOf(capture), null, 2)}\n`,
      );
      for (let frame = 0; frame < 6; frame++)
        await sharp(Buffer.from(drawn.svg))
          .resize({ height: 240 })
          .modulate({ brightness: 0.75 + frame * 0.05 })
          .png()
          .toFile(
            NodePath.join(motionDir, `filmstrip-${String(frame * 100).padStart(4, "0")}ms.png`),
          );
    }
  });
  const manifest: CaptureManifest = {
    version: 1,
    commit: variant === "a" ? "fixture-a" : "fixture-b",
    capturedAt: "2030-06-04T03:05:00.000Z",
    captures: captures.map(({ drawnFor: _drawnFor, ...capture }) => {
      const dir = `${capture.scenario}/${capture.surface}-${capture.theme}-${capture.size}`;
      return { ...capture, shot: `${dir}/shot.png`, kit: `${dir}/kit.json`, kitSummary: {} };
    }),
    failed: FAILED,
  };
  NodeFS.writeFileSync(
    NodePath.join(outDir, "manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  const catalogue = catalogueOf();
  NodeFS.mkdirSync(NodePath.join(outDir, "catalogue"), { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(outDir, "catalogue", "web.json"),
    `${JSON.stringify(catalogue.web, null, 2)}\n`,
  );
  NodeFS.writeFileSync(
    NodePath.join(outDir, "catalogue", "phone.json"),
    `${JSON.stringify(catalogue.phone, null, 2)}\n`,
  );
  return manifest;
}

if (import.meta.main) {
  const { values, positionals } = NodeUtil.parseArgs({
    allowPositionals: true,
    options: { variant: { type: "string", default: "a" }, scale: { type: "string", default: "1" } },
  });
  const out = positionals[0];
  if (out === undefined) {
    console.error(
      "usage: node scripts/kin-sim/gallery/fixture.ts <out dir> [--variant b] [--scale <n>]",
    );
    process.exit(2);
  }
  const manifest = await writeFixture(NodePath.resolve(out), values.variant, Number(values.scale));
  console.log(
    `${manifest.captures.length} captures and ${manifest.failed.length} failures in ${NodePath.resolve(out)}`,
  );
}
