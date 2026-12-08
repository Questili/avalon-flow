import { ProviderDriverKind, type ProviderInstallState } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import {
  AntigravityInstallation,
  AntigravityInstallationError,
} from "../../provider/AntigravityInstallation.ts";
import { CodexInstallation, CodexInstallationError } from "../../provider/CodexInstallation.ts";
import { AntigravityDriver } from "../../provider/Drivers/AntigravityDriver.ts";
import { CodexDriver } from "../../provider/Drivers/CodexDriver.ts";
import {
  VendorCliInstallation,
  VendorCliInstallationError,
} from "../../provider/VendorCliInstallation.ts";
import { isSealed } from "./sealed.ts";

const message = "Provider installation is off in a sealed copy.";
const idle = (driver: ProviderDriverKind) => {
  const state: ProviderInstallState = {
    driver,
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

const sealedInstallers = Layer.mergeAll(
  Layer.succeed(CodexInstallation, {
    ...idle(CodexDriver.driverKind),
    resolve: Effect.fn("CodexInstallation.resolve")(() => noCodex),
    acquire: Effect.fn("CodexInstallation.acquire")(() => noCodex),
    start: noCodex,
    cancel: Effect.fn("CodexInstallation.cancel")(() => noCodex),
    remove: Effect.fn("CodexInstallation.remove")(() => noCodex),
  }),
  Layer.succeed(AntigravityInstallation, {
    ...idle(AntigravityDriver.driverKind),
    resolve: Effect.fn("AntigravityInstallation.resolve")(() => noAntigravity),
    acquire: Effect.fn("AntigravityInstallation.acquire")(() => noAntigravity),
    start: noAntigravity,
    cancel: Effect.fn("AntigravityInstallation.cancel")(() => noAntigravity),
    remove: Effect.fn("AntigravityInstallation.remove")(() => noAntigravity),
    supported: true,
    resolveCompatiblePath: Effect.fn("AntigravityInstallation.resolveCompatiblePath")(() =>
      Effect.succeed(null),
    ),
    latestVersion: Effect.succeed(null),
    latestVersionChanges: Stream.make(null),
    fetchChannelVersion: Effect.succeed(null),
    invalidateUpdateCheck: Effect.void,
  }),
  Layer.succeed(VendorCliInstallation, {
    start: Effect.fn("VendorCliInstallation.start")((input) =>
      Effect.fail(
        new VendorCliInstallationError({
          driver: input.driver,
          operation: "sealed",
          detail: message,
        }),
      ),
    ),
    cancel: Effect.fn("VendorCliInstallation.cancel")((driver) =>
      Effect.fail(new VendorCliInstallationError({ driver, operation: "sealed", detail: message })),
    ),
    state: Effect.fn("VendorCliInstallation.state")(
      (driver) => idle(ProviderDriverKind.make(driver)).state,
    ),
    changes: (driver) => idle(ProviderDriverKind.make(driver)).changes,
  }),
);

export const offlineInstallers = <E, R>(
  live: Layer.Layer<CodexInstallation | AntigravityInstallation | VendorCliInstallation, E, R>,
) => Layer.unwrap(Effect.map(isSealed, (sealed) => (sealed ? sealedInstallers : live)));
