import { denyReplayHttp } from "../replay/httpTransport.ts";
import { isSealed } from "../replay/sealed.ts";
import * as NodeDns from "node:dns";
import type * as NodeNet from "node:net";
import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import {
  isPrivateNetworkHost,
  isPublicFaviconHost,
  normalizeHostname,
} from "@t3tools/shared/hostClassification";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import type * as Scope from "effect/Scope";

export const INSIDE_REFUSAL =
  "Avalon Flow connects only to public internet addresses, not to this machine or its networks.";

const isLiteral = (host: string) => host.includes(":") || /^[\d.]+$/.test(host);

/**
 * Why the gateway won't send a request to this URL, or `undefined` when it may. `allowed` is the
 * one inside host an owner allowed for the connection asking (`isInsideHost`), lower-case.
 */
export const urlRefusal = (url: URL, allowed?: string): string | undefined => {
  if (url.protocol !== "https:") return "Avalon Flow connects only over https.";
  if (url.username !== "" || url.password !== "")
    return "A connection's address can't carry a name or password; use the key field.";
  const host = normalizeHostname(url.hostname);
  if (allowed !== undefined && host === allowed && isInsideHost(host)) return undefined;
  // A name is checked again on the address it resolves to; a literal never resolves.
  if (isLiteral(host) ? !isPublicFaviconHost(host) : !isPublicName(host)) return INSIDE_REFUSAL;
  return undefined;
};

// Cloud metadata services: never reached, whatever an owner allowed.
const NEVER_INSIDE = new Set([
  "169.254.169.254",
  "169.254.170.2",
  "169.254.170.23",
  "100.100.100.200",
  "fd00:ec2::254",
  "metadata",
  "metadata.google.internal",
  "metadata.goog",
  "instance-data",
  "instance-data.ec2.internal",
]);

/**
 * A host inside the owner's own network (private, loopback, link-local, tailnet) that an owner
 * may allow one connection to reach: never a metadata address, an unspecified or mapped literal.
 */
export const isInsideHost = (hostname: string) => {
  const host = normalizeHostname(hostname);
  if (NEVER_INSIDE.has(host)) return false;
  return isLiteral(host)
    ? isPrivateNetworkHost(host) && host !== "::" && !/^(0\.|::ffff:)/.test(host)
    : !isPublicName(host);
};

/** The host, lower-case, when being inside the owner's own network is all that refuses `url`. */
export const insideOnly = (url: URL) => {
  const host = normalizeHostname(url.hostname);
  return urlRefusal(url) === INSIDE_REFUSAL && isInsideHost(host) ? host : undefined;
};

const isPublicName = (host: string) =>
  host.includes(".") &&
  !["localhost", "local", "internal", "home.arpa", "ts.net"].some(
    (suffix) => host === suffix || host.endsWith(`.${suffix}`),
  );

/** Loopback, private, link-local, CGNAT and tailnet, ULA, multicast, unspecified: all refused. */
const addressRefused = (address: string) => !isPublicFaviconHost(address);

// oxlint-disable-next-line effecttsgo/extends-native-error -- Node's lookup callback takes an Error.
export class EgressRefused extends Error {
  override readonly name = "EgressRefused";
}

export type Resolve = (
  hostname: string,
  options: NodeDns.LookupAllOptions,
  callback: (error: NodeJS.ErrnoException | null, addresses: Array<NodeDns.LookupAddress>) => void,
) => void;

/**
 * A `lookup` for the sockets the gateway opens: it refuses a name when any address it resolves
 * to is not public, so the check holds on the address actually connected to, rebinding or not.
 * For `allowed` alone, an inside address (`isInsideHost`) passes too.
 */
export const guardedLookup =
  (resolve: Resolve, allowed?: string): NodeNet.LookupFunction =>
  (hostname, options, callback) => {
    const inside = allowed !== undefined && normalizeHostname(hostname) === allowed;
    resolve(hostname, { ...options, all: true }, (error, addresses) => {
      if (error !== null) return callback(error, "", 4);
      const refused = addresses.filter((entry) => addressRefused(entry.address));
      if (
        addresses.length === 0 ||
        refused.some((entry) => !inside || !isInsideHost(entry.address))
      )
        return callback(
          Object.assign(
            new EgressRefused(
              refused.every((entry) => isInsideHost(entry.address))
                ? INSIDE_REFUSAL
                : "Avalon Flow never connects to that address.",
            ),
            { code: "EKINEGRESS" },
          ),
          "",
          4,
        );
      if (options.all === true) return callback(null, addresses);
      const [first] = addresses;
      return callback(null, first!.address, first!.family);
    });
  };

