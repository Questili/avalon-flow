// oxlint-disable effecttsgo/node-builtin-import -- append to a fixture's tracked restore copy, and drive the route as a raw client.
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";
import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe } from "@effect/vitest";
import { AuthStandardClientScopes } from "@t3tools/contracts/auth";
import { AuthAvalonChatScope, AuthAvalonTasksScope } from "@t3tools/contracts/avalonAuth";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AVALON_FILES_ROUTE } from "@t3tools/contracts/avalonFiles";
import { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import { createCanvas } from "@napi-rs/canvas";
import { readImageDimensions } from "@t3tools/shared/imageDimensions";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import * as EnvironmentAuth from "../../auth/EnvironmentAuth.ts";
import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import * as ServerConfig from "../../config.ts";
import { AvalonIdentity, type PersonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonServer, type Services as AvalonServices } from "../AvalonServer.ts";
import { aroundChildOpen, useDescriptorBackend } from "../openBeneath.ts";
import { AvalonFiles } from "./AvalonFiles.ts";
import { filesTest, itemOf, meera, orgId, owner, rhea, setup } from "./files.testkit.ts";
import {
  downloadFile,
  downloadFileTile,
  fileForRequester,
  fileHeaders,
  layer as filesRoute,
} from "./http.ts";

const test = filesTest();

const session = (scopes: AuthenticatedSession["scopes"]): AuthenticatedSession => ({
  sessionId: AuthSessionId.make("requester"),
  subject: "requester",
  method: "browser-session-cookie",
  scopes,
});
const as = (personId: typeof rhea): ReadonlyArray<PersonIdentity> => [
  { _tag: "person", orgId, personId },
];

describe("Files bytes", () => {
  test("go to the requester's own session, as that person stands now, and nobody else", () =>
    Effect.gen(function* () {
      const { files, roleOf, upload } = yield* setup;
      const company = yield* roleOf("company");
      const invoices = yield* roleOf("money.invoices");
      const brief = yield* upload(owner, company, "Brief.txt", "brief");
      const invoice = yield* upload(owner, invoices, "INV-7.txt", "120");
      const chat = session([AuthAvalonChatScope]);
      const got = (person: typeof rhea, id: string, who = chat) =>
        fileForRequester(files, who, as(person), orgId, id).pipe(Effect.map((file) => file?.name));
      assert.deepStrictEqual(
        [
          yield* got(meera, brief.id),
          yield* got(meera, invoice.id),
          yield* got(rhea, invoice.id),
          // A coding agent's key holds no chat grant.
          yield* got(rhea, invoice.id, session([AuthAvalonTasksScope])),
          // A session with no person in the company.
          yield* fileForRequester(files, chat, [], orgId, brief.id),
          yield* fileForRequester(files, chat, as(rhea), AvalonOrgId.make("elsewhere"), brief.id),
        ],
        ["Brief.txt", undefined, "INV-7.txt", undefined, undefined, undefined],
      );
      // Checked at every fetch: once in Trash, or out of her reach, it no longer comes.
      itemOf(yield* files.label(orgId, owner, brief.id, "owners"));
      assert.strictEqual(
        yield* got(rhea, brief.id, session(AuthStandardClientScopes)),
        "Brief.txt",
      );
      assert.isUndefined(yield* got(meera, brief.id));
      itemOf(yield* files.trash(orgId, owner, [brief.id]));
      assert.isUndefined(yield* got(rhea, brief.id));
    }));

  test("always go as a passive download, whatever the file claims to be", () =>
    Effect.sync(() => {
      const headers = fileHeaders("Page.html");
      assert.strictEqual(headers["content-type"], "application/octet-stream");
      assert.match(headers["content-disposition"], /^attachment; filename="Page\.html"/);
      assert.strictEqual(headers["x-content-type-options"], "nosniff");
      assert.match(headers["content-security-policy"], /sandbox/);
      assert.strictEqual(headers["cache-control"], "private, no-store");
    }));

  test("serves the authorized stored copy as bounded passive bytes, even for HTML and SVG", () =>
    Effect.gen(function* () {
      const { files, roleOf, upload, stateDir } = yield* setup;
      const company = yield* roleOf("company");
      for (const [name, body] of [
        ["Example.html", "<p>Invented example</p>"],
        ["Sample.svg", '<svg xmlns="http://www.w3.org/2000/svg"><title>Sample</title></svg>'],
      ] as const) {
        const item = yield* upload(owner, company, name, body);
        const file = yield* fileForRequester(
          files,
          session([AuthAvalonChatScope]),
          as(meera),
          orgId,
          item.id,
        );
        if (file === undefined || !("path" in file))
          return yield* Effect.die("The test reader must be able to open the file.");
        const filePath = file.path;
        const receive = downloadFile(file).pipe(
          Effect.map(HttpServerResponse.toWeb),
          Effect.provide(Layer.mergeAll(NodeHttpPlatform.layer, NodeServices.layer)),
        );
        const response = yield* receive;
        assert.strictEqual(response.headers.get("content-type"), "application/octet-stream");
        assert.strictEqual(response.headers.get("x-content-type-options"), "nosniff");
        assert.strictEqual(
          response.headers.get("content-security-policy"),
          "sandbox; default-src 'none'",
        );
        assert.strictEqual(
          response.headers.get("content-disposition")?.split(";")[0],
          "attachment",
        );
        assert.strictEqual(response.headers.get("content-length"), String(body.length));
        assert.strictEqual(yield* Effect.promise(() => response.text()), body);

        yield* Effect.promise(() => NodeFS.promises.appendFile(filePath, "\nextra"));
        const changed = yield* receive;
        assert.strictEqual(changed.status, 404);
        assert.strictEqual(yield* Effect.promise(() => changed.text()), "");
        // The stored copy swapped for a link to a file outside the store: never served.
        const outside = NodePath.join(stateDir, `outside-${name}`);
        yield* Effect.promise(async () => {
          await NodeFS.promises.writeFile(outside, body);
          await NodeFS.promises.rm(filePath);
          await NodeFS.promises.symlink(outside, filePath);
        });
        assert.strictEqual((yield* receive).status, 404);
      }
    }));
  test("a picture's row tile is small, passive, and none for what can't be cut", () =>
    Effect.gen(function* () {
      const paper = createCanvas(900, 600);
      const brush = paper.getContext("2d");
      // Noise, so the original is far past the size sent as it is.
      const noise = brush.createImageData(900, 600);
      let seed = 1;
      for (let at = 0; at < noise.data.length; at += 1)
        noise.data[at] = (seed = (seed * 48_271) % 2_147_483_647) % 256;
      brush.putImageData(noise, 0, 0);
      const picture = new Uint8Array(paper.toBuffer("image/png"));
      const { stateDir } = yield* setup;
      const stored = (name: string, bytes: Uint8Array) => {
        const path = NodePath.join(stateDir, name);
        NodeFS.writeFileSync(path, bytes);
        return { name, path, root: stateDir, bytes: bytes.byteLength };
      };
      const tileOf = (file: ReturnType<typeof stored>) =>
        downloadFileTile(file).pipe(
          Effect.map(HttpServerResponse.toWeb),
          Effect.provide(Layer.mergeAll(NodeHttpPlatform.layer, NodeServices.layer)),
        );
      const tile = yield* tileOf(stored("Bill.png", picture));
      assert.strictEqual(tile.status, 200);
      assert.strictEqual(tile.headers.get("content-type"), "application/octet-stream");
      assert.strictEqual(tile.headers.get("cache-control"), "private, no-store");
      const drawn = new Uint8Array(yield* Effect.promise(() => tile.arrayBuffer()));
      const size = readImageDimensions(drawn);
      assert.strictEqual(Math.max(size?.width ?? 0, size?.height ?? 0), 256);
      assert.isBelow(drawn.byteLength, picture.byteLength);
      const refused = yield* tileOf(stored("Ledger.bin", new Uint8Array(300_000)));
      assert.strictEqual(refused.status, 404);
    }));
  test("a small file is its own row tile only when it is a picture of a size a list can draw", () =>
    Effect.gen(function* () {
      const { stateDir } = yield* setup;
      const drawn = (width: number, height: number) =>
        new Uint8Array(createCanvas(width, height).toBuffer("image/png"));
      const text = (words: string) => new TextEncoder().encode(words);
      const tileOf = (name: string, bytes: Uint8Array) => {
        assert.isAtMost(bytes.byteLength, 128 * 1024);
        const path = NodePath.join(stateDir, name);
        NodeFS.writeFileSync(path, bytes);
        return downloadFileTile({ name, path, root: stateDir, bytes: bytes.byteLength }).pipe(
          Effect.map(HttpServerResponse.toWeb),
          Effect.provide(Layer.mergeAll(NodeHttpPlatform.layer, NodeServices.layer)),
        );
      };
      const small = drawn(40, 30);
      const own = yield* tileOf("Small.png", small);
      assert.deepStrictEqual(new Uint8Array(yield* Effect.promise(() => own.arrayBuffer())), small);
      // Few bytes, many pixels: cut down for the row, or left out past what is ever opened.
      const wide = yield* tileOf("Wide.png", drawn(3000, 1000));
      const cut = readImageDimensions(
        new Uint8Array(yield* Effect.promise(() => wide.arrayBuffer())),
      );
      assert.strictEqual(cut?.width, 256);
      const refused = {
        "Huge.png": drawn(5000, 4000),
        "Mark.svg": text('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'),
        "Named.png": text('<svg xmlns="http://www.w3.org/2000/svg"/>'),
        "Notes.png": text("not a picture"),
        "Cut short.png": small.slice(0, 12),
      };
      for (const [name, bytes] of Object.entries(refused))
        assert.strictEqual((yield* tileOf(name, bytes)).status, 404, name);
    }));

  test("techlead 3: through the route, a download's descriptor closes however the request ends", () =>
    Effect.gen(function* () {
      const { files, roleOf, upload, stateDir, sql } = yield* setup;
      const company = yield* roleOf("company");
      // Far more than one read, and more than the sockets hold, so a client leaves mid-body.
      const body = "Invented ledger line.\n".repeat(200_000);
      const item = yield* upload(owner, company, "Ledger.txt", body);
      const stored = yield* fileForRequester(
        files,
        session([AuthAvalonChatScope]),
        as(meera),
        orgId,
        item.id,
      );
      if (stored === undefined || !("path" in stored))
        return yield* Effect.die("The test reader must be able to open the file.");
      const storedPath = stored.path;
      const services = yield* Layer.build(
        HttpRouter.serve(filesRoute, { disableListenLog: true, disableLogger: true }).pipe(
          Layer.provideMerge(
            Layer.mergeAll(
              Layer.mock(EnvironmentAuth.EnvironmentAuth)({
                authenticateWebSocketUpgrade: () => Effect.succeed(session([AuthAvalonChatScope])),
              }),
              Layer.succeed(AvalonServer)({
                taskCardUpdater: Layer.empty,
                services: Option.some(
                  Context.make(AvalonIdentity, {
                    resolve: () => Effect.succeed(as(meera)),
                  } as unknown as AvalonIdentity["Service"]).pipe(
                    Context.add(AvalonFiles, files),
                    Context.add(SqlClient.SqlClient, sql),
                  ) as unknown as Context.Context<AvalonServices>,
                ),
                subscribeForViewer: Option.none(),
              }),
              Layer.succeed(ServerConfig.ServerConfig)({
                attachmentsDir: NodePath.join(stateDir, "attachments"),
              } as unknown as ServerConfig.ServerConfig["Service"]),
            ),
          ),
          Layer.provideMerge(NodeHttpServer.layerTest),
        ),
      );
      const url = new URL(
        `${AVALON_FILES_ROUTE}/${orgId}/${item.id}`,
        HttpServer.formatAddress(Context.get(services, HttpServer.HttpServer).address),
      );
      let ino = NodeFS.statSync(storedPath, { bigint: true }).ino;
      // Descriptors on the stored copy itself; sockets and the rest of the process don't count.
      const openOnCopy = () =>
        NodeFS.readdirSync("/dev/fd").filter((fd) => {
          try {
            return NodeFS.fstatSync(Number(fd), { bigint: true }).ino === ino;
          } catch {
            return false;
          }
        }).length;
      // Told when the download's own handle on the stored copy has closed: the milestone each
      // case waits for. Through the descriptor backend's test hook, else Node's own handles.
      let closed: () => void = () => {};
      const watched = <H extends { close: () => Promise<void> }>(handle: H) => {
        const close = handle.close.bind(handle);
        handle.close = () => close().then(() => closed());
        return handle;
      };
      const hooked = yield* Effect.acquireRelease(
        Effect.promise(() =>
          aroundChildOpen(NodePath.basename(storedPath), (open) => open().then(watched)),
        ),
        () => Effect.sync(() => useDescriptorBackend(undefined)),
      );
      if (!hooked) {
        const probe = yield* Effect.promise(() => NodeFS.promises.open(storedPath));
        const handles = Object.getPrototypeOf(probe) as { close: () => Promise<void> };
        yield* Effect.promise(() => probe.close());
        const close = handles.close;
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            handles.close = function (this: NodeFS.promises.FileHandle) {
              let copy = false;
              try {
                copy = NodeFS.fstatSync(this.fd, { bigint: true }).ino === ino;
              } catch {}
              return close.call(this).then(() => (copy ? closed() : undefined));
            };
          }),
          () => Effect.sync(() => void (handles.close = close)),
        );
      }
      type Ask = (request: NodeHttp.ClientRequest, response: NodeHttp.IncomingMessage) => void;
      const ask = (method: "GET" | "HEAD", onResponse: Ask) =>
        Effect.promise(
          () =>
            new Promise<{ readonly status: number; readonly length: string }>((resolve) => {
              // Both ends done: the server's descriptor closed, and this client's request.
              const done = new Promise<void>((settle) => (closed = settle));
              const request = NodeHttp.request(url, { method, agent: false }, (response) => {
                onResponse(request, response);
                const ended = new Promise<void>((settle) => request.once("close", settle));
                void Promise.all([done, ended]).then(() =>
                  resolve({
                    status: response.statusCode ?? 0,
                    length: String(response.headers["content-length"]),
                  }),
                );
              });
              request.on("error", () => {});
              request.end();
            }),
        );
      assert.strictEqual(openOnCopy(), 0);

      // Every byte, from the descriptor checked before another file was put at its path.
      let received = "";
      const whole = yield* ask("GET", (_request, response) => {
        NodeFS.writeFileSync(NodePath.join(stateDir, "swap.txt"), "x".repeat(body.length));
        NodeFS.renameSync(NodePath.join(stateDir, "swap.txt"), storedPath);
        response.setEncoding("utf8");
        response.on("data", (text: string) => void (received += text));
      });
      assert.deepStrictEqual(whole, { status: 200, length: String(body.length) });
      assert.strictEqual(received.length, body.length);
      assert.isTrue(received === body, "the checked file's bytes, not the swapped ones");
      assert.strictEqual(openOnCopy(), 0);

      // The rest are the swapped file now, served as the stored copy until its size disagrees.
      const swapped = yield* fileForRequester(
        files,
        session([AuthAvalonChatScope]),
        as(meera),
        orgId,
        item.id,
      );
      assert.isDefined(swapped);
      ino = NodeFS.statSync(storedPath, { bigint: true }).ino;
      // A HEAD: headers only, and the descriptor still closes.
      const head = yield* ask("HEAD", (_request, response) => response.resume());
      assert.deepStrictEqual(head, { status: 200, length: String(body.length) });
      assert.strictEqual(openOnCopy(), 0);
      // A client gone before reading any of the body.
      yield* ask("GET", (request) => request.destroy());
      assert.strictEqual(openOnCopy(), 0);
      // A client gone after the first piece of the body.
      yield* ask("GET", (request, response) => response.once("data", () => request.destroy()));
      assert.strictEqual(openOnCopy(), 0);
    }));
  test("a file over 100 MB keeps its copy and downloads, streamed from it", () =>
    Effect.gen(function* () {
      const { files, roleOf, stateDir } = yield* setup;
      const company = yield* roleOf("company");
      const size = 100 * 1024 * 1024 + 1;
      const pending = NodePath.join(stateDir, "pending", "pending-archive");
      NodeFS.writeFileSync(pending, "");
      NodeFS.truncateSync(pending, size);
      const uploaded = yield* files.upload(
        orgId,
        owner,
        company,
        [
          {
            type: "file",
            id: "pending-archive",
            name: "Archive.txt",
            mimeType: "text/plain",
            sizeBytes: size,
          },
        ],
        "session:test",
      );
      const item = itemOf(uploaded);
      const file = yield* fileForRequester(
        files,
        session([AuthAvalonChatScope]),
        as(meera),
        orgId,
        item.id,
      );
      if (file === undefined || !("path" in file))
        return yield* Effect.die("A file this size must still download.");
      assert.strictEqual(file.bytes, size);
      const response = yield* downloadFile(file).pipe(
        Effect.provide(Layer.mergeAll(NodeHttpPlatform.layer, NodeServices.layer)),
      );
      assert.strictEqual(response.body._tag, "Stream");
      const web = HttpServerResponse.toWeb(response);
      assert.strictEqual(web.headers.get("content-length"), String(size));
      // The first piece is enough: the rest streams the same way.
      const reader = web.body!.getReader();
      const first = yield* Effect.promise(() => reader.read());
      assert.isAbove(first.value?.byteLength ?? 0, 0);
      yield* Effect.promise(() => reader.cancel());
    }));
});
