// @effect-diagnostics nodeBuiltinImport:off -- append to a fixture's tracked restore copy.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe } from "@effect/vitest";
import {
  AuthKinChatScope,
  AuthKinTasksScope,
  AuthSessionId,
  AuthStandardClientScopes,
  KinOrgId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpServerResponse } from "effect/http";

import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import type { PersonIdentity } from "../chat/KinIdentity.ts";
import { filesTest, itemOf, meera, orgId, owner, rhea, setup } from "./files.testkit.ts";
import { downloadFile, fileForRequester, fileHeaders, TOO_LARGE, tooLarge } from "./http.ts";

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
  test("techlead 3: a download streams the checked descriptor's bytes, never the whole file held", () =>
    Effect.gen(function* () {
      const { files, roleOf, upload, stateDir } = yield* setup;
      const company = yield* roleOf("company");
      // Several reads' worth, so the body goes out in pieces.
      const body = "Invented ledger line.\n".repeat(16_000);
      const item = yield* upload(owner, company, "Ledger.txt", body);
      const file = yield* fileForRequester(
        files,
        session([AuthKinChatScope]),
        as(meera),
        orgId,
        item.id,
      );
      if (file?._tag !== "bytes")
        return yield* Effect.die("The test reader must be able to open the file.");
      const openFds = () => NodeFS.readdirSync("/proc/self/fd").length;
      const before = openFds();
      const response = yield* downloadFile(file, NodePath.join(stateDir, "attachments")).pipe(
        Effect.provide(Layer.mergeAll(NodeHttpPlatform.layer, NodeServices.layer)),
      );
      assert.strictEqual(response.body._tag, "Stream");
      // Another file put at its path after the check: the bytes still come from what was checked.
      const swapped = NodePath.join(stateDir, "swapped.txt");
      NodeFS.writeFileSync(swapped, "x".repeat(body.length));
      NodeFS.renameSync(swapped, file.path);
      const web = HttpServerResponse.toWeb(response);
      assert.strictEqual(web.headers.get("content-length"), String(body.length));
      assert.strictEqual(yield* Effect.promise(() => web.text()), body);
      // Its descriptor is closed once the bytes have gone.
      assert.strictEqual(openFds(), before);
    }));
  test("R4. a file too large to keep a copy of tells its reader so in plain text, never its bytes", () =>
    Effect.sync(() => {
      const response = tooLarge();
      assert.strictEqual(response.status, 413);
      assert.strictEqual(response.headers["cache-control"], "no-store");
      assert.strictEqual(response.headers["x-content-type-options"], "nosniff");
      assert.strictEqual(
        response.body._tag === "Uint8Array" ? new TextDecoder().decode(response.body.body) : "",
        TOO_LARGE,
      );
    }));
});
