import type { KinOutboxStorage } from "@t3tools/client-runtime/kin/kinOutbox";
import { createKinOutboxDelivery } from "@t3tools/client-runtime/kin/kinOutboxDelivery";
import { createKinLocalPreviews } from "@t3tools/client-runtime/kin/kinAttachments";

import { connectionAtomRuntime } from "../connection/runtime";
import { randomUUID } from "../lib/utils";
import { getDocumentActivity } from "../lib/documentActivity";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentPresentations } from "../state/presentation";
import { kinClient } from "./kinClient";

const OUTBOX_KEY = "t3code:kin:outbox";

// Unsent messages survive a reload; the host dedupes a resend by `clientMessageId`.
const localStorageOutbox: KinOutboxStorage = {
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
  // one without it the outbox can't know another tab's tries and never offers Delete after a try.
  shared: true,
  ...(typeof navigator !== "undefined" && navigator.locks !== undefined
    ? { exclusive: (run) => navigator.locks.request(OUTBOX_KEY, run) }
    : {}),
};

/** Blob copies of the images this tab sent, until their posted message's own copies load. */
export const kinLocalPreviews = createKinLocalPreviews((url) => URL.revokeObjectURL(url));

const delivery = createKinOutboxDelivery({
  runtime: connectionAtomRuntime,
  registry: appAtomRegistry,
  kinClient,
  presentationsAtom: environmentPresentations.presentationsAtom,
  storage: localStorageOutbox,
  makeId: randomUUID,
  isForeground: () => getDocumentActivity().visible,
});
export const { kinOutbox } = delivery;
const { retry } = delivery;

/** Delivers waiting sends for every connected environment, retrying with backoff. */
export const deliverKinOutbox = (): Promise<void> => retry.run();

let started = false;

/** Loads the saved outbox and sends it whenever a host comes back or the tab returns. Idempotent. */
export function startKinOutbox(): void {
  if (started) return;
  started = true;
  delivery.followSessions();
  // Lazy: session ends reach this outbox.
  void import("./kinSessionEnd").then((ends) => ends.startKinSessionEnds());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void retry.resume();
    else retry.pause();
  });
}
