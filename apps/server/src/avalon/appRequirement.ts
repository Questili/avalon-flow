import type { AssetResource } from "@t3tools/contracts/assets";
import {
  sessionGrantsScope,
  authScopeRequiredResponse,
  EnvironmentAuthorizationError,
} from "@t3tools/contracts/auth";
import {
  AvalonAppRpcs,
  AVALON_APP_LEVEL_BOUNDS,
  parseAvalonAppLevel,
  parseAvalonSupportContact,
} from "@t3tools/contracts/avalonApp";
import { AuthAvalonChatScope } from "@t3tools/contracts/avalonAuth";
import { AvalonChatError, type AvalonOrgsListResult } from "@t3tools/contracts/avalonChat";
import type { ClientSurface } from "@t3tools/contracts/baseSchemas";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as SqlClient from "effect/sql/SqlClient";

import packageJson from "../../package.json" with { type: "json" };
import { isAvalonAttachmentId } from "../attachmentStore.ts";
import type { AuthenticatedSession } from "../auth/EnvironmentAuth.ts";
import { AvalonIdentity } from "./chat/AvalonIdentity.ts";
import * as ClientBuilds from "./clientBuilds.ts";
import { AvalonServer } from "./AvalonServer.ts";

export const TOO_OLD =
  "This app is too old for this company's Avalon Flow. Update this app, then open it again.";

/**
 * The phone level this host needs whatever `AVALON_MIN_PHONE_LEVEL` says: 7 goes back to
 * an earlier version of a Space at one tap, where a level-6 build waits for a draft this host no longer
 * makes. The phone build comes first and is out before a host with it: until then it can't go back
 * to an earlier version.
 */
export const AVALON_REQUIRED_PHONE_LEVEL = 7;

/** The host's release configuration, read once at start. Nothing in Avalon writes it. */
export interface AvalonAppRequirementSettings {
  readonly minimumLevel: number | null;
  readonly ios: string | null;
  readonly android: string | null;
}

/** What the connecting socket says about its app. */
export interface AvalonAppClient {
  readonly surface?: ClientSurface;
  readonly os?: string;
  readonly avalonLevel?: number;
}

export interface AvalonAppConnection {
  readonly client: AvalonAppClient;
  readonly requirement: AvalonAppRequirementSettings;
}

const httpsLink = (raw: string) => (URL.parse(raw)?.protocol === "https:" ? raw : null);

const setting = Effect.fn("AvalonAppRequirement.setting")(function* <A>(
  name: string,
  parse: (raw: string) => A | null,
  expected: string,
) {
  const raw = yield* Config.String(name).pipe(
    Config.option,
    Effect.orElseSucceed(() => Option.none<string>()),
  );
  const trimmed = Option.getOrElse(raw, () => "").trim();
  if (trimmed === "") return null;
  const value = parse(trimmed);
  // A typo must never lock every phone out, so it reads as unset.
  if (value === null) yield* Effect.logWarning(`${name} is not ${expected}; treating it as unset.`);
  return value;
});

/** Reads `AVALON_MIN_PHONE_LEVEL`, `AVALON_PHONE_UPDATE_LINK_IOS` and `AVALON_PHONE_UPDATE_LINK_ANDROID`. */
export const loadAppRequirement = Effect.fn("AvalonAppRequirement.load")(function* () {
  return {
    minimumLevel: Math.max(
      AVALON_REQUIRED_PHONE_LEVEL,
      (yield* setting(
        "AVALON_MIN_PHONE_LEVEL",
        parseAvalonAppLevel,
        `a whole number from ${AVALON_APP_LEVEL_BOUNDS.minimum} to ${AVALON_APP_LEVEL_BOUNDS.maximum}`,
      )) ?? 0,
    ),
    ios: yield* setting("AVALON_PHONE_UPDATE_LINK_IOS", httpsLink, "an https link"),
    android: yield* setting("AVALON_PHONE_UPDATE_LINK_ANDROID", httpsLink, "an https link"),
  } satisfies AvalonAppRequirementSettings;
});