const refuse = (request: HttpClientRequest.HttpClientRequest, description: string) =>
  new HttpClientError.HttpClientError({
    reason: new HttpClientError.TransportError({ request, description }),
  });

/** Every gateway request: a checked URL going in, and no redirect ever followed coming out. */
export const guard = (client: HttpClient.HttpClient, allowed?: string): HttpClient.HttpClient =>
  client.pipe(
    HttpClient.mapRequestEffect((request) => {
      const reason = URL.canParse(request.url)
        ? urlRefusal(new URL(request.url), allowed)
        : "Not a URL.";
      return reason === undefined ? Effect.succeed(request) : Effect.fail(refuse(request, reason));
    }),
    HttpClient.transformResponse(
      Effect.flatMap((response) =>
        response.status >= 300 && response.status < 400
          ? Effect.fail(
              refuse(
                response.request,
                `The server answered with a redirect (${response.status}); Avalon Flow doesn't follow them.`,
              ),
            )
          : Effect.succeed(response),
      ),
    ),
  );

/** Guards whichever client is beneath: Node HTTP in the server, a fake server in tests. */
export const guarded = Layer.effect(
  HttpClient.HttpClient,
  Effect.gen(function* () {
    return (yield* isSealed) ? denyReplayHttp : guard(yield* HttpClient.HttpClient);
  }),
);

export const EGRESS_CONNECT_TIMEOUT_CODE = "EKINCONNECTTIMEOUT";

const layerAgentWithConnectDeadline = (lookup: NodeNet.LookupFunction) =>
  Layer.effect(
    NodeHttpClient.HttpAgent,
    Effect.gen(function* () {
      const agent = yield* NodeHttpClient.makeAgent({ lookup, keepAlive: true });
      const runFork = Effect.runForkWith(yield* Effect.context<never>());
      const boundConnect = (pool: typeof agent.http, connected: "connect" | "secureConnect") => {
        const open = pool.createConnection.bind(pool);
        pool.createConnection = (options, callback) => {
          const socket = open(options, callback);
          if (socket == null) return socket;
          const deadline = runFork(
            Effect.sleep("10 seconds").pipe(
              Effect.andThen(
                Effect.sync(() => {
                  socket.destroy(
                    Object.assign(new Error("Connection timed out"), {
                      code: EGRESS_CONNECT_TIMEOUT_CODE,
                    }),
                  );
                }),
              ),
            ),
          );
          const clear = () => {
            deadline.interruptUnsafe();
            socket.off(connected, clear);
            socket.off("close", clear);
          };
          socket.once(connected, clear);
          socket.once("close", clear);
          return socket;
        };
      };
      boundConnect(agent.http, "connect");
      boundConnect(agent.https, "secureConnect");
      return agent;
    }),
  );

// The Node client follows no redirects and does not import undici into the single executable.
export const layerWithGuardedLookup = (resolve: Resolve, allowed?: string) =>
  HttpClient.layerMergedContext(
    NodeHttpClient.makeNodeHttp.pipe(
      Effect.map(
        HttpClient.transform((response, request) =>
          response.pipe(
            Effect.catchDefect((cause) =>
              Predicate.hasProperty(cause, "code") &&
              (cause.code === "ERR_INVALID_CHAR" || cause.code === "ERR_HTTP_INVALID_HEADER_VALUE")
                ? Effect.fail(
                    new HttpClientError.HttpClientError({
                      reason: new HttpClientError.TransportError({ request, cause }),
                    }),
                  )
                : Effect.die(cause),
            ),
          ),
        ),
      ),
    ),
  ).pipe(Layer.provide(layerAgentWithConnectDeadline(guardedLookup(resolve, allowed))));

/** The gateway's only way out. */
export const layer = guarded.pipe(Layer.provide(layerWithGuardedLookup(NodeDns.lookup)));

export type InsideClient = (
  host: string,
) => Effect.Effect<HttpClient.HttpClient, never, Scope.Scope>;

/**
 * The way out for one connection to the inside host its owner allowed: its own keep-alive pool,
 * closed with `scope`, since the shared pool keys sockets by host and would hand one on to any
 * caller asking for the same host without its lookup running again.
 */
export const insideClient =
  (resolve: Resolve): InsideClient =>
  (host) =>
    Effect.gen(function* () {
      if (yield* isSealed) return denyReplayHttp;
      const built = yield* Layer.build(layerWithGuardedLookup(resolve, host));
      return guard(Context.get(built, HttpClient.HttpClient), host);
    });

/** Tests put a fake server beneath it, as beneath `guarded`. */
export const InsideEgress = Context.Reference<InsideClient>(
  "t3/kin/connections/EgressGuard/InsideEgress",
  { defaultValue: () => insideClient(NodeDns.lookup) },
);
