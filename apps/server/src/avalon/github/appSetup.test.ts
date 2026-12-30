import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { vi } from "vite-plus/test";

import { ServerConfig } from "../../config.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { withFixtureClock } from "../fixtureClock.testkit.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import * as Setup from "./appSetup.ts";
import {
  HOOK_EVENTS,
  AVALON_GITHUB_HOOK_ROUTE,
  AvalonGitHubHook,
  make as makeHook,
} from "./appHook.ts";
import { emptyWorld, FakeGitHub } from "./fakeGitHub.ts";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as AppKey from "./appKey.ts";
import { AvalonKeychain } from "./Keychain.ts";
import { AvalonGitHubApp, AvalonGitHubAppConfig, make as makeApp } from "./AvalonGitHubApp.ts";
import { appKeyJson, fakeHttp, installApp } from "./AvalonGitHubApp.testkit.ts";

const orgId = AvalonOrgId.make("org-setup");
const T0 = Date.UTC(2026, 10, 17, 9, 0, 0);
const owner = { _tag: "person" as const, orgId, personId: AvalonPersonId.make("owner") };
const member = { _tag: "person" as const, orgId, personId: AvalonPersonId.make("member") };
const ORIGIN = "https://avalon.invented.example";
const PUBLIC = "https://avalon.public.example.test";

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const at = "2026-11-01T00:00:00.000Z";
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Studio', ${at})`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES ('owner', ${orgId}, 'owner', 'Owner', ${at}, 'owner'),
      ('member', ${orgId}, 'member', 'Member', ${at}, 'member')`;
});

/** Avalon with no App yet, over the fake GitHub, keeping the key in a real secret store. */
const setup = (options: { readonly hostAppId?: string } = {}) =>
  Effect.gen(function* () {
    yield* seed;
    const github = new FakeGitHub(emptyWorld("invented-owner", T0));
    github.world.manifestCodes = {
      "code-1": { name: "Avalon for Invented Studio", slug: "avalon-for-invented-studio" },
    };
    const store = yield* ServerSecretStore.ServerSecretStore;
    const appKey = yield* AppKey.make.pipe(
      Effect.provideService(AvalonKeychain, { appSecret: () => Effect.succeedNone }),
    );
    const kept = (appId: string) =>
      store
        .get(AppKey.appKeyName(appId))
        .pipe(Effect.map(Option.map((bytes) => new TextDecoder().decode(bytes))));
    const services = Layer.mergeAll(
      Layer.succeed(AppKey.AvalonGitHubAppKey, appKey),
      Layer.succeed(AvalonGitHubAppConfig, {
        appId: Option.fromNullishOr(options.hostAppId),
      }),
      fakeHttp(github),
      Layer.mock(AvalonIdentity)({
        owner: { orgId, personId: AvalonPersonId.make("owner") } as never,
        isAgentThread: () => false,
        isLeadThread: () => false,
      }),
      Layer.succeed(AvalonRefreshObserver, { touch: () => Effect.void }),
    );
    /** Avalon starting, as at boot or after a restart over the same state. */
    const boot = Effect.gen(function* () {
      const app = yield* makeApp.pipe(Effect.provide(services));
      const hook = yield* makeHook.pipe(Effect.provideService(AvalonGitHubApp, app));
      const flow = yield* Setup.make.pipe(
        Effect.provide(services),
        Effect.provideService(AvalonGitHubApp, app),
        Effect.provideService(AvalonGitHubHook, hook),
      );
      yield* app.refresh();
      return { app, flow };
    });
    const { app, flow } = yield* boot;
    return { github, kept, store, app, flow, boot };
  });

const layer = AvalonPersistence.layer.pipe(
  Layer.provideMerge(ServerSecretStore.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
  Layer.provideMerge(
    ServerConfig.layerTest(process.cwd(), { prefix: `${STORED_ID.githubAppDash}setup-` }),
  ),
  Layer.provideMerge(NodeServices.layer),
  Layer.provideMerge(NodeCrypto.layer),
  withFixtureClock(T0),
);

describe("making Avalon's GitHub App from Settings", () => {
  it.effect("only the owner level starts it", () =>
    Effect.gen(function* () {
      const { flow } = yield* setup();
      const refused = yield* Effect.flip(flow.start([member], orgId));
      assert.strictEqual(refused.reason, "not_allowed");
      const started = yield* flow.start([owner], orgId);
      assert.strictEqual(started.name, "Avalon Flow for Invented Studio");
      assert.match(started.path, /^\/api\/avalon\/github-app\/new\?state=[\w-]{20,}$/);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "posts a manifest that comes back to the owner's own Avalon, with a webhook only where Avalon has a public address",
    () =>
      Effect.gen(function* () {
        const { flow } = yield* setup();
        const manifestOf = Effect.fn("test.manifestOf")(function* (name: string) {
          const { path } = yield* flow.start([owner], orgId);
          const state = new URL(path, ORIGIN).searchParams.get("state") ?? "";
          const page = Option.getOrThrow(yield* flow.page(state, name, ORIGIN));
          assert.include(page, `action="https://github.com/settings/apps/new?state=${state}"`);
          return JSON.parse(
            (/name="manifest" value="([^"]+)"/.exec(page)?.[1] ?? "{}").replaceAll("&quot;", '"'),
          ) as Record<string, unknown>;
        });
        assert.isTrue(Option.isNone(yield* flow.page("forged", "", ORIGIN)));
        const manifest = yield* manifestOf("  Avalon   for Studio ");
        assert.strictEqual(manifest.name, "Avalon for Studio");
        assert.strictEqual(manifest.redirect_url, `${ORIGIN}/api/avalon/github-app/created`);
        assert.isUndefined(manifest.hook_attributes);
        assert.deepStrictEqual(manifest.default_events, []);
        assert.notProperty(manifest.default_permissions as object, "administration");

        // The webhook goes to Avalon's own public address, never the browser's origin.
        const hooked = yield* manifestOf("").pipe(
          Effect.provide(
            ConfigProvider.layer(
              ConfigProvider.fromUnknown({ AVALON_ENABLED: true, AVALON_PUBLIC_URL: PUBLIC }),
            ),
          ),
        );
        assert.deepStrictEqual(hooked.hook_attributes, {
          url: `${PUBLIC}${AVALON_GITHUB_HOOK_ROUTE}`,
          active: true,
        });
        assert.deepStrictEqual(hooked.default_events, Object.keys(HOOK_EVENTS));
        assert.strictEqual(hooked.redirect_url, `${ORIGIN}/api/avalon/github-app/created`);
        assert.deepStrictEqual(hooked.default_permissions, manifest.default_permissions);
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "spends the state before the code, uses the code once, and keeps the key only in the secret store",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const { stateDir } = yield* ServerConfig;
        const { github, kept, app, flow } = yield* setup();
        using handled = vi.spyOn(github, "handle");
        const conversions = () =>
          github.world.calls.filter((call) => call.startsWith("POST app-manifests/")).length;

        const forged = yield* flow.complete("forged", "code-1");
        assert.isFalse(forged.ok);
        assert.strictEqual(conversions(), 0);

        const begin = () =>
          Effect.map(flow.start([owner], orgId), ({ path }) =>
            new URL(path, ORIGIN).searchParams.get("state")!,
          );
        // Someone removed after starting it can't finish it.
        const sql = yield* SqlClient.SqlClient;
        const left = yield* begin();
        yield* sql`UPDATE avalon_people SET access = 'member', removed_at = 1 WHERE person_id = ${owner.personId}`;
        assert.isFalse((yield* flow.complete(left, "code-1")).ok);
        yield* sql`UPDATE avalon_people SET access = 'owner', removed_at = NULL WHERE person_id = ${owner.personId}`;
        assert.strictEqual(conversions(), 0);

        const [state, slower] = [yield* begin(), yield* begin()];
        const done = yield* flow.complete(state, "code-1");
        assert.isTrue(done.ok);
        // The first one made stays.
        assert.match((yield* flow.complete(slower, "code-1")).detail, /already has/);
        assert.strictEqual(done.title, "Avalon for Invented Studio is set up");
        assert.match(
          Option.getOrElse(yield* kept("9100"), () => ""),
          /BEGIN RSA PRIVATE KEY/,
        );
        const stored = yield* fs.readFileString(`${stateDir}/kin/gh-app/app.json`);
        assert.include(stored, '"appId":9100');
        assert.include(stored, '"by":"Owner"');
        assert.notInclude(stored, "PRIVATE KEY");
        assert.notInclude(JSON.stringify(done), "PRIVATE KEY");
        assert.deepStrictEqual(yield* app.origin!(), {
          source: "avalon",
          app: JSON.parse(stored),
        });
        // In use straight away: no env line, no restart.
        assert.strictEqual((yield* app.state())._tag, "ok");

        // The same redirect again reaches nothing: the state is spent.
        const replay = yield* flow.complete(state, "code-1");
        assert.isFalse(replay.ok);
        assert.strictEqual(conversions(), 1);
        // A second App can't be started over this one.
        assert.match((yield* Effect.flip(flow.start([owner], orgId))).message, /already has/);

        const repo = "invented-owner/app";
        const repoPath = `/repos/${repo}`;
        github.addRepo({ full_name: repo });
        github.world.app!.installations.push({
          id: 7,
          account: "invented-owner",
          repos: [repo],
          permissions: { contents: "read" },
        });
        yield* app.lookAgain();
        const installed = (yield* app.on(repo))!;
        yield* installed.call({
          path: `${repoPath}?for=api`,
          headers: { Accept: "application/vnd.github.raw", accept: "application/json" },
        });
        const reader = (yield* app.reader!(repo))!;
        yield* reader.get(repoPath, { accept: "application/vnd.github.diff" });
        const headersFor = (method: string, path: string) => {
          const headers = handled.mock.calls.find(
            ([verb, url]) => verb === method && url === path,
          )?.[2];
          return [headers?.accept, headers?.["x-github-api-version"], headers?.["user-agent"]];
        };
        assert.deepStrictEqual(
          [
            headersFor("POST", "/app-manifests/code-1/conversions"),
            headersFor("GET", "/app"),
            headersFor("GET", `${repoPath}?for=api`),
            headersFor("GET", repoPath),
          ],
          [
            ["application/vnd.github+json", "2022-11-28", "avalon"],
            ["application/vnd.github+json", "2022-11-28", "avalon"],
            ["application/vnd.github.raw", "2022-11-28", "avalon"],
            ["application/vnd.github.diff", "2022-11-28", "avalon"],
          ],
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect("a code GitHub already spent leaves nothing behind", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { stateDir } = yield* ServerConfig;
      const { github, kept, flow } = yield* setup();
      github.world.manifestCodes = {};
      const state = new URL((yield* flow.start([owner], orgId)).path, ORIGIN).searchParams.get(
        "state",
      )!;
      const outcome = yield* flow.complete(state, "code-1");
      assert.isFalse(outcome.ok);
      assert.match(outcome.detail, /status 404/);
      assert.isTrue(Option.isNone(yield* kept("9100")));
      assert.isFalse(yield* fs.exists(`${stateDir}/kin/gh-app/app.json`));
    }).pipe(Effect.provide(layer)),
  );

  it.effect("disconnecting forgets the id and key, and says where the App can be deleted", () =>
    Effect.gen(function* () {
      const { kept, app, flow } = yield* setup();
      const state = new URL((yield* flow.start([owner], orgId)).path, ORIGIN).searchParams.get(
        "state",
      )!;
      yield* flow.complete(state, "code-1");
      assert.strictEqual(
        (yield* Effect.flip(flow.disconnect([member], orgId))).reason,
        "not_allowed",
      );
      assert.deepStrictEqual(yield* flow.disconnect([owner], orgId), {
        settingsUrl: "https://github.com/settings/apps/avalon-for-invented-studio",
      });
      assert.isTrue(Option.isNone(yield* kept("9100")));
      assert.deepStrictEqual(yield* app.origin!(), { source: "none" });
      assert.deepStrictEqual(yield* app.state(), { _tag: "none" });
    }).pipe(Effect.provide(layer)),
  );

  it.effect("Check again looks at the App now, at most once in two minutes, for owners only", () =>
    Effect.gen(function* () {
      const { github, app, flow } = yield* setup();
      const state = new URL((yield* flow.start([owner], orgId)).path, ORIGIN).searchParams.get(
        "state",
      )!;
      yield* flow.complete(state, "code-1");
      github.world.app!.public = false;
      yield* app.lookAgain();
      const visible = () =>
        app.state().pipe(Effect.map((now) => (now._tag === "ok" ? now.app.public : undefined)));
      const unsigned = () =>
        github.world.calls.filter((call) => call === "GET apps/avalon-for-invented-studio").length;
      assert.isFalse(yield* visible());
      // Made public on GitHub: one look sees it at once, not after the quarter-hour.
      github.world.app!.public = true;
      for (const people of [[member], []])
        assert.strictEqual((yield* Effect.flip(flow.look(people, orgId))).reason, "not_allowed");
      assert.isFalse(yield* visible());
      assert.deepStrictEqual(yield* flow.look([owner], orgId), { looked: true });
      assert.isTrue(yield* visible());
      // A second ask within two minutes sends nothing and keeps what Avalon saw.
      const asked = unsigned();
      github.world.app!.public = false;
      yield* TestClock.adjust("119 seconds");
      assert.deepStrictEqual(yield* flow.look([owner], orgId), { looked: false });
      assert.strictEqual(unsigned(), asked);
      assert.isTrue(yield* visible());
      yield* TestClock.adjust("1 second");
      assert.deepStrictEqual(yield* flow.look([owner], orgId), { looked: true });
      assert.strictEqual(unsigned(), asked + 1);
      assert.isFalse(yield* visible());
      // GitHub throttling the unsigned look says nothing about the App: what Avalon saw stands.
      github.world.failing = ["apps/avalon-for-invented-studio"];
      yield* TestClock.adjust("2 minutes");
      assert.deepStrictEqual(yield* flow.look([owner], orgId), { looked: true });
      assert.strictEqual(unsigned(), asked + 2);
      assert.isFalse(yield* visible());
    }).pipe(Effect.provide(layer)),
  );

  it.effect("Check again with no App, or no key to ask with, asks nothing and spends no wait", () =>
    Effect.gen(function* () {
      const { github, store, flow } = yield* setup();
      github.world.calls.length = 0;
      assert.deepStrictEqual(yield* flow.look([owner], orgId), { looked: false });
      const state = new URL((yield* flow.start([owner], orgId)).path, ORIGIN).searchParams.get(
        "state",
      )!;
      yield* flow.complete(state, "code-1");
      const key = Option.getOrThrow(yield* store.get(AppKey.appKeyName("9100")));
      yield* store.remove(AppKey.appKeyName("9100"));
      assert.deepStrictEqual(yield* flow.look([owner], orgId), { looked: false });
      yield* store.set(AppKey.appKeyName("9100"), key);
      assert.deepStrictEqual(yield* flow.look([owner], orgId), { looked: true });
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "an App the host's environment names is adopted once; Settings owns it after, and its Disconnect outlives a restart",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const { stateDir } = yield* ServerConfig;
        const file = `${stateDir}/kin/gh-app/app.json`;
        const { github, kept, store, boot } = yield* setup({ hostAppId: "9001" });
        // A host set up through its environment, its key already copied into the store.
        installApp(github, []);
        github.world.accounts = [{ login: "Invented-Owner", id: 7000, type: "User" }];
        yield* store.set(AppKey.appKeyName("9001"), new TextEncoder().encode(appKeyJson()));
        const first = yield* boot;
        assert.strictEqual((yield* first.app.state())._tag, "ok");
        assert.deepStrictEqual(JSON.parse(yield* fs.readFileString(file)), {
          appId: 9001,
          slug: "invented-avalon",
          name: "Invented Avalon",
          owner: "Invented-Owner",
          botLogin: "invented-avalon[bot]",
          at: null,
          by: null,
        });
        assert.strictEqual((yield* first.app.origin!()).source, "avalon");
        assert.match((yield* Effect.flip(first.flow.start([owner], orgId))).message, /already has/);

        assert.deepStrictEqual(yield* first.flow.disconnect([owner], orgId), {
          settingsUrl: "https://github.com/settings/apps/invented-avalon",
        });
        assert.isTrue(Option.isNone(yield* kept("9001")));
        // The environment still names the App; a restart leaves it disconnected.
        const second = yield* boot;
        assert.deepStrictEqual(yield* second.app.origin!(), { source: "none" });
        assert.deepStrictEqual(yield* second.app.state(), { _tag: "none" });
        assert.isFalse(yield* fs.exists(file));

        // A new App made in Settings stays Avalon's App across the next start too.
        github.world.manifestCodes = {
          "code-1": { name: "Avalon for Invented Studio", slug: "avalon-for-invented-studio" },
        };
        const state = new URL(
          (yield* second.flow.start([owner], orgId)).path,
          ORIGIN,
        ).searchParams.get("state")!;
        assert.isTrue((yield* second.flow.complete(state, "code-1")).ok);
        const third = yield* boot;
        const origin = yield* third.app.origin!();
        assert.strictEqual(origin.source === "avalon" ? origin.app.appId : null, 9100);
      }).pipe(Effect.provide(layer)),
  );
});
