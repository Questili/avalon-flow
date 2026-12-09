// @effect-diagnostics nodeBuiltinImport:off -- tests swap files at the descriptor open and at Node's own by-path read.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import { ThreadId } from "@t3tools/contracts";
import { HTML_RENDER_FULLSCREEN_PARAM } from "@t3tools/shared/htmlRender";
import { symlinksSupported } from "@t3tools/shared/testing/symlinks";
import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { HttpRouter } from "effect/http";

import { base64UrlDecodeUtf8 } from "../auth/utils.ts";
import * as SessionStore from "../auth/SessionStore.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import { layerAssetRoute } from "../http.ts";
import { aroundChildOpen, useDescriptorBackend } from "../kin/openBeneath.ts";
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
  prefix: "kin-asset-bound-",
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

/** A served workspace with a handler for the asset route, and a folder outside it. */
const servedWorkspace = Effect.gen(function* () {
  const clock = yield* Clock.Clock;
  const shared = yield* Layer.build(
    Layer.mergeAll(
      layerTest,
      Layer.mock(RepositoryIdentityResolver.RepositoryIdentityResolver)({}),
      Layer.succeed(Clock.Clock, clock),
    ),
  );
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const base = yield* fs.makeTempDirectoryScoped({ prefix: "kin-asset-bound-" });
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

describe.skipIf(!symlinksSupported)("asset route serves only the opened file", () => {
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
});
