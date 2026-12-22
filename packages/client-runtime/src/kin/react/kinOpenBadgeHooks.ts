import { useAtomValue } from "@effect/atom-react";
import type { KinOpenRead, KinPulseScreenRead } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useState } from "react";

import { kinAccessMeAtom, kinOwnerLevelAtom } from "../kinAccess.ts";
import { kinOpenSpaceWaitsSummary, type KinOpenSpaceWaitsSummary } from "../engine/waits.ts";
import {
  kinAttentionShown,
  kinInboxScreenWithOpen,
  kinNeedsYouCount,
  kinOpenShown,
  kinOpenTasksCount,
  kinTasksDealFactsOf,
} from "../kinOpenCounts.ts";
import type { KinScreenTarget } from "../kinScreenReads.ts";
import type { KinInboxScreenState } from "../kinScreenState.ts";
import { kinWorkEpoch } from "../kinWorkStream.ts";
import { type KinHookApp, useRereadOnChange } from "./kinHookApp.ts";

const noAttentionAtom: Atom.Atom<AsyncResult.AsyncResult<KinPulseScreenRead, unknown>> = Atom.make(
  AsyncResult.initial(),
);
const noLiveAtom: Atom.Atom<
  AsyncResult.AsyncResult<
    { readonly seq: number; readonly rows?: { readonly epoch: number } | null | undefined },
    unknown
  >
> = Atom.make(AsyncResult.initial());
const noStreamedAtom: Atom.Atom<boolean | null> = Atom.make(false);
const noAnsweredAtom: Atom.Atom<ReadonlyArray<string>> = Atom.make<ReadonlyArray<string>>([]);
const noOpenAtom: Atom.Atom<AsyncResult.AsyncResult<KinOpenRead, unknown>> = Atom.make(
  AsyncResult.initial(),
);
const noCountsAtom: Atom.Atom<
  AsyncResult.AsyncResult<{ readonly needsYou: number } | null, unknown>
> = Atom.make(AsyncResult.initial());

/**
 * Light open-list hooks for the sidebar and inbox badge so the initial shell doesn't load full
 * Attention, Money, or Work screen helpers.
 */
export function makeKinOpenBadgeHooks<R, ER>(app: KinHookApp<R, ER>) {
  const { kinClient, kinReads, registry, runtime } = app;
  const attentionAtom = kinReads.attention;
  const streamedAtom = kinReads.attentionStreamed;

  function useKinOpenValue(target: KinScreenTarget | null): KinOpenRead | null | undefined {
    const environmentId = target?.environmentId ?? null;
    const input = { orgId: target?.orgId ?? ("" as KinScreenTarget["orgId"]) };
    const servesAtom =
      environmentId === null ? noStreamedAtom : kinClient.openStreamed({ environmentId, input });
    const streamed = useAtomValue(servesAtom);
    const liveAtom =
      environmentId !== null && streamed === true
        ? kinClient.openLive({ environmentId, input })
        : noOpenAtom;
    const live = useAtomValue(liveAtom);
    const answered = useAtomValue(target === null ? noAnsweredAtom : kinReads.answered(target));
    if (target === null || streamed === false) return undefined;
    const read = Option.getOrNull(AsyncResult.value(live));
    return read === null ? null : kinOpenShown(read, new Set(answered));
  }

  function useKinInboxShown(
    state: KinInboxScreenState,
    target: KinScreenTarget | null,
  ): KinInboxScreenState {
    return kinInboxScreenWithOpen(state, target?.orgId ?? null, useKinOpenValue(target));
  }

  function useKinTasksNeedsYou(target: KinScreenTarget): number | null {
    const { environmentId, orgId } = target;
    const ownerLevel = useAtomValue(kinOwnerLevelAtom(runtime, environmentId));
    const me = useAtomValue(kinAccessMeAtom(runtime, environmentId));
    const viewer = { ownerLevel, me: me?.personId ?? null };
    const open = useKinOpenValue(target);
    const fromOpen = open == null ? null : kinOpenTasksCount(open, viewer);
    const streamed = useAtomValue(streamedAtom(target));
    const needPulse = open === undefined || (open !== null && fromOpen === null);
    const atom =
      needPulse && streamed !== null
        ? attentionAtom(target, streamed, false, undefined)
        : noAttentionAtom;
    const pulseRead = Option.getOrNull(AsyncResult.value(useAtomValue(atom)));
    const readsWorkLive =
      useAtomValue(kinClient.workRead.permissionAtom(environmentId)) &&
      needPulse &&
      !ownerLevel &&
      streamed === false;
    const live = useAtomValue(
      readsWorkLive ? kinClient.workLive({ environmentId, input: { orgId } }) : noLiveAtom,
    );
    const heldLive = Option.getOrNull(AsyncResult.value(live));
    const change =
      heldLive === null
        ? null
        : {
            seq: heldLive.seq,
            epoch: kinWorkEpoch(heldLive.rows === undefined ? null : { rows: heldLive.rows }),
          };
    useRereadOnChange(change, () => registry.refresh(atom));
    const answered = useAtomValue(kinReads.answered(target));
    const pulse =
      needPulse && streamed !== null && pulseRead !== null
        ? kinAttentionShown(pulseRead, new Set(answered))
        : null;
    const carried = streamed === true ? (pulse?.tasksNeedsYou ?? null) : null;
    const older =
      open !== null &&
      fromOpen === null &&
      (streamed === false || (pulse !== null && carried === null));
    const read = useAtomValue(
      older ? kinClient.workMoveCounts({ environmentId, input: { orgId } }) : noCountsAtom,
    );
    const counts =
      carried !== null ? { needsYou: carried } : Option.getOrNull(AsyncResult.value(read));
    const dealFacts = kinTasksDealFactsOf(pulse, viewer);
    const known = fromOpen ?? kinNeedsYouCount({ counts, dealFacts: dealFacts.length });
    const key = `${environmentId}:${orgId}`;
    const [last, setLast] = useState({ key, count: known });
    if (known !== null && (known !== last.count || key !== last.key))
      setLast({ key, count: known });
    return known ?? (last.key === key ? last.count : null);
  }

  function useKinOpenSpaceWaits(target: KinScreenTarget | null): KinOpenSpaceWaitsSummary {
    return kinOpenSpaceWaitsSummary(useKinOpenValue(target));
  }

  return { useKinInboxShown, useKinTasksNeedsYou, useKinOpenSpaceWaits };
}
