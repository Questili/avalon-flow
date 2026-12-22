import { makeKinScheduledHandlers } from "./scheduled/rpcHandlers.ts";
import { makeKinMailRuleHandlers } from "./arrivals/rpcHandlers.ts";
import { makeKinPeopleHandlers } from "./people/rpcHandlers.ts";
import {
  AuthKinChatScope,
  EnvironmentAuthorizationError,
  KinChatError,
  KinRpcs,
  WsRpcGroup,
  kinHandoverAccess,
  authScopeRequiredResponse,
  kinAccessAllows,
  kinRpcAccess,
  type KinRpcAccess,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcSchema from "effect/rpc/RpcSchema";
import type { AuthenticatedSession } from "../auth/EnvironmentAuth.ts";
import { SessionStore } from "../auth/SessionStore.ts";
import { RpcInstrumentation } from "../observability/RpcInstrumentation.ts";
import type { UsageService } from "../usage/UsageService.ts";
import {
  gateFor,
  makeKinAppHandlers,
  NEVER_GATED,
  tooOld,
  type KinAppConnection,
} from "./appRequirement.ts";
import { makeMemberSessionTouch } from "./auth/sessionHooks.ts";
import { KinIdentity } from "./chat/KinIdentity.ts";
import { makeKinChatHandlers } from "./chat/rpcHandlers.ts";
import { makeKinConnectionHandlers } from "./connections/rpcHandlers.ts";
import { makeKinOutsideMediaHandlers } from "./media/rpcHandlers.ts";
import { makeKinMemoryHandlers } from "./memory/rpcHandlers.ts";
import { KinServer, type Services } from "./KinServer.ts";
import { accessOf } from "./people/KinAccess.ts";
import { heldHandovers } from "./people/handoverRows.ts";
import { makeKinPushHandlers } from "./push/rpcHandlers.ts";
import { KIN_READ_RPCS, readOnlyStream } from "./readRpcs.ts";
import { makeKinLevelAndAuditHandlers } from "./levelAndAuditHandlers.ts";
import { BankAlertReader } from "./work/statements/BankAlertReader.ts";
import { KinDecisionModel } from "./connections/marking.ts";
import { makeKinBillSenderHandlers } from "./bills/billMail/rpcHandlers.ts";
import { makeKinBankSenderHandlers } from "./work/statements/bankSenderRpcHandlers.ts";
import { makeKinHostHandlers } from "./host/rpcHandlers.ts";
import { makeKinWorkHandlers } from "./work/rpcHandlers.ts";
import { makeKinFilesHandlers } from "./files/rpcHandlers.ts";
import { makeKinTasksKeyHandlers } from "./tasksKey/rpcHandlers.ts";
import { makeKinCompanySettingsHandlers } from "./companySettings/rpcHandlers.ts";
import { makeKinShellHandlers } from "./shell/rpcHandlers.ts";
import { makeKinSpaceHandlers } from "./spaces/rpcHandlers.ts";
import { makeKinEngineHandlers } from "./spaceEngine/service/rpcHandlers.ts";
import { makeKinEngineLiveHandlers } from "./spaceEngine/live/rpcHandlers.ts";
import { makeKinUiHandlers } from "./ui/rpcHandlers.ts";
import { countryFirstForPerson, isCountryFirst } from "./work/companyProfile.ts";
import { REFUSAL_WORDS } from "./refusalWords.ts";

import * as KinBlocks from "./blocks/KinBlocks.ts";
const group = RpcGroup.make(...KinRpcs);
const kinTags = KinRpcs.map((rpc) => rpc._tag);
const isKinTag = (tag: string | undefined): tag is (typeof kinTags)[number] =>
  tag !== undefined && kinTags.some((known) => known === tag);
export const withoutKinRpcs = (wire: typeof WsRpcGroup) => wire.omit(...kinTags);
const isKinChatError = Schema.is(KinChatError);
// Every Kin group's error union holds this, and a member's client already reads it as a refusal.
const refusal = (message: string) =>
  new EnvironmentAuthorizationError({ message, ...authScopeRequiredResponse(AuthKinChatScope) });
const refused = refusal(REFUSAL_WORDS.ownerOnly);
const ownerOnly = refusal("Only the owner can do that.");
const unavailable = refusal("Avalon Flow is unavailable.");
// Says nothing of the payload's shape: who may not make the call never gets this far.
const unreadable = refusal("Avalon Flow couldn't read that request.");

/**
 * The socket's group with Kin's payloads passed through undecoded: the RPC server would turn a
 * bad one into a defect before any check runs, so `makeKinHandlers` decodes it after access.
 */
export const decodeKinAfterAccess = <R extends Rpc.Any>(
  wire: RpcGroup.RpcGroup<R>,
): RpcGroup.RpcGroup<R> =>
  wire.add(
    ...Array.from(wire.requests.values() as Iterable<Rpc.Rpc<string, Schema.Top>>)
      .filter((rpc) => group.requests.has(rpc._tag))
      .map((rpc) => rpc.setPayload(Schema.Unknown)),
  ) as unknown as RpcGroup.RpcGroup<R>;

/** Decodes what the socket passed through raw; a caller in this process hands it decoded. */
const payloadDecoder = (rpc: Rpc.AnyWithProps) => {
  // Kin's payload schemas need no services to decode.
  const decode = Schema.decodeUnknownEffect(
    Schema.toCodecJson(rpc.payloadSchema as Schema.Codec<unknown, unknown>),
    Context.get(rpc.annotations, Rpc.ParseOptions),
  );
  // Relies on effect's RpcServer passing the socket group's `rpc` in handler options; if it stopped,
  // raw payloads would reach handlers undecoded. The real-wire test in chat/rpcHandlers.test.ts guards it.
  return (payload: unknown, options: unknown) =>
    (options as { readonly rpc?: Rpc.AnyWithProps } | undefined)?.rpc?.payloadSchema ===
    Schema.Unknown
      ? Effect.mapError(decode(payload), () => unreadable)
      : Effect.succeed(payload);
};

const kindOf = Effect.fn("KinRpc.kindOf")(function* (
  session: AuthenticatedSession,
  services: Context.Context<Services>,
  /** Also read what owners handed a teammate, for a method that names a handover. */
  handovers = false,
) {
  return yield* Effect.gen(function* () {
    const identity = yield* KinIdentity;
    const person = (yield* identity.resolve(session)).find(
      (candidate) => candidate.orgId === identity.owner.orgId,
    );
    const kind = person === undefined ? undefined : yield* accessOf(person.orgId, person.personId);
    return {
      orgId: identity.owner.orgId,
      personId: person?.personId,
      kind,
      held:
        handovers && person !== undefined && kind === "member"
          ? yield* heldHandovers(person.orgId, person.personId)
          : undefined,
    };
  }).pipe(Effect.provideContext(services));
});

/** `KIN_RPC_ACCESS` for this session's person, from their stored kind, before any handler runs. */
export const admits = Effect.fn("KinRpc.admits")(function* (
  session: AuthenticatedSession,
  services: Option.Option<Context.Context<Services>>,
  access: KinRpcAccess | undefined,
  attempted?: string,
) {
  if (access === "person") return;
  if (Option.isNone(services)) return yield* unavailable;
  const read = kindOf(session, services.value, access?.startsWith("handover:") === true);
  const { kind, orgId, personId, held } = yield* (
    KIN_READ_RPCS.has(attempted ?? "") ? NodeSqliteClient.readOnly(read) : read
  ).pipe(Effect.mapError(() => unavailable));
  if (kinAccessAllows(kind, access ?? "org_owner", held)) return;
  const alone = access === undefined || access === "org_owner";
  const ownerWords = access === "org_owner" && kind === "co_owner";
  if (isKinTag(attempted)) {
    yield* KinBlocks.record({
      orgId,
      personId,
      rule: "role",
      detail: alone ? (ownerWords ? "org_owner_co_owner" : "org_owner") : "owner_level",
      attempted,
      place: kind ?? "unknown",
    }).pipe(Effect.provideContext(services.value));
  }
  return yield* ownerWords ? ownerOnly : refused;
});

/** A person reads the country refusal without the owner's name, which an agent is given. */
export const forPerson =
  (session: AuthenticatedSession, services: Option.Option<Context.Context<Services>>) =>
  (error: EnvironmentAuthorizationError | KinChatError) =>
    isKinChatError(error) && isCountryFirst(error) && Option.isSome(services)
      ? kindOf(session, services.value, true).pipe(
          Effect.map(({ kind, held }) => kinAccessAllows(kind, kinHandoverAccess("company"), held)),
          Effect.orElseSucceed(() => false),
          Effect.flatMap((canChoose) =>
            Effect.fail(
              new KinChatError({
                reason: "invalid_state",
                message: countryFirstForPerson(canChoose),
              }),
            ),
          ),
        )
      : Effect.fail(error);

const wsWireGroup = decodeKinAfterAccess(WsRpcGroup).middleware(RpcInstrumentation);
/** The socket's group as the host serves it. */
export const servedWsRpcGroup = Effect.succeed(wsWireGroup);

export const makeKinHandlers = Effect.fn("makeKinHandlers")(function* (
  session: AuthenticatedSession,
  usage?: UsageService["Service"],
  app?: KinAppConnection,
) {
  const kin = yield* Effect.serviceOption(KinServer);
  const sessions = yield* Effect.serviceOption(SessionStore);
  const bankReader = yield* Effect.serviceOption(BankAlertReader);
  const decisionModel = yield* Effect.serviceOption(KinDecisionModel);
  const services = Option.flatMap(kin, (kin) => kin.services);
  const touchMemberSession = makeMemberSessionTouch(session, Option.getOrUndefined(sessions));
  const handlers = group.of({
    ...(yield* makeKinPeopleHandlers(session)),
    ...(yield* makeKinShellHandlers(session)),
    ...(yield* makeKinSpaceHandlers(session)),
    ...(yield* makeKinEngineHandlers(session)),
    ...(yield* makeKinEngineLiveHandlers(session)),
    ...(yield* makeKinUiHandlers(session)),
    ...(yield* makeKinCompanySettingsHandlers(session)),
    ...(yield* makeKinTasksKeyHandlers(session)),
    ...(yield* makeKinChatHandlers(session)),
    ...(yield* makeKinLevelAndAuditHandlers(session)),
    ...(yield* makeKinMemoryHandlers(session)),
    ...(yield* makeKinWorkHandlers(session)),
    ...(yield* makeKinFilesHandlers(session)),
    ...(yield* makeKinScheduledHandlers(session)),
    ...(yield* makeKinPushHandlers(session)),
    ...(yield* makeKinConnectionHandlers(session)),
    ...(yield* makeKinMailRuleHandlers(session)),
    ...(yield* makeKinOutsideMediaHandlers(session)),
    ...(yield* makeKinBankSenderHandlers(session)),
    ...(yield* makeKinBillSenderHandlers(session)),
    ...(yield* makeKinHostHandlers(session, usage)),
    ...(yield* makeKinAppHandlers(app)),
  });
  // Read once per connection: a host restart, which reconnects every socket, applies a new minimum.
  const gated = gateFor(app) === "tooOld";
  const personSees = forPerson(session, services);
  const guarded: Record<string, unknown> = {};
  for (const [tag, handler] of Object.entries(handlers)) {
    const rpc = group.requests.get(tag) as Rpc.AnyWithProps | undefined;
    if (!rpc) throw new Error(`no Kin rpc ${tag}`);
    const check = (
      gated && !NEVER_GATED.has(tag)
        ? Effect.fail(tooOld)
        : admits(session, services, kinRpcAccess(tag), tag)
    ).pipe(Effect.andThen(touchMemberSession));
    const reads = KIN_READ_RPCS.has(tag);
    const decode = payloadDecoder(rpc);
    const handle = (payload: unknown, options: unknown): unknown =>
      Reflect.apply(handler, undefined, [payload, options]);
    guarded[tag] = RpcSchema.isStreamSchema(rpc.successSchema)
      ? (payload: unknown, options: unknown) => {
          const stream = Stream.unwrap(
            Effect.suspend(() => decode(payload, options)).pipe(
              Effect.map((decoded) => handle(decoded, options) as Stream.Stream<unknown>),
            ),
          );
          return Stream.unwrap(Effect.as(check, reads ? readOnlyStream(stream) : stream));
        }
      : (payload: unknown, options: unknown) => {
          const effect = Effect.suspend(() => decode(payload, options)).pipe(
            Effect.flatMap((decoded) =>
              Effect.catch(
                handle(decoded, options) as Effect.Effect<
                  unknown,
                  EnvironmentAuthorizationError | KinChatError
                >,
                personSees,
              ),
            ),
          );
          if (reads) return Effect.andThen(check, NodeSqliteClient.readOnly(effect));
          const authorized = Effect.andThen(check, effect);
          let provided = authorized;
          if (
            Option.isSome(bankReader) &&
            (tag === "kin.widgets.act" ||
              tag === "kin.bankSenders.add" ||
              tag === "kin.bankSenders.approve")
          ) {
            provided = Effect.provideService(provided, BankAlertReader, bankReader.value);
          }
          if (Option.isSome(decisionModel) && tag.startsWith("kin.connections.")) {
            provided = Effect.provideService(provided, KinDecisionModel, decisionModel.value);
          }
          return provided;
        };
  }
  // Every entry keeps its handler's signature; only a refusal is added, typed as the group's error.
  return guarded as typeof handlers;
});

// Register subsets so Effect's handler-requirements type does not hit the instantiation limit.
type KinRpc = (typeof KinRpcs)[number];
type WorkRpc = Extract<KinRpc, { readonly _tag: `kin.work.${string}` }>;
const isWork = (rpc: KinRpc): rpc is WorkRpc => rpc._tag.startsWith("kin.work.");
const workGroup = RpcGroup.make(...KinRpcs.filter(isWork));
const outsideFamilies = [
  "connections",
  "mailRules",
  "github",
  "social",
  "docs",
  "bankSenders",
  "billSenders",
  "bills",
] as const;
type OutsideRpc = Extract<
  KinRpc,
  { readonly _tag: `kin.${(typeof outsideFamilies)[number]}.${string}` }
>;
const prefixes = outsideFamilies.map((family) => `kin.${family}.`);
const isOutside = (rpc: KinRpc): rpc is OutsideRpc =>
  prefixes.some((prefix) => rpc._tag.startsWith(prefix));
const outsideGroup = RpcGroup.make(...KinRpcs.filter(isOutside));
type UiRpc = Extract<KinRpc, { readonly _tag: `kin.ui.${string}` }>;
const isUi = (rpc: KinRpc): rpc is UiRpc => rpc._tag.startsWith("kin.ui.");
const uiGroup = RpcGroup.make(...KinRpcs.filter(isUi));
type EngineRpc = Extract<KinRpc, { readonly _tag: `kin.engine.${string}` }>;
const isEngine = (rpc: KinRpc): rpc is EngineRpc => rpc._tag.startsWith("kin.engine.");
const engineGroup = RpcGroup.make(...KinRpcs.filter(isEngine));
type OtherRpc = Exclude<KinRpc, WorkRpc | OutsideRpc | UiRpc | EngineRpc>;
const isOther = (rpc: KinRpc): rpc is OtherRpc =>
  !isWork(rpc) && !isOutside(rpc) && !isUi(rpc) && !isEngine(rpc);
const otherGroup = RpcGroup.make(...KinRpcs.filter(isOther));

export const makeKinHandlerContext = Effect.fn("KinRpc.handlers")(function* (
  ...args: Parameters<typeof makeKinHandlers>
) {
  const handlers = yield* makeKinHandlers(...args);
  const work: Pick<typeof handlers, WorkRpc["_tag"]> = handlers;
  const other: Pick<typeof handlers, RpcGroup.Rpcs<typeof otherGroup>["_tag"]> = handlers;
  const outside: Pick<typeof handlers, OutsideRpc["_tag"]> = handlers;
  const ui: Pick<typeof handlers, UiRpc["_tag"]> = handlers;
  const engine: Pick<typeof handlers, EngineRpc["_tag"]> = handlers;
  return Context.mergeAll(
    yield* workGroup.toHandlers(work),
    yield* outsideGroup.toHandlers(outside),
    yield* uiGroup.toHandlers(ui),
    yield* engineGroup.toHandlers(engine),
    yield* otherGroup.toHandlers(other),
  );
});
