// @effect-diagnostics nodeBuiltinImport:off -- tests inject swaps at the native open boundary.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeFSP from "node:fs/promises";
import { ThreadId } from "@t3tools/contracts";
import * as SharedPath from "@t3tools/shared/path";
import { symlinksSupported } from "@t3tools/shared/testing/symlinks";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { vi } from "vite-plus/test";

import * as SessionStore from "../auth/SessionStore.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectFaviconResolver from "../project/ProjectFaviconResolver.ts";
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
            if (err._tag === "AssetWorkspaceAssetNotFoundError") {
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
});
