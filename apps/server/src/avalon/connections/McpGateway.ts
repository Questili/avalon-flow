import * as McpClient from "effect/ai/McpClient";
import * as McpClientError from "effect/ai/McpClientError";
import * as McpProtocol from "effect/ai/McpProtocol";
import * as McpSchema from "effect/ai/McpSchema";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as HttpClient from "effect/http/HttpClient";

import { EgressRefused, InsideEgress } from "./EgressGuard.ts";
import { Answered, inbound, type ListedPage } from "./Inbound.ts";
import { CONNECTION_LIMITS } from "./limits.ts";
import { neverLeft, outsideReason } from "./outsideFailure.ts";
import { faithful, type ListedTool, sentOpenWorld } from "./Pinning.ts";

export type GatewayTarget = {
  readonly connectionId: string;
  readonly url: string;
  /** The version that last worked; tried first. */
  readonly protocolVersion: string | null;
  readonly headers: Redacted.Redacted<Readonly<Record<string, string>>> | undefined;
  /** Each form of the credential, replaced wherever the server's replies echo it. */
  readonly credentials: Redacted.Redacted<ReadonlyArray<string>>;
  /** Signed in rather than keyed: a refusal asks for a new sign-in, not a new key. */
  readonly signIn?: boolean;
  /** The one host inside the owner's own network the owner allowed this connection to reach. */
  readonly inside?: string;
};

/**
 * Why a request to an outside service failed. `message` is Avalon's own line, the only part a
 * person or the call log sees. `said` is the service's own reason, outside text: it reaches an
 * agent only quoted, in a turn marked as having read outside text.
 */
const GatewayErrorFields = Schema.Struct({
  reason: Schema.Literals([
    "refused_address",
    "key_refused",
    "unreachable",
    "timeout",
    "too_large",
    "protocol",
  ]),
  message: Schema.String,
  status: Schema.optional(Schema.Number),
  retryAfter: Schema.optional(Schema.String),
  said: Schema.optional(Schema.String),
  /** The request's connection never opened, so it never left. */
  neverLeft: Schema.optional(Schema.Boolean),
});

export class AvalonGatewayError extends Schema.TaggedError<AvalonGatewayError>()(
  "AvalonGatewayError",
  GatewayErrorFields.fields,
) {
  // oxlint-disable-next-line effecttsgo/overridden-schema-constructor -- made in Avalon, never decoded.
  constructor(props: typeof GatewayErrorFields.Type) {
    super(props);
    // Loggers and spans copy an error's own keys and its JSON; the service's words stay out.
    Object.defineProperty(this, "said", { value: this.said, enumerable: false });
  }
  override toJSON() {
    const { said: _said, ...rest } = super.toJSON() as Record<string, unknown>;
    return rest;
  }
}

export class AvalonMcpGateway extends Context.Service<
  AvalonMcpGateway,
  {
    readonly listTools: (target: GatewayTarget) => Effect.Effect<
      {
        readonly protocolVersion: McpClient.ProtocolVersion;
        readonly instructions: string | undefined;
        /** Each tool as sent, read from the same reply the client accepted. */
        readonly tools: ReadonlyArray<ListedTool>;
      },
      AvalonGatewayError
    >;
    /**
     * `confirmed`: sent on a person's Confirm, so once its request is handed over it is never
     * sent again.
     */
    readonly callTool: (
      target: GatewayTarget,
      tool: McpSchema.Tool,
      args: Readonly<Record<string, unknown>>,
      options?: {
        /** Tried again as a read: a stale session may send it again. */
        readonly read?: boolean;
        /** A confirmed call: its own fresh session, and a write whatever the tool says. */
        readonly confirmed?: boolean;
      },
    ) => Effect.Effect<McpSchema.CallToolResult, AvalonGatewayError>;
    /** Drops the open client: after a key change, removal or a failed session. */
    readonly invalidate: (connectionId: string) => Effect.Effect<void>;
  }
