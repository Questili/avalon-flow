import { makeAvalonScheduledHandlers } from "./scheduled/rpcHandlers.ts";
import { makeAvalonMailRuleHandlers } from "./arrivals/rpcHandlers.ts";
import { makeAvalonPeopleHandlers } from "./people/rpcHandlers.ts";
import {
  AuthAvalonChatScope,
  EnvironmentAuthorizationError,
  AvalonChatError,
  AvalonRpcs,
  WsRpcGroup,
  avalonHandoverAccess,
  authScopeRequiredResponse,
  avalonAccessAllows,
  avalonRpcAccess,
  type AvalonRpcAccess,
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
  makeAvalonAppHandlers,
  NEVER_GATED,
  tooOld,
  type AvalonAppConnection,
} from "./appRequirement.ts";
import { makeMemberSessionTouch } from "./auth/sessionHooks.ts";
import { AvalonIdentity } from "./chat/AvalonIdentity.ts";
import { makeAvalonChatHandlers } from "./chat/rpcHandlers.ts";
import { makeAvalonConnectionHandlers } from "./connections/rpcHandlers.ts";
import { makeAvalonOutsideMediaHandlers } from "./media/rpcHandlers.ts";
import { makeAvalonMemoryHandlers } from "./memory/rpcHandlers.ts";
import { AvalonServer, type Services } from "./AvalonServer.ts";
import { accessOf } from "./people/AvalonAccess.ts";
import { heldHandovers } from "./people/handoverRows.ts";
import { makeAvalonPushHandlers } from "./push/rpcHandlers.ts";
import { AVALON_READ_RPCS, readOnlyStream } from "./readRpcs.ts";
import { makeAvalonLevelAndAuditHandlers } from "./levelAndAuditHandlers.ts";
import { BankAlertReader } from "./work/statements/BankAlertReader.ts";
import { AvalonDecisionModel } from "./connections/marking.ts";
import { makeAvalonBillSenderHandlers } from "./bills/billMail/rpcHandlers.ts";
import { makeAvalonBankSenderHandlers } from "./work/statements/bankSenderRpcHandlers.ts";
import { makeAvalonHostHandlers } from "./host/rpcHandlers.ts";
import { makeAvalonWorkHandlers } from "./work/rpcHandlers.ts";
import { makeAvalonFilesHandlers } from "./files/rpcHandlers.ts";
import { makeAvalonTasksKeyHandlers } from "./tasksKey/rpcHandlers.ts";
import { makeAvalonCompanySettingsHandlers } from "./companySettings/rpcHandlers.ts";
import { makeAvalonShellHandlers } from "./shell/rpcHandlers.ts";
import { makeAvalonSpaceHandlers } from "./spaces/rpcHandlers.ts";
import { makeAvalonEngineHandlers } from "./spaceEngine/service/rpcHandlers.ts";
import { makeAvalonEngineLiveHandlers } from "./spaceEngine/live/rpcHandlers.ts";
import { makeAvalonUiHandlers } from "./ui/rpcHandlers.ts";
import { countryFirstForPerson, isCountryFirst } from "./work/companyProfile.ts";
import { REFUSAL_WORDS } from "./refusalWords.ts";

import * as AvalonBlocks from "./blocks/AvalonBlocks.ts";
const group = RpcGroup.make(...AvalonRpcs);
const avalonTags = AvalonRpcs.map((rpc) => rpc._tag);
const isAvalonTag = (tag: string | undefined): tag is (typeof avalonTags)[number] =>
  tag !== undefined && avalonTags.some((known) => known === tag);
export const withoutAvalonRpcs = (wire: typeof WsRpcGroup) => wire.omit(...avalonTags);
const isAvalonChatError = Schema.is(AvalonChatError);
// Every Avalon group's error union holds this, and a member's client already reads it as a refusal.
const refusal = (message: string) =>
  new EnvironmentAuthorizationError({ message, ...authScopeRequiredResponse(AuthAvalonChatScope) });
const refused = refusal(REFUSAL_WORDS.ownerOnly);
const ownerOnly = refusal("Only the owner can do that.");
const unavailable = refusal("Avalon Flow is unavailable.");
// Says nothing of the payload's shape: who may not make the call never gets this far.
const unreadable = refusal("Avalon Flow couldn't read that request.");

/**
 * The socket's group with Avalon's payloads passed through undecoded: the RPC server would turn a
 * bad one into a defect before any check runs, so `makeAvalonHandlers` decodes it after access.
 */
