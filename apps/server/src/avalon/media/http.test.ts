import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { AuthStandardClientScopes } from "@t3tools/contracts/auth";
import { AuthAvalonChatScope } from "@t3tools/contracts/avalonAuth";
import {
  AvalonAgentId,
  AvalonChatId,
  AvalonMemberId,
  AvalonMessageId,
  AvalonWidgetId,
  AvalonPersonId,
  AvalonWakeupId,
} from "@t3tools/contracts/avalonChat";
import {
  AVALON_OUTSIDE_MEDIA_ROUTE,
  avalonLookupOutsideFavicon,
  avalonLookupOutsideMedia,
} from "@t3tools/contracts/avalonOutsideMedia";
import { ThreadId, type IsoDateTime } from "@t3tools/contracts/baseSchemas";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";

import * as AssetSigner from "../../assets/AssetSigner.ts";
import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import { SessionStore } from "../../auth/SessionStore.ts";
import * as ServerConfig from "../../config.ts";
import { layerAvalonAuthTest, pairSession } from "../auth/ProofKeySessions.testkit.ts";
import * as Repository from "../chat/AvalonChatRepository.ts";
import { AvalonIdentity, AvalonIdentityConfig } from "../chat/AvalonIdentity.ts";
import { withLinks } from "../chat/messageLinks.ts";
import { AvalonServer, type Services } from "../AvalonServer.ts";
import {
  markOutside,
  rememberPages,
  rememberTextLinks,
  stampEvent,
} from "../lead/OutsideContent.ts";
import * as AvalonOutsideMediaHttp from "./http.ts";
import {
  AvalonOutsideMedia,
  OUTSIDE_MEDIA_CSP,
  OUTSIDE_MEDIA_REASONS,
  OUTSIDE_MEDIA_USER_AGENT,
  layerFromClient,
} from "./AvalonOutsideMedia.ts";
import { replaceSystemNotice } from "../chat/systemNotice.ts";
import { issueOutsideMediaUrl, recordMessageOutsideMedia } from "./messageMedia.ts";
import { avalonViewerSession, mintOutsideMediaUrl } from "./tokens.ts";

const PNG_BYTES = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);
const SVG_BYTES = new TextEncoder().encode(
  '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="10" height="10"/></svg>',
);
const ICO_BYTES = Uint8Array.from([0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x10, 0x10, 0x00, 0x00]);
const MP4_BYTES = (() => {
  const bytes = new Uint8Array(6144);
  bytes.set([0x00, 0x00, 0x00, 0x18], 0);
  bytes.set(new TextEncoder().encode("ftypisom"), 4);
  for (let i = 12; i < bytes.length; i += 1) bytes[i] = i & 0xff;
  return bytes;
})();
const MP3_BYTES = (() => {
  const bytes = new Uint8Array(128);
  bytes.set(new TextEncoder().encode("ID3"), 0);
  bytes[3] = 3;
  bytes[9] = 10;
  return bytes;
})();
const HTML_BYTES = new TextEncoder().encode(
  "<!doctype html><html><body>not a picture</body></html>",
);

const ISO_NOW = "2026-12-09T09:00:00.000Z" as IsoDateTime;

type UpstreamCall = {
  readonly url: string;
  readonly headers: Record<string, string>;
};

const makeHarness = () =>
  Effect.gen(function* () {
    const calls: Array<UpstreamCall> = [];
    const fakeClient = Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((request) =>
        Effect.sync(() => {
          calls.push({ url: request.url, headers: { ...request.headers } });
          if (request.url === "https://cdn.example/redirect-private") {
            return HttpClientResponse.fromWeb(
              request,
              new Response(null, {
                status: 302,
                headers: { location: "https://169.254.169.254/latest/meta-data" },
              }),
            );
          }
          if (request.url === "https://cdn.example/not-picture.png") {
            return HttpClientResponse.fromWeb(
              request,
              new Response(Buffer.from(HTML_BYTES), {
                status: 200,
                headers: { "content-type": "image/png" },
              }),
            );
          }
          if (request.url.endsWith(".svg")) {
            return HttpClientResponse.fromWeb(
              request,
              new Response(Buffer.from(SVG_BYTES), {
                status: 200,
                headers: { "content-type": "text/plain" },
              }),
            );
          }
          if (request.url.endsWith("/favicon.ico")) {
            return HttpClientResponse.fromWeb(
              request,
              new Response(Buffer.from(ICO_BYTES), {
                status: 200,
                headers: { "content-type": "application/octet-stream" },
              }),
            );
          }
          if (request.url.endsWith(".mp4")) {
            const range = request.headers["range"];
            if (range !== undefined) {
              const match = /^bytes=(\d+)-(\d*)$/.exec(range);
              const start = Number(match?.[1] ?? 0);
              const end = match?.[2]
                ? Math.min(Number(match[2]), MP4_BYTES.length - 1)
                : MP4_BYTES.length - 1;
              const slice = MP4_BYTES.subarray(start, end + 1);
              return HttpClientResponse.fromWeb(
                request,
                new Response(Buffer.from(slice), {
                  status: 206,
                  headers: {
                    "content-type": "application/octet-stream",
                    "content-range": `bytes ${start}-${end}/${MP4_BYTES.length}`,
                    "content-length": String(slice.length),
                  },
                }),
              );
            }
            return HttpClientResponse.fromWeb(
              request,
              new Response(Buffer.from(MP4_BYTES), {
                status: 200,
                headers: {
                  "content-type": "application/octet-stream",
                  "content-length": String(MP4_BYTES.length),
                },
              }),
            );
          }
          if (request.url.endsWith(".mp3")) {
            return HttpClientResponse.fromWeb(
              request,
              new Response(Buffer.from(MP3_BYTES), {
                status: 200,
                headers: { "content-type": "application/octet-stream" },
              }),
            );
          }
          return HttpClientResponse.fromWeb(
            request,
            new Response(Buffer.from(PNG_BYTES), {
              status: 200,
              headers: { "content-type": "application/octet-stream" },
            }),
          );
        }),
      ),
    );

    const authBase = layerAvalonAuthTest("avalon-outside-http-");
    const testConfig = ServerConfig.layerTest(process.cwd(), {
      prefix: "avalon-outside-http-cfg-",
    });
    const mediaLayer = layerFromClient.pipe(Layer.provide(fakeClient));
    const identities = AvalonIdentity.layer.pipe(
      Layer.provide(
        Layer.succeed(AvalonIdentityConfig, {
          orgName: "Corran Studio",
          ownerHandle: "mira",
          ownerDisplayName: "Mira Patel",
        }),
      ),
      Layer.provideMerge(Repository.layer),
    );
    const fullLayer = Layer.mergeAll(
      identities,
      mediaLayer,
      AssetSigner.layer.pipe(
        Layer.provide(ServerSecretStore.layer),
        Layer.provide(NodeCrypto.layer),
      ),
    ).pipe(
      Layer.provideMerge(authBase),
      Layer.provideMerge(testConfig),
      Layer.provideMerge(NodeServices.layer),
    );

    const env = yield* Layer.build(fullLayer);
    const sql = Context.get(env, SqlClient.SqlClient);
    const identity = Context.get(env, AvalonIdentity);
    const repo = Context.get(env, Repository.AvalonChatRepository);
    const signer = Context.get(env, AssetSigner.AssetSigner);
    const sessions = Context.get(env, SessionStore);
    const media = Context.get(env, AvalonOutsideMedia);
    const config = Context.get(env, ServerConfig.ServerConfig);

    // Issue real active sessions via SessionStore for owner (Mira) and outsider teammate (Devon).
    const issuedMira = yield* sessions.issue({
      subject: "mira-browser",
      method: "browser-session-cookie",
      scopes: AuthStandardClientScopes,
    });
    const issuedDevon = yield* sessions.issue({
      subject: "devon-browser",
      method: "browser-session-cookie",
      scopes: [AuthAvalonChatScope],
    });
    const miraSession: AuthenticatedSession = {
      sessionId: issuedMira.sessionId,
      subject: "mira-browser",
      method: "browser-session-cookie",
      scopes: AuthStandardClientScopes,
    };
    const devonSession: AuthenticatedSession = {
      sessionId: issuedDevon.sessionId,
      subject: "devon-browser",
      method: "browser-session-cookie",
      scopes: [AuthAvalonChatScope],
    };
    yield* pairSession(miraSession.sessionId).pipe(Effect.provide(env));
    const devonId = AvalonPersonId.make("person-devon");
    yield* sql`INSERT INTO avalon_people (org_id, person_id, handle, display_name, access, created_at)
      VALUES (${identity.owner.orgId}, ${devonId}, 'devon', 'Devon Ross', 'member', ${ISO_NOW})`;
    yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
      VALUES (${devonSession.sessionId}, ${identity.owner.orgId}, ${devonId}, 0)`;

    const agentId = AvalonAgentId.make("agent-nina");
    const threadId = ThreadId.make("thread-nina");
    const chatId = AvalonChatId.make("chat-mira-nina");
    const miraMemberId = AvalonMemberId.make("member-mira");
    const ninaMemberId = AvalonMemberId.make("member-nina");

    yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
      VALUES (${agentId}, ${identity.owner.orgId}, 'Nina', 'lead', ${identity.owner.personId}, ${ISO_NOW})`;
    yield* sql`INSERT INTO avalon_agent_threads (thread_id, org_id, agent_id, started_at)
      VALUES (${threadId}, ${identity.owner.orgId}, ${agentId}, ${ISO_NOW})`;
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, direct_key, last_seq, created_at)
      VALUES (${chatId}, ${identity.owner.orgId}, 'direct', 'Nina', 'direct:mira:nina', 0, ${ISO_NOW})`;
    yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level, level_since, thread_id, models_json, worker_projects_json, owner_chat_id)
      VALUES (${agentId}, ${identity.owner.orgId}, 'Nina', 'L1', 0, ${threadId}, '{}', '[]', ${chatId})`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
      VALUES (${miraMemberId}, ${identity.owner.orgId}, ${chatId}, 'person', ${identity.owner.personId}, 'owner', ${ISO_NOW})`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
      VALUES (${ninaMemberId}, ${identity.owner.orgId}, ${chatId}, 'agent', ${agentId}, 'member', ${ISO_NOW})`;

    const routeContext = yield* Layer.build(
      Layer.mergeAll(
        Layer.succeed(AvalonServer)({
          taskCardUpdater: Layer.empty,
          services: Option.some(env as unknown as Context.Context<Services>),
          subscribeForViewer: Option.none(),
        }),
        Layer.succeedContext(env),
      ),
    );
    const { handler, dispose } = HttpRouter.toWebHandler(
      AvalonOutsideMediaHttp.layer.pipe(
        Layer.provide(Layer.succeedContext(routeContext)),
        Layer.provide(HttpServer.layerServices),
      ),
      { disableLogger: true },
    );
    yield* Effect.addFinalizer(() => Effect.promise(dispose));

    const fetchRoute = (
      path: string,
      options?: { readonly method?: "GET" | "HEAD"; readonly headers?: Record<string, string> },
    ) =>
      Effect.promise(() =>
        handler(
          new Request(`http://avalon.example${path}`, {
            method: options?.method ?? "GET",
            headers: { host: "avalon.example", ...options?.headers },
          }),
          routeContext,
        ),
      );

    return {
      env,
      sql,
      identity,
      repo,
      signer,
      sessions,
      media,
      config,
      calls,
      miraSession,
      devonSession,
      devonId,
      agentId,
      threadId,
      chatId,
      miraMemberId,
      ninaMemberId,
      fetchRoute,
    };
  });

