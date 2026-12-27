// oxlint-disable effecttsgo/node-builtin-import -- reads the static pages, routing table and publish script, and runs the phone link page's script.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeVM from "node:vm";

import { describe, expect, it } from "vite-plus/test";

import { appLinks } from "./app-links.ts";

const firstFingerprint = Array.from({ length: 32 }, () => "ab").join(":");
const secondFingerprint = Array.from({ length: 32 }, () => "01").join(":");

describe("Avalon Flow hosted app links", () => {
  it("only advertises the production apps, accepting multiple Android signing certificates", () => {
    expect(
      appLinks({
        AVALON_APPLE_TEAM_ID: "ABCDEF1234",
        AVALON_ANDROID_CERT_SHA256: `${firstFingerprint}, ${secondFingerprint}, ${firstFingerprint}`,
      }),
    ).toEqual({
      "apple-app-site-association.json": {
        applinks: {
          details: [
            {
              appIDs: ["ABCDEF1234.com.gldroger.kin"],
              components: [{ "/": "/threads/*" }, { "/": "/kin/join" }],
            },
          ],
        },
        webcredentials: { apps: ["ABCDEF1234.com.gldroger.kin"] },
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
      "apple-app-site-association.json": {
        applinks: { details: [] },
        webcredentials: { apps: [] },
      },
      "assetlinks.json": [],
    });
    expect(appLinks({ AVALON_APPLE_TEAM_ID: "ABCDEF1234" })["assetlinks.json"]).toEqual([]);
    expect(
      appLinks({ AVALON_ANDROID_CERT_SHA256: firstFingerprint })["apple-app-site-association.json"],
    ).toEqual({ applinks: { details: [] }, webcredentials: { apps: [] } });
  });

  it.each(["abcdef1234", "ABCDEF123", "ABCDEF1234\n"])(
    "rejects invalid Apple team ID %j",
    (value) => {
      expect(() => appLinks({ AVALON_APPLE_TEAM_ID: value })).toThrow("AVALON_APPLE_TEAM_ID");
    },
  );

  it.each([
    " ",
    firstFingerprint.slice(3),
    firstFingerprint.replace("ab", "gg"),
    `${firstFingerprint},`,
  ])("rejects invalid Android fingerprint list %j", (value) => {
    expect(() => appLinks({ AVALON_ANDROID_CERT_SHA256: value })).toThrow(
      "AVALON_ANDROID_CERT_SHA256",
    );
  });
});

const read = (name: string) => NodeFS.readFileSync(new URL(name, import.meta.url), "utf8");
const phonePage = () => read("./phone-link.html");

describe("the hosted phone link page", () => {
  it("is served at /kin/join, /kin-oauth and its own file with the sign-in page's headers", () => {
    const page = phonePage();
    const hash = (text: string) =>
      `'sha256-${NodeCrypto.createHash("sha256").update(text).digest("base64")}'`;
    const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    const styles = [...page.matchAll(/<style>([\s\S]*?)<\/style>/g)];
    expect([scripts.length, styles.length, / style=/.test(page)]).toEqual([1, 1, false]);
    const routes: ReadonlyArray<{
      readonly src?: string;
      readonly dest?: string;
      readonly handle?: string;
      readonly headers?: Record<string, string>;
    }> = JSON.parse(read("./vercel-output.json")).routes;
    // Vercel matches `src` against the whole path, in order, until the filesystem step.
    const served = (path: string) =>
      routes
        .slice(
          0,
          routes.findIndex((route) => route.handle === "filesystem"),
        )
        .find((route) => route.src !== undefined && new RegExp(`^${route.src}$`).test(path));
    for (const path of ["/kin/join", "/kin/join/", "/kin-oauth", "/kin-oauth/", "/phone-link.html"])
      expect(served(path), path).toEqual({
        src: expect.any(String),
        dest: "/phone-link.html",
        headers: {
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
          "X-Content-Type-Options": "nosniff",
          "X-Frame-Options": "DENY",
          "X-Robots-Tag": "noindex",
          "Content-Security-Policy": `default-src 'none'; script-src ${hash(scripts[0]![1]!)}; style-src ${hash(styles[0]![1]!)}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
        },
      });
    for (const path of ["/kin/joined", "/kin", "/threads/x", "/kin-oauthx"])
      expect(served(path), path).toBeUndefined();
  });

  /** Runs the page's script at `/kin/join#link=<link>`; what it shows and where its button goes. */
  const openLink = (link: string) => {
    const script = /<script>([\s\S]*?)<\/script>/.exec(phonePage())?.[1] ?? "";
    const elements: Record<
      string,
      { textContent: string; hidden: boolean; href: string; setAttribute: () => void }
    > = {};
    for (const id of ["title", "detail", "invite", "host", "link", "copy", "browser"])
      elements[id] = {
        textContent: "",
        hidden: id === "invite",
        href: "#",
        setAttribute: () => undefined,
      };
    NodeVM.runInNewContext(script, {
      URL,
      URLSearchParams,
      location: { pathname: "/kin/join", hash: `#${new URLSearchParams({ link })}` },
      history: { replaceState: () => undefined },
      document: { getElementById: (id: string) => elements[id] },
      navigator: {},
    });
    return {
      shown: !elements.invite!.hidden,
      title: elements.title!.textContent,
      host: elements.host!.textContent,
      href: elements.browser!.href,
    };
  };

  it("names the invite's host above its button, and offers no button for anything else", () => {
    expect(openLink("https://team.example/avalon/invite#org.invite.secret")).toEqual({
      shown: true,
      title: "Open your invite",
      host: "This invite is for team.example",
      href: "https://team.example/avalon/invite#org.invite.secret",
    });
    for (const link of [
      "http://team.example/avalon/invite#s1",
      "https://team.example/avalon/invite#s1\n",
      "https://team.example/avalon/invite#s1\u0085",
      "https://user@team.example/avalon/invite#s1",
      "https://team.example/avalon/invite/../pair#s1",
      "javascript:alert(1)//https://team.example/avalon/invite#s1",
    ])
      expect(openLink(link).shown, link).toBe(false);
  });

  it("names a sign-in link's host above its button, and offers no button for a changed one", () => {
    expect(openLink("https://team.example/pair#token=t")).toEqual({
      shown: true,
      title: "Open your sign-in link",
      host: "This sign-in link is for team.example",
      href: "https://team.example/pair#token=t",
    });
    for (const link of [
      "http://team.example/pair#token=t",
      "https://user@team.example/pair#token=t",
      "https://team.example/pair#token=t\n",
      "https://team.example/pair#token=t\u0085",
      "https://team.example/x/../pair#token=t",
      "https://team.example/pair/x#token=t",
      "https://team.example/pair?next=x#token=t",
      "https://team.example/pair#s1",
      "https://team.example/pair#token=",
      "https://team.example/pair#token=t&next=x",
      "javascript:alert(1)//https://team.example/pair#token=t",
    ])
      expect(openLink(link).shown, link).toBe(false);
  });
});

describe("Avalon Flow hosted legal and download pages", () => {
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
    "/download/index.html",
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
      ["/download", "/download/index.html"],
      ["/download/", "/download/index.html"],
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
    const publish = NodeFS.readFileSync(new URL("publish.sh", here), "utf8");
    for (const dir of ["legal", "download"]) {
      expect(publish).toContain(
        `cp -R "$repo/ops/avalon/hosted-app/${dir}" "$scratch/deploy/.vercel/output/static/${dir}"`,
      );
    }
  });

  const installers = [
    ["mac-arm64", "dmg", "dmg"],
    ["windows-x64", "nsis", "exe"],
    ["linux-x64", "AppImage", "AppImage"],
  ] as const;

  it("the download page links only to pages that exist and to this repository's releases", () => {
    const html = NodeFS.readFileSync(new URL("download/index.html", here), "utf8");
    expect(html).not.toMatch(/t3\.codes|pingdotgg/);
    const links = [...html.matchAll(/href="([^"#]+)/g)].map((match) => match[1]!);
    for (const link of links.filter((link) => link.startsWith("/") && link !== "/favicon.ico")) {
      expect(serve(link), link).toHaveProperty("file");
    }
    const releases = "https://github.com/Questili/avalon-flow/releases";
    expect(links.filter((link) => link.startsWith("https:")).toSorted()).toEqual(
      [
        releases,
        ...installers.map(
          ([name, , ext]) => `${releases}/latest/download/Avalon-Flow-${name}.${ext}`,
        ),
        `${releases}/latest/download/SHA256SUMS`,
      ].toSorted(),
    );
  });

  it("the desktop release publishes the version-less file names the download page links to", () => {
    const workflow = NodeFS.readFileSync(
      new URL("../../../.github/workflows/avalon-desktop-release.yml", here),
      "utf8",
    );
    expect(workflow).toContain('mv "$installer" "$RUNNER_TEMP/upload/Avalon-Flow-$NAME.$ext"');
    expect(workflow).toContain("sha256sum -- * > SHA256SUMS");
    for (const [name, target, ext] of installers) {
      expect(workflow).toMatch(
        new RegExp(`target: ${target}\\n(?:.*\\n){1,3}?\\s+name: ${name}\\n`),
      );
      expect(workflow).toContain(`${target}) ext=${ext} ;;`);
    }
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
