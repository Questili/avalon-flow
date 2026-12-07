import { expect, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { createCanvas } from "@napi-rs/canvas";
import { AuthKinChatScope, AuthSessionId, KinOrgId, KinPersonId } from "@t3tools/contracts";
import { readImageDimensions } from "@t3tools/shared/imageDimensions";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { HttpClient, HttpRouter } from "effect/http";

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
import { KinServer, type Services as KinServices } from "../KinServer.ts";
import * as AttachmentStore from "./KinAttachmentStore.ts";
import { KinChatService } from "./KinChatServiceKey.ts";
import { KinIdentity } from "./KinIdentity.ts";

it.live("serves and removes a cached tile under the original attachment's access check", () =>
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const fs = yield* FileSystem.FileSystem;
    const store = yield* AttachmentStore.KinAttachmentStore.pipe(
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
    const orgId = KinOrgId.make("org");
    let mayRead = true;
    const kin = yield* Layer.build(
      Layer.mergeAll(
        Layer.mock(KinIdentity)({
          owner: { _tag: "person", orgId, personId: KinPersonId.make("owner") },
          isAgentThread: () => false,
          isLeadThread: () => false,
          resolve: (session) =>
            Effect.succeed([
              { _tag: "person", orgId, personId: KinPersonId.make(session.sessionId) },
            ]),
        }),
        Layer.mock(KinChatService)({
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
            Layer.succeed(KinServer)({
              taskCardUpdater: Layer.empty,
              services: Option.some(kin as unknown as Context.Context<KinServices>),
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
                  scopes: [AuthKinChatScope],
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
            Layer.succeed(SourceControlDrivers)([]),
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
    const query = "?kinTile=256";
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
    yield* store.remove([picture]);
    expect(yield* fs.exists(savedPath)).toBe(false);
    expect((yield* client.get(url + query)).status).toBe(404);
  }).pipe(
    Effect.provide(
      ServerConfig.layerTest(process.cwd(), { prefix: "kin-attachment-tile-" }).pipe(
        Layer.provideMerge(NodeServices.layer),
      ),
    ),
  ),
);
