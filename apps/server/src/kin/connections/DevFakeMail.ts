// @effect-diagnostics nodeBuiltinImport:off - the guarded lookup resolves with Node's own DNS.
import * as NodeDns from "node:dns";

import type { KinOrgId, KinPersonId } from "@t3tools/contracts";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";

import { ServerConfig, telemetryChannel } from "../../config.ts";
import { KinConnections } from "./ConnectionsService.ts";
import { devFakesAllowed, devFakeTools } from "./DevFakeTools.ts";
import * as EgressGuard from "./EgressGuard.ts";
import { type FakeMailProvider, fileStore, makeFakeMail } from "./FakeMail.ts";

/**
 * `vp run dev` with `KIN_DEV_FAKE_MAIL=google:a@x.example,microsoft:b@x.example`: Google and
 * Microsoft calls go to a local mailbox file instead, and those accounts are connected at start.
 * Only with a dev server in a build no release workflow made (`devFakesAllowed`).
 */
const devFakeMail = Effect.gen(function* () {
  const config = yield* ServerConfig;
  const raw = yield* Config.String("KIN_DEV_FAKE_MAIL").pipe(Config.withDefault(""));
  if (!devFakesAllowed(config.devUrl, telemetryChannel) || raw.trim() === "") return undefined;
  const accounts = raw.split(",").flatMap((entry) => {
    const [provider, address] = entry.trim().split(":");
    return (provider === "google" || provider === "microsoft") && address?.includes("@")
      ? [{ provider: provider as FakeMailProvider, address: address.trim() }]
      : [];
  });
  const path = (yield* Path.Path).join(config.stateDir, "kin-fake-mail.json");
  const fake = makeFakeMail(fileStore(path));
  for (const account of accounts)
    fake.addAccount({ ...account, name: account.address.split("@")[0]! });
  return { fake, accounts, path };
});

/** A dev fake answering its own exact hosts inside this process. */
interface InProcessFake {
  readonly owns: (url: URL) => boolean;
  readonly handle: (fallback: typeof globalThis.fetch) => typeof globalThis.fetch;
}

const noFallback: typeof globalThis.fetch = Object.assign(
  () => Promise.reject(new Error("Only a dev fake's own host is answered in process.")),
  { preconnect() {} },
);

/**
 * The egress guard with dev fakes beneath it: each fake answers only the exact hosts it owns, and
 * every other host goes out through the guarded lookup as without them. The guard's URL check and
 * its refusal of every redirect apply to the fakes' answers too, so a fake can't loosen it.
 */
export const guardedWithFakes = (
  fakes: ReadonlyArray<InProcessFake>,
  resolve: EgressGuard.Resolve = NodeDns.lookup,
) => {
  const routed = Layer.effect(
    HttpClient.HttpClient,
    Effect.gen(function* () {
      const real = yield* HttpClient.HttpClient;
      const fetch = fakes.reduce<typeof globalThis.fetch>(
        (next, fake) => fake.handle(next),
        noFallback,
      );
      // `Fetch` is read from each request's own fiber, so it is set per request, not on the layer.
      const inProcess = (yield* HttpClient.HttpClient.pipe(
        Effect.provide(FetchHttpClient.layer),
      )).pipe(HttpClient.transformResponse(Effect.provideService(FetchHttpClient.Fetch, fetch)));
      return HttpClient.make((request, url) =>
        (fakes.some((fake) => fake.owns(url)) ? inProcess : real).execute(request),
      );
    }),
  ).pipe(Layer.provide(EgressGuard.layerWithGuardedLookup(resolve)));
  // Fresh: layers are shared by reference, and the fake Zernio builds `guarded` over its own fetch.
  return Layer.fresh(EgressGuard.guarded).pipe(Layer.provide(routed));
};

/** The connections' way out: the egress guard, with the fake mailbox and tools beneath it when on. */
export const egress = Layer.unwrap(
  Effect.gen(function* () {
    const dev = yield* devFakeMail;
    const tools = yield* devFakeTools;
    if (dev === undefined && tools === undefined) return EgressGuard.layer;
    if (dev !== undefined)
      yield* Effect.logWarning(`Kin mail goes to the fake mailbox at ${dev.path}`);
    if (tools !== undefined)
      yield* Effect.logWarning(`Kin's connected tools include the fake vendor at ${tools.path}`);
    return guardedWithFakes([
      ...(dev === undefined ? [] : [dev.fake]),
      ...(tools === undefined ? [] : [tools.fake]),
    ]);
  }),
);

const READ = [
  "mail_list_threads",
  "mail_search",
  "mail_read_thread",
  "mail_save_attachment",
  "calendar_list_events",
];
const ASK = ["mail_send", "mail_reply", "calendar_save_event", "calendar_delete_event"];

/** Signs the owner in to each fake account not yet connected, through the real sign-in. */
export const connectFakeAccounts = Effect.fn("KinDevFakeMail.connect")(
  function* (owner: { readonly orgId: KinOrgId; readonly personId: KinPersonId }) {
    const dev = yield* devFakeMail;
    if (dev === undefined) return;
    const connections = yield* KinConnections;
    const people = [{ _tag: "person" as const, ...owner }];
    const orgId = owner.orgId;
    const view = yield* connections.list(people, { orgId });
    const connected = new Set(
      view.connections.flatMap((one) => one.accountLabel?.toLowerCase() ?? []),
    );
    for (const account of dev.accounts) {
      if (connected.has(account.address.toLowerCase())) continue;
      const service = account.provider;
      if (view.services.find((one) => one.service === service)?.needsSetup !== false)
        yield* connections.setSignInClient(people, {
          orgId,
          service,
          client:
            service === "google"
              ? {
                  clientId: "kin-dev-fake.apps.googleusercontent.com",
                  clientSecret: Redacted.make("kin-dev-fake"),
                }
              : { clientId: "00000000-0000-4000-8000-00000000fa4e" },
        });
      const started = yield* connections.signInStart(people, { orgId, service, returnTo: "web" });
      const done = yield* connections.signInFinish(people, {
        orgId,
        response: dev.fake.approve(started.authorizationUrl, account.address),
      });
      yield* connections.setToolModes(people, {
        orgId,
        connectionId: done.connection.connectionId,
        modes: done.tools.flatMap((tool) =>
          READ.includes(tool.name) || ASK.includes(tool.name)
            ? [
                {
                  tool: tool.name,
                  mode: READ.includes(tool.name) ? ("read" as const) : ("ask" as const),
                  digest: tool.pinDigest,
                },
              ]
            : [],
        ),
      });
      yield* Effect.logInfo(`Kin connected the fake mail account ${account.address}`);
    }
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("Kin couldn't connect the fake mail accounts", cause),
  ),
);
