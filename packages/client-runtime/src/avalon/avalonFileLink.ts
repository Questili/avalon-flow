import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import type * as HttpClient from "effect/http/HttpClient";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import type { PreparedConnection } from "../connection/model.ts";
import { resolveAssetUrl } from "../state/assets.ts";
import { mintMediaTicket } from "../state/deviceHubAccess.ts";

/**
 * The address a Files download opens on one app's connection. A link or a plain download can't
 * carry a bearer or DPoP header, so a token connection adds a minutes-long media ticket.
 */
export function createAvalonFileLinkReader<R, E>(input: {
  readonly runtime: Atom.AtomRuntime<HttpClient.HttpClient | R, E>;
  readonly registry: AtomRegistry.AtomRegistry;
  readonly preparedConnectionAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<Option.Option<PreparedConnection>>;
}) {
  const linkAtom = Atom.family((environmentId: EnvironmentId) =>
    input.runtime
      .atom((get) => {
        const prepared = Option.getOrNull(get(input.preparedConnectionAtom(environmentId)));
        if (prepared === null) return Effect.never;
        return Effect.gen(function* () {
          const ticket =
            prepared.httpAuthorization === null
              ? null
              : Redacted.value((yield* mintMediaTicket(prepared)).ticket);
          return { httpBaseUrl: prepared.httpBaseUrl, ticket };
        });
      })
      .pipe(Atom.withLabel(`avalon-files-link:${environmentId}`)),
  );

  /** Null when the connection or a ticket can't be had in time. */
  return (environmentId: EnvironmentId, path: string): Promise<string | null> => {
    const atom = linkAtom(environmentId);
    input.registry.refresh(atom);
    return Effect.runPromise(
      AtomRegistry.getResult(input.registry, atom, { suspendOnWaiting: true }).pipe(
        Effect.map((link) => {
          const url = resolveAssetUrl(link.httpBaseUrl, path);
          if (url === null || link.ticket === null) return url;
          const withTicket = new URL(url);
          withTicket.searchParams.set("wsTicket", link.ticket);
          return withTicket.toString();
        }),
        Effect.timeout("10 seconds"),
        Effect.orElseSucceed(() => null),
      ),
    );
  };
}
