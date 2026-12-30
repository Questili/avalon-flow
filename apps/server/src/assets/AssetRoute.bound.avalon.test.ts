// oxlint-disable effecttsgo/node-builtin-import -- tests swap files at the descriptor open and at Node's own by-path read.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { HTML_RENDER_FULLSCREEN_PARAM } from "@t3tools/shared/htmlRender";
import { symlinksSupported } from "@t3tools/shared/testing/symlinks";
import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as HttpRouter from "effect/http/HttpRouter";

import { base64UrlDecodeUtf8 } from "../auth/utils.ts";
import * as SessionStore from "../auth/SessionStore.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import { layerAssetRoute } from "../http.ts";
import { HARD_LINK_REFUSED } from "../avalon/containedFile.ts";
import { aroundChildOpen, useDescriptorBackend } from "../avalon/openBeneath.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectFaviconResolver from "../project/ProjectFaviconResolver.ts";
import * as RepositoryIdentityResolver from "../project/RepositoryIdentityResolver.ts";
import * as T3ProjectFileLoader from "../project/T3ProjectFileLoader.ts";
import * as BuiltInDrivers from "../sourceControl/builtInDrivers.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import { ASSET_ROUTE_PREFIX, issueAssetUrl } from "./AssetAccess.ts";
import * as AssetSigner from "./AssetSigner.ts";
import * as NativeAppIconResolver from "./NativeAppIconResolver.ts";
import * as WorkspacePreviewRevisions from "./WorkspacePreviewRevisions.ts";

const layerConfig = ServerConfig.ServerConfig.layerTest(process.cwd(), {
  prefix: "avalon-asset-bound-",
});

const layerTest = Layer.mergeAll(
  NodeHttpPlatform.layer,
  Layer.succeed(BuiltInDrivers.SourceControlDrivers, BuiltInDrivers.fromInstances([])),
  Layer.mock(Orchestrator.OrchestratorV2)({ getTurnItem: () => Effect.succeed(null) }),
  layerConfig,
  Layer.mock(SessionStore.SessionStore)({ cookieName: "test", legacyCookieName: undefined }),
  WorkspacePaths.layer,
  ProjectFaviconResolver.layer.pipe(
    Layer.provide(WorkspacePaths.layer),
    Layer.provide(T3ProjectFileLoader.layer),
  ),
  NativeAppIconResolver.layer.pipe(Layer.provide(layerConfig)),
  AssetSigner.layer.pipe(
    Layer.provideMerge(ServerSecretStore.layer.pipe(Layer.provide(layerConfig))),
  ),
  WorkspacePreviewRevisions.layer,
).pipe(Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));

const claimKind = (relativeUrl: string) =>
  (
    JSON.parse(
      base64UrlDecodeUtf8(relativeUrl.slice(`${ASSET_ROUTE_PREFIX}/`.length).split(".")[0]!),
    ) as { readonly kind?: string }
  ).kind;

type Fence = "on" | "off";

/** A served workspace with a handler for the asset route, and a folder outside it. */
const servedWorkspaceWith = Effect.fn(function* (fence: Fence) {
  const clock = yield* Clock.Clock;
  const shared = yield* Layer.build(
    Layer.mergeAll(
      layerTest,
      Layer.mock(RepositoryIdentityResolver.RepositoryIdentityResolver)({}),
      Layer.succeed(Clock.Clock, clock),
      Layer.succeed(HostProcess.Environment, {
        ...HostProcess.Environment.defaultValue(),
        AVALON_AGENT_FENCE: fence,
      }),
    ),
  );
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const base = yield* fs.makeTempDirectoryScoped({ prefix: "avalon-asset-bound-" });
  const realBase = yield* fs.realPath(base);
  const workspace = path.join(realBase, "workspace");
  const outside = path.join(realBase, "outside-home");
  yield* fs.makeDirectory(workspace, { recursive: true });
  yield* fs.makeDirectory(outside, { recursive: true });
  const { handler, dispose } = HttpRouter.toWebHandler(
    layerAssetRoute.pipe(Layer.provideMerge(Layer.succeedContext(shared))),
    { disableLogger: true },
  );
  yield* Effect.addFinalizer(() => Effect.promise(dispose));
  const get = (url: string) =>
    Effect.promise(async () => {
      const response = await handler(new Request(`http://localhost${url}`));
      return { status: response.status, text: await response.text() };
    });
  return { shared, workspace, outside, get };
});

