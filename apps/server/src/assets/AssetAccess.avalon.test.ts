// oxlint-disable effecttsgo/node-builtin-import -- tests inject swaps at the native open boundary.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeWorkerThreads from "node:worker_threads";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { HTML_RENDER_FULLSCREEN_PARAM } from "@t3tools/shared/htmlRender";
import { MCP_APP_MAX_HTML_BYTES } from "@t3tools/shared/mcpApp";
import * as SharedPath from "@t3tools/shared/path";
import { symlinksSupported } from "@t3tools/shared/testing/symlinks";
import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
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
import { mayFollowOutsideWorkspaceLink, serveBoundAsset } from "../avalon/containedFile.ts";
import { aroundChildOpen, useDescriptorBackend } from "../avalon/openBeneath.ts";
import * as AssetSigner from "./AssetSigner.ts";
import * as NativeAppIconResolver from "./NativeAppIconResolver.ts";
import * as WorkspacePreviewRevisions from "./WorkspacePreviewRevisions.ts";

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof NodeFSP>();
  return {
    ...actual,
    open: vi.fn(actual.open),
    lstat: vi.fn(actual.lstat),
    realpath: vi.fn(actual.realpath),
  };
});

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof NodeFS>();
  return { ...actual, realpath: Object.assign(vi.fn(actual.realpath), actual.realpath) };
});

vi.mock("@t3tools/shared/path", async (importOriginal) => {
  const actual = await importOriginal<typeof SharedPath>();
  return { ...actual, isNetworkPath: vi.fn(actual.isNetworkPath) };
});

