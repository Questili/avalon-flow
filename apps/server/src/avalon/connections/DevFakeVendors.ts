import * as NodeDns from "node:dns";

import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";

import { ServerConfig } from "../../config.ts";
import { AvalonConnections } from "./ConnectionsService.ts";
import type { BillCandidateReader } from "../bills/billMail/readBillCandidate.ts";
import type { MailReader } from "../spaceEngine/feeds/readMeaning.ts";
import type { AvalonDevFakesShape } from "./DevFakes.ts";
import * as EgressGuard from "./EgressGuard.ts";
import { type FakeMailProvider, fileStore, makeFakeMail } from "./FakeMail.ts";
import { makeFakeTools } from "./FakeTools.ts";
import * as Marking from "./marking.ts";
import { OwnMailSorter, OwnMailSorterUnavailable } from "../arrivals/ownMailWatch.ts";
import { AvalonMailDigester, AvalonMailDigestUnavailable } from "../arrivals/mailDigest.ts";

/**
 * Fake vendors for tests and the avalon-verify rig, never imported by the shipped server: they reach
 * it only through `DevFakes` (`installAvalonDevFakes`, or a test's layer).
 *
 * `mail` (`google:a@x.example,microsoft:b@x.example`): Google and Microsoft calls go to a mailbox
 * file in the state folder, and those accounts are connected at start.
 */
const fakeMail = Effect.fn("AvalonDevFakeVendors.fakeMail")(function* (mail: string) {
  const config = yield* ServerConfig;
  const accounts = mail.split(",").flatMap((entry) => {
    const [provider, address] = entry.trim().split(":");
    return (provider === "google" || provider === "microsoft") && address?.includes("@")
      ? [{ provider: provider as FakeMailProvider, address: address.trim() }]
      : [];
  });
  const path = (yield* Path.Path).join(config.stateDir, "avalon-fake-mail.json");
  const fake = makeFakeMail(fileStore(path));
  for (const account of accounts)
    fake.addAccount({ ...account, name: account.address.split("@")[0]! });
  return { fake, accounts, path };
});

