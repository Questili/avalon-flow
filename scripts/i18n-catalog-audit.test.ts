// @effect-diagnostics nodeBuiltinImport:off - Unit tests use temporary directories for fixture catalogs.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";

import {
  auditCatalogs,
  auditLocaleCatalog,
  isMultiWordSentence,
  runCli,
} from "./i18n-catalog-audit.ts";

it("flags untranslated multi-word flat strings over 10 chars and ignores short or translated entries", () => {
  const result = auditLocaleCatalog({
    app: "apps/web",
    locale: "de",
    enCatalog: {
      k1: "Open",
      k2: "Copy link",
      k3: "This sentence was left untranslated in German.",
      k4: "This sentence was properly translated into German.",
    },
    localeCatalog: {
      k1: "Open",
      k2: "Copy link",
      k3: "This sentence was left untranslated in German.",
      k4: "Dieser Satz wurde korrekt ins Deutsche übersetzt.",
    },
    allowlist: {},
    baselineCount: 0,
  });

  expect(result.totalMultiWordEntries).toBe(2);
  expect(result.untranslatedEntries.map((entry) => entry.key)).toEqual(["k3"]);
  expect(result.placeholderMismatches).toEqual([]);
  expect(result.completenessPercent).toBe(50);
});

it("detects untranslated array entries and fails immediately on missing or renamed placeholders", () => {
  const result = auditLocaleCatalog({
    app: "apps/desktop",
    locale: "fr",
    enCatalog: {
      untranslated: ["Version ", ["version"], " is available. It can contain a fix."],
      missingPlaceholder: ["Downloading ", ["version"], " (", ["percent"], "%)."],
      renamedPlaceholder: ["Update to ", ["version"]],
      validTranslated: ["Version ", ["version"], " is ready to install now."],
    },
    localeCatalog: {
      untranslated: ["Version ", ["version"], " is available. It can contain a fix."],
      missingPlaceholder: ["Téléchargement en cours (", ["percent"], " %)."],
      renamedPlaceholder: ["Mettre à jour vers ", ["release"]],
      validTranslated: ["La version ", ["version"], " est prête à être installée."],
    },
    allowlist: {},
    baselineCount: 10,
  });

  expect(result.untranslatedEntries.map((entry) => entry.key)).toEqual(["untranslated"]);
  expect(result.placeholderMismatches).toEqual([
    {
      app: "apps/desktop",
      locale: "fr",
      key: "missingPlaceholder",
      kind: "placeholder",
      expected: ["percent", "version"],
      actual: ["percent"],
    },
    {
      app: "apps/desktop",
      locale: "fr",
      key: "renamedPlaceholder",
      kind: "placeholder",
      expected: ["version"],
      actual: ["release"],
    },
  ]);
});

it("allows locale-specific plural categories while catching select branch mismatches", () => {
  const result = auditLocaleCatalog({
    app: "apps/web",
    locale: "ja",
    enCatalog: {
      pluralOk: [
        "Loaded ",
        ["count", "plural", { one: [["count"], " file"], other: [["count"], " files"] }],
      ],
      selectBroken: [
        "Merge ",
        ["term", "select", { mr: "merge request", cr: "change request", other: "pull request" }],
      ],
    },
    localeCatalog: {
      pluralOk: ["読み込み済み: ", ["count"], " 件のファイル"],
      selectBroken: [
        "マージ: ",
        ["term", "select", { mr: "マージリクエスト", other: "プルリクエスト" }],
      ],
    },
    allowlist: {},
    baselineCount: 0,
  });

  expect(result.placeholderMismatches).toEqual([
    {
      app: "apps/web",
      locale: "ja",
      key: "selectBroken",
      kind: "select-branches",
      expected: ["select:term={cr,mr,other}"],
      actual: ["select:term={mr,other}"],
    },
  ]);
});