const optional = (name: string) =>
  Config.String(name).pipe(
    Config.option,
    Effect.map(Option.getOrUndefined),
    Effect.orElseSucceed(() => undefined),
  );

/** `AVALON_SUPPORT_EMAIL`, `AVALON_SUPPORT_URL` and the `AVALON_BUILD_COMMIT` update.sh records. */
export const loadAppHelp = Effect.fn("AvalonAppRequirement.loadHelp")(function* () {
  const commit = (yield* optional("AVALON_BUILD_COMMIT"))?.trim() ?? "";
  return {
    support: parseAvalonSupportContact({
      email: yield* optional("AVALON_SUPPORT_EMAIL"),
      url: yield* optional("AVALON_SUPPORT_URL"),
    }),
    hostVersion: packageJson.version,
    hostCommit: /^[\da-f]{7,64}$/i.test(commit) ? commit : null,
  };
});

/** Only a phone is gated: the host serves web Avalon itself, and the desktop app loads that. */
export const gateFor = (connection: AvalonAppConnection | undefined): "open" | "tooOld" => {
  const minimum = connection?.requirement.minimumLevel ?? null;
  if (minimum === null || connection?.client.surface !== "mobile") return "open";
  const level = connection.client.avalonLevel;
  return level === undefined || level < minimum ? "tooOld" : "open";
};

/** The refusal every Avalon group, and an Avalon file's URL, gives a gated phone. */
export const tooOld = new EnvironmentAuthorizationError({
  message: TOO_OLD,
  appTooOld: true,
  ...authScopeRequiredResponse(AuthAvalonChatScope),
});

/** A gated phone gets no new URL for an Avalon file either. Other files are not Avalon's to gate. */
export const gateAvalonFile = (
  connection: AvalonAppConnection | undefined,
  resource: AssetResource,
) =>
  resource._tag === "attachment" &&
  isAvalonAttachmentId(resource.attachmentId) &&
  gateFor(connection) === "tooOld"
    ? Effect.fail(tooOld)
    : Effect.void;

/** Answered to a gated phone too: `avalon.app.requirement` tells it to update, `avalon.orgs.list` finds its host. */
export const NEVER_GATED: ReadonlySet<string> = new Set([
  "avalon.app.requirement",
  "avalon.orgs.list",
  "kin.app.requirement",
  "kin.orgs.list",
]);

const group = RpcGroup.make(...AvalonAppRpcs);

const disabled = new AvalonChatError({
  reason: "disabled",
  message: "Avalon Flow is not running on this host.",
});
const unavailable = new AvalonChatError({
  reason: "unavailable",
  message: "Avalon Flow is unavailable.",
});

