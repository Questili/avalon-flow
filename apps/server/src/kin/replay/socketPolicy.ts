import {
  AuthKinChatScope,
  sessionGrantsScope,
  type AuthEnvironmentScope,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as RpcAuthorization from "../../auth/RpcAuthorization.ts";
import * as NpmRelease from "../../cloud/npmRelease.ts";
import { isSealed } from "./sealed.ts";

export const releaseLayer = Layer.unwrap(
  Effect.map(isSealed, (sealed) =>
    sealed
      ? Layer.succeed(NpmRelease.NpmRelease, {
          get: Effect.fn("ReplayReleases.get")(() => Effect.succeed(null)),
        })
      : NpmRelease.layer,
  ),
);

export const rpcScopes = (scopes: ReadonlyArray<AuthEnvironmentScope>) =>
  Effect.map(isSealed, (sealed) =>
    !sealed
      ? scopes
      : sessionGrantsScope({ authenticated: true, permissions: scopes }, AuthKinChatScope)
        ? [AuthKinChatScope]
        : [],
  );

export const layer = (
  scopes: ReadonlyArray<AuthEnvironmentScope>,
  onAuthorized: Parameters<typeof RpcAuthorization.layer>[1],
) =>
  Layer.unwrap(
    Effect.map(rpcScopes(scopes), (effective) => RpcAuthorization.layer(effective, onAuthorized)),
  );
