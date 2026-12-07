// @effect-diagnostics nodeBuiltinImport:off -- reads and writes native browser and device artifacts.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { PNG } from "pngjs";
import { diffPixels } from "../../kin-lookbook/compare.ts";
import { SIZES } from "../../kin-lookbook/manifest.ts";
import { isInside, LIVE_T3, ROOT } from "../../kin-verify/instance.ts";
import { desktopSizes } from "./desktop-display.ts";
import { requireBrandedIPhone } from "../phone/build.ts";
import { requirePhoneAppearance } from "../phone/rendered-witness.ts";
import type { CaptureEntry, CaptureIdentity, CaptureManifest, Variant } from "../types.ts";

export type { CaptureEntry, CaptureIdentity, CaptureManifest } from "../types.ts";

export const capturePath = (item: Pick<CaptureIdentity, "scenario" | keyof Variant>) =>
  `${item.scenario}/${item.surface}-${item.theme}-${item.size}`;

export const writeJson = (path: string, value: unknown) =>
  NodeFSP.writeFile(path, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });

export async function ensureOutsideProtected(path: string) {
  const target = NodePath.resolve(path);
  let ancestor = target;
  for (let depth = 0; depth < 128; depth++) {
    let resolved: string;
    try {
      resolved = await NodeFSP.realpath(ancestor);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      const parent = NodePath.resolve(ancestor, "..");
      if (parent === ancestor) throw error;
      ancestor = parent;
      continue;
    }
    if (isInside(resolved, LIVE_T3) || isInside(resolved, ROOT))
      throw new Error(`Capture artifacts must stay outside ${ROOT} and ${LIVE_T3}: ${target}`);
    return target;
  }
  throw new Error(`Path resolution exceeded depth limit: ${target}`);
}

export async function writeManifest(out: string, manifest: CaptureManifest) {
  const temporary = NodePath.join(out, "manifest.tmp.json");
  await writeJson(temporary, manifest);
  await NodeFSP.rename(temporary, NodePath.join(out, "manifest.json"));
}

export async function readManifest(dir: string): Promise<CaptureManifest> {
  const result = JSON.parse(
    await NodeFSP.readFile(
      await ensureOutsideProtected(NodePath.join(dir, "manifest.json")),
      "utf8",
    ),
  ) as CaptureManifest;
  if (result?.version !== 1 || !Array.isArray(result.captures) || !Array.isArray(result.failed))
    throw new Error(`${dir}: expected a v1 capture manifest`);
  return result;
}

const keyPath = (prefix: string, key: string) =>
  `${prefix}/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`;

function numbers(value: unknown, prefix = "", out = new Map<string, number>()) {
  if (typeof value === "number") out.set(prefix, value);
  else if (typeof value === "object" && value !== null)
    for (const [key, item] of Object.entries(value)) numbers(item, keyPath(prefix, key), out);
  return out;
}

export function numericDiff(before: unknown, after: unknown) {
  const a = numbers(before);
  const b = numbers(after);
  return [...new Set([...a.keys(), ...b.keys()])].sort().flatMap((path) => {
    const old = a.get(path) ?? null;
    const next = b.get(path) ?? null;
    return old === next ? [] : [{ path, before: old, after: next }];
  });
}

const artifact = async (dir: string, item: CaptureEntry, kind: "shot" | "kit") => {
  const expected = `${capturePath(item)}/${kind}.${kind === "shot" ? "png" : "json"}`;
  if (
    item[kind] !== expected ||
    !/^[\w.-]+\/(?:web-(?:light|dark)-(?:1440|390)|phone-(?:light|dark)-(?:normal|largest)|desktop-(?:light|dark)-(?:1440|420|1120|640))\//.test(
      expected,
    ) ||
    /^(\.|\.\.)\//.test(expected)
  )
    throw new Error(`Invalid ${kind} path in ${dir}/manifest.json: ${item[kind]}`);
  return NodeFSP.readFile(await ensureOutsideProtected(NodePath.join(dir, expected)));
};

export async function compareRuns(beforeDir: string, afterDir: string) {
  const before = await readManifest(beforeDir);
  const after = await readManifest(afterDir);
  const a = new Map(before.captures.map((entry) => [capturePath(entry), entry]));
  const b = new Map(after.captures.map((entry) => [capturePath(entry), entry]));
  const captures = [];
  for (const capture of [...new Set([...a.keys(), ...b.keys()])].sort()) {
    const old = a.get(capture);
    const next = b.get(capture);
    if (!old || !next) {
      captures.push({ capture, status: old ? "missing" : "new" });
      continue;
    }
    const [ap, bp, ak, bk] = await Promise.all([
      artifact(beforeDir, old, "shot"),
      artifact(afterDir, next, "shot"),
      artifact(beforeDir, old, "kit"),
      artifact(afterDir, next, "kit"),
    ]);
    const pixelsA = PNG.sync.read(ap);
    const pixelsB = PNG.sync.read(bp);
    const pixelsChanged = diffPixels(pixelsA, pixelsB).differing;
    const kitA = JSON.parse(ak.toString()) as { pending?: boolean };
    const kitB = JSON.parse(bk.toString()) as { pending?: boolean };
    const kitState = kitA.pending || kitB.pending ? "pending" : "measured";
    const kitNumbersChanged = kitState === "measured" ? numericDiff(kitA, kitB) : null;
    captures.push({
      capture,
      status:
        pixelsChanged || kitNumbersChanged?.length || kitA.pending !== kitB.pending
          ? "changed"
          : "same",
      pixelsChanged,
      kitState,
      kitNumbersChanged,
    });
  }
  return {
    before: before.commit,
    after: after.commit,
    captures,
    failed: { before: before.failed, after: after.failed },
  };
}

