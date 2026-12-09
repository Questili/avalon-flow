// @effect-diagnostics nodeBuiltinImport:off -- tests inject swaps at the native open boundary.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeFSP from "node:fs/promises";
import * as NodeWorkerThreads from "node:worker_threads";
import { ThreadId } from "@t3tools/contracts";
import * as SharedPath from "@t3tools/shared/path";
import { symlinksSupported } from "@t3tools/shared/testing/symlinks";
import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { HttpRouter } from "effect/http";
import { vi } from "vite-plus/test";

import { base64UrlDecodeUtf8 } from "../auth/utils.ts";
import * as SessionStore from "../auth/SessionStore.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import { layerAssetRoute } from "../http.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectFaviconResolver from "../project/ProjectFaviconResolver.ts";
import * as RepositoryIdentityResolver from "../project/RepositoryIdentityResolver.ts";
import * as T3ProjectFileLoader from "../project/T3ProjectFileLoader.ts";
import * as BuiltInDrivers from "../sourceControl/builtInDrivers.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import { ASSET_ROUTE_PREFIX, issueAssetUrl, resolveAsset } from "./AssetAccess.ts";
import { mayFollowOutsideWorkspaceLink } from "../kin/containedFile.ts";
import * as AssetSigner from "./AssetSigner.ts";
import * as NativeAppIconResolver from "./NativeAppIconResolver.ts";
import * as WorkspacePreviewRevisions from "./WorkspacePreviewRevisions.ts";

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof NodeFSP>();
  return { ...actual, open: vi.fn(actual.open), realpath: vi.fn(actual.realpath) };
});

vi.mock("@t3tools/shared/path", async (importOriginal) => {
  const actual = await importOriginal<typeof SharedPath>();
  return { ...actual, isNetworkPath: vi.fn(actual.isNetworkPath) };
});

