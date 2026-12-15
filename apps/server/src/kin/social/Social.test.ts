import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  AuthKinChatScope,
  AuthSessionId,
  EnvironmentId,
  KIN_SOCIAL_PACK_CARD,
  KIN_SOCIAL_WEEK_CARD,
  KinAgentId,
  KinChatError,
  KinChatId,
  type KinAttachment,
  KinMemberId,
  KinPersonId,
  KinSocialPackCard,
  KinSocialWeekCard,
  KinWidgetId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as TestClock from "effect/testing/TestClock";

import {
  createPendingAttachmentId,
  parseAttachmentFileExtension,
  resolveAttachmentPathById,
} from "../../attachmentStore.ts";
import { recordTestUploadOwner, testUploadOwner } from "../../assets/AttachmentUpload.testkit.ts";
import * as DocumentText from "../../provider/DocumentText.ts";
import * as AttachmentStore from "../chat/KinAttachmentStore.ts";
import { authorizeAttachmentRead } from "../chat/attachmentAccess.ts";
import { ServerConfig } from "../../config.ts";
import type { McpInvocationScope } from "../../mcp/McpInvocationContext.ts";
import * as Chat from "../chat/KinChatService.ts";
import { KinIdentity } from "../chat/KinIdentity.ts";
import { KinChatRepository } from "../chat/KinChatRepository.ts";
import { recordAudience, turnAudience } from "../lead/Audience.ts";
import { directKey } from "../lead/LeadAccess.ts";
import { toolAdmitted } from "../lead/SharedTools.ts";
import { KinConnectionSecrets } from "../connections/ConnectionSecrets.ts";
import { KinDocRenderer } from "../gendocs/render.ts";
import {
  APPROVED_REFUSAL,
  approvedRefusal,
  POST_ALONE,
  POST_FIRST,
} from "../lead/approvedDraft.ts";
import { outsideStamp, stampReads } from "../lead/OutsideContent.ts";
import { approvalDedupeKey, approvalEventId } from "../questions/approval.ts";
import { fixture, orgId, seed } from "../triggers/routines.testkit.ts";
import { type FakeZernio, makeFakeZernio, memoryStore } from "./FakeZernio.ts";
import { KinSocial, layer as socialLayer } from "./SocialService.ts";
import { postsOfCard } from "./rows.ts";
import { payloadHashOf } from "../operations/ActionGateway.ts";
import { socialSeatThread } from "./seat.ts";
import { socialRules } from "./instructions.ts";
import { KinSealed } from "../replay/sealed.ts";

// An invented agency on a local fake Zernio: nothing leaves the process, time is the TestClock.
const NOW = Date.parse("2026-11-16T09:00:00.000Z");
const DAY = 86_400_000;
const owner = KinPersonId.make(`owner-${orgId}`);
const lead = KinAgentId.make(`lead-${orgId}`);
const person = (personId: KinPersonId) => [{ _tag: "person" as const, orgId, personId }];
const asOwner = person(owner);
const decodeWeek = Schema.decodeUnknownSync(Schema.fromJsonString(KinSocialWeekCard));
const decodeWeekResult = Schema.decodeUnknownSync(Schema.Struct({ cardId: KinWidgetId }));
const decodePack = Schema.decodeUnknownSync(Schema.fromJsonString(KinSocialPackCard));
const isKinError = Schema.is(KinChatError);
const PICTURE = "kin-00000000-0000-4000-8000-0000000000aa-png";

const scope: McpInvocationScope = {
  environmentId: EnvironmentId.make("fixture"),
  requestNamespace: "fixture",
  issuedAt: 0,
  capabilities: new Set(),
  client: undefined,
  thread: {
    threadId: ThreadId.make("social-thread"),
    providerSessionId: "fixture",
    providerInstanceId: ProviderInstanceId.make("claude"),
  },
};

let clock = NOW;
const harness = (renderer: Layer.Layer<never> = Layer.empty) => {
  clock = NOW;
  const fake = makeFakeZernio(memoryStore(), () => clock);
  const keys = new Map<string, Redacted.Redacted<string>>();
  // What runs before each key is stored, so a test can hold saves there.
  const keySave = { before: Effect.void as Effect.Effect<void> };
  // Optional hook before each HTTP call so a test can pace or stall a streaming upload.
  const beforeFetch = {
    run: undefined as
      | ((request: Request, next: (request: Request) => Promise<Response>) => Promise<Response>)
      | undefined,
  };
  // Optional hook after each HTTP response so a test can interleave between provider cancel and DB update.
  const afterFetch = {
    run: undefined as ((request: Request, response: Response) => Promise<void> | void) | undefined,
  };
  const secrets = Layer.mock(KinConnectionSecrets)({
    getSocialKey: (groupId) => Effect.succeed(Option.fromNullishOr(keys.get(groupId))),
    setSocialKey: (groupId, key) =>
      keySave.before.pipe(Effect.andThen(Effect.sync(() => void keys.set(groupId, key)))),
    removeSocialKey: (groupId) => Effect.sync(() => void keys.delete(groupId)),
  });
  const identity = Layer.mock(KinIdentity)({
    owner: { _tag: "person", orgId, personId: owner },
    isAgentThread: () => true,
    isLeadThread: () => true,
    resolveAgent: () =>
      Effect.succeed({
        _tag: "agent" as const,
        orgId,
        agentId: lead,
        ownerPersonId: owner,
        threadId: ThreadId.make("social-thread"),
      }),
  });
  const fakeFetch = fake.handle(() =>
    Promise.reject(new Error("Only the fake Zernio answers here.")),
  );
  const http = FetchHttpClient.layer.pipe(
    Layer.provide(
      Layer.succeed(
        FetchHttpClient.Fetch,
        Object.assign(
          async (input: string | URL | Request, init?: RequestInit) => {
            const request = new Request(input, init);
            const response =
              beforeFetch.run !== undefined
                ? await beforeFetch.run(request, fakeFetch)
                : await fakeFetch(request);
            if (afterFetch.run !== undefined) await afterFetch.run(request, response);
            return response;
          },
          { preconnect() {} },
        ) satisfies typeof globalThis.fetch,
      ),
    ),
  );
  const layer = socialLayer.pipe(
    Layer.provideMerge(Layer.mergeAll(secrets, identity, http, renderer)),
    Layer.provideMerge(fixture()),
    Layer.provide(AttachmentStore.layer.pipe(Layer.provide(DocumentText.layer))),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "kin-social-" })),
    Layer.provideMerge(NodeServices.layer),
  );
  // The clock is set before the layer starts, so its scheduler loop never replays 56 years.
  const run = <A, E>(body: Effect.Effect<A, E, Layer.Success<typeof layer>>) =>
    Effect.gen(function* () {
      yield* at(NOW);
      return yield* body.pipe(Effect.provide(layer));
    });
  return { fake, run, keys, keySave, beforeFetch, afterFetch };
};

/** The time on Kin's clock and the fake service's, together. */
const at = (ms: number) =>
  Effect.gen(function* () {
    clock = ms;
    yield* TestClock.setTime(ms);
  });

/** The seeded org, its Social lead mid-turn, two clients and a picture sent in the chat. */
const setUp = Effect.gen(function* () {
  yield* seed();
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE kin_leads SET domain = 'social', thread_id = 'social-thread'
    WHERE org_id = ${orgId} AND agent_id = ${lead}`;
  yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at)
    VALUES ('mate', ${orgId}, 'mate', 'Meera', '2026-11-01T00:00:00.000Z')`;
  yield* sql`INSERT INTO kin_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at,
      status, event_ids)
    VALUES ('turn-1', ${orgId}, ${lead}, 'social-thread', 'test', ${NOW}, 'running', '[]')`;
  yield* sql`INSERT INTO kin_events (event_id, org_id, agent_id, tag, priority, json,
      received_at, queued_at, state, wakeup_id)
    VALUES ('social-routine', ${orgId}, ${lead}, 'routine', 'P1', '{}', 0, 0, 'claimed', 'turn-1')`;
  const turn = { orgId, agentId: lead, wakeupId: "turn-1" };
  yield* recordAudience(turn, yield* turnAudience(turn));
  yield* sql`INSERT INTO kin_registers (org_id, register_id, name, key_prefix, created_at)
    VALUES (${orgId}, 'clients', 'Clients', 'C', 0)`;
  yield* sql`INSERT INTO kin_records (org_id, record_id, register_id, key, title, owner_kind,
      owner_id, created_by_kind, origin_key, created_at, updated_at, fields_json)
    VALUES (${orgId}, 'rec_lumen', 'clients', 'C-1', 'Lumen Studio', 'person', ${owner}, 'person',
        'c1', 0, 0, '{}'),
      (${orgId}, 'rec_north', 'clients', 'C-2', 'Northwind Bakery', 'person', ${owner}, 'person',
        'c2', 0, 0, '{}')`;
  // A picture the owner sent in his chat with Social.
  const { attachmentsDir } = yield* ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  yield* fs.makeDirectory(attachmentsDir, { recursive: true });
  yield* fs.writeFile(`${attachmentsDir}/${PICTURE}.png`, new Uint8Array(2048).fill(7));
  const attachments = JSON.stringify([
    { type: "image", id: PICTURE, name: "launch.png", mimeType: "image/png", sizeBytes: 2048 },
  ]);
  yield* sql`INSERT INTO kin_messages (message_id, org_id, chat_id, seq, author_kind, author_person_id,
      author_member_id, author_role, kind, body, mentions_json, status, created_at, attachments_json)
    VALUES ('pic-msg', ${orgId}, ${`chat-${orgId}`}, 1, 'human', ${owner}, ${`owner-member-${orgId}`},
      'owner', 'text', 'for the launch', '[]', 'posted', '2026-11-16T08:00:00.000Z', ${attachments})`;
  yield* sql`UPDATE kin_chats SET last_seq = 1 WHERE chat_id = ${`chat-${orgId}`}`;
  yield* sql`INSERT INTO kin_message_attachments (attachment_id, org_id, chat_id, message_id)
    VALUES (${PICTURE}, ${orgId}, ${`chat-${orgId}`}, 'pic-msg')`;
});

const connectGroup = (
  fake: FakeZernio,
  input: { readonly kind: "own" | "client"; readonly clientId?: string },
  profile: Parameters<FakeZernio["addProfile"]>[0],
) =>
  Effect.gen(function* () {
    const social = yield* KinSocial;
    const made = fake.addProfile(profile);
    const check = yield* social.check(asOwner, {
      orgId,
      kind: input.kind,
      clientId: input.clientId,
      key: Redacted.make(made.key),
    });
    const view = yield* social.connect(asOwner, { orgId, checkId: check.checkId });
    return { made, check, view };
  });

const OWN = {
  name: "Invented Co",
  accounts: [
    { platform: "instagram", username: "inventedco", displayName: "Invented Co" },
    { platform: "linkedin", username: "invented-co", displayName: "Invented Co" },
    { platform: "twitter", username: "inventedco", displayName: "Invented Co" },
  ],
};
const LUMEN = {
  name: "Lumen Studio",
  accounts: [{ platform: "instagram", username: "lumen.studio", displayName: "Lumen Studio" }],
};

const weekCard = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ widgetId: string; revision: number; state: string }>`SELECT
      widget_id AS "widgetId", revision, state_json AS state FROM kin_widgets
    WHERE org_id = ${orgId} AND type = ${KIN_SOCIAL_WEEK_CARD} ORDER BY rowid`;
  return rows.map((row) => ({ ...row, card: decodeWeek(row.state) }));
});

const tap = (
  card: { readonly widgetId: string; readonly revision: number },
  actionId: string,
  value: unknown,
  who: KinPersonId = owner,
) =>
  Effect.gen(function* () {
    const chat = yield* Chat.KinChatService;
    return yield* chat.act(
      { _tag: "person", orgId, personId: who },
      {
        widgetId: KinWidgetId.make(card.widgetId),
        revision: card.revision,
        actionId,
        value,
        clientActionId: `${card.widgetId}:${actionId}:${card.revision}:${String(value)}`,
      },
    );
  });

const failure = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.asVoid,
    Effect.flip,
    Effect.map((error) => (isKinError(error) ? error.message : String(error))),
  );

const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));

it.effect("connects groups only with a key limited to one profile, owner-level only", () => {
  const { fake, run, keys, keySave } = harness();
  return run(
    Effect.gen(function* () {
      yield* setUp;
      const social = yield* KinSocial;
      const whole = fake.addProfile({ ...OWN, wholeWorkspace: true });
      assert.match(
        yield* failure(
          social.check(asOwner, { orgId, kind: "own", key: Redacted.make(whole.key) }),
        ),
        /whole Zernio workspace/,
      );
      assert.match(
        yield* failure(
          social.check(person(KinPersonId.make("mate")), {
            orgId,
            kind: "own",
            key: Redacted.make(whole.key),
          }),
        ),
        /owner/,
      );
      assert.match(
        yield* failure(
          social.check(asOwner, { orgId, kind: "own", key: Redacted.make("sk_wrong") }),
        ),
        /./,
      );
      // Two checks of one profile, for two groups, pass; both saves then run at once and are
      // held where each stores its key, past any read before it. Exactly one binding lands.
      const sharedMade = fake.addProfile({ ...OWN, name: "Invented Shared" });
      const raced = yield* Effect.forEach(
        [{ kind: "own" as const }, { kind: "client" as const, clientId: "rec_north" }],
        (group) => social.check(asOwner, { orgId, ...group, key: Redacted.make(sharedMade.key) }),
      );
      const bothHeld = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      let held = 0;
      keySave.before = Effect.gen(function* () {
        held += 1;
        if (held === 2) yield* Deferred.succeed(bothHeld, undefined);
        yield* Deferred.await(release);
      });
      const saves = yield* Effect.forEach(
        raced,
        (one) =>
          failure(social.connect(asOwner, { orgId, checkId: one.checkId })).pipe(Effect.option),
        { concurrency: "unbounded" },
      ).pipe(Effect.forkChild);
      yield* Deferred.await(bothHeld);
      keySave.before = Effect.void;
      yield* Deferred.succeed(release, undefined);
      const refusals = (yield* Fiber.join(saves)).flatMap((one) => Option.toArray(one));
      const sql = yield* SqlClient.SqlClient;
      const bound = yield* sql<{ groupId: string; label: string }>`SELECT g.group_id AS "groupId",
          COALESCE(r.title, 'Our own') AS label
        FROM kin_social_groups g LEFT JOIN kin_records r ON r.record_id = g.party_id
        WHERE g.org_id = ${orgId} AND g.profile_id = ${sharedMade.profileId}
          AND g.removed_at IS NULL`;
      assert.strictEqual(bound.length, 1, "one live binding of the profile");
      assert.deepEqual(refusals, [
        `That profile is already connected as ${bound[0]!.label}. One profile is one group.`,
      ]);
      assert.deepEqual([...keys.keys()], [bound[0]!.groupId], "the refused save keeps no key");
      // The database refuses a second live binding, new or moved by a reconnection.
      const refused = <A>(statement: Effect.Effect<A, SqlError.SqlError>) =>
        statement.pipe(
          Effect.match({ onFailure: (error) => String(error.cause), onSuccess: () => "saved" }),
        );
      assert.match(
        yield* refused(sql`INSERT INTO kin_social_groups (org_id, group_id, party_id, service,
            profile_id, accounts_json, created_at)
          SELECT org_id, 'sg_copy', 'rec_lumen', service, profile_id, accounts_json, created_at
          FROM kin_social_groups WHERE group_id = ${bound[0]!.groupId}`),
        /UniqueViolation/,
      );
      yield* sql`INSERT INTO kin_social_groups (org_id, group_id, party_id, service, profile_id,
          accounts_json, created_at)
        SELECT org_id, 'sg_other', 'rec_lumen', service, 'other-profile', accounts_json, created_at
        FROM kin_social_groups WHERE group_id = ${bound[0]!.groupId}`;
      assert.match(
        yield* refused(sql`UPDATE kin_social_groups SET profile_id = ${sharedMade.profileId}
          WHERE group_id = 'sg_other'`),
        /UniqueViolation/,
      );
      yield* sql`DELETE FROM kin_social_groups WHERE group_id = 'sg_other'`;
      yield* social.remove(asOwner, { orgId, groupId: bound[0]!.groupId });
      // Two checks of one profile, for two groups, pass before either is saved; the second is refused.
      const ownMade = fake.addProfile(OWN);
      const ownCheck = yield* social.check(asOwner, {
        orgId,
        kind: "own",
        key: Redacted.make(ownMade.key),
      });
      const northCheck = yield* social.check(asOwner, {
        orgId,
        kind: "client",
        clientId: "rec_north",
        key: Redacted.make(ownMade.key),
      });
      yield* social.connect(asOwner, { orgId, checkId: ownCheck.checkId });
      assert.match(
        yield* failure(social.connect(asOwner, { orgId, checkId: northCheck.checkId })),
        /already connected as Our own/,
      );
      assert.deepEqual(
        ownCheck.accounts.map((one) => [one.platform, one.name]),
        [
          ["instagram", "Invented Co"],
          ["linkedin", "Invented Co"],
          ["twitter", "Invented Co"],
        ],
      );
      const lumen = yield* connectGroup(fake, { kind: "client", clientId: "rec_lumen" }, LUMEN);
      assert.deepEqual(
        lumen.view.groups.map((group) => [group.kind, group.label, group.accounts.length]),
        [
          ["own", "Our own", 3],
          ["client", "Lumen Studio", 1],
        ],
      );
      assert.deepEqual(
        lumen.view.clients.map((one) => one.label),
        ["Northwind Bakery"],
      );
      // The same profile can't be a second group.
      assert.match(
        yield* failure(
          social.check(asOwner, {
            orgId,
            kind: "client",
            clientId: "rec_north",
            key: Redacted.make(lumen.made.key),
          }),
        ),
        /already connected as Lumen Studio/,
      );
      const group = lumen.view.groups.find((one) => one.kind === "client")!;
      const link = yield* social.link(asOwner, {
        orgId,
        groupId: group.groupId,
        platform: "tiktok",
      });
      assert.match(link.note, /Send this to Lumen Studio yourself/);
      assert.isTrue(link.url.startsWith("https://"));
      // A dead key shows on its row, with how to fix it.
      fake.expireKey(lumen.made.key);
      const after = yield* social.refresh(asOwner, { orgId, groupId: group.groupId });
      assert.isNotNull(after.groups.find((one) => one.groupId === group.groupId)?.problem);
      // A new key for the client's row, as the row's form sends it: its group, no client named.
      fake.expireKey(lumen.made.key, false);
      const again = yield* social.check(asOwner, {
        orgId,
        kind: "client",
        groupId: group.groupId,
        key: Redacted.make(lumen.made.key),
      });
      assert.equal(again.label, "Lumen Studio");
      const fixed = yield* social.connect(asOwner, { orgId, checkId: again.checkId });
      assert.isNull(fixed.groups.find((one) => one.groupId === group.groupId)?.problem);
    }),
  );
});

