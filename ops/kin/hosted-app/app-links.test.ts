// oxlint-disable effecttsgo/node-builtin-import -- reads the static page and routing table, runs the page's script.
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
        KIN_APPLE_TEAM_ID: "ABCDEF1234",
        KIN_ANDROID_CERT_SHA256: `${firstFingerprint}, ${secondFingerprint}, ${firstFingerprint}`,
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
    expect(appLinks({ KIN_APPLE_TEAM_ID: "ABCDEF1234" })["assetlinks.json"]).toEqual([]);
    expect(
      appLinks({ KIN_ANDROID_CERT_SHA256: firstFingerprint })["apple-app-site-association.json"],
    ).toEqual({ applinks: { details: [] }, webcredentials: { apps: [] } });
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
  const openInvite = (link: string) => {
    const script = /<script>([\s\S]*?)<\/script>/.exec(phonePage())?.[1] ?? "";
    const elements: Record<string, { textContent: string; hidden: boolean; href: string }> = {};
    for (const id of ["title", "detail", "invite", "host", "copy", "browser"])
      elements[id] = { textContent: "", hidden: id === "invite", href: "#" };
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
      host: elements.host!.textContent,
      href: elements.browser!.href,
    };
  };

  it("names the invite's host above its button, and offers no button for anything else", () => {
    expect(openInvite("https://team.example/kin/invite#org.invite.secret")).toEqual({
      shown: true,
      host: "This invite is for team.example",
      href: "https://team.example/kin/invite#org.invite.secret",
    });
    for (const link of [
      "http://team.example/kin/invite#s1",
      "https://team.example/kin/invite#s1\n",
      "https://team.example/kin/invite#s1\u0085",
      "https://user@team.example/kin/invite#s1",
      "https://team.example/kin/invite/../pair#s1",
      "https://team.example/pair#token=t",
      "javascript:alert(1)//https://team.example/kin/invite#s1",
    ])
      expect(openInvite(link).shown, link).toBe(false);
  });
});
