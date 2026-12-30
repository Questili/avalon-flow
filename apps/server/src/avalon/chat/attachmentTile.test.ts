import { expect, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { createCanvas } from "@napi-rs/canvas";
import { AuthAvalonChatScope } from "@t3tools/contracts/avalonAuth";
import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import {
  IMAGE_DIMENSIONS_HEADER_BYTES,
  readImageDimensions,
} from "@t3tools/shared/imageDimensions";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpRouter from "effect/http/HttpRouter";

import { ASSET_ROUTE_PREFIX, encodeAssetClaims } from "../../assets/AssetAccess.ts";
import * as AssetSigner from "../../assets/AssetSigner.ts";
import * as NativeAppIconResolver from "../../assets/NativeAppIconResolver.ts";
import * as WorkspacePreviewRevisions from "../../assets/WorkspacePreviewRevisions.ts";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as SessionStore from "../../auth/SessionStore.ts";
import { base64UrlEncode } from "../../auth/utils.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerHttp from "../../http.ts";
import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import * as ProjectFaviconResolver from "../../project/ProjectFaviconResolver.ts";
import * as RepositoryIdentityResolver from "../../project/RepositoryIdentityResolver.ts";
import * as DocumentText from "../../provider/DocumentText.ts";
import { SourceControlDrivers } from "../../sourceControl/builtInDrivers.ts";
import * as WorkspacePaths from "../../workspace/WorkspacePaths.ts";
import { AvalonServer, type Services as AvalonServices } from "../AvalonServer.ts";
import { attachmentTile, attachmentTileRefusalPath } from "./attachmentTile.ts";
import * as AttachmentStore from "./AvalonAttachmentStore.ts";
import { AvalonChatService } from "./AvalonChatServiceKey.ts";
import { AvalonIdentity } from "./AvalonIdentity.ts";

it.live(
  "reads only the header of an ineligible image and does expensive work once per damaged original",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "avalon-tile-refusals-" });
      // Valid frame dimensions, but no image scan for the raster worker to decode.
      const damaged = new Uint8Array(IMAGE_DIMENSIONS_HEADER_BYTES + 10);
      damaged.set([0xff, 0xd8, 0xff, 0xc0, 0, 8, 8, 0x03, 0x20, 0x03, 0x20, 0]);
      const source = `${dir}/damaged.jpg`;
      const rejected = `${dir}/unsupported.png`;
      const unsupported = new Uint8Array(damaged.length);
      unsupported.set(new TextEncoder().encode("GIF89a"));
      unsupported.set([0x20, 0x03, 0x20, 0x03], 6);
      yield* fs.writeFile(source, damaged);
      yield* fs.writeFile(rejected, unsupported);

      const reads: number[] = [];
      const observed: typeof fs = {
        ...fs,
        open: (path, options) =>
          fs.open(path, options).pipe(
            Effect.map((file) => {
              const readAlloc = file.readAlloc.bind(file);
              return Object.assign(file, {
                readAlloc: (...args: Parameters<typeof readAlloc>) => {
                  reads.push(args[0]);
                  return readAlloc(...args);
                },
              });
            }),
          ),
      };
      const request = (path: string) =>
        attachmentTile(path).pipe(Effect.provideService(FileSystem.FileSystem, observed));
      expect(yield* request(source)).toBeNull();
      expect(yield* request(source)).toBeNull();
      expect(reads.filter((bytes) => bytes === damaged.length)).toEqual([damaged.length]);
      expect(reads).toEqual([IMAGE_DIMENSIONS_HEADER_BYTES, damaged.length]);
      expect(yield* fs.exists(attachmentTileRefusalPath(source))).toBe(true);

      const changedMtimeSeconds = 1_000;
      yield* fs.utimes(source, changedMtimeSeconds, changedMtimeSeconds);
      expect(yield* request(source)).toBeNull();
      expect(reads.slice(2)).toEqual([IMAGE_DIMENSIONS_HEADER_BYTES, damaged.length]);

      yield* fs.writeFile(source, damaged.subarray(0, -1));
      yield* fs.utimes(source, changedMtimeSeconds, changedMtimeSeconds);
      expect(yield* request(source)).toBeNull();
      expect(reads.slice(4)).toEqual([IMAGE_DIMENSIONS_HEADER_BYTES, damaged.length - 1]);

      expect(yield* request(rejected)).toBeNull();
      expect(reads.slice(6)).toEqual([IMAGE_DIMENSIONS_HEADER_BYTES]);
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.live("serves and removes a cached tile under the original attachment's access check", () =>
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const fs = yield* FileSystem.FileSystem;
    const store = yield* AttachmentStore.AvalonAttachmentStore.pipe(
      Effect.provide(
        AttachmentStore.layer.pipe(Layer.provide(Layer.mock(DocumentText.DocumentText)({}))),
      ),
    );
    const paper = createCanvas(800, 600);
    const brush = paper.getContext("2d");
    brush.fillStyle = "#935abc";
    brush.fillRect(50, 50, 410, 360);
    const png = yield* Effect.promise(() => paper.encode("png"));
    const picture = yield* store.storeImage(png);
    const malformed = yield* store.storeImage(new TextEncoder().encode("damaged image"));
    const huge = Uint8Array.from(png);
    new DataView(huge.buffer).setUint32(16, 90000);
    const oversized = yield* store.storeImage(huge);
    const text = new TextEncoder().encode("ordinary content");
    const otherFile = yield* store.storeFile(text, "txt");

    const member = AuthSessionId.make("chat-reader");
    const stranger = AuthSessionId.make("another-reader");
    const orgId = AvalonOrgId.make("org");
    let mayRead = true;
    const avalon = yield* Layer.build(
      Layer.mergeAll(
        Layer.mock(AvalonIdentity)({
          owner: { _tag: "person", orgId, personId: AvalonPersonId.make("owner") },
          isAgentThread: () => false,
          isLeadThread: () => false,
          resolve: (session) =>
            Effect.succeed([
              { _tag: "person", orgId, personId: AvalonPersonId.make(session.sessionId) },
            ]),
        }),
        Layer.mock(AvalonChatService)({
          attachmentReadable: (people, id) =>
            Effect.succeed(
              mayRead &&
                [picture, malformed, oversized, otherFile].includes(id) &&
                Array.isArray(people) &&
                people.some(({ personId }) => String(personId) === member),
            ),
        }),
      ),
    );
    const server = yield* Layer.build(
      HttpRouter.serve(ServerHttp.layerAssetRoute, {
        disableListenLog: true,
        disableLogger: true,
      }).pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            Layer.succeed(AvalonServer)({
              taskCardUpdater: Layer.empty,
              services: Option.some(avalon as unknown as Context.Context<AvalonServices>),
              subscribeForViewer: Option.none(),
            }),
            Layer.mock(SessionStore.SessionStore)({
              cookieName: "test",
              legacyCookieName: undefined,
              getActive: (sessionId) =>
                Effect.succeedSome({
                  sessionId,
                  subject: "browser",
                  method: "bearer-access-token",
                  scopes: [AuthAvalonChatScope],
                }),
            }),
            AssetSigner.layer.pipe(
              Layer.provideMerge(ServerSecretStore.layer),
              Layer.provide(NodeCrypto.layer),
            ),
            WorkspacePaths.layer,
            WorkspacePreviewRevisions.layer.pipe(Layer.provide(NodeCrypto.layer)),
            Layer.mock(Orchestrator.OrchestratorV2)({}),
            Layer.mock(NativeAppIconResolver.NativeAppIconResolver)({}),
            Layer.mock(ProjectFaviconResolver.ProjectFaviconResolver)({}),
            Layer.mock(RepositoryIdentityResolver.RepositoryIdentityResolver)({}),
            Layer.mock(SourceControlDrivers)({ kinds: [], loaded: () => [] }),
          ),
        ),
        Layer.provideMerge(ServerConfig.layer(config)),
        Layer.provideMerge(NodeHttpServer.layerTest),
      ),
    );
    const signer = Context.get(server, AssetSigner.AssetSigner);
    const client = Context.get(server, HttpClient.HttpClient);
    const signed = Effect.fn("test.signAttachment")(function* (
      id: string,
      reader: AuthSessionId = member,
      download = false,
    ) {
      const payload = base64UrlEncode(
        encodeAssetClaims({
          version: 1,
          kind: "attachment",
          attachmentId: id,
          reader,
          ...(download ? { download } : {}),
          expiresAt: Date.UTC(2100, 0, 1),
        }),
      );
      return `${ASSET_ROUTE_PREFIX}/${payload}.${yield* signer.sign(payload)}/file`;
    });

    const url = yield* signed(picture);
    const query = "?avalonTile=256";
    const response = yield* client.get(url + query);
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.headers["content-type"]).toBe("image/webp");
    const thumbnail = new Uint8Array(yield* response.arrayBuffer);
    expect(readImageDimensions(thumbnail)).toEqual({ width: 256, height: 192 });
    expect(thumbnail.length).toBeLessThan(png.length);
    const [saved] = (yield* fs.readDirectory(config.attachmentsDir)).filter((name) =>
      name.endsWith(".webp"),
    );
    expect(saved).toBeDefined();
    const savedPath = `${config.attachmentsDir}/${saved}`;
    expect(Uint8Array.from(yield* fs.readFile(savedPath))).toEqual(thumbnail);
    expect(new Uint8Array(yield* (yield* client.get(url + query)).arrayBuffer)).toEqual(thumbnail);
    expect(new Uint8Array(yield* (yield* client.get(url)).arrayBuffer)).toEqual(
      Uint8Array.from(png),
    );
    const downloadResponse = yield* client.get((yield* signed(picture, member, true)) + query);
    expect(downloadResponse.headers["content-disposition"]).toMatch(/^attachment/);
    expect(new Uint8Array(yield* downloadResponse.arrayBuffer)).toEqual(Uint8Array.from(png));

    const strangerUrl = yield* signed(picture, stranger);
    expect((yield* client.get(strangerUrl)).status).toBe(404);
    expect((yield* client.get(strangerUrl + query)).status).toBe(404);
    mayRead = false;
    expect((yield* client.get(url)).status).toBe(404);
    expect((yield* client.get(url + query)).status).toBe(404);
    mayRead = true;

    for (const [id, bytes] of [
      [malformed, new TextEncoder().encode("damaged image")],
      [oversized, huge],
      [otherFile, text],
    ] as const) {
      const rejected = yield* client.get((yield* signed(id)) + query);
      expect(rejected.status).toBe(200);
      expect(new Uint8Array(yield* rejected.arrayBuffer)).toEqual(bytes);
    }
    expect(
      (yield* fs.readDirectory(config.attachmentsDir)).filter((name) => name.endsWith(".webp")),
    ).toEqual([saved]);
    const refusals = (yield* fs.readDirectory(config.attachmentsDir)).filter((name) =>
      name.endsWith(".webp.none"),
    );
    expect(refusals).toHaveLength(2);
    yield* store.remove([picture, malformed, oversized]);
    for (const name of refusals)
      expect(yield* fs.exists(`${config.attachmentsDir}/${name}`)).toBe(false);
    expect(yield* fs.exists(savedPath)).toBe(false);
    expect((yield* client.get(url + query)).status).toBe(404);
  }).pipe(
    Effect.provide(
      ServerConfig.layerTest(process.cwd(), { prefix: "avalon-attachment-tile-" }).pipe(
        Layer.provideMerge(Layer.merge(NodeServices.layer, NodeCrypto.layerDigest)),
      ),
    ),
  ),
);