export const makeAvalonAppHandlers = Effect.fn("makeAvalonAppHandlers")(function* (
  connection: AvalonAppConnection | undefined,
  orgsList: () => Effect.Effect<
    AvalonOrgsListResult,
    AvalonChatError | EnvironmentAuthorizationError
  >,
) {
  const avalon = yield* Effect.serviceOption(AvalonServer);
  const requirement = connection?.requirement ?? { minimumLevel: null, ios: null, android: null };
  const os = connection?.client.os;
  const answer = () =>
    Effect.succeed({
      minimumLevel: requirement.minimumLevel,
      link: os === "iOS" ? requirement.ios : os === "Android" ? requirement.android : null,
      hostVersion: packageJson.version,
    });
  return group.of({
    "avalon.app.requirement": answer,
    "kin.app.requirement": answer,
    // Only a phone reads the requirement next. An old web page finding its host would open it, and
    // every other call would fail.
    "kin.orgs.list": () =>
      connection?.client.surface === "mobile" ? orgsList() : Effect.fail(disabled),
    "avalon.app.builds": Effect.fn("AvalonApp.builds")(function* () {
      const services = Option.flatMap(avalon, (server) => server.services);
      if (Option.isNone(services)) return yield* disabled;
      const minimum = requirement.minimumLevel;
      const phones = yield* Effect.gen(function* () {
        const { orgId } = (yield* AvalonIdentity).owner;
        return yield* ClientBuilds.phones({ orgId });
      }).pipe(
        Effect.provideContext(services.value),
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not read Avalon's phone builds", cause).pipe(
            Effect.andThen(Effect.fail(unavailable)),
          ),
        ),
      );
      return {
        minimumLevel: minimum,
        links: { ios: requirement.ios !== null, android: requirement.android !== null },
        phones: phones.map((phone) => ({
          person: phone.person,
          os: phone.os,
          version: phone.build,
          level: phone.avalon_level,
          lastSeenAt: DateTime.formatIso(DateTime.makeUnsafe(phone.last_seen_at)),
          below: minimum !== null && (phone.avalon_level === null || phone.avalon_level < minimum),
        })),
      };
    }),
    "avalon.app.help": Effect.fn("AvalonApp.help")(function* () {
      const help = yield* loadAppHelp();
      const services = Option.flatMap(avalon, (server) => server.services);
      const migrationLevel = Option.isNone(services)
        ? null
        : yield* Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            const [row] = yield* sql<{
              version: number | null;
            }>`SELECT MAX(migration_id) AS version FROM avalon_sql_migrations`;
            return row?.version ?? null;
          }).pipe(
            Effect.provideContext(services.value),
            Effect.orElseSucceed(() => null),
          );
      return { ...help, migrationLevel };
    }),
  });
});

/** Records the build an Avalon session connects with, under the person Avalon resolves it to. */
export const recordClientBuild = Effect.fn("AvalonAppRequirement.recordClientBuild")(function* (
  session: AuthenticatedSession,
  client: {
    readonly surface?: ClientSurface;
    readonly appVersion?: string;
    readonly clientOs?: string;
    readonly avalonLevel?: number;
  },
) {
  // The check every Avalon request passes: an owner's standard pairing holds no literal `kin:chat`.
  if (
    !sessionGrantsScope({ authenticated: true, permissions: session.scopes }, AuthAvalonChatScope)
  )
    return;
  const services = Option.flatMap(
    yield* Effect.serviceOption(AvalonServer),
    (avalon) => avalon.services,
  );
  if (Option.isNone(services)) return;
  yield* Effect.gen(function* () {
    const [person] = yield* (yield* AvalonIdentity).resolve(session);
    // Stamped on Avalon's clock, as `olderThan` reads it: a dev play-test's moved clock too.
    const at = yield* Clock.currentTimeMillis;
    yield* ClientBuilds.seen({
      sessionId: session.sessionId,
      surface:
        client.surface === undefined || client.surface === "cli" ? "unknown" : client.surface,
      build: client.appVersion ?? "unknown",
      ...(client.clientOs === undefined ? {} : { os: client.clientOs }),
      ...(client.avalonLevel === undefined ? {} : { avalonLevel: client.avalonLevel }),
      ...(person === undefined ? {} : { personId: person.personId }),
      at,
    });
  }).pipe(
    Effect.provideContext(services.value),
    Effect.catchCause((cause) => Effect.logWarning("Could not record Avalon client build", cause)),
  );
});

export const loadAvalonAppConnection = Effect.map(loadAppRequirement(), (requirement) =>
  Effect.fn("AvalonAppRequirement.connect")(function* (
    session: AuthenticatedSession,
    url: URL,
    props: Omit<AvalonAppClient, "avalonLevel"> & { appVersion?: string; clientOs?: string },
  ) {
    const avalonLevel = parseAvalonAppLevel(url.searchParams.get("clientAvalonLevel") ?? "");
    const client = avalonLevel === null ? props : { ...props, avalonLevel };
    yield* recordClientBuild(session, client);
    return { client, requirement } satisfies AvalonAppConnection;
  }),
);
