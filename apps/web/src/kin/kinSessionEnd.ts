import {
  kinSessionEndProblems,
  kinSessionEnds,
  kinSessionStoreAdapters,
  type KinSessionAdapter,
  type SessionEndReason,
} from "@t3tools/client-runtime/kin/kinSessionEnd";
import { EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { clearKinDraftsEnvironment } from "./kinDraft";
import { kinLocalPreviews, kinOutbox } from "./kinOutbox";
import { kinPrimaryAccessEndedAtom } from "./kinPrimaryAccessEnded";
import { kinWaiting } from "./kinWaiting";

/** Who each host last said this browser's session is, so a change of person is noticed. */
const PEOPLE_KEY = "t3code:kin:outbox:people";
const People = Schema.fromJsonString(Schema.Record(EnvironmentId, Schema.NullOr(Schema.String)));
const decodePeople = Schema.decodeUnknownOption(People);
const encodePeople = Schema.encodeSync(People);

const previewsAndDrafts: KinSessionAdapter = {
  // Blob copies of sent images and the composer's unsent words are this person's alone.
  name: "previews and drafts",
  evict: ({ orgId, reason, successor }) => {
    if (reason === "session_lapsed" || successor !== undefined) return;
    kinLocalPreviews.clear();
    clearKinDraftsEnvironment(orgId);
  },
};
for (const adapter of [
  ...kinSessionStoreAdapters({ outbox: kinOutbox, waiting: kinWaiting }),
  previewsAndDrafts,
]) {
  kinSessionEnds.register(adapter);
}

/** Ends what this browser holds of a host's session, in one pass (`kinSessionEnds`). */
export async function endKinSession(
  environmentId: EnvironmentId,
  reason: SessionEndReason,
  successor?: string | null,
): Promise<void> {
  const report = await kinSessionEnds.end(environmentId, reason, successor);
  const problems = kinSessionEndProblems(report);
  if (problems.length > 0) console.warn("[kin] session end left some steps unfinished", problems);
}

/**
 * The host said who this session is. A different person than this browser last noted ends the
 * previous one's session here: their unsent and waiting messages and open feeds go.
 */
export async function syncKinOutboxIdentity(
  environmentId: EnvironmentId,
  identity: string | null,
): Promise<void> {
  let people: Record<EnvironmentId, string | null> = {};
  try {
    people = Option.getOrElse(
      decodePeople(window.localStorage.getItem(PEOPLE_KEY) ?? "{}"),
      () => ({}),
    );
  } catch {}
  const previous = people[environmentId];
  if (previous !== identity) {
    try {
      window.localStorage.setItem(
        PEOPLE_KEY,
        encodePeople({ ...people, [environmentId]: identity }),
      );
    } catch {}
  }
  // A browser that never noted a person here held only that session's messages.
  if (previous !== undefined && previous !== identity) {
    return endKinSession(environmentId, "sign_out", identity);
  }
  await Promise.all([
    kinWaiting.keepPerson(environmentId, identity),
    kinOutbox.syncIdentity(environmentId, identity, false),
  ]);
}

let started = false;

/** Ends the host's session here once it says this browser's access ended. Idempotent. */
export function startKinSessionEnds(): void {
  if (started) return;
  started = true;
  appAtomRegistry.subscribe(
    kinPrimaryAccessEndedAtom,
    (environmentId) => {
      if (environmentId !== null) void endKinSession(environmentId, "removed");
    },
    { immediate: true },
  );
}
