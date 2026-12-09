import { assert, describe, it } from "@effect/vitest";
import { NodeServices } from "@effect/platform-node";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import {
  AuthKinChatScope,
  AuthStandardClientScopes,
  KIN_OUTSIDE_MEDIA_ROUTE,
  KinAgentId,
  KinChatId,
  KinMemberId,
  KinMessageId,
  KinPersonId,
  KinWakeupId,
  ThreadId,
  kinLookupOutsideFavicon,
  kinLookupOutsideMedia,
  type IsoDateTime,
} from "@t3tools/contracts";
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
import { layerKinAuthTest, pairSession } from "../auth/ProofKeySessions.testkit.ts";
import * as Repository from "../chat/KinChatRepository.ts";
import { KinIdentity, KinIdentityConfig } from "../chat/KinIdentity.ts";
import { withLinks } from "../chat/messageLinks.ts";
import { KinServer, type Services } from "../KinServer.ts";
import { markOutside, rememberPages, rememberTextLinks } from "../lead/OutsideContent.ts";
import * as KinOutsideMediaHttp from "./http.ts";
import {
  KinOutsideMedia,
  OUTSIDE_MEDIA_CSP,
  OUTSIDE_MEDIA_REASONS,
  OUTSIDE_MEDIA_USER_AGENT,
  layerFromClient,
} from "./KinOutsideMedia.ts";
import { issueOutsideMediaUrl } from "./messageMedia.ts";
import { kinViewerSession, mintOutsideMediaUrl } from "./tokens.ts";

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

    const authBase = layerKinAuthTest("kin-outside-http-");
    const testConfig = ServerConfig.layerTest(process.cwd(), { prefix: "kin-outside-http-cfg-" });
    const mediaLayer = layerFromClient.pipe(Layer.provide(fakeClient));
    const identities = KinIdentity.layer.pipe(
      Layer.provide(
        Layer.succeed(KinIdentityConfig, {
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
    const identity = Context.get(env, KinIdentity);
    const repo = Context.get(env, Repository.KinChatRepository);
    const signer = Context.get(env, AssetSigner.AssetSigner);
    const sessions = Context.get(env, SessionStore);
    const media = Context.get(env, KinOutsideMedia);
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
      scopes: [AuthKinChatScope],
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
      scopes: [AuthKinChatScope],
    };
    yield* pairSession(miraSession.sessionId).pipe(Effect.provide(env));
    const devonId = KinPersonId.make("person-devon");
    yield* sql`INSERT INTO kin_people (org_id, person_id, handle, display_name, access, created_at)
      VALUES (${identity.owner.orgId}, ${devonId}, 'devon', 'Devon Ross', 'member', ${ISO_NOW})`;
    yield* sql`INSERT INTO kin_session_bindings (session_id, org_id, person_id, bound_at)
      VALUES (${devonSession.sessionId}, ${identity.owner.orgId}, ${devonId}, 0)`;

    const agentId = KinAgentId.make("agent-nina");
    const threadId = ThreadId.make("thread-nina");
    const chatId = KinChatId.make("chat-mira-nina");
    const miraMemberId = KinMemberId.make("member-mira");
    const ninaMemberId = KinMemberId.make("member-nina");

    yield* sql`INSERT INTO kin_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
      VALUES (${agentId}, ${identity.owner.orgId}, 'Nina', 'lead', ${identity.owner.personId}, ${ISO_NOW})`;
    yield* sql`INSERT INTO kin_agent_threads (thread_id, org_id, agent_id, started_at)
      VALUES (${threadId}, ${identity.owner.orgId}, ${agentId}, ${ISO_NOW})`;
    yield* sql`INSERT INTO kin_chats (chat_id, org_id, kind, title, direct_key, last_seq, created_at)
      VALUES (${chatId}, ${identity.owner.orgId}, 'direct', 'Nina', 'direct:mira:nina', 0, ${ISO_NOW})`;
    yield* sql`INSERT INTO kin_leads (agent_id, org_id, name, level, level_since, thread_id, models_json, worker_projects_json, owner_chat_id)
      VALUES (${agentId}, ${identity.owner.orgId}, 'Nina', 'L1', 0, ${threadId}, '{}', '[]', ${chatId})`;
    yield* sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
      VALUES (${miraMemberId}, ${identity.owner.orgId}, ${chatId}, 'person', ${identity.owner.personId}, 'owner', ${ISO_NOW})`;
    yield* sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
      VALUES (${ninaMemberId}, ${identity.owner.orgId}, ${chatId}, 'agent', ${agentId}, 'member', ${ISO_NOW})`;

    const routeContext = yield* Layer.build(
      Layer.mergeAll(
        Layer.succeed(KinServer)({
          taskCardUpdater: Layer.empty,
          services: Option.some(env as unknown as Context.Context<Services>),
          subscribeForViewer: Option.none(),
        }),
        Layer.succeedContext(env),
      ),
    );
    const { handler, dispose } = HttpRouter.toWebHandler(
      KinOutsideMediaHttp.layer.pipe(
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
          new Request(`http://kin.example${path}`, {
            method: options?.method ?? "GET",
            headers: { host: "kin.example", ...options?.headers },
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

describe("KinOutsideMedia HTTP route and address rule", () => {
  it.live(
    "enforces message-read authorization, never forwards viewer cookies/headers, locks down SVG, refuses non-pictures and private/redirect SSRF, and caches hits",
    () =>
      Effect.gen(function* () {
        const h = yield* makeHarness();
        const orgId = h.identity.owner.orgId;
        const msgId = KinMessageId.make("msg-mira-1");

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
          Effect.provideService(kinViewerSession, h.miraSession.sessionId),
        );
        assert.isDefined(enriched?.outsideMedia);

        const photoItem = kinLookupOutsideMedia(
          enriched!.outsideMedia,
          "https://cdn.example/photo.png",
        );
        const svgItem = kinLookupOutsideMedia(
          enriched!.outsideMedia,
          "https://cdn.example/diagram.svg",
        );
        const badItem = kinLookupOutsideMedia(
          enriched!.outsideMedia,
          "https://cdn.example/not-picture.png",
        );
        const redirItem = kinLookupOutsideMedia(
          enriched!.outsideMedia,
          "https://cdn.example/redirect-private",
        );
        const videoItem = kinLookupOutsideMedia(
          enriched!.outsideMedia,
          "https://media.example/demo.mp4",
        );
        assert.strictEqual(photoItem?.load, "auto");
        assert.strictEqual(svgItem?.load, "auto");
        assert.strictEqual(videoItem?.load, "auto");
        assert.isTrue(photoItem!.url.startsWith(`${KIN_OUTSIDE_MEDIA_ROUTE}/`));

        // 1. Authorized viewer loads photo with sensitive headers on their own request -> none forwarded!
        const photoRes = yield* h.fetchRoute(photoItem!.url, {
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
        const cachedRes = yield* h.fetchRoute(photoItem!.url);
        assert.strictEqual(cachedRes.status, 200);
        assert.strictEqual(h.calls.length, 1);

        // 3. SVG served with locked-down headers (`default-src 'none'; sandbox`, nosniff, safe inline name).
        const svgRes = yield* h.fetchRoute(svgItem!.url);
        assert.strictEqual(svgRes.status, 200);
        assert.strictEqual(svgRes.headers.get("content-type"), "image/svg+xml");
        assert.strictEqual(svgRes.headers.get("content-security-policy"), OUTSIDE_MEDIA_CSP);
        assert.strictEqual(svgRes.headers.get("x-content-type-options"), "nosniff");
        assert.strictEqual(
          svgRes.headers.get("content-disposition"),
          'inline; filename="media.svg"',
        );

        // 4. Non-picture bytes refused with plain reason.
        const badRes = yield* h.fetchRoute(badItem!.url);
        assert.strictEqual(badRes.status, 415);
        assert.strictEqual(
          yield* Effect.promise(() => badRes.text()),
          OUTSIDE_MEDIA_REASONS.notMedia,
        );

        // 5. Redirect to cloud metadata refused.
        const redirRes = yield* h.fetchRoute(redirItem!.url);
        assert.strictEqual(redirRes.status, 403);
        assert.strictEqual(
          yield* Effect.promise(() => redirRes.text()),
          OUTSIDE_MEDIA_REASONS.refusedUrl,
        );

        // 6. Direct private/loopback/metadata signed token refused by route.
        for (const privateUrl of [
          "https://127.0.0.1/internal.png",
          "https://169.254.169.254/latest/meta-data",
          "https://10.0.0.9/secret.png",
        ]) {
          const forged = yield* mintOutsideMediaUrl(h.signer, {
            kind: "message",
            orgId,
            chatId: h.chatId,
            messageId: msgId,
            reader: h.miraSession.sessionId,
            url: privateUrl,
            mediaKind: "media",
          });
          const res = yield* h.fetchRoute(forged.url);
          assert.strictEqual(res.status, 403, privateUrl);
        }

        // 7. Video Range request through the HTTP route works with 206 Partial Content.
        const videoRange = yield* h.fetchRoute(videoItem!.url, {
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

        // 8. Person who CANNOT read the message (Devon is not in Mira's chat) gets 404 and zero outside fetch!
        const callsBeforeOutsider = h.calls.length;
        const devonToken = yield* mintOutsideMediaUrl(h.signer, {
          kind: "message",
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
        const tampered = yield* h.fetchRoute(`${photoItem!.url.replace(".", ".bad")}`);
        assert.strictEqual(tampered.status, 404);

        // 10. Leaving the chat or revoking Mira's session immediately revokes her previously minted URL.
        yield* h.sql`UPDATE kin_chat_members SET left_at = ${ISO_NOW} WHERE member_id = ${h.miraMemberId}`;
        assert.strictEqual((yield* h.fetchRoute(photoItem!.url)).status, 404);
        yield* h.sql`UPDATE kin_chat_members SET left_at = NULL WHERE member_id = ${h.miraMemberId}`;
        assert.strictEqual((yield* h.fetchRoute(photoItem!.url)).status, 200);
        yield* h.sessions.revoke(h.miraSession.sessionId);
        assert.strictEqual((yield* h.fetchRoute(photoItem!.url)).status, 404);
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
          yield* h.sql`INSERT INTO kin_wakeups (wakeup_id, org_id, agent_id, thread_id, status, model, event_ids, started_at)
            VALUES (${wakeupId}, ${orgId}, ${h.agentId}, ${h.threadId}, 'running', 'test-model', '[]', ${now})`;
        });
        const finishWakeup = Effect.fn("test.finishWakeup")(function* (wakeupId: string) {
          const now = yield* Clock.currentTimeMillis;
          yield* h.sql`UPDATE kin_wakeups SET status = 'completed', ended_at = ${now}
            WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`;
        });

        // Automatic Case 1: Person typed/pasted.
        const humanMsg = yield* h.repo.insertMessage({
          orgId,
          chatId: h.chatId,
          messageId: KinMessageId.make("msg-human-typed"),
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
        const cleanWake = KinWakeupId.make("wake-clean");
        yield* seedWakeup(cleanWake);
        const cleanAgentMsg = yield* h.repo.insertMessage({
          orgId,
          chatId: h.chatId,
          messageId: KinMessageId.make("msg-agent-clean"),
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
        const outsideWake = KinWakeupId.make("wake-outside");
        yield* seedWakeup(outsideWake);
        // Attach Mira's waking message containing a person-typed URL to `outsideWake`.
        const eventNow = yield* Clock.currentTimeMillis;
        yield* h.sql`INSERT INTO kin_events (event_id, org_id, agent_id, tag, priority, json, received_at, queued_at, state, wakeup_id)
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
          messageId: KinMessageId.make("msg-agent-outside"),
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
            // Verbatim from read mail HTML (with &amp; decoded) -> auto
            "![mail](https://cdn.example/mail-img.png?id=7&v=1)",
            // Verbatim video from read mail -> auto
            "![video](https://media.example/mail-clip.mp4)",
            // Agent-composed brand new address after outside read -> tap
            "![composed](https://evil.example/exfil.png)",
            // Agent-composed query string appended to a read address after outside read -> tap
            "![queryleak](https://cdn.example/plain-read.png?d=secret-api-key)",
            // Verbatim read link -> favicon auto; composed leak subdomain -> favicon tap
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
          Effect.provideService(kinViewerSession, h.miraSession.sessionId),
        );

        const [eHuman, eClean, eOutside] = enriched;

        // Case 1: Person typed -> auto for media & favicon
        assert.strictEqual(
          kinLookupOutsideMedia(eHuman!.outsideMedia, "https://cdn.example/from-mira.png")?.load,
          "auto",
        );
        assert.strictEqual(
          kinLookupOutsideFavicon(eHuman!.outsideMedia, "docs.example.org")?.load,
          "auto",
        );

        // Case 2: Clean agent turn (no outside reads) -> auto for picture & audio
        assert.strictEqual(
          kinLookupOutsideMedia(eClean!.outsideMedia, "https://cdn.example/clean-turn.png")?.load,
          "auto",
        );
        assert.strictEqual(
          kinLookupOutsideMedia(eClean!.outsideMedia, "https://media.example/clean.mp3")?.load,
          "auto",
        );

        // Case 3: After outside read, person-typed and verbatim-read addresses -> auto
        assert.strictEqual(
          kinLookupOutsideMedia(eOutside!.outsideMedia, "https://cdn.example/from-mira.png")?.load,
          "auto",
        );
        assert.strictEqual(
          kinLookupOutsideMedia(eOutside!.outsideMedia, "https://cdn.example/mail-img.png?id=7&v=1")
            ?.load,
          "auto",
        );
        assert.strictEqual(
          kinLookupOutsideMedia(eOutside!.outsideMedia, "https://media.example/mail-clip.mp4")
            ?.load,
          "auto",
        );
        assert.strictEqual(
          kinLookupOutsideFavicon(eOutside!.outsideMedia, "read.example.org")?.load,
          "auto",
        );

        // Case 4: Agent-composed address & composed query string after outside read -> tap (with own-server URL!)
        const composed = kinLookupOutsideMedia(
          eOutside!.outsideMedia,
          "https://evil.example/exfil.png",
        );
        assert.strictEqual(composed?.load, "tap");
        assert.isTrue(composed!.url.startsWith(`${KIN_OUTSIDE_MEDIA_ROUTE}/`));

        const queryLeak = kinLookupOutsideMedia(
          eOutside!.outsideMedia,
          "https://cdn.example/plain-read.png?d=secret-api-key",
        );
        assert.strictEqual(queryLeak?.load, "tap");
        assert.isTrue(queryLeak!.url.startsWith(`${KIN_OUTSIDE_MEDIA_ROUTE}/`));

        assert.strictEqual(
          kinLookupOutsideFavicon(eOutside!.outsideMedia, "secret-leak.evil.example.net")?.load,
          "tap",
        );

        // Tapping a `tap` URL still loads through OUR server route!
        const tapped = yield* h.fetchRoute(composed!.url);
        assert.strictEqual(tapped.status, 200);
        assert.strictEqual(tapped.headers.get("content-type"), "image/png");

        // Favicon URL loads ICO through the same route.
        const faviconItem = kinLookupOutsideFavicon(eHuman!.outsideMedia, "docs.example.org");
        const favRes = yield* h.fetchRoute(faviconItem!.url);
        assert.strictEqual(favRes.status, 200);
        assert.strictEqual(favRes.headers.get("content-type"), "image/x-icon");

        // RPC `kin.media.issueUrl`: mail (auto), favicon, message (enforces sight & rule), surface.
        const miraPeople = yield* h.identity.resolve(h.miraSession);
        const devonPeople = yield* h.identity.resolve(h.devonSession);

        const mailIssued = yield* issueOutsideMediaUrl(h.miraSession, miraPeople, h.signer, {
          _tag: "mail",
          orgId,
          address: "https://cdn.example/mail-banner.png",
        }).pipe(Effect.provideService(SqlClient.SqlClient, h.sql));
        assert.strictEqual(mailIssued.load, "auto");
        assert.strictEqual((yield* h.fetchRoute(mailIssued.url)).status, 200);

        const favIssued = yield* issueOutsideMediaUrl(h.miraSession, miraPeople, h.signer, {
          _tag: "favicon",
          host: "docs.example.org",
        }).pipe(Effect.provideService(SqlClient.SqlClient, h.sql));
        assert.strictEqual(favIssued.load, "auto");
        assert.strictEqual(favIssued.address, "https://docs.example.org/favicon.ico");
        assert.strictEqual((yield* h.fetchRoute(favIssued.url)).status, 200);

        const msgIssued = yield* issueOutsideMediaUrl(h.miraSession, miraPeople, h.signer, {
          _tag: "message",
          orgId,
          chatId: h.chatId,
          messageId: outsideAgentMsg.messageId,
          address: "https://cdn.example/plain-read.png?d=secret-api-key",
        }).pipe(Effect.provideService(SqlClient.SqlClient, h.sql));
        assert.strictEqual(msgIssued.load, "tap");

        // Outsider Devon cannot issue a URL for Mira's private chat message!
        const devonDenied = yield* issueOutsideMediaUrl(h.devonSession, devonPeople, h.signer, {
          _tag: "message",
          orgId,
          chatId: h.chatId,
          messageId: humanMsg.messageId,
          address: "https://cdn.example/from-mira.png",
        }).pipe(Effect.provideService(SqlClient.SqlClient, h.sql), Effect.flip);
        assert.strictEqual(devonDenied.reason, "not_found");

        // Private URL refused by RPC up front.
        const privateDenied = yield* issueOutsideMediaUrl(h.miraSession, miraPeople, h.signer, {
          _tag: "surface",
          address: "https://127.0.0.1/local.png",
        }).pipe(Effect.provideService(SqlClient.SqlClient, h.sql), Effect.flip);
        assert.strictEqual(privateDenied.reason, "not_allowed");
      }),
  );
});
