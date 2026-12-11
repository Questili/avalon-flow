// @effect-diagnostics nodeBuiltinImport:off -- append to a fixture's tracked restore copy, and drive the route as a raw client.
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";
import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe } from "@effect/vitest";
import {
  AuthKinChatScope,
  AuthKinTasksScope,
  AuthSessionId,
  AuthStandardClientScopes,
  KIN_FILES_ROUTE,
  KinOrgId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import { HttpRouter, HttpServer, HttpServerResponse } from "effect/http";

import * as EnvironmentAuth from "../../auth/EnvironmentAuth.ts";
import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import * as ServerConfig from "../../config.ts";
import { KinIdentity, type PersonIdentity } from "../chat/KinIdentity.ts";
import { KinServer, type Services as KinServices } from "../KinServer.ts";
import { aroundChildOpen, useDescriptorBackend } from "../openBeneath.ts";
import { KinFiles } from "./KinFiles.ts";
import { filesTest, itemOf, meera, orgId, owner, rhea, setup } from "./files.testkit.ts";
import { downloadFile, fileForRequester, fileHeaders, layer as filesRoute } from "./http.ts";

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
      const chat = session([AuthKinChatScope]);
      const got = (person: typeof rhea, id: string, who = chat) =>
        fileForRequester(files, who, as(person), orgId, id).pipe(
          Effect.map((file) => (file?._tag === "bytes" ? file.name : file?._tag)),
        );
      assert.deepStrictEqual(
        [
          yield* got(meera, brief.id),
          yield* got(meera, invoice.id),
          yield* got(rhea, invoice.id),
          // A coding agent's key holds no chat grant.
          yield* got(rhea, invoice.id, session([AuthKinTasksScope])),
          // A session with no person in the company.
          yield* fileForRequester(files, chat, [], orgId, brief.id),
          yield* fileForRequester(files, chat, as(rhea), KinOrgId.make("elsewhere"), brief.id),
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

  test("serves the authorized restore copy as bounded passive bytes, even for HTML and SVG", () =>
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
          session([AuthKinChatScope]),
          as(meera),
          orgId,
          item.id,
        );
        if (file?._tag !== "bytes")
          return yield* Effect.die("The test reader must be able to open the file.");
        const attachmentsDir = NodePath.join(stateDir, "attachments");
        const receive = downloadFile(file, attachmentsDir).pipe(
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

        yield* Effect.promise(() => NodeFS.promises.appendFile(file.path, "\nextra"));
        const changed = yield* receive;
        assert.strictEqual(changed.status, 404);
        assert.strictEqual(yield* Effect.promise(() => changed.text()), "");
        // The stored copy swapped for a link to a file outside the store: never served.
        const outside = NodePath.join(stateDir, `outside-${name}`);
        yield* Effect.promise(async () => {
          await NodeFS.promises.writeFile(outside, body);
          await NodeFS.promises.rm(file.path);
          await NodeFS.promises.symlink(outside, file.path);
        });
        assert.strictEqual((yield* receive).status, 404);
      }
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
        session([AuthKinChatScope]),
        as(meera),
        orgId,
        item.id,
      );
      if (stored?._tag !== "bytes")
        return yield* Effect.die("The test reader must be able to open the file.");
      const services = yield* Layer.build(
        HttpRouter.serve(filesRoute, { disableListenLog: true, disableLogger: true }).pipe(
          Layer.provideMerge(
            Layer.mergeAll(
              Layer.mock(EnvironmentAuth.EnvironmentAuth)({
                authenticateWebSocketUpgrade: () => Effect.succeed(session([AuthKinChatScope])),
              }),
              Layer.succeed(KinServer)({
                taskCardUpdater: Layer.empty,
                services: Option.some(
                  Context.make(KinIdentity, {
                    resolve: () => Effect.succeed(as(meera)),
                  } as unknown as KinIdentity["Service"]).pipe(
                    Context.add(KinFiles, files),
                    Context.add(SqlClient.SqlClient, sql),
                  ) as unknown as Context.Context<KinServices>,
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
        `${KIN_FILES_ROUTE}/${orgId}/${item.id}`,
        HttpServer.formatAddress(Context.get(services, HttpServer.HttpServer).address),
      );
      let ino = NodeFS.statSync(stored.path, { bigint: true }).ino;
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
          aroundChildOpen(NodePath.basename(stored.path), (open) => open().then(watched)),
        ),
        () => Effect.sync(() => useDescriptorBackend(undefined)),
      );
      if (!hooked) {
        const probe = yield* Effect.promise(() => NodeFS.promises.open(stored.path));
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
        NodeFS.renameSync(NodePath.join(stateDir, "swap.txt"), stored.path);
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
        session([AuthKinChatScope]),
        as(meera),
        orgId,
        item.id,
      );
      assert.strictEqual(swapped?._tag, "bytes");
      ino = NodeFS.statSync(stored.path, { bigint: true }).ino;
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
      // Sparse: the test writes few real bytes for it.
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
        session([AuthKinChatScope]),
        as(meera),
        orgId,
        item.id,
      );
      if (file?._tag !== "bytes") return yield* Effect.die("A file this size must still download.");
      assert.strictEqual(file.bytes, size);
      const response = yield* downloadFile(file, NodePath.join(stateDir, "attachments")).pipe(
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
