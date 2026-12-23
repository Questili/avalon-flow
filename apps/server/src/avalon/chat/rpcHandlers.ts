import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import { ServerEnvironment } from "../../environment/ServerEnvironment.ts";
import { sessionUploadOwner } from "../../assets/AttachmentUpload.ts";
import {
  AvalonChatAndBudgetRpcs,
  AvalonChatError,
  type AvalonLeadRetireInput,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as RpcGroup from "effect/rpc/RpcGroup";
import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { AssetSigner } from "../../assets/AssetSigner.ts";
import { avalonViewerSession } from "../media/tokens.ts";
import { AvalonServer } from "../AvalonServer.ts";
import { ownsAgent } from "../people/AvalonAccess.ts";
import { AvalonBudget } from "../lead/AvalonBudget.ts";
import * as LeadProvision from "../lead/AvalonLeadProvision.ts";
import {
  ownerLevelAgentPage,
  ownerLevelSetCharacter,
  ownerLevelUndoChange,
} from "../lead/agentPage.ts";
import { ProviderRegistry } from "../../provider/ProviderRegistry.ts";
import { seedCharacters } from "../lead/characters.ts";
import { ownInstructions, setOwnInstructions } from "../lead/agentInstructions.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import { AvalonStop } from "../lead/AvalonStop.ts";
import { AvalonOwnerTimeZone } from "../triggers/ownerTimeZone.ts";
import { AvalonIdentity, type PersonIdentity } from "./AvalonIdentity.ts";
import { AvalonChatService } from "./AvalonChatServiceKey.ts";
import { AvalonGroups, companyChatOf } from "./AvalonGroups.ts";
import { AvalonVisualHosts } from "./AvalonVisualHosts.ts";
import { mintVisualTap } from "./visualTap.ts";
import { AvalonChatPins } from "./pins.ts";

const rpcs = RpcGroup.make(...AvalonChatAndBudgetRpcs);
const unavailable = new AvalonChatError({
  reason: "unavailable",
  message: "Avalon Flow is unavailable.",
});
const disabled = new AvalonChatError({
  reason: "disabled",
  message: "Avalon Flow is not running on this host.",
});
const isAvalonChatError = Schema.is(AvalonChatError);
const leadRefusal = Schema.is(LeadProvision.AvalonLeadProvisionError);
const leadReasons = {
  not_owner: "not_allowed",
  unknown_project: "invalid_state",
  no_models: "no_models",
  unsupported_model: "invalid_state",
  not_found: "not_found",
  retired: "not_found",
  conflict: "conflict",
  last_agent: "invalid_state",
} as const satisfies Record<
  LeadProvision.AvalonLeadProvisionError["reason"],
  AvalonChatError["reason"]
>;
export const toLeadError = (error: unknown) =>
  leadRefusal(error)
    ? new AvalonChatError({ reason: leadReasons[error.reason], message: error.message })
    : error;
const mapError = (error: unknown) => (isAvalonChatError(error) ? error : unavailable);
const logInfra = (error: unknown) =>
  isAvalonChatError(error) ? Effect.void : Effect.logWarning("Avalon RPC failed.", error);
const defect = (cause: unknown) =>
  Effect.logWarning("Avalon RPC defect.", cause).pipe(Effect.andThen(Effect.fail(unavailable)));

export const makeAvalonChatHandlers = Effect.fn("makeAvalonChatHandlers")(function* (
  session: AuthenticatedSession,
) {
  const avalon = yield* Effect.serviceOption(AvalonServer);
  // The host's settings name each model's provider driver; Avalon's own layers don't carry them.
  const settings = yield* Effect.serviceOption(ServerSettingsService);
  const providerRegistry = yield* Effect.serviceOption(ProviderRegistry);
  const assetSigner = yield* Effect.serviceOption(AssetSigner);
  const withViewerMedia = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(avalonViewerSession, session.sessionId),
      Option.isSome(assetSigner)
        ? Effect.provideService(AssetSigner, assetSigner.value)
        : (self) => self,
    );
  const withViewerMediaStream = <A, E, R>(stream: Stream.Stream<A, E, R>) =>
    stream.pipe(
      Stream.provideService(avalonViewerSession, session.sessionId),
      Option.isSome(assetSigner)
        ? Stream.provideService(AssetSigner, assetSigner.value)
        : (self) => self,
    );
  // What checks or reads an agent's model: the host's settings, and its providers when known.
  const withHostModels = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Option.isNone(settings)
      ? Effect.fail(unavailable)
      : effect.pipe(
          Effect.provideService(ServerSettingsService, settings.value),
          Option.isSome(providerRegistry)
            ? Effect.provideService(ProviderRegistry, providerRegistry.value)
            : (self) => self,
        );
  const unsignedTap = new AvalonChatError({
    reason: "unavailable",
    message: "This server can't sign a visual's tap right now.",
  });
  const services = Effect.gen(function* () {
    if (Option.isNone(avalon) || Option.isNone(avalon.value.services)) return yield* disabled;
    return {
      identity: Context.get(avalon.value.services.value, AvalonIdentity),
      budget: Context.get(avalon.value.services.value, AvalonBudget),
      stop: Context.get(avalon.value.services.value, AvalonStop),
      timeZone: Context.get(avalon.value.services.value, AvalonOwnerTimeZone),
      chat: Context.get(avalon.value.services.value, AvalonChatService),
      pins: Context.get(avalon.value.services.value, AvalonChatPins),
      groups: Context.get(avalon.value.services.value, AvalonGroups),
      visualHosts: Context.get(avalon.value.services.value, AvalonVisualHosts),
    };
  });
  // Every group method: who the session is, then the one service call that decides.
  const group = <A, E>(
    run: (
      groups: AvalonGroups["Service"],
      people: ReadonlyArray<PersonIdentity>,
    ) => Effect.Effect<A, E>,
  ) =>
    services.pipe(
      Effect.flatMap(({ identity, groups }) =>
        identity.resolve(session).pipe(Effect.flatMap((people) => run(groups, people))),
      ),
      Effect.tapError(logInfra),
      Effect.mapError(mapError),
      Effect.catchDefect(defect),
    );
  const visualHosts = <A, E>(
    run: (
      hosts: AvalonVisualHosts["Service"],
      people: ReadonlyArray<PersonIdentity>,
    ) => Effect.Effect<A, E>,
  ) =>
    services.pipe(
      Effect.flatMap(({ identity, visualHosts }) =>
        identity.resolve(session).pipe(Effect.flatMap((people) => run(visualHosts, people))),
      ),
      Effect.tapError(logInfra),
      Effect.mapError(mapError),
      Effect.catchDefect(defect),
    );
  const pins = <A>(
    run: (
      pins: AvalonChatPins["Service"],
      people: ReadonlyArray<PersonIdentity>,
    ) => Effect.Effect<A, AvalonChatError>,
  ) =>
    services.pipe(
      Effect.flatMap(({ identity, pins }) =>
        identity.resolve(session).pipe(Effect.flatMap((people) => run(pins, people))),
      ),
      Effect.tapError(logInfra),
      Effect.mapError(mapError),
      Effect.catchDefect(defect),
    );
  const viewer = Effect.gen(function* () {
    const { identity, chat } = yield* services;
    return { chat, people: yield* identity.resolve(session) };
  });
  const taskHost = Option.all({
    threads: yield* Effect.serviceOption(ThreadManagementService),
    environment: yield* Effect.serviceOption(ServerEnvironment),
  });
  const controlTaskCard = (input: Parameters<AvalonChatService["Service"]["controlTaskCard"]>[1]) =>
    viewer.pipe(
      Effect.flatMap(({ chat, people }) =>
        Option.isNone(taskHost)
          ? Effect.fail(unavailable)
          : chat
              .controlTaskCard(people, input)
              .pipe(
                Effect.provideService(ThreadManagementService, taskHost.value.threads),
                Effect.provideService(ServerEnvironment, taskHost.value.environment),
              ),
      ),
      Effect.as({}),
      Effect.tapError(logInfra),
      Effect.mapError(mapError),
      Effect.catchDefect(defect),
    );
  const saveInstructions = (input: Parameters<typeof setOwnInstructions>[1]) =>
    services.pipe(
      Effect.flatMap(({ identity }) =>
        Effect.gen(function* () {
          if (Option.isNone(avalon) || Option.isNone(avalon.value.services))
            return yield* unavailable;
          const people = yield* identity.resolve(session);
          return yield* setOwnInstructions(people, input).pipe(
            Effect.provideContext(avalon.value.services.value),
          );
        }),
      ),
      Effect.mapError(toLeadError),
      Effect.tapError(logInfra),
      Effect.mapError(mapError),
      Effect.catchDefect(defect),
    );
  const setLeadPaused = (input: AvalonLeadRetireInput, paused: boolean) =>
    services.pipe(
      Effect.flatMap(() =>
        Effect.gen(function* () {
          if (Option.isNone(avalon) || Option.isNone(avalon.value.services))
            return yield* unavailable;
          return yield* LeadProvision.setPaused({
            ...input,
            paused,
            by: { _tag: "session", session },
          }).pipe(Effect.provideContext(avalon.value.services.value));
        }),
      ),
      Effect.mapError(toLeadError),
      Effect.tapError(logInfra),
      Effect.mapError(mapError),
      Effect.catchDefect(defect),
    );
  const chatSubscriptions = new Map<
    string,
    { readonly replaced: Deferred.Deferred<void>; readonly closed: Deferred.Deferred<void> }
  >();
  return rpcs.of({
    "avalon.budget.get": (input) =>
      services.pipe(
        Effect.flatMap(({ identity, budget }) =>
          identity
            .resolve(session)
            .pipe(Effect.flatMap((people) => budget.view(people, input.orgId))),
        ),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.budget.set": (input) =>
      services.pipe(
        Effect.flatMap(({ identity, budget }) =>
          identity.resolve(session).pipe(Effect.flatMap((people) => budget.set(people, input))),
        ),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.org.get": (input) =>
      services.pipe(
        Effect.flatMap(({ identity, stop }) =>
          identity
            .resolve(session)
            .pipe(Effect.flatMap((people) => stop.view(people, input.orgId))),
        ),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.org.pause": (input) =>
      services.pipe(
        Effect.flatMap(({ identity, stop }) =>
          identity.resolve(session).pipe(Effect.flatMap((people) => stop.pause(people, input))),
        ),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.org.resume": (input) =>
      services.pipe(
        Effect.flatMap(({ identity, stop }) =>
          identity.resolve(session).pipe(Effect.flatMap((people) => stop.resume(people, input))),
        ),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.triggers.getTimeZone": (input) =>
      services.pipe(
        Effect.flatMap(({ identity, timeZone }) =>
          identity.resolve(session).pipe(Effect.flatMap((people) => timeZone.get(people, input))),
        ),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.triggers.setTimeZone": (input) =>
      services.pipe(
        Effect.flatMap(({ identity, timeZone }) =>
          identity.resolve(session).pipe(Effect.flatMap((people) => timeZone.set(people, input))),
        ),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.visuals.hosts.list": (input) =>
      visualHosts((hosts, people) => hosts.list(people, input)),
    "avalon.visuals.hosts.allow": (input) =>
      visualHosts((hosts, people) => hosts.allow(people, input)),
    "avalon.visuals.hosts.remove": (input) =>
      visualHosts((hosts, people) => hosts.remove(people, input)),
    "avalon.visuals.seal.set": (input) => visualHosts((hosts, people) => hosts.seal(people, input)),
    "avalon.visuals.outside.load": (input) =>
      services.pipe(
        Effect.flatMap(({ identity, chat, visualHosts }) =>
          Option.isNone(assetSigner)
            ? Effect.fail(unsignedTap)
            : identity.resolve(session).pipe(
                Effect.flatMap((people) =>
                  visualHosts.loadOutside(
                    people,
                    input,
                    (attachmentId) =>
                      // A lookup that fails is refused, as serving the page is.
                      chat
                        .attachmentReadable(people, attachmentId)
                        .pipe(Effect.orElseSucceed(() => false)),
                    // The caller's own session: their tap opens the page for them alone.
                    (attachmentId) =>
                      mintVisualTap(assetSigner.value, {
                        orgId: input.orgId,
                        attachmentId,
                        reader: session.sessionId,
                      }).pipe(Effect.orDie),
                  ),
                ),
              ),
        ),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.orgs.list": () =>
      services.pipe(
        Effect.flatMap(({ identity, chat }) =>
          identity.resolve(session).pipe(Effect.flatMap(chat.orgs)),
        ),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.chats.subscribe": ({ resumeFrom, ...input }) =>
      Stream.unwrap(
        services.pipe(
          Effect.flatMap(({ identity, chat }) =>
            identity
              .resolve(session)
              .pipe(
                Effect.map((people) =>
                  withViewerMediaStream(chat.subscribeChats(people, input, { resumeFrom })),
                ),
              ),
          ),
        ),
      ).pipe(
        Stream.tapError(logInfra),
        Stream.mapError(mapError),
        Stream.catchDefect((cause) => Stream.fromEffect(defect(cause))),
      ),
    "avalon.chat.subscribe": (input) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const { chat, people } = yield* viewer;
          const key = input.chatId;
          const current = {
            replaced: yield* Deferred.make<void>(),
            closed: yield* Deferred.make<void>(),
          };
          const previous = yield* Effect.acquireRelease(
            Effect.sync(() => {
              const previous = chatSubscriptions.get(key);
              chatSubscriptions.set(key, current);
              if (previous !== undefined) Deferred.doneUnsafe(previous.replaced, Effect.void);
              return previous;
            }),
            (previous) =>
              // A replacement can itself be cancelled before its predecessor frees the queue.
              (previous === undefined ? Effect.void : Deferred.await(previous.closed)).pipe(
                Effect.andThen(
                  Effect.sync(() => {
                    if (chatSubscriptions.get(key) === current) chatSubscriptions.delete(key);
                    Deferred.doneUnsafe(current.closed, Effect.void);
                  }),
                ),
              ),
          );
          return Stream.unwrap(
            (previous === undefined ? Effect.void : Deferred.await(previous.closed)).pipe(
              Effect.as(withViewerMediaStream(chat.subscribe(people, input))),
            ),
          ).pipe(Stream.interruptWhen(Deferred.await(current.replaced)));
        }),
      ).pipe(
        Stream.tapError(logInfra),
        Stream.mapError(mapError),
        Stream.catchDefect((cause) => Stream.fromEffect(defect(cause))),
      ),
    "avalon.chats.createDirect": (input) =>
      viewer.pipe(
        Effect.flatMap(({ chat, people }) => chat.createDirect(people, input)),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.chats.mute": (input) =>
      viewer.pipe(
        Effect.flatMap(({ chat, people }) => chat.mute(people, input)),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.chats.pin": (input) =>
      viewer.pipe(
        Effect.flatMap(({ chat, people }) => chat.pin(people, input)),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.chats.markUnread": (input) =>
      viewer.pipe(
        Effect.flatMap(({ chat, people }) => chat.markUnread(people, input)),
        Effect.as({}),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.chats.clear": (input) =>
      viewer.pipe(
        Effect.flatMap(({ chat, people }) => chat.clear(people, input)),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.chat.pins": (input) => pins((service, people) => service.list(people, input)),
    "avalon.chat.pin": (input) => pins((service, people) => service.pin(people, input)),
    "avalon.chat.unpin": (input) => pins((service, people) => service.unpin(people, input)),
    "avalon.chat.pinnedIn": (input) => pins((service, people) => service.pinnedIn(people, input)),
    "avalon.chat.members": (input) => group((groups, people) => groups.members(people, input)),
    "avalon.chat.working": (input) => group((groups, people) => groups.working(people, input)),
    "avalon.chat.stopAll": (input) =>
      services.pipe(
        Effect.flatMap(({ identity, stop }) =>
          identity.resolve(session).pipe(Effect.flatMap((people) => stop.stopAll(people, input))),
        ),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.chat.typing": (input) =>
      viewer.pipe(
        Effect.flatMap(({ chat, people }) => chat.typing(people, input).pipe(Effect.as({}))),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.groups.create": (input) => group((groups, people) => groups.create(people, input)),
    "avalon.chats.withPerson": (input) =>
      group((groups, people) => groups.withPerson(people, input)),
    "avalon.groups.addMember": (input) =>
      group((groups, people) => groups.addMember(people, input)),
    "avalon.groups.removeMember": (input) =>
      group((groups, people) => groups.removeMember(people, input).pipe(Effect.as({}))),
    "avalon.groups.setLead": (input) => group((groups, people) => groups.setLead(people, input)),
    "avalon.groups.rename": (input) => group((groups, people) => groups.rename(people, input)),
    "avalon.groups.delete": (input) =>
      group((groups, people) => groups.remove(people, input).pipe(Effect.as({}))),
    "avalon.groups.setCompany": (input) =>
      group((groups, people) => groups.setCompany(people, input)),
    "avalon.chat.history": (input) =>
      viewer.pipe(
        Effect.flatMap(({ chat, people }) => withViewerMedia(chat.history(people, input))),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.messages.send": (input) =>
      viewer.pipe(
        Effect.flatMap(({ chat, people }) =>
          withViewerMedia(chat.send(people, { ...input, uploader: sessionUploadOwner(session) })),
        ),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.messages.retry": (input) =>
      viewer.pipe(
        Effect.flatMap(({ chat, people }) => chat.retryReply(people, input)),
        Effect.as({}),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.messages.markRead": (input) =>
      viewer.pipe(
        Effect.flatMap(({ chat, people }) => chat.markRead(people, input)),
        Effect.as({}),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.asks.get": (input) =>
      viewer.pipe(
        Effect.flatMap(({ chat, people }) => chat.readAsk(people, input.askId)),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.taskCard.cancel": ({ widgetId }) => controlTaskCard({ widgetId }),
    "avalon.taskCard.steer": controlTaskCard,
    "avalon.widgets.act": (input) =>
      viewer.pipe(
        Effect.flatMap(({ chat, people }) => chat.act(people, input)),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.messages.react": (input) =>
      viewer.pipe(
        Effect.flatMap(({ chat, people }) => chat.react(people, input)),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.lead.create": (input) =>
      services.pipe(
        Effect.flatMap(({ identity, chat }) =>
          Effect.gen(function* () {
            if (
              Option.isNone(avalon) ||
              Option.isNone(avalon.value.services) ||
              Option.isNone(settings)
            )
              return yield* unavailable;
            // Only an org the session's person belongs to; the service decides who may create.
            const people = yield* identity.resolve(session);
            const creator = people.find((person) => person.orgId === input.orgId);
            if (creator === undefined)
              return yield* new AvalonChatError({
                reason: "not_allowed",
                message: "You can’t create agents here.",
              });
            const provision = LeadProvision.create({
              creator: { _tag: "session", session },
              name: input.name,
              domain: input.domain,
              charter: input.charter,
              intro: input.intro,
              model: input.model,
              workerProjects: input.workerProjects ?? [],
            }).pipe(
              Effect.provideContext(avalon.value.services.value),
              Effect.provideService(ServerSettingsService, settings.value),
            );
            const { _tag, lead } = yield* Option.isSome(providerRegistry)
              ? provision.pipe(Effect.provideService(ProviderRegistry, providerRegistry.value))
              : provision;
            // No agent goes without a character; a failure leaves the next start to write it.
            yield* seedCharacters(lead.orgId).pipe(
              Effect.provideContext(avalon.value.services.value),
              Effect.catchCause((cause) =>
                Effect.logWarning("Avalon character not written", Cause.pretty(cause)),
              ),
            );
            return {
              outcome: _tag,
              orgId: lead.orgId,
              agentId: lead.agentId,
              name: lead.name,
              domain: lead.domain,
              level: lead.level,
              ownerChatId: ownsAgent(lead, creator.personId)
                ? lead.ownerChatId
                : (yield* chat.createDirect(creator, {
                    orgId: lead.orgId,
                    agentId: lead.agentId,
                  })).chatId,
              createdByPersonId: lead.createdByPersonId ?? lead.ownerPersonId,
            };
          }),
        ),
        Effect.mapError(toLeadError),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.leads.list": (input) =>
      services.pipe(
        Effect.flatMap(({ identity }) =>
          Effect.gen(function* () {
            if (Option.isNone(avalon) || Option.isNone(avalon.value.services))
              return yield* unavailable;
            const person = (yield* identity.resolve(session)).find(
              (entry) => entry.orgId === input.orgId,
            );
            // An org the session's person isn't in has no leads to show them.
            if (person === undefined)
              return {
                leads: [],
                contacts: [],
                messageable: [],
                teamAgentId: null,
                companyChat: null,
              };
            return yield* Effect.all({
              leads: LeadProvision.profiles(person, { includeRetired: input.includeRetired }),
              contacts: LeadProvision.contacts(person),
              messageable: LeadProvision.messageable(person),
              teamAgentId: LeadProvision.teamAgent(person.orgId),
              companyChat: companyChatOf(person.orgId),
            }).pipe(Effect.provideContext(avalon.value.services.value));
          }),
        ),
        Effect.mapError(toLeadError),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.lead.update": ({ orgId, agentId, ...fields }) =>
      services.pipe(
        Effect.flatMap(() =>
          Effect.gen(function* () {
            if (Option.isNone(avalon) || Option.isNone(avalon.value.services))
              return yield* unavailable;
            return yield* LeadProvision.update({
              editor: { _tag: "session", session },
              orgId,
              agentId,
              fields,
            }).pipe(withHostModels, Effect.provideContext(avalon.value.services.value));
          }),
        ),
        Effect.mapError(toLeadError),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.lead.retire": (input) =>
      services.pipe(
        Effect.flatMap(() =>
          Effect.gen(function* () {
            if (Option.isNone(avalon) || Option.isNone(avalon.value.services))
              return yield* unavailable;
            const result = yield* LeadProvision.retire({
              ...input,
              by: { _tag: "session", session },
            }).pipe(Effect.provideContext(avalon.value.services.value));
            return result.profile;
          }),
        ),
        Effect.mapError(toLeadError),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.lead.restore": (input) =>
      services.pipe(
        Effect.flatMap(() =>
          Effect.gen(function* () {
            if (Option.isNone(avalon) || Option.isNone(avalon.value.services))
              return yield* unavailable;
            const result = yield* LeadProvision.restore({
              ...input,
              by: { _tag: "session", session },
            }).pipe(Effect.provideContext(avalon.value.services.value));
            return result.profile;
          }),
        ),
        Effect.mapError(toLeadError),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.lead.page": (input) =>
      services.pipe(
        Effect.flatMap(() =>
          Effect.gen(function* () {
            if (Option.isNone(avalon) || Option.isNone(avalon.value.services))
              return yield* unavailable;
            return yield* ownerLevelAgentPage({ ...input, by: { _tag: "session", session } }).pipe(
              withHostModels,
              Effect.provideContext(avalon.value.services.value),
            );
          }),
        ),
        Effect.mapError(toLeadError),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.lead.undoChange": (input) =>
      services.pipe(
        Effect.flatMap(() =>
          Effect.gen(function* () {
            if (Option.isNone(avalon) || Option.isNone(avalon.value.services))
              return yield* unavailable;
            return yield* ownerLevelUndoChange({
              ...input,
              by: { _tag: "session", session },
            }).pipe(withHostModels, Effect.provideContext(avalon.value.services.value));
          }),
        ),
        Effect.mapError(toLeadError),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.lead.character.set": (input) =>
      services.pipe(
        Effect.flatMap(() =>
          Effect.gen(function* () {
            if (Option.isNone(avalon) || Option.isNone(avalon.value.services))
              return yield* unavailable;
            return yield* ownerLevelSetCharacter({
              ...input,
              by: { _tag: "session", session },
            }).pipe(withHostModels, Effect.provideContext(avalon.value.services.value));
          }),
        ),
        Effect.mapError(toLeadError),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.lead.instructions": (input) =>
      services.pipe(
        Effect.flatMap(({ identity }) =>
          Effect.gen(function* () {
            if (Option.isNone(avalon) || Option.isNone(avalon.value.services))
              return yield* unavailable;
            const people = yield* identity.resolve(session);
            return yield* ownInstructions(people, input).pipe(
              Effect.provideContext(avalon.value.services.value),
            );
          }),
        ),
        Effect.mapError(toLeadError),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.lead.instructions.set": saveInstructions,
    "avalon.lead.instructions.appendLine": saveInstructions,
    "avalon.lead.pause": (input) => setLeadPaused(input, true),
    "avalon.lead.resume": (input) => setLeadPaused(input, false),
    "avalon.agents.defaults": (input) =>
      services.pipe(
        Effect.flatMap(() =>
          Effect.gen(function* () {
            if (Option.isNone(avalon) || Option.isNone(avalon.value.services))
              return yield* unavailable;
            return yield* LeadProvision.agentDefaults(
              { _tag: "session", session },
              input.orgId,
            ).pipe(Effect.provideContext(avalon.value.services.value));
          }),
        ),
        Effect.mapError(toLeadError),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.agents.defaults.set": (input) =>
      services.pipe(
        Effect.flatMap(() =>
          Effect.gen(function* () {
            if (Option.isNone(avalon) || Option.isNone(avalon.value.services))
              return yield* unavailable;
            return yield* LeadProvision.setAgentDefaults(
              { _tag: "session", session },
              input.orgId,
              input.model,
            ).pipe(withHostModels, Effect.provideContext(avalon.value.services.value));
          }),
        ),
        Effect.mapError(toLeadError),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.lead.access.list": (input) =>
      services.pipe(
        Effect.flatMap(() =>
          Effect.gen(function* () {
            if (Option.isNone(avalon) || Option.isNone(avalon.value.services))
              return yield* unavailable;
            return yield* LeadProvision.access({
              ...input,
              editor: { _tag: "session", session },
            }).pipe(Effect.provideContext(avalon.value.services.value));
          }),
        ),
        Effect.mapError(toLeadError),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.lead.access.grant": (input) =>
      services.pipe(
        Effect.flatMap(() =>
          Effect.gen(function* () {
            if (Option.isNone(avalon) || Option.isNone(avalon.value.services))
              return yield* unavailable;
            return yield* LeadProvision.allow({
              ...input,
              editor: { _tag: "session", session },
            }).pipe(Effect.provideContext(avalon.value.services.value));
          }),
        ),
        Effect.mapError(toLeadError),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.lead.access.revoke": (input) =>
      services.pipe(
        Effect.flatMap(() =>
          Effect.gen(function* () {
            if (Option.isNone(avalon) || Option.isNone(avalon.value.services))
              return yield* unavailable;
            return yield* LeadProvision.disallow({
              ...input,
              editor: { _tag: "session", session },
            }).pipe(Effect.provideContext(avalon.value.services.value));
          }),
        ),
        Effect.mapError(toLeadError),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.reach.list": (input) =>
      services.pipe(
        Effect.flatMap(() =>
          Effect.gen(function* () {
            if (Option.isNone(avalon) || Option.isNone(avalon.value.services))
              return yield* unavailable;
            return yield* LeadProvision.reachList({
              ...input,
              editor: { _tag: "session", session },
            }).pipe(Effect.provideContext(avalon.value.services.value));
          }),
        ),
        Effect.mapError(toLeadError),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.reach.set": (input) =>
      services.pipe(
        Effect.flatMap(() =>
          Effect.gen(function* () {
            if (Option.isNone(avalon) || Option.isNone(avalon.value.services))
              return yield* unavailable;
            return yield* LeadProvision.reachSet({
              ...input,
              editor: { _tag: "session", session },
            }).pipe(Effect.provideContext(avalon.value.services.value));
          }),
        ),
        Effect.mapError(toLeadError),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    "avalon.lead.interrupt": (input) =>
      services.pipe(
        Effect.flatMap(({ identity, stop }) =>
          identity.resolve(session).pipe(Effect.flatMap((people) => stop.interrupt(people, input))),
        ),
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
  });
});
