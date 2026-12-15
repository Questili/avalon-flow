// oxlint-disable effecttsgo/node-builtin-import -- Reads the real legal pages, routing and publish script.
import * as NodeFS from "node:fs";

import { describe, expect, it } from "vite-plus/test";

import { appLinks } from "./app-links.ts";

const firstFingerprint = Array.from({ length: 32 }, () => "ab").join(":");
const secondFingerprint = Array.from({ length: 32 }, () => "01").join(":");

describe("Avalon Flow hosted app links", () => {
  it("only advertises the production apps, accepting multiple Android signing certificates", () => {
    expect(
      appLinks({
        KIN_APPLE_TEAM_ID: "ABCDEF1234",
        KIN_ANDROID_CERT_SHA256: `${firstFingerprint}, ${secondFingerprint}, ${firstFingerprint}`,
      }),
    ).toEqual({
      "apple-app-site-association.json": {
        applinks: {
          details: [
            { appIDs: ["ABCDEF1234.com.gldroger.kin"], components: [{ "/": "/threads/*" }] },
          ],
        },
      },
      "assetlinks.json": [
        {
          relation: ["delegate_permission/common.handle_all_urls"],
          target: {
            namespace: "android_app",
            package_name: "com.gldroger.kin",
            sha256_cert_fingerprints: [firstFingerprint.toUpperCase(), secondFingerprint],
          },
        },
      ],
    });
  });

  it("makes no claim when the corresponding signing identity is missing", () => {
    expect(appLinks({})).toEqual({
      "apple-app-site-association.json": { applinks: { details: [] } },
      "assetlinks.json": [],
    });
    expect(appLinks({ KIN_APPLE_TEAM_ID: "ABCDEF1234" })["assetlinks.json"]).toEqual([]);
    expect(
      appLinks({ KIN_ANDROID_CERT_SHA256: firstFingerprint })["apple-app-site-association.json"],
    ).toEqual({ applinks: { details: [] } });
  });

  it.each(["abcdef1234", "ABCDEF123", "ABCDEF1234\n"])(
    "rejects invalid Apple team ID %j",
    (value) => {
      expect(() => appLinks({ KIN_APPLE_TEAM_ID: value })).toThrow("KIN_APPLE_TEAM_ID");
    },
  );

  it.each([
    " ",
    firstFingerprint.slice(3),
    firstFingerprint.replace("ab", "gg"),
    `${firstFingerprint},`,
  ])("rejects invalid Android fingerprint list %j", (value) => {
    expect(() => appLinks({ KIN_ANDROID_CERT_SHA256: value })).toThrow("KIN_ANDROID_CERT_SHA256");
  });
});

describe("Avalon Flow hosted legal pages", () => {
  const here = new URL(".", import.meta.url);
  const legalDir = new URL("legal/", here);
  const config = JSON.parse(NodeFS.readFileSync(new URL("vercel-output.json", here), "utf8")) as {
    routes: Array<
      | { handle: string }
      | { src: string; dest?: string; status?: number; headers?: Record<string, string> }
    >;
  };
  const legalFiles = NodeFS.readdirSync(legalDir).map((name) => `/legal/${name}`);
  const files = new Set([
    "/index.html",
    "/.well-known/apple-app-site-association.json",
    ...legalFiles,
  ]);

  // Vercel's routing for a prebuilt output: routes in order, then the filesystem, then the rest.
  const serve = (pathname: string) => {
    for (const route of config.routes) {
      if ("handle" in route) {
        if (files.has(pathname)) return { file: pathname };
        continue;
      }
      const match = new RegExp(`^${route.src.replace(/^\^|\$$/g, "")}$`).exec(pathname);
      if (!match) continue;
      if (route.status) return { status: route.status, location: route.headers?.Location };
      const dest = route.dest!.replace(/\$(\d)/g, (_, index: string) => match[Number(index)]!);
      return files.has(dest) ? { file: dest } : { missing: dest };
    }
    return { missing: pathname };
  };

  it("serves both documents and the legal index ahead of the app's client routing", () => {
    for (const [path, file] of [
      ["/privacy-policy", "/legal/privacy-policy.html"],
      ["/privacy-policy/", "/legal/privacy-policy.html"],
      ["/terms-of-service", "/legal/terms-of-service.html"],
      ["/terms-of-service/", "/legal/terms-of-service.html"],
      ["/legal", "/legal/index.html"],
      ["/legal/", "/legal/index.html"],
      ["/legal/legal.css", "/legal/legal.css"],
      ["/threads/abc", "/index.html"],
      ["/.well-known/apple-app-site-association", "/.well-known/apple-app-site-association.json"],
    ]) {
      expect(serve(path!), path).toEqual({ file });
    }
    expect(serve("/security-policy")).toEqual({
      status: 308,
      location: "https://github.com/Questili/avalon-flow/security/policy",
    });
  });

  it("publishes the pages into the static output", () => {
    expect(NodeFS.readFileSync(new URL("publish.sh", here), "utf8")).toContain(
      'cp -R "$repo/ops/kin/hosted-app/legal" "$scratch/deploy/.vercel/output/static/legal"',
    );
  });

  it.each(legalFiles.filter((file) => file.endsWith(".html")))(
    "%s is dated, script-free, and links only to pages that exist",
    (file) => {
      const html = NodeFS.readFileSync(new URL(file.slice("/legal/".length), legalDir), "utf8");
      expect(html).toContain("Last updated 15 December 2026");
      expect(html).not.toMatch(/<script|t3\.codes|\[[A-Z]/);
      const localLinks = [...html.matchAll(/(?:href)="(\/[^"#]*)/g)].map((match) => match[1]!);
      expect(localLinks.length).toBeGreaterThan(0);
      for (const link of localLinks) {
        if (link === "/favicon.ico") continue;
        expect(serve(link), link).toHaveProperty("file");
        expect(serve(link), link).not.toEqual({ file: "/index.html" });
      }
    },
  );
});
