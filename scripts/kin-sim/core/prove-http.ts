// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console, effecttsgo/global-fetch -- real web and HTTP fault proof.
import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import type { Page } from "playwright-core";
import type { AssetCreateUrlResult, AttachmentCreateUploadUrlResult } from "@t3tools/contracts";
import { KIN_INVITE_BROWSER_ACCEPT_ROUTE } from "@t3tools/contracts";
import { deviceInvite, rpcAs } from "../../kin-verify/actors.ts";
import type { Instance } from "../../kin-verify/instance.ts";
import { addresses, controlEvents, controlRequest } from "./instance.ts";

export async function proveHttp(instance: Instance, page: Page) {
  const { control, server, web } = addresses(instance);
  const http = (rules: ReadonlyArray<unknown>) =>
    controlRequest(control, "http-rules", "PUT", rules);
  const owner = await rpcAs(instance, "owner");
  const bytes = NodeFS.readFileSync(
    new URL("../../../apps/server/src/kin/lead/turn/fixtures/object-streams.pdf", import.meta.url),
  );
  const pdf = bytes.toString("base64");
  const mint = async () =>
    (await owner.call("attachments.createUploadUrl", {
      type: "file",
      name: "fixture-proof.pdf",
      mimeType: "application/pdf",
      sizeBytes: bytes.length,
    })) as AttachmentCreateUploadUrlResult;
  // Use the browser origin and Vite's real forwarder, with the same signed URL shape as the app.
  const upload = (path: string) =>
    page.evaluate(
      async ({ path, pdf }) => {
        const data = Uint8Array.from(atob(pdf), (byte) => byte.charCodeAt(0));
        try {
          const result = await fetch(path, {
            method: "POST",
            body: data,
            headers: { "content-type": "application/pdf" },
            signal: AbortSignal.timeout(10_000),
          });
          return result.status;
        } catch {
          return "network-error";
        }
      },
      { path, pdf },
    );
  const load = (path: string) =>
    page.evaluate(async (path) => {
      const response = await fetch(path, {
        cache: "no-store",
        signal: AbortSignal.timeout(10_000),
      });
      try {
        const text = await response.text();
        return {
          status: response.status,
          type: response.headers.get("content-type"),
          first: text.slice(0, 5),
        };
      } catch {
        return { status: response.status, truncated: true };
      }
    }, path);

  try {
    const fixture = await mint();
    NodeAssert.equal(await upload(fixture.relativeUrl), 204);
    const download = (await owner.call("assets.createUrl", {
      resource: {
        _tag: "attachment",
        attachmentId: fixture.attachmentId,
        fileName: "fixture-proof.pdf",
        mimeType: "application/pdf",
        disposition: "inline",
      },
    })) as AssetCreateUrlResult;
    NodeAssert.deepEqual(await load(download.relativeUrl), {
      status: 200,
      type: "application/pdf",
      first: "%PDF-",
    });

    await http([
      {
        id: "cut-pdf",
        match: { method: "GET", path: "/api/assets/*/fixture-proof.pdf" },
        action: { truncateResponseAfterBytes: 20 },
      },
    ]);
    NodeAssert.deepEqual(await load(download.relativeUrl), { status: 200, truncated: true });
    await http([
      {
        id: "deleted-pdf",
        match: { method: "GET", path: "/api/assets/*/fixture-proof.pdf" },
        action: { status: 404, body: "Not Found" },
      },
    ]);
    NodeAssert.equal((await load(download.relativeUrl)).status, 404);
    await http([]);
    NodeAssert.equal((await load(download.relativeUrl)).status, 200);
    console.log(
      "PDF/download: same real minted URL gave PDF bytes, truncated 200, deleted 404, then full 200.",
    );

    const second = await mint();
    const abort = new AbortController();
    const events = await controlEvents(control, abort.signal);
    const prefix = (async () => {
      for await (const event of events) {
        if (event.rule === "cut-upload" && event.note === "http request truncated")
          return event.payload;
      }
      throw new Error("no correlated upload-prefix receipt");
    })();
    void prefix.catch(() => undefined);
    try {
      await http([
        {
          id: "cut-upload",
          match: { method: "POST", path: "/api/attachments/upload/*" },
          action: { truncateRequestAfterBytes: 64 },
          times: 1,
        },
      ]);
      const outcome = await upload(second.relativeUrl);
      NodeAssert.ok(
        outcome === "network-error" || outcome >= 500,
        `truncated upload unexpectedly returned ${outcome}`,
      );
      NodeAssert.deepEqual(await prefix, { prefixBytes: 64 });
      NodeAssert.equal(await upload(second.relativeUrl), 204);
      console.log(
        `upload: interrupted after a 64-byte prefix (browser saw ${outcome}); same still-unused slot uploaded on retry.`,
      );
    } finally {
      abort.abort();
    }

    for (const [method, path] of [
      ["GET", "/api/kin/visual-lib/not-found/fixture.js"],
      ["GET", "/.well-known/oauth-authorization-server"],
      ["POST", "/api/voice/transcribe"],
      ["POST", "/api/auth/browser-session"],
      ["POST", "/api/auth/websocket-ticket/rpc"],
    ] as const) {
      const fetchStatus = () =>
        page.evaluate(
          async ({ method, path }) => (await fetch(path, { method, cache: "no-store" })).status,
          { method, path },
        );
      const live = await fetchStatus();
      await http([
        {
          id: "boundary",
          match: { method, path },
          action: { status: 418, body: { fixture: true } },
        },
      ]);
      NodeAssert.notEqual(live, 418);
      NodeAssert.equal(await fetchStatus(), 418, path);
      await http([]);
    }
    console.log(
      "HTTP rule scope: visual seal, OAuth, speech, browser pairing and socket ticket each differed from its live baseline.",
    );

    const publicPath = "/.well-known/t3/environment";
    const live = await fetch(new URL(publicPath, server));
    NodeAssert.equal(live.status, 200);
    await controlRequest(control, "connection", "POST", { action: "offline", ms: 60_000 });
    NodeAssert.equal((await fetch(new URL(publicPath, server))).status, 503);
    NodeAssert.equal((await fetch(new URL(publicPath, web))).status, 503);
    await controlRequest(control, "connection", "POST", { action: "online" });
    NodeAssert.equal((await fetch(new URL(publicPath, web))).status, 200);
    console.log(
      "host offline: descriptor 200 → 503, both direct and proxied → 200; control port remained reachable.",
    );

    const invite = new URL("/kin/invite", web);
    invite.hash = await deviceInvite(instance, "zoya");
    await page.context().clearCookies();
    const spent = page.getByRole("heading", {
      name: "This invite link no longer works",
      exact: true,
    });
    const accept = () =>
      page.waitForResponse(
        (reply) => new URL(reply.url()).pathname === KIN_INVITE_BROWSER_ACCEPT_ROUTE,
      );
    await http([
      {
        id: "invite-expired",
        match: { method: "POST", path: KIN_INVITE_BROWSER_ACCEPT_ROUTE },
        action: { status: 400, delayMs: 700 },
      },
    ]);
    const rejected = accept();
    const start = performance.now();
    await page.goto(invite.href, { waitUntil: "domcontentloaded" });
    const rejection = await rejected;
    NodeAssert.equal(rejection.status(), 400);
    NodeAssert.ok(performance.now() - start >= 660, "invite did not wait for the shaped delay");
    await spent.waitFor({ timeout: 15_000 });
    await http([]);
    const accepted = accept();
    await page.reload({ waitUntil: "domcontentloaded" });
    NodeAssert.equal((await accepted).status(), 204);
    await page.waitForURL((url) => url.pathname !== "/kin/invite", { timeout: 15_000 });
    NodeAssert.equal(await spent.count(), 0);
    console.log(
      "invite expired: delayed 400 plus rendered expired heading; same valid link joined on 204 with rules off.",
    );

    const authSession = () =>
      page.evaluate(async () => {
        const response = await fetch("/api/auth/session", { cache: "no-store" });
        return (await response.json()) as {
          readonly authenticated: boolean;
          readonly auth: unknown;
        };
      });
    const liveSession = await authSession();
    NodeAssert.equal(liveSession.authenticated, true);
    await page.waitForFunction(() => localStorage.getItem("t3code:kin:teammate") === "1");
    const expired = page.getByRole("heading", {
      name: "Your access to Avalon Flow has ended",
      exact: true,
    });
    await http([
      {
        id: "access-ended",
        match: { method: "GET", path: "/api/auth/session" },
        action: {
          status: 200,
          body: { authenticated: false, auth: liveSession.auth },
        },
      },
    ]);
    await page.goto(new URL("/pair", web).href, { waitUntil: "domcontentloaded" });
    await expired.waitFor({ timeout: 20_000 });
    await http([]);
    await page.reload({ waitUntil: "domcontentloaded" });
    NodeAssert.equal((await authSession()).authenticated, true);
    NodeAssert.equal(await expired.count(), 0);
    console.log(
      "access ended: the paired teammate saw the ended-access heading only with an unauthenticated session response.",
    );
  } finally {
    owner.close();
    await controlRequest(control, "connection", "POST", { action: "online" });
    await http([]);
  }
}
