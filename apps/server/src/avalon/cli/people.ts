import { AvalonChatError, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import {
  AvalonInviteId,
  avalonIsLocalOnlyHost,
  AvalonPeopleCreateInviteInput,
  type AvalonPeopleListInvitesResult,
  AvalonPeopleRpcs,
} from "@t3tools/contracts/avalonPeople";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { AVALON_INVITE_SENT_PATH, inspectAvalonJoinLink } from "@t3tools/shared/avalonJoinLink";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Runtime from "effect/Runtime";
import * as Schema from "effect/Schema";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as GlobalFlag from "effect/cli/GlobalFlag";
import * as RpcGroup from "effect/rpc/RpcGroup";
import { openRemote, remoteLayer } from "./openRemote.ts";

import {
  authLocationFlags,
  type CliAuthLocationFlags,
  resolveCliAuthConfig,
} from "../../cli/config.ts";
import { readPersistedServerRuntimeState } from "../../serverRuntimeState.ts";
import * as AvalonEnabled from "../AvalonEnabled.ts";

class AvalonPeopleCliError extends Schema.TaggedError<AvalonPeopleCliError>()(
  "AvalonPeopleCliError",
  {
    message: Schema.String,
  },
) {
  override readonly [Runtime.errorReported] = false;
}
const fail = (message: string) => Effect.fail(new AvalonPeopleCliError({ message }));
const isCliError = Schema.is(AvalonPeopleCliError);
const isAvalonChatError = Schema.is(AvalonChatError);
/** A refusal from the host or its server becomes one plain line; defects still report in full. */
const plainly = (notFound: string) => (error: unknown) =>
  isCliError(error)
    ? error
    : new AvalonPeopleCliError({
        message:
          isAvalonChatError(error) && error.reason === "not_found"
            ? notFound
            : typeof error === "object" && error !== null && "message" in error
              ? String(error.message)
              : String(error),
      });
const group = RpcGroup.make(...AvalonPeopleRpcs);
const openPeopleRemote = Effect.fn("avalon.people.openRemote")(function* (origin: string) {
  const client = yield* openRemote(
    origin,
    group,
    "Avalon Flow people CLI",
    new AvalonPeopleCliError({
      message: `Could not reach Avalon Flow's server at ${origin}. Check that it's running.`,
    }),
  );
  return { client, origin };
});

const runOnHost = Effect.fn("avalon.people.runOnHost")(
  function* <A, E, R>(
    flags: CliAuthLocationFlags,
    notFound: string,
    run: (remote: Effect.Success<ReturnType<typeof openPeopleRemote>>) => Effect.Effect<A, E, R>,
  ) {
    const avalon = yield* AvalonEnabled.AvalonEnabled.pipe(Effect.provide(AvalonEnabled.layer));
    if (!avalon.enabled)
      return yield* fail(
        "Avalon Flow is off on this host. Run with AVALON_ENABLED=true, as the Avalon Flow server does.",
      );
    const logLevel = yield* GlobalFlag.LogLevel;
    const config = yield* resolveCliAuthConfig(flags, logLevel, { quietLogs: true });
    return yield* Effect.gen(function* () {
      const state = yield* readPersistedServerRuntimeState(config.serverRuntimeStatePath);
      if (Option.isNone(state))
        return yield* fail(
          `No running Avalon Flow server uses ${config.baseDir}. Start it, then retry.`,
        );
      return yield* run(yield* openPeopleRemote(state.value.origin));
    }).pipe(Effect.scoped, Effect.provide(remoteLayer(config)));
  },
  (effect, _flags, notFound) => Effect.mapError(effect, plainly(notFound)),
  Effect.tapError((error) => (isCliError(error) ? Console.error(error.message) : Effect.void)),
);

const orgFlag = Flag.String("org").pipe(
  Flag.withSchema(AvalonOrgId),
  Flag.withDescription("The Avalon Flow organisation."),
  Flag.withDefault(AvalonOrgId.make(STORED_ID.defaultOrg)),
);

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const describeInvite = (invite: AvalonPeopleListInvitesResult["invites"][number]) =>
  `${invite.displayName} (@${invite.handle}), invite ${invite.inviteId}${invite.personId === null ? "" : `, for person ${invite.personId}`}, expires ${invite.expiresAt}`;

export const peopleCommand = Command.make("people").pipe(
  Command.withDescription(
    "Invite people to this host's Avalon Flow, and list or revoke the invites not yet accepted. Talks to the running Avalon Flow server.",
  ),
  Command.withSubcommands([
    Command.make("invites", {
      ...authLocationFlags,
      org: orgFlag,
      json: Flag.Boolean("json").pipe(
        Flag.withDescription("Emit JSON instead of human-readable output."),
        Flag.withDefault(false),
      ),
    }).pipe(
      Command.withDescription("List the org's invites that are not yet accepted or revoked."),
      Command.withHandler((flags) =>
        runOnHost(flags, `No org ${flags.org} on this host.`, ({ client }) =>
          client["avalon.people.listInvites"]({ orgId: flags.org }).pipe(
            Effect.flatMap((result) =>
              Console.log(
                flags.json
                  ? encodeJson(result)
                  : result.invites.length === 0
                    ? "No open invites."
                    : result.invites.map(describeInvite).join("\n"),
              ),
            ),
          ),
        ),
      ),
    ),
    Command.make("revoke-invite", {
      ...authLocationFlags,
      id: Argument.String("id").pipe(
        Argument.withSchema(AvalonInviteId),
        Argument.withDescription("The invite's id, from `avalon people invites`."),
      ),
      org: orgFlag,
    }).pipe(
      Command.withDescription("Revoke an invite, so its link no longer lets anyone in."),
      Command.withHandler((flags) =>
        runOnHost(flags, `No open invite ${flags.id} in org ${flags.org}.`, ({ client }) =>
          client["avalon.people.revokeInvite"]({ orgId: flags.org, inviteId: flags.id }).pipe(
            Effect.flatMap(() => Console.log("Invite revoked.")),
          ),
        ),
      ),
    ),
    Command.make("invite", {
      ...authLocationFlags,
      name: Argument.String("name").pipe(
        Argument.withSchema(AvalonPeopleCreateInviteInput.fields.displayName),
        Argument.withDescription("The invited person's display name, up to 80 characters."),
      ),
      url: Flag.String("url").pipe(
        Flag.optional,
        Flag.withDescription("Reachable server origin to use in the invite link."),
      ),
      org: orgFlag,
      person: Flag.String("person").pipe(
        Flag.withSchema(AvalonPersonId),
        Flag.withDescription(
          "An existing person's id: the invite adds a device for them instead of a new person.",
        ),
        Flag.optional,
      ),
    }).pipe(
      Command.withDescription(
        "Create an invite and print its link, to send to the person yourself. The link is shown once.",
      ),
      Command.withHandler((flags) =>
        runOnHost(
          flags,
          Option.match(flags.person, {
            onNone: () => `No org ${flags.org} on this host.`,
            onSome: (personId) => `No person ${personId} in org ${flags.org} on this host.`,
          }),
          ({ client, origin }) =>
            Effect.gen(function* () {
              const base = yield* Effect.try({
                try: () => new URL(Option.getOrElse(flags.url, () => origin)),
                catch: () =>
                  new AvalonPeopleCliError({ message: "Use an http or https server URL." }),
              });
              if (!["http:", "https:"].includes(base.protocol) || base.username || base.password)
                return yield* new AvalonPeopleCliError({
                  message: "Use an http or https server URL without credentials.",
                });
              if (avalonIsLocalOnlyHost(base.hostname))
                yield* Console.error(
                  "This link works only on this machine. Use --url with a server address your teammate can reach.",
                );
              const invite = yield* client["avalon.people.createInvite"]({
                orgId: flags.org,
                displayName: flags.name,
                ...Option.match(flags.person, {
                  onNone: () => ({}),
                  onSome: (personId) => ({ personId }),
                }),
              });
              const link = new URL(AVALON_INVITE_SENT_PATH, base.origin);
              link.hash = invite.secret;
              if (inspectAvalonJoinLink(link.href)._tag === "Insecure")
                yield* Console.error(
                  "This link will be refused because it starts with http://. Use --url with an https:// address.",
                );
              yield* Console.log(link.href);
            }),
        ),
      ),
    ),
  ]),
);
