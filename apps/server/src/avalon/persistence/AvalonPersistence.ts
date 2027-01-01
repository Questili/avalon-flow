import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as WentBack from "../wentBack/takeIn.ts";
import { runAvalonMigrations } from "./AvalonMigrations.ts";
import * as AvalonRetention from "./AvalonRetention.ts";

export const layer = Layer.effectDiscard(
  runAvalonMigrations().pipe(
    // Before any service reads what an earlier copy holds.
    Effect.andThen(WentBack.takeIn()),
    Effect.andThen(AvalonRetention.schedule),
  ),
);
