import { useState } from "react";

import type { KinStopState } from "../kinLive.ts";
import { kinNowMs } from "../kinNow.ts";
import { kinStopOutcome } from "../kinStopDialog.ts";
import type { KinChatStopAll, KinChatStopLead } from "./useKinChatSession.ts";
import { kinLatestStop, useKinStopsNow } from "./kinStopPending.ts";

/**
 * A chat's Stops, per wake-up, so a new run starts with a fresh Stop and one agent's Stop never
 * shows on another. A Stop that never lands is usable again after a while, as on a coding thread.
 */
export function useKinChatStops(input: {
  /** From the session; null where nothing here can be stopped. */
  readonly stopLead: KinChatStopLead | null;
  readonly stopAll: KinChatStopAll | null;
  /** Undefined until the chat is read; only a group's Stop dialog says a refusal. */
  readonly direct: boolean | undefined;
  /** Holds what waits behind a run before its Stop goes anywhere (`useKinWaiting().stopped`). */
  readonly holdWaiting: (wakeupId: string) => void;
}) {
  const { stopLead, stopAll, holdWaiting } = input;
  const [stops, setStops] = useState<ReadonlyMap<string, KinStopState>>(new Map());
  const [stopPressedAt, setStopPressedAt] = useState<ReadonlyMap<string, number>>(new Map());
  const [latestStop] = useState(kinLatestStop);
  // The host refused a group Stop: the Stop dialog says who may, instead of a failure.
  const [stopRefused, setStopRefused] = useState(false);
  const composerStops = useKinStopsNow(stops, stopPressedAt);

  const setStopState = (wakeupId: string, state: KinStopState) =>
    setStops((current) => new Map(current).set(wakeupId, state));
  const refuse = (wakeupIds: ReadonlyArray<string>) => {
    for (const wakeupId of wakeupIds) setStopState(wakeupId, "idle");
    setStopPressedAt((current) => {
      const next = new Map(current);
      for (const wakeupId of wakeupIds) next.delete(wakeupId);
      return next;
    });
    setStopRefused(true);
  };

  const onStop =
    stopLead === null
      ? null
      : (wakeupId: string) => {
          holdWaiting(wakeupId);
          if (composerStops.get(wakeupId) === "stopping") return;
          const at = kinNowMs();
          setStopState(wakeupId, "stopping");
          setStopPressedAt((current) => new Map(current).set(wakeupId, at));
          // Any press after the first asks afresh: the first request may still be in flight.
          const sent = stopLead(wakeupId, stopPressedAt.has(wakeupId)).then((outcome) => {
            const meant = kinStopOutcome(outcome, input.direct);
            if (meant === "refused") refuse([wakeupId]);
            return meant !== "failed";
          });
          void latestStop(wakeupId, sent).then((ok) => {
            if (!ok) setStopState(wakeupId, "failed");
          });
        };

  const onStopAll =
    stopLead === null || stopAll === null
      ? null
      : (wakeupIds: ReadonlyArray<string>) => {
          const at = kinNowMs();
          for (const wakeupId of wakeupIds) {
            holdWaiting(wakeupId);
            setStopState(wakeupId, "stopping");
          }
          setStopPressedAt((current) => {
            const next = new Map(current);
            for (const wakeupId of wakeupIds) next.set(wakeupId, at);
            return next;
          });
          // One call stops them together, and the agents still waiting to answer. A host
          // without it is asked for each running one instead.
          void stopAll().then((outcome) => {
            if (outcome === "stopped") return;
            // Refused is an answer: asking for each agent would only be refused again.
            if (typeof outcome === "object") return refuse(wakeupIds);
            if (outcome === "nothing") {
              for (const wakeupId of wakeupIds) setStopState(wakeupId, "finished");
              return;
            }
            for (const wakeupId of wakeupIds) {
              const sent = stopLead(wakeupId, true).then((again) => again === true);
              void latestStop(wakeupId, sent).then((stopped) => {
                if (!stopped) setStopState(wakeupId, "failed");
              });
            }
          });
        };

  return {
    /** Each wake-up's Stop as pressed; the presence lines read it. */
    stops,
    stopPressedAt,
    /** `stops` with any Stop past its pending window idle again: the composer reads this. */
    composerStops,
    stopRefused,
    forgetRefused: () => setStopRefused(false),
    onStop,
    onStopAll,
    refuse,
  };
}

export type KinChatStops = ReturnType<typeof useKinChatStops>;