/** After the descriptor open of `name`, run `swap` once: the file is already verified and open. */
const swapAfterBoundOpen = (name: string, swap: () => void) =>
  Effect.acquireRelease(
    Effect.promise(() => {
      let done = false;
      return aroundChildOpen(name, async (open) => {
        const handle = await open();
        if (!done) {
          done = true;
          swap();
        }
        return handle;
      });
    }),
    () => Effect.sync(() => useDescriptorBackend(undefined)),
  );

/** After the first read through the descriptor of `name`: every check of the open has passed. */
const swapAfterBoundRead = (name: string, swap: () => void) =>
  Effect.acquireRelease(
    Effect.promise(() => {
      let done = false;
      return aroundChildOpen(name, async (open) => {
        const handle = await open();
        const read = handle.read.bind(handle) as (...args: Array<unknown>) => Promise<unknown>;
        Object.assign(handle, {
          read: async (...args: Array<unknown>) => {
            const result = await read(...args);
            if (!done) {
              done = true;
              swap();
            }
            return result;
          },
        });
        return handle;
      });
    }),
    () => Effect.sync(() => useDescriptorBackend(undefined)),
  );

/** After the server-internal check resolves `target`: the last step before a favicon read. */
const afterRealPath = (target: string, swap: () => void) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const fsp = NodeModule.createRequire(import.meta.url)("node:fs/promises") as {
        realpath: (path: NodeFS.PathLike) => Promise<string>;
      };
      const original = fsp.realpath;
      let done = false;
      fsp.realpath = async (path) => {
        const resolved = await original(path);
        if (!done && String(path) === target) {
          done = true;
          swap();
        }
        return resolved;
      };
      NodeModule.syncBuiltinESMExports();
      return { fsp, original };
    }),
    ({ fsp, original }) =>
      Effect.sync(() => {
        fsp.realpath = original;
        NodeModule.syncBuiltinESMExports();
      }),
  );

/** Replaces `file` with a FIFO; on release, a writer opens and closes it so no reader stays blocked. */
const fifoInPlaceOf = (file: string) => () => {
  NodeFS.unlinkSync(file);
  NodeChildProcess.execFileSync("mkfifo", [file]);
};
const releaseFifo = (file: string) =>
  Effect.addFinalizer(() =>
    Effect.sync(() => {
      try {
        NodeFS.closeSync(
          NodeFS.openSync(file, NodeFS.constants.O_WRONLY | NodeFS.constants.O_NONBLOCK),
        );
      } catch {
        // No reader was waiting.
      }
    }),
  );

/** Node's own `fs.createReadStream`, as Effect's Node HTTP platform calls it for a by-path file. */
const beforeNodeReadStream = (target: string, run: () => void) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const nodeFs = NodeModule.createRequire(import.meta.url)("node:fs") as typeof NodeFS;
      const original = nodeFs.createReadStream;
      let calls = 0;
      nodeFs.createReadStream = ((path: NodeFS.PathLike, options?: never) => {
        if (String(path) === target) {
          calls += 1;
          run();
        }
        return original(path, options);
      }) as typeof NodeFS.createReadStream;
      NodeModule.syncBuiltinESMExports();
      return { nodeFs, original, calls: () => calls };
    }),
    ({ nodeFs, original }) =>
      Effect.sync(() => {
        nodeFs.createReadStream = original;
        NodeModule.syncBuiltinESMExports();
      }),
  );

const OUTSIDE = "CANARY-OUTSIDE-SECRET";

/** An `.icns` holding one PNG of `size` pixels, enough for the icon route to serve it. */
const icnsWithPng = (size: number) => {
  const png = new Uint8Array(24);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(png.buffer).setUint32(16, size);
  new DataView(png.buffer).setUint32(20, size);
  const bytes = new Uint8Array(16 + png.length);
  bytes.set(new TextEncoder().encode("icns"));
  new DataView(bytes.buffer).setUint32(4, bytes.length);
  bytes.set(new TextEncoder().encode("ic09"), 8);
  new DataView(bytes.buffer).setUint32(12, 8 + png.length);
  bytes.set(png, 16);
  return bytes;
};

