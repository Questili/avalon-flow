import { ProviderDriverKind, type ProviderInstallState } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import {
  AntigravityInstallation,
  AntigravityInstallationError,
} from "../../provider/AntigravityInstallation.ts";
import { CodexInstallation, CodexInstallationError } from "../../provider/CodexInstallation.ts";
import { isSealed } from "./sealed.ts";

const message = "Provider installation is off in a sealed copy.";
const idle = (driver: string) => {
  const state: ProviderInstallState = {
    driver: ProviderDriverKind.make(driver),
    operationId: null,
    phase: "idle",
    downloadedBytes: 0,
    totalBytes: null,
    version: null,
    installedVersion: null,
    canRemove: false,
    message,
  };
  return {
    managedDirectory: "",
    compatibility: () => Effect.undefined,
    state: Effect.succeed(state),
    changes: Stream.make(state),
    checkForUpdate: Effect.void,
  };
};

const noCodex = Effect.fail(new CodexInstallationError({ operation: "sealed", detail: message }));
const noAntigravity = Effect.fail(
  new AntigravityInstallationError({ operation: "sealed", detail: message }),
);

const sealedInstallers = Layer.merge(
  Layer.succeed(CodexInstallation, {
    ...idle("codex"),
    resolve: Effect.fn("CodexInstallation.resolve")(() => noCodex),
    acquire: Effect.fn("CodexInstallation.acquire")(() => noCodex),
    start: noCodex,
    cancel: Effect.fn("CodexInstallation.cancel")(() => noCodex),
    remove: Effect.fn("CodexInstallation.remove")(() => noCodex),
  }),
  Layer.succeed(AntigravityInstallation, {
    ...idle("antigravity"),
    resolve: Effect.fn("AntigravityInstallation.resolve")(() => noAntigravity),
    acquire: Effect.fn("AntigravityInstallation.acquire")(() => noAntigravity),
    start: noAntigravity,
    cancel: Effect.fn("AntigravityInstallation.cancel")(() => noAntigravity),
    remove: Effect.fn("AntigravityInstallation.remove")(() => noAntigravity),
    invalidateUpdateCheck: Effect.void,
  }),
);

export const offlineWhenSealed = <E, R>(
  live: Layer.Layer<CodexInstallation | AntigravityInstallation, E, R>,
) => Layer.unwrap(Effect.map(isSealed, (sealed) => (sealed ? sealedInstallers : live)));