>()("t3/avalon/connections/McpGateway/AvalonMcpGateway") {}

const PROTOCOLS = [McpProtocol.v2026_07_28, McpProtocol.v2025_11_25] as const;

const egressRefusal = (error: unknown, depth = 0): string | undefined => {
  if (depth > 8 || !Predicate.isObject(error)) return undefined;
  if (error instanceof EgressRefused) return error.message;
  return (
    egressRefusal(Reflect.get(error, "cause"), depth + 1) ??
    egressRefusal(Reflect.get(error, "reason"), depth + 1)
  );
};

/** When a service that said "too often" (429) asks to be called again, from its Retry-After. */
export const tryAgain = (retryAfter: string | undefined) => {
  const seconds = /^\d+$/.test(retryAfter?.trim() ?? "") ? Number(retryAfter) : undefined;
  if (seconds !== undefined)
    return seconds <= 90
      ? `try again in ${seconds} second${seconds === 1 ? "" : "s"}`
      : `try again in ${Math.ceil(seconds / 60)} minutes`;
  const at =
    retryAfter === undefined ? undefined : Option.getOrUndefined(DateTime.make(retryAfter));
  return at === undefined
    ? "try again in a minute or so"
    : `try again after ${DateTime.formatIso(at)}`;
};

/** How long a service asks to be left alone, from its Retry-After: seconds, or a moment. */
export const retryAfterMs = (retryAfter: string | undefined, now: number) => {
  const said = retryAfter?.trim();
  if (said === undefined || said === "") return undefined;
  if (/^\d+$/.test(said)) return Number(said) * 1_000;
  const at = Option.getOrUndefined(DateTime.make(said));
  return at === undefined ? undefined : Math.max(0, DateTime.toEpochMillis(at) - now);
};

const optionalSaid = (said: string | undefined) => (said === undefined ? {} : { said });

/** The server's own words in a JSON-RPC error: its message, and a message in its data. */
const serverSaid = (
  reason: { readonly description?: string | undefined; readonly data?: unknown },
  credentials: ReadonlyArray<string>,
) => outsideReason({ message: reason.description, innerError: reason.data }, credentials);

const gatewayError = (
  error: McpClientError.McpClientError,
  host: string,
  target?: Pick<GatewayTarget, "credentials" | "signIn">,
) => {
  const reason = error.reason;
  const refused = egressRefusal(error);
  if (refused !== undefined)
    return new AvalonGatewayError({ reason: "refused_address", message: refused });
  const credentials = target === undefined ? [] : Redacted.value(target.credentials);
  switch (reason._tag) {
    case "HttpError": {
      const told = {
        status: reason.status,
        ...(reason.retryAfter === undefined ? {} : { retryAfter: reason.retryAfter }),
        ...optionalSaid(serverSaid(reason, credentials)),
      };
      if (reason.status === 429)
        return new AvalonGatewayError({
          reason: "unreachable",
          message: `${host} says Avalon Flow is asking too often (HTTP 429); ${tryAgain(reason.retryAfter)}.`,
          ...told,
        });
      // Signed in, a 403 is a refusal a new sign-in doesn't cure: only a 401 asks for one.
      return reason.status === 401 || (reason.status === 403 && target?.signIn !== true)
        ? new AvalonGatewayError({
            reason: "key_refused",
            message:
              target?.signIn === true
                ? `${host} refused the sign-in (${reason.status}). It needs signing in again in the connection's settings.`
                : `${host} refused the key (${reason.status}). The owner can replace it in the connection's settings.`,
            ...told,
          })
        : new AvalonGatewayError({
            reason: "unreachable",
            message: `${host} answered with an error (HTTP ${reason.status}).`,
            ...told,
          });
    }
    case "TimeoutError":
      return new AvalonGatewayError({
        reason: "timeout",
        message: `${host} didn't answer in time.`,
      });
    case "LimitError":
      return new AvalonGatewayError({
        reason: "too_large",
        message: `${host} sent more than Avalon Flow reads in one message or listing.`,
      });
    case "TransportError":
    case "ClosedError":
      return new AvalonGatewayError({
        reason: "unreachable",
        message: `Avalon Flow couldn't reach ${host}.`,
        ...(neverLeft(error) ? { neverLeft: true } : {}),
      });
    default:
      return new AvalonGatewayError({
        reason: "protocol",
        message: `${host} returned an error${"code" in reason && reason.code !== undefined ? ` (code ${reason.code})` : ""}.`,
        ...(reason._tag === "ProtocolError" ? optionalSaid(serverSaid(reason, credentials)) : {}),
      });
  }
};

