import {
  avalonSessionEndProblems,
  avalonSessionEnds,
  avalonSessionStoreAdapters,
  type AvalonSessionAdapter,
  type SessionEndReason,
} from "@t3tools/client-runtime/avalon/avalonSessionEnd";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { clearAvalonDraftsEnvironment } from "./avalonDraft";
import { forgetAvalonListBehindModal } from "./avalonListSwitch";
import { avalonLocalPreviews, avalonOutbox } from "./avalonOutbox";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import {
  avalonEndedEnvironmentsAtom,
  avalonPrimaryPersonChangedAtom,
} from "./avalonPrimaryAccessEnded";
import { avalonWaiting } from "./avalonWaiting";

/** Who each host last said this browser's session is, so a change of person is noticed. */
const PEOPLE_KEY = "t3code:avalon:outbox:people";
const People = Schema.fromJsonString(Schema.Record(EnvironmentId, Schema.NullOr(Schema.String)));
const decodePeople = Schema.decodeUnknownOption(People);
const encodePeople = Schema.encodeSync(People);

/** What is not kept per person, so it must go before the next person's page opens. */
export function forgetAvalonUnsent(environmentId: EnvironmentId) {
  avalonLocalPreviews.clear();
  clearAvalonDraftsEnvironment(environmentId);
}

const previewsAndDrafts: AvalonSessionAdapter = {
  // Blob copies of sent images and the composer's unsent words are not kept per person: an
  // identity switch takes them too.
  name: "previews and drafts",
  evict: ({ orgId, reason }) => {
    if (reason !== "session_lapsed") forgetAvalonUnsent(orgId);
  },
};
const browserNotes: AvalonSessionAdapter = {
  // Who this browser was on the host and which list sat behind Settings go with a signed-out
  // session; an identity switch notes the next person itself once its sweep is done.
  name: "browser notes",
  evict: ({ orgId, reason, successor }) => {
    if (reason === "session_lapsed" || successor !== undefined) return;
    forgetAvalonListBehindModal();
    forgetPerson(orgId);
  },
};
for (const adapter of [
  ...avalonSessionStoreAdapters({ outbox: avalonOutbox, waiting: avalonWaiting }),
  previewsAndDrafts,
  browserNotes,
]) {
  avalonSessionEnds.register(adapter);
}

/**
 * Ends what this browser holds of a host's session, in one pass (`avalonSessionEnds`). True when the
 * outbox went, so whatever notices the next person may move on.
 */
export async function endAvalonSession(
  environmentId: EnvironmentId,
  reason: SessionEndReason,
  successor?: string | null,
): Promise<boolean> {
  const report = await avalonSessionEnds.end(environmentId, reason, successor);
  const problems = avalonSessionEndProblems(report);
  if (problems.length > 0)
    console.warn("[avalon] session end left some steps unfinished", problems);
  return !problems.includes("outbox");
}

const readPeople = (): Record<EnvironmentId, string | null> => {
  try {
    return Option.getOrElse(
      decodePeople(window.localStorage.getItem(PEOPLE_KEY) ?? "{}"),
      () => ({}),
    );
  } catch {
    return {};
  }
};

/** Who this tab showed each host as: another tab may already have noted the next person. */
const shownHere = new Map<EnvironmentId, string | null>();

function forgetPerson(environmentId: EnvironmentId) {
  shownHere.delete(environmentId);
  const { [environmentId]: _gone, ...rest } = readPeople();
  try {
    window.localStorage.setItem(PEOPLE_KEY, encodePeople(rest));
  } catch {}
}

const notePerson = (environmentId: EnvironmentId, identity: string | null) => {
  shownHere.set(environmentId, identity);
  try {
    window.localStorage.setItem(
      PEOPLE_KEY,
      encodePeople({ ...readPeople(), [environmentId]: identity }),
    );
  } catch {}
};

const switching = new Map<
  EnvironmentId,
  { readonly identity: string | null; readonly done: Promise<void> }
>();

/**
 * The host said who this session is. A different person than this browser last noted ends the
 * previous one's session here: their unsent and waiting messages and open feeds go. The new
 * person is noted only once the previous one's outbox is gone, so a failed sweep runs again.
 */
export async function syncAvalonOutboxIdentity(
  environmentId: EnvironmentId,
  identity: string | null,
): Promise<void> {
  const previous = shownHere.has(environmentId)
    ? shownHere.get(environmentId)
    : readPeople()[environmentId];
  // A browser that never noted a person here held only that session's messages.
  if (previous !== undefined && previous !== identity) {
    // Every orgs read lands here; one switch's sweep is enough, or each would end the new session.
    const held = switching.get(environmentId);
    if (held?.identity === identity) return held.done;
    // This page already showed the last person: it opens again as the next one.
    if (
      shownHere.get(environmentId) != null &&
      identity !== null &&
      appAtomRegistry.get(primaryEnvironmentIdAtom) === environmentId
    )
      appAtomRegistry.set(avalonPrimaryPersonChangedAtom, true);
    const done: Promise<void> = endAvalonSession(environmentId, "sign_out", identity)
      .then((swept) => {
        if (swept) notePerson(environmentId, identity);
      })
      .finally(() => {
        if (switching.get(environmentId)?.done === done) switching.delete(environmentId);
      });
    switching.set(environmentId, { identity, done });
    return done;
  }
  if (previous === undefined) notePerson(environmentId, identity);
  else shownHere.set(environmentId, identity);
  await Promise.all([
    avalonWaiting.keepPerson(environmentId, identity),
    avalonOutbox.syncIdentity(environmentId, identity, false),
  ]);
}

let started = false;

/** Ends the host's session here once it says this browser's access ended. Idempotent. */
export function startAvalonSessionEnds(): void {
  if (started) return;
  started = true;
  let previous = new Set<EnvironmentId>();
  appAtomRegistry.subscribe(
    avalonEndedEnvironmentsAtom,
    (ended) => {
      const before = previous;
      previous = ended;
      for (const environmentId of ended)
        if (!before.has(environmentId)) void endAvalonSession(environmentId, "removed");
    },
    { immediate: true },
  );
}
