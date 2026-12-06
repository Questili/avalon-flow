// @effect-diagnostics nodeBuiltinImport:off - compares the checked-in generated inventory to source.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { causes, explainBranch } from "./causes.ts";
import { ROOT } from "./generate.ts";
import { canonicalCovers, readAliases, readCatalogue, resolveCover } from "./index.ts";
import { builds } from "./model.ts";
import { normalize } from "./normalize.ts";
import { commandRoles } from "./policy.ts";
import { sourceReader } from "./source.ts";
import type { Candidate } from "./web/inventory.ts";

const inventory = readCatalogue();
const ids = new Set(inventory.map(({ id }) => id));
const aliases = readAliases();
const byId = new Map(inventory.map((entry) => [entry.id, entry]));
const resolution = (id: string) => resolveCover(id, ids, aliases);
function entry(id: string) {
  const result = resolution(id);
  return result.status === "alias" || result.status === "current" ? byId.get(result.id) : undefined;
}

describe("catalogue", () => {
  it("preserves build, state, role and provenance metadata through the loader", () => {
    for (const {
      id,
      surface,
      builds: supported,
      product,
      label,
      roleEvidence,
      roles,
      cause,
    } of inventory) {
      expect(id.startsWith(surface + ".")).toBe(true);
      expect(supported?.length).toBeGreaterThan(0);
      expect(supported?.every((build) => builds.includes(build))).toBe(true);
      expect(label).toBeTruthy();
      expect(roles.length).toBeGreaterThan(0);
      expect(new Set(roles).size).toBe(roles.length);
      expect(roleEvidence).toBeTruthy();
      expect(cause).toBeTruthy();
      if (product === "t3-coding") expect(supported).not.toContain("web-kin-only");
    }
    expect(new Set(inventory.map((row) => row.id)).size).toBe(inventory.length);
  });

  it("resolves all authored IDs and does not turn exclusions into claims", () => {
    const authored = new Set(
      JSON.parse(
        NodeChildProcess.execFileSync(
          process.execPath,
          [
            "--input-type=module",
            "-e",
            'import {listScenarios} from "./scripts/kin-sim/core/scenarios.ts"; console.log(JSON.stringify((await listScenarios()).flatMap(({scenario}) => scenario.covers)));',
          ],
          { cwd: ROOT, encoding: "utf8" },
        ),
      ) as string[],
    );
    expect([...authored].filter((id) => resolution(id).status === "unknown")).toEqual([]);
    // The sweep dropped extra claims for the host loading branch, brief switch, and duplicate chat alert.
    expect(canonicalCovers(authored, inventory, aliases).size).toBeGreaterThanOrEqual(2_530);
    for (const [id, alias] of Object.entries(aliases)) {
      expect(ids.has(id)).toBe(false);
      if ("id" in alias) {
        expect(ids.has(alias.id)).toBe(true);
        expect(alias.id.split(".")[0]).toBe(id.split(".")[0]);
      } else expect(alias.excluded).toBeTruthy();
    }
    const single = canonicalCovers(
      ["web.country-question-card.pending-kin-country-ask-notnow", "web.kin-chat.empty.huge"],
      inventory,
      aliases,
    );
    expect([...single]).toEqual(["web.country-question-card.pending"]);
    expect(resolution("web.kin-chat.empty.huge").status).toBe("excluded");
    expect(resolution("web.not-a-real-id").status).toBe("unknown");
  });

  it("keeps role eligibility distinct from data scope and from coding builds", () => {
    expect(commandRoles("kin.reach.set")).toEqual(["owner", "co-owner"]);
    expect(commandRoles("kin.work.deals")).toEqual(["owner", "co-owner", "lead", "teammate"]);
    expect(entry("web.who-can-message.pending")?.roles).toEqual(["owner", "co-owner"]);
    expect(entry("phone.settings.appearance-hidden-coding")).toBeUndefined();
    expect(
      inventory
        .filter((row) => row.product === "t3-coding")
        .every((row) => row.roles.join() === "owner"),
    ).toBe(true);
  });

  it("drops phantom failure expansions despite the read declaring a typed cause", () => {
    const pathName = "apps/web/src/kin/mock.tsx";
    const source = `const read = make({tag:"kin.work.deals"});
export function Screen() {
  const result = useAtomValue(read);
  if (result.failed) return <KinLoadFailed cause={null} />;
  return <Ready />;
}`;
    const read = sourceReader(NodePath, (p) =>
      p === pathName
        ? source
        : p === "apps/web/src/kin/kinNoCode.ts"
          ? NodeFS.readFileSync(new URL(p, ROOT), "utf8")
          : undefined,
    );
    const candidate = (variant: string): Candidate => ({
      origin: "failed",
      failureVariant: variant,
      id: "web.test." + variant,
      screen: "Test",
      surface: "web",
      reach: "/kin",
      roles: ["owner"],
      cause: "",
      source: pathName + ":4",
      state: "failed",
    });
    const result = normalize(read, [candidate("offline"), candidate("refused"), candidate("busy")]);
    expect(result.entries.map(({ id }) => id)).toEqual(["web.test.offline"]);
    expect(result.aliases["web.test.refused"]).toHaveProperty("excluded");
    const actual = inventory.filter(
      (row) => row.source === "apps/web/src/kin/KinWorkDates.tsx:269",
    );
    expect(actual.map(({ state }) => state)).toEqual(["failed:no-answer"]);
    expect(entry("phone.host.status-failed-not-allowed")).toBeUndefined();
    expect(entry("phone.money.outlook.outlook-failed-not-allowed")).toBeUndefined();
    expect(entry("phone.deal.deal-failed-conflict")?.state).toBe("failed:conflict");
  });

  it("uses the branch's RPC, not other imported or sibling operations", () => {
    const app = "apps/web/src/kin/example.tsx";
    const adapter = "apps/web/src/kin/api.ts";
    const sources: Record<string, string> = {
      [app]: `import { useThings } from "./api";
const unrelated = cmd({tag:"kin.groups.rename"});
export function Screen() {
  const result = useThings();
  const [opened] = useState(false);
  if (result.pending) return <Skeleton />;
  return opened && <PopoverPopup />;
}`,
      [adapter]: `const read = cmd({tag:"kin.chats.subscribe"});
const otherWrite = cmd({tag:"kin.groups.rename"});
export function useThings() {
  const unneeded = otherWrite();
  return read();
}`,
    };
    const reader = sourceReader(NodePath, (file) => sources[file]);
    const resolver = causes(reader);
    const parsed = reader.source(app)!;
    const loading = parsed.rendered(6, "loading")!;
    const popover = parsed.rendered(7, "popover")!;
    expect(explainBranch(loading, "loading", resolver)).toMatch(/^kin\.chats\.subscribe →/);
    expect(explainBranch(loading, "loading", resolver)).not.toContain("kin.groups.rename");
    expect(explainBranch(popover, "popover", resolver)).not.toContain("kin.chats.subscribe");
    expect(entry("web.chat-list-kin-sidebar.loading")?.cause).toMatch(/^kin\.chats\.subscribe →/);
    expect(entry("web.deals.failed-kin-deals-loadfailed.offline")?.cause).toMatch(
      /^kin\.work\.deals →/,
    );
    expect(entry("web.settings-check-ins.failed-asyncresult-isfailure-result")?.cause).toMatch(
      /^kin\.checkIns\.list →/,
    );
  });

  it("does not inherit methods from unselected shared client members", () => {
    const app = "apps/web/src/kin/Base.tsx";
    const adapter = "packages/client-runtime/src/kin/kinScreenReads.ts";
    const client = "packages/client-runtime/src/kin/kinClient.ts";
    const parts: Record<string, string> = {
      [app]: `export function Screen() {
  const read = kinReads.summary();
  if (read.pending) return <Skeleton />;
  return <Content />;
}`,
      [adapter]: `export function makeKinScreenReads(kinClient) {
  const summary = () => kinClient.receipts();
  const unrelated = () => kinClient.confirm();
  return { summary, unrelated };
}`,
      [client]: `export function makeKinClient() {
  const kinClient = {
    receipts: command({ tag: "kin.work.receipts" }),
    confirm: command({ tag: "kin.work.confirm" }),
  };
  return kinClient;
}`,
    };
    const reader = sourceReader(NodePath, (file) => parts[file]);
    const render = reader.source(app)!.rendered(3, "loading")!;
    expect(explainBranch(render, "loading", causes(reader))).toMatch(/^kin\.work\.receipts →/);
    expect(entry("phone.company.profile-failed-busy")?.cause).toMatch(
      /^kin\.work\.companyProfile →/,
    );
    expect(entry("web.receipts.failed-kin-receipts-loadfailed.busy")?.cause).toMatch(
      /^kin\.work\.receipts →/,
    );
  });

  it("keeps prerequisites explicit for non-RPC boundary states", () => {
    expect(entry("web.join-invite-link.http-expired")?.builds).toEqual(["web-kin-only"]);
    expect(entry("web.invoice-actions-result.pdf-paint")?.prerequisite).toContain("PDF renderer");
    expect(entry("phone.chat.composer.resume-stale-keyboard")?.platform).toBe("android");
    expect(entry("phone.tasks.cross-midnight")?.prerequisite).toContain("midnight");
    expect(entry("desktop.kin-shell.fullscreen")?.prerequisite).toContain("Electron shell");
  });

  it("keeps the current source anchor of the audited document and import states", () => {
    for (const [id, l] of [
      ["phone.docs.one", "renderItem"],
      ["phone.import.checked", "step === 2"],
    ]) {
      const source = entry(id!)!.source;
      const last = source.lastIndexOf(":");
      const body = NodeFS.readFileSync(new URL(source.slice(0, last), ROOT), "utf8");
      expect(body.split("\n")[Number(source.slice(last + 1)) - 1]).toContain(l!);
    }
  });
});