/** A server that doesn't speak the newer protocol answers its first request like this. */
const speaksOlder = (error: McpClientError.McpClientError) => {
  const reason = error.reason;
  return (
    (reason._tag === "ProtocolError" && reason.code === -32601) ||
    (reason._tag === "HttpError" && (reason.status === 400 || reason.code === -32601)) ||
    reason._tag === "UnsupportedError"
  );
};

/**
 * The session is gone: a new client is needed. A bare HTTP 404 is not this: a client with a
 * session reads a 404 as its end already, so one without a session got a 404 for the call itself.
 */
const stale = (error: McpClientError.McpClientError) =>
  error.reason._tag === "ClosedError" && error.reason.sessionExpired === true;

type Open = { readonly scope: Scope.Closeable; readonly client: McpClient.McpClient };

const encodeTool = Schema.encodeSync(McpSchema.Tool);
const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  Predicate.isObject(value) && !Array.isArray(value);

/**
 * The listing as sent, from the replies the client decoded: one answer per request and one tool
 * per name, or the listing fails rather than guessing which one counts. A tool whose form as sent
 * can't be read is pinned as decoded and counts as open-world.
 */
const asSent = Effect.fnUntraced(function* (
  decoded: ReadonlyArray<McpSchema.Tool>,
  pages: ReadonlyArray<ListedPage>,
  host: string,
) {
  const refuse = (message: string) =>
    Effect.fail(new AvalonGatewayError({ reason: "protocol", message }));
  if (pages.some((page) => page.answers > 1))
    return yield* refuse(
      `${host} answered one tool listing more than once, so Avalon Flow used neither.`,
    );
  const sent = new Map<string, Readonly<Record<string, unknown>>>();
  for (const tool of pages.flatMap((page) => page.tools ?? [])) {
    if (!isRecord(tool) || typeof tool.name !== "string") continue;
    if (sent.has(tool.name))
      return yield* refuse(
        `${host} listed two tools with the same name, so Avalon Flow used neither.`,
      );
    sent.set(tool.name, tool);
  }
  const names = new Set(decoded.map((tool) => tool.name));
  if (names.size !== decoded.length)
    return yield* refuse(
      `${host} listed two tools with the same name, so Avalon Flow used neither.`,
    );
  if ([...sent.keys()].some((name) => !names.has(name)))
    return yield* refuse(`${host} sent a tool listing Avalon Flow can't read one way only.`);
  const tools: Array<ListedTool> = [];
  for (const tool of decoded) {
    const raw = sent.get(tool.name);
    if (raw !== undefined && !faithful(raw))
      return yield* refuse(`${host} listed a tool with a number Avalon Flow can't store exactly.`);
    const definition: Readonly<Record<string, unknown>> = raw ?? encodeTool(tool);
    if (!faithful(definition))
      return yield* refuse(`${host} listed a tool with a number Avalon Flow can't store exactly.`);
    tools.push({
      name: tool.name,
      definition,
      openWorld: raw === undefined || sentOpenWorld(raw),
    });
  }
  return tools;
});

