import { createAvalonWaitingWatcher } from "@t3tools/client-runtime/avalon/avalonWaitingWatcher";
import { AvalonChatId } from "@t3tools/contracts/avalonChat";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import { AppState } from "react-native";

import { appAtomRegistry } from "../../../state/atom-registry";
import { environmentPresentations } from "../../../state/presentation";
import { avalonClient } from "./avalonClient";
import { deliverAvalonOutbox, avalonOutbox } from "./avalonOutboxDelivery";
import { avalonWaiting } from "./avalonWaiting";

const connectedAtom = Atom.family((environmentId: string) =>
  Atom.make(
    (get) =>
      get(environmentPresentations.presentationsAtom).get(EnvironmentId.make(environmentId))
        ?.connection.phase === "connected",
  ),
);

/** Sends what waits once its run ends, wherever the app is; it watches the Chats list it holds. */
export const avalonWaitingWatcher = createAvalonWaitingWatcher({
  store: avalonWaiting,
  registry: appAtomRegistry,
  inbox: (environmentId) =>
    avalonClient.inbox({ environmentId: EnvironmentId.make(environmentId), input: {} }),
  connected: connectedAtom,
  send: async (key, body, replyTo) => {
    const queued = await avalonOutbox.enqueue({
      environmentId: EnvironmentId.make(key.environmentId),
      chatId: AvalonChatId.make(key.chatId),
      body,
      ...(replyTo === undefined ? {} : { replyTo }),
    });
    if (queued._tag === "queued") void deliverAvalonOutbox();
    return queued._tag;
  },
});

/** Starts the watcher; nothing sends while the app is in the background. */
export function startAvalonWaiting(): () => void {
  const stop = avalonWaitingWatcher.start();
  if (AppState.currentState !== "active") avalonWaitingWatcher.pause();
  const appState = AppState.addEventListener("change", (state) => {
    if (state === "active") avalonWaitingWatcher.resume();
    else avalonWaitingWatcher.pause();
  });
  return () => {
    appState.remove();
    stop();
  };
}