export async function validatedResumeEntries(out: string, manifest: CaptureManifest) {
  const entries: CaptureEntry[] = [];
  for (const item of manifest.captures) {
    const [shot, kit] = await Promise.all([
      artifact(out, item, "shot"),
      artifact(out, item, "kit"),
    ]);
    if (!shot.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
      throw new Error(`Refusing to resume an invalid screenshot: ${item.shot}`);
    }
    const numbers = JSON.parse(kit.toString()) as {
      version?: number;
      surface?: string;
      pending?: boolean;
    };
    if (
      numbers.version !== 1 ||
      numbers.surface !== item.surface ||
      (item.surface === "phone" && numbers.pending)
    ) {
      throw new Error(`Refusing to resume an unmeasured or invalid pose: ${item.kit}`);
    }
    if (item.motion) {
      const expected = `${capturePath(item)}/motion/motion.json`;
      if (item.motion !== expected) throw new Error(`Invalid motion path: ${item.motion}`);
      await NodeFSP.access(await ensureOutsideProtected(NodePath.join(out, expected)));
    }
    entries.push(item);
  }
  return entries;
}

export async function hasMeasuredArtifacts(dir: string, item: CaptureEntry) {
  if (item.surface === "phone") return false;
  const sizes = item.surface === "desktop" ? desktopSizes : SIZES;
  const pose = sizes.find(({ width }) => item.size === width);
  if (!pose) return false;
  try {
    const [shot, bytes] = await Promise.all([
      artifact(dir, item, "shot"),
      artifact(dir, item, "kit"),
    ]);
    const kit = JSON.parse(bytes.toString()) as {
      version?: number;
      surface?: string;
      viewport?: { width?: number; height?: number };
      window?: { width?: number; height?: number };
      nativeFrame?: { width: number; height: number };
      pending?: boolean;
      targets?: unknown;
      findings?: unknown;
      designChecks?: { version?: number; findings?: unknown };
    };
    const bounds = item.surface === "desktop" ? kit.window : kit.viewport;
    const frame = item.surface === "desktop" ? kit.nativeFrame : pose;
    return (
      shot.length >= 33 &&
      shot.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
      shot.toString("ascii", 12, 16) === "IHDR" &&
      kit.version === 1 &&
      kit.surface === item.surface &&
      !kit.pending &&
      bounds?.width === pose.width &&
      bounds.height === pose.height &&
      kit.viewport?.width === pose.width &&
      kit.viewport.height === pose.height &&
      frame !== undefined &&
      frame.width >= pose.width &&
      frame.height >= pose.height &&
      frame.width <= desktopSizes[0].width + 80 &&
      frame.height <= desktopSizes[0].height + 80 &&
      frame.width === shot.readUInt32BE(16) &&
      frame.height === shot.readUInt32BE(20) &&
      Array.isArray(kit.targets) &&
      Array.isArray(kit.findings) &&
      kit.designChecks?.version === 1 &&
      Array.isArray(kit.designChecks.findings)
    );
  } catch {
    return false;
  }
}

export async function hasMeasuredPhoneArtifacts(dir: string, item: CaptureEntry) {
  if (item.size !== "normal" && item.size !== "largest") return false;
  const readReceipt = async (file: string) =>
    JSON.parse(
      await NodeFSP.readFile(
        await ensureOutsideProtected(NodePath.join(dir, capturePath(item), file)),
        "utf8",
      ),
    );
  try {
    const [shot, bytes] = await Promise.all([
      artifact(dir, item, "shot"),
      artifact(dir, item, "kit"),
    ]);
    const [tree, receipt] = await Promise.all([
      readReceipt("tree.json"),
      readReceipt("witness.json"),
    ]);
    requireBrandedIPhone(tree?.nativeApp);
    requirePhoneAppearance(tree, item.theme, item.size, "ios");
    const kit = JSON.parse(bytes.toString());
    const witness = receipt?.witness;
    return (
      shot.length >= 33 &&
      shot.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
      shot.toString("ascii", 12, 16) === "IHDR" &&
      kit?.version === 1 &&
      kit.surface === "phone" &&
      !kit.pending &&
      kit.viewport?.width === shot.readUInt32BE(16) &&
      kit.viewport?.height === shot.readUInt32BE(20) &&
      Array.isArray(kit.targets) &&
      Array.isArray(kit.findings) &&
      receipt.role === item.as &&
      receipt.scenario === item.scenario &&
      Array.isArray(receipt.hits) &&
      [witness?.text, witness?.id, witness?.type].some(
        (anchor) => typeof anchor === "string" && anchor.trim().length > 0,
      )
    );
  } catch {
    return false;
  }
}
