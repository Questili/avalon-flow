// @effect-diagnostics nodeBuiltinImport:off -- reads and writes native browser and device artifacts.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { PNG } from "pngjs";
import { diffPixels } from "../../kin-lookbook/compare.ts";
import { isInside, LIVE_T3, ROOT } from "../../kin-verify/instance.ts";
import type {
  CaptureEntry as SharedCaptureEntry,
  CaptureIdentity as SharedCaptureIdentity,
  CaptureManifest as SharedCaptureManifest,
  Role,
  Variant,
} from "../types.ts";
import type { WebBrand, WebVariant, WitnessKind } from "./web-variant.ts";
import type { WebTier } from "./web-priority.ts";

export type CaptureIdentity = SharedCaptureIdentity & {
  readonly webVariant?: WebVariant;
  readonly webBrand?: WebBrand;
  readonly tier?: WebTier;
};
export type CaptureEntry = SharedCaptureEntry &
  CaptureIdentity & {
    readonly witnessKind?: WitnessKind;
    readonly expectedRules?: ReadonlyArray<string>;
    readonly baseline?: "absent";
    readonly baselineAction?: string;
    readonly brandFindings?: ReadonlyArray<string>;
    readonly nativeWitness?: true;
    readonly publicWeb?: true;
    readonly proofCovers?: ReadonlyArray<string>;
    readonly sharedWitness?: string;
  };
type Unavailable = Pick<CaptureIdentity, "scenario" | "title" | "as" | "covers"> & {
  readonly surface: "web";
  readonly reason: string;
};
export type CaptureManifest = Omit<SharedCaptureManifest, "captures" | "failed"> & {
  readonly webVariant?: WebVariant;
  readonly webBrand?: WebBrand;
  readonly webPriority?: {
    readonly evidenceCommit: string;
    readonly ownerStates: number;
    readonly roleViews: number;
    readonly poses: ReadonlyArray<{ readonly tier: WebTier; readonly planned: number }>;
  };
  readonly rejected?: ReadonlyArray<
    CaptureIdentity &
      Pick<CaptureEntry, "witness" | "witnessKind" | "expectedRules" | "ruleHits" | "commit"> & {
        readonly baseline: "present";
        readonly reason: string;
        readonly pageText: string;
      }
  >;
  readonly captures: ReadonlyArray<CaptureEntry>;
  readonly failed: ReadonlyArray<CaptureIdentity & { readonly error: string }>;
  readonly notInHostedWeb?: ReadonlyArray<Unavailable>;
  readonly coverage?: ReadonlyArray<{
    readonly id: string;
    readonly role: Role;
    readonly authored: number;
    readonly captures: number;
    readonly complete: number;
    readonly stateSpecific: number;
    readonly settleText: number;
    readonly requiredRuleHits: number;
  }>;
};

export const capturePath = (item: Pick<CaptureIdentity, "scenario" | keyof Variant>) =>
  `${item.scenario}/${item.surface}-${item.theme}-${item.size}`;

export const writeJson = (path: string, value: unknown) =>
  NodeFSP.writeFile(path, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });

export async function ensureOutsideProtected(path: string) {
  const target = NodePath.resolve(path);
  let ancestor = target;
  while (true) {
    let resolved: string;
    try {
      resolved = await NodeFSP.realpath(ancestor);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      ancestor = NodePath.resolve(ancestor, "..");
      continue;
    }
    if (isInside(resolved, LIVE_T3) || isInside(resolved, ROOT))
      throw new Error(`Capture artifacts must stay outside ${ROOT} and ${LIVE_T3}: ${target}`);
    return target;
  }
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
    !/^[\w.-]+\/(?:web-(?:light|dark)-(?:1440|390)|phone-(?:light|dark)-(?:normal|largest)|desktop-(?:light|dark)-(?:1120|640))\//.test(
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

const skipMissing = (error: unknown) => {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
};

export async function validatedResumeEntries(out: string, manifest: CaptureManifest) {
  const entries: CaptureEntry[] = [];
  for (const item of manifest.captures) {
    const [shot, kit] = await Promise.all([
      artifact(out, item, "shot").catch(skipMissing),
      artifact(out, item, "kit").catch(skipMissing),
    ]);
    if (!shot || !kit) continue;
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
      const exists = await NodeFSP.access(
        await ensureOutsideProtected(NodePath.join(out, expected)),
      ).then(() => true, skipMissing);
      if (!exists) continue;
    }
    entries.push(item);
  }
  return entries;
}