describe.skipIf(!symlinksSupported).each<Fence>(["off", "on"])(
  "asset route serves only the opened file (agent sandbox %s)",
  (fence) => {
    const servedWorkspace = servedWorkspaceWith(fence);

    it.effect(
      "a full-screen HTML page streams the opened file, not whatever its path names after the open",
      () =>
        Effect.scoped(
          Effect.gen(function* () {
            const { shared, workspace, outside, get } = yield* servedWorkspace;
            const page = `${workspace}/page.html`;
            const secret = `${outside}/secret.txt`;
            NodeFS.writeFileSync(page, "<html><body>safe-page</body></html>");
            NodeFS.writeFileSync(secret, OUTSIDE);

            const issued = yield* issueAssetUrl({
              resource: { _tag: "draft-workspace-file", cwd: workspace, path: page },
              workspaceRoot: workspace,
            }).pipe(Effect.provide(shared));
            expect(claimKind(issued.relativeUrl)).toBe("media-file-exact");

            yield* swapAfterBoundOpen("page.html", () => {
              NodeFS.unlinkSync(page);
              NodeFS.symlinkSync(secret, page);
            });
            const served = yield* get(`${issued.relativeUrl}?${HTML_RENDER_FULLSCREEN_PARAM}=1`);
            expect(served.text).not.toContain(OUTSIDE);
            expect(served.status).toBe(200);
            expect(served.text).toContain("safe-page");
          }),
        ).pipe(Effect.provide(layerTest)),
    );

    it.effect(
      "a preview file swapped for a link to a large outside file after the open serves the opened file",
      () =>
        Effect.scoped(
          Effect.gen(function* () {
            const { shared, workspace, outside, get } = yield* servedWorkspace;
            const script = `${workspace}/app.js`;
            const large = `${outside}/large.bin`;
            NodeFS.writeFileSync(`${workspace}/index.html`, '<script src="app.js"></script>');
            NodeFS.writeFileSync(script, "console.log('safe-script');");
            NodeFS.writeFileSync(large, `${OUTSIDE}${"x".repeat(6 * 1024 * 1024)}`);

            const issued = yield* issueAssetUrl({
              resource: {
                _tag: "workspace-file",
                threadId: ThreadId.make("thread-bound"),
                path: "index.html",
              },
              workspaceRoot: workspace,
            }).pipe(Effect.provide(shared));
            const scriptUrl = `${issued.relativeUrl.slice(0, issued.relativeUrl.lastIndexOf("/"))}/app.js`;

            yield* swapAfterBoundRead("app.js", () => {
              NodeFS.unlinkSync(script);
              NodeFS.symlinkSync(large, script);
            });
            const served = yield* get(scriptUrl);
            expect(served.text).not.toContain(OUTSIDE);
            expect(served.status).toBe(200);
            expect(served.text).toBe("console.log('safe-script');");
          }),
        ).pipe(Effect.provide(layerTest)),
    );

    it.effect(
      "a preview file made large after the open and then linked to a small outside secret serves the opened file",
      () =>
        Effect.scoped(
          Effect.gen(function* () {
            const { shared, workspace, outside, get } = yield* servedWorkspace;
            const script = `${workspace}/app.js`;
            const largeInside = `${workspace}/large-inside.bin`;
            const secret = `${outside}/id_invented`;
            NodeFS.writeFileSync(`${workspace}/index.html`, '<script src="app.js"></script>');
            NodeFS.writeFileSync(script, "console.log('safe-script');");
            NodeFS.writeFileSync(largeInside, "y".repeat(6 * 1024 * 1024));
            NodeFS.writeFileSync(secret, OUTSIDE);

            const issued = yield* issueAssetUrl({
              resource: {
                _tag: "workspace-file",
                threadId: ThreadId.make("thread-bound"),
                path: "index.html",
              },
              workspaceRoot: workspace,
            }).pipe(Effect.provide(shared));
            const scriptUrl = `${issued.relativeUrl.slice(0, issued.relativeUrl.lastIndexOf("/"))}/app.js`;

            // Large when its size is looked up by path; the secret when it is read by path.
            yield* swapAfterBoundRead("app.js", () => {
              NodeFS.unlinkSync(script);
              NodeFS.symlinkSync(largeInside, script);
            });
            yield* beforeNodeReadStream(script, () => {
              NodeFS.unlinkSync(script);
              NodeFS.symlinkSync(secret, script);
            });
            const served = yield* get(scriptUrl);
            expect(served.text).not.toContain(OUTSIDE);
            expect(served.status).toBe(200);
            expect(served.text).toBe("console.log('safe-script');");
          }),
        ).pipe(Effect.provide(layerTest)),
    );

    it.effect.runIf(fence === "on")(
      "a hard link inside a workspace to a file outside it is refused at mint and at serve",
      () =>
        Effect.scoped(
          Effect.gen(function* () {
            const { shared, workspace, outside, get } = yield* servedWorkspace;
            const secret = `${outside}/secret.css`;
            NodeFS.writeFileSync(secret, OUTSIDE);
            const mint = (resource: Parameters<typeof issueAssetUrl>[0]["resource"]) =>
              issueAssetUrl({ resource, workspaceRoot: workspace }).pipe(
                Effect.provide(shared),
                Effect.option,
              );
            const relink = (file: string) => {
              NodeFS.unlinkSync(file);
              NodeFS.linkSync(secret, file);
            };

            NodeFS.linkSync(secret, `${workspace}/linked.txt`);
            NodeFS.linkSync(secret, `${workspace}/linked.pdf`);
            const minted = {
              download: yield* mint({
                _tag: "draft-workspace-file",
                cwd: workspace,
                path: "linked.txt",
                disposition: "attachment",
              }),
              preview: yield* mint({
                _tag: "workspace-file",
                threadId: ThreadId.make("thread-bound"),
                path: "linked.pdf",
              }),
            };
            expect({ download: minted.download._tag, preview: minted.preview._tag }).toEqual({
              download: "None",
              preview: "None",
            });

            NodeFS.writeFileSync(
              `${workspace}/index.html`,
              '<link rel="stylesheet" href="style.css">',
            );
            NodeFS.writeFileSync(`${workspace}/style.css`, "body{}");
            NodeFS.writeFileSync(`${workspace}/doc.pdf`, "%PDF-1.7 safe");
            NodeFS.writeFileSync(`${workspace}/notes.txt`, "safe-notes");
            const page = yield* mint({
              _tag: "workspace-file",
              threadId: ThreadId.make("thread-bound"),
              path: "index.html",
            });
            const pdf = yield* mint({
              _tag: "workspace-file",
              threadId: ThreadId.make("thread-bound"),
              path: "doc.pdf",
            });
            const notes = yield* mint({
              _tag: "draft-workspace-file",
              cwd: workspace,
              path: "notes.txt",
              disposition: "attachment",
            });
            if (page._tag === "None" || pdf._tag === "None" || notes._tag === "None") {
              return expect.unreachable("single-link files mint");
            }
            relink(`${workspace}/style.css`);
            relink(`${workspace}/doc.pdf`);
            relink(`${workspace}/notes.txt`);
            const pageUrl = page.value.relativeUrl;
            const served = [
              yield* get(`${pageUrl.slice(0, pageUrl.lastIndexOf("/"))}/style.css`),
              yield* get(pdf.value.relativeUrl),
              yield* get(notes.value.relativeUrl),
            ];
            expect(served.map(({ status }) => status)).toEqual([404, 404, 404]);
            expect(served.map(({ text }) => text).join("")).not.toContain(OUTSIDE);
            // Opened under the workspace, so the route can say why; `notes.txt` fails its inode pin.
            expect(served.map(({ text }) => text)).toEqual([
              HARD_LINK_REFUSED,
              HARD_LINK_REFUSED,
              "Not Found",
            ]);
          }),
        ).pipe(Effect.provide(layerTest)),
    );

    it.effect.runIf(fence === "off")(
      "a file with a second hard link inside the workspace is minted and served",
      () =>
        Effect.scoped(
          Effect.gen(function* () {
            const { shared, workspace, get } = yield* servedWorkspace;
            const mint = (resource: Parameters<typeof issueAssetUrl>[0]["resource"]) =>
              issueAssetUrl({ resource, workspaceRoot: workspace }).pipe(Effect.provide(shared));
            // Each file is made first under another name, as a package store is, and then linked
            // in: macOS may then name the opened file by that first name.
            const store = `${workspace}/node_modules/.pnpm/pkg`;
            NodeFS.mkdirSync(store, { recursive: true });
            NodeFS.writeFileSync(
              `${workspace}/index.html`,
              '<link rel="stylesheet" href="style.css">',
            );
            NodeFS.writeFileSync(`${store}/style.css`, "body{color:red}");
            NodeFS.writeFileSync(`${store}/doc.pdf`, "%PDF-1.7 linked");
            NodeFS.writeFileSync(`${store}/notes.txt`, "linked-notes");
            for (const name of ["style.css", "doc.pdf", "notes.txt"]) {
              NodeFS.statSync(`${store}/${name}`);
              NodeFS.linkSync(`${store}/${name}`, `${workspace}/${name}`);
              expect(NodeFS.statSync(`${workspace}/${name}`).nlink).toBe(2);
            }

            const page = yield* mint({
              _tag: "workspace-file",
              threadId: ThreadId.make("thread-bound"),
              path: "index.html",
            });
            const pdf = yield* mint({
              _tag: "workspace-file",
              threadId: ThreadId.make("thread-bound"),
              path: "doc.pdf",
            });
            const notes = yield* mint({
              _tag: "draft-workspace-file",
              cwd: workspace,
              path: "notes.txt",
              disposition: "attachment",
            });
            const served = [
              yield* get(
                `${page.relativeUrl.slice(0, page.relativeUrl.lastIndexOf("/"))}/style.css`,
              ),
              yield* get(pdf.relativeUrl),
              yield* get(notes.relativeUrl),
            ];
            expect(served).toEqual([
              { status: 200, text: "body{color:red}" },
              { status: 200, text: "%PDF-1.7 linked" },
              { status: 200, text: "linked-notes" },
            ]);
          }),
        ).pipe(Effect.provide(layerTest)),
    );

    it.effect("serves a workspace reached through a linked folder", () =>
      Effect.scoped(
        Effect.gen(function* () {
          const { shared, workspace, get } = yield* servedWorkspace;
          // Like /tmp or /var/folders on a Mac: the folder is named through a link.
          const viaLink = `${workspace}-via-link`;
          NodeFS.symlinkSync(workspace, viaLink);
          NodeFS.writeFileSync(`${workspace}/icon.icns`, icnsWithPng(512));
          NodeFS.writeFileSync(`${workspace}/doc.pdf`, "%PDF-1.7 via-link");
          const mint = (
            resource: Parameters<typeof issueAssetUrl>[0]["resource"],
            projectFaviconPath?: string,
          ) =>
            issueAssetUrl({
              resource,
              workspaceRoot: viaLink,
              ...(projectFaviconPath === undefined ? {} : { projectFaviconPath }),
            }).pipe(Effect.provide(shared));

          const icon = yield* mint({ _tag: "project-favicon", cwd: viaLink }, "icon.icns");
          const media = yield* mint({
            _tag: "draft-workspace-file",
            cwd: viaLink,
            path: `${viaLink}/doc.pdf`,
          });
          const preview = yield* mint({
            _tag: "workspace-file",
            threadId: ThreadId.make("thread-bound"),
            path: "doc.pdf",
          });
          expect(claimKind(media.relativeUrl)).toBe("media-file-exact");
          const served = [
            yield* get(icon.relativeUrl),
            yield* get(media.relativeUrl),
            yield* get(preview.relativeUrl),
          ];
          expect(served.map(({ status }) => status)).toEqual([200, 200, 200]);
          expect(served[0]!.text.startsWith("\uFFFDPNG")).toBe(true);
          expect(served.slice(1).map(({ text }) => text)).toEqual([
            "%PDF-1.7 via-link",
            "%PDF-1.7 via-link",
          ]);
        }),
      ).pipe(Effect.provide(layerTest)),
    );

    it.live("a favicon swapped for a FIFO after its checks is refused, not waited on", () =>
      Effect.scoped(
        Effect.gen(function* () {
          const { shared, workspace, get } = yield* servedWorkspace;
          const png = `${workspace}/favicon.png`;
          const icns = `${workspace}/icon.icns`;
          NodeFS.writeFileSync(png, "invented-png");
          NodeFS.writeFileSync(icns, "invented-icns");
          yield* releaseFifo(png);
          yield* releaseFifo(icns);

          const minted = yield* Effect.scoped(
            Effect.gen(function* () {
              yield* afterRealPath(png, fifoInPlaceOf(png));
              return yield* issueAssetUrl({
                resource: { _tag: "project-favicon", cwd: workspace },
              }).pipe(Effect.provide(shared), Effect.option, Effect.timeoutOption("5 seconds"));
            }),
          );
          expect(NodeFS.lstatSync(png).isFIFO()).toBe(true);
          expect(minted._tag).toBe("Some");

          const icon = yield* issueAssetUrl({
            resource: { _tag: "project-favicon", cwd: workspace },
            projectFaviconPath: "icon.icns",
          }).pipe(Effect.provide(shared));
          expect(claimKind(icon.relativeUrl)).toBe("project-favicon");
          yield* afterRealPath(icns, fifoInPlaceOf(icns));
          const served = yield* get(icon.relativeUrl).pipe(Effect.timeoutOption("5 seconds"));
          expect(NodeFS.lstatSync(icns).isFIFO()).toBe(true);
          expect(served._tag).toBe("Some");
        }),
      ).pipe(Effect.provide(layerTest)),
    );
  },
);