it("respects allowlist entries and branding brand-only strings", () => {
  expect(isMultiWordSentence("T3 Code")).toBe(false);
  expect(isMultiWordSentence("Avalon Flow")).toBe(false);
  expect(isMultiWordSentence("T3 Code Desktop")).toBe(false);
  expect(isMultiWordSentence("T3 Code failed to start")).toBe(true);

  const result = auditLocaleCatalog({
    app: "apps/web",
    locale: "es",
    enCatalog: {
      brandOnly: "T3 Code",
      allowlisted: "Tailscale HTTPS",
      realSentence: "T3 Code failed to start",
    },
    localeCatalog: {
      brandOnly: "T3 Code",
      allowlisted: "Tailscale HTTPS",
      realSentence: "T3 Code failed to start",
    },
    allowlist: {
      allowlisted: { text: "Tailscale HTTPS", reason: "Protocol name" },
    },
    baselineCount: 1,
  });

  expect(result.untranslatedEntries.map((entry) => entry.key)).toEqual(["realSentence"]);
});

it("enforces baseline ratchet and supports --update-baseline", () => {
  const tempRoot = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "i18n-catalog-audit-"));
  try {
    const appDir = NodePath.join(tempRoot, "apps/web");
    const translationsDir = NodePath.join(appDir, "src/i18n/translations");
    NodeFS.mkdirSync(translationsDir, { recursive: true });
    NodeFS.mkdirSync(NodePath.join(tempRoot, "scripts"), { recursive: true });

    NodeFS.writeFileSync(
      NodePath.join(appDir, "gt.config.json"),
      JSON.stringify({
        defaultLocale: "en",
        locales: ["de"],
        files: { gt: { output: "src/i18n/translations/[locale].json" } },
      }),
    );
    NodeFS.writeFileSync(
      NodePath.join(translationsDir, "en.json"),
      JSON.stringify({
        k1: "First untranslated English sentence.",
        k2: "Second untranslated English sentence.",
      }),
    );
    NodeFS.writeFileSync(
      NodePath.join(translationsDir, "de.json"),
      JSON.stringify({
        k1: "First untranslated English sentence.",
        k2: "Second untranslated English sentence.",
      }),
    );
    NodeFS.writeFileSync(
      NodePath.join(tempRoot, "scripts/kin-i18n-catalog-baseline.json"),
      JSON.stringify({ "apps/web": { de: 1 } }),
    );
    NodeFS.writeFileSync(
      NodePath.join(tempRoot, "scripts/i18n-catalog-allowlist.json"),
      JSON.stringify({}),
    );

    const failing = auditCatalogs({ root: tempRoot, apps: ["apps/web"] });
    expect(failing.ratchetFailures).toHaveLength(1);
    expect(failing.ratchetFailures[0]?.untranslatedEntries.map((e) => e.key)).toEqual(["k1", "k2"]);

    // Updating the baseline writes the current counts and allows subsequent checks to pass.
    NodeFS.mkdirSync(NodePath.join(tempRoot, "apps/mobile/src/i18n/translations"), {
      recursive: true,
    });
    NodeFS.mkdirSync(NodePath.join(tempRoot, "apps/desktop/src/i18n/translations"), {
      recursive: true,
    });
    for (const extra of ["apps/mobile", "apps/desktop"]) {
      NodeFS.writeFileSync(
        NodePath.join(tempRoot, extra, "gt.config.json"),
        JSON.stringify({
          defaultLocale: "en",
          locales: ["de"],
          files: { gt: { output: "src/i18n/translations/[locale].json" } },
        }),
      );
      NodeFS.writeFileSync(
        NodePath.join(tempRoot, extra, "src/i18n/translations/en.json"),
        JSON.stringify({}),
      );
      NodeFS.writeFileSync(
        NodePath.join(tempRoot, extra, "src/i18n/translations/de.json"),
        JSON.stringify({}),
      );
    }

    expect(runCli([], tempRoot)).toBe(1);
    expect(runCli(["--update-baseline"], tempRoot)).toBe(0);
    expect(runCli([], tempRoot)).toBe(0);

    const writtenBaseline = JSON.parse(
      NodeFS.readFileSync(
        NodePath.join(tempRoot, "scripts/kin-i18n-catalog-baseline.json"),
        "utf8",
      ),
    ) as Record<string, Record<string, number>>;
    expect(writtenBaseline["apps/web"]?.de).toBe(2);
  } finally {
    NodeFS.rmSync(tempRoot, { recursive: true, force: true });
  }
});