describe("AvalonOutsideMedia HTTP route and address rule", () => {
  it.live(
    "enforces message-read authorization, never forwards viewer cookies/headers, locks down SVG, refuses non-pictures and private/redirect SSRF, and caches hits",
    () =>
      Effect.gen(function* () {
        const h = yield* makeHarness();
        const orgId = h.identity.owner.orgId;
        const msgId = AvalonMessageId.make("msg-mira-1");

        const posted = yield* h.repo.insertMessage({
          orgId,
          chatId: h.chatId,
          messageId: msgId,
          audience: "chat",
          author: { _tag: "human", personId: h.identity.owner.personId, memberId: h.miraMemberId },
          kind: "text",
          body: [
            "Look at ![photo](https://cdn.example/photo.png)",
            "and ![vector](https://cdn.example/diagram.svg)",
            "and ![bad](https://cdn.example/not-picture.png)",
            "and ![redir](https://cdn.example/redirect-private)",
            "and ![clip](https://media.example/demo.mp4)",
          ].join(" "),
          intent: null,
          mentions: [],
          replyTo: null,
          widgetId: null,
          floorRunId: null,
          status: "posted",
          sentBy: h.identity.owner.personId,
          clientMessageId: null,
          createdAt: ISO_NOW,
          editedAt: null,
        });

        // Enrich as Mira's session.
        const [enriched] = yield* withLinks(
          orgId,
          { _tag: "person", personId: h.identity.owner.personId },
          [posted],
        ).pipe(
          Effect.provideService(SqlClient.SqlClient, h.sql),
          Effect.provideService(AssetSigner.AssetSigner, h.signer),
          Effect.provideService(avalonViewerSession, h.miraSession.sessionId),
        );
        assert.isDefined(enriched?.outsideMedia);

        const photoItem = avalonLookupOutsideMedia(
          enriched!.outsideMedia,
          "https://cdn.example/photo.png",
        );
        const svgItem = avalonLookupOutsideMedia(
          enriched!.outsideMedia,
          "https://cdn.example/diagram.svg",
        );
        const badItem = avalonLookupOutsideMedia(
          enriched!.outsideMedia,
          "https://cdn.example/not-picture.png",
        );
        const redirItem = avalonLookupOutsideMedia(
          enriched!.outsideMedia,
          "https://cdn.example/redirect-private",
        );
        const videoItem = avalonLookupOutsideMedia(
          enriched!.outsideMedia,
          "https://media.example/demo.mp4",
        );
        assert.strictEqual(photoItem?.load, "auto");
        assert.strictEqual(svgItem?.load, "auto");
        assert.strictEqual(videoItem?.load, "auto");
        assert.isTrue(photoItem!.url!.startsWith(`${AVALON_OUTSIDE_MEDIA_ROUTE}/`));

        // 1. Authorized viewer loads photo with sensitive headers on their own request -> none forwarded!
        const photoRes = yield* h.fetchRoute(photoItem!.url!, {
          headers: {
            cookie: "t3_session=super-secret-cookie",
            authorization: "Bearer top-secret",
            referer: "https://app.avalonflow.app/chat/private",
            "user-agent": "SecretBrowser/99",
            "x-viewer-secret": "do-not-leak",
          },
        });
        assert.strictEqual(photoRes.status, 200);
        assert.strictEqual(photoRes.headers.get("content-type"), "image/png");
        assert.strictEqual(photoRes.headers.get("x-content-type-options"), "nosniff");
        assert.strictEqual(photoRes.headers.get("content-security-policy"), OUTSIDE_MEDIA_CSP);
        assert.strictEqual(
          photoRes.headers.get("content-disposition"),
          'inline; filename="media.png"',
        );
        assert.deepStrictEqual(
          new Uint8Array(yield* Effect.promise(() => photoRes.arrayBuffer())),
          PNG_BYTES,
        );
        assert.strictEqual(h.calls.length, 1);
        assert.strictEqual(h.calls[0]!.headers["user-agent"], OUTSIDE_MEDIA_USER_AGENT);
        assert.isUndefined(h.calls[0]!.headers["cookie"]);
        assert.isUndefined(h.calls[0]!.headers["authorization"]);
        assert.isUndefined(h.calls[0]!.headers["referer"]);
        assert.isUndefined(h.calls[0]!.headers["x-viewer-secret"]);

        // 2. Cache hit makes NO second outside request.
        const cachedRes = yield* h.fetchRoute(photoItem!.url!);
        assert.strictEqual(cachedRes.status, 200);
        assert.strictEqual(h.calls.length, 1);

        // 3. SVG served with locked-down headers (`default-src 'none'; sandbox`, nosniff, safe inline name).
        const svgRes = yield* h.fetchRoute(svgItem!.url!);
        assert.strictEqual(svgRes.status, 200);
        assert.strictEqual(svgRes.headers.get("content-type"), "image/svg+xml");
        assert.strictEqual(svgRes.headers.get("content-security-policy"), OUTSIDE_MEDIA_CSP);
        assert.strictEqual(svgRes.headers.get("x-content-type-options"), "nosniff");
        assert.strictEqual(
          svgRes.headers.get("content-disposition"),
          'inline; filename="media.svg"',
        );

        // 4. Non-picture bytes refused with plain reason.
        const badRes = yield* h.fetchRoute(badItem!.url!);
        assert.strictEqual(badRes.status, 415);
        assert.strictEqual(
          yield* Effect.promise(() => badRes.text()),
          OUTSIDE_MEDIA_REASONS.notMedia,
        );

        // 5. A redirect to cloud metadata is never followed, and reads as any failed load.
        const redirRes = yield* h.fetchRoute(redirItem!.url!);
        assert.strictEqual(redirRes.status, 502);
        assert.strictEqual(
          yield* Effect.promise(() => redirRes.text()),
          OUTSIDE_MEDIA_REASONS.unreachable,
        );

        // 6. A signed token for an address the message doesn't hold is refused before any fetch.
        const callsBeforeForged = h.calls.length;
        for (const privateUrl of [
          "https://127.0.0.1/internal.png",
          "https://169.254.169.254/latest/meta-data",
          "https://10.0.0.9/secret.png",
        ]) {
          const forged = yield* mintOutsideMediaUrl(h.signer, {
            orgId,
            chatId: h.chatId,
            messageId: msgId,
            reader: h.miraSession.sessionId,
            url: privateUrl,
            mediaKind: "media",
          });
          const res = yield* h.fetchRoute(forged.url);
          assert.strictEqual(res.status, 404, privateUrl);
        }
        assert.strictEqual(h.calls.length, callsBeforeForged);

        // 7. Video Range request through the HTTP route works with 206 Partial Content.
        const videoRange = yield* h.fetchRoute(videoItem!.url!, {
          headers: { range: "bytes=0-15" },
        });
        assert.strictEqual(videoRange.status, 206);
        assert.strictEqual(videoRange.headers.get("content-type"), "video/mp4");
        assert.strictEqual(
          videoRange.headers.get("content-range"),
          `bytes 0-15/${MP4_BYTES.length}`,
        );
        assert.deepStrictEqual(
          new Uint8Array(yield* Effect.promise(() => videoRange.arrayBuffer())),
          MP4_BYTES.subarray(0, 16),
        );

        // 7b. The phone asks with HEAD before it plays: the router answers it on this GET route,
        // with the same checks, headers only.
        const videoHead = yield* h.fetchRoute(videoItem!.url!, { method: "HEAD" });
        assert.strictEqual(videoHead.status, 200);
        assert.strictEqual(videoHead.headers.get("content-type"), "video/mp4");
        assert.strictEqual(videoHead.headers.get("content-length"), String(MP4_BYTES.length));
        assert.strictEqual((yield* Effect.promise(() => videoHead.arrayBuffer())).byteLength, 0);
        const forgedHead = yield* h.fetchRoute(videoItem!.url!.replace(".", ".bad"), {
          method: "HEAD",
        });
        assert.strictEqual(forgedHead.status, 404);

        // 8. Person who CANNOT read the message (Devon is not in Mira's chat) gets 404 and zero outside fetch!
        const callsBeforeOutsider = h.calls.length;
        const devonToken = yield* mintOutsideMediaUrl(h.signer, {
          orgId,
          chatId: h.chatId,
          messageId: msgId,
          reader: h.devonSession.sessionId,
          url: "https://cdn.example/outsider-probe.png",
          mediaKind: "media",
        });
        const devonRes = yield* h.fetchRoute(devonToken.url);
        assert.strictEqual(devonRes.status, 404);
        assert.strictEqual(h.calls.length, callsBeforeOutsider);

        // 9. Unsigned/tampered token gets 404.
        const tampered = yield* h.fetchRoute(photoItem!.url!.replace(".", ".bad"));
        assert.strictEqual(tampered.status, 404);

        // 10. Leaving the chat or revoking Mira's session immediately revokes her previously minted URL.
        yield* h.sql`UPDATE avalon_chat_members SET left_at = ${ISO_NOW} WHERE member_id = ${h.miraMemberId}`;
        assert.strictEqual((yield* h.fetchRoute(photoItem!.url!)).status, 404);
        yield* h.sql`UPDATE avalon_chat_members SET left_at = NULL WHERE member_id = ${h.miraMemberId}`;
        assert.strictEqual((yield* h.fetchRoute(photoItem!.url!)).status, 200);
        yield* h.sessions.revoke(h.miraSession.sessionId);
        assert.strictEqual((yield* h.fetchRoute(photoItem!.url!)).status, 404);
      }),
  );

  it.live(
    "applies the shared address rule across all 3 automatic cases, the 1 tap case, query-string exfiltration, favicons, and mail/favicon/message RPCs",
    () =>
      Effect.gen(function* () {
        const h = yield* makeHarness();
        const orgId = h.identity.owner.orgId;

        const seedWakeup = Effect.fn("test.seedWakeup")(function* (wakeupId: string) {
          const now = yield* Clock.currentTimeMillis;
          yield* h.sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, status, model, event_ids, started_at)
            VALUES (${wakeupId}, ${orgId}, ${h.agentId}, ${h.threadId}, 'running', 'test-model', '[]', ${now})`;
        });
        const finishWakeup = Effect.fn("test.finishWakeup")(function* (wakeupId: string) {
          const now = yield* Clock.currentTimeMillis;
          yield* h.sql`UPDATE avalon_wakeups SET status = 'completed', ended_at = ${now}
            WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`;
        });

        // Automatic Case 1: Person typed/pasted.
        const humanMsg = yield* h.repo.insertMessage({
          orgId,
          chatId: h.chatId,
          messageId: AvalonMessageId.make("msg-human-typed"),
          audience: "chat",
          author: { _tag: "human", personId: h.identity.owner.personId, memberId: h.miraMemberId },
          kind: "text",
          body: "Check ![pic](https://cdn.example/from-mira.png) and [Guide](https://docs.example.org/start)",
          intent: null,
          mentions: [],
          replyTo: null,
          widgetId: null,
          floorRunId: null,
          status: "posted",
          sentBy: h.identity.owner.personId,
          clientMessageId: null,
          createdAt: ISO_NOW,
          editedAt: null,
        });

        // Automatic Case 2: Agent turn that read NO outside content at all.
        const cleanWake = AvalonWakeupId.make("wake-clean");
        yield* seedWakeup(cleanWake);
        const cleanAgentMsg = yield* h.repo.insertMessage({
          orgId,
          chatId: h.chatId,
          messageId: AvalonMessageId.make("msg-agent-clean"),
          audience: "chat",
          author: {
            _tag: "agent",
            agentId: h.agentId,
            memberId: h.ninaMemberId,
            ownerPersonId: h.identity.owner.personId,
            threadId: h.threadId,
          },
          kind: "text",
          body: "Here is ![clean](https://cdn.example/clean-turn.png) and ![sound](https://media.example/clean.mp3)",
          intent: "answer",
          mentions: [],
          replyTo: null,
          widgetId: null,
          floorRunId: null,
          status: "posted",
          sentBy: null,
          clientMessageId: null,
          createdAt: ISO_NOW,
          editedAt: null,
          wakeupId: cleanWake,
        });
        yield* finishWakeup(cleanWake);

        // Automatic Case 3 & Tap Case 4: Agent turn that READ outside content.
        const outsideWake = AvalonWakeupId.make("wake-outside");
        yield* seedWakeup(outsideWake);
        // Attach Mira's waking message containing a person-typed URL to `outsideWake`.
        const eventNow = yield* Clock.currentTimeMillis;
        yield* h.sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at, queued_at, state, wakeup_id)
          VALUES ('evt-wake-outside', ${orgId}, ${h.agentId}, 'chat.message', 'P1',
            ${JSON.stringify({
              chatId: h.chatId,
              messageId: humanMsg.messageId,
              provenance: { _tag: "person", personId: h.identity.owner.personId },
            })},
            ${eventNow}, ${eventNow}, 'done', ${outsideWake})`;
        // Mark the turn outside-read (mail) and record verbatim links from mail and web page.
        const turn = { orgId, agentId: h.agentId, wakeupId: outsideWake };
        yield* markOutside(turn, "mail-rule").pipe(
          Effect.provideService(SqlClient.SqlClient, h.sql),
        );
        yield* rememberTextLinks(turn, [
          'Mail body with <img src="https://cdn.example/mail-img.png?id=7&amp;v=1"> and https://media.example/mail-clip.mp4 and https://read.example.org/article',
        ]);
        yield* rememberPages(turn, ["https://cdn.example/plain-read.png"]);

        const outsideAgentMsg = yield* h.repo.insertMessage({
          orgId,
          chatId: h.chatId,
          messageId: AvalonMessageId.make("msg-agent-outside"),
          audience: "chat",
          author: {
            _tag: "agent",
            agentId: h.agentId,
            memberId: h.ninaMemberId,
            ownerPersonId: h.identity.owner.personId,
            threadId: h.threadId,
          },
          kind: "text",
          body: [
            // Verbatim from person's waking message -> auto
            "![typed](https://cdn.example/from-mira.png)",
            // Verbatim from read mail HTML (with &amp; decoded) -> tap: the mail chose it
            "![mail](https://cdn.example/mail-img.png?id=7&v=1)",
            // Verbatim video from read mail -> tap
            "![video](https://media.example/mail-clip.mp4)",
            // Agent-composed brand new address after outside read -> tap
            "![composed](https://evil.example/exfil.png)",
            // Agent-composed query string appended to a read address after outside read -> tap
            "![queryleak](https://cdn.example/plain-read.png?d=secret-api-key)",
            // Verbatim read link and composed leak subdomain -> favicon tap
            "[Article](https://read.example.org/article)",
            "[Leak](https://secret-leak.evil.example.net/go)",
          ].join("\n"),
          intent: "answer",
          mentions: [],
          replyTo: null,
          widgetId: null,
          floorRunId: null,
          status: "posted",
          sentBy: null,
          clientMessageId: null,
          createdAt: ISO_NOW,
          editedAt: null,
          wakeupId: outsideWake,
        });

        const enriched = yield* withLinks(
          orgId,
          { _tag: "person", personId: h.identity.owner.personId },
          [humanMsg, cleanAgentMsg, outsideAgentMsg],
        ).pipe(
          Effect.provideService(SqlClient.SqlClient, h.sql),
          Effect.provideService(AssetSigner.AssetSigner, h.signer),
          Effect.provideService(avalonViewerSession, h.miraSession.sessionId),
        );

        const [eHuman, eClean, eOutside] = enriched;

        // Case 1: Person typed -> auto for media & favicon
        assert.strictEqual(
          avalonLookupOutsideMedia(eHuman!.outsideMedia, "https://cdn.example/from-mira.png")?.load,
          "auto",
        );
        assert.strictEqual(
          avalonLookupOutsideFavicon(eHuman!.outsideMedia, "docs.example.org")?.load,
          "auto",
        );

        // Case 2: Clean agent turn (no outside reads) -> auto for picture & audio
        assert.strictEqual(
          avalonLookupOutsideMedia(eClean!.outsideMedia, "https://cdn.example/clean-turn.png")
            ?.load,
          "auto",
        );
        assert.strictEqual(
          avalonLookupOutsideMedia(eClean!.outsideMedia, "https://media.example/clean.mp3")?.load,
          "auto",
        );

        // Case 3: After outside read, a person-typed address -> auto; one the mail or a read
        // page showed -> tap, so the person's screen fetches nothing the outside text picked.
        assert.strictEqual(
          avalonLookupOutsideMedia(eOutside!.outsideMedia, "https://cdn.example/from-mira.png")
            ?.load,
          "auto",
        );
        assert.strictEqual(
          avalonLookupOutsideMedia(
            eOutside!.outsideMedia,
            "https://cdn.example/mail-img.png?id=7&v=1",
          )?.load,
          "tap",
        );
        assert.strictEqual(
          avalonLookupOutsideMedia(eOutside!.outsideMedia, "https://media.example/mail-clip.mp4")
            ?.load,
          "tap",
        );
        assert.strictEqual(
          avalonLookupOutsideFavicon(eOutside!.outsideMedia, "read.example.org")?.load,
          "tap",
        );

        // Case 4: Agent-composed address & composed query string after outside read -> tap, and
        // the wire carries no url for it: only a tap asks for one.
        const composed = avalonLookupOutsideMedia(
          eOutside!.outsideMedia,
          "https://evil.example/exfil.png",
        );
        assert.strictEqual(composed?.load, "tap");
        assert.isUndefined(composed?.url);

        const queryLeak = avalonLookupOutsideMedia(
          eOutside!.outsideMedia,
          "https://cdn.example/plain-read.png?d=secret-api-key",
        );
        assert.strictEqual(queryLeak?.load, "tap");
        assert.isUndefined(queryLeak?.url);

        assert.strictEqual(
          avalonLookupOutsideFavicon(eOutside!.outsideMedia, "secret-leak.evil.example.net")?.load,
          "tap",
        );

        // A token for a `tap` address that wasn't minted for a tap is refused, with no fetch.
        const callsBeforeUntapped = h.calls.length;
        const untapped = yield* mintOutsideMediaUrl(h.signer, {
          orgId,
          chatId: h.chatId,
          messageId: outsideAgentMsg.messageId,
          reader: h.miraSession.sessionId,
          url: "https://evil.example/exfil.png",
          mediaKind: "media",
        });
        assert.strictEqual((yield* h.fetchRoute(untapped.url)).status, 404);
        assert.strictEqual(h.calls.length, callsBeforeUntapped);

        // Favicon URL loads ICO through the same route.
        const faviconItem = avalonLookupOutsideFavicon(eHuman!.outsideMedia, "docs.example.org");
        const favRes = yield* h.fetchRoute(faviconItem!.url!);
        assert.strictEqual(favRes.status, 200);
        assert.strictEqual(favRes.headers.get("content-type"), "image/x-icon");

        // RPC `avalon.media.issueUrl`: only an address the message holds, for a reader of it now.
        const miraPeople = yield* h.identity.resolve(h.miraSession);
        const devonPeople = yield* h.identity.resolve(h.devonSession);
        const issue = (
          session: AuthenticatedSession,
          people: typeof miraPeople,
          messageId: AvalonMessageId,
          address: string,
          mediaKind?: "media" | "favicon",
        ) =>
          issueOutsideMediaUrl(session, people, h.signer, {
            _tag: "message",
            orgId,
            chatId: h.chatId,
            messageId,
            address,
            ...(mediaKind === undefined ? {} : { mediaKind }),
          }).pipe(Effect.provideService(SqlClient.SqlClient, h.sql));

        const favIssued = yield* issue(
          h.miraSession,
          miraPeople,
          humanMsg.messageId,
          "https://docs.example.org/favicon.ico",
          "favicon",
        );
        assert.strictEqual(favIssued.load, "auto");
        assert.strictEqual((yield* h.fetchRoute(favIssued.url!)).status, 200);

        const msgIssued = yield* issue(
          h.miraSession,
          miraPeople,
          outsideAgentMsg.messageId,
          "https://cdn.example/plain-read.png?d=secret-api-key",
        );
        assert.strictEqual(msgIssued.load, "tap");
        assert.isUndefined(msgIssued.url);

        // Tapping asks with `tapped`: that token loads through our own server route.
        const tappedIssued = yield* issueOutsideMediaUrl(h.miraSession, miraPeople, h.signer, {
          _tag: "message",
          orgId,
          chatId: h.chatId,
          messageId: outsideAgentMsg.messageId,
          address: "https://evil.example/exfil.png",
          tapped: true,
        }).pipe(Effect.provideService(SqlClient.SqlClient, h.sql));
        assert.strictEqual(tappedIssued.load, "tap");
        const tapped = yield* h.fetchRoute(tappedIssued.url!);
        assert.strictEqual(tapped.status, 200);
        assert.strictEqual(tapped.headers.get("content-type"), "image/png");

        // Outsider Devon cannot issue a URL for Mira's private chat message!
        const devonDenied = yield* issue(
          h.devonSession,
          devonPeople,
          humanMsg.messageId,
          "https://cdn.example/from-mira.png",
        ).pipe(Effect.flip);
        assert.strictEqual(devonDenied.reason, "not_found");

        // No caller-typed address is ever signed: not a stranger's, not a private one, not an
        // icon for a host the message never names.
        const callsBeforeTyped = h.calls.length;
        for (const [address, mediaKind] of [
          ["https://cdn.example/typed-by-caller.png", "media"],
          ["https://127.0.0.1/local.png", "media"],
          ["https://unnamed.example.net/favicon.ico", "favicon"],
        ] as const) {
          const typed = yield* issue(
            h.miraSession,
            miraPeople,
            humanMsg.messageId,
            address,
            mediaKind,
          ).pipe(Effect.flip);
          assert.strictEqual(typed.reason, "not_found", address);
        }
        assert.strictEqual(h.calls.length, callsBeforeTyped);
      }),
  );
  it.live(
    "relayed words, card drafts, withdrawn messages, edits and removed people follow the one rule",
    () =>
      Effect.gen(function* () {
        const h = yield* makeHarness();
        const orgId = h.identity.owner.orgId;
        const sqlFor = Effect.provideService(SqlClient.SqlClient, h.sql);
        const seedWakeup = Effect.fn("test.seedWakeup")(function* (wakeupId: string) {
          const now = yield* Clock.currentTimeMillis;
          yield* h.sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, status, model, event_ids, started_at)
            VALUES (${wakeupId}, ${orgId}, ${h.agentId}, ${h.threadId}, 'running', 'test-model', '[]', ${now})`;
        });
        const cleanWake = AvalonWakeupId.make("wake-relay-clean");
        const readWake = AvalonWakeupId.make("wake-relay-read");
        yield* seedWakeup(cleanWake);
        yield* h.sql`UPDATE avalon_wakeups SET status = 'completed', ended_at = 1
          WHERE org_id = ${orgId} AND wakeup_id = ${cleanWake}`;
        yield* seedWakeup(readWake);
        yield* markOutside({ orgId, wakeupId: readWake }, "mail-rule").pipe(sqlFor);

        const devonMemberId = AvalonMemberId.make("member-devon");
        yield* h.sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
          VALUES (${devonMemberId}, ${orgId}, ${h.chatId}, 'person', ${h.devonId}, 'member', ${ISO_NOW})`;
        const miraPeople = yield* h.identity.resolve(h.miraSession);
        const devonPeople = yield* h.identity.resolve(h.devonSession);
        const issue = (who: "mira" | "devon", messageId: AvalonMessageId, address: string) =>
          issueOutsideMediaUrl(
            who === "mira" ? h.miraSession : h.devonSession,
            who === "mira" ? miraPeople : devonPeople,
            h.signer,
            { _tag: "message", orgId, chatId: h.chatId, messageId, address },
          ).pipe(sqlFor);
        const post = (
          messageId: string,
          body: string,
          extra: Partial<Parameters<typeof h.repo.insertMessage>[0]> = {},
        ) =>
          h.repo.insertMessage({
            orgId,
            chatId: h.chatId,
            messageId: AvalonMessageId.make(messageId),
            audience: "chat",
            author: {
              _tag: "human",
              personId: h.identity.owner.personId,
              memberId: h.miraMemberId,
            },
            kind: "text",
            body,
            intent: null,
            mentions: [],
            replyTo: null,
            widgetId: null,
            floorRunId: null,
            status: "posted",
            sentBy: null,
            clientMessageId: null,
            createdAt: ISO_NOW,
            editedAt: null,
            ...extra,
          });
        const relayed = (messageId: string, address: string, composer?: AvalonWakeupId) =>
          post(messageId, `![relayed](${address})`, {
            author: {
              _tag: "agent",
              agentId: h.agentId,
              memberId: h.ninaMemberId,
              ownerPersonId: h.identity.owner.personId,
              threadId: h.threadId,
            },
            serverPosted: true,
            relay: { kind: "sent_by", agentId: h.agentId },
            ...(composer === undefined
              ? {}
              : { composedIn: { agentId: h.agentId, wakeupId: composer } }),
          });

        // Relayed words: decided by the turn that wrote them, and waiting when it is unknown.
        const unknown = yield* relayed("msg-relay-unknown", "https://cdn.example/relay-a.png");
        const clean = yield* relayed(
          "msg-relay-clean",
          "https://cdn.example/relay-b.png",
          cleanWake,
        );
        const afterRead = yield* relayed(
          "msg-relay-read",
          "https://cdn.example/relay-c.png",
          readWake,
        );
        assert.strictEqual(
          (yield* issue("mira", unknown.messageId, "https://cdn.example/relay-a.png")).load,
          "tap",
        );
        assert.strictEqual(
          (yield* issue("mira", clean.messageId, "https://cdn.example/relay-b.png")).load,
          "auto",
        );
        assert.strictEqual(
          (yield* issue("mira", afterRead.messageId, "https://cdn.example/relay-c.png")).load,
          "tap",
        );

        // A card's draft is minted through its message, and waits when its ask read outside text.
        const card = yield* post("msg-card", "Which one?", {
          author: { _tag: "system" },
          kind: "system",
        });
        yield* h.sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class,
            type, revision, state_json, awaiting_json, updated_at)
          VALUES ('w-card', ${orgId}, ${h.chatId}, ${card.messageId}, 'native', 'choice', 1,
            ${JSON.stringify({ askId: "ask-card", draft: "Send ![logo](https://cdn.example/draft.png)" })},
            '[]', ${ISO_NOW})`;
        yield* h.sql`UPDATE avalon_messages SET widget_id = 'w-card'
          WHERE org_id = ${orgId} AND message_id = ${card.messageId}`;
        assert.strictEqual(
          (yield* issue("mira", card.messageId, "https://cdn.example/draft.png")).load,
          "auto",
        );
        const readCard = yield* post("msg-card-read", "Which one?", {
          author: { _tag: "system" },
          kind: "system",
        });
        yield* stampEvent(orgId, "ask-source:ask-read", "mail-rule").pipe(sqlFor);
        yield* h.sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class,
            type, revision, state_json, awaiting_json, updated_at)
          VALUES ('w-card-read', ${orgId}, ${h.chatId}, ${readCard.messageId}, 'native', 'choice', 1,
            ${JSON.stringify({ askId: "ask-read", draft: "Send ![logo](https://cdn.example/draft.png)" })},
            '[]', ${ISO_NOW})`;
        yield* h.sql`UPDATE avalon_messages SET widget_id = 'w-card-read'
          WHERE org_id = ${orgId} AND message_id = ${readCard.messageId}`;
        assert.strictEqual(
          (yield* issue("mira", readCard.messageId, "https://cdn.example/draft.png")).load,
          "tap",
        );

        // Withdrawn: only the owner and co-owners may still load what it held.
        const withdrawn = yield* post("msg-withdrawn", "![w](https://cdn.example/withdrawn.png)");
        const devonEarlier = yield* issue(
          "devon",
          withdrawn.messageId,
          "https://cdn.example/withdrawn.png",
        );
        assert.strictEqual((yield* h.fetchRoute(devonEarlier.url!)).status, 200);
        yield* h.sql`UPDATE avalon_messages SET withdrawn_json = ${JSON.stringify({ why: "wrong chat", at: ISO_NOW })}
          WHERE org_id = ${orgId} AND message_id = ${withdrawn.messageId}`;
        assert.strictEqual((yield* h.fetchRoute(devonEarlier.url!)).status, 404);
        assert.strictEqual(
          (yield* issue("devon", withdrawn.messageId, "https://cdn.example/withdrawn.png").pipe(
            Effect.flip,
          )).reason,
          "not_found",
        );
        const miraWithdrawn = yield* issue(
          "mira",
          withdrawn.messageId,
          "https://cdn.example/withdrawn.png",
        );
        assert.strictEqual((yield* h.fetchRoute(miraWithdrawn.url!)).status, 200);

        // An edit that takes an address out ends it.
        const edited = yield* post(
          "msg-edited",
          "![kept](https://cdn.example/kept.png) ![gone](https://cdn.example/gone.png)",
        );
        const gone = yield* issue("mira", edited.messageId, "https://cdn.example/gone.png");
        assert.strictEqual((yield* h.fetchRoute(gone.url!)).status, 200);
        const keptOnly = "![kept](https://cdn.example/kept.png)";
        yield* h.sql`UPDATE avalon_messages SET body = ${keptOnly}
          WHERE org_id = ${orgId} AND message_id = ${edited.messageId}`;
        yield* recordMessageOutsideMedia({
          orgId,
          messageId: edited.messageId,
          authorKind: "human",
          authorAgentId: null,
          postingWakeupId: null,
          clientMessageId: null,
          body: keptOnly,
          replace: true,
        }).pipe(Effect.provideService(SqlClient.SqlClient, h.sql));
        assert.strictEqual((yield* h.fetchRoute(gone.url!)).status, 404);
        assert.strictEqual(
          (yield* issue("mira", edited.messageId, "https://cdn.example/gone.png").pipe(Effect.flip))
            .reason,
          "not_found",
        );
        const kept = yield* issue("mira", edited.messageId, "https://cdn.example/kept.png");
        assert.strictEqual((yield* h.fetchRoute(kept.url!)).status, 200);

        // Someone removed from the company loses what they were given.
        const shared = yield* post("msg-shared", "![s](https://cdn.example/shared.png)");
        const devonShared = yield* issue(
          "devon",
          shared.messageId,
          "https://cdn.example/shared.png",
        );
        assert.strictEqual((yield* h.fetchRoute(devonShared.url!)).status, 200);
        yield* h.sql`UPDATE avalon_people SET removed_at = 1
          WHERE org_id = ${orgId} AND person_id = ${h.devonId}`;
        assert.strictEqual((yield* h.fetchRoute(devonShared.url!)).status, 404);
      }),
  );
  it.live("a request, each video seek included, reads stored decisions and writes nothing", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness();
      const orgId = h.identity.owner.orgId;
      const body = "The demo: ![clip](https://media.example/demo.mp4)";
      const posted = yield* h.repo.insertMessage({
        orgId,
        chatId: h.chatId,
        messageId: AvalonMessageId.make("msg-seek"),
        audience: "chat",
        author: { _tag: "human", personId: h.identity.owner.personId, memberId: h.miraMemberId },
        kind: "text",
        body,
        intent: null,
        mentions: [],
        replyTo: null,
        widgetId: null,
        floorRunId: null,
        status: "posted",
        sentBy: h.identity.owner.personId,
        clientMessageId: null,
        createdAt: ISO_NOW,
        editedAt: null,
      });
      const [listed] = yield* withLinks(
        orgId,
        { _tag: "person", personId: h.identity.owner.personId },
        [posted],
      ).pipe(
        Effect.provideService(SqlClient.SqlClient, h.sql),
        Effect.provideService(AssetSigner.AssetSigner, h.signer),
        Effect.provideService(avalonViewerSession, h.miraSession.sessionId),
      );
      const video = avalonLookupOutsideMedia(
        listed!.outsideMedia,
        "https://media.example/demo.mp4",
      );
      const changes = h.sql<{ n: number }>`SELECT total_changes() AS n`.pipe(
        Effect.map(([row]) => row!.n),
      );
      const before = yield* changes;
      for (const range of ["bytes=0-15", "bytes=16-31", "bytes=32-"]) {
        const seek = yield* h.fetchRoute(video!.url!, { headers: { range } });
        assert.strictEqual(seek.status, 206, range);
        yield* Effect.promise(() => seek.arrayBuffer());
      }
      assert.strictEqual(yield* changes, before);
    }),
  );

  it.live(
    "a message from before decisions were stored loads its picture, in-sentence picture and site icon on the first request, read through the read-only chat reads",
    () =>
      Effect.gen(function* () {
        const h = yield* makeHarness();
        const orgId = h.identity.owner.orgId;
        const posted = yield* h.repo.insertMessage({
          orgId,
          chatId: h.chatId,
          messageId: AvalonMessageId.make("msg-before-k281"),
          audience: "chat",
          author: { _tag: "human", personId: h.identity.owner.personId, memberId: h.miraMemberId },
          kind: "text",
          body: [
            "![chart](https://cdn.example/old-chart.png)",
            "",
            "See ![dot](https://cdn.example/old-dot.png) inline, from [the docs](https://docs.example.org/guide).",
          ].join("\n"),
          intent: null,
          mentions: [],
          replyTo: null,
          widgetId: null,
          floorRunId: null,
          status: "posted",
          sentBy: h.identity.owner.personId,
          clientMessageId: null,
          createdAt: ISO_NOW,
          editedAt: null,
        });
        // Written before K281: no stored decisions.
        const forget = h.sql`DELETE FROM avalon_message_outside_media
          WHERE org_id = ${orgId} AND message_id = ${posted.messageId}`;
        const asMira = <A, E>(effect: Effect.Effect<A, E>) =>
          effect.pipe(
            Effect.provideService(AssetSigner.AssetSigner, h.signer),
            Effect.provideService(avalonViewerSession, h.miraSession.sessionId),
          );
        // Both reads run in a read-only transaction on a reader of this file-backed database.
        const viaHistory = asMira(
          h.repo.history({
            orgId,
            chatId: h.chatId,
            beforeSeq: 1_000_000,
            limit: 50,
            viewerMemberId: h.miraMemberId,
          }),
        ).pipe(Effect.map((page) => page.messages));
        const viaResume = asMira(
          h.repo.resume({ orgId, chatId: h.chatId, memberId: h.miraMemberId, afterSeq: 0 }),
        ).pipe(Effect.map((page) => page.messages));
        for (const [how, read] of [
          ["history", viaHistory],
          ["resume", viaResume],
        ] as const) {
          yield* forget;
          const listed = (yield* read).find((one) => one.messageId === posted.messageId);
          const items = listed?.outsideMedia;
          const picture = avalonLookupOutsideMedia(items, "https://cdn.example/old-chart.png");
          const inSentence = avalonLookupOutsideMedia(items, "https://cdn.example/old-dot.png");
          const icon = avalonLookupOutsideFavicon(items, "docs.example.org");
          for (const [what, item] of [
            ["picture", picture],
            ["in-sentence picture", inSentence],
            ["site icon", icon],
          ] as const) {
            assert.isDefined(item?.url, `${how}: ${what} url`);
            assert.strictEqual((yield* h.fetchRoute(item!.url!)).status, 200, `${how}: ${what}`);
          }
          const stored = yield* h.sql<{ n: number }>`SELECT count(*) AS n
            FROM avalon_message_outside_media
            WHERE org_id = ${orgId} AND message_id = ${posted.messageId} AND position >= 0`;
          assert.strictEqual(stored[0]!.n, 3, how);
        }

        // A store that fails hands out no url the route would refuse: the item asks instead.
        yield* forget;
        yield* h.sql`CREATE TRIGGER test_block_outside_media BEFORE INSERT ON avalon_message_outside_media
          BEGIN SELECT RAISE(ABORT, 'blocked'); END`;
        const blocked = (yield* viaHistory).find((one) => one.messageId === posted.messageId);
        yield* h.sql`DROP TRIGGER test_block_outside_media`;
        const unsignedPicture = avalonLookupOutsideMedia(
          blocked?.outsideMedia,
          "https://cdn.example/old-chart.png",
        );
        assert.deepStrictEqual(unsignedPicture, {
          address: "https://cdn.example/old-chart.png",
          load: "auto",
          kind: "media",
        });
      }),
  );

  it.live(
    "every rewrite of a message's words or its card's draft refuses its held tokens until a read checks them, which keeps each decision",
    () =>
      Effect.gen(function* () {
        const h = yield* makeHarness();
        const orgId = h.identity.owner.orgId;
        const sqlFor = Effect.provideService(SqlClient.SqlClient, h.sql);
        const people = yield* h.identity.resolve(h.miraSession);
        const post = (messageId: string, body: string, system = false) =>
          h.repo.insertMessage({
            orgId,
            chatId: h.chatId,
            messageId: AvalonMessageId.make(messageId),
            audience: "chat",
            author: system
              ? { _tag: "system" }
              : { _tag: "human", personId: h.identity.owner.personId, memberId: h.miraMemberId },
            kind: system ? "system" : "text",
            body,
            intent: null,
            mentions: [],
            replyTo: null,
            widgetId: null,
            floorRunId: null,
            status: "posted",
            sentBy: null,
            clientMessageId: null,
            createdAt: ISO_NOW,
            editedAt: null,
          });
        const issue = (
          messageId: AvalonMessageId,
          address: string,
          extra: { readonly tapped?: true; readonly mediaKind?: "favicon" } = { tapped: true },
        ) =>
          issueOutsideMediaUrl(h.miraSession, people, h.signer, {
            _tag: "message",
            orgId,
            chatId: h.chatId,
            messageId,
            address,
            ...extra,
          }).pipe(sqlFor);
        const held = Effect.fn("test.held")(function* (
          messageId: AvalonMessageId,
          address: string,
          extra?: { readonly tapped?: true; readonly mediaKind?: "favicon" },
        ) {
          const issued = yield* issue(messageId, address, extra);
          assert.strictEqual((yield* h.fetchRoute(issued.url!)).status, 200, address);
          return issued.url!;
        });
        const status = (url: string) => h.fetchRoute(url).pipe(Effect.map((res) => res.status));
        // The chat's read: it checks what a rewrite marked against the words, on the writer.
        const read = h.repo
          .history({
            orgId,
            chatId: h.chatId,
            beforeSeq: 1_000_000,
            limit: 100,
            viewerMemberId: h.miraMemberId,
          })
          .pipe(
            Effect.provideService(AssetSigner.AssetSigner, h.signer),
            Effect.provideService(avalonViewerSession, h.miraSession.sessionId),
          );
        const rewrite = (messageId: AvalonMessageId, body: string) =>
          h.sql`UPDATE avalon_messages SET body = ${body}
            WHERE org_id = ${orgId} AND message_id = ${messageId}`;

        // A system notice replaced in place (`replaceSystemNotice`).
        const noticeBody = "Working on it: ![n](https://cdn.example/notice.png)";
        const notice = yield* post("msg-notice", noticeBody, true);
        const noticeUrl = yield* held(notice.messageId, "https://cdn.example/notice.png");
        yield* replaceSystemNotice({
          orgId,
          messageId: notice.messageId,
          before: noticeBody,
          body: "Done.",
          at: ISO_NOW,
        }).pipe(sqlFor, Effect.provideService(Repository.AvalonChatRepository, h.repo));
        assert.strictEqual(yield* status(noticeUrl), 404, "system notice");

        // Many system lines rewritten in one statement (`AvalonStop`'s resume notice).
        const paused = yield* post(
          "msg-paused",
          "Paused ![p](https://cdn.example/paused.png)",
          true,
        );
        const pausedUrl = yield* held(paused.messageId, "https://cdn.example/paused.png");
        yield* h.sql`UPDATE avalon_messages AS m SET body = CASE WHEN 0 THEN body ELSE 'Resumed.' END
          WHERE org_id = ${orgId} AND author_kind = 'system' AND status = 'posted'
            AND message_id = ${paused.messageId}`;
        assert.strictEqual(yield* status(pausedUrl), 404, "resume notice");

        // Typed words hidden in a person's message (lead statements).
        const typed = yield* post("msg-typed", "Open ![s](https://cdn.example/hunter2.png)");
        const typedUrl = yield* held(typed.messageId, "https://cdn.example/hunter2.png");
        yield* h.sql`UPDATE avalon_messages SET body = ${typed.body.replaceAll("hunter2", "••••••")}
          WHERE org_id = ${orgId} AND chat_id = ${h.chatId} AND message_id = ${typed.messageId}`;
        assert.strictEqual(yield* status(typedUrl), 404, "hidden words");

        // Text that still holds the address as plain characters doesn't keep it: a longer
        // address, a code span, or a site icon's host in words.
        const prefix = yield* post("msg-prefix", "![a](https://cdn.example/pre.png)");
        const prefixUrl = yield* held(prefix.messageId, "https://cdn.example/pre.png");
        yield* rewrite(prefix.messageId, "![a](https://cdn.example/pre.png.bak)");
        const code = yield* post("msg-code", "![c](https://cdn.example/code.png)");
        const codeUrl = yield* held(code.messageId, "https://cdn.example/code.png");
        yield* rewrite(code.messageId, "Was `![c](https://cdn.example/code.png)`");
        const site = yield* post("msg-site", "Read [the docs](https://docs.example.org/p).");
        const siteUrl = yield* held(site.messageId, "https://docs.example.org/favicon.ico", {
          mediaKind: "favicon",
        });
        yield* rewrite(site.messageId, "Removed the docs.example.org link.");

        // A card's line follows its card (bills): one address goes, the other stays.
        const bill = yield* post(
          "msg-bill",
          "![a](https://cdn.example/bill-a.png) ![b](https://cdn.example/bill-b.png)",
        );
        const billGone = yield* held(bill.messageId, "https://cdn.example/bill-a.png");
        const billKept = yield* held(bill.messageId, "https://cdn.example/bill-b.png");
        yield* rewrite(bill.messageId, "Now just ![b](https://cdn.example/bill-b.png)");

        // A waiting picture whose words change around it.
        const waiting = yield* post("msg-tap-kept", "![t](https://cdn.example/tap-kept.png)", true);
        const waitingUrl = yield* held(waiting.messageId, "https://cdn.example/tap-kept.png");
        yield* rewrite(waiting.messageId, "Still: ![t](https://cdn.example/tap-kept.png)");

        for (const [what, url] of [
          ["longer address", prefixUrl],
          ["code span", codeUrl],
          ["host in words", siteUrl],
          ["card line, gone", billGone],
          ["card line, kept", billKept],
          ["tap, kept", waitingUrl],
        ] as const)
          assert.strictEqual(yield* status(url), 404, `${what}, before a read`);

        yield* read;
        for (const [what, url, after] of [
          ["system notice", noticeUrl, 404],
          ["resume notice", pausedUrl, 404],
          ["hidden words", typedUrl, 404],
          ["longer address", prefixUrl, 404],
          ["code span", codeUrl, 404],
          ["host in words", siteUrl, 404],
          ["card line, gone", billGone, 404],
          ["card line, kept", billKept, 200],
        ] as const)
          assert.strictEqual(yield* status(url), after, `${what}, after a read`);
        // A system line isn't in the feed's list: its card asks, and the ask checks it. Its
        // decision stands, so an ask without a tap still gets no url, and the held token loads.
        assert.deepStrictEqual(
          yield* issue(waiting.messageId, "https://cdn.example/tap-kept.png", {}),
          {
            address: "https://cdn.example/tap-kept.png",
            load: "tap",
          },
        );
        assert.strictEqual(yield* status(waitingUrl), 200, "tap, kept, after an ask");

        // A choice card's draft rewritten through the repository: the draft's old address ends,
        // and the card message's own picture keeps loading with no read in between.
        const card = yield* post("msg-draft-card", "Which one? ![m](https://cdn.example/card.png)");
        const cardUrl = yield* held(card.messageId, "https://cdn.example/card.png");
        const choice = (draft: string) => ({
          question: "Which one?",
          detail: null,
          options: [
            { optionId: "yes", label: "Send it", kind: "yes" },
            { optionId: "no", label: "Wait", kind: "no" },
          ],
          answer: null,
          draft,
        });
        yield* h.sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class,
            type, revision, state_json, awaiting_json, updated_at)
          VALUES ('w-draft', ${orgId}, ${h.chatId}, ${card.messageId}, 'native', 'choice', 1,
            ${JSON.stringify(choice("Send ![d](https://cdn.example/draft-old.png)"))},
            '[]', ${ISO_NOW})`;
        yield* h.sql`UPDATE avalon_messages SET widget_id = 'w-draft'
          WHERE org_id = ${orgId} AND message_id = ${card.messageId}`;
        const draftUrl = yield* held(card.messageId, "https://cdn.example/draft-old.png");
        const widget = Option.getOrThrow(
          yield* h.repo.getWidget({ orgId, widgetId: AvalonWidgetId.make("w-draft") }),
        );
        yield* h.repo.updateWidget({
          ...widget,
          audience: "chat",
          state: choice("Send it as it is.") as never,
          expectedRevision: widget.revision,
          updatedAt: ISO_NOW,
        });
        assert.strictEqual(yield* status(draftUrl), 404, "card draft");
        assert.strictEqual(yield* status(cardUrl), 200, "card message's own picture");

        // A waiting address taken out of the words and held again by a card's draft still waits:
        // the url is signed from what is stored, not from the draft's own verdict.
        const waits = yield* post("msg-waits", "![w](https://cdn.example/waits.png)", true);
        yield* held(waits.messageId, "https://cdn.example/waits.png");
        yield* rewrite(waits.messageId, "Which one?");
        yield* h.sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class,
            type, revision, state_json, awaiting_json, updated_at)
          VALUES ('w-waits', ${orgId}, ${h.chatId}, ${waits.messageId}, 'native', 'choice', 1,
            ${JSON.stringify({ askId: "ask-clean", draft: "Send ![w](https://cdn.example/waits.png)" })},
            '[]', ${ISO_NOW})`;
        yield* h.sql`UPDATE avalon_messages SET widget_id = 'w-waits'
          WHERE org_id = ${orgId} AND message_id = ${waits.messageId}`;
        assert.deepStrictEqual(yield* issue(waits.messageId, "https://cdn.example/waits.png", {}), {
          address: "https://cdn.example/waits.png",
          load: "tap",
        });
        yield* held(waits.messageId, "https://cdn.example/waits.png");
      }),
  );

  it.live(
    "a rewrite of 5,000 messages in one statement marks every one, each by index, never a scan",
    () =>
      Effect.gen(function* () {
        const h = yield* makeHarness();
        const orgId = h.identity.owner.orgId;
        const first = yield* h.repo.insertMessage({
          orgId,
          chatId: h.chatId,
          messageId: AvalonMessageId.make("bulk-0"),
          audience: "chat",
          author: { _tag: "system" },
          kind: "system",
          body: "Paused ![p](https://cdn.example/bulk.png)",
          intent: null,
          mentions: [],
          replyTo: null,
          widgetId: null,
          floorRunId: null,
          status: "posted",
          sentBy: null,
          clientMessageId: null,
          createdAt: ISO_NOW,
          editedAt: null,
        });
        const columns = (yield* h.sql<{ name: string }>`PRAGMA table_info(avalon_messages)`).map(
          (column) => column.name,
        );
        const picked = columns
          .map((name) =>
            name === "message_id"
              ? `'bulk-' || n`
              : name === "seq"
                ? `seq + n`
                : name === "client_message_id"
                  ? "NULL"
                  : name,
          )
          .join(", ");
        yield* h.sql
          .unsafe(`WITH RECURSIVE count(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM count WHERE n < 4999)
        INSERT INTO avalon_messages (${columns.join(", ")})
        SELECT ${picked} FROM count, avalon_messages
        WHERE org_id = '${orgId}' AND message_id = '${first.messageId}'`);
        yield* h.sql`INSERT INTO avalon_message_outside_media
          (org_id, message_id, address, fetch_url, kind, host, load, position)
        SELECT org_id, message_id, 'https://cdn.example/bulk.png', 'https://cdn.example/bulk.png',
          'media', NULL, 'tap', 0
        FROM avalon_messages WHERE org_id = ${orgId} AND message_id LIKE 'bulk-%'
        ON CONFLICT DO NOTHING`;
        yield* h.sql`UPDATE avalon_messages SET body = 'Resumed.'
        WHERE org_id = ${orgId} AND message_id LIKE 'bulk-%'`;
        const live = yield* h.sql<{
          n: number;
        }>`SELECT count(*) AS n FROM avalon_message_outside_media
        WHERE org_id = ${orgId} AND message_id LIKE 'bulk-%' AND position >= 0`;
        assert.strictEqual(live[0]!.n, 0);
        for (const trigger of [
          "avalon_message_outside_media_words",
          "avalon_message_outside_media_draft",
        ]) {
          const [row] = yield* h.sql<{ sql: string }>`SELECT sql FROM sqlite_master
          WHERE type = 'trigger' AND name = ${trigger}`;
          const statement = /BEGIN\s+([\s\S]*?);\s*END$/
            .exec(row!.sql)![1]!
            .replaceAll("NEW.org_id", `'${orgId}'`)
            .replaceAll("NEW.message_id", "'bulk-1'");
          const plan = yield* h.sql.unsafe<{ detail: string }>(`EXPLAIN QUERY PLAN ${statement}`);
          assert.isTrue(
            plan.some((step) => /USING (COVERING )?INDEX|USING PRIMARY KEY/.test(step.detail)),
            `${trigger}: ${plan.map((step) => step.detail).join(" | ")}`,
          );
          assert.isFalse(
            plan.some((step) => /^SCAN /.test(step.detail)),
            `${trigger}: ${plan.map((step) => step.detail).join(" | ")}`,
          );
        }
      }),
  );
});
