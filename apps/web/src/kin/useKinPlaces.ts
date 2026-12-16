import { useAtomValue } from "@effect/atom-react";
import { createKinWorkFollowedRead } from "@t3tools/client-runtime/kin/kinWorkList";
import {
  kinWorkChangeEpoch,
  kinWorkChangeSeq,
  type KinWorkChange,
} from "@t3tools/client-runtime/kin/kinWorkStream";
import type { KinPersonId, KinRecord } from "@t3tools/contracts";
import * as Option from "effect/Option";
import type * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { useEffect, useState } from "react";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { kinClient } from "./kinClient";
import { useNowMinuteMs } from "./useKinClock";
import { kinPlacesAtom } from "./kinPlacesAtom";
import { useKinOwnerLevel, useKinPlaceReach } from "./useKinOwnerLevel";
import { kinWorkLiveAtom, type KinWorkTarget } from "./useKinWork";
import { runKinCommand } from "@t3tools/client-runtime/kin/kinRunCommand";
import type { KinReadState } from "@t3tools/client-runtime/kin/kinAnswers";
import { kinWorkReadState } from "@t3tools/client-runtime/kin/kinWorkForms";

/** The destinations this person has, and whether the host has said which places they reach. */
export function useKinDestinations(target: KinWorkTarget) {
  const { destinations } = useAtomValue(kinPlacesAtom(target));
  const ownerLevel = useKinOwnerLevel(target.environmentId);
  const reaches = useKinPlaceReach(target.environmentId);
  return { destinations, known: ownerLevel || reaches !== null };
}

const localDayEnd = (nowMs: number) => {
  const now = new Date(nowMs);
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - 1;
};

/**
 * Your own open tasks due by the end of today, late ones included, kept current by Work's stream
 * and read again when it can't say. `records` is null until the first answer; a first read that
 * fails is `failed` with a Try again that reads it again.
 */
export function useKinMyDueTasks(
  { environmentId, orgId }: KinWorkTarget,
  me: KinPersonId | null,
  change: KinWorkChange | null,
): {
  readonly records: ReadonlyArray<KinRecord> | null;
  readonly state: KinReadState;
  readonly retry: () => void;
} {
  const seq = change === null ? null : kinWorkChangeSeq(change);
  const epoch = change === null ? null : kinWorkChangeEpoch(change);
  const dayEnd = localDayEnd(useNowMinuteMs());
  const [held, setHeld] = useState<{
    readonly me: string | undefined;
    readonly records: ReadonlyArray<KinRecord>;
    readonly failed: Cause.Cause<unknown> | null;
  } | null>(null);
  // Like the task list, it lives as long as the screen, which a new company or host remounts.
  const [follower] = useState(() =>
    createKinWorkFollowedRead({
      read: (input) => runKinCommand(appAtomRegistry, kinClient.workList, { environmentId, input }),
      rows: () =>
        appAtomRegistry
          .get(kinWorkLiveAtom({ environmentId, orgId }))
          .pipe(AsyncResult.value, Option.getOrNull)?.rows ?? null,
      onChange: (records, input, failed) =>
        setHeld({
          me: input.owner?._tag === "person" ? input.owner.personId : undefined,
          records,
          failed,
        }),
    }),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows your due tasks on the host: applies what Work's stream sent, reads when it can't, and again when the day turns
  useEffect(() => {
    if (me === null || seq === null) return;
    follower.update(
      {
        orgId,
        owner: { _tag: "person", personId: me },
        open: true,
        dueBy: new Date(dayEnd).toISOString(),
        limit: 20,
      },
      epoch,
    );
  }, [follower, orgId, me, dayEnd, seq, epoch]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- abandons a read in flight when the page leaves
  useEffect(() => follower.dispose, [follower]);
  const retry = () => {
    setHeld(null);
    follower.retry();
  };
  if (me === null) return { records: [], state: { _tag: "ready" }, retry };
  // Rows read for someone else, or another company, are not yours.
  const mine = held !== null && held.me === me ? held : null;
  if (mine === null) return { records: null, state: { _tag: "loading" }, retry };
  if (mine.failed !== null) {
    const state = kinWorkReadState(AsyncResult.failure(mine.failed));
    return { records: null, state, retry };
  }
  return { records: mine.records, state: { _tag: "ready" }, retry };
}
