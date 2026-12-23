import { useAtomValue } from "@effect/atom-react";
import type { AvalonOpenRead, AvalonPulseScreenRead } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useState } from "react";

import { avalonAccessMeAtom, avalonOwnerLevelAtom } from "../avalonAccess.ts";
import { avalonOpenSpaceWaitsSummary, type AvalonOpenSpaceWaitsSummary } from "../engine/waits.ts";
import {
  avalonAttentionShown,
  avalonInboxScreenWithOpen,
  avalonNeedsYouCount,
  avalonOpenShown,
  avalonOpenTasksCount,
  avalonTasksDealFactsOf,
} from "../avalonOpenCounts.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import type { AvalonInboxScreenState } from "../avalonScreenState.ts";
import { avalonWorkEpoch } from "../avalonWorkStream.ts";
import { type AvalonHookApp, useRereadOnChange } from "./avalonHookApp.ts";

const noAttentionAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonPulseScreenRead, unknown>> =
  Atom.make(AsyncResult.initial());
const noLiveAtom: Atom.Atom<
  AsyncResult.AsyncResult<
    { readonly seq: number; readonly rows?: { readonly epoch: number } | null | undefined },
    unknown
  >
> = Atom.make(AsyncResult.initial());
const noStreamedAtom: Atom.Atom<boolean | null> = Atom.make(false);
const noAnsweredAtom: Atom.Atom<ReadonlyArray<string>> = Atom.make<ReadonlyArray<string>>([]);
const noOpenAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonOpenRead, unknown>> = Atom.make(
  AsyncResult.initial(),
);
const noCountsAtom: Atom.Atom<
  AsyncResult.AsyncResult<{ readonly needsYou: number } | null, unknown>
> = Atom.make(AsyncResult.initial());

/**
 * Light open-list hooks for the sidebar and inbox badge so the initial shell doesn't load full
 * Attention, Money, or Work screen helpers.
 */
export function makeAvalonOpenBadgeHooks<R, ER>(app: AvalonHookApp<R, ER>) {
  const { avalonClient, avalonReads, registry, runtime } = app;
  const attentionAtom = avalonReads.attention;
  const streamedAtom = avalonReads.attentionStreamed;

  function useAvalonOpenValue(
    target: AvalonScreenTarget | null,
  ): AvalonOpenRead | null | undefined {
    const environmentId = target?.environmentId ?? null;
    const input = { orgId: target?.orgId ?? ("" as AvalonScreenTarget["orgId"]) };
    const servesAtom =
      environmentId === null ? noStreamedAtom : avalonClient.openStreamed({ environmentId, input });
    const streamed = useAtomValue(servesAtom);
    const liveAtom =
      environmentId !== null && streamed === true
        ? avalonClient.openLive({ environmentId, input })
        : noOpenAtom;
    const live = useAtomValue(liveAtom);
    const answered = useAtomValue(target === null ? noAnsweredAtom : avalonReads.answered(target));
    if (target === null || streamed === false) return undefined;
    const read = Option.getOrNull(AsyncResult.value(live));
    return read === null ? null : avalonOpenShown(read, new Set(answered));
  }

  function useAvalonInboxShown(
    state: AvalonInboxScreenState,
    target: AvalonScreenTarget | null,
  ): AvalonInboxScreenState {
    return avalonInboxScreenWithOpen(state, target?.orgId ?? null, useAvalonOpenValue(target));
  }

  function useAvalonTasksNeedsYou(target: AvalonScreenTarget): number | null {
    const { environmentId, orgId } = target;
    const ownerLevel = useAtomValue(avalonOwnerLevelAtom(runtime, environmentId));
    const me = useAtomValue(avalonAccessMeAtom(runtime, environmentId));
    const viewer = { ownerLevel, me: me?.personId ?? null };
    const open = useAvalonOpenValue(target);
    const fromOpen = open == null ? null : avalonOpenTasksCount(open, viewer);
    const streamed = useAtomValue(streamedAtom(target));
    const needPulse = open === undefined || (open !== null && fromOpen === null);
    const atom =
      needPulse && streamed !== null
        ? attentionAtom(target, streamed, false, undefined)
        : noAttentionAtom;
    const pulseRead = Option.getOrNull(AsyncResult.value(useAtomValue(atom)));
    const readsWorkLive =
      useAtomValue(avalonClient.workRead.permissionAtom(environmentId)) &&
      needPulse &&
      !ownerLevel &&
      streamed === false;
    const live = useAtomValue(
      readsWorkLive ? avalonClient.workLive({ environmentId, input: { orgId } }) : noLiveAtom,
    );
    const heldLive = Option.getOrNull(AsyncResult.value(live));
    const change =
      heldLive === null
        ? null
        : {
            seq: heldLive.seq,
            epoch: avalonWorkEpoch(heldLive.rows === undefined ? null : { rows: heldLive.rows }),
          };
    useRereadOnChange(change, () => registry.refresh(atom));
    const answered = useAtomValue(avalonReads.answered(target));
    const pulse =
      needPulse && streamed !== null && pulseRead !== null
        ? avalonAttentionShown(pulseRead, new Set(answered))
        : null;
    const carried = streamed === true ? (pulse?.tasksNeedsYou ?? null) : null;
    const older =
      open !== null &&
      fromOpen === null &&
      (streamed === false || (pulse !== null && carried === null));
    const read = useAtomValue(
      older ? avalonClient.workMoveCounts({ environmentId, input: { orgId } }) : noCountsAtom,
    );
    const counts =
      carried !== null ? { needsYou: carried } : Option.getOrNull(AsyncResult.value(read));
    const dealFacts = avalonTasksDealFactsOf(pulse, viewer);
    const known = fromOpen ?? avalonNeedsYouCount({ counts, dealFacts: dealFacts.length });
    const key = `${environmentId}:${orgId}`;
    const [last, setLast] = useState({ key, count: known });
    if (known !== null && (known !== last.count || key !== last.key))
      setLast({ key, count: known });
    return known ?? (last.key === key ? last.count : null);
  }

  function useAvalonOpenSpaceWaits(target: AvalonScreenTarget | null): AvalonOpenSpaceWaitsSummary {
    return avalonOpenSpaceWaitsSummary(useAvalonOpenValue(target));
  }

  return { useAvalonInboxShown, useAvalonTasksNeedsYou, useAvalonOpenSpaceWaits };
}
