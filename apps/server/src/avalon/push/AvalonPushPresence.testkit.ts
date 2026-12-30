import { AuthStandardClientScopes } from "@t3tools/contracts/auth";
import type { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { AvalonPushCaller } from "./AvalonPushDevices.ts";
import { AvalonPushPresence, makeWith } from "./AvalonPushPresence.ts";

/** Presence that lets every caller watch every chat, for tests about suppression timing. */
export const layerTrusting = Layer.effect(
  AvalonPushPresence,
  makeWith(() => Effect.void),
);

export const watcher = (sessionId: AuthSessionId): AvalonPushCaller => ({
  session: {
    sessionId,
    subject: "phone",
    method: "browser-session-cookie",
    scopes: AuthStandardClientScopes,
  },
  people: [],
});