export const decodeAvalonAfterAccess = <R extends Rpc.Any>(
  wire: RpcGroup.RpcGroup<R>,
): RpcGroup.RpcGroup<R> =>
  wire.add(
    ...Array.from(wire.requests.values() as Iterable<Rpc.Rpc<string, Schema.Top>>)
      .filter((rpc) => group.requests.has(rpc._tag))
      .map((rpc) => rpc.setPayload(Schema.Unknown)),
  ) as unknown as RpcGroup.RpcGroup<R>;

/** Decodes what the socket passed through raw; a caller in this process hands it decoded. */
const payloadDecoder = (rpc: Rpc.AnyWithProps) => {
  // Avalon's payload schemas need no services to decode.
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

const kindOf = Effect.fn("AvalonRpc.kindOf")(function* (
  session: AuthenticatedSession,
  services: Context.Context<Services>,
  /** Also read what owners handed a teammate, for a method that names a handover. */
  handovers = false,
) {
  return yield* Effect.gen(function* () {
    const identity = yield* AvalonIdentity;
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

/** `AVALON_RPC_ACCESS` for this session's person, from their stored kind, before any handler runs. */
export const admits = Effect.fn("AvalonRpc.admits")(function* (
  session: AuthenticatedSession,
  services: Option.Option<Context.Context<Services>>,
  access: AvalonRpcAccess | undefined,
  attempted?: string,
) {
  if (access === "person") return;
  if (Option.isNone(services)) return yield* unavailable;
  const read = kindOf(session, services.value, access?.startsWith("handover:") === true);
  const { kind, orgId, personId, held } = yield* (
    AVALON_READ_RPCS.has(attempted ?? "") ? NodeSqliteClient.readOnly(read) : read
  ).pipe(Effect.mapError(() => unavailable));
  if (avalonAccessAllows(kind, access ?? "org_owner", held)) return;
  const alone = access === undefined || access === "org_owner";
  const ownerWords = access === "org_owner" && kind === "co_owner";
  if (isAvalonTag(attempted)) {
    yield* AvalonBlocks.record({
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
  (error: EnvironmentAuthorizationError | AvalonChatError) =>
    isAvalonChatError(error) && isCountryFirst(error) && Option.isSome(services)
      ? kindOf(session, services.value, true).pipe(
          Effect.map(({ kind, held }) =>
            avalonAccessAllows(kind, avalonHandoverAccess("company"), held),
          ),
          Effect.orElseSucceed(() => false),
          Effect.flatMap((canChoose) =>
            Effect.fail(
              new AvalonChatError({
                reason: "invalid_state",
                message: countryFirstForPerson(canChoose),
              }),
            ),
          ),
        )
      : Effect.fail(error);

const wsWireGroup = decodeAvalonAfterAccess(WsRpcGroup).middleware(RpcInstrumentation);
/** The socket's group as the host serves it. */
export const servedWsRpcGroup = Effect.succeed(wsWireGroup);

export const makeAvalonHandlers = Effect.fn("makeAvalonHandlers")(function* (
  session: AuthenticatedSession,
  usage?: UsageService["Service"],
  app?: AvalonAppConnection,
) {
  const avalon = yield* Effect.serviceOption(AvalonServer);
  const sessions = yield* Effect.serviceOption(SessionStore);
  const bankReader = yield* Effect.serviceOption(BankAlertReader);
  const decisionModel = yield* Effect.serviceOption(AvalonDecisionModel);
  const services = Option.flatMap(avalon, (avalon) => avalon.services);
  const touchMemberSession = makeMemberSessionTouch(session, Option.getOrUndefined(sessions));
  const chat = yield* makeAvalonChatHandlers(session);
  const handlers = group.of({
    ...(yield* makeAvalonPeopleHandlers(session)),
    ...(yield* makeAvalonShellHandlers(session)),
    ...(yield* makeAvalonSpaceHandlers(session)),
    ...(yield* makeAvalonEngineHandlers(session)),
    ...(yield* makeAvalonEngineLiveHandlers(session)),
    ...(yield* makeAvalonUiHandlers(session)),
    ...(yield* makeAvalonCompanySettingsHandlers(session)),
    ...(yield* makeAvalonTasksKeyHandlers(session)),
    ...chat,
    ...(yield* makeAvalonLevelAndAuditHandlers(session)),
    ...(yield* makeAvalonMemoryHandlers(session)),
    ...(yield* makeAvalonWorkHandlers(session)),
    ...(yield* makeAvalonFilesHandlers(session)),
    ...(yield* makeAvalonScheduledHandlers(session)),
    ...(yield* makeAvalonPushHandlers(session)),
    ...(yield* makeAvalonConnectionHandlers(session)),
    ...(yield* makeAvalonMailRuleHandlers(session)),
    ...(yield* makeAvalonOutsideMediaHandlers(session)),
    ...(yield* makeAvalonBankSenderHandlers(session)),
    ...(yield* makeAvalonBillSenderHandlers(session)),
    ...(yield* makeAvalonHostHandlers(session, usage)),
    ...(yield* makeAvalonAppHandlers(app, chat["avalon.orgs.list"])),
  });
  // Read once per connection: a host restart, which reconnects every socket, applies a new minimum.
  const gated = gateFor(app) === "tooOld";
  const personSees = forPerson(session, services);
  const guarded: Record<string, unknown> = {};
  for (const [tag, handler] of Object.entries(handlers)) {
    const rpc = group.requests.get(tag) as Rpc.AnyWithProps | undefined;
    if (!rpc) throw new Error(`no Avalon rpc ${tag}`);
    const check = (
      gated && !NEVER_GATED.has(tag)
        ? Effect.fail(tooOld)
        : admits(session, services, avalonRpcAccess(tag), tag)
    ).pipe(Effect.andThen(touchMemberSession));
    const reads = AVALON_READ_RPCS.has(tag);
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
                  EnvironmentAuthorizationError | AvalonChatError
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
            (tag === "avalon.widgets.act" ||
              tag === "avalon.bankSenders.add" ||
              tag === "avalon.bankSenders.approve")
          ) {
            provided = Effect.provideService(provided, BankAlertReader, bankReader.value);
          }
          if (Option.isSome(decisionModel) && tag.startsWith("avalon.connections.")) {
            provided = Effect.provideService(provided, AvalonDecisionModel, decisionModel.value);
          }
          return provided;
        };
  }
  // Every entry keeps its handler's signature; only a refusal is added, typed as the group's error.
  return guarded as typeof handlers;
});

// Register subsets so Effect's handler-requirements type does not hit the instantiation limit.
type AvalonRpc = (typeof AvalonRpcs)[number];
type WorkRpc = Extract<AvalonRpc, { readonly _tag: `avalon.work.${string}` }>;
const isWork = (rpc: AvalonRpc): rpc is WorkRpc => rpc._tag.startsWith("avalon.work.");
const workGroup = RpcGroup.make(...AvalonRpcs.filter(isWork));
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
  AvalonRpc,
  { readonly _tag: `avalon.${(typeof outsideFamilies)[number]}.${string}` }
>;
const prefixes = outsideFamilies.map((family) => `avalon.${family}.`);
const isOutside = (rpc: AvalonRpc): rpc is OutsideRpc =>
  prefixes.some((prefix) => rpc._tag.startsWith(prefix));
const outsideGroup = RpcGroup.make(...AvalonRpcs.filter(isOutside));
type UiRpc = Extract<AvalonRpc, { readonly _tag: `avalon.ui.${string}` }>;
const isUi = (rpc: AvalonRpc): rpc is UiRpc => rpc._tag.startsWith("avalon.ui.");
const uiGroup = RpcGroup.make(...AvalonRpcs.filter(isUi));
type EngineRpc = Extract<AvalonRpc, { readonly _tag: `avalon.engine.${string}` }>;
const isEngine = (rpc: AvalonRpc): rpc is EngineRpc => rpc._tag.startsWith("avalon.engine.");
const engineGroup = RpcGroup.make(...AvalonRpcs.filter(isEngine));
type OtherRpc = Exclude<AvalonRpc, WorkRpc | OutsideRpc | UiRpc | EngineRpc>;
const isOther = (rpc: AvalonRpc): rpc is OtherRpc =>
  !isWork(rpc) && !isOutside(rpc) && !isUi(rpc) && !isEngine(rpc);
const otherGroup = RpcGroup.make(...AvalonRpcs.filter(isOther));

export const makeAvalonHandlerContext = Effect.fn("AvalonRpc.handlers")(function* (
  ...args: Parameters<typeof makeAvalonHandlers>
) {
  const handlers = yield* makeAvalonHandlers(...args);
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
