// oxlint-disable effecttsgo/node-builtin-import -- Vite loads this plugin before any Effect runtime exists.
// Serves the web app in development branded the way the Avalon Flow host's build is (the web and
// host scopes in branding/rules.yaml): `vp run dev`, `--built` dev, avalon-verify, look books and
// screenshots show Avalon Flow's name, icons and install manifest. Only text rules and assets
// apply, never guards or the Avalon-only switch, so dev keeps every screen. Set AVALON_UNBRANDED_DEV=1
// to serve T3 Code's text as written.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as Effect from "effect/Effect";

import {
  brandSource,
  isIgnoredFile,
  isTestPath,
  matchesAny,
  parseBrandRules,
  sourceKind,
  type BrandRules,
} from "./avalonBrandEngine.ts";

const REPO_ROOT = NodePath.resolve(import.meta.dirname, "../..");
const DEV_SCOPES = ["web", "host"];
// Behaviour, not branding: it turns the web app into the Avalon-only one.
const NOT_IN_DEV = new Set(["apps/web/src/avalon/avalonWebOnly.ts"]);
const PUBLIC_DIR = "apps/web/public/";

export interface AvalonBrandDev {
  /** The branded source of a repository file, or undefined when nothing in it changes. */
  readonly transform: (file: string, code: string) => string | undefined;
  /** The branded bytes the dev server should serve for a public path such as `/favicon.ico`. */
  readonly publicFile: (urlPath: string) => Uint8Array | string | undefined;
}

export function makeAvalonBrandDev(repoRoot = REPO_ROOT): AvalonBrandDev {
  const brandingDir = NodePath.join(repoRoot, "branding");
  const all = Effect.runSync(
    parseBrandRules(NodeFS.readFileSync(NodePath.join(brandingDir, "rules.yaml"), "utf8")),
  );
  const scopes = DEV_SCOPES.flatMap((name) => all.scopes?.[name]?.files ?? []);
  const rules: BrandRules = { ...all, text: all.text.filter((rule) => !rule.fullBrandOnly) };
  const assetOf = (file: string) => {
    const asset = NodePath.join(brandingDir, "assets", file);
    return NodeFS.existsSync(asset) ? asset : undefined;
  };
  const brandable = (file: string) =>
    matchesAny(file, scopes) &&
    !NOT_IN_DEV.has(file) &&
    !isTestPath(file) &&
    !isIgnoredFile(rules, file);

  const transform = (file: string, code: string) => {
    if (!brandable(file)) return undefined;
    const asset = sourceKind(file) === "script" ? assetOf(file) : undefined;
    const source = asset === undefined ? code : NodeFS.readFileSync(asset, "utf8");
    // Most files name nothing a rule rewrites; skip parsing those.
    const applicable = rules.text.filter((rule) => matchesAny(file, rule.files));
    if (!applicable.some((rule) => source.includes(rule.from))) {
      return asset === undefined ? undefined : source;
    }
    const { output } = brandSource(rules, file, source);
    return output === code ? undefined : output;
  };

  const publicFile = (urlPath: string) => {
    const file = `${PUBLIC_DIR}${decodeURIComponent(urlPath).replace(/^\/+/, "")}`;
    if (!brandable(file) || file.includes("..")) return undefined;
    const asset = assetOf(file);
    if (asset !== undefined) return new Uint8Array(NodeFS.readFileSync(asset));
    if (!file.endsWith(".webmanifest")) return undefined;
    const path = NodePath.join(repoRoot, file);
    return NodeFS.existsSync(path) ? transform(file, NodeFS.readFileSync(path, "utf8")) : undefined;
  };

  return { transform, publicFile };
}

const MIME: Record<string, string> = {
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
};

/** The Vite plugin `apps/web/vite.config.ts` lists first, for serve and `--built` dev. */
export function avalonBrandDevPlugin(env: NodeJS.ProcessEnv = process.env) {
  // Tests read T3 Code's text as written: T3's own tests assert it, and Vitest is a `serve` too.
  const enabled = env.AVALON_UNBRANDED_DEV !== "1" && env.VITEST === undefined;
  let brand: AvalonBrandDev | undefined;
  const get = () => (brand ??= makeAvalonBrandDev());
  const relative = (id: string) => {
    const file = NodePath.relative(REPO_ROOT, id.split("?")[0]!).split(NodePath.sep).join("/");
    return file.startsWith("..") ? undefined : file;
  };
  return {
    name: "avalon:brand-dev",
    enforce: "pre" as const,
    apply: (_config: unknown, { command }: { readonly command: string }) =>
      enabled && (command === "serve" || env.T3CODE_BUILT_DEV === "1"),
    transform(code: string, id: string) {
      const file = relative(id);
      const output = file === undefined ? undefined : get().transform(file, code);
      return output === undefined ? null : { code: output, map: null };
    },
    transformIndexHtml: {
      order: "post" as const,
      handler: (html: string) => get().transform("apps/web/index.html", html) ?? html,
    },
    configureServer(server: {
      readonly middlewares: {
        use: (
          handler: (
            request: { readonly url?: string },
            response: {
              setHeader: (name: string, value: string) => void;
              end: (body: Uint8Array | string) => void;
            },
            next: () => void,
          ) => void,
        ) => void;
      };
    }) {
      server.middlewares.use((request, response, next) => {
        const path = request.url?.split("?")[0] ?? "";
        const body = path.lastIndexOf(".") > 0 ? get().publicFile(path) : undefined;
        if (body === undefined) return next();
        response.setHeader(
          "Content-Type",
          MIME[NodePath.extname(path)] ?? "application/octet-stream",
        );
        response.setHeader("Cache-Control", "no-cache");
        response.end(body);
      });
    },
  };
}
