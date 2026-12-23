import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { runAvalonMigrations } from "./AvalonMigrations.ts";
import * as AvalonRetention from "./AvalonRetention.ts";

export const layer = Layer.effectDiscard(
  runAvalonMigrations().pipe(Effect.andThen(AvalonRetention.schedule)),
);
