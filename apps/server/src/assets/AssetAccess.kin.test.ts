// @effect-diagnostics nodeBuiltinImport:off -- tests inject swaps at the native open boundary.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeFSP from "node:fs/promises";
import { ThreadId } from "@t3tools/contracts";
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
import * as AssetSigner from "./AssetSigner.ts";
import * as NativeAppIconResolver from "./NativeAppIconResolver.ts";
import * as WorkspacePreviewRevisions from "./WorkspacePreviewRevisions.ts";

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof NodeFSP>();
  return { ...actual, open: vi.fn(actual.open), realpath: vi.fn(actual.realpath) };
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
});
