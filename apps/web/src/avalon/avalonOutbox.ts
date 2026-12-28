import type { AvalonOutboxStorage } from "@t3tools/client-runtime/avalon/avalonOutbox";
import { createAvalonOutboxDelivery } from "@t3tools/client-runtime/avalon/avalonOutboxDelivery";
import { createAvalonLocalPreviews } from "@t3tools/client-runtime/avalon/avalonAttachments";

import { connectionAtomRuntime } from "../connection/runtime";
import { randomUUID } from "../lib/utils";
import { getDocumentActivity } from "../lib/documentActivity";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentPresentations } from "../state/presentation";
import { avalonClient } from "./avalonClient";

const OUTBOX_KEY = "t3code:avalon:outbox";

// Unsent messages survive a reload; the host dedupes a resend by `clientMessageId`.
const localStorageOutbox: AvalonOutboxStorage = {
  load: async () => {
    try {
      return window.localStorage.getItem(OUTBOX_KEY);
    } catch {
      return null;
    }
  },
  save: async (payload) => {
    window.localStorage.setItem(OUTBOX_KEY, payload);
  },
  // Every tab of this browser reads and writes the same file. Web Locks needs a secure page; on
  // plain HTTP no tab can rule out another sending now, so Edit goes and Delete warns first.
  shared: true,
  ...(typeof navigator !== "undefined" && navigator.locks !== undefined
    ? { exclusive: (run) => navigator.locks.request(OUTBOX_KEY, run) }
    : {}),
};

/** Blob copies of the images this tab sent, until their posted message's own copies load. */
export const avalonLocalPreviews = createAvalonLocalPreviews((url) => URL.revokeObjectURL(url));

const delivery = createAvalonOutboxDelivery({
  runtime: connectionAtomRuntime,
  registry: appAtomRegistry,
  avalonClient,
  presentationsAtom: environmentPresentations.presentationsAtom,
  storage: localStorageOutbox,
  makeId: randomUUID,
  isForeground: () => getDocumentActivity().visible,
});
export const { avalonOutbox } = delivery;
const { retry } = delivery;

/** Delivers waiting sends for every connected environment, retrying with backoff. */
export const deliverAvalonOutbox = (): Promise<void> => retry.run();

let started = false;

/** Loads the saved outbox and sends it whenever a host comes back or the tab returns. Idempotent. */
export function startAvalonOutbox(): void {
  if (started) return;
  started = true;
  delivery.followSessions();
  // Lazy: session ends reach this outbox.
  void import("./avalonSessionEnd").then((ends) => ends.startAvalonSessionEnds());
  // Fires only for another tab's writes.
  window.addEventListener("storage", (event) => {
    if (event.key === OUTBOX_KEY) void avalonOutbox.refresh();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void retry.resume();
    else retry.pause();
  });
}