/** A vendor's tool server, and the decision model judging its tools, from `avalon-fake-tools.json`. */
const fakeTools = Effect.gen(function* () {
  const config = yield* ServerConfig;
  const path = (yield* Path.Path).join(config.stateDir, "avalon-fake-tools.json");
  return { path, fake: makeFakeTools(path) };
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

const READ = [
  "mail_list_threads",
  "mail_search",
  "mail_read_thread",
  "mail_save_attachment",
  "calendar_list_events",
];
const ASK = [
  "mail_send",
  "mail_reply",
  "calendar_save_event",
  "calendar_delete_event",
  "calendar_decline_event",
];

/** Signs the owner in to each fake account not yet connected, through the real sign-in. */
const connectFakeAccounts = Effect.fn("AvalonDevFakeMail.connect")(
  function* (
    mail: string,
    owner: { readonly orgId: AvalonOrgId; readonly personId: AvalonPersonId },
  ) {
    const dev = yield* fakeMail(mail);
    const connections = yield* AvalonConnections;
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
                  clientId: "avalon-dev-fake.apps.googleusercontent.com",
                  clientSecret: Redacted.make("avalon-dev-fake"),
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
      yield* Effect.logInfo(`Avalon connected the fake mail account ${account.address}`);
    }
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("Avalon couldn't connect the fake mail accounts", cause),
  ),
);

/** A mail whose text holds this makes the fake digest helper fail, as an unreachable model would. */
const FAKE_DIGEST_FAILS = "[fake-digest-fails]";

/** The rig's digest helper: a line a mail from the mail's own fields, no model. */
const fakeMailDigester = AvalonMailDigester.of({
  digest: Effect.fn("AvalonMailDigester.fake")(function* (_mailbox, mails) {
    if (mails.some((mail) => (mail.text ?? "").includes(FAKE_DIGEST_FAILS)))
      return yield* new AvalonMailDigestUnavailable({});
    return mails.map((mail) => ({
      mail: mail.mail,
      gist: `fake digest line for "${mail.subject ?? ""}"`,
      needs_person: false,
      dates_and_amounts: [],
    }));
  }),
});

/** The rig's sorter of own mail: a mail fits when its sender or subject holds a name they said. */
const fakeOwnMailSorter = OwnMailSorter.of({
  ready: Effect.succeed(true),
  fitting: Effect.fn("OwnMailSorter.fake")(function* ({ asked, mails }) {
    if (mails.some((mail) => (mail.text ?? "").includes(FAKE_DIGEST_FAILS)))
      return yield* new OwnMailSorterUnavailable({});
    const names = asked.match(/\b(?!Tell|Only|When)\p{Lu}\p{L}+/gu) ?? [];
    return mails.flatMap(({ mail, from, subject }) =>
      names.some((name) => `${from} ${subject}`.toLowerCase().includes(name.toLowerCase()))
        ? [mail]
        : [],
    );
  }),
});

/** The rig's reader of a Space's mail: a line "<field's label>: <value>" a field, no model. */
const fakeMailReader: MailReader = ({ fields, mail }) => {
  const read = fields.flatMap(({ name, label, choices }) => {
    const line = mail.text.split("\n").find((one) => one.startsWith(`${label}: `));
    if (line === undefined) return [];
    const printed = line.slice(label.length + 2).trim();
    const day = Date.parse(`${printed.slice(0, 20)} UTC`);
    const means =
      choices === undefined
        ? Number.isNaN(day)
          ? null
          : DateTime.formatIso(DateTime.makeUnsafe(day)).slice(0, 10)
        : printed;
    return [{ field: name, printed, means }];
  });
  return Effect.succeed(read.length === 0 ? { kind: "other" } : { kind: "record", fields: read });
};

export const fakeBillCandidateReader: BillCandidateReader = ({ subject, text, files }) =>
  Effect.succeed(
    /\b(invoice|bill|receipt|rechnung)\b/iu.test([subject, text, ...files].join(" "))
      ? "bill"
      : "other",
  );

/** The fakes a test or the rig hands to `DevFakes`: the mailbox when `mail` names accounts. */
export const avalonDevFakes = (options: {
  readonly mail?: string | undefined;
  readonly tools?: boolean | undefined;
}): AvalonDevFakesShape => {
  const mail = options.mail?.trim() === "" ? undefined : options.mail;
  return {
    egress: Layer.unwrap(
      Effect.gen(function* () {
        const dev = mail === undefined ? undefined : yield* fakeMail(mail);
        const tools = options.tools === true ? yield* fakeTools : undefined;
        if (dev !== undefined)
          yield* Effect.logWarning(`Avalon mail goes to the fake mailbox at ${dev.path}`);
        if (tools !== undefined)
          yield* Effect.logWarning(
            `Avalon's connected tools include the fake vendor at ${tools.path}`,
          );
        return guardedWithFakes([
          ...(dev === undefined ? [] : [dev.fake]),
          ...(tools === undefined ? [] : [tools.fake]),
        ]);
      }),
    ),
    decisionModel:
      options.tools === true
        ? Layer.unwrap(
            Effect.map(fakeTools, (tools) =>
              Layer.succeed(Marking.AvalonDecisionModel, tools.fake.decisionModel),
            ),
          )
        : undefined,
    ...(mail === undefined || process.env.AVALON_VERIFY_REAL_MODELS === "1"
      ? {}
      : {
          mailDigester: fakeMailDigester,
          ownMailSorter: fakeOwnMailSorter,
          mailReader: fakeMailReader,
          billCandidateReader: fakeBillCandidateReader,
        }),
    connect: (owner) => (mail === undefined ? Effect.void : connectFakeAccounts(mail, owner)),
  };
};
