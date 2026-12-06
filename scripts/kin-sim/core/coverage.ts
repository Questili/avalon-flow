// @effect-diagnostics nodeBuiltinImport:off -- accounting for the local scenario registry and named capture run.
import * as NodePath from "node:path";
import { sameBrand } from "../brand/state.ts";
import { roles } from "../catalogue/model.ts";
import { readAliases, resolveCover, type LoadedEntry } from "../catalogue/index.ts";
import {
  capturePath,
  hasMeasuredArtifacts,
  hasMeasuredPhoneArtifacts,
  type CaptureManifest,
} from "../capture/manifest.ts";
import { phoneSizes } from "../capture/phone.ts";
import { listScenarios, preflightPhone } from "../capture/run.ts";
import { isBrandedWeb, preflightWeb, webSizes } from "../capture/web.ts";
import {
  desktopPlan,
  desktopPoses,
  isBrandedDesktop,
  preflightDesktop,
} from "../capture/desktop.ts";
import { brandedIPhone, isBrandedPhoneMetro } from "../phone/build.ts";
import { phoneRole } from "../phone/plan.ts";
import type { Role, Surface } from "../types.ts";

const roleKey = (id: string, role: Role) => `${id}\0${role}`;
const allPoses = (sizes: readonly (number | string)[]) =>
  new Set(["light", "dark"].flatMap((theme) => sizes.map((size) => `${theme}-${size}`)));
const proofSurfaces = {
  web: {
    required: allPoses(webSizes.map(({ width }) => width)),
    isBranded: isBrandedWeb,
    build: "web-kin-only",
    measure: hasMeasuredArtifacts,
  },
  desktop: {
    required: new Set(desktopPoses.map(({ theme, width }) => `${theme}-${width}`)),
    isBranded: isBrandedDesktop,
    build: "desktop",
    measure: hasMeasuredArtifacts,
  },
  phone: {
    required: allPoses(phoneSizes),
    isBranded: isBrandedPhoneMetro,
    build: "phone-kin-only",
    measure: hasMeasuredPhoneArtifacts,
  },
} as const;
type CoverageCounts = {
  catalogued: number;
  authored: number;
  executable: number;
  proven: number;
};

type NamedRun = { readonly dir: string; readonly manifest: CaptureManifest };

function byRole(catalogue: ReadonlyArray<LoadedEntry>, aliases: ReturnType<typeof readAliases>) {
  const entries = new Map(catalogue.map((entry) => [entry.id, entry]));
  const ids = new Set(entries.keys());
  return (covers: readonly string[], surface: Surface, role: Role) => {
    const matches = new Set<LoadedEntry>();
    for (const id of covers) {
      const resolved = resolveCover(id, ids, aliases);
      if (resolved.status !== "current" && resolved.status !== "alias") continue;
      const entry = entries.get(resolved.id);
      if (entry?.surface === surface && entry.roles.includes(role)) matches.add(entry);
    }
    return [...matches];
  };
}

async function provenClaims(
  catalogue: ReadonlyArray<LoadedEntry>,
  run: NamedRun,
  surface: Surface,
  aliases: ReturnType<typeof readAliases>,
) {
  const { required, isBranded, build, measure } = proofSurfaces[surface];
  const claims = byRole(catalogue, aliases);
  const proven = new Set<string>();
  type Pose = CaptureManifest["captures"][number];
  const groups = new Map<string, Pose[]>();
  const rejected = new Set(run.manifest.failed.map(capturePath));
  const byPath = new Map<string, number>();
  for (const item of run.manifest.captures) {
    const path = capturePath(item);
    byPath.set(path, (byPath.get(path) ?? 0) + 1);
    if (item.surface !== surface || !required.has(`${item.theme}-${item.size}`)) continue;
    const key = JSON.stringify([item.scenario, item.as]);
    const poses = groups.get(key) ?? [];
    poses.push(item);
    groups.set(key, poses);
  }
  for (const poses of groups.values()) {
    if (poses.length !== required.size) continue;
    const found = new Set(poses.map((item) => `${item.theme}-${item.size}`));
    if ([...required].some((pose) => !found.has(pose))) continue;
    const first = poses[0]!;
    const brand = first.brand;
    if (!isBranded(brand) || !brand || !first.commit) continue;
    const subject = claims(first.covers, surface, first.as);
    if (subject.length !== 1) continue;
    const entry = subject[0]!;
    if (entry.product === "t3-coding" || (entry.builds && !entry.builds.includes(build))) continue;
    if (
      poses.some((item) => {
        const path = capturePath(item);
        const covered = claims(item.covers, surface, item.as);
        return (
          byPath.get(path) !== 1 ||
          rejected.has(path) ||
          item.commit !== first.commit ||
          item.status !== "accepted" ||
          (surface !== "web" && item.hostNameAudit !== "passed") ||
          item.publicWeb === true ||
          item.kitSummary?.pending === true ||
          item.expectedRules?.some((id) => (item.ruleHits?.[id] ?? 0) < 1) ||
          (surface === "phone"
            ? item.phonePlatform !== undefined || item.phoneBuild !== brandedIPhone.variant
            : !item.witness?.length ||
              item.witnessControls?.base !== "rejected" ||
              item.witnessControls?.unbranded !== "rejected") ||
          item.note ||
          !isBranded(item.brand) ||
          !sameBrand(brand, item.brand) ||
          covered.length !== 1 ||
          covered[0] !== entry
        );
      })
    )
      continue;
    if ((await Promise.all(poses.map((item) => measure(run.dir, item)))).every(Boolean))
      proven.add(roleKey(entry.id, first.as));
  }
  return proven;
}