const layerConfig = ServerConfig.ServerConfig.layerTest(process.cwd(), {
  prefix: "kin-asset-containment-",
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

describe("AssetAccess workspace symlink containment", () => {
  it.effect.skipIf(!symlinksSupported)(
    "refuses escaping symlinks (file and parent folder) and traversal for attachment downloads, while keeping normal and legitimate linked-folder previews working",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const base = yield* fs.makeTempDirectoryScoped({ prefix: "kin-asset-hole1-" });
        const workspace = path.join(base, "workspace");
        const outside = path.join(base, "outside-home");
        yield* fs.makeDirectory(path.join(workspace, "sub"), { recursive: true });
        yield* fs.makeDirectory(path.join(outside, "specs"), { recursive: true });

        const secretKey = path.join(outside, "id_rsa");
        yield* fs.writeFileString(secretKey, "-----BEGIN INVENTED KEY-----\n");
        const normalFile = path.join(workspace, "sub", "notes.txt");
        yield* fs.writeFileString(normalFile, "workspace notes");
        const internalLink = path.join(workspace, "alias.txt");
        yield* fs.symlink(normalFile, internalLink);

        // (a) Symlinked final file pointing outside workspace.
        const escapedFile = path.join(workspace, "key-link");
        yield* fs.symlink(secretKey, escapedFile);
        // (b) Symlinked parent folder pointing outside workspace.
        const escapedDir = path.join(workspace, "home-link");
        yield* fs.symlink(outside, escapedDir);

        // (a) symlinked final file with disposition: "attachment" -> refused
        const errFile = yield* issueAssetUrl({
          resource: {
            _tag: "draft-workspace-file",
            cwd: workspace,
            path: "key-link",
            disposition: "attachment",
          },
          workspaceRoot: workspace,
        }).pipe(Effect.flip);
        expect(errFile._tag).toBe("AssetWorkspaceAssetNotFoundError");

        // (b) symlinked parent folder with disposition: "attachment" -> refused
        const errParent = yield* issueAssetUrl({
          resource: {
            _tag: "draft-workspace-file",
            cwd: workspace,
            path: "home-link/id_rsa",
            disposition: "attachment",
          },
          workspaceRoot: workspace,
        }).pipe(Effect.flip);
        expect(errParent._tag).toBe("AssetWorkspaceAssetNotFoundError");

        // (c) `..` traversal -> refused
        const errTraversal = yield* issueAssetUrl({
          resource: {
            _tag: "draft-workspace-file",
            cwd: workspace,
            path: "../outside-home/id_rsa",
            disposition: "attachment",
          },
          workspaceRoot: workspace,
        }).pipe(Effect.flip);
        expect(errTraversal._tag).toBe("AssetWorkspacePathValidationError");

        // (d) normal file inside workspace -> works
        const okNormal = yield* issueAssetUrl({
          resource: {
            _tag: "draft-workspace-file",
            cwd: workspace,
            path: "sub/notes.txt",
            disposition: "attachment",
          },
          workspaceRoot: workspace,
        });
        const okSuffix = okNormal.relativeUrl.slice(`${ASSET_ROUTE_PREFIX}/`.length);
        const okSep = okSuffix.indexOf("/");
        expect(
          yield* resolveAsset(okSuffix.slice(0, okSep), okSuffix.slice(okSep + 1)),
        ).toMatchObject({
          kind: "file",
          download: true,
          path: yield* fs.realPath(normalFile),
        });

        // (e1) symlink staying inside workspace -> still works for attachment download
        const okInternalLink = yield* issueAssetUrl({
          resource: {
            _tag: "draft-workspace-file",
            cwd: workspace,
            path: "alias.txt",
            disposition: "attachment",
          },
          workspaceRoot: workspace,
        });
        expect(okInternalLink.relativeUrl).toContain(ASSET_ROUTE_PREFIX);

        // (e2) legitimate upstream linked-folder inline preview in a non-Kin workspace -> still works
        const diagram = path.join(outside, "specs", "diagram.png");
        yield* fs.writeFileString(diagram, "png bytes");
        const okLinkedPreview = yield* issueAssetUrl({
          resource: {
            _tag: "workspace-file",
            threadId: ThreadId.make("thread-1"),
            path: "home-link/specs/diagram.png",
          },
          workspaceRoot: workspace,
        });
        const previewSuffix = okLinkedPreview.relativeUrl.slice(`${ASSET_ROUTE_PREFIX}/`.length);
        const previewSep = previewSuffix.indexOf("/");
        expect(
          yield* resolveAsset(
            previewSuffix.slice(0, previewSep),
            previewSuffix.slice(previewSep + 1),
          ),
        ).toMatchObject({
          kind: "file",
          path: yield* fs.realPath(diagram),
        });
      }).pipe(Effect.provide(layerTest)),
  );

  it.effect.skipIf(!symlinksSupported)(
    "refuses external symlinks inside Avalon Flow workspaces even for inline previews",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const config = yield* ServerConfig.ServerConfig;
        const outside = yield* fs.makeTempDirectoryScoped({ prefix: "kin-outside-preview-" });
        const outsidePdf = path.join(outside, "private.pdf");
        yield* fs.writeFileString(outsidePdf, "%PDF-1.7\n");

        const kinMemoryWorkspace = path.join(config.stateDir, "kin", "org-1", "read");
        const kinDocWorkspace = path.join(config.worktreesDir, "kin-documents", "job-1");
        for (const root of [kinMemoryWorkspace, kinDocWorkspace]) {
          yield* fs.makeDirectory(root, { recursive: true });
          yield* fs.symlink(outsidePdf, path.join(root, "leak.pdf"));
          yield* fs.symlink(outside, path.join(root, "dir-link"));
          yield* fs.writeFileString(path.join(root, "inside.pdf"), "%PDF-1.7\n");

          for (const requested of [
            "leak.pdf",
            "dir-link/private.pdf",
            path.join(root, "leak.pdf"),
            path.join(root, "dir-link", "private.pdf"),
          ]) {
            for (const resource of [
              {
                _tag: "workspace-file" as const,
                threadId: ThreadId.make("thread-kin"),
                path: requested,
              },
              {
                _tag: "draft-workspace-file" as const,
                cwd: root,
                path: requested,
                disposition: "attachment" as const,
              },
              {
                _tag: "media-file" as const,
                threadId: ThreadId.make("thread-kin"),
                path: requested,
              },
              {
                _tag: "media-file" as const,
                threadId: ThreadId.make("thread-kin"),
                path: requested,
                disposition: "attachment" as const,
              },
            ]) {
              const err = yield* issueAssetUrl({
                resource,
                workspaceRoot: root,
              }).pipe(Effect.flip);
              expect(err._tag).toBe("AssetWorkspaceAssetNotFoundError");
            }
          }
          // Normal file inside the Kin workspace still previews (relative and absolute).
          for (const requested of ["inside.pdf", path.join(root, "inside.pdf")]) {
            const ok = yield* issueAssetUrl({
              resource: {
                _tag: "workspace-file",
                threadId: ThreadId.make("thread-kin"),
                path: requested,
              },
              workspaceRoot: root,
            });
            expect(ok.relativeUrl).toContain(ASSET_ROUTE_PREFIX);
          }
        }
      }).pipe(Effect.provide(layerTest)),
  );

  it.effect.skipIf(!symlinksSupported)(
    "refuses absolute paths through planted workspace symlinks for attachment downloads while keeping explicit host paths",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const base = yield* fs.makeTempDirectoryScoped({ prefix: "kin-asset-abs-" });
        const workspace = path.join(base, "workspace");
        const outside = path.join(base, "outside");
        yield* fs.makeDirectory(workspace);
        yield* fs.makeDirectory(outside);
        const secretKey = path.join(outside, "id_rsa");
        const diagram = path.join(outside, "diagram.png");
        yield* fs.writeFileString(secretKey, "INVENTED-PRIVATE-KEY");
        yield* fs.writeFileString(diagram, "png-bytes");
        yield* fs.symlink(secretKey, path.join(workspace, "key-link"));
        yield* fs.symlink(outside, path.join(workspace, "home-link"));

        // Absolute paths traversing planted symlinks inside workspaceRoot are refused for attachment downloads.
        for (const requested of [
          path.join(workspace, "key-link"),
          path.join(workspace, "home-link", "id_rsa"),
        ]) {
          for (const resource of [
            {
              _tag: "draft-workspace-file" as const,
              cwd: workspace,
              path: requested,
              disposition: "attachment" as const,
            },
            {
              _tag: "media-file" as const,
              threadId: ThreadId.make("thread-1"),
              path: requested,
              disposition: "attachment" as const,
            },
          ]) {
            const err = yield* issueAssetUrl({ resource, workspaceRoot: workspace }).pipe(
              Effect.flip,
            );
            expect(err._tag).toBe("AssetWorkspaceAssetNotFoundError");
          }
        }

        // Inline preview through a linked folder in an ordinary T3 workspace still works.
        const okPreview = yield* issueAssetUrl({
          resource: {
            _tag: "media-file",
            threadId: ThreadId.make("thread-1"),
            path: path.join(workspace, "home-link", "diagram.png"),
          },
          workspaceRoot: workspace,
        });
        expect(okPreview.relativeUrl).toContain(ASSET_ROUTE_PREFIX);

        // Explicit absolute path outside workspaceRoot (not through a workspace link) stays allowed upstream.
        const okDirectHost = yield* issueAssetUrl({
          resource: {
            _tag: "draft-workspace-file",
            cwd: workspace,
            path: secretKey,
            disposition: "attachment",
          },
          workspaceRoot: workspace,
        });
        expect(okDirectHost.relativeUrl).toContain(ASSET_ROUTE_PREFIX);
      }).pipe(Effect.provide(layerTest)),
  );

  it.effect.skipIf(!symlinksSupported)(
    "refuses a file swapped to an escaping symlink between resolution and descriptor open",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const base = yield* fs.makeTempDirectoryScoped({ prefix: "kin-asset-swap-" });
        const workspace = path.join(base, "workspace");
        const outside = path.join(base, "outside");
        yield* fs.makeDirectory(workspace);
        yield* fs.makeDirectory(outside);
        const insideFile = path.join(workspace, "notes.txt");
        const secretFile = path.join(outside, "secret.txt");
        yield* fs.writeFileString(insideFile, "safe");
        yield* fs.writeFileString(secretFile, "secret");
        const realInside = yield* fs.realPath(insideFile);

        const openSpy = vi.mocked(NodeFSP.open);
        const actualOpen = openSpy.getMockImplementation()!;
        let swapped = false;
        openSpy.mockImplementation(async (target, ...rest) => {
          if (!swapped && String(target) === realInside) {
            swapped = true;
            await NodeFSP.unlink(realInside);
            await NodeFSP.symlink(secretFile, realInside);
          }
          return actualOpen(target, ...rest);
        });
        try {
          const error = yield* issueAssetUrl({
            resource: {
              _tag: "draft-workspace-file",
              cwd: workspace,
              path: "notes.txt",
              disposition: "attachment",
            },
            workspaceRoot: workspace,
          }).pipe(Effect.flip);
          expect(swapped).toBe(true);
          expect([
            "AssetWorkspaceAssetNotFoundError",
            "AssetWorkspaceAssetInspectionError",
          ]).toContain(error._tag);
        } finally {
          openSpy.mockImplementation(actualOpen);
        }
      }).pipe(Effect.provide(layerTest)),
  );

  it.effect.skipIf(!symlinksSupported)(
    "refuses a workspace symlink targeting a network share even for inline previews in an ordinary workspace",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const base = yield* fs.makeTempDirectoryScoped({ prefix: "kin-asset-share-" });
        const workspace = path.join(base, "workspace");
        const ownShare = path.join(base, "own-share");
        const remoteShare = path.join(base, "remote-share");
        yield* fs.makeDirectory(workspace);
        yield* fs.makeDirectory(ownShare);
        yield* fs.makeDirectory(remoteShare);

        const pngHeader = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        const remotePng = path.join(remoteShare, "x.png");
        const ownSharePng = path.join(ownShare, "ok.png");
        yield* fs.writeFile(remotePng, pngHeader);
        yield* fs.writeFile(ownSharePng, pngHeader);
        yield* fs.symlink(remotePng, path.join(workspace, "share-link.png"));
        yield* fs.symlink(remotePng, path.join(ownShare, "escape-share-link.png"));

        const realOwnShare = yield* fs.realPath(ownShare);
        const realRemoteShare = yield* fs.realPath(remoteShare);

        const networkSpy = vi.mocked(SharedPath.isNetworkPath);
        const actualIsNetworkPath = networkSpy.getMockImplementation()!;
        networkSpy.mockImplementation(
          (candidate) =>
            actualIsNetworkPath(candidate) ||
            candidate === ownShare ||
            candidate.startsWith(`${ownShare}${path.sep}`) ||
            candidate === realOwnShare ||
            candidate.startsWith(`${realOwnShare}${path.sep}`) ||
            candidate === remoteShare ||
            candidate.startsWith(`${remoteShare}${path.sep}`) ||
            candidate === realRemoteShare ||
            candidate.startsWith(`${realRemoteShare}${path.sep}`),
        );
        try {
          // Ordinary local workspace symlink -> network share target must be refused even for inline previews.
          for (const resource of [
            {
              _tag: "workspace-file" as const,
              threadId: ThreadId.make("thread-1"),
              path: "share-link.png",
            },
            {
              _tag: "media-file" as const,
              threadId: ThreadId.make("thread-1"),
              path: path.join(workspace, "share-link.png"),
            },
          ]) {
            const err = yield* issueAssetUrl({ resource, workspaceRoot: workspace }).pipe(
              Effect.flip,
            );
            expect(err._tag).toBe("AssetWorkspaceAssetNotFoundError");
            if (resource._tag === "media-file" && err._tag === "AssetWorkspaceAssetNotFoundError") {
              expect(err.checkedPath).toBeUndefined();
            }
          }

          // A symlink from one network-share workspace to a different network share is refused.
          const crossShareErr = yield* issueAssetUrl({
            resource: {
              _tag: "workspace-file",
              threadId: ThreadId.make("thread-1"),
              path: "escape-share-link.png",
            },
            workspaceRoot: ownShare,
          }).pipe(Effect.flip);
          expect(crossShareErr._tag).toBe("AssetWorkspaceAssetNotFoundError");

          // A normal file inside the thread's own network-share workspace still works.
          const okOwnShare = yield* issueAssetUrl({
            resource: {
              _tag: "workspace-file",
              threadId: ThreadId.make("thread-1"),
              path: "ok.png",
            },
            workspaceRoot: ownShare,
          });
          expect(okOwnShare.relativeUrl).toContain(ASSET_ROUTE_PREFIX);
        } finally {
          networkSpy.mockImplementation(actualIsNetworkPath);
        }

        // Direct Windows-shaped UNC targets outside the workspace are refused by the link guard.
        const inlineWorkspaceResource = {
          _tag: "workspace-file" as const,
          threadId: ThreadId.make("thread-1"),
          path: "link.png",
        };
        expect(
          yield* mayFollowOutsideWorkspaceLink(
            { workspaceRoot: workspace, resource: inlineWorkspaceResource },
            path.join(workspace, "link.png"),
            "\\\\attacker.test\\share\\x.png",
          ),
        ).toBe(false);
        expect(
          yield* mayFollowOutsideWorkspaceLink(
            { workspaceRoot: workspace, resource: inlineWorkspaceResource },
            path.join(workspace, "link.png"),
            "//attacker.test/share/x.png",
          ),
        ).toBe(false);
        expect(
          yield* mayFollowOutsideWorkspaceLink(
            { workspaceRoot: "//nas.test/share/project", resource: inlineWorkspaceResource },
            "//nas.test/share/project/link.png",
            "//nas.test/share/project/sub/x.png",
          ),
        ).toBe(true);
      }).pipe(Effect.provide(layerTest)),
  );

  it.effect.skipIf(!symlinksSupported)(
    "refuses when the whole workspace folder is replaced by a symlink on the asset route",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const config = yield* ServerConfig.ServerConfig;
        const base = yield* fs.makeTempDirectoryScoped({ prefix: "kin-asset-root-swap-" });
        const outsideHome = path.join(base, "outside-home");
        yield* fs.makeDirectory(outsideHome, { recursive: true });
        yield* fs.writeFileString(path.join(outsideHome, "id_rsa"), "INVENTED-PRIVATE-KEY");
        yield* fs.writeFileString(path.join(outsideHome, "private.pdf"), "%PDF-1.7\n");
        yield* fs.writeFileString(path.join(outsideHome, "diagram.png"), "png-bytes");
        yield* fs.writeFileString(path.join(outsideHome, "page.html"), "<p>secret</p>");

        const ordinaryWs = path.join(base, "ordinary-workspace");
        const kinMemoryWs = path.join(config.stateDir, "kin", "org-swap", "memory-read-lead");
        const kinDocWs = path.join(config.worktreesDir, "kin-documents", "job-swap");
        yield* fs.makeDirectory(path.dirname(kinMemoryWs), { recursive: true });
        yield* fs.makeDirectory(path.dirname(kinDocWs), { recursive: true });

        for (const wsRoot of [ordinaryWs, kinMemoryWs, kinDocWs]) {
          // Replace the whole workspace folder with a symlink to outsideHome.
          yield* fs.symlink(outsideHome, wsRoot);

          for (const resource of [
            {
              _tag: "workspace-file" as const,
              threadId: ThreadId.make("thread-swap"),
              path: "private.pdf",
            },
            {
              _tag: "workspace-file" as const,
              threadId: ThreadId.make("thread-swap"),
              path: "diagram.png",
            },
            {
              _tag: "workspace-file" as const,
              threadId: ThreadId.make("thread-swap"),
              path: "page.html",
            },
            {
              _tag: "draft-workspace-file" as const,
              cwd: wsRoot,
              path: "id_rsa",
              disposition: "attachment" as const,
            },
            {
              _tag: "draft-workspace-file" as const,
              cwd: wsRoot,
              path: path.join(wsRoot, "id_rsa"),
              disposition: "attachment" as const,
            },
            {
              _tag: "media-file" as const,
              threadId: ThreadId.make("thread-swap"),
              path: "diagram.png",
            },
            {
              _tag: "media-file" as const,
              threadId: ThreadId.make("thread-swap"),
              path: path.join(wsRoot, "diagram.png"),
            },
          ]) {
            const err = yield* issueAssetUrl({ resource, workspaceRoot: wsRoot }).pipe(Effect.flip);
            expect(err._tag).toBe("AssetWorkspaceAssetNotFoundError");
          }
        }

        // Replacing the whole workspace folder AFTER a workspace-file-exact URL was issued also fails closed.
        const liveWs = path.join(base, "live-workspace");
        yield* fs.makeDirectory(liveWs, { recursive: true });
        yield* fs.writeFileString(path.join(liveWs, "private.pdf"), "%PDF-1.7\ninside");
        const issued = yield* issueAssetUrl({
          resource: {
            _tag: "workspace-file",
            threadId: ThreadId.make("thread-live"),
            path: "private.pdf",
          },
          workspaceRoot: liveWs,
        });
        const suffix = issued.relativeUrl.slice(`${ASSET_ROUTE_PREFIX}/`.length);
        const sep = suffix.indexOf("/");
        yield* fs.rename(liveWs, `${liveWs}-orig`);
        yield* fs.symlink(outsideHome, liveWs);
        expect(yield* resolveAsset(suffix.slice(0, sep), suffix.slice(sep + 1))).toBeNull();
      }).pipe(Effect.provide(layerTest)),
  );

  it.effect.skipIf(!symlinksSupported)(
    "never pins an outside file or streams canary bytes during a concurrent workspace-root swap race on the asset route",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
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
          const base = yield* fs.makeTempDirectoryScoped({ prefix: "kin-asset-race-" });
          const workspace = path.join(base, "workspace");
          const workspaceAlt = path.join(base, "workspace-orig");
          const outsideHome = path.join(base, "outside-home");
          yield* fs.makeDirectory(workspace, { recursive: true });
          yield* fs.makeDirectory(outsideHome, { recursive: true });

          const SAFE_PDF = "%PDF-1.7\nsafe-inside-workspace\n";
          const CANARY_PDF = "%PDF-1.7\nCANARY-OUTSIDE-HOME-PDF\n";
          const SAFE_NOTES = "safe-inside-notes";
          const CANARY_NOTES = "CANARY-OUTSIDE-HOME-NOTES";
          const SAFE_HTML = "<html><body>safe-inside-html</body></html>";
          const CANARY_HTML = "<html><body>CANARY-OUTSIDE-HOME-HTML</body></html>";
          yield* fs.writeFileString(path.join(workspace, "report.pdf"), SAFE_PDF);
          yield* fs.writeFileString(path.join(outsideHome, "report.pdf"), CANARY_PDF);
          yield* fs.writeFileString(path.join(workspace, "notes.txt"), SAFE_NOTES);
          yield* fs.writeFileString(path.join(outsideHome, "notes.txt"), CANARY_NOTES);
          yield* fs.writeFileString(path.join(workspace, "page.html"), SAFE_HTML);
          yield* fs.writeFileString(path.join(outsideHome, "page.html"), CANARY_HTML);
          const realOutside = yield* fs.realPath(outsideHome);

          const { handler, dispose } = HttpRouter.toWebHandler(
            layerAssetRoute.pipe(Layer.provideMerge(Layer.succeedContext(shared))),
            { disableLogger: true },
          );
          yield* Effect.addFinalizer(() => Effect.promise(dispose));

          const decodeTokenClaims = (relativeUrl: string) => {
            const suffix = relativeUrl.slice(`${ASSET_ROUTE_PREFIX}/`.length);
            const sep = suffix.indexOf("/");
            const [encodedPayload] = suffix.slice(0, sep).split(".");
            return JSON.parse(base64UrlDecodeUtf8(encodedPayload!)) as {
              readonly kind: string;
              readonly workspaceRoot?: string;
              readonly filePath?: string;
            };
          };

          const resources = [
            {
              _tag: "workspace-file" as const,
              threadId: ThreadId.make("thread-race"),
              path: "report.pdf",
            },
            {
              _tag: "workspace-file" as const,
              threadId: ThreadId.make("thread-race"),
              path: "page.html",
            },
            {
              _tag: "draft-workspace-file" as const,
              cwd: workspace,
              path: "notes.txt",
              disposition: "attachment" as const,
            },
          ];

          // Mint valid workspace-file-exact and file-preview URLs before the swapper starts
          // to exercise live HTTP serving (`resolveAsset` -> `assetFileResponse`) under swaps.
          const preIssuedPdf = yield* issueAssetUrl({
            resource: resources[0]!,
            workspaceRoot: workspace,
          }).pipe(Effect.provide(shared));
          const preIssuedHtml = yield* issueAssetUrl({
            resource: resources[1]!,
            workspaceRoot: workspace,
          }).pipe(Effect.provide(shared));

          const raceState = new Int32Array(new SharedArrayBuffer(12));
          const workerCode = `
            const fs = require("node:fs");
            const { parentPort, workerData } = require("node:worker_threads");
            const { workspace, workspaceAlt, outsideHome, raceState } = workerData;
            const arr = new Int32Array(raceState);
            let isLink = false;
            let signalled = false;
            while (Atomics.load(arr, 0) === 0) {
              if (!isLink) {
                fs.renameSync(workspace, workspaceAlt);
                fs.symlinkSync(outsideHome, workspace);
                isLink = true;
              } else {
                fs.unlinkSync(workspace);
                fs.renameSync(workspaceAlt, workspace);
                isLink = false;
              }
              const swaps = Atomics.add(arr, 1, 1) + 1;
              if (!signalled && swaps >= 5) {
                signalled = true;
                parentPort.postMessage("ready");
              }
              // Mostly 1ms swaps to pound mid-request TOCTOU windows, with a 20ms real-folder
              // window every 8th cycle so clean mints and HTTP serves still land under CI load.
              Atomics.wait(arr, 2, 0, !isLink && (swaps & 15) === 0 ? 20 : 1);
            }
            if (isLink) {
              fs.unlinkSync(workspace);
              fs.renameSync(workspaceAlt, workspace);
            }
          `;
          const worker = new NodeWorkerThreads.Worker(workerCode, {
            eval: true,
            workerData: { workspace, workspaceAlt, outsideHome, raceState: raceState.buffer },
          });
          const ready = new Promise<void>((resolve, reject) => {
            worker.once("message", () => resolve());
            worker.once("error", reject);
          });

          let mintedCount = 0;
          let outsidePinnedCount = 0;
          let canaryReadCount = 0;
          let servedSafeCount = 0;

          yield* Effect.ensuring(
            Effect.gen(function* () {
              yield* Effect.promise(() => ready);
              const step = (i: number) =>
                Effect.gen(function* () {
                  const resource = resources[i % resources.length]!;
                  const issued = yield* issueAssetUrl({ resource, workspaceRoot: workspace }).pipe(
                    Effect.provide(shared),
                    Effect.option,
                  );
                  if (issued._tag === "Some") {
                    mintedCount += 1;
                    const claims = decodeTokenClaims(issued.value.relativeUrl);
                    const pinnedTarget = claims.filePath ?? claims.workspaceRoot ?? "";
                    if (
                      pinnedTarget === realOutside ||
                      pinnedTarget.startsWith(`${realOutside}${path.sep}`)
                    ) {
                      outsidePinnedCount += 1;
                    }
                    const response = yield* Effect.promise(() =>
                      handler(new Request(`http://localhost${issued.value.relativeUrl}`)),
                    );
                    if (response.status === 200) {
                      const text = yield* Effect.promise(() => response.text().catch(() => null));
                      if (text !== null) {
                        if (text.includes("CANARY-OUTSIDE-HOME")) canaryReadCount += 1;
                        else servedSafeCount += 1;
                      }
                    }
                  }
                  const preUrl = i % 2 === 0 ? preIssuedPdf.relativeUrl : preIssuedHtml.relativeUrl;
                  const preResp = yield* Effect.promise(() =>
                    handler(new Request(`http://localhost${preUrl}`)),
                  );
                  if (preResp.status === 200) {
                    const text = yield* Effect.promise(() => preResp.text().catch(() => null));
                    if (text !== null) {
                      if (text.includes("CANARY-OUTSIDE-HOME")) canaryReadCount += 1;
                      else servedSafeCount += 1;
                    }
                  }
                });
              yield* Effect.forEach(
                Array.from({ length: 2000 }, (_, i) => i),
                step,
                {
                  concurrency: 8,
                },
              );
            }),
            Effect.promise(async () => {
              Atomics.store(raceState, 0, 1);
              await new Promise<void>((resolve, reject) => {
                worker.on("exit", (code) =>
                  code === 0 ? resolve() : reject(new Error(`asset race worker exited ${code}`)),
                );
                worker.on("error", reject);
              });
            }),
          );

          const totalSwaps = Atomics.load(raceState, 1);
          expect(totalSwaps).toBeGreaterThan(0);
          expect(mintedCount).toBeGreaterThan(0);
          expect(servedSafeCount).toBeGreaterThan(0);
          expect(
            { outsidePinnedCount, canaryReadCount },
            `swaps=${totalSwaps} minted=${mintedCount} servedSafe=${servedSafeCount}`,
          ).toEqual({ outsidePinnedCount: 0, canaryReadCount: 0 });
        }),
      ).pipe(Effect.provide(layerTest)),
  );

  it.effect.skipIf(!symlinksSupported)(
    "refuses served bytes when a workspace root, subdirectory, or leaf file is swapped to an outside symlink after minting",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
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
          const base = yield* fs.makeTempDirectoryScoped({ prefix: "kin-asset-served-bytes-" });
          const workspace = path.join(base, "workspace");
          const workspaceOrig = path.join(base, "workspace-orig");
          const outsideHome = path.join(base, "outside-home");
          yield* fs.makeDirectory(path.join(workspace, "sub"), { recursive: true });
          yield* fs.makeDirectory(path.join(outsideHome, "sub"), { recursive: true });

          const SAFE_PDF = "%PDF-1.7\nsafe-served-pdf\n";
          const SAFE_HTML = "<html><body>safe-served-html</body></html>";
          const SAFE_NESTED = "%PDF-1.7\nsafe-nested-pdf\n";
          const CANARY = "%PDF-1.7\nCANARY-SERVED-BYTES\n";
          yield* fs.writeFileString(path.join(workspace, "report.pdf"), SAFE_PDF);
          yield* fs.writeFileString(path.join(workspace, "page.html"), SAFE_HTML);
          yield* fs.writeFileString(path.join(workspace, "sub", "nested.pdf"), SAFE_NESTED);
          yield* fs.writeFileString(path.join(outsideHome, "report.pdf"), CANARY);
          yield* fs.writeFileString(path.join(outsideHome, "page.html"), CANARY);
          yield* fs.writeFileString(path.join(outsideHome, "sub", "nested.pdf"), CANARY);

          const { handler, dispose } = HttpRouter.toWebHandler(
            layerAssetRoute.pipe(Layer.provideMerge(Layer.succeedContext(shared))),
            { disableLogger: true },
          );
          yield* Effect.addFinalizer(() => Effect.promise(dispose));

          const pdfUrl = yield* issueAssetUrl({
            resource: {
              _tag: "workspace-file",
              threadId: ThreadId.make("thread-served"),
              path: "report.pdf",
            },
            workspaceRoot: workspace,
          }).pipe(Effect.provide(shared));
          const htmlUrl = yield* issueAssetUrl({
            resource: {
              _tag: "workspace-file",
              threadId: ThreadId.make("thread-served"),
              path: "page.html",
            },
            workspaceRoot: workspace,
          }).pipe(Effect.provide(shared));
          const nestedUrl = yield* issueAssetUrl({
            resource: {
              _tag: "workspace-file",
              threadId: ThreadId.make("thread-served"),
              path: "sub/nested.pdf",
            },
            workspaceRoot: workspace,
          }).pipe(Effect.provide(shared));

          // Legitimate serves return safe bytes.
          const okPdf = yield* Effect.promise(() =>
            handler(new Request(`http://localhost${pdfUrl.relativeUrl}`)),
          );
          expect(okPdf.status).toBe(200);
          expect(yield* Effect.promise(() => okPdf.text())).toBe(SAFE_PDF);

          const okHtml = yield* Effect.promise(() =>
            handler(new Request(`http://localhost${htmlUrl.relativeUrl}`)),
          );
          expect(okHtml.status).toBe(200);
          expect(yield* Effect.promise(() => okHtml.text())).toContain("safe-served-html");

          const okNested = yield* Effect.promise(() =>
            handler(new Request(`http://localhost${nestedUrl.relativeUrl}`)),
          );
          expect(okNested.status).toBe(200);
          expect(yield* Effect.promise(() => okNested.text())).toBe(SAFE_NESTED);

          // Swap subdirectory to outside symlink -> 404.
          yield* fs.rename(path.join(workspace, "sub"), path.join(workspace, "sub-orig"));
          yield* fs.symlink(path.join(outsideHome, "sub"), path.join(workspace, "sub"));
          const subSwapResp = yield* Effect.promise(() =>
            handler(new Request(`http://localhost${nestedUrl.relativeUrl}`)),
          );
          expect(subSwapResp.status).toBe(404);
          expect(yield* Effect.promise(() => subSwapResp.text())).not.toContain("CANARY-SERVED");
          yield* fs.remove(path.join(workspace, "sub"));
          yield* fs.rename(path.join(workspace, "sub-orig"), path.join(workspace, "sub"));

          // Swap leaf files to outside symlinks -> 404.
          yield* fs.remove(path.join(workspace, "report.pdf"));
          yield* fs.symlink(
            path.join(outsideHome, "report.pdf"),
            path.join(workspace, "report.pdf"),
          );
          yield* fs.remove(path.join(workspace, "page.html"));
          yield* fs.symlink(path.join(outsideHome, "page.html"), path.join(workspace, "page.html"));
          for (const url of [pdfUrl.relativeUrl, htmlUrl.relativeUrl]) {
            const resp = yield* Effect.promise(() =>
              handler(new Request(`http://localhost${url}`)),
            );
            expect(resp.status).toBe(404);
            expect(yield* Effect.promise(() => resp.text())).not.toContain("CANARY-SERVED");
          }

          // Swap whole workspace root to outside symlink -> 404 on all three.
          yield* fs.rename(workspace, workspaceOrig);
          yield* fs.symlink(outsideHome, workspace);
          for (const url of [pdfUrl.relativeUrl, htmlUrl.relativeUrl, nestedUrl.relativeUrl]) {
            const resp = yield* Effect.promise(() =>
              handler(new Request(`http://localhost${url}`)),
            );
            expect(resp.status).toBe(404);
            expect(yield* Effect.promise(() => resp.text())).not.toContain("CANARY-SERVED");
          }
        }),
      ).pipe(Effect.provide(layerTest)),
  );
});
