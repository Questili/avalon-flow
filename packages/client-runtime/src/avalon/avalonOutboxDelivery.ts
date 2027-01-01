import { AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import type { EnvironmentPresentation } from "../connection/presentation.ts";
import type * as EnvironmentRegistry from "../connection/registry.ts";
import { environmentSessionGenerationAtom } from "../state/runtime.ts";
import type { AvalonClient } from "./avalonClient.ts";
import { avalonDocRefInput } from "./avalonDocs.ts";
import {
  classifyAvalonSendFailure,
  createAvalonOutbox,
  avalonOutboxIdentity,
  type AvalonOutboxStorage,
} from "./avalonOutbox.ts";
import { createAvalonOutboxRetry } from "./avalonOutboxRetry.ts";
import { runAvalonCommand } from "./avalonRunCommand.ts";

/** Held chat messages and their delivery for web and phone; each app wakes and pauses `retry`. */
export function createAvalonOutboxDelivery<R, ER>(platform: {
  readonly runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>;
  readonly registry: AtomRegistry.AtomRegistry;
  readonly avalonClient: Pick<AvalonClient, "send" | "orgs">;
  readonly presentationsAtom: Atom.Atom<ReadonlyMap<EnvironmentId, EnvironmentPresentation>>;
  readonly storage: AvalonOutboxStorage;
  readonly makeId: () => string;
  readonly isForeground: () => boolean;
}) {
  const { registry, avalonClient, presentationsAtom } = platform;
  const identityFor = (get: AtomRegistry.AtomRegistry["get"], environmentId: EnvironmentId) =>
    avalonOutboxIdentity(
      AsyncResult.getOrElse(get(avalonClient.orgs({ environmentId, input: {} })), () => null),
    );

  const avalonOutbox = createAvalonOutbox({
    registry,
    storage: platform.storage,
    makeId: platform.makeId,
    identity: (environmentId, get) =>
      identityFor(get ?? ((atom) => registry.get(atom)), environmentId),
    send: async (record) => {
      const result = await runAvalonCommand(registry, avalonClient.send, {
        environmentId: record.environmentId,
        input: {
          chatId: record.chatId,
          clientMessageId: record.clientMessageId,
          body: record.body,
          ...(record.attachments === undefined ? {} : { attachments: record.attachments }),
          ...(record.refs === undefined ? {} : { refs: record.refs.map(avalonDocRefInput) }),
          ...(record.replyTo === undefined ? {} : { replyTo: record.replyTo }),
          // The session may have become someone else's since the directory last answered.
          ...(record.author == null ? {} : { writtenAs: AvalonPersonId.make(record.author) }),
        },
      });
      return result._tag === "Success"
        ? { _tag: "sent", message: result.value }
        : classifyAvalonSendFailure(Cause.squash(result.cause));
    },
  });

  const connectedEnvironments = Atom.make((get) => {
    const connected = new Set<EnvironmentId>();
    for (const [environmentId, presentation] of get(presentationsAtom)) {
      if (presentation.connection.phase === "connected") connected.add(environmentId);
    }
    return connected;
  });

  // One key per connected environment and session (a reconnect is new even if the presentation
  // stayed connected). While nothing waits the last key stays, so a send in flight is not new.
  const connectedSessionsAtom = Atom.make((get) => {
    const sessions = new Map<string, string>();
    const previous = Option.getOrUndefined(get.self<typeof sessions>());
    for (const environmentId of get(connectedEnvironments)) {
      const generation = get(environmentSessionGenerationAtom(platform.runtime, environmentId));
      const session = `${environmentId}\u0000${generation}\u0000`;
      const key = get(avalonOutbox.waitingAtom(environmentId))
        ? `${session}${JSON.stringify(identityFor(get, environmentId) ?? "")}`
        : (previous?.get(session) ?? `${session}""`);
      sessions.set(session, key);
    }
    return sessions;
  }).pipe(Atom.withLabel("avalon:outbox:sessions"));

  const retry = createAvalonOutboxRetry({
    isForeground: platform.isForeground,
    deliver: (fresh) =>
      avalonOutbox.deliverConnected(() => registry.get(connectedEnvironments), fresh),
  });

  return {
    avalonOutbox,
    retry,
    /** Sends what waits whenever a host's session comes or changes; returns the unsubscribe. */
    followSessions: () =>
      registry.subscribe(
        connectedSessionsAtom,
        (sessions) => void retry.sessionsChanged(new Set(sessions.values())),
        { immediate: true },
      ),
  };
}
