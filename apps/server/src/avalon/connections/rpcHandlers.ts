import {
  AuthAvalonChatScope,
  EnvironmentAuthorizationError,
  AvalonChatError,
  AvalonAsksDismissAllRpc,
  AvalonConnectionRpcs,
  type AvalonGitHubStatus,
  type AvalonOrgId,
  AvalonWidgetId,
  authScopeRequiredResponse,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";

import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { dismissAllQuestions } from "../questions/dismissed.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { AvalonIdentity, type PersonIdentity } from "../chat/AvalonIdentity.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import { AvalonServer } from "../AvalonServer.ts";
import { AvalonConnections } from "./ConnectionsService.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { setGuards } from "../github/branchGuard.ts";
import { repoList, setRepo, watchSummary, withGuards } from "../github/githubWatchStore.ts";
import { setAppRepos, withAgentsAs } from "../github/appRepos.ts";
import { AvalonGitHubAppSetup } from "../github/appSetup.ts";
import { AvalonGitHubHook } from "../github/appHook.ts";
import { ghApiLayer, AvalonGitHubApi } from "../github/GitHubWatch.ts";
import { agentsView, AvalonGitHubApp } from "../github/AvalonGitHubApp.ts";
import { AvalonGitHubLogin } from "./GitHubLogin.ts";
import { AvalonRecords } from "../work/AvalonRecords.ts";
import { REFUSAL_WORDS } from "../refusalWords.ts";
import { Operations } from "../operations/Operations.ts";

const group = RpcGroup.make(...AvalonConnectionRpcs, AvalonAsksDismissAllRpc);
const isChatError = Schema.is(AvalonChatError);
const chatFailure = (error: unknown) =>
  isChatError(error)
    ? error
    : new AvalonChatError({ reason: "unavailable", message: "Avalon Flow is unavailable." });
/** Closes the cards a removed mailbox's asks left waiting, saying why nothing was sent. */
const closing =
  (orgId: AvalonOrgId, chat: AvalonChatService["Service"]) =>
  (widgetIds: ReadonlyArray<string>, text: string) =>
    Effect.forEach(
      widgetIds,
      (widgetId) =>
        chat
          .closeReplaced({
            orgId,
            widgetId: AvalonWidgetId.make(widgetId),
            outcome: { title: "Not sent", text },
          })
          .pipe(Effect.mapError(chatFailure)),
      { discard: true },
    );
const disabled = new AvalonChatError({
  reason: "disabled",
  message: "Avalon Flow is not running on this host.",
});

/** Thin transport: the session's people, then one owner-checked connections call. */
export const makeAvalonConnectionHandlers = Effect.fn("makeAvalonConnectionHandlers")(function* (
  session: AuthenticatedSession,
) {
  const avalon = yield* Effect.serviceOption(AvalonServer);
  // GitHub's login is saved as T3's own GitHub token too; Avalon's layers don't carry the settings.
  const settings = yield* Effect.serviceOption(ServerSettingsService);
  const call = Effect.fn("AvalonConnections.rpc")(function* <A>(
    run: (
      connections: AvalonConnections["Service"],
      people: ReadonlyArray<PersonIdentity>,
      chat: AvalonChatService["Service"],
      records: AvalonRecords["Service"],
      operations: Operations["Service"],
    ) => Effect.Effect<A, AvalonChatError | EnvironmentAuthorizationError>,
  ) {
    if (Option.isNone(avalon) || Option.isNone(avalon.value.services)) return yield* disabled;
    const services = avalon.value.services.value;
    const people = yield* Context.get(services, AvalonIdentity).resolve(session);
    return yield* run(
      Context.get(services, AvalonConnections),
      people,
      Context.get(services, AvalonChatService),
      Context.get(services, AvalonRecords),
      Context.get(services, Operations),
    );
  });
  const github = Effect.fn("AvalonGitHubLogin.rpc")(function* <A>(
    run: (
      login: AvalonGitHubLogin["Service"],
      people: ReadonlyArray<PersonIdentity>,
    ) => Effect.Effect<A, AvalonChatError>,
  ) {
    if (Option.isNone(avalon) || Option.isNone(avalon.value.services)) return yield* disabled;
    const services = avalon.value.services.value;
    const people = yield* Context.get(services, AvalonIdentity).resolve(session);
    const call = run(Context.get(services, AvalonGitHubLogin), people);
    return yield* Option.isSome(settings)
      ? call.pipe(Effect.provideService(ServerSettingsService, settings.value))
      : call;
  });
  /** What Avalon watches on GitHub: after the owner check `status` makes, read from Avalon's own rows. */
  const watching = Effect.fn("AvalonGitHubWatch.rpc")(function* <A>(
    orgId: AvalonOrgId,
    run: Effect.Effect<A, SqlError | AvalonChatError, SqlClient.SqlClient>,
  ) {
    yield* github((g, people) => g.status(people, { orgId }));
    if (Option.isNone(avalon) || Option.isNone(avalon.value.services)) return yield* disabled;
    return yield* run.pipe(
      Effect.provideService(
        SqlClient.SqlClient,
        Context.get(avalon.value.services.value, SqlClient.SqlClient),
      ),
      Effect.catchTags({
        SqlError: () =>
          Effect.fail(
            new AvalonChatError({
              reason: "unavailable",
              message: "Avalon Flow couldn't read its GitHub watch.",
            }),
          ),
      }),
    );
  });
  const withWatch = (status: AvalonGitHubStatus) =>
    status.account === null || Option.isNone(avalon) || Option.isNone(avalon.value.services)
      ? Effect.succeed(status)
      : Clock.currentTimeMillis.pipe(
          Effect.flatMap((now) => watchSummary(status.orgId, now)),
          Effect.provideService(
            SqlClient.SqlClient,
            Context.get(avalon.value.services.value, SqlClient.SqlClient),
          ),
          Effect.map((watch) => (watch === undefined ? status : { ...status, watch })),
          Effect.orElseSucceed(() => status),
        );
  /** Who agents act as on GitHub: Avalon's App where it is installed, else the owner. */
  const withAgents = (status: AvalonGitHubStatus) =>
    Option.isNone(avalon) || Option.isNone(avalon.value.services)
      ? Effect.succeed(status)
      : agentsView(
          Context.getOption(avalon.value.services.value, AvalonGitHubApp),
          status.orgId,
        ).pipe(
          Effect.provideService(
            SqlClient.SqlClient,
            Context.get(avalon.value.services.value, SqlClient.SqlClient),
          ),
          Effect.map((agents) => ({ ...status, agents })),
          Effect.orElseSucceed(() => status),
        );
  /** Whether GitHub tells Avalon at once, beside who agents act as; the hook checks the owner level. */
  const withInstant = Effect.fn("AvalonGitHubHook.instant.rpc")(
    function* (status: AvalonGitHubStatus) {
      if (
        status.agents === undefined ||
        Option.isNone(avalon) ||
        Option.isNone(avalon.value.services)
      )
        return status;
      const services = avalon.value.services.value;
      const hook = Context.getOption(services, AvalonGitHubHook);
      if (Option.isNone(hook)) return status;
      const people = yield* Context.get(services, AvalonIdentity).resolve(session);
      const shown = yield* hook.value.instant(people, status.orgId);
      return shown === undefined ? status : { ...status, agents: { ...status.agents, ...shown } };
    },
    Effect.orElseSucceed(() => undefined),
  );
  const appOf = () =>
    Option.isNone(avalon) || Option.isNone(avalon.value.services)
      ? Option.none<AvalonGitHubApp["Service"]>()
      : Context.getOption(avalon.value.services.value, AvalonGitHubApp);
  const setupOf = () =>
    Option.isNone(avalon) || Option.isNone(avalon.value.services)
      ? Option.none<AvalonGitHubAppSetup["Service"]>()
      : Context.getOption(avalon.value.services.value, AvalonGitHubAppSetup);
  return group.of({
    // Shares session resolution with the connection methods; question policy stays in dismissed.ts.
    "avalon.asks.dismissAll": (input) =>
      call((_connections, people, chat) => {
        if (Option.isNone(avalon) || Option.isNone(avalon.value.services))
          return Effect.fail(disabled);
        const person = people.find((one) => one.orgId === input.orgId);
        if (person === undefined)
          return Effect.fail(
            new AvalonChatError({
              reason: "not_found",
              message: "Avalon Flow couldn't find your questions.",
            }),
          );
        const services = avalon.value.services.value;
        return dismissAllQuestions(person, chat).pipe(
          Effect.provide(services),
          Effect.mapError(chatFailure),
        );
      }),
    "avalon.github.connect.status": (input) =>
      github((g, people) => g.status(people, input)).pipe(
        Effect.flatMap(withWatch),
        Effect.flatMap(withAgents),
        Effect.flatMap((status) =>
          withInstant(status).pipe(Effect.map((instant) => instant ?? status)),
        ),
      ),
    "avalon.github.repos": (input) =>
      watching(
        input.orgId,
        Effect.gen(function* () {
          const repos = yield* withGuards(input.orgId, yield* repoList(input.orgId));
          const app = appOf();
          return {
            repos: Option.isNone(app) ? repos : withAgentsAs(repos, yield* app.value.state()),
          };
        }),
      ),
    "avalon.github.app.create": Effect.fn("AvalonGitHubAppSetup.start.rpc")(function* (input) {
      const setup = setupOf();
      if (Option.isNone(setup) || Option.isNone(avalon) || Option.isNone(avalon.value.services))
        return yield* disabled;
      const people = yield* Context.get(avalon.value.services.value, AvalonIdentity).resolve(
        session,
      );
      return yield* setup.value.start(people, input.orgId);
    }),
    "avalon.github.app.disconnect": Effect.fn("AvalonGitHubAppSetup.disconnect.rpc")(
      function* (input) {
        const setup = setupOf();
        if (Option.isNone(setup) || Option.isNone(avalon) || Option.isNone(avalon.value.services))
          return yield* disabled;
        const people = yield* Context.get(avalon.value.services.value, AvalonIdentity).resolve(
          session,
        );
        return yield* setup.value.disconnect(people, input.orgId);
      },
    ),
    "avalon.github.app.hook.allow": Effect.fn("AvalonGitHubAppSetup.allowHook.rpc")(
      function* (input) {
        const setup = setupOf();
        if (Option.isNone(setup) || Option.isNone(avalon) || Option.isNone(avalon.value.services))
          return yield* disabled;
        const people = yield* Context.get(avalon.value.services.value, AvalonIdentity).resolve(
          session,
        );
        return yield* setup.value.allowHook(people, input.orgId);
      },
    ),
    "avalon.github.app.look": Effect.fn("AvalonGitHubAppSetup.look.rpc")(function* (input) {
      const setup = setupOf();
      if (Option.isNone(setup) || Option.isNone(avalon) || Option.isNone(avalon.value.services))
        return yield* disabled;
      const people = yield* Context.get(avalon.value.services.value, AvalonIdentity).resolve(
        session,
      );
      return yield* setup.value.look(people, input.orgId);
    }),
    "avalon.github.app.repos.set": Effect.fn("AvalonGitHubApp.setRepos.rpc")(function* (input) {
      const people = yield* github((g, found) =>
        g.status(found, { orgId: input.orgId }).pipe(Effect.as(found)),
      );
      const app = appOf();
      const person = people.find((entry) => entry.orgId === input.orgId);
      if (Option.isNone(avalon) || Option.isNone(avalon.value.services) || Option.isNone(app))
        return yield* disabled;
      if (person === undefined)
        return yield* new AvalonChatError({
          reason: "not_allowed",
          message: "Only the owner can.",
        });
      const services = avalon.value.services.value;
      return yield* setAppRepos(app.value, person, input).pipe(
        Effect.provide(ghApiLayer),
        Effect.provideService(AvalonGitHubLogin, Context.get(services, AvalonGitHubLogin)),
        Effect.provideService(SqlClient.SqlClient, Context.get(services, SqlClient.SqlClient)),
        Effect.provideService(AvalonRefreshObserver, Context.get(services, AvalonRefreshObserver)),
        Effect.catchTags({
          SqlError: () =>
            Effect.fail(
              new AvalonChatError({
                reason: "unavailable",
                message: "Avalon Flow couldn't record the change to its GitHub App.",
              }),
            ),
        }),
      );
    }),
    "avalon.github.guard.set": Effect.fn("AvalonBranchGuard.set.rpc")(function* (input) {
      const people = yield* github((g, found) =>
        g.status(found, { orgId: input.orgId }).pipe(Effect.as(found)),
      );
      const person = people.find((entry) => entry.orgId === input.orgId);
      if (Option.isNone(avalon) || Option.isNone(avalon.value.services)) return yield* disabled;
      if (person === undefined)
        return yield* new AvalonChatError({
          reason: "not_allowed",
          message: "Only the owner can.",
        });
      const services = avalon.value.services.value;
      return yield* AvalonGitHubApi.use((api) => setGuards(api.call, person, input)).pipe(
        Effect.provide(ghApiLayer),
        Effect.provideService(AvalonGitHubLogin, Context.get(services, AvalonGitHubLogin)),
        Effect.provideService(SqlClient.SqlClient, Context.get(services, SqlClient.SqlClient)),
        Effect.provideService(AvalonRefreshObserver, Context.get(services, AvalonRefreshObserver)),
        Effect.catchTags({
          SqlError: () =>
            Effect.fail(
              new AvalonChatError({
                reason: "unavailable",
                message: "Avalon Flow couldn't record the change to the repos' protection.",
              }),
            ),
        }),
      );
    }),
    "avalon.github.repos.set": (input) =>
      watching(
        input.orgId,
        Clock.currentTimeMillis.pipe(
          Effect.flatMap((now) => setRepo(input, now)),
          // The status's "Watching: N repos" line moved too, on every open screen.
          Effect.tap(() =>
            Option.isNone(avalon) || Option.isNone(avalon.value.services)
              ? Effect.void
              : Context.get(avalon.value.services.value, AvalonRefreshObserver).touch(
                  input.orgId,
                  "connections",
                ),
          ),
          Effect.map((repos) => ({ repos })),
        ),
      ),
    "avalon.github.connect.start": (input) => github((g, people) => g.start(people, input)),
    "avalon.github.connect.cancel": (input) => github((g, people) => g.cancel(people, input)),
    "avalon.github.disconnect": (input) => github((g, people) => g.disconnect(people, input)),
    "avalon.connections.list": (input) => call((c, people) => c.list(people, input)),
    "avalon.connections.get": (input) => call((c, people) => c.get(people, input)),
    "avalon.connections.add": (input) => call((c, people) => c.add(people, input)),
    "avalon.connections.setKey": (input) => call((c, people) => c.setKey(people, input)),
    "avalon.connections.refreshTools": (input) =>
      call((c, people) => c.refreshTools(people, input)),
    "avalon.connections.setToolModes": (input) =>
      call((c, people) => c.setToolModes(people, input)),
    "avalon.connections.setToolAudience": (input) =>
      call((c, people) => c.setToolAudience(people, input)),
    "avalon.connections.setTeammatesAllowed": (input) =>
      call((c, people) => c.setTeammatesAllowed(people, input)),
    "avalon.connections.acceptToolChanges": (input) =>
      call((c, people) => c.acceptToolChanges(people, input)),
    "avalon.connections.update": (input) => call((c, people) => c.update(people, input)),
    "avalon.connections.setReach": (input) => call((c, people) => c.setReach(people, input)),
    "avalon.connections.remove": (input) =>
      call((c, people, chat) => c.remove(people, input, closing(input.orgId, chat))),
    "avalon.connections.mine": (input) => call((c, people) => c.mine(people, input)),
    "avalon.connections.mineSignInStart": (input) =>
      call((c, people) => c.mineSignInStart(people, input)),
    "avalon.connections.mineSignInFinish": (input) =>
      call((c, people) => c.mineSignInFinish(people, input)),
    // OAuth rotation keeps its writer lock. The calendar visibility queries use reader transactions.
    "avalon.connections.mineCalendar": (input) =>
      call((c, people) => c.mineCalendar(people, input)),
    "avalon.connections.mineRemove": (input) =>
      call((c, people, chat) => c.mineRemove(people, input, closing(input.orgId, chat))),
    "avalon.connections.mineAdd": (input) => call((c, people) => c.mineAdd(people, input)),
    "avalon.connections.mineSetKey": (input) => call((c, people) => c.mineSetKey(people, input)),
    "avalon.connections.moveMailbox": (input) =>
      call((c, people, chat) => c.moveMailbox(people, input, closing(input.orgId, chat))),
    "avalon.connections.calls": (input) => call((c, people) => c.calls(people, input)),
    "avalon.connections.signInStart": (input) => call((c, people) => c.signInStart(people, input)),
    "avalon.connections.signInFinish": (input) =>
      call((c, people) => c.signInFinish(people, input)),
    "avalon.connections.setSignInClient": (input) =>
      call((c, people) => c.setSignInClient(people, input)),
    "avalon.connections.sendEdited": (input) =>
      call((c, people, chat, records, operations) =>
        Effect.gen(function* () {
          const caller = people.find((person) => person.orgId === input.orgId);
          if (caller === undefined) {
            return yield* new EnvironmentAuthorizationError({
              message: REFUSAL_WORDS.ownerOnly,
              ...authScopeRequiredResponse(AuthAvalonChatScope),
            });
          }
          yield* operations.checkAccess(
            "mail.send",
            {
              orgId: input.orgId,
              actor: { kind: "person", personId: caller.personId },
              via: "rpc",
              rpcTag: "avalon.connections.sendEdited",
            },
            { target: input.widgetId, args: { widgetId: input.widgetId } },
          );
          return yield* c.sendEdited(people, input, {
            close: (widgetId) =>
              chat
                .closeReplaced({ orgId: input.orgId, widgetId: AvalonWidgetId.make(widgetId) })
                .pipe(Effect.mapError(chatFailure)),
            post: (agent, card) =>
              chat
                .ask(agent, {
                  ...card,
                  options: [
                    { label: "Confirm", kind: "yes" },
                    { label: "Cancel", kind: "no" },
                  ],
                })
                .pipe(Effect.mapError(chatFailure)),
            canTap: (person, widgetId) =>
              chat
                .canTap(person, { widgetId: AvalonWidgetId.make(widgetId) })
                .pipe(Effect.mapError(chatFailure)),
            act: (person, act) => chat.act(person, act).pipe(Effect.mapError(chatFailure)),
            // Only the refusal's warning redraw rewrites here: Tasks rows read the warning again.
            rewrite: (card) =>
              chat
                .setSendCard({
                  ...card,
                  orgId: input.orgId,
                  widgetId: AvalonWidgetId.make(card.widgetId),
                })
                .pipe(Effect.mapError(chatFailure), Effect.tap(records.announce(input.orgId))),
          });
        }),
      ),
    "avalon.connections.saveEdited": (input) =>
      call((c, people, chat, records) =>
        c
          .saveEdited(people, input, {
            canTap: (person, widgetId) =>
              chat
                .canTap(person, { widgetId: AvalonWidgetId.make(widgetId) })
                .pipe(Effect.mapError(chatFailure)),
            rewrite: (card) =>
              chat
                .setSendCard({
                  orgId: input.orgId,
                  widgetId: AvalonWidgetId.make(card.widgetId),
                  revision: card.revision,
                  detail: card.detail,
                  send: card.send,
                })
                .pipe(Effect.mapError(chatFailure)),
          })
          .pipe(
            // Saved words decide the card's warning: Tasks rows read it again.
            Effect.tap(
              records
                .announce(input.orgId)
                .pipe(
                  Effect.catchCause((cause) =>
                    Effect.logWarning("Avalon couldn't tell Tasks to read again", { cause }),
                  ),
                ),
            ),
          ),
      ),
    "avalon.connections.setSendFrom": (input) =>
      call((c, people, chat) =>
        c.setSendFrom(people, input, (card) =>
          chat
            .setSendCard({
              orgId: input.orgId,
              widgetId: AvalonWidgetId.make(card.widgetId),
              revision: card.revision,
              detail: card.detail,
              send: card.send,
            })
            .pipe(Effect.mapError(chatFailure)),
        ),
      ),
  });
});
