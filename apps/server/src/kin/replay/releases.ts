import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as NpmRelease from "../../cloud/npmRelease.ts";
import { isSealed } from "./sealed.ts";

export const layer = Layer.unwrap(
  Effect.map(isSealed, (sealed) =>
    sealed
      ? Layer.succeed(NpmRelease.NpmRelease, {
          get: Effect.fn("ReplayReleases.get")(() => Effect.succeed(null)),
        })
      : NpmRelease.layer,
  ),
);
