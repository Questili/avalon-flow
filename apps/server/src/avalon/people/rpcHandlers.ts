import * as Schema from "effect/Schema";
import { EnvironmentAuthorizationError } from "@t3tools/contracts/auth";
import {
  AvalonChatError,
  type AvalonAgentId,
  type AvalonOrgId,
} from "@t3tools/contracts/avalonChat";
import type { AvalonHandoverChangeInput } from "@t3tools/contracts/avalonHandovers";
import { AvalonPeopleRpcs, type AvalonPeopleReceivedInput } from "@t3tools/contracts/avalonPeople";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as RpcGroup from "effect/rpc/RpcGroup";
import { EnvironmentAuth, type AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { AvalonServer } from "../AvalonServer.ts";
import * as People from "./AvalonPeople.ts";
import * as Recovery from "../auth/recoveryCodes.ts";
import { SessionStore } from "../../auth/SessionStore.ts";
import { CloudLink } from "../../cloud/CloudLink.ts";
import { AvalonPeople } from "./AvalonPeople.ts";
import * as Handovers from "./AvalonHandovers.ts";
import * as TasksKeys from "../tasksKey/TasksKeys.ts";
import * as LeadProvision from "../lead/AvalonLeadProvision.ts";
import { toLeadError } from "../chat/rpcHandlers.ts";

const group = RpcGroup.make(...AvalonPeopleRpcs);
const isAvalonError = Schema.is(AvalonChatError);
const isAuthError = Schema.is(EnvironmentAuthorizationError);
const unavailable = new AvalonChatError({
  reason: "unavailable",
  message: "Avalon Flow is unavailable.",
});
export const makeAvalonPeopleHandlers = Effect.fn("makeAvalonPeopleHandlers")(function* (
  session: AuthenticatedSession,
) {
  const avalon = yield* Effect.serviceOption(AvalonServer);
  const sessions = yield* Effect.serviceOption(SessionStore);
  const auth = yield* Effect.serviceOption(EnvironmentAuth);
  const cloud = yield* Effect.serviceOption(CloudLink);
  const people = Effect.gen(function* () {
    const services = Option.flatMap(avalon, (k) => k.services);
    if (Option.isNone(services)) return yield* unavailable;
    if (Option.isNone(sessions)) return yield* unavailable;
    return yield* People.make.pipe(
      Effect.provideContext(services.value),
      Effect.provideService(SessionStore, sessions.value),
      (make) =>
        Option.isSome(auth) ? Effect.provideService(make, EnvironmentAuth, auth.value) : make,
      Effect.mapError(() => unavailable),
    );
  });
  const recoveryCodes = Effect.fn("makeAvalonPeopleHandlers.recoveryCodes")(function* () {
    const services = Option.flatMap(avalon, (k) => k.services);
    if (Option.isNone(services)) return yield* unavailable;
    return yield* Recovery.make.pipe(Effect.provideContext(services.value));
  });
  const recovery = <A>(
    body: (service: Recovery.AvalonRecoveryCodes["Service"]) => Effect.Effect<A, unknown>,
  ) =>
    recoveryCodes().pipe(
      Effect.flatMap(body),
      Effect.mapError((e) => (isAvalonError(e) ? e : unavailable)),
    );
  // `avalon.access.me` names the tunnel's address from it.
  const withCloud = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Option.isSome(cloud) ? Effect.provideService(effect, CloudLink, cloud.value) : effect;
  const run = <A>(body: (service: AvalonPeople["Service"]) => Effect.Effect<A, unknown>) =>
    people.pipe(
      Effect.flatMap(body),
      Effect.mapError((e) => (isAvalonError(e) ? e : unavailable)),
    );
  const setTeamAgent = Effect.fn("avalon.org.setTeamAgent")(
    function* (input: { readonly orgId: AvalonOrgId; readonly agentId: AvalonAgentId | null }) {
      const services = Option.flatMap(avalon, (k) => k.services);
      if (Option.isNone(services)) return yield* unavailable;
      return yield* LeadProvision.setTeamAgent({
        editor: { _tag: "session", session },
        ...input,
      }).pipe(Effect.provideContext(services.value));
    },
    Effect.mapError(toLeadError),
    Effect.tapError((e) =>
      isAvalonError(e) ? Effect.void : Effect.logWarning("Avalon RPC failed.", e),
    ),
    Effect.mapError((e) => (isAvalonError(e) ? e : unavailable)),
  );
  const handover = (on: boolean) => (input: AvalonHandoverChangeInput) =>
    Effect.gen(function* () {
      const services = Option.flatMap(avalon, (k) => k.services);
      if (Option.isNone(services)) return yield* unavailable;
      return yield* Effect.gen(function* () {
        const service = yield* Handovers.make;
        const actor = yield* Handovers.sessionActor(session, input.orgId);
        return yield* on ? service.give(actor, input) : service.takeBack(actor, input);
      }).pipe(Effect.provideContext(services.value));
    }).pipe(Effect.mapError((e) => (isAvalonError(e) || isAuthError(e) ? e : unavailable)));
  const received = ({ orgId, what }: AvalonPeopleReceivedInput) => {
    switch (what._tag) {
      case "invite":
        return run((p) => p.inviteReceived(session, { orgId, inviteId: what.inviteId }));
      case "recoveryCode":
        return recovery((r) => r.received(session, { orgId, madeAt: what.madeAt }));
      case "key": {
        const services = Option.flatMap(avalon, (k) => k.services);
        return Option.isNone(services)
          ? Effect.fail(unavailable)
          : TasksKeys.received(session, { orgId, sessionId: what.sessionId }).pipe(
              Effect.provideContext(services.value),
              Effect.mapError((e) => (isAvalonError(e) ? e : unavailable)),
            );
      }
    }
  };
  return group.of({
    "avalon.people.listInvites": (input) => run((p) => p.listInvites(session, input.orgId)),
    "avalon.people.revokeInvite": (input) => run((p) => p.revokeInvite(session, input)),
    "avalon.people.list": (input) => run((p) => p.list(session, input.orgId)),
    "avalon.people.createInvite": (input) => run((p) => p.createInvite(session, input)),
    "avalon.people.listDevices": (input) => run((p) => p.listDevices(session, input)),
    "avalon.people.revokeDevice": (input) => run((p) => p.revokeDevice(session, input)),
    "avalon.people.letDeviceBackIn": (input) => run((p) => p.letDeviceBackIn(session, input)),
    "avalon.people.linkDevice": (input) => run((p) => p.linkDevice(session, input)),
    "avalon.people.recoveryCode": (input) => recovery((r) => r.state(session, input.orgId)),
    "avalon.people.makeRecoveryCode": (input) =>
      recovery((r) => r.make(session, input.orgId, input.untilSeen)),
    "avalon.people.received": received,
    "avalon.people.removeRecoveryCode": (input) => recovery((r) => r.remove(session, input.orgId)),
    "avalon.people.removeAccess": (input) => run((p) => p.removeAccess(session, input)),
    "avalon.people.setGithubLogin": (input) => run((p) => p.setGithubLogin(session, input)),
    "avalon.people.setAccess": (input) => run((p) => p.setAccess(session, input)),
    "avalon.people.setPlaces": (input) => run((p) => p.setPlaces(session, input)),
    "avalon.access.me": (input) => run((p) => withCloud(p.accessMe(session, input))),
    "avalon.people.setOwnerName": (input) => run((p) => p.setOwnerName(session, input)),
    "avalon.people.profiles": (input) => run((p) => p.profiles(session, input.orgId)),
    "avalon.people.updateProfile": (input) => run((p) => p.updateProfile(session, input)),
    "avalon.org.setTeamAgent": setTeamAgent,
    "avalon.handovers.give": handover(true),
    "avalon.handovers.takeBack": handover(false),
  });
});
