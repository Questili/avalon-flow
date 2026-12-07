import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter } from "effect/http";

/** One route as the server's router received it: method and full path, prefix included. */
export interface RouteEntry {
  readonly method: string;
  readonly path: string;
}

const table: Array<RouteEntry> = [];

/** The start of the one log line that carries the table, as JSON after a space. */
export const ROUTE_TABLE_LOG = "HTTP route table";

/** Every route the running server added to its router, in the order it added them. */
export const routeTable = (): ReadonlyArray<RouteEntry> => table;

const joined = (prefix: string, path: string) => `${prefix.replace(/\/$/, "")}${path}`;

const recording = (router: HttpRouter.HttpRouter, prefix: string): HttpRouter.HttpRouter =>
  HttpRouter.HttpRouter.of({
    ...router,
    prefixed: (next) => recording(router.prefixed(next), joined(prefix, next)),
    // Generic in the handler's requirements, so not an Effect.fn.
    // @effect-diagnostics-next-line effectFnOpportunity:off
    add: (method, path, handler, options) =>
      Effect.suspend(() => {
        table.push({ method, path: joined(prefix, path) });
        return router.add(method, path, handler, options);
      }),
    // @effect-diagnostics-next-line effectFnOpportunity:off
    addAll: (routes) =>
      Effect.suspend(() => {
        for (const route of routes)
          table.push({ method: route.method, path: joined(prefix, route.path) });
        return router.addAll(routes);
      }),
  });

/**
 * The server's routes, recorded as they reach its router and logged once it has them all, so a
 * test can hold every route, however it was added, to the credential reviewed for it.
 */
export const recordRoutes = <A, E, R>(routes: Layer.Layer<A, E, R>) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const router = yield* HttpRouter.HttpRouter;
      return routes.pipe(
        Layer.provide(Layer.succeed(HttpRouter.HttpRouter, recording(router, ""))),
      );
    }),
  ).pipe(
    Layer.tap(() =>
      Effect.logInfo(
        `${ROUTE_TABLE_LOG} ${JSON.stringify(table.map(({ method, path }) => `${method} ${path}`))}`,
      ),
    ),
  );