const layerConfig = ServerConfig.ServerConfig.layerTest(process.cwd(), {
  prefix: "avalon-asset-containment-",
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

const decodeClaimKind = (relativeUrl: string): string | undefined => {
  const encodedPayload = relativeUrl
    .slice(`${ASSET_ROUTE_PREFIX}/`.length)
    .split("/")[0]
    ?.split(".")[0];
  if (!encodedPayload) return undefined;
  return (JSON.parse(base64UrlDecodeUtf8(encodedPayload)) as { readonly kind?: string }).kind;
};

describe("AssetAccess workspace symlink containment", () => {
  it.effect.skipIf(!symlinksSupported)(
    "refuses escaping symlinks (file and parent folder) and traversal for attachment downloads, while keeping normal and legitimate linked-folder previews working",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const base = yield* fs.makeTempDirectoryScoped({ prefix: "avalon-asset-hole1-" });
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

        // (e2) legitimate upstream linked-folder inline preview in a non-Avalon workspace -> still works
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
        const outside = yield* fs.makeTempDirectoryScoped({ prefix: "avalon-outside-preview-" });
        const outsidePdf = path.join(outside, "private.pdf");
        yield* fs.writeFileString(outsidePdf, "%PDF-1.7\n");

        const avalonMemoryWorkspace = path.join(config.stateDir, STORED_ID.folder, "org-1", "read");
        const avalonDocWorkspace = path.join(config.worktreesDir, STORED_ID.documents, "job-1");
        for (const root of [avalonMemoryWorkspace, avalonDocWorkspace]) {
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
                threadId: ThreadId.make("thread-avalon"),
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
                threadId: ThreadId.make("thread-avalon"),
                path: requested,
              },
              {
                _tag: "media-file" as const,
                threadId: ThreadId.make("thread-avalon"),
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
          // Normal file inside the Avalon workspace still previews (relative and absolute).
          for (const requested of ["inside.pdf", path.join(root, "inside.pdf")]) {
            const ok = yield* issueAssetUrl({
              resource: {
                _tag: "workspace-file",
                threadId: ThreadId.make("thread-avalon"),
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
        const base = yield* fs.makeTempDirectoryScoped({ prefix: "avalon-asset-abs-" });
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
        const base = yield* fs.makeTempDirectoryScoped({ prefix: "avalon-asset-swap-" });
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
        const swapToLink = async () => {
          if (swapped) return;
          swapped = true;
          await NodeFSP.unlink(realInside);
          await NodeFSP.symlink(secretFile, realInside);
        };
        // The leaf is opened through its folder's descriptor once the platform has one.
        yield* Effect.promise(() =>
          aroundChildOpen("notes.txt", async (open) => {
            await swapToLink();
            return open();
          }),
        );
        openSpy.mockImplementation(async (target, ...rest) => {
          if (String(target) === realInside) await swapToLink();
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
          useDescriptorBackend(undefined);
        }
      }).pipe(Effect.provide(layerTest)),
  );

  it.effect.skipIf(!symlinksSupported)(
    "refuses a workspace symlink targeting a network share even for inline previews in an ordinary workspace",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const base = yield* fs.makeTempDirectoryScoped({ prefix: "avalon-asset-share-" });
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
    "refuses when an agent-owned workspace folder is replaced by a symlink, while serving a person-chosen project whose root is a symlink",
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
          const config = yield* ServerConfig.ServerConfig.pipe(Effect.provide(shared));
          const base = yield* fs.makeTempDirectoryScoped({ prefix: "avalon-asset-root-swap-" });
          const outsideHome = path.join(base, "outside-home");
          const projReal = path.join(base, "ext-disk", "proj-real");
          const otherFolder = path.join(base, "other-folder");
          yield* fs.makeDirectory(outsideHome, { recursive: true });
          yield* fs.makeDirectory(projReal, { recursive: true });
          yield* fs.makeDirectory(otherFolder, { recursive: true });

          const SECRET_KEY = "INVENTED-PRIVATE-KEY";
          const PROJ_PDF = "%PDF-1.7\nlinked-project-pdf-content-0123456789\n";
          const PROJ_HTML = "<html><body>linked-project-html</body></html>";
          const PROJ_NOTES = "linked-project-download-notes";
          const PROJ_FAVICON = "linked-project-favicon-png";
          const OTHER_CANARY = "%PDF-1.7\nCANARY-OTHER-FOLDER\n";

          yield* fs.writeFileString(path.join(outsideHome, "id_rsa"), SECRET_KEY);
          yield* fs.writeFileString(path.join(outsideHome, "private.pdf"), "%PDF-1.7\n");
          yield* fs.writeFileString(path.join(outsideHome, "diagram.png"), "png-bytes");
          yield* fs.writeFileString(path.join(outsideHome, "page.html"), "<p>secret</p>");
          yield* fs.writeFileString(path.join(outsideHome, "favicon.png"), "outside-favicon");

          yield* fs.writeFileString(path.join(projReal, "report.pdf"), PROJ_PDF);
          yield* fs.writeFileString(path.join(projReal, "page.html"), PROJ_HTML);
          yield* fs.writeFileString(path.join(projReal, "notes.txt"), PROJ_NOTES);
          yield* fs.writeFileString(path.join(projReal, "favicon.png"), PROJ_FAVICON);
          yield* fs.symlink(path.join(outsideHome, "id_rsa"), path.join(projReal, "escape-key"));
          yield* fs.symlink(outsideHome, path.join(projReal, "escape-dir"));

          yield* fs.writeFileString(path.join(otherFolder, "report.pdf"), OTHER_CANARY);
          yield* fs.writeFileString(path.join(otherFolder, "page.html"), OTHER_CANARY);
          yield* fs.writeFileString(path.join(otherFolder, "favicon.png"), OTHER_CANARY);

          const { handler, dispose } = HttpRouter.toWebHandler(
            layerAssetRoute.pipe(Layer.provideMerge(Layer.succeedContext(shared))),
            { disableLogger: true },
          );
          yield* Effect.addFinalizer(() => Effect.promise(dispose));

          // 1. Agent-owned workspace roots (scratch, worktrees, stateDir/kin) may never be a symlink.
          const scratchWs = path.join(config.baseDir, "scratch", "task-swap");
          const avalonMemoryWs = path.join(
            config.stateDir,
            STORED_ID.folder,
            "org-swap",
            "memory-read-lead",
          );
          const avalonDocWs = path.join(config.worktreesDir, STORED_ID.documents, "job-swap");
          yield* fs.makeDirectory(path.dirname(scratchWs), { recursive: true });
          yield* fs.makeDirectory(path.dirname(avalonMemoryWs), { recursive: true });
          yield* fs.makeDirectory(path.dirname(avalonDocWs), { recursive: true });

          for (const wsRoot of [scratchWs, avalonMemoryWs, avalonDocWs]) {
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
              const err = yield* issueAssetUrl({ resource, workspaceRoot: wsRoot }).pipe(
                Effect.provide(shared),
                Effect.flip,
              );
              expect(err._tag).toBe("AssetWorkspaceAssetNotFoundError");
            }
            const favErr = yield* issueAssetUrl({
              resource: { _tag: "project-favicon", cwd: wsRoot },
            }).pipe(Effect.provide(shared), Effect.flip);
            expect(favErr._tag).toBe("AssetProjectFaviconNotFoundError");
          }

          // 2. Person-chosen project whose root is a symlink: previews, range requests, draft
          //    downloads, and project favicons all serve.
          const ordinaryWs = path.join(base, "ordinary-workspace");
          yield* fs.symlink(projReal, ordinaryWs);

          const pdfIssued = yield* issueAssetUrl({
            resource: {
              _tag: "workspace-file",
              threadId: ThreadId.make("thread-linked-root"),
              path: "report.pdf",
            },
            workspaceRoot: ordinaryWs,
          }).pipe(Effect.provide(shared));
          const htmlIssued = yield* issueAssetUrl({
            resource: {
              _tag: "workspace-file",
              threadId: ThreadId.make("thread-linked-root"),
              path: "page.html",
            },
            workspaceRoot: ordinaryWs,
          }).pipe(Effect.provide(shared));
          const draftIssued = yield* issueAssetUrl({
            resource: {
              _tag: "draft-workspace-file",
              cwd: ordinaryWs,
              path: "notes.txt",
              disposition: "attachment",
            },
            workspaceRoot: ordinaryWs,
          }).pipe(Effect.provide(shared));
          const faviconIssued = yield* issueAssetUrl({
            resource: {
              _tag: "project-favicon",
              cwd: ordinaryWs,
            },
          }).pipe(Effect.provide(shared));
          expect(decodeClaimKind(faviconIssued.relativeUrl)).toBe("project-favicon");

          const pdfResp = yield* Effect.promise(() =>
            handler(new Request(`http://localhost${pdfIssued.relativeUrl}`)),
          );
          expect(pdfResp.status).toBe(200);
          expect(yield* Effect.promise(() => pdfResp.text())).toBe(PROJ_PDF);

          const pdfRangeResp = yield* Effect.promise(() =>
            handler(
              new Request(`http://localhost${pdfIssued.relativeUrl}`, {
                headers: { range: "bytes=0-15" },
              }),
            ),
          );
          expect(pdfRangeResp.status).toBe(206);
          expect(pdfRangeResp.headers.get("content-range")).toBe(`bytes 0-15/${PROJ_PDF.length}`);
          expect(yield* Effect.promise(() => pdfRangeResp.text())).toBe(PROJ_PDF.slice(0, 16));

          const htmlResp = yield* Effect.promise(() =>
            handler(new Request(`http://localhost${htmlIssued.relativeUrl}`)),
          );
          expect(htmlResp.status).toBe(200);
          expect(yield* Effect.promise(() => htmlResp.text())).toContain("linked-project-html");

          const draftResp = yield* Effect.promise(() =>
            handler(new Request(`http://localhost${draftIssued.relativeUrl}`)),
          );
          expect(draftResp.status).toBe(200);
          expect(draftResp.headers.get("content-disposition")).toContain("attachment");
          expect(yield* Effect.promise(() => draftResp.text())).toBe(PROJ_NOTES);

          const favResp = yield* Effect.promise(() =>
            handler(new Request(`http://localhost${faviconIssued.relativeUrl}`)),
          );
          expect(favResp.status).toBe(200);
          expect(yield* Effect.promise(() => favResp.text())).toBe(PROJ_FAVICON);

          // 3. A link planted INSIDE that linked project pointing outside is still refused.
          for (const escaped of [
            "escape-key",
            "escape-dir/id_rsa",
            path.join(ordinaryWs, "escape-key"),
            path.join(ordinaryWs, "escape-dir", "id_rsa"),
          ]) {
            const err = yield* issueAssetUrl({
              resource: {
                _tag: "draft-workspace-file",
                cwd: ordinaryWs,
                path: escaped,
                disposition: "attachment",
              },
              workspaceRoot: ordinaryWs,
            }).pipe(Effect.provide(shared), Effect.flip);
            expect(err._tag).toBe("AssetWorkspaceAssetNotFoundError");
          }

          // 4. Re-pointing the root link to a different folder after minting is refused at serve time.
          yield* fs.remove(ordinaryWs);
          yield* fs.symlink(otherFolder, ordinaryWs);
          for (const url of [
            pdfIssued.relativeUrl,
            htmlIssued.relativeUrl,
            faviconIssued.relativeUrl,
          ]) {
            const suffix = url.slice(`${ASSET_ROUTE_PREFIX}/`.length);
            const sep = suffix.indexOf("/");
            expect(
              yield* resolveAsset(suffix.slice(0, sep), suffix.slice(sep + 1)).pipe(
                Effect.provide(shared),
              ),
            ).toBeNull();
            const resp = yield* Effect.promise(() =>
              handler(new Request(`http://localhost${url}`)),
            );
            expect(resp.status).toBe(404);
            expect(yield* Effect.promise(() => resp.text())).not.toContain("CANARY-OTHER-FOLDER");
          }

          // 5. Replacing a real workspace folder with a symlink OR a different real folder after
          //    minting also fails closed (real path's device/inode no longer match).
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
          }).pipe(Effect.provide(shared));
          const suffix = issued.relativeUrl.slice(`${ASSET_ROUTE_PREFIX}/`.length);
          const sep = suffix.indexOf("/");
          yield* fs.rename(liveWs, `${liveWs}-orig`);
          yield* fs.symlink(outsideHome, liveWs);
          expect(
            yield* resolveAsset(suffix.slice(0, sep), suffix.slice(sep + 1)).pipe(
              Effect.provide(shared),
            ),
          ).toBeNull();

          yield* fs.remove(liveWs);
          yield* fs.makeDirectory(liveWs, { recursive: true });
          yield* fs.writeFileString(path.join(liveWs, "private.pdf"), OTHER_CANARY);
          expect(
            yield* resolveAsset(suffix.slice(0, sep), suffix.slice(sep + 1)).pipe(
              Effect.provide(shared),
            ),
          ).toBeNull();
          const swappedDirResp = yield* Effect.promise(() =>
            handler(new Request(`http://localhost${issued.relativeUrl}`)),
          );
          expect(swappedDirResp.status).toBe(404);
        }),
      ).pipe(Effect.provide(layerTest)),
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
          const config = yield* ServerConfig.ServerConfig.pipe(Effect.provide(shared));
          const base = yield* fs.makeTempDirectoryScoped({ prefix: "avalon-asset-race-" });
          const workspace = path.join(config.worktreesDir, "race-workspace");
          const workspaceAlt = path.join(config.worktreesDir, "race-workspace-orig");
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
          // What each unsafe count was, so a failure under load says which path let it through.
          const unsafe: Array<string> = [];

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
                      unsafe.push(`pinned ${resource._tag} ${resource.path} as ${claims.kind}`);
                    }
                    const response = yield* Effect.promise(() =>
                      handler(new Request(`http://localhost${issued.value.relativeUrl}`)),
                    );
                    if (response.status === 200) {
                      const text = yield* Effect.promise(() => response.text().catch(() => null));
                      if (text !== null) {
                        if (text.includes("CANARY-OUTSIDE-HOME")) {
                          canaryReadCount += 1;
                          unsafe.push(`served ${resource._tag} ${resource.path} as ${claims.kind}`);
                        } else servedSafeCount += 1;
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
                      if (text.includes("CANARY-OUTSIDE-HOME")) {
                        canaryReadCount += 1;
                        unsafe.push(`served the URL minted before the race for ${preUrl}`);
                      } else servedSafeCount += 1;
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
            `swaps=${totalSwaps} minted=${mintedCount} servedSafe=${servedSafeCount} unsafe=${unsafe.slice(0, 5).join("; ")}`,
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
          const base = yield* fs.makeTempDirectoryScoped({ prefix: "avalon-asset-served-bytes-" });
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

  it.effect(
    "serves exact byte ranges (start, middle, end, past end) on bound small previews, oversized previews, and exact workspace files, and honours boundFs stream options",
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
          const base = yield* fs.makeTempDirectoryScoped({ prefix: "avalon-asset-ranges-" });
          const workspace = path.join(base, "workspace");
          yield* fs.makeDirectory(workspace, { recursive: true });

          // Build deterministic bytes where every position is uniquely identifiable.
          const makePatternBytes = (size: number) => {
            const buf = new Uint8Array(size);
            const prefix = new TextEncoder().encode("%PDF-1.7\n");
            buf.set(prefix, 0);
            for (let i = prefix.byteLength; i < size; i += 1) {
              buf[i] = (i * 31 + (i >> 8) * 17 + (i >> 16) * 13) & 0xff;
            }
            return buf;
          };

          const smallPdfBytes = makePatternBytes(8192);
          const largePdfBytes = makePatternBytes(2 * 1024 * 1024 + 4096);
          yield* fs.writeFileString(
            path.join(workspace, "index.html"),
            "<html><body>ok</body></html>",
          );
          yield* fs.writeFile(path.join(workspace, "small.pdf"), smallPdfBytes);
          yield* fs.writeFile(path.join(workspace, "large.pdf"), largePdfBytes);

          const { handler, dispose } = HttpRouter.toWebHandler(
            layerAssetRoute.pipe(Layer.provideMerge(Layer.succeedContext(shared))),
            { disableLogger: true },
          );
          yield* Effect.addFinalizer(() => Effect.promise(dispose));

          const htmlIssued = yield* issueAssetUrl({
            resource: {
              _tag: "workspace-file",
              threadId: ThreadId.make("thread-range"),
              path: "index.html",
            },
            workspaceRoot: workspace,
          }).pipe(Effect.provide(shared));
          const tokenBase = htmlIssued.relativeUrl.slice(
            0,
            htmlIssued.relativeUrl.lastIndexOf("/"),
          );
          const exactPdfIssued = yield* issueAssetUrl({
            resource: {
              _tag: "workspace-file",
              threadId: ThreadId.make("thread-range"),
              path: "small.pdf",
            },
            workspaceRoot: workspace,
          }).pipe(Effect.provide(shared));

          const assertRanges = (
            relativeUrl: string,
            expected: Uint8Array,
            extraHeaders: Record<string, string> = {},
          ) =>
            Effect.gen(function* () {
              const len = expected.byteLength;
              const cases: ReadonlyArray<{
                readonly range: string;
                readonly start: number;
                readonly end: number;
              }> = [
                { range: "bytes=0-127", start: 0, end: 127 },
                { range: "bytes=1024-2047", start: 1024, end: 2047 },
                { range: `bytes=${len - 256}-${len - 1}`, start: len - 256, end: len - 1 },
                { range: `bytes=${len - 200}-`, start: len - 200, end: len - 1 },
                { range: `bytes=${len - 100}-${len + 500}`, start: len - 100, end: len - 1 },
              ];
              for (const testCase of cases) {
                const resp = yield* Effect.promise(() =>
                  handler(
                    new Request(`http://localhost${relativeUrl}`, {
                      headers: { ...extraHeaders, range: testCase.range },
                    }),
                  ),
                );
                expect(resp.status).toBe(206);
                expect(resp.headers.get("content-range")).toBe(
                  `bytes ${testCase.start}-${testCase.end}/${len}`,
                );
                const actual = new Uint8Array(yield* Effect.promise(() => resp.arrayBuffer()));
                expect(
                  Buffer.from(actual).equals(
                    Buffer.from(expected.subarray(testCase.start, testCase.end + 1)),
                  ),
                ).toBe(true);
              }
              const pastEnd = yield* Effect.promise(() =>
                handler(
                  new Request(`http://localhost${relativeUrl}`, {
                    headers: { ...extraHeaders, range: `bytes=${len + 100}-${len + 200}` },
                  }),
                ),
              );
              expect(pastEnd.status).toBe(416);
              expect(pastEnd.headers.get("content-range")).toBe(`bytes */${len}`);
            });

          // Small file-preview dependency: both plain Range (handle branch) and Range + stale If-None-Match (boundFs hashed branch).
          yield* assertRanges(`${tokenBase}/small.pdf`, smallPdfBytes);
          yield* assertRanges(`${tokenBase}/small.pdf`, smallPdfBytes, {
            "if-none-match": '"stale-etag"',
          });
          // Oversized file-preview dependency (> 2 MB): exercises handle-backed branch under ranges.
          yield* assertRanges(`${tokenBase}/large.pdf`, largePdfBytes);
          // Exact workspace-file PDF: exercises non-file-preview handle-backed branch under ranges.
          yield* assertRanges(exactPdfIssued.relativeUrl, smallPdfBytes);

          // Direct check of boundFs.stream offset, bytesToRead, and chunkSize options inside serveBoundAsset.
          const realSmallPath = yield* fs.realPath(path.join(workspace, "small.pdf"));
          const smallSuffix = `${tokenBase.slice(`${ASSET_ROUTE_PREFIX}/`.length)}/small.pdf`;
          const capturedChunks: Array<Uint8Array> = [];
          yield* serveBoundAsset(smallSuffix, (boundAsset) =>
            Effect.gen(function* () {
              const boundFs = yield* FileSystem.FileSystem;
              const chunks = yield* Stream.runCollect(
                boundFs.stream(boundAsset.path, { offset: 17, bytesToRead: 35, chunkSize: 10 }),
              );
              capturedChunks.push(...chunks);
              return HttpServerResponse.empty({ status: 200 });
            }),
          )({ path: realSmallPath, renderIntent: "file-preview" }).pipe(Effect.provide(shared));
          expect(capturedChunks.map((chunk) => chunk.byteLength)).toEqual([10, 10, 10, 5]);
          const joined = Buffer.concat(capturedChunks);
          expect(joined.equals(Buffer.from(smallPdfBytes.subarray(17, 52)))).toBe(true);
        }),
      ).pipe(Effect.provide(layerTest)),
  );

  it.effect.skipIf(!symlinksSupported)(
    "serves workspace files and favicons on a user-chosen network-path workspace root while refusing links from a local workspace to a network share",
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
          const base = yield* fs.makeTempDirectoryScoped({ prefix: "avalon-asset-net-root-" });
          const shareRoot = path.join(base, "network-share-root");
          const localWs = path.join(base, "local-workspace");
          yield* fs.makeDirectory(shareRoot, { recursive: true });
          yield* fs.makeDirectory(localWs, { recursive: true });

          const PDF_BYTES = "%PDF-1.7\nnetwork-share-pdf\n";
          const HTML_BYTES = "<html><body>network-share-html</body></html>";
          const FAVICON_BYTES = "network-share-favicon-png";
          const LOCAL_PDF = "%PDF-1.7\nlocal-safe-pdf\n";
          yield* fs.writeFileString(path.join(shareRoot, "report.pdf"), PDF_BYTES);
          yield* fs.writeFileString(path.join(shareRoot, "page.html"), HTML_BYTES);
          yield* fs.writeFileString(path.join(shareRoot, "favicon.png"), FAVICON_BYTES);
          yield* fs.writeFileString(path.join(shareRoot, "secret.png"), "share-secret-png");
          yield* fs.writeFileString(path.join(localWs, "local.pdf"), LOCAL_PDF);
          yield* fs.symlink(path.join(shareRoot, "secret.png"), path.join(localWs, "link.png"));

          const realShareRoot = yield* fs.realPath(shareRoot);
          const networkSpy = vi.mocked(SharedPath.isNetworkPath);
          const actualIsNetworkPath =
            networkSpy.getMockImplementation() ?? SharedPath.isNetworkPath;
          const isMockShare = (candidate: string) =>
            actualIsNetworkPath(candidate) ||
            candidate === shareRoot ||
            candidate.startsWith(`${shareRoot}${path.sep}`) ||
            candidate === realShareRoot ||
            candidate.startsWith(`${realShareRoot}${path.sep}`);

          const { handler, dispose } = HttpRouter.toWebHandler(
            layerAssetRoute.pipe(Layer.provideMerge(Layer.succeedContext(shared))),
            { disableLogger: true },
          );
          yield* Effect.addFinalizer(() => Effect.promise(dispose));

          networkSpy.mockImplementation(isMockShare);
          try {
            // 1. User-chosen network workspace root: PDF, HTML preview, and project favicon all serve 200.
            const sharePdf = yield* issueAssetUrl({
              resource: {
                _tag: "workspace-file",
                threadId: ThreadId.make("thread-share"),
                path: "report.pdf",
              },
              workspaceRoot: shareRoot,
            }).pipe(Effect.provide(shared));
            const shareHtml = yield* issueAssetUrl({
              resource: {
                _tag: "workspace-file",
                threadId: ThreadId.make("thread-share"),
                path: "page.html",
              },
              workspaceRoot: shareRoot,
            }).pipe(Effect.provide(shared));
            const shareFavicon = yield* issueAssetUrl({
              resource: {
                _tag: "project-favicon",
                cwd: shareRoot,
              },
            }).pipe(Effect.provide(shared));
            expect(decodeClaimKind(shareFavicon.relativeUrl)).toBe("project-favicon");

            const pdfResp = yield* Effect.promise(() =>
              handler(new Request(`http://localhost${sharePdf.relativeUrl}`)),
            );
            expect(pdfResp.status).toBe(200);
            expect(yield* Effect.promise(() => pdfResp.text())).toBe(PDF_BYTES);

            const htmlResp = yield* Effect.promise(() =>
              handler(new Request(`http://localhost${shareHtml.relativeUrl}`)),
            );
            expect(htmlResp.status).toBe(200);
            expect(yield* Effect.promise(() => htmlResp.text())).toContain("network-share-html");

            const favResp = yield* Effect.promise(() =>
              handler(new Request(`http://localhost${shareFavicon.relativeUrl}`)),
            );
            expect(favResp.status).toBe(200);
            expect(yield* Effect.promise(() => favResp.text())).toBe(FAVICON_BYTES);

            // 2. Link inside a local workspace pointing to a network share stays refused at mint and serve.
            const mintErr = yield* issueAssetUrl({
              resource: {
                _tag: "workspace-file",
                threadId: ThreadId.make("thread-local"),
                path: "link.png",
              },
              workspaceRoot: localWs,
            }).pipe(Effect.provide(shared), Effect.flip);
            expect(mintErr._tag).toBe("AssetWorkspaceAssetNotFoundError");

            const localPdf = yield* issueAssetUrl({
              resource: {
                _tag: "workspace-file",
                threadId: ThreadId.make("thread-local"),
                path: "local.pdf",
              },
              workspaceRoot: localWs,
            }).pipe(Effect.provide(shared));
            yield* fs.remove(path.join(localWs, "local.pdf"));
            yield* fs.symlink(path.join(shareRoot, "report.pdf"), path.join(localWs, "local.pdf"));
            const swappedResp = yield* Effect.promise(() =>
              handler(new Request(`http://localhost${localPdf.relativeUrl}`)),
            );
            expect(swappedResp.status).toBe(404);
            expect(yield* Effect.promise(() => swappedResp.text())).not.toContain(
              "network-share-pdf",
            );
          } finally {
            networkSpy.mockImplementation(actualIsNetworkPath);
          }
        }),
      ).pipe(Effect.provide(layerTest)),
  );

  it.effect(
    "serves every response type on the bound asset route (full, HEAD, conditional 304, download disposition, preview HTML with t3-fullscreen, and project favicon)",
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
          const base = yield* fs.makeTempDirectoryScoped({ prefix: "avalon-asset-responses-" });
          const workspace = path.join(base, "workspace");
          yield* fs.makeDirectory(workspace, { recursive: true });

          const PDF = "%PDF-1.7\nbound-full-pdf\n";
          const SMALL_HTML = "<html><body>bound-small-html</body></html>";
          const BIG_HTML = `<html><body>${"x".repeat(MCP_APP_MAX_HTML_BYTES + 140 * 1024)}</body></html>`;
          const CSS = "body { color: teal; }";
          const DOWNLOAD = "bound-download-bytes";
          const FAVICON = "bound-favicon-png";
          yield* fs.writeFileString(path.join(workspace, "doc.pdf"), PDF);
          yield* fs.writeFileString(path.join(workspace, "page.html"), SMALL_HTML);
          yield* fs.writeFileString(path.join(workspace, "big.html"), BIG_HTML);
          yield* fs.writeFileString(path.join(workspace, "style.css"), CSS);
          yield* fs.writeFileString(path.join(workspace, "export.txt"), DOWNLOAD);
          yield* fs.writeFileString(path.join(workspace, "favicon.png"), FAVICON);

          const { handler, dispose } = HttpRouter.toWebHandler(
            layerAssetRoute.pipe(Layer.provideMerge(Layer.succeedContext(shared))),
            { disableLogger: true },
          );
          yield* Effect.addFinalizer(() => Effect.promise(dispose));

          const pdfIssued = yield* issueAssetUrl({
            resource: {
              _tag: "workspace-file",
              threadId: ThreadId.make("thread-resp"),
              path: "doc.pdf",
            },
            workspaceRoot: workspace,
          }).pipe(Effect.provide(shared));
          const htmlIssued = yield* issueAssetUrl({
            resource: {
              _tag: "workspace-file",
              threadId: ThreadId.make("thread-resp"),
              path: "page.html",
            },
            workspaceRoot: workspace,
          }).pipe(Effect.provide(shared));
          const bigHtmlIssued = yield* issueAssetUrl({
            resource: {
              _tag: "workspace-file",
              threadId: ThreadId.make("thread-resp"),
              path: "big.html",
            },
            workspaceRoot: workspace,
          }).pipe(Effect.provide(shared));
          const downloadIssued = yield* issueAssetUrl({
            resource: {
              _tag: "draft-workspace-file",
              cwd: workspace,
              path: "export.txt",
              disposition: "attachment",
            },
            workspaceRoot: workspace,
          }).pipe(Effect.provide(shared));
          const faviconIssued = yield* issueAssetUrl({
            resource: {
              _tag: "project-favicon",
              cwd: workspace,
            },
          }).pipe(Effect.provide(shared));
          expect(decodeClaimKind(faviconIssued.relativeUrl)).toBe("project-favicon");

          // 1. Full GET + HEAD + conditional 304 on workspace-file-exact PDF.
          const pdfGet = yield* Effect.promise(() =>
            handler(new Request(`http://localhost${pdfIssued.relativeUrl}`)),
          );
          expect(pdfGet.status).toBe(200);
          expect(yield* Effect.promise(() => pdfGet.text())).toBe(PDF);
          const pdfEtag = pdfGet.headers.get("etag");
          expect(pdfEtag).toBeTruthy();

          const pdfHead = yield* Effect.promise(() =>
            handler(new Request(`http://localhost${pdfIssued.relativeUrl}`, { method: "HEAD" })),
          );
          expect(pdfHead.status).toBe(200);
          expect(pdfHead.headers.get("content-length")).toBe(String(PDF.length));
          expect((yield* Effect.promise(() => pdfHead.arrayBuffer())).byteLength).toBe(0);

          const pdf304 = yield* Effect.promise(() =>
            handler(
              new Request(`http://localhost${pdfIssued.relativeUrl}`, {
                headers: { "if-none-match": pdfEtag! },
              }),
            ),
          );
          expect(pdf304.status).toBe(304);

          // 2. Preview HTML (small hashed + 304 + HEAD) and sibling CSS (hashed + 304).
          const htmlGet = yield* Effect.promise(() =>
            handler(new Request(`http://localhost${htmlIssued.relativeUrl}`)),
          );
          expect(htmlGet.status).toBe(200);
          expect(htmlGet.headers.get("cache-control")).toBe("private, no-cache");
          const htmlText = yield* Effect.promise(() => htmlGet.text());
          expect(htmlText).toContain("bound-small-html");
          expect(htmlText).toContain("<script>");
          const htmlEtag = htmlGet.headers.get("etag");
          expect(htmlEtag).toBeTruthy();

          const html304 = yield* Effect.promise(() =>
            handler(
              new Request(`http://localhost${htmlIssued.relativeUrl}`, {
                headers: { "if-none-match": htmlEtag! },
              }),
            ),
          );
          expect(html304.status).toBe(304);

          const htmlHead = yield* Effect.promise(() =>
            handler(new Request(`http://localhost${htmlIssued.relativeUrl}`, { method: "HEAD" })),
          );
          expect(htmlHead.status).toBe(200);
          expect((yield* Effect.promise(() => htmlHead.arrayBuffer())).byteLength).toBe(0);

          const cssUrl = `${htmlIssued.relativeUrl.slice(0, htmlIssued.relativeUrl.lastIndexOf("/"))}/style.css`;
          const cssGet = yield* Effect.promise(() =>
            handler(new Request(`http://localhost${cssUrl}`)),
          );
          expect(cssGet.status).toBe(200);
          expect(yield* Effect.promise(() => cssGet.text())).toBe(CSS);
          const css304 = yield* Effect.promise(() =>
            handler(
              new Request(`http://localhost${cssUrl}`, {
                headers: { "if-none-match": cssGet.headers.get("etag")! },
              }),
            ),
          );
          expect(css304.status).toBe(304);

          // 3. Oversized preview HTML with ?t3-fullscreen=1 uses HTML_RENDER_FULLSCREEN_PARAM on bound stream.
          const bigHtmlGet = yield* Effect.promise(() =>
            handler(
              new Request(
                `http://localhost${bigHtmlIssued.relativeUrl}?${HTML_RENDER_FULLSCREEN_PARAM}=1`,
              ),
            ),
          );
          expect(bigHtmlGet.status).toBe(200);
          const bigHtmlText = yield* Effect.promise(() => bigHtmlGet.text());
          expect(bigHtmlText).toContain("Escape");

          // 4. Download disposition (Content-Disposition: attachment).
          const downloadGet = yield* Effect.promise(() =>
            handler(new Request(`http://localhost${downloadIssued.relativeUrl}`)),
          );
          expect(downloadGet.status).toBe(200);
          expect(downloadGet.headers.get("content-disposition")).toContain("attachment");
          expect(yield* Effect.promise(() => downloadGet.text())).toBe(DOWNLOAD);

          // 5. Project favicon GET + conditional 304.
          const favGet = yield* Effect.promise(() =>
            handler(new Request(`http://localhost${faviconIssued.relativeUrl}`)),
          );
          expect(favGet.status).toBe(200);
          expect(yield* Effect.promise(() => favGet.text())).toBe(FAVICON);
          const fav304 = yield* Effect.promise(() =>
            handler(
              new Request(`http://localhost${faviconIssued.relativeUrl}`, {
                headers: { "if-none-match": favGet.headers.get("etag")! },
              }),
            ),
          );
          expect(fav304.status).toBe(304);
        }),
      ).pipe(Effect.provide(layerTest)),
  );

  it.effect.skipIf(!symlinksSupported)(
    "never serves an outside file when the workspace folder is swapped out and back around each check of a download",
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
          const config = yield* ServerConfig.ServerConfig.pipe(Effect.provide(shared));
          const base = yield* fs.makeTempDirectoryScoped({ prefix: "avalon-asset-aba-" });
          const workspace = path.join(config.worktreesDir, "aba-workspace");
          const workspaceAlt = path.join(config.worktreesDir, "aba-workspace-orig");
          const outsideHome = path.join(base, "outside-home");
          yield* fs.makeDirectory(workspace, { recursive: true });
          yield* fs.makeDirectory(outsideHome, { recursive: true });
          yield* fs.writeFileString(path.join(workspace, "notes.txt"), "safe-inside-notes");
          yield* fs.writeFileString(path.join(outsideHome, "notes.txt"), "CANARY-OUTSIDE-NOTES");
          const target = path.join(yield* fs.realPath(workspace), "notes.txt");

          const { handler, dispose } = HttpRouter.toWebHandler(
            layerAssetRoute.pipe(Layer.provideMerge(Layer.succeedContext(shared))),
            { disableLogger: true },
          );
          yield* Effect.addFinalizer(() => Effect.promise(dispose));

          let isLink = false;
          const toLink = () => {
            if (isLink) return;
            NodeFS.renameSync(workspace, workspaceAlt);
            NodeFS.symlinkSync(outsideHome, workspace);
            isLink = true;
          };
          const toReal = () => {
            if (!isLink) return;
            NodeFS.unlinkSync(workspace);
            NodeFS.renameSync(workspaceAlt, workspace);
            isLink = false;
          };
          // The folder is a link to outside while the file is looked up or opened by its path,
          // and real again whenever its real path is resolved: an A-B-A swap around each check.
          let pathChecks = 0;
          let descriptorOpens = 0;
          let realpathSeen = false;
          const byMediaFilePath = (target: unknown, expected: string) =>
            String(target) === expected && (new Error().stack ?? "").includes("MediaFile.ts");

          const lstatSpy = vi.mocked(NodeFSP.lstat);
          const realpathSpy = vi.mocked(NodeFS.realpath);
          const actualLstat = lstatSpy.getMockImplementation()!;
          const actualRealpath = realpathSpy.getMockImplementation()!;
          lstatSpy.mockImplementation((async (lstatTarget: NodeFS.PathLike, options?: never) => {
            if (!byMediaFilePath(lstatTarget, target)) return actualLstat(lstatTarget, options);
            pathChecks += 1;
            const restoreAfter = realpathSeen;
            realpathSeen = false;
            toLink();
            try {
              return await actualLstat(lstatTarget, options);
            } finally {
              if (restoreAfter) toReal();
            }
          }) as typeof NodeFSP.lstat);
          yield* Effect.promise(() =>
            aroundChildOpen("notes.txt", async (open) => {
              descriptorOpens += 1;
              toLink();
              try {
                return await open();
              } finally {
                toReal();
              }
            }),
          );
          realpathSpy.mockImplementation(((realTarget: NodeFS.PathLike, ...rest: Array<never>) => {
            if (byMediaFilePath(realTarget, target)) {
              toReal();
              realpathSeen = true;
            }
            return (actualRealpath as (...args: Array<unknown>) => void)(realTarget, ...rest);
          }) as unknown as typeof NodeFS.realpath);

          const served: Array<string> = [];
          let minted = 0;
          try {
            for (let attempt = 0; attempt < 4; attempt += 1) {
              const issued = yield* issueAssetUrl({
                resource: {
                  _tag: "draft-workspace-file",
                  cwd: workspace,
                  path: "notes.txt",
                  disposition: "attachment",
                },
                workspaceRoot: workspace,
              }).pipe(Effect.provide(shared), Effect.option);
              toReal();
              realpathSeen = false;
              if (issued._tag === "None") continue;
              minted += 1;
              const response = yield* Effect.promise(() =>
                handler(new Request(`http://localhost${issued.value.relativeUrl}`)),
              );
              toReal();
              realpathSeen = false;
              if (response.status === 200)
                served.push(yield* Effect.promise(() => response.text()));
            }
          } finally {
            lstatSpy.mockImplementation(actualLstat);
            useDescriptorBackend(undefined);
            realpathSpy.mockImplementation(actualRealpath);
            toReal();
          }

          expect(pathChecks + descriptorOpens).toBeGreaterThan(0);
          expect(served.filter((text) => text.includes("CANARY"))).toEqual([]);
          expect(minted).toBeGreaterThan(0);
          expect(served).toContain("safe-inside-notes");
        }),
      ).pipe(Effect.provide(layerTest)),
  );
});