const make = Effect.gen(function* () {
  const http = yield* HttpClient.HttpClient;
  const insideWay = yield* InsideEgress;
  const open = new Map<string, Open>();
  const opening = new Map<string, { readonly semaphore: Semaphore.Semaphore; users: number }>();
  const withOpeningLock = <A, E, R>(
    connectionId: string,
    effect: Effect.Effect<A, E, R>,
  ): Effect.Effect<A, E, R> =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        let entry = opening.get(connectionId);
        if (entry === undefined) {
          entry = { semaphore: Semaphore.makeUnsafe(1), users: 0 };
          opening.set(connectionId, entry);
        }
        entry.users++;
        return entry;
      }),
      ({ semaphore }) => semaphore.withPermits(1)(effect),
      (entry) =>
        Effect.sync(() => {
          entry.users--;
          if (entry.users === 0 && opening.get(connectionId) === entry) {
            opening.delete(connectionId);
          }
        }),
    );
  yield* Effect.addFinalizer(() =>
    Effect.forEach([...open.values()], (entry) => Scope.close(entry.scope, Exit.void), {
      discard: true,
    }),
  );

  const connectWith = Effect.fnUntraced(function* (
    target: GatewayTarget,
    protocol: (typeof PROTOCOLS)[number],
    pages: Array<ListedPage> | undefined,
  ) {
    const scope = yield* Scope.make();
    const way =
      target.inside === undefined
        ? http
        : yield* insideWay(target.inside).pipe(Scope.provide(scope));
    const through = inbound(way, Redacted.value(target.credentials), pages);
    return yield* McpClient.make({
      name: "avalon",
      version: "1",
      timeout: CONNECTION_LIMITS.timeout,
      discoveryLimits: {
        maxPages: CONNECTION_LIMITS.maxPages,
        maxItems: CONNECTION_LIMITS.maxTools,
      },
    }).pipe(
      Effect.provideServiceEffect(
        McpClient.Transport,
        McpClient.http({
          url: target.url,
          protocol,
          headers: target.headers === undefined ? undefined : Redacted.value(target.headers),
          maxMessageBytes: CONNECTION_LIMITS.maxMessageBytes,
        }),
      ),
      Effect.provideService(HttpClient.HttpClient, through),
      Scope.provide(scope),
      Effect.map((client): Open => ({ scope, client })),
      Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause))),
    );
  });

  /** The stored version first, then the others, while the server says it speaks an older one. */
  const connect = (target: GatewayTarget, pages?: Array<ListedPage>) => {
    const order = PROTOCOLS.toSorted(
      (a, b) =>
        Number(b.protocolVersion === target.protocolVersion) -
        Number(a.protocolVersion === target.protocolVersion),
    );
    const attempt = (index: number): Effect.Effect<Open, McpClientError.McpClientError> =>
      connectWith(target, order[index]!, pages).pipe(
        Effect.catchIf(
          (error) => index < order.length - 1 && speaksOlder(error),
          () => attempt(index + 1),
        ),
      );
    return attempt(0);
  };

  // Untraced: the call's own span covers it, and ends with Avalon's error, never the client's.
  const client = Effect.fnUntraced(function* (target: GatewayTarget) {
    const held = open.get(target.connectionId);
    if (held !== undefined) return held.client;
    return yield* withOpeningLock(
      target.connectionId,
      Effect.gen(function* () {
        const again = open.get(target.connectionId);
        if (again !== undefined) return again.client;
        const entry = yield* connect(target);
        open.set(target.connectionId, entry);
        return entry.client;
      }),
    );
  });

  // Behind an opening in flight for the same connection: a session that began with the old credential is dropped too.
  const invalidate = Effect.fn("AvalonMcpGateway.invalidate")(function* (connectionId: string) {
    const held = yield* withOpeningLock(
      connectionId,
      Effect.sync(() => {
        const entry = open.get(connectionId);
        open.delete(connectionId);
        return entry;
      }),
    );
    if (held !== undefined) yield* Scope.close(held.scope, Exit.void);
  });

  /** One retry with a fresh client when the session expired, if `again` allows it. */
  const withClient = <A>(
    target: GatewayTarget,
    use: (client: McpClient.McpClient) => Effect.Effect<A, McpClientError.McpClientError>,
    again: () => boolean = () => true,
  ) => {
    const once = client(target).pipe(Effect.flatMap(use));
    const host = new URL(target.url).host;
    return once.pipe(
      Effect.catchIf(
        (error) => stale(error) && again(),
        () => invalidate(target.connectionId).pipe(Effect.andThen(once)),
      ),
      Effect.tapError((error) =>
        stale(error) || error.reason._tag === "HttpError"
          ? invalidate(target.connectionId)
          : Effect.void,
      ),
      Effect.mapError((error) => gatewayError(error, host, target)),
    );
  };

  return AvalonMcpGateway.of({
    // Its own session each time: a server's instructions arrive only when a session starts.
    listTools: Effect.fn("AvalonMcpGateway.listTools")(function* (target) {
      const host = new URL(target.url).host;
      const pages: Array<ListedPage> = [];
      const listed = yield* Effect.acquireUseRelease(
        connect(target, pages),
        ({ client }) =>
          client.listTools().pipe(
            Effect.map((tools) => ({
              protocolVersion: client.protocolVersion,
              instructions: client.instructions,
              tools,
            })),
          ),
        ({ scope }) => Scope.close(scope, Exit.void),
      ).pipe(Effect.mapError((error) => gatewayError(error, host, target)));
      return { ...listed, tools: yield* asSent(listed.tools, pages, host) };
    }),
    callTool: Effect.fn("AvalonMcpGateway.callTool")(function* (target, tool, args, options) {
      const confirmed = options?.confirmed === true;
      const read = options?.read === true && !confirmed;
      const seen = { count: 0, sent: 0 };
      const run = (client: McpClient.McpClient) =>
        Effect.suspend(() => {
          seen.count = 0;
          seen.sent = 0;
          return client.callTool({ tool, arguments: args }, { timeout: CONNECTION_LIMITS.timeout });
        }).pipe(Effect.provideService(Answered, seen));
      const host = new URL(target.url).host;
      // No request handed on: it never left (`unsent`). A later request failing (a ping's
      // reply) speaks for itself alone, so the call may have run; a JSON-RPC error answering
      // the call's own id stays its answer.
      const reached = (error: AvalonGatewayError) => {
        if (seen.sent === 0)
          return new AvalonGatewayError({
            reason: error.reason,
            message: `${error.message} Nothing was sent.`,
            ...(error.status === undefined ? {} : { status: error.status }),
            ...(error.retryAfter === undefined ? {} : { retryAfter: error.retryAfter }),
            ...(error.said === undefined ? {} : { said: error.said }),
            neverLeft: true,
          });
        if (
          seen.count > 1 &&
          error.reason !== "timeout" &&
          error.reason !== "too_large" &&
          error.reason !== "protocol"
        )
          return new AvalonGatewayError({
            reason: "unreachable",
            message: `${host} broke off partway through the call.`,
          });
        return seen.count === 0 || error.neverLeft !== true
          ? error
          : new AvalonGatewayError({ reason: error.reason, message: error.message });
      };
      if (!confirmed)
        return yield* withClient(target, run, () => read || seen.sent === 0).pipe(
          Effect.mapError(reached),
        );
      // Its own fresh session, retried only while opening: any later error may follow the work.
      return yield* Effect.acquireUseRelease(
        connect(target).pipe(Effect.catchIf(stale, () => connect(target))),
        ({ client }) => run(client),
        ({ scope }) => Scope.close(scope, Exit.void),
      ).pipe(Effect.mapError((error) => reached(gatewayError(error, host, target))));
    }),
    invalidate,
  });
});

/** Needs the guarded client from `EgressGuard`; tests give it a fake server behind the guard. */
export const layer = Layer.effect(AvalonMcpGateway, make);