export const provenWebClaims = (
  catalogue: ReadonlyArray<LoadedEntry>,
  run: NamedRun,
  aliases = readAliases(),
) => provenClaims(catalogue, run, "web", aliases);

export const provenDesktopClaims = (
  catalogue: ReadonlyArray<LoadedEntry>,
  run: NamedRun,
  aliases = readAliases(),
) => provenClaims(catalogue, run, "desktop", aliases);

export const provenPhoneClaims = (
  catalogue: ReadonlyArray<LoadedEntry>,
  run: NamedRun,
  aliases = readAliases(),
) => provenClaims(catalogue, run, "phone", aliases);

export async function coverage(
  catalogue: ReadonlyArray<LoadedEntry>,
  run?: NamedRun,
  aliases = readAliases(),
) {
  const claims = byRole(catalogue, aliases);

  const authored = new Set<string>();
  const executable = new Set<string>();
  function record(
    covers: readonly string[],
    surface: Surface,
    role: Role,
    preflight: () => unknown,
  ) {
    const keys = claims(covers, surface, role).map(({ id }) => roleKey(id, role));
    if (!keys.length) return;
    try {
      preflight();
      for (const key of keys) executable.add(key);
    } catch (error) {
      if (
        surface === "phone" &&
        error instanceof Error &&
        error.message.endsWith("scenario provides prose instructions")
      )
        return;
    }
    for (const key of keys) authored.add(key);
  }

  for (const { scenario } of await listScenarios()) {
    if (scenario.open.web !== undefined)
      record(scenario.covers, "web", scenario.as, () => {
        for (const { width } of webSizes) preflightWeb(scenario, width);
      });
    if (scenario.open.phone !== undefined)
      record(scenario.covers, "phone", phoneRole(scenario), () => preflightPhone(scenario, "kin"));
  }
  for (const { scenario } of desktopPlan())
    if (scenario) record([scenario.id], "desktop", scenario.as, () => preflightDesktop(scenario));

  const proven = new Set<string>();
  if (run) {
    const bySurface = await Promise.all([
      provenWebClaims(catalogue, run, aliases),
      provenDesktopClaims(catalogue, run, aliases),
      provenPhoneClaims(catalogue, run, aliases),
    ]);
    for (const claims of bySurface) for (const key of claims) proven.add(key);
  }

  const rows = catalogue.flatMap((entry) =>
    roles
      .filter((role) => entry.roles.includes(role))
      .map((role) => {
        const key = roleKey(entry.id, role);
        return {
          entry,
          role,
          authored: authored.has(key),
          executable: executable.has(key),
          proven: proven.has(key),
        };
      }),
  );
  const totals = new Map<
    string,
    CoverageCounts & { product: string; surface: Surface; role: Role }
  >();
  for (const row of rows) {
    const { entry, role } = row;
    const product = entry.product ?? "unspecified";
    const key = JSON.stringify([product, entry.surface, role]);
    const counts = totals.get(key) ?? {
      product,
      surface: entry.surface,
      role,
      catalogued: 0,
      authored: 0,
      executable: 0,
      proven: 0,
    };
    totals.set(key, counts);
    counts.catalogued++;
    if (row.authored) counts.authored++;
    if (row.executable) counts.executable++;
    if (row.proven) counts.proven++;
  }
  return {
    run: run ? NodePath.basename(NodePath.resolve(run.dir)) : null,
    rows,
    totals: [...totals.values()].sort(
      (a, b) =>
        a.product.localeCompare(b.product) ||
        a.surface.localeCompare(b.surface) ||
        roles.indexOf(a.role) - roles.indexOf(b.role),
    ),
  };
}