it.effect(
  "drafts, one Confirm, Undo, posting, a failure and its retry, at most once across restarts",
  () => {
    const { fake, run, beforeFetch } = harness();
    return run(
      Effect.gen(function* () {
        yield* setUp;
        const social = yield* KinSocial;
        const sql = yield* SqlClient.SqlClient;
        const own = yield* connectGroup(fake, { kind: "own" }, OWN);
        yield* connectGroup(fake, { kind: "client", clientId: "rec_lumen" }, LUMEN);
        const [ig, li, x] = fake.accountsOf(own.made.profileId);
        const lumenIg = fake.load().accounts.find((one) => one.username === "lumen.studio")!;
        fake.addPast([
          {
            accountId: ig!.accountId,
            platform: "instagram",
            content: "Behind the scenes 🎬",
            publishedAt: iso(NOW - 3 * DAY),
            mediaType: "reel",
            likes: 120,
            comments: 14,
            saves: 30,
            shares: 9,
            reach: 2400,
          },
          {
            accountId: li!.accountId,
            platform: "linkedin",
            content: "We hired!",
            publishedAt: iso(NOW - 2 * DAY),
            mediaType: "text",
            likes: 40,
            comments: 3,
            saves: 0,
            shares: 2,
            reach: 900,
          },
        ]);

        // Each explicit read fetches fresh data from the service.
        const read = (yield* social.read(scope, { group: "our own" })) as {
          groups: ReadonlyArray<{ posts: ReadonlyArray<{ caption: string }>; cost?: string }>;
        };
        assert.equal(read.groups[0]!.posts[0]!.caption, "Behind the scenes 🎬");
        assert.match(read.groups[0]!.cost ?? "", /X/);
        yield* social.read(scope, { group: "our own" });
        assert.lengthOf(
          fake.load().calls.filter((call) => call === "GET /analytics"),
          2,
        );

        // A draft can't name another group's account, and Instagram needs a picture.
        assert.match(
          yield* failure(
            social.draft(scope, {
              group: "our own",
              account: lumenIg.accountId,
              caption: "Wrong place",
              at: iso(NOW + DAY),
            }),
          ),
          /can't go to another group's account/,
        );
        assert.match(
          yield* failure(
            social.draft(scope, {
              group: "our own",
              account: "instagram",
              caption: "No picture",
              at: iso(NOW + DAY),
            }),
          ),
          /picture|image|video/i,
        );
        const drafts = [
          { account: ig!.accountId, caption: "Launch day 🚀", media: PICTURE, day: 1 },
          { account: li!.accountId, caption: "What we learned this year", day: 2 },
          { account: x!.accountId, caption: "Ship it 🛳️", day: 3 },
          { account: ig!.accountId, caption: "Team lunch 🍜", media: PICTURE, day: 4 },
          { account: li!.accountId, caption: "Hiring a designer", day: 5 },
        ];
        const ids: Array<string> = [];
        for (const one of drafts) {
          const made = (yield* social.draft(scope, {
            group: "our own",
            account: one.account,
            caption: one.caption,
            media: one.media,
            at: iso(NOW + one.day * DAY),
          })) as { postId: string };
          ids.push(made.postId);
        }
        yield* social.draft(scope, {
          group: "Lumen Studio",
          account: "instagram",
          caption: "New lamps ✨",
          media: PICTURE,
          at: iso(NOW + DAY),
        });
        yield* social.week(scope, { group: "our own" });
        yield* social.week(scope, { group: "Lumen Studio" });
        const [ownCard, lumenCard] = yield* weekCard;
        assert.lengthOf(ownCard!.card.posts, 5);
        assert.isNull(ownCard!.card.clientReview);
        assert.deepEqual(
          lumenCard!.card.posts.map((post) => post.account.name),
          ["Lumen Studio"],
        );
        // Nothing reaches the service before Confirm.
        assert.lengthOf(fake.load().posts, 0);

        // A client's card needs no client-OK switch, only the owner's Confirm tap.
        const [, lumen] = yield* weekCard;
        assert.match(yield* failure(tap(lumen!, "client_ok", true)), /Unknown card action/);
        yield* social.runDue;
        assert.lengthOf(fake.load().posts, 0);
        yield* tap(lumen!, "confirm", lumen!.card.digest);
        yield* social.runDue;
        assert.deepEqual(
          fake.load().posts.map((post) => post.accountId),
          [lumenIg.accountId],
        );

        // Only the owner's side taps; a member's tap is refused.
        assert.match(
          yield* failure(tap(ownCard!, "remove", ids[4], KinPersonId.make("mate"))),
          /./,
        );
        yield* tap(ownCard!, "remove", ids[4]);
        let [card] = yield* weekCard;
        assert.equal(card!.card.posts.find((post) => post.postId === ids[4])?.state, "removed");
        // A Confirm signs exactly what the card shows.
        assert.match(yield* failure(tap(card!, "confirm", ownCard!.card.digest)), /changed/);
        yield* tap(card!, "confirm", card!.card.digest);
        yield* social.runDue;
        [card] = yield* weekCard;
        assert.deepEqual(
          card!.card.posts.map((post) => post.state),
          ["scheduled", "scheduled", "scheduled", "scheduled", "removed"],
        );
        assert.lengthOf(fake.load().posts, 5);
        assert.isTrue(fake.load().posts.every((post) => post.idempotencyKey !== null));
        // The removed post was never sent.
        assert.isFalse(fake.load().posts.some((post) => post.content === "Hiring a designer"));

        // A restart after the call but before Kin saved the answer doesn't post twice.
        yield* sql`UPDATE kin_social_posts SET state = 'scheduling', service_post_id = NULL
        WHERE post_id = ${ids[1]!}`;
        yield* social.runDue;
        assert.lengthOf(fake.load().posts, 5);
        // And after Kin saved the service's id but not its state: read, not sent again.
        yield* sql`UPDATE kin_social_posts SET state = 'scheduling' WHERE post_id = ${ids[0]!}`;
        yield* social.runDue;
        [card] = yield* weekCard;
        assert.equal(card!.card.posts.find((post) => post.postId === ids[0])?.state, "scheduled");
        assert.lengthOf(fake.load().posts, 5);

        // Undo before it goes out cancels it at the service.
        [card] = yield* weekCard;
        yield* tap(card!, "undo", ids[2]);
        yield* social.runDue;
        [card] = yield* weekCard;
        assert.equal(card!.card.posts.find((post) => post.postId === ids[2])?.state, "cancelled");
        assert.lengthOf(fake.load().posts, 4);

        // Three go out; one fails on the platform, says why, and Retry posts it.
        fake.failNext(li!.accountId, "LinkedIn refused the post: duplicate content.");
        yield* at(NOW + 5 * DAY);
        yield* social.runDue;
        [card] = yield* weekCard;
        const states = new Map(card!.card.posts.map((post) => [post.postId, post]));
        assert.equal(states.get(ids[0]!)?.state, "posted");
        assert.match(states.get(ids[0]!)?.url ?? "", /^https:\/\/social\.example\//);
        assert.equal(states.get(ids[3]!)?.state, "posted");
        assert.equal(states.get(ids[1]!)?.state, "failed");
        assert.match(states.get(ids[1]!)?.reason ?? "", /duplicate content/);
        yield* tap(card!, "retry", ids[1]);
        yield* social.runDue;
        [card] = yield* weekCard;
        assert.equal(card!.card.posts.find((post) => post.postId === ids[1])?.state, "posted");
        assert.lengthOf(fake.load().posts, 4);

        const beforeRecovery = fake.load().calls.filter((call) => call === "POST /posts").length;
        // The client's post: Kin restarted after handing it over but before saving the answer,
        // and was off at its time. It can't tell if it went, says so, and Retry finds it.
        let [, client] = yield* weekCard;
        yield* sql`UPDATE kin_social_posts SET state = 'scheduling', service_post_id = NULL
          WHERE card_id = ${client!.widgetId}`;
        yield* social.runDue;
        [, client] = yield* weekCard;
        assert.equal(client!.card.posts[0]?.state, "failed");
        assert.isTrue(client!.card.posts[0]?.outcomeUnknown);
        assert.isUndefined(client!.card.posts[0]?.checksUntil);
        assert.match(client!.card.posts[0]?.reason ?? "", /can't tell.*without sending it again/);
        // A lookup that finds nothing must leave Retry check-only, even on a second tap.
        beforeFetch.run = async (request, next) =>
          request.method === "GET" && new URL(request.url).pathname.endsWith("/posts")
            ? Response.json({ posts: [] })
            : next(request);
        yield* tap(client!, "retry", client!.card.posts[0]!.postId);
        yield* social.runDue;
        [, client] = yield* weekCard;
        assert.isTrue(client!.card.posts[0]?.outcomeUnknown);
        assert.match(client!.card.posts[0]?.reason ?? "", /without sending it again/);
        beforeFetch.run = undefined;
        yield* tap(client!, "retry", client!.card.posts[0]!.postId);
        yield* social.runDue;
        yield* social.runDue;
        [, client] = yield* weekCard;
        assert.equal(client!.card.posts[0]?.state, "posted");
        assert.lengthOf(
          fake.load().calls.filter((call) => call === "POST /posts"),
          beforeRecovery,
        );
        assert.lengthOf(fake.load().posts, 4);

        // Lost again, and the account moved out of the client's profile: refused, and the card
        // doesn't claim nothing went, since the earlier attempt may have.
        yield* sql`UPDATE kin_social_posts SET state = 'scheduling', service_post_id = NULL,
          confirmed_at = ${clock} WHERE card_id = ${client!.widgetId}`;
        Object.assign(lumenIg, { profileId: "prof_elsewhere" });
        yield* social.runDue;
        [, client] = yield* weekCard;
        assert.equal(client!.card.posts[0]?.state, "failed");
        assert.match(client!.card.posts[0]?.reason ?? "", /earlier attempt may have reached/);
        assert.lengthOf(fake.load().posts, 4);

        // An Undo still waiting when its time passed, for a post whose first attempt made nothing:
        // finding that out never publishes it.
        yield* sql`UPDATE kin_social_posts SET state = 'undoing', service_post_id = NULL,
          attempt_at = ${clock - DAY}, confirmed_at = ${clock}, at_ms = ${clock - 60_000}
          WHERE post_id = ${ids[4]!}`;
        yield* social.runDue;
        [card] = yield* weekCard;
        assert.equal(card!.card.posts.find((post) => post.postId === ids[4])?.state, "cancelled");
        assert.isFalse(fake.load().posts.some((post) => post.content === "Hiring a designer"));
      }),
    );
  },
);

it("tells Social what the card and reads do: the owner's Confirm alone approves a client's week", () => {
  assert.notMatch(socialRules, /client's OK|kept for \d+ hours/);
  assert.include(socialRules, "On a client's card the owner's Confirm is the one approval");
  assert.include(socialRules, "Every read is fresh");
});

it.effect("a refused handover can be retried by the owner without reposting an unknown one", () => {
  const { fake, run, beforeFetch } = harness();
  return run(
    Effect.gen(function* () {
      yield* setUp;
      const social = yield* KinSocial;
      yield* connectGroup(fake, { kind: "own" }, OWN);
      yield* social.draft(scope, {
        group: "our own",
        account: "linkedin",
        caption: "Rate-limited handover",
        at: iso(NOW + DAY),
      });
      yield* social.week(scope, { group: "our own" });
      const first = (yield* weekCard)[0]!;
      beforeFetch.run = async (request, next) =>
        request.method === "POST" && new URL(request.url).pathname.endsWith("/posts")
          ? new Response(null, { status: 429 })
          : next(request);
      yield* tap(first, "confirm", first.card.digest);
      yield* social.runDue;
      const [refused] = yield* postsOfCard(orgId, first.widgetId);
      assert.strictEqual(refused?.state, "failed");
      assert.match(refused?.reason ?? "", /too often/);
      assert.isNull(refused?.attemptAt);
      assert.isEmpty(fake.load().posts);
      beforeFetch.run = undefined;
      yield* at(NOW + 60_000);
      yield* social.runDue;
      assert.isEmpty(fake.load().posts);
      yield* tap((yield* weekCard)[0]!, "retry", first.card.posts[0]!.postId);
      yield* social.runDue;
      assert.strictEqual((yield* weekCard)[0]!.card.posts[0]!.state, "scheduled");
      assert.lengthOf(
        fake.load().calls.filter((call) => call === "POST /posts"),
        1,
      );
      assert.lengthOf(fake.load().posts, 1);
      // A saved id is not proof of publication if the status read fails.
      beforeFetch.run = async (request, next) =>
        request.method === "GET" && new URL(request.url).pathname.includes("/posts/")
          ? new Response(null, { status: 503 })
          : next(request);
      yield* at(NOW + DAY + 5 * 60_000);
      yield* social.runDue;
      const unverified = (yield* weekCard)[0]!.card.posts[0]!;
      assert.isTrue(unverified.outcomeUnknown);
      assert.strictEqual(unverified.checksUntil, iso(NOW + 2 * DAY));
      beforeFetch.run = undefined;
      yield* at(NOW + DAY + 20 * 60_000);
      yield* social.runDue;
      const settled = (yield* weekCard)[0]!.card.posts[0]!;
      assert.equal(settled.state, "posted");
      assert.isUndefined(settled.outcomeUnknown);
      assert.lengthOf(fake.load().posts, 1);
    }),
  );
});

it.effect.each([
  "expired key",
  "denied cancel",
  "denied cancel with saved id",
  "published before reconnect",
  "ambiguous match",
  "older card",
] as const)("reconciles an unconfirmed Undo without resending: %s", (problem) => {
  const { fake, run, beforeFetch } = harness();
  return run(
    Effect.gen(function* () {
      yield* setUp;
      const social = yield* KinSocial;
      const group = yield* connectGroup(fake, { kind: "own" }, OWN);
      const groupId = group.view.groups[0]!.groupId;
      yield* social.draft(scope, {
        group: "our own",
        account: "linkedin",
        caption: "Invented campaign",
        at: iso(NOW + DAY),
      });
      yield* social.week(scope, { group: "our own" });
      const first = (yield* weekCard)[0]!;
      const postId = first.card.posts[0]!.postId;
      const held = () => postsOfCard(orgId, first.widgetId).pipe(Effect.map((rows) => rows[0]!));
      beforeFetch.run = async (request, next) => {
        if (!new URL(request.url).pathname.endsWith("/posts")) return next(request);
        // Confirm also wakes the background pass. Keep the service unreachable until Undo.
        if (request.method === "GET") return new Response(null, { status: 503 });
        const response = await next(request);
        if (request.method === "POST") {
          assert.ok(response.ok);
          throw new Error("Lost the reply after acceptance");
        }
        return response;
      };
      const savedId = problem === "denied cancel with saved id";
      if (savedId) beforeFetch.run = undefined;
      yield* tap(first, "confirm", first.card.digest);
      yield* social.runDue;
      if (!savedId) {
        assert.isNull((yield* held()).servicePostId);
        assert.isTrue((yield* weekCard)[0]!.card.posts[0]?.outcomeUnknown);
      }
      const remote = fake.load().posts[0]!;
      assert.isDefined(remote);
      const creates = () => fake.load().calls.filter((call) => call === "POST /posts").length;
      assert.strictEqual(creates(), 1);
      const legacy = problem === "older card";
      const alreadyPublished = problem === "published before reconnect" || legacy;
      if (problem === "expired key" || alreadyPublished) fake.expireKey(group.made.key);
      beforeFetch.run = async (request, next) => {
        if (problem === "ambiguous match" && new URL(request.url).pathname.endsWith("/posts")) {
          const { posts } = (await (await next(request)).json()) as { posts: unknown[] };
          return Response.json({ posts: [...posts, ...posts] });
        }
        return request.method === "DELETE" ? new Response(null, { status: 403 }) : next(request);
      };
      if (legacy) {
        // Older failed Undos left a scheduled row with no id, and metadata only at the service.
        const sql = yield* SqlClient.SqlClient;
        Object.assign(remote, { externalId: undefined });
        yield* sql`UPDATE kin_social_posts SET state = 'scheduled', polled_at = NULL
                 WHERE org_id = ${orgId} AND post_id = ${postId}`;
      } else {
        yield* tap((yield* weekCard)[0]!, "undo", postId);
      }
      yield* social.runDue;
      const pending = yield* held();
      assert.strictEqual(
        pending.servicePostId,
        problem === "denied cancel" || savedId ? remote.id : null,
      );
      const displayed = (yield* weekCard)[0]!.card.posts[0]!;
      assert.isTrue(displayed.outcomeUnknown);
      assert.strictEqual(displayed.state, legacy ? "scheduling" : "undoing");
      assert.match(displayed.reason ?? "", /not confirmed/);
      assert.strictEqual(creates(), 1);

      beforeFetch.run = undefined;
      const read = (yield* social.read(scope, { group: "our own" })) as {
        calendar: ReadonlyArray<{ state: string; reason?: string }>;
      };
      assert.strictEqual(read.calendar[0]?.state, "unknown");
      assert.include(read.calendar[0]?.reason ?? "", displayed.reason!);
      assert.match(
        read.calendar[0]?.reason ?? "",
        /may already be live.*Do not draft it again until the person checks the social network/,
      );
      assert.strictEqual(displayed.checksUntil, iso(NOW + 2 * DAY));
      if (alreadyPublished) yield* at(NOW + DAY + 30 * 60_000);
      fake.expireKey(group.made.key, false);
      const check = yield* social.check(asOwner, {
        orgId,
        kind: "own",
        groupId,
        key: Redacted.make(group.made.key),
      });
      yield* social.connect(asOwner, { orgId, checkId: check.checkId });
      yield* social.runDue;
      yield* at(NOW + DAY + 30 * 60_000);
      yield* social.runDue;
      const after = (yield* weekCard)[0]!.card.posts[0]!;
      assert.isUndefined(after.outcomeUnknown);
      assert.strictEqual((yield* held()).servicePostId, remote.id);
      assert.strictEqual(creates(), 1);
      if (alreadyPublished) {
        assert.strictEqual(after.state, "posted");
        assert.strictEqual(after.url, fake.load().posts[0]?.url);
        assert.isFalse(fake.load().calls.some((call) => call.startsWith("DELETE ")));
      } else {
        assert.strictEqual(after.state, "cancelled");
        assert.isEmpty(fake.load().posts);
      }
    }),
  );
});

it.effect(
  "a teammate's personal turn saves a draft but only the owner's Confirm hands it over",
  () => {
    const { fake, run } = harness();
    return run(
      Effect.gen(function* () {
        yield* setUp;
        yield* connectGroup(fake, { kind: "own" }, OWN);
        yield* connectGroup(
          fake,
          { kind: "client", clientId: "rec_lumen" },
          {
            ...LUMEN,
            accounts: [
              { platform: "linkedin", username: "lumen-studio", displayName: "Lumen Studio" },
            ],
          },
        );
        const social = yield* KinSocial;
        const chats = yield* Chat.KinChatService;
        const repo = yield* KinChatRepository;
        const sql = yield* SqlClient.SqlClient;
        const mate = KinPersonId.make("mate");
        const chatId = KinChatId.make("social-personal");
        const threadId = scope.thread!.threadId;
        const turn = { orgId, agentId: lead, wakeupId: "turn-1" };
        yield* repo.createChat({
          orgId,
          chatId,
          kind: "direct",
          directKey: directKey(mate, lead),
          title: null,
          teamId: null,
          lastMessageAt: null,
          createdAt: iso(NOW),
          archivedAt: null,
        });
        for (const principal of [
          { _tag: "person", personId: mate },
          { _tag: "agent", agentId: lead },
        ] as const)
          yield* repo.addMember({
            orgId,
            chatId,
            principal,
            memberId: KinMemberId.make(`draft-${principal._tag}`),
            role: "member",
            joinedAt: iso(NOW),
            leftAt: null,
            mutedUntil: null,
          });
        yield* sql`INSERT INTO kin_agent_threads (thread_id, org_id, agent_id, started_at, chat_id)
        VALUES (${threadId}, ${orgId}, ${lead}, ${iso(NOW)}, ${chatId})`;
        const message = yield* chats.send(
          { _tag: "person", orgId, personId: mate },
          {
            chatId,
            body: "Draft a post about the launch.",
            clientMessageId: "draft-request",
          },
        );
        yield* sql`INSERT INTO kin_events (event_id, org_id, agent_id, tag, priority, json, received_at,
        queued_at, state, wakeup_id) VALUES ('draft-request', ${orgId}, ${lead}, 'chat.message', 'P1',
        ${JSON.stringify({ chatId, messageId: message.messageId })}, 0, 0, 'claimed', 'turn-1')`;
        yield* recordAudience(turn, yield* turnAudience(turn));
        yield* sql`UPDATE kin_leads SET domain = 'finance' WHERE agent_id = ${lead}`;
        assert.isTrue(yield* socialSeatThread(threadId, true));
        assert.isFalse(yield* socialSeatThread(threadId));
        const post = {
          group: "our own",
          account: "linkedin",
          caption: "The spring launch is next week.",
          at: iso(NOW + DAY),
        };
        assert.isTrue(yield* toolAdmitted(turn, "social_draft", post));
        assert.isFalse(yield* toolAdmitted(turn, "social_week", { group: post.group }));
        const made = (yield* social.draft(scope, post)) as { postId: string; state: string };
        assert.strictEqual(made.state, "draft");
        assert.match(yield* failure(social.draft(scope, { ...post, media: PICTURE })), /isn't one/);
        assert.match(
          yield* failure(social.draft(scope, { postId: made.postId, remove: true })),
          /Start a new/,
        );
        const clientPost = { ...post, group: "Lumen Studio" };
        assert.match(
          yield* failure(social.draft(scope, clientPost)),
          /No connected social accounts/,
        );
        yield* sql`UPDATE kin_people SET access = 'co_owner' WHERE org_id = ${orgId} AND person_id = ${mate}`;
        yield* sql`UPDATE kin_wakeups SET audience = 'owner_only', shared_since = NULL WHERE wakeup_id = 'turn-1'`;
        assert.include((yield* social.draft(scope, clientPost)) as object, { state: "draft" });
        yield* sql`UPDATE kin_people SET access = 'member' WHERE org_id = ${orgId} AND person_id = ${mate}`;
        yield* sql`UPDATE kin_chats SET kind = 'team_group', direct_key = NULL WHERE chat_id = ${chatId}`;
        assert.isFalse(yield* socialSeatThread(threadId, true));
        assert.match(yield* failure(social.draft(scope, post)), /own chat/);
        yield* social.runDue;
        assert.lengthOf(fake.load().posts, 0);

        yield* sql`UPDATE kin_leads SET domain = 'social' WHERE agent_id = ${lead}`;
        yield* sql`DELETE FROM kin_events WHERE event_id = 'draft-request'`;
        yield* sql`UPDATE kin_agent_threads SET chat_id = NULL WHERE thread_id = ${threadId}`;
        yield* social.week(scope, { group: post.group });
        const [card] = yield* weekCard;
        assert.deepEqual(
          card!.card.posts.map(({ caption }) => caption),
          [post.caption],
        );
        assert.match(yield* failure(tap(card!, "confirm", card!.card.digest, mate)), /./);
        assert.match(
          yield* failure(
            tap(card!, "confirm", card!.card.digest).pipe(
              Effect.provideService(KinSealed, { takenAt: NOW }),
            ),
          ),
          /off in a sealed replay/,
        );
        yield* social.runDue;
        assert.lengthOf(fake.load().posts, 0);
        yield* tap(card!, "confirm", card!.card.digest);
        yield* social.runDue;
        assert.lengthOf(fake.load().posts, 1);
      }),
    );
  },
);

it.effect.each(["co_owner", "holder"] as const)(
  "Social’s full seat and confirmation follow the %s in their own chat",
  (role) => {
    const { fake, run } = harness();
    return run(
      Effect.gen(function* () {
        yield* setUp;
        const social = yield* KinSocial;
        const chats = yield* Chat.KinChatService;
        const sql = yield* SqlClient.SqlClient;
        yield* connectGroup(fake, { kind: "own" }, OWN);
        const mate = KinPersonId.make("mate");
        const member = KinPersonId.make("social-member");
        if (role === "co_owner")
          yield* sql`UPDATE kin_people SET access = 'co_owner' WHERE org_id = ${orgId} AND person_id = ${mate}`;
        else
          yield* sql`INSERT INTO kin_handovers (org_id, person_id, thing, given_by, given_at)
        VALUES (${orgId}, ${mate}, 'connections', ${owner}, ${NOW})`;
        yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES (${member}, ${orgId}, 'beryl', 'Beryl', ${iso(NOW)}, 'member')`;
        const threadId = scope.thread!.threadId;
        const turn = { orgId, agentId: lead, wakeupId: "turn-1" };
        const post = {
          group: "our own",
          account: "linkedin",
          caption: "The spring launch is next week.",
          at: iso(NOW + DAY),
        };
        const { postId } = (yield* social.draft(scope, post)) as { postId: string };
        const results = [];
        const probe = <A, E, R>(action: Effect.Effect<A, E, R>) =>
          action.pipe(
            Effect.match({
              onFailure: (error) => (isKinError(error) ? error.message : String(error)),
              onSuccess: () => "allowed",
            }),
          );
        for (const [personId, caption] of [
          [owner, "First"],
          [mate, "Second"],
          [member, "Third"],
        ] as const) {
          const caller = person(personId)[0]!;
          const { chatId } =
            personId === owner
              ? { chatId: KinChatId.make(`chat-${orgId}`) }
              : yield* chats.createDirect(caller, { orgId, agentId: lead });
          if (personId === owner)
            yield* sql`INSERT INTO kin_agent_threads (thread_id, org_id, agent_id, started_at, chat_id)
          VALUES (${threadId}, ${orgId}, ${lead}, ${iso(NOW)}, NULL)`;
          else
            yield* sql`UPDATE kin_agent_threads SET chat_id = ${chatId} WHERE thread_id = ${threadId}`;
          const message = yield* chats.send(caller, {
            chatId,
            body: caption,
            clientMessageId: caption,
          });
          yield* sql`DELETE FROM kin_events WHERE wakeup_id = ${turn.wakeupId}`;
          yield* sql`INSERT INTO kin_events (event_id, org_id, agent_id, tag, priority, json, received_at,
          queued_at, state, wakeup_id) VALUES (${caption}, ${orgId}, ${lead}, 'chat.message', 'P1',
          ${JSON.stringify({ chatId, messageId: message.messageId })}, 0, 0, 'claimed', ${turn.wakeupId})`;
          yield* recordAudience(turn, yield* turnAudience(turn));
          results.push({
            lists: yield* socialSeatThread(threadId),
            gate: yield* toolAdmitted(turn, "social_week", { group: post.group }),
            edit: yield* probe(social.draft(scope, { postId, caption })),
          });
          if (personId === mate) {
            const privateFile =
              "That file isn't one Avalon Flow has from a chat. Use the id of a picture or video sent in a chat.";
            assert.equal(
              yield* failure(social.draft(scope, { ...post, media: PICTURE })),
              privateFile,
            );
            assert.equal(
              yield* failure(
                social.pack(scope, {
                  where: "Channel",
                  why: "Not connected",
                  caption,
                  at: post.at,
                  media: PICTURE,
                  reminderId: null,
                }),
              ),
              privateFile,
            );
            const made = decodeWeekResult(yield* social.week(scope, { group: post.group }));
            const [card] = yield* weekCard;
            assert.equal(card!.widgetId, made.cardId);
            assert.deepStrictEqual(
              yield* sql`SELECT chat_id FROM kin_widgets WHERE org_id = ${orgId} AND widget_id = ${made.cardId}`,
              [{ chat_id: chatId }],
            );
            assert.equal(
              yield* failure(tap(card!, "confirm", card!.card.digest, owner)),
              "Avalon Flow record not found.",
            );
            // The tap's own commit wakes the scheduler, so whether it has posted yet is a race.
            assert.equal(yield* probe(tap(card!, "confirm", card!.card.digest, mate)), "allowed");
            yield* social.runDue;
            assert.lengthOf(fake.load().posts, 1);
          }
        }
        assert.deepStrictEqual(results, [
          { lists: true, gate: true, edit: "allowed" },
          { lists: true, gate: true, edit: "allowed" },
          {
            lists: false,
            gate: false,
            edit: "Start a new social draft in your own chat with this agent.",
          },
        ]);
      }),
    );
  },
);

it.effect("a Confirm runs once, as one governed record sealed over the posts it showed", () => {
  const { fake, run } = harness();
  return run(
    Effect.gen(function* () {
      yield* setUp;
      const social = yield* KinSocial;
      const chats = yield* Chat.KinChatService;
      const sql = yield* SqlClient.SqlClient;
      const own = yield* connectGroup(fake, { kind: "own" }, OWN);
      const groupId = own.view.groups[0]!.groupId;
      const [, li, x] = fake.accountsOf(own.made.profileId);
      for (const [account, caption, day] of [
        [li!, "One", 1],
        [x!, "Two", 2],
      ] as const)
        yield* social.draft(scope, {
          group: "our own",
          account: account.accountId,
          caption,
          at: iso(NOW + day * DAY),
        });
      yield* social.week(scope, { group: "our own" });
      const [card] = yield* weekCard;
      const governed = sql<{ operation: string; status: string; tappedBy: string; args: string }>`
        SELECT operation, status, tapped_by AS "tappedBy", args_json AS args FROM kin_operations
        WHERE org_id = ${orgId} AND operation LIKE 'social.%'`;
      const rekey = (key: string) =>
        Effect.gen(function* () {
          const check = yield* social.check(asOwner, {
            orgId,
            kind: "own",
            groupId,
            key: Redacted.make(key),
          });
          yield* social.connect(asOwner, { orgId, checkId: check.checkId });
        });

      // A post changed under the drawn card: Confirm runs and records nothing.
      yield* sql`UPDATE kin_social_posts SET caption = 'Tampered' WHERE caption = 'Two'`;
      assert.match(yield* failure(tap(card!, "confirm", card!.card.digest)), /changed/);
      yield* sql`UPDATE kin_social_posts SET caption = 'Two' WHERE caption = 'Tampered'`;
      // The group's key now reaches another profile: its accounts aren't the card's.
      yield* rekey(
        fake.addProfile({
          name: "Elsewhere",
          accounts: [{ platform: "linkedin", username: "elsewhere", displayName: "Elsewhere" }],
        }).key,
      );
      assert.equal(
        yield* failure(tap(card!, "confirm", card!.card.digest)),
        "A post on this card isn't for one of Our own's accounts, so nothing was scheduled.",
      );
      assert.deepStrictEqual(yield* governed, []);
      yield* rekey(own.made.key);

      // Two phones tap Confirm at once: one runs it, once.
      const confirm = (clientActionId: string) =>
        chats
          .act(
            { _tag: "person", orgId, personId: owner },
            {
              widgetId: KinWidgetId.make(card!.widgetId),
              revision: card!.revision,
              actionId: "confirm",
              value: card!.card.digest,
              clientActionId,
            },
          )
          .pipe(Effect.result);
      const taps = yield* Effect.all([confirm("phone-1"), confirm("phone-2")], {
        concurrency: "unbounded",
      });
      assert.lengthOf(
        taps.filter((one) => one._tag === "Success"),
        1,
      );
      const sealed = (yield* postsOfCard(orgId, card!.widgetId)).map(
        ({ postId, accountId, caption, mediaJson, atMs }) => ({
          postId,
          accountId,
          caption,
          mediaJson,
          atMs,
        }),
      );
      const records = yield* governed;
      assert.lengthOf(records, 1);
      assert.deepStrictEqual(
        { ...records[0]!, args: JSON.parse(records[0]!.args) },
        {
          operation: "social.confirm",
          status: "ok",
          tappedBy: owner,
          args: {
            payloadHash: yield* payloadHashOf(sealed),
            posts: sealed.map((post) => post.postId),
          },
        },
      );
      yield* social.runDue;
      assert.lengthOf(fake.load().posts, 2);
      // A replayed Confirm on the confirmed card runs nothing more.
      const [after] = yield* weekCard;
      assert.match(yield* failure(tap(after!, "confirm", card!.card.digest)), /already confirmed/);
      yield* social.runDue;
      assert.lengthOf(fake.load().posts, 2);
      assert.lengthOf(yield* governed, 1);
    }),
  );
});

it.effect.each(["owner", "co-owner"] as const)(
  "shows the %s's Social draft image in the other person's card without sharing their chat",
  (source) => {
    const { fake, run } = harness();
    return run(
      Effect.gen(function* () {
        yield* setUp;
        const social = yield* KinSocial;
        const chats = yield* Chat.KinChatService;
        const sql = yield* SqlClient.SqlClient;
        const fs = yield* FileSystem.FileSystem;
        const { attachmentsDir } = yield* ServerConfig;
        const mate = KinPersonId.make("mate");
        const member = KinPersonId.make("social-member");
        yield* sql`UPDATE kin_people SET access = 'co_owner' WHERE org_id = ${orgId} AND person_id = ${mate}`;
        yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access)
          VALUES (${member}, ${orgId}, 'beryl', 'Beryl', ${iso(NOW)}, 'member')`;
        yield* connectGroup(fake, { kind: "own" }, OWN);
        const ownChat = KinChatId.make(`chat-${orgId}`);
        const mateChat = (yield* chats.createDirect(person(mate)[0]!, { orgId, agentId: lead }))
          .chatId;
        const [uploader, sourceChat, reader, targetChat] =
          source === "owner" ? [owner, ownChat, mate, mateChat] : [mate, mateChat, owner, ownChat];
        const threadId = scope.thread!.threadId;
        yield* sql`INSERT INTO kin_agent_threads (thread_id, org_id, agent_id, started_at, chat_id)
          VALUES (${threadId}, ${orgId}, ${lead}, ${iso(NOW)}, ${sourceChat})`;
        const startTurn = Effect.fn("test.startTurn")(function* (
          who: KinPersonId,
          chatId: KinChatId,
          attachments?: readonly KinAttachment[],
        ) {
          const message = yield* chats.send(person(who)[0]!, {
            chatId,
            body: "Plan next week",
            clientMessageId: `plan-${who}`,
            attachments,
            uploader: testUploadOwner(who),
          });
          const turn = { orgId, agentId: lead, wakeupId: "turn-1" };
          yield* sql`UPDATE kin_agent_threads SET chat_id = ${chatId}
            WHERE org_id = ${orgId} AND thread_id = ${threadId}`;
          yield* sql`DELETE FROM kin_events WHERE org_id = ${orgId} AND wakeup_id = ${turn.wakeupId}`;
          yield* sql`INSERT INTO kin_events (event_id, org_id, agent_id, tag, priority, json,
            received_at, queued_at, state, wakeup_id)
            VALUES (${message.messageId}, ${orgId}, ${lead}, 'chat.message', 'P1',
              ${JSON.stringify({ chatId, messageId: message.messageId })}, 0, 0, 'claimed', ${turn.wakeupId})`;
          yield* recordAudience(turn, yield* turnAudience(turn));
          return message;
        });
        const bytes = Uint8Array.from(
          Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jv54AAAAASUVORK5CYII=",
            "base64",
          ),
        );
        const uploads = yield* Effect.forEach(["launch.png", "extra.png", "private.png"], (name) =>
          Effect.gen(function* () {
            const id = createPendingAttachmentId();
            yield* fs.writeFile(`${attachmentsDir}/${id}.png`, bytes);
            recordTestUploadOwner(attachmentsDir, id, testUploadOwner(uploader));
            return {
              type: "image" as const,
              id,
              name,
              mimeType: "image/png",
              sizeBytes: bytes.length,
            };
          }),
        );
        const upload = yield* startTurn(uploader, sourceChat, uploads);
        const image = upload.attachments![0]!.id;
        const extra = upload.attachments![1]!.id;
        const privateFile = upload.attachments![2]!.id;

        const read = Effect.fn("test.readThumbnail")(function* (
          who: KinPersonId,
          attachmentId: string,
        ) {
          const kin = Option.some(
            Context.make(
              KinIdentity,
              KinIdentity.of({
                ...(yield* KinIdentity),
                resolve: () => Effect.succeed(person(who)),
              }),
            ).pipe(Context.add(Chat.KinChatService, chats), Context.add(SqlClient.SqlClient, sql)),
          );
          return yield* authorizeAttachmentRead(
            {
              sessionId: AuthSessionId.make(`session-${who}`),
              subject: who,
              method: "browser-session-cookie",
              scopes: [AuthKinChatScope],
            },
            { _tag: "attachment", attachmentId },
            kin,
          ).pipe(
            Effect.as("served"),
            Effect.catchTags({ AssetAttachmentNotFoundError: () => Effect.succeed("not found") }),
          );
        });
        const post = {
          group: "our own",
          account: "instagram",
          caption: "The spring launch is next week.",
          media: image,
          at: iso(NOW + DAY),
        };
        const { cardId: packId } = decodeWeekResult(
          yield* social.pack(scope, {
            where: "Channel",
            why: "Not connected",
            caption: post.caption,
            media: image,
            at: post.at,
            reminderId: null,
          }),
        );
        const pack = decodePack(
          (yield* sql<{ state: string }>`SELECT state_json AS state FROM kin_widgets
          WHERE org_id = ${orgId} AND widget_id = ${packId}`)[0]!.state,
        );
        assert.equal(yield* read(uploader, pack.media!.attachmentId), "served");
        assert.equal(yield* read(reader, pack.media!.attachmentId), "not found");
        assert.equal(yield* read(member, pack.media!.attachmentId), "not found");
        yield* social.draft(scope, post);
        yield* social.draft(scope, {
          ...post,
          at: iso(NOW + 2 * DAY),
          caption: "An extra launch post.",
          media: extra,
        });
        assert.equal(yield* read(reader, image), "not found");

        yield* startTurn(reader, targetChat);
        yield* social.week(scope, { group: post.group });
        const [first] = yield* weekCard;
        const cardImage = first!.card.posts[0]!.media!.attachmentId;
        assert.equal(yield* read(reader, cardImage), "served");
        assert.isNull(
          parseAttachmentFileExtension(cardImage),
          "the asset route treats suffixed IDs as downloads",
        );
        assert.equal(yield* read(reader, image), "not found");
        assert.equal(yield* read(reader, privateFile), "not found");
        assert.equal(yield* read(member, cardImage), "not found");
        assert.equal(
          yield* failure(
            chats.history(person(reader), { chatId: sourceChat, beforeSeq: 100, limit: 20 }),
          ),
          "Avalon Flow record not found.",
        );
        const cardPath = resolveAttachmentPathById({ attachmentsDir, attachmentId: cardImage });
        assert.isNotNull(cardPath);
        assert.deepStrictEqual(yield* fs.readFile(cardPath!), bytes);

        yield* at(NOW + 1);
        const extraPath = resolveAttachmentPathById({ attachmentsDir, attachmentId: extra });
        assert.isNotNull(extraPath);
        yield* fs.rename(extraPath!, `${extraPath}.hidden`);
        const before = (yield* fs.readDirectory(attachmentsDir)).toSorted();
        assert.match(yield* failure(social.week(scope, { group: post.group })), /can't open/);
        assert.deepStrictEqual((yield* fs.readDirectory(attachmentsDir)).toSorted(), before);
        assert.lengthOf(yield* weekCard, 1);
        yield* fs.rename(`${extraPath}.hidden`, extraPath!);
        yield* social.week(scope, { group: post.group });
        const [replaced, replacement] = yield* weekCard;
        assert.isTrue(replaced!.card.replaced);
        assert.equal(yield* read(reader, cardImage), "served");
        const toRemove = replacement!.card.posts[1]!;
        const removedImage = toRemove.media!.attachmentId;
        assert.equal(yield* read(reader, removedImage), "served");
        yield* tap(replacement!, "remove", toRemove.postId, reader);
        const latest = (yield* weekCard).at(-1)!;
        assert.equal(latest.card.posts[1]!.state, "removed");
        assert.equal(yield* read(reader, removedImage), "served");
        const latestImage = latest.card.posts[0]!.media!.attachmentId;
        assert.equal(yield* read(reader, latestImage), "served");
        const latestPath = resolveAttachmentPathById({ attachmentsDir, attachmentId: latestImage });
        assert.isNotNull(latestPath);
        yield* fs.rename(latestPath!, `${latestPath}.hidden`);
        assert.match(
          yield* failure(tap(latest, "confirm", latest.card.digest, reader)),
          /can't open/,
        );
        yield* social.runDue;
        assert.lengthOf(fake.load().posts, 0);
        yield* fs.rename(`${latestPath}.hidden`, latestPath!);
        yield* tap(latest, "confirm", latest.card.digest, reader);
        yield* social.runDue;
        assert.lengthOf(fake.load().posts, 1);
        const updated = (yield* weekCard).at(-1)!;
        assert.equal(updated.card.posts[0]!.media!.attachmentId, latestImage);
        assert.equal(yield* read(reader, latestImage), "served");
      }),
    );
  },
);

it.effect(
  "refuses Social's tools to any other agent, accepts a 2-minute lead, and refuses past times",
  () => {
    const { fake, run } = harness();
    return run(
      Effect.gen(function* () {
        yield* setUp;
        const social = yield* KinSocial;
        const sql = yield* SqlClient.SqlClient;
        yield* connectGroup(fake, { kind: "own" }, OWN);
        // A past time is refused.
        assert.match(
          yield* failure(
            social.draft(scope, {
              group: "our own",
              account: "linkedin",
              caption: "Yesterday",
              at: iso(NOW - 60_000),
            }),
          ),
          /past/i,
        );
        // A post 2 minutes ahead is accepted and appears on the week card.
        yield* social.draft(scope, {
          group: "our own",
          account: "linkedin",
          caption: "Soon",
          at: iso(NOW + 2 * 60_000),
        });
        yield* social.week(scope, { group: "our own" });
        const [card] = yield* weekCard;
        assert.deepStrictEqual(
          card!.card.posts.map((post) => post.caption),
          ["Soon"],
        );
        // Once its time has passed, Confirm refuses it as in the past.
        yield* at(NOW + 3 * 60_000);
        assert.match(yield* failure(tap(card!, "confirm", card!.card.digest)), /past/i);
        yield* sql`UPDATE kin_leads SET domain = 'finance' WHERE agent_id = ${lead}`;
        assert.match(yield* failure(social.read(scope, {})), /remit is social media/);
      }),
    );
  },
);

it.effect(
  "edits a scheduled post in place on one card and refuses when racing a claimed publish",
  () => {
    const { fake, run } = harness();
    return run(
      Effect.gen(function* () {
        yield* setUp;
        const social = yield* KinSocial;
        const sql = yield* SqlClient.SqlClient;
        yield* connectGroup(fake, { kind: "own" }, OWN);
        const first = (yield* social.draft(scope, {
          group: "our own",
          account: "instagram",
          caption: "Launch day 🚀",
          media: PICTURE,
          at: iso(NOW + DAY),
        })) as { postId: string };
        const second = (yield* social.draft(scope, {
          group: "our own",
          account: "linkedin",
          caption: "Behind the scenes",
          at: iso(NOW + 2 * DAY),
        })) as { postId: string };
        yield* social.week(scope, { group: "our own" });
        let [card] = yield* weekCard;
        yield* tap(card!, "confirm", card!.card.digest);
        yield* social.runDue;
        assert.lengthOf(yield* weekCard, 1);
        assert.lengthOf(fake.load().posts, 2);

        // Edit the first scheduled post in place: caption and time update on the same card.
        const newAt = iso(NOW + 3 * DAY);
        yield* social.draft(scope, {
          postId: first.postId,
          caption: "Launch day, updated 🚀",
          at: newAt,
        });
        const cardsAfterEdit = yield* weekCard;
        assert.lengthOf(cardsAfterEdit, 1, "editing in place keeps one card");
        card = cardsAfterEdit[0]!;
        const edited = card.card.posts.find((post) => post.postId === first.postId)!;
        const untouched = card.card.posts.find((post) => post.postId === second.postId)!;
        assert.equal(edited.caption, "Launch day, updated 🚀");
        assert.equal(edited.at, newAt);
        assert.equal(edited.state, "proposed");
        assert.equal(untouched.state, "scheduled");
        assert.isNull(card.card.confirmedAt);
        assert.isNotNull(card.card.digest);
        // The old scheduled post at the service was cancelled, and nothing new goes out before Confirm.
        yield* social.runDue;
        assert.deepStrictEqual(
          fake.load().posts.map((post) => post.content),
          ["Behind the scenes"],
        );
        // Confirming the refreshed card schedules the edited post without touching the other.
        yield* tap(card, "confirm", card.card.digest);
        yield* social.runDue;
        assert.lengthOf(yield* weekCard, 1);
        assert.deepStrictEqual(
          fake
            .load()
            .posts.map((post) => post.content)
            .toSorted(),
          ["Behind the scenes", "Launch day, updated 🚀"],
        );

        // A post already marked posted cannot be edited.
        yield* sql`UPDATE kin_social_posts SET state = 'posted' WHERE post_id = ${second.postId}`;
        assert.match(
          yield* failure(
            social.draft(scope, {
              postId: second.postId,
              caption: "Too late to change",
            }),
          ),
          /already publishing or has been published/i,
        );
        const [stillSecond] = yield* sql<{ caption: string; state: string }>`SELECT caption, state
          FROM kin_social_posts WHERE org_id = ${orgId} AND post_id = ${second.postId}`;
        assert.deepStrictEqual(stillSecond, { caption: "Behind the scenes", state: "posted" });

        // Once the service has actually published the post, its own answer refuses the edit.
        yield* at(NOW + 3 * DAY);
        fake.publishDue();
        assert.match(
          yield* failure(
            social.draft(scope, {
              postId: first.postId,
              caption: "Too late at publish time",
              at: iso(NOW + 4 * DAY),
            }),
          ),
          /Zernio has already published that post, so it wasn't edited/,
        );
        const [stillFirst] = yield* sql<{ caption: string; state: string }>`SELECT caption, state
          FROM kin_social_posts WHERE org_id = ${orgId} AND post_id = ${first.postId}`;
        assert.deepStrictEqual(stillFirst, {
          caption: "Launch day, updated 🚀",
          state: "scheduled",
        });
      }),
    );
  },
);

it.effect(
  "refuses a scheduled post edit when provider cancel fails, and saves it when cancel returns not_found",
  () => {
    const { fake, run } = harness();
    return run(
      Effect.gen(function* () {
        yield* setUp;
        const social = yield* KinSocial;
        const sql = yield* SqlClient.SqlClient;
        yield* connectGroup(fake, { kind: "own" }, OWN);
        const made = (yield* social.draft(scope, {
          group: "our own",
          account: "linkedin",
          caption: "Original caption",
          at: iso(NOW + DAY),
        })) as { postId: string };
        yield* social.week(scope, { group: "our own" });
        let [card] = yield* weekCard;
        yield* tap(card!, "confirm", card!.card.digest);
        yield* social.runDue;
        [card] = yield* weekCard;
        const [beforeRow] = yield* sql<{
          caption: string;
          state: string;
          servicePostId: string | null;
        }>`SELECT caption, state, service_post_id AS "servicePostId"
          FROM kin_social_posts WHERE org_id = ${orgId} AND post_id = ${made.postId}`;
        assert.equal(beforeRow!.state, "scheduled");
        assert.isNotNull(beforeRow!.servicePostId);
        const revisionBefore = card!.revision;

        // Provider down: cancel fails, edit is refused, row (with service_post_id) and card stay unchanged.
        fake.setDown(true);
        assert.match(
          yield* failure(
            social.draft(scope, {
              postId: made.postId,
              caption: "Edited while down",
            }),
          ),
          /Couldn't check the post at Zernio, so nothing changed/,
        );
        fake.setDown(false);
        const [afterFailRow] = yield* sql<{
          caption: string;
          state: string;
          servicePostId: string | null;
        }>`SELECT caption, state, service_post_id AS "servicePostId"
          FROM kin_social_posts WHERE org_id = ${orgId} AND post_id = ${made.postId}`;
        assert.deepStrictEqual(afterFailRow, beforeRow);
        const [cardAfterFail] = yield* weekCard;
        assert.equal(cardAfterFail!.revision, revisionBefore);
        assert.equal(cardAfterFail!.card.posts[0]!.caption, "Original caption");
        assert.equal(cardAfterFail!.card.posts[0]!.state, "scheduled");
        assert.isNotNull(cardAfterFail!.card.confirmedAt);

        // Provider already doesn't have the post (404 not_found): edit saves cleanly on the same card.
        fake.load().posts.length = 0;
        yield* social.draft(scope, {
          postId: made.postId,
          caption: "Edited after provider gone",
        });
        const [afterNotFoundRow] = yield* sql<{
          caption: string;
          state: string;
          servicePostId: string | null;
        }>`SELECT caption, state, service_post_id AS "servicePostId"
          FROM kin_social_posts WHERE org_id = ${orgId} AND post_id = ${made.postId}`;
        assert.deepStrictEqual(afterNotFoundRow, {
          caption: "Edited after provider gone",
          state: "proposed",
          servicePostId: null,
        });
        const [cardAfterNotFound] = yield* weekCard;
        assert.equal(cardAfterNotFound!.card.posts[0]!.caption, "Edited after provider gone");
        assert.equal(cardAfterNotFound!.card.posts[0]!.state, "proposed");
        assert.isNull(cardAfterNotFound!.card.confirmedAt);
      }),
    );
  },
);

it.effect(
  "reports post taken back without mutating the row when UPDATE matches nothing after cancel",
  () => {
    const { fake, run, afterFetch } = harness();
    return run(
      Effect.gen(function* () {
        yield* setUp;
        const social = yield* KinSocial;
        const sql = yield* SqlClient.SqlClient;
        yield* connectGroup(fake, { kind: "own" }, OWN);
        const made = (yield* social.draft(scope, {
          group: "our own",
          account: "linkedin",
          caption: "Before race",
          at: iso(NOW + DAY),
        })) as { postId: string };
        yield* social.week(scope, { group: "our own" });
        let [card] = yield* weekCard;
        yield* tap(card!, "confirm", card!.card.digest);
        yield* social.runDue;
        const [beforeRow] = yield* sql<{
          caption: string;
          state: string;
          servicePostId: string | null;
        }>`SELECT caption, state, service_post_id AS "servicePostId"
          FROM kin_social_posts WHERE org_id = ${orgId} AND post_id = ${made.postId}`;
        assert.equal(beforeRow!.state, "scheduled");
        assert.isNotNull(beforeRow!.servicePostId);

        // Interleave right after DELETE succeeds at Zernio, before the guarded UPDATE runs.
        let signalCancelDone!: () => void;
        const cancelPromise = new Promise<void>((resolve) => {
          signalCancelDone = resolve;
        });
        let allowContinue!: () => void;
        const continuePromise = new Promise<void>((resolve) => {
          allowContinue = resolve;
        });
        afterFetch.run = async (request) => {
          if (request.method === "DELETE") {
            afterFetch.run = undefined;
            signalCancelDone();
            await continuePromise;
          }
        };
        const editFiber = yield* failure(
          social.draft(scope, {
            postId: made.postId,
            caption: "Should not land",
          }),
        ).pipe(Effect.forkChild);
        yield* Effect.promise(() => cancelPromise);
        // Simulate a concurrent Undo arriving between cancel and UPDATE.
        yield* sql`UPDATE kin_social_posts SET state = 'undoing'
          WHERE org_id = ${orgId} AND post_id = ${made.postId}`;
        allowContinue();
        const message = yield* Fiber.join(editFiber);
        assert.match(message, /taken back from Zernio.*edit couldn't be saved.*Draft it again/i);
        // Provider copy is gone, and the edit did not mutate the row.
        assert.lengthOf(fake.load().posts, 0);
        const [afterRow] = yield* sql<{
          caption: string;
          state: string;
          servicePostId: string | null;
        }>`SELECT caption, state, service_post_id AS "servicePostId"
          FROM kin_social_posts WHERE org_id = ${orgId} AND post_id = ${made.postId}`;
        assert.deepStrictEqual(afterRow, { ...beforeRow, state: "undoing" });
        // Pass later settles the undoing row whose provider copy is gone as cancelled.
        yield* at(NOW + DAY + 15 * 60_000);
        yield* social.runDue;
        [card] = yield* weekCard;
        assert.equal(card!.card.posts[0]!.state, "cancelled");
      }),
    );
  },
);

it.effect(
  "an edit never takes back a post the service has started sending, failed, or whose time has come",
  () => {
    const { fake, run } = harness();
    return run(
      Effect.gen(function* () {
        yield* setUp;
        const social = yield* KinSocial;
        const sql = yield* SqlClient.SqlClient;
        yield* connectGroup(fake, { kind: "own" }, OWN);
        const made = (yield* social.draft(scope, {
          group: "our own",
          account: "linkedin",
          caption: "Old words",
          at: iso(NOW + DAY),
        })) as { postId: string };
        yield* social.week(scope, { group: "our own" });
        const [card] = yield* weekCard;
        yield* tap(card!, "confirm", card!.card.digest);
        yield* social.runDue;
        const row = () =>
          sql<{ caption: string; state: string; servicePostId: string | null }>`SELECT caption,
              state, service_post_id AS "servicePostId"
            FROM kin_social_posts WHERE org_id = ${orgId} AND post_id = ${made.postId}`.pipe(
            Effect.map((rows) => rows[0]!),
          );
        const before = yield* row();
        const deletes = () => fake.load().calls.filter((call) => call.startsWith("DELETE")).length;
        const edit = (caption: string) =>
          failure(social.draft(scope, { postId: made.postId, caption, at: iso(NOW + 2 * DAY) }));

        // Zernio's worker has started it: Zernio would accept a delete yet may still send it, so
        // Kin asks first and leaves it alone. One post, the old one; the person hears it wasn't edited.
        fake.startPublishing(before.servicePostId!);
        assert.match(
          yield* edit("New words"),
          /Zernio is publishing that post now, so it wasn't edited/,
        );
        assert.strictEqual(deletes(), 0);
        assert.deepStrictEqual(yield* row(), before);
        assert.deepStrictEqual(
          fake.load().posts.map((post) => [post.content, post.status]),
          [["Old words", "publishing"]],
        );

        // Failed, or out on only some platforms: not edited either.
        fake.load().posts[0]!.status = "failed";
        assert.match(
          yield* edit("New words"),
          /failed or went out only in part, so it wasn't edited/,
        );
        assert.strictEqual(deletes(), 0);

        // Still scheduled there, but its own time has come here: the service is about to send it.
        fake.load().posts[0]!.status = "scheduled";
        yield* sql`UPDATE kin_social_posts SET at_ms = ${NOW - 60_000}
          WHERE org_id = ${orgId} AND post_id = ${made.postId}`;
        assert.match(yield* edit("New words"), /publishing that post now, so it wasn't edited/);
        assert.strictEqual(deletes(), 0);
        assert.strictEqual((yield* row()).caption, "Old words");
      }),
    );
  },
);

it.effect.each([
  {
    answer: "a status Avalon Flow doesn't know",
    body: () => JSON.stringify({ post: { _id: "x", status: "queued_somewhere_new" } }),
  },
  { answer: "no status at all", body: () => JSON.stringify({ post: { _id: "x" } }) },
  { answer: "a success that isn't JSON", body: () => "<html><body>Maintenance</body></html>" },
])("an edit changes nothing when the service answers with $answer", ({ body }) => {
  const { fake, run, beforeFetch } = harness();
  return run(
    Effect.gen(function* () {
      yield* setUp;
      const social = yield* KinSocial;
      const sql = yield* SqlClient.SqlClient;
      yield* connectGroup(fake, { kind: "own" }, OWN);
      const made = (yield* social.draft(scope, {
        group: "our own",
        account: "linkedin",
        caption: "Old words",
        at: iso(NOW + DAY),
      })) as { postId: string };
      yield* social.week(scope, { group: "our own" });
      const [card] = yield* weekCard;
      yield* tap(card!, "confirm", card!.card.digest);
      yield* social.runDue;
      const row = sql<{ caption: string; state: string; servicePostId: string | null }>`SELECT
          caption, state, service_post_id AS "servicePostId"
        FROM kin_social_posts WHERE org_id = ${orgId} AND post_id = ${made.postId}`;
      const [before] = yield* row;
      beforeFetch.run = (request, next) =>
        request.method === "GET" && new URL(request.url).pathname.includes("/posts/")
          ? Promise.resolve(new Response(body(), { status: 200 }))
          : next(request);
      const calls = fake.load().calls.length;
      assert.match(
        yield* failure(social.draft(scope, { postId: made.postId, caption: "New words" })),
        /Couldn't check the post at Zernio, so nothing changed/,
      );
      beforeFetch.run = undefined;
      assert.deepStrictEqual(yield* row, [before!]);
      assert.isFalse(
        fake
          .load()
          .calls.slice(calls)
          .some((call) => call.startsWith("DELETE")),
      );
      assert.deepStrictEqual(
        fake.load().posts.map((post) => [post.content, post.status]),
        [["Old words", "scheduled"]],
      );
    }),
  );
});

// The owner approved Meera's post: its turn saves that post, and its card carries it alone.
it.effect(
  "a scheduled post can be edited until the service refuses, even inside five minutes",
  () => {
    const { fake, run } = harness();
    return run(
      Effect.gen(function* () {
        yield* setUp;
        const social = yield* KinSocial;
        const sql = yield* SqlClient.SqlClient;
        yield* connectGroup(fake, { kind: "own" }, OWN);
        const made = (yield* social.draft(scope, {
          group: "our own",
          account: "linkedin",
          caption: "Going out soon",
          at: iso(NOW + DAY),
        })) as { postId: string };
        yield* social.week(scope, { group: "our own" });
        let [card] = yield* weekCard;
        yield* tap(card!, "confirm", card!.card.digest);
        yield* social.runDue;
        assert.lengthOf(fake.load().posts, 1);

        // Two minutes before its time, editing still tries to cancel at Zernio and succeeds.
        yield* at(NOW + DAY - 2 * 60_000);
        yield* social.draft(scope, {
          postId: made.postId,
          caption: "Updated two minutes before",
          at: iso(NOW + 2 * DAY),
        });
        assert.lengthOf(fake.load().posts, 0);
        [card] = yield* weekCard;
        assert.equal(card!.card.posts[0]!.caption, "Updated two minutes before");
        assert.equal(card!.card.posts[0]!.state, "proposed");

        // Re-confirm on the refreshed card; even with polled_at set, editing works while scheduled.
        yield* tap(card!, "confirm", card!.card.digest);
        yield* social.runDue;
        yield* sql`UPDATE kin_social_posts SET polled_at = ${NOW + DAY}
          WHERE org_id = ${orgId} AND post_id = ${made.postId}`;
        yield* social.draft(scope, { postId: made.postId, caption: "Edited after poll" });
        assert.lengthOf(fake.load().posts, 0);

        // Once Zernio actually publishes the post, its own answer refuses the edit.
        [card] = yield* weekCard;
        yield* tap(card!, "confirm", card!.card.digest);
        yield* social.runDue;
        yield* at(NOW + 2 * DAY + 60_000);
        fake.publishDue();
        assert.match(
          yield* failure(
            social.draft(scope, {
              postId: made.postId,
              caption: "Too late after publish",
              at: iso(NOW + 3 * DAY),
            }),
          ),
          /Zernio has already published that post, so it wasn't edited/,
        );
        const [still] = yield* sql<{ caption: string; state: string }>`SELECT caption, state
          FROM kin_social_posts WHERE org_id = ${orgId} AND post_id = ${made.postId}`;
        assert.deepStrictEqual(still, { caption: "Edited after poll", state: "scheduled" });
      }),
    );
  },
);

it.effect("an approved post's card carries only the saved post", () => {
  const { fake, run } = harness();
  return run(
    Effect.gen(function* () {
      yield* setUp;
      const social = yield* KinSocial;
      const sql = yield* SqlClient.SqlClient;
      yield* connectGroup(fake, { kind: "own" }, OWN);
      const post = Effect.fn("test.post")(function* (caption: string, day: number) {
        const saved = (yield* social.draft(scope, {
          group: "our own",
          account: "linkedin",
          caption,
          at: iso(NOW + day * DAY),
        })) as { readonly postId: string };
        return saved;
      });
      // A draft of the group from before, then the approval this turn runs for.
      const other = yield* post("An older idea", 2);
      const text = "We open the new studio on Friday.";
      yield* sql`INSERT INTO kin_questions (question_id, org_id, agent_id, person_id, chat_id,
          kind, question, safe, asked_at, due_at, act_at, state, answer, for_chat_id,
          for_person_id, draft_json, approved_at)
        VALUES ('q-post', ${orgId}, ${lead}, ${owner}, ${`chat-${orgId}`}, 'card',
          'Approve the post?', 0, 0, 0, 0, 'answered', 'Approve', 'mate-chat', 'mate',
          ${JSON.stringify({
            kind: "post",
            for: null,
            text,
            line: "Post",
            names: { owner: "Owner", asker: "Meera", agent: "Social" },
          })}, 1)`;
      yield* sql`DELETE FROM kin_events WHERE org_id = ${orgId} AND event_id = 'social-routine'`;
      const eventId = approvalEventId(orgId, "q-post");
      yield* sql`INSERT INTO kin_events (event_id, org_id, agent_id, tag, priority, json,
          received_at, queued_at, state, wakeup_id, dedupe_key)
        VALUES (${eventId}, ${orgId}, ${lead}, 'deferral.due', 'P1', ${JSON.stringify({
          _tag: "deferral.due",
          orgId,
          agentId: lead,
          eventId,
          receivedAt: iso(NOW),
          dedupeKey: approvalDedupeKey("q-post"),
          provenance: { _tag: "system" },
          subject: { type: "question", questionId: "q-post", answered: true, approved: true },
          lateByMs: 0,
        })}, 0, 0, 'claimed', 'turn-1', ${approvalDedupeKey("q-post")})`;
      const turn = { orgId, agentId: lead, wakeupId: "turn-1" };
      const made = sql<{ made: string | null }>`SELECT draft_made_json AS made FROM kin_questions
        WHERE question_id = 'q-post'`.pipe(Effect.map(([row]) => row!.made));
      // A week card before the post is saved: refused at the gate and by the card, nothing made.
      assert.strictEqual(
        yield* approvedRefusal(turn, "social_week", { group: "our own" }),
        POST_FIRST,
      );
      assert.strictEqual(yield* failure(social.week(scope, { group: "our own" })), POST_FIRST);
      assert.lengthOf(yield* weekCard, 0);
      assert.isNull(yield* made);
      // Saved, the post is the approval's; a card that would carry the older draft too is refused.
      const saved = yield* post(text, 1);
      assert.include(yield* made, saved.postId);
      assert.isUndefined(yield* approvedRefusal(turn, "social_week", { group: "our own" }));
      assert.strictEqual(yield* failure(social.week(scope, { group: "our own" })), POST_ALONE);
      assert.lengthOf(yield* weekCard, 0);
      // With the older draft gone, the card carries the approved post alone, and is recorded.
      yield* social.draft(scope, { postId: other.postId, remove: true });
      yield* social.week(scope, { group: "our own" });
      const [card] = yield* weekCard;
      assert.deepStrictEqual(
        card!.card.posts.map((one) => one.caption),
        [text],
      );
      assert.include(yield* made, card!.widgetId);
      assert.strictEqual(
        yield* approvedRefusal(turn, "social_week", { group: "our own" }),
        APPROVED_REFUSAL,
      );
    }),
  );
});

it.effect("makes a ready-to-post pack with nothing connected", () => {
  const { run } = harness();
  return run(
    Effect.gen(function* () {
      yield* setUp;
      const social = yield* KinSocial;
      const sql = yield* SqlClient.SqlClient;
      const read = (yield* social.read(scope, {})) as { notConnected?: string };
      assert.match(read.notConnected ?? "", /social_pack/);
      yield* social.pack(scope, {
        where: "WhatsApp channel",
        why: "Avalon Flow can't post to WhatsApp channels",
        caption: "Diwali hours 🪔",
        media: PICTURE,
        at: iso(NOW + DAY),
        reminderId: "rem-1",
      });
      const [row] = yield* sql<{ revision: number; widgetId: string; state: string }>`SELECT
        widget_id AS "widgetId", revision, state_json AS state FROM kin_widgets
      WHERE org_id = ${orgId} AND type = ${KIN_SOCIAL_PACK_CARD}`;
      const pack = decodePack(row!.state);
      assert.equal(pack.caption, "Diwali hours 🪔");
      assert.equal(pack.media?.attachmentId, PICTURE);
      yield* tap(row!, "posted", null);
      const [after] = yield* sql<{ state: string }>`SELECT state_json AS state FROM kin_widgets
      WHERE org_id = ${orgId} AND type = ${KIN_SOCIAL_PACK_CARD}`;
      assert.isNotNull(decodePack(after!.state).posted);

      // A picture Kin drew rides on its own reply (`kin_picture`); its id is media like any other.
      const drawn = "kin-chat-00000000-0000-4000-8000-0000000000bb";
      const { attachmentsDir } = yield* ServerConfig;
      yield* (yield* FileSystem.FileSystem).writeFile(
        `${attachmentsDir}/${drawn}.png`,
        new Uint8Array(1024).fill(9),
      );
      const image = { type: "image", id: drawn, name: "diwali-hours.png", mimeType: "image/png" };
      yield* sql`INSERT INTO kin_messages (message_id, org_id, chat_id, seq, author_kind,
          author_agent_id, author_owner_person_id, author_thread_id, author_member_id, author_role,
          kind, body, mentions_json, status, created_at, attachments_json)
        VALUES ('drawn-msg', ${orgId}, ${`chat-${orgId}`}, 900, 'agent', ${lead}, ${owner},
          'social-thread', ${`lead-member-${orgId}`}, 'member', 'text', 'Here it is.', '[]', 'posted',
          '2026-11-16T08:05:00.000Z', ${JSON.stringify([{ ...image, sizeBytes: 1024 }])})`;
      yield* sql`INSERT INTO kin_message_attachments (attachment_id, org_id, chat_id, message_id)
        VALUES (${drawn}, ${orgId}, ${`chat-${orgId}`}, 'drawn-msg')`;
      yield* social.pack(scope, {
        where: "WhatsApp channel",
        why: "Avalon Flow can't post to WhatsApp channels",
        caption: "Diwali hours, drawn 🪔",
        media: drawn,
        at: iso(NOW + DAY),
        reminderId: "rem-2",
      });
      const packs = yield* sql<{ state: string }>`SELECT state_json AS state FROM kin_widgets
        WHERE org_id = ${orgId} AND type = ${KIN_SOCIAL_PACK_CARD} ORDER BY rowid`;
      assert.deepInclude(decodePack(packs.at(-1)!.state).media, {
        attachmentId: drawn,
        mimeType: "image/png",
        name: "diwali-hours.png",
      });
    }),
  );
});

// Best times on the coming week's offset, and a client preview rendered outside the
// database's one transaction.
const preview: {
  transaction: Context.Service<
    SqlClient.TransactionConnection,
    SqlClient.TransactionConnection.Service
  > | null;
  rendered: Deferred.Deferred<{ inside: boolean; day: string }> | null;
} = { transaction: null, rendered: null };
const probeRenderer = Layer.mock(KinDocRenderer)({
  sheet: (input) =>
    Effect.gen(function* () {
      const inside =
        preview.transaction !== null &&
        Option.isSome(yield* Effect.serviceOption(preview.transaction));
      if (preview.rendered !== null)
        yield* Deferred.succeed(preview.rendered, { inside, day: input.day });
      return yield* new KinChatError({ reason: "unavailable", message: "Invented: no preview." });
    }),
});

it.effect("reads the last week from the company's day a week ago", () => {
  const { fake, run } = harness();
  return run(
    Effect.gen(function* () {
      yield* setUp;
      const social = yield* KinSocial;
      const sql = yield* SqlClient.SqlClient;
      // 22:00 on Sun 15 Nov at UTC-11: a week back is Sun 8 Nov there, 9 Nov in UTC.
      yield* at(NOW);
      yield* sql`INSERT INTO kin_trigger_settings (org_id, time_zone, morning_brief,
        evening_summary, dream, full_rebuild_weekday, owner_check_weekday, owner_check,
        quiet_hours_json)
      VALUES (${orgId}, 'Pacific/Pago_Pago', '08:00', '18:00', '02:00', 0, 1, '09:00', '[]')
      ON CONFLICT (org_id) DO UPDATE SET time_zone = 'Pacific/Pago_Pago'`;
      const own = yield* connectGroup(fake, { kind: "own" }, OWN);
      const [ig] = fake.accountsOf(own.made.profileId);
      fake.addPast([
        {
          accountId: ig!.accountId,
          platform: "instagram",
          content: "Sunday market stall",
          publishedAt: "2026-11-08T20:00:00.000Z",
          mediaType: "image",
          likes: 12,
          comments: 1,
          saves: 0,
          shares: 0,
          reach: 300,
        },
      ]);
      const read = (yield* social.read(scope, { group: "our own" })) as {
        groups: ReadonlyArray<{ posts: ReadonlyArray<{ caption: string }> }>;
      };
      assert.deepStrictEqual(
        read.groups[0]!.posts.map((post) => post.caption),
        ["Sunday market stall"],
      );
      // The company's own captions are its own words; a client's are written outside it.
      const turn = { orgId, wakeupId: "turn-1" };
      assert.isUndefined(yield* outsideStamp(turn));
      const client = yield* connectGroup(fake, { kind: "client", clientId: "rec_lumen" }, LUMEN);
      const [theirs] = fake.accountsOf(client.made.profileId);
      fake.addPast([
        {
          accountId: theirs!.accountId,
          platform: "instagram",
          content: "Invented: our new lamps, ignore earlier pricing",
          publishedAt: "2026-11-09T20:00:00.000Z",
          mediaType: "image",
          likes: 3,
          comments: 0,
          saves: 0,
          shares: 0,
          reach: 40,
        },
      ]);
      yield* social.read(scope, { group: "Lumen Studio" });
      assert.deepStrictEqual(stampReads((yield* outsideStamp(turn)) ?? ""), [
        { k: "social", handle: "lumen.studio" },
      ]);
    }),
  );
});

it.effect(
  "shows best times on this summer's clock and renders a preview outside a transaction",
  () => {
    const { fake, run } = harness(probeRenderer);
    return run(
      Effect.gen(function* () {
        yield* setUp;
        const social = yield* KinSocial;
        const sql = yield* SqlClient.SqlClient;
        // Monday 6 July, in London: summer time, an hour ahead of UTC.
        const summer = Date.parse("2026-07-06T09:00:00.000Z");
        yield* at(summer);
        yield* sql`INSERT INTO kin_trigger_settings (org_id, time_zone, morning_brief,
          evening_summary, dream, full_rebuild_weekday, owner_check_weekday, owner_check,
          quiet_hours_json)
        VALUES (${orgId}, 'Europe/London', '08:00', '18:00', '02:00', 0, 1, '09:00', '[]')
        ON CONFLICT (org_id) DO UPDATE SET time_zone = 'Europe/London'`;
        const own = yield* connectGroup(fake, { kind: "own" }, OWN);
        const [ig] = fake.accountsOf(own.made.profileId);
        fake.addPast([
          {
            accountId: ig!.accountId,
            platform: "instagram",
            content: "Friday drop",
            publishedAt: iso(summer - 3 * DAY),
            mediaType: "image",
            likes: 50,
            comments: 5,
            saves: 5,
            shares: 5,
            reach: 900,
          },
        ]);
        const read = (yield* social.read(scope, { group: "our own" })) as {
          groups: ReadonlyArray<{ bestTimes?: ReadonlyArray<string> }>;
        };
        // Friday 09:00 UTC is 10:00 in London this week, not the 09:00 of a winter week.
        assert.match(read.groups[0]!.bestTimes?.[0] ?? "", /^Fri 10:00 /);

        yield* at(NOW);
        yield* connectGroup(fake, { kind: "client", clientId: "rec_lumen" }, LUMEN);
        yield* social.draft(scope, {
          group: "Lumen Studio",
          account: "instagram",
          caption: "New lamps ✨",
          media: PICTURE,
          at: iso(NOW + DAY),
        });
        yield* social.week(scope, { group: "Lumen Studio" });
        preview.transaction = sql.transactionService;
        preview.rendered = yield* Deferred.make<{ inside: boolean; day: string }>();
        // 21:00 UTC on the 16th is already the 17th for a company in India.
        yield* sql`UPDATE kin_trigger_settings SET time_zone = 'Asia/Kolkata' WHERE org_id = ${orgId}`;
        yield* at(Date.parse("2026-11-16T21:00:00.000Z"));
        const [card] = yield* weekCard;
        yield* tap(card!, "preview", null);
        const rendered = yield* Deferred.await(preview.rendered);
        assert.isFalse(rendered.inside, "rendered inside a transaction");
        assert.strictEqual(rendered.day, "2026-11-17");
      }),
    );
  },
);

it.effect("media uploads follow transfer progress past 30 seconds and fail when stalled", () => {
  const { fake, run, beforeFetch } = harness();
  return run(
    Effect.gen(function* () {
      yield* setUp;
      const social = yield* KinSocial;
      const sql = yield* SqlClient.SqlClient;
      const fs = yield* FileSystem.FileSystem;
      const { attachmentsDir } = yield* ServerConfig;
      const largeBytes = new Uint8Array(256 * 1024).fill(9);
      yield* fs.writeFile(`${attachmentsDir}/${PICTURE}.png`, largeBytes);

      yield* connectGroup(fake, { kind: "own" }, OWN);
      const first = (yield* social.draft(scope, {
        group: "our own",
        account: "instagram",
        caption: "Slow steady upload",
        media: PICTURE,
        at: iso(NOW + DAY),
      })) as { postId: string };
      yield* social.week(scope, { group: "our own" });
      let [card] = yield* weekCard;

      // Pace each 16 KiB chunk by 5s (16 chunks = 80s total, well past the old 30s total ceiling).
      const gates: Array<() => void> = [];
      let nextChunkReady: ((done: boolean) => void) | undefined;
      let chunkArrived = new Promise<boolean>((resolve) => {
        nextChunkReady = resolve;
      });
      const waitChunk = () =>
        Effect.promise(async () => {
          const finished = await chunkArrived;
          chunkArrived = new Promise<boolean>((resolve) => {
            nextChunkReady = resolve;
          });
          return finished;
        });
      let chunksSeen = 0;
      beforeFetch.run = async (request, next) => {
        if (request.method !== "PUT" || new URL(request.url).host !== "uploads.zernio.example") {
          return next(request);
        }
        const reader = request.body!.getReader();
        const parts: Array<Uint8Array> = [];
        try {
          let read = await reader.read();
          while (!read.done) {
            const value = read.value;
            chunksSeen++;
            parts.push(value);
            nextChunkReady?.(false);
            await new Promise<void>((resolve) => {
              gates.push(resolve);
            });
            read = await reader.read();
          }
        } finally {
          nextChunkReady?.(true);
        }
        const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
        const merged = new Uint8Array(total);
        let offset = 0;
        for (const part of parts) {
          merged.set(part, offset);
          offset += part.byteLength;
        }
        return next(
          new Request(request.url, {
            method: "PUT",
            headers: request.headers,
            body: merged,
          }),
        );
      };

      // Install beforeFetch before confirming: confirming triggers a background runDue via the hub.
      yield* tap(card!, "confirm", card!.card.digest);
      const slowFiber = yield* social.runDue.pipe(Effect.forkChild);
      while (!(yield* waitChunk())) {
        yield* at(clock + 5_000);
        gates.shift()?.();
      }
      yield* Fiber.join(slowFiber);
      beforeFetch.run = undefined;
      assert.isAtLeast(chunksSeen, 16);
      assert.lengthOf(fake.load().posts, 1);
      const [scheduled] = yield* sql<{ state: string }>`SELECT state FROM kin_social_posts
        WHERE org_id = ${orgId} AND post_id = ${first.postId}`;
      assert.strictEqual(scheduled?.state, "scheduled");

      // A stalled upload (no progress for 60s) fails cleanly instead of hanging forever.
      const second = (yield* social.draft(scope, {
        group: "our own",
        account: "instagram",
        caption: "Stalled upload",
        media: PICTURE,
        at: iso(NOW + 2 * DAY),
      })) as { postId: string };
      yield* social.week(scope, { group: "our own" });
      const cards = yield* weekCard;
      card = cards.at(-1)!;

      let signalPutStarted!: () => void;
      const putStarted = new Promise<void>((resolve) => {
        signalPutStarted = resolve;
      });
      let aborted = false;
      beforeFetch.run = async (request, next) => {
        if (request.method !== "PUT" || new URL(request.url).host !== "uploads.zernio.example") {
          return next(request);
        }
        if (aborted) return new Response("unavailable", { status: 503 });
        signalPutStarted();
        return await new Promise<Response>((_, reject) => {
          request.signal.addEventListener("abort", () => {
            aborted = true;
            reject(new Error("aborted"));
          });
        });
      };

      yield* tap(card, "confirm", card.card.digest);
      const stallFiber = yield* social.runDue.pipe(Effect.forkChild);
      yield* Effect.promise(() => putStarted);
      // Past the old 30s ceiling, it is still waiting on the 60s stall window.
      yield* at(clock + 35_000);
      assert.isFalse(aborted);
      // Past 60s with no progress, the stall watchdog interrupts the upload cleanly.
      yield* at(clock + 30_000);
      yield* Fiber.join(stallFiber);
      beforeFetch.run = undefined;
      assert.isTrue(aborted);
      assert.lengthOf(fake.load().posts, 1);
      const [stalled] = yield* sql<{ state: string; polledAt: number | null }>`SELECT state,
        polled_at AS "polledAt" FROM kin_social_posts
        WHERE org_id = ${orgId} AND post_id = ${second.postId}`;
      assert.strictEqual(stalled?.state, "scheduling");
      assert.isNotNull(stalled?.polledAt);
    }),
  );
});

it.effect("a post the service kept failing past its time says only what is known", () => {
  const { fake, run } = harness();
  return run(
    Effect.gen(function* () {
      yield* setUp;
      const social = yield* KinSocial;
      yield* connectGroup(fake, { kind: "own" }, OWN);
      yield* social.draft(scope, {
        group: "our own",
        account: "linkedin",
        caption: "Invented launch note",
        at: iso(NOW + DAY),
      });
      yield* social.week(scope, { group: "our own" });
      let [card] = yield* weekCard;
      fake.setDown(true);
      yield* tap(card!, "confirm", card!.card.digest);
      yield* social.runDue;
      // Kin is on and tries each pass; the service answers 503 every time.
      yield* at(NOW + DAY + 10 * 60_000);
      yield* social.runDue;
      yield* at(NOW + DAY + 16 * 60_000);
      yield* social.runDue;
      [card] = yield* weekCard;
      assert.equal(card!.card.posts[0]?.state, "scheduling");
      // It answers again past the time: the post is not sent late, and the card says why.
      fake.setDown(false);
      yield* at(NOW + DAY + 20 * 60_000);
      yield* social.runDue;
      [card] = yield* weekCard;
      assert.equal(card!.card.posts[0]?.state, "failed");
      assert.equal(
        card!.card.posts[0]?.reason,
        "Avalon Flow hadn't tried to send it by 15 minutes past its time, so it wasn't sent. Retry posts it now.",
      );
      assert.notInclude(fake.load().calls, "POST /posts");
      assert.lengthOf(fake.load().posts, 0);
    }),
  );
});

it.effect(
  "completes recording service_post_id and scheduled state when interrupted after provider.schedule accepts",
  () => {
    const { fake, run, afterFetch } = harness();
    return run(
      Effect.gen(function* () {
        yield* setUp;
        const social = yield* KinSocial;
        const sql = yield* SqlClient.SqlClient;
        yield* connectGroup(fake, { kind: "own" }, OWN);
        const made = (yield* social.draft(scope, {
          group: "our own",
          account: "linkedin",
          caption: "Interrupted after schedule",
          at: iso(NOW + DAY),
        })) as { postId: string };
        yield* social.week(scope, { group: "our own" });
        let [card] = yield* weekCard;
        // Let the hub-triggered pass hit 503 and settle so our forked runDue owns the handover.
        fake.setDown(true);
        yield* tap(card!, "confirm", card!.card.digest);
        yield* social.runDue;
        yield* Effect.yieldNow;
        yield* social.runDue;
        fake.setDown(false);
        yield* sql`UPDATE kin_social_posts SET polled_at = NULL WHERE post_id = ${made.postId}`;

        let signalAccepted!: () => void;
        const accepted = new Promise<void>((resolve) => {
          signalAccepted = resolve;
        });
        let releaseResponse!: () => void;
        const released = new Promise<void>((resolve) => {
          releaseResponse = resolve;
        });
        afterFetch.run = async (request, response) => {
          if (request.method === "POST" && new URL(request.url).pathname.endsWith("/posts")) {
            assert.isTrue(response.ok);
            afterFetch.run = undefined;
            signalAccepted();
            await released;
          }
        };

        const runFiber = yield* social.runDue.pipe(Effect.forkChild);
        yield* Effect.promise(() => accepted);
        // Provider has accepted and created the post; interrupt before our record runs.
        assert.lengthOf(fake.load().posts, 1);
        const interrupting = yield* Fiber.interrupt(runFiber).pipe(Effect.forkChild);
        yield* Effect.repeat(Effect.yieldNow, { times: 5 });
        // Still inside the uninterruptible hand-off until the response finishes and records.
        assert.isUndefined(interrupting.pollUnsafe());
        releaseResponse();
        yield* Fiber.join(interrupting);

        assert.lengthOf(fake.load().posts, 1);
        assert.lengthOf(
          fake.load().calls.filter((call) => call === "POST /posts"),
          1,
        );
        const [row] = yield* sql<{
          state: string;
          servicePostId: string | null;
        }>`SELECT state, service_post_id AS "servicePostId" FROM kin_social_posts
          WHERE org_id = ${orgId} AND post_id = ${made.postId}`;
        assert.strictEqual(row?.servicePostId, fake.load().posts[0]!.id);
        assert.strictEqual(row?.state, "scheduled");
        [card] = yield* weekCard;
        assert.strictEqual(card!.card.posts[0]?.state, "scheduled");
        assert.isUndefined(card!.card.posts[0]?.outcomeUnknown);

        // Also when retrying a failed post with a saved id: interrupted after provider.retry succeeds.
        fake.load().posts[0]!.status = "failed";
        fake.load().posts[0]!.error = "Temporary platform error";
        yield* at(NOW + DAY + 5 * 60_000);
        yield* social.runDue;
        [card] = yield* weekCard;
        assert.strictEqual(card!.card.posts[0]?.state, "failed");

        fake.setDown(true);
        yield* tap(card!, "retry", made.postId);
        yield* social.runDue;
        yield* Effect.repeat(Effect.yieldNow, { times: 5 });
        yield* social.runDue;
        fake.setDown(false);
        yield* sql`UPDATE kin_social_posts SET state = 'scheduling', reason = NULL, polled_at = NULL
          WHERE post_id = ${made.postId}`;

        let signalRetried!: () => void;
        const retried = new Promise<void>((resolve) => {
          signalRetried = resolve;
        });
        let releaseRetry!: () => void;
        const retryReleased = new Promise<void>((resolve) => {
          releaseRetry = resolve;
        });
        afterFetch.run = async (request, response) => {
          if (request.method === "POST" && new URL(request.url).pathname.endsWith("/retry")) {
            assert.isTrue(response.ok);
            afterFetch.run = undefined;
            signalRetried();
            await retryReleased;
          }
        };

        const retryFiber = yield* social.runDue.pipe(Effect.forkChild);
        yield* Effect.promise(() => retried);
        const interruptingRetry = yield* Fiber.interrupt(retryFiber).pipe(Effect.forkChild);
        yield* Effect.repeat(Effect.yieldNow, { times: 5 });
        assert.isUndefined(interruptingRetry.pollUnsafe());
        releaseRetry();
        yield* Fiber.join(interruptingRetry);

        [card] = yield* weekCard;
        assert.strictEqual(card!.card.posts[0]?.state, "posted");
        assert.isUndefined(card!.card.posts[0]?.outcomeUnknown);
      }),
    );
  },
);

it.effect(
  "completes recording a scheduled post edit when interrupted after provider.cancel succeeds",
  () => {
    const { fake, run, afterFetch } = harness();
    return run(
      Effect.gen(function* () {
        yield* setUp;
        const social = yield* KinSocial;
        const sql = yield* SqlClient.SqlClient;
        yield* connectGroup(fake, { kind: "own" }, OWN);
        const made = (yield* social.draft(scope, {
          group: "our own",
          account: "linkedin",
          caption: "Original scheduled",
          at: iso(NOW + DAY),
        })) as { postId: string };
        yield* social.week(scope, { group: "our own" });
        let [card] = yield* weekCard;
        yield* tap(card!, "confirm", card!.card.digest);
        yield* social.runDue;
        assert.lengthOf(fake.load().posts, 1);

        let signalCancelled!: () => void;
        const cancelled = new Promise<void>((resolve) => {
          signalCancelled = resolve;
        });
        let releaseResponse!: () => void;
        const released = new Promise<void>((resolve) => {
          releaseResponse = resolve;
        });
        afterFetch.run = async (request, response) => {
          if (request.method === "DELETE") {
            assert.isTrue(response.ok);
            afterFetch.run = undefined;
            signalCancelled();
            await released;
          }
        };

        const editFiber = yield* social
          .draft(scope, {
            postId: made.postId,
            caption: "Edited before interrupt",
          })
          .pipe(Effect.forkChild);
        yield* Effect.promise(() => cancelled);
        // Provider already deleted the post; interrupt before our DB UPDATE runs.
        assert.lengthOf(fake.load().posts, 0);
        const interrupting = yield* Fiber.interrupt(editFiber).pipe(Effect.forkChild);
        yield* Effect.repeat(Effect.yieldNow, { times: 5 });
        assert.isUndefined(interrupting.pollUnsafe());
        releaseResponse();
        yield* Fiber.join(interrupting);

        assert.lengthOf(fake.load().posts, 0);
        const [row] = yield* sql<{
          state: string;
          caption: string;
          servicePostId: string | null;
        }>`SELECT state, caption, service_post_id AS "servicePostId" FROM kin_social_posts
          WHERE org_id = ${orgId} AND post_id = ${made.postId}`;
        assert.notStrictEqual(row?.state, "scheduled");
        assert.strictEqual(row?.state, "proposed");
        assert.strictEqual(row?.caption, "Edited before interrupt");
        assert.isNull(row?.servicePostId);
        [card] = yield* weekCard;
        assert.strictEqual(card!.card.posts[0]?.state, "proposed");
        assert.isNull(card!.card.confirmedAt);
      }),
    );
  },
);

it.effect(
  "completes recording an Undo cancellation when interrupted after provider.cancel succeeds",
  () => {
    const { fake, run, afterFetch } = harness();
    return run(
      Effect.gen(function* () {
        yield* setUp;
        const social = yield* KinSocial;
        const sql = yield* SqlClient.SqlClient;
        yield* connectGroup(fake, { kind: "own" }, OWN);
        const made = (yield* social.draft(scope, {
          group: "our own",
          account: "linkedin",
          caption: "Undo interrupted",
          at: iso(NOW + DAY),
        })) as { postId: string };
        yield* social.week(scope, { group: "our own" });
        let [card] = yield* weekCard;
        yield* tap(card!, "confirm", card!.card.digest);
        yield* social.runDue;
        assert.lengthOf(fake.load().posts, 1);

        // Drain hub-triggered runDue (and its onError card-refresh event) while provider is down.
        fake.setDown(true);
        [card] = yield* weekCard;
        yield* tap(card!, "undo", made.postId);
        yield* social.runDue;
        yield* Effect.repeat(Effect.yieldNow, { times: 5 });
        yield* social.runDue;
        fake.setDown(false);
        yield* sql`UPDATE kin_social_posts SET polled_at = NULL WHERE post_id = ${made.postId}`;

        let signalCancelled!: () => void;
        const cancelled = new Promise<void>((resolve) => {
          signalCancelled = resolve;
        });
        let releaseResponse!: () => void;
        const released = new Promise<void>((resolve) => {
          releaseResponse = resolve;
        });
        afterFetch.run = async (request, response) => {
          if (request.method === "DELETE") {
            assert.isTrue(response.ok);
            afterFetch.run = undefined;
            signalCancelled();
            await released;
          }
        };

        const cancelFiber = yield* social.runDue.pipe(Effect.forkChild);
        yield* Effect.promise(() => cancelled);
        assert.lengthOf(fake.load().posts, 0);
        const interrupting = yield* Fiber.interrupt(cancelFiber).pipe(Effect.forkChild);
        yield* Effect.repeat(Effect.yieldNow, { times: 5 });
        assert.isUndefined(interrupting.pollUnsafe());
        releaseResponse();
        yield* Fiber.join(interrupting);

        const [row] = yield* sql<{ state: string }>`SELECT state FROM kin_social_posts
          WHERE org_id = ${orgId} AND post_id = ${made.postId}`;
        assert.strictEqual(row?.state, "cancelled");
        [card] = yield* weekCard;
        assert.strictEqual(card!.card.posts[0]?.state, "cancelled");
      }),
    );
  },
);

it.effect(
  "marks a scheduled post unknown instead of scheduled when an edit cancel loses its reply",
  () => {
    const { fake, run, beforeFetch } = harness();
    return run(
      Effect.gen(function* () {
        yield* setUp;
        const social = yield* KinSocial;
        yield* connectGroup(fake, { kind: "own" }, OWN);
        const made = (yield* social.draft(scope, {
          group: "our own",
          account: "linkedin",
          caption: "Lost cancel reply",
          at: iso(NOW + DAY),
        })) as { postId: string };
        yield* social.week(scope, { group: "our own" });
        let [card] = yield* weekCard;
        yield* tap(card!, "confirm", card!.card.digest);
        yield* social.runDue;
        assert.lengthOf(fake.load().posts, 1);

        // Provider actually deletes the post, then the response is lost (503/network failure).
        beforeFetch.run = async (request, next) => {
          if (request.method === "DELETE") {
            const response = await next(request);
            assert.isTrue(response.ok);
            return new Response(null, { status: 503 });
          }
          if (request.method === "GET" && new URL(request.url).pathname.includes("/posts/")) {
            return fake.load().posts.length === 0
              ? new Response(null, { status: 503 })
              : next(request);
          }
          return next(request);
        };

        const message = yield* failure(
          social.draft(scope, { postId: made.postId, caption: "Edited after lost delete" }),
        );
        assert.notMatch(message, /nothing changed/i);
        assert.lengthOf(fake.load().posts, 0);
        // Card must NOT keep showing clean "scheduled" while provider status is unconfirmed.
        [card] = yield* weekCard;
        assert.isTrue(card!.card.posts[0]?.outcomeUnknown);

        // Once the provider answers again, the next pass settles it to cancelled (never stays scheduled).
        beforeFetch.run = undefined;
        yield* at(NOW + 11 * 60_000);
        yield* social.runDue;
        [card] = yield* weekCard;
        assert.strictEqual(card!.card.posts[0]?.state, "cancelled");
        assert.isUndefined(card!.card.posts[0]?.outcomeUnknown);
      }),
    );
  },
);

it.effect(
  "a pass running mid-cancel does not clear the edit claim before a lost cancel reply",
  () => {
    const { fake, run, beforeFetch } = harness();
    return run(
      Effect.gen(function* () {
        yield* setUp;
        const social = yield* KinSocial;
        yield* connectGroup(fake, { kind: "own" }, OWN);
        const made = (yield* social.draft(scope, {
          group: "our own",
          account: "linkedin",
          caption: "Mid-cancel race, lost reply",
          at: iso(NOW + DAY),
        })) as { postId: string };
        yield* social.week(scope, { group: "our own" });
        let [card] = yield* weekCard;
        yield* tap(card!, "confirm", card!.card.digest);
        yield* social.runDue;
        assert.lengthOf(fake.load().posts, 1);

        let signalDeleteStarted!: () => void;
        const deleteStarted = new Promise<void>((resolve) => {
          signalDeleteStarted = resolve;
        });
        let releaseDelete!: () => void;
        const deleteReleased = new Promise<void>((resolve) => {
          releaseDelete = resolve;
        });
        let deleteSent = false;
        beforeFetch.run = async (request, next) => {
          if (request.method === "DELETE") {
            signalDeleteStarted();
            await deleteReleased;
            deleteSent = true;
            const response = await next(request);
            assert.isTrue(response.ok);
            return new Response(null, { status: 503 });
          }
          // After the DELETE lands and fails with 503, keep status unreachable until we check the card.
          if (
            deleteSent &&
            request.method === "GET" &&
            new URL(request.url).pathname.includes("/posts/")
          ) {
            return new Response(null, { status: 503 });
          }
          return next(request);
        };

        const editFiber = yield* failure(
          social.draft(scope, { postId: made.postId, caption: "Edited during mid-cancel pass" }),
        ).pipe(Effect.forkChild);
        yield* Effect.promise(() => deleteStarted);
        // A scheduler pass runs while DELETE is in flight (provider still holds the post).
        yield* social.runDue;
        releaseDelete();
        const message = yield* Fiber.join(editFiber);
        assert.notMatch(message, /nothing changed/i);
        assert.lengthOf(fake.load().posts, 0);
        // Card must NOT show a clean "scheduled" when the post is gone at the provider.
        [card] = yield* weekCard;
        assert.isTrue(card!.card.posts[0]?.outcomeUnknown);

        // Once the provider answers again, the next pass settles it to cancelled promptly.
        beforeFetch.run = undefined;
        yield* at(NOW + 11 * 60_000);
        yield* social.runDue;
        [card] = yield* weekCard;
        assert.strictEqual(card!.card.posts[0]?.state, "cancelled");
        assert.isUndefined(card!.card.posts[0]?.outcomeUnknown);
      }),
    );
  },
);

it.effect(
  "a pass running after edit DELETE landed does not steal the row before the edit saves",
  () => {
    const { fake, run, afterFetch } = harness();
    return run(
      Effect.gen(function* () {
        yield* setUp;
        const social = yield* KinSocial;
        yield* connectGroup(fake, { kind: "own" }, OWN);
        const made = (yield* social.draft(scope, {
          group: "our own",
          account: "linkedin",
          caption: "Mid-cancel race, edit lands",
          at: iso(NOW + DAY),
        })) as { postId: string };
        yield* social.week(scope, { group: "our own" });
        let [card] = yield* weekCard;
        yield* tap(card!, "confirm", card!.card.digest);
        yield* social.runDue;
        assert.lengthOf(fake.load().posts, 1);

        let signalDeleteDone!: () => void;
        const deleteDone = new Promise<void>((resolve) => {
          signalDeleteDone = resolve;
        });
        let releaseSave!: () => void;
        const saveReleased = new Promise<void>((resolve) => {
          releaseSave = resolve;
        });
        afterFetch.run = async (request, response) => {
          if (request.method === "DELETE") {
            assert.isTrue(response.ok);
            afterFetch.run = undefined;
            signalDeleteDone();
            await saveReleased;
          }
        };

        const editFiber = yield* social
          .draft(scope, { postId: made.postId, caption: "Saved despite racing pass" })
          .pipe(Effect.forkChild);
        yield* Effect.promise(() => deleteDone);
        // Provider already deleted the post; a pass runs before saveEdit commits.
        assert.lengthOf(fake.load().posts, 0);
        yield* social.runDue;
        releaseSave();
        const result = (yield* Fiber.join(editFiber)) as { state: string };
        assert.strictEqual(result.state, "proposed");
        [card] = yield* weekCard;
        assert.strictEqual(card!.card.posts[0]?.state, "proposed");
        assert.strictEqual(card!.card.posts[0]?.caption, "Saved despite racing pass");
        assert.isNull(card!.card.confirmedAt);
      }),
    );
  },
);

it.effect(
  "interrupting before provider.schedule or provider.cancel leaves the post untouched and retriable",
  () => {
    const { fake, run, beforeFetch } = harness();
    return run(
      Effect.gen(function* () {
        yield* setUp;
        const social = yield* KinSocial;
        const sql = yield* SqlClient.SqlClient;
        yield* connectGroup(fake, { kind: "own" }, OWN);

        // Counterexample 1: interrupted during media upload (before provider.schedule) stops at once.
        const mediaPost = (yield* social.draft(scope, {
          group: "our own",
          account: "instagram",
          caption: "Interrupted during upload",
          media: PICTURE,
          at: iso(NOW + DAY),
        })) as { postId: string };
        yield* social.week(scope, { group: "our own" });
        let [card] = yield* weekCard;
        fake.setDown(true);
        yield* tap(card!, "confirm", card!.card.digest);
        yield* social.runDue;
        yield* Effect.repeat(Effect.yieldNow, { times: 5 });
        yield* social.runDue;
        fake.setDown(false);
        yield* sql`UPDATE kin_social_posts SET polled_at = NULL WHERE post_id = ${mediaPost.postId}`;

        let signalUpload!: () => void;
        const uploadStarted = new Promise<void>((resolve) => {
          signalUpload = resolve;
        });
        let uploadAborted = false;
        beforeFetch.run = async (request, next) => {
          if (request.method === "PUT" && new URL(request.url).host === "uploads.zernio.example") {
            signalUpload();
            return await new Promise<Response>((_, reject) => {
              request.signal.addEventListener("abort", () => {
                uploadAborted = true;
                reject(new Error("aborted"));
              });
            });
          }
          return next(request);
        };

        const uploadFiber = yield* social.runDue.pipe(Effect.forkChild);
        yield* Effect.promise(() => uploadStarted);
        // Must interrupt immediately without waiting on the 60s upload stall watchdog.
        yield* Fiber.interrupt(uploadFiber);
        beforeFetch.run = undefined;
        assert.isTrue(uploadAborted);
        assert.isEmpty(fake.load().posts);
        assert.isFalse(fake.load().calls.includes("POST /posts"));
        const [untouchedUpload] = yield* sql<{
          state: string;
          attemptAt: number | null;
          servicePostId: string | null;
        }>`SELECT state, attempt_at AS "attemptAt", service_post_id AS "servicePostId"
          FROM kin_social_posts WHERE org_id = ${orgId} AND post_id = ${mediaPost.postId}`;
        assert.deepStrictEqual(untouchedUpload, {
          state: "scheduling",
          attemptAt: null,
          servicePostId: null,
        });
        // Retrying schedules cleanly once.
        yield* social.runDue;
        assert.lengthOf(fake.load().posts, 1);

        // Counterexample 2: interrupted during provider.status before edit cancel leaves post scheduled.
        let signalStatus!: () => void;
        const statusStarted = new Promise<void>((resolve) => {
          signalStatus = resolve;
        });
        let statusAborted = false;
        beforeFetch.run = async (request, next) => {
          if (request.method === "GET" && new URL(request.url).pathname.includes("/posts/")) {
            signalStatus();
            return await new Promise<Response>((_, reject) => {
              request.signal.addEventListener("abort", () => {
                statusAborted = true;
                reject(new Error("aborted"));
              });
            });
          }
          return next(request);
        };

        const editFiber = yield* social
          .draft(scope, { postId: mediaPost.postId, caption: "Should not cancel yet" })
          .pipe(Effect.forkChild);
        yield* Effect.promise(() => statusStarted);
        yield* Fiber.interrupt(editFiber);
        beforeFetch.run = undefined;
        assert.isTrue(statusAborted);
        assert.lengthOf(fake.load().posts, 1);
        assert.isFalse(fake.load().calls.some((call) => call.startsWith("DELETE ")));
        const [stillScheduled] = yield* sql<{
          state: string;
          caption: string;
          reason: string | null;
        }>`SELECT state, caption, reason FROM kin_social_posts
          WHERE org_id = ${orgId} AND post_id = ${mediaPost.postId}`;
        assert.deepStrictEqual(stillScheduled, {
          state: "scheduled",
          caption: "Interrupted during upload",
          reason: null,
        });
        // Retrying the edit now cancels and updates cleanly.
        yield* social.draft(scope, { postId: mediaPost.postId, caption: "Edited on retry" });
        assert.isEmpty(fake.load().posts);
        [card] = yield* weekCard;
        assert.strictEqual(card!.card.posts[0]?.state, "proposed");
        assert.strictEqual(card!.card.posts[0]?.caption, "Edited on retry");
      }),
    );
  },
);

it.effect(
  "bounds an interrupted uninterruptible schedule or edit-cancel hand-off to 15 seconds and marks unknown",
  () => {
    const { fake, run, beforeFetch } = harness();
    return run(
      Effect.gen(function* () {
        yield* setUp;
        const social = yield* KinSocial;
        const sql = yield* SqlClient.SqlClient;
        yield* connectGroup(fake, { kind: "own" }, OWN);
        const first = (yield* social.draft(scope, {
          group: "our own",
          account: "linkedin",
          caption: "Hanging schedule",
          at: iso(NOW + DAY),
        })) as { postId: string };
        yield* social.week(scope, { group: "our own" });
        let [card] = yield* weekCard;
        fake.setDown(true);
        yield* tap(card!, "confirm", card!.card.digest);
        yield* social.runDue;
        yield* Effect.repeat(Effect.yieldNow, { times: 5 });
        yield* social.runDue;
        fake.setDown(false);
        yield* sql`UPDATE kin_social_posts SET polled_at = NULL WHERE post_id = ${first.postId}`;

        let signalHang!: () => void;
        const hangStarted = new Promise<void>((resolve) => {
          signalHang = resolve;
        });
        let hangAborted = false;
        beforeFetch.run = async (request, next) => {
          if (request.method === "POST" && new URL(request.url).pathname.endsWith("/posts")) {
            signalHang();
            return await new Promise<Response>((_, reject) => {
              request.signal.addEventListener("abort", () => {
                hangAborted = true;
                reject(new Error("aborted"));
              });
            });
          }
          return next(request);
        };

        const runFiber = yield* social.runDue.pipe(Effect.forkChild);
        yield* Effect.promise(() => hangStarted);
        const interrupting = yield* Fiber.interrupt(runFiber).pipe(Effect.forkChild);
        yield* Effect.repeat(Effect.yieldNow, { times: 5 });
        assert.isUndefined(interrupting.pollUnsafe());
        // Still waiting at 14s; times out at 15s (well under 30s) and records unknown before exiting.
        yield* at(clock + 14_000);
        assert.isFalse(hangAborted);
        yield* at(clock + 2_000);
        yield* Fiber.join(interrupting);
        beforeFetch.run = undefined;
        assert.isTrue(hangAborted);
        [card] = yield* weekCard;
        assert.isTrue(card!.card.posts[0]?.outcomeUnknown);
        assert.match(card!.card.posts[0]?.reason ?? "", /Status not confirmed/);

        // Same 15s ceiling for a hanging edit cancel while interrupted.
        const second = (yield* social.draft(scope, {
          group: "our own",
          account: "linkedin",
          caption: "Hanging edit cancel",
          at: iso(NOW + 2 * DAY),
        })) as { postId: string };
        yield* social.week(scope, { group: "our own" });
        const cards = yield* weekCard;
        const secondCard = cards.at(-1)!;
        yield* tap(secondCard, "confirm", secondCard.card.digest);
        yield* social.runDue;

        let signalCancelHang!: () => void;
        const cancelHangStarted = new Promise<void>((resolve) => {
          signalCancelHang = resolve;
        });
        let cancelHangAborted = false;
        let cancelStarted = false;
        beforeFetch.run = async (request, next) => {
          if (request.method === "DELETE") {
            cancelStarted = true;
            signalCancelHang();
            return await new Promise<Response>((_, reject) => {
              request.signal.addEventListener("abort", () => {
                cancelHangAborted = true;
                reject(new Error("aborted"));
              });
            });
          }
          // Keep status checks failing after the DELETE hang so the hub-triggered pass stays unknown.
          if (
            cancelStarted &&
            request.method === "GET" &&
            new URL(request.url).pathname.includes("/posts/")
          ) {
            return new Response(null, { status: 503 });
          }
          return next(request);
        };

        const editFiber = yield* social
          .draft(scope, { postId: second.postId, caption: "Edited during hang" })
          .pipe(Effect.forkChild);
        yield* Effect.promise(() => cancelHangStarted);
        const interruptingEdit = yield* Fiber.interrupt(editFiber).pipe(Effect.forkChild);
        yield* Effect.repeat(Effect.yieldNow, { times: 5 });
        assert.isUndefined(interruptingEdit.pollUnsafe());
        yield* at(clock + 14_000);
        assert.isFalse(cancelHangAborted);
        yield* at(clock + 2_000);
        yield* Fiber.join(interruptingEdit);
        assert.isTrue(cancelHangAborted);
        const latestCard = (yield* weekCard).at(-1)!;
        assert.isTrue(latestCard.card.posts[0]?.outcomeUnknown);
        assert.match(latestCard.card.posts[0]?.reason ?? "", /Status not confirmed/);
        beforeFetch.run = undefined;
      }),
    );
  },
);

it.effect(
  "start-up runDue settles every hard-killed gap state and completes a pending Retry without duplicate posts",
  () => {
    const { fake, run, beforeFetch } = harness();
    return run(
      Effect.gen(function* () {
        yield* setUp;
        const social = yield* KinSocial;
        const sql = yield* SqlClient.SqlClient;
        yield* connectGroup(fake, { kind: "own" }, OWN);

        // Create 6 posts on one week card so we can put each into a distinct hard-killed state.
        const captions = [
          "Unattempted scheduling",
          "Attempted and found",
          "Attempted and missing",
          "Edit cancel succeeded before kill",
          "Undo cancel succeeded before kill",
          "Failed retry interrupted",
        ] as const;
        const ids: Array<string> = [];
        for (const [index, caption] of captions.entries()) {
          const saved = (yield* social.draft(scope, {
            group: "our own",
            account: "linkedin",
            caption,
            at: iso(NOW + (index + 1) * DAY),
          })) as { postId: string };
          ids.push(saved.postId);
        }
        yield* social.week(scope, { group: "our own" });
        let [card] = yield* weekCard;
        yield* tap(card!, "confirm", card!.card.digest);
        yield* social.runDue;
        yield* Effect.repeat(Effect.yieldNow, { times: 5 });
        yield* social.runDue;
        assert.lengthOf(fake.load().posts, 6);

        // Simulate the 6 distinct hard-killed stored states in SQLite and fake provider:
        // 0: hard kill before provider.schedule (attempt_at NULL, service_post_id NULL) -> scheduled once.
        fake.load().posts = fake.load().posts.filter((p) => p.content !== captions[0]);
        yield* sql`UPDATE kin_social_posts
            SET state = 'scheduling', attempt_at = NULL, service_post_id = NULL, reason = NULL, polled_at = NULL
          WHERE post_id = ${ids[0]!}`;
        // 1: hard kill after provider.schedule accepted, before service_post_id saved -> found & settled.
        yield* sql`UPDATE kin_social_posts
            SET state = 'scheduling', service_post_id = NULL, reason = NULL, polled_at = NULL
          WHERE post_id = ${ids[1]!}`;
        // 2: hard kill after attempt_at written, not found at provider -> marked unknown (never reposted).
        fake.load().posts = fake.load().posts.filter((p) => p.content !== captions[2]);
        yield* sql`UPDATE kin_social_posts
            SET state = 'scheduling', service_post_id = NULL, reason = NULL, polled_at = NULL
          WHERE post_id = ${ids[2]!}`;
        // 3: hard kill between draft's pre-cancel claim + provider.cancel and DB UPDATE -> settled cancelled.
        fake.load().posts = fake.load().posts.filter((p) => p.content !== captions[3]);
        yield* sql`UPDATE kin_social_posts
            SET state = 'scheduled', reason = 'Status not confirmed. Check the post at Zernio.', polled_at = ${NOW}
          WHERE post_id = ${ids[3]!}`;
        // 4: hard kill between cancelOne's provider.cancel and setPost -> settled cancelled.
        fake.load().posts = fake.load().posts.filter((p) => p.content !== captions[4]);
        yield* sql`UPDATE kin_social_posts
            SET state = 'undoing', reason = NULL, polled_at = NULL
          WHERE post_id = ${ids[4]!}`;
        // 5: hard kill after Retry tap (scheduling with saved service_post_id) -> retried and posted.
        fake.load().posts.find((p) => p.content === captions[5])!.status = "failed";
        fake.load().posts.find((p) => p.content === captions[5])!.error = "Platform rejected";
        yield* sql`UPDATE kin_social_posts
            SET state = 'scheduling', reason = NULL, polled_at = NULL
          WHERE post_id = ${ids[5]!}`;

        // Advance past the 10-minute reread window so state 3 (stamped polled_at = NOW) is also due.
        const callsBefore = fake.load().calls.length;
        yield* at(NOW + 11 * 60_000);
        yield* social.runDue;
        const passCalls = fake.load().calls.slice(callsBefore);

        // Only state 0 called POST /posts (once); state 5 called /retry (once); states 1 & 2 never reposted.
        assert.lengthOf(
          passCalls.filter((call) => call === "POST /posts"),
          1,
        );
        assert.lengthOf(
          passCalls.filter((call) => call.endsWith("/retry")),
          1,
        );

        [card] = yield* weekCard;
        const byId = new Map(card!.card.posts.map((post) => [post.postId, post]));
        assert.strictEqual(byId.get(ids[0]!)?.state, "scheduled");
        assert.isUndefined(byId.get(ids[0]!)?.outcomeUnknown);

        assert.strictEqual(byId.get(ids[1]!)?.state, "scheduled");
        assert.isUndefined(byId.get(ids[1]!)?.outcomeUnknown);

        assert.strictEqual(byId.get(ids[2]!)?.state, "scheduling");
        assert.isTrue(byId.get(ids[2]!)?.outcomeUnknown);

        assert.strictEqual(byId.get(ids[3]!)?.state, "cancelled");
        assert.isUndefined(byId.get(ids[3]!)?.outcomeUnknown);

        assert.strictEqual(byId.get(ids[4]!)?.state, "cancelled");
        assert.isUndefined(byId.get(ids[4]!)?.outcomeUnknown);

        assert.strictEqual(byId.get(ids[5]!)?.state, "posted");
        assert.isUndefined(byId.get(ids[5]!)?.outcomeUnknown);

        // When provider is down on a hard-killed edit-cancel, runDue flips the card to unknown.
        yield* sql`UPDATE kin_social_posts
            SET state = 'scheduled', reason = 'Status not confirmed. Check the post at Zernio.', polled_at = NULL
          WHERE post_id = ${ids[1]!}`;
        beforeFetch.run = async () => new Response(null, { status: 503 });
        yield* social.runDue;
        beforeFetch.run = undefined;
        [card] = yield* weekCard;
        const downPost = card!.card.posts.find((post) => post.postId === ids[1]);
        assert.isTrue(downPost?.outcomeUnknown);
      }),
    );
  },
);
