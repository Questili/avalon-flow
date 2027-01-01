import type { AvalonPeopleReceivedInput } from "@t3tools/contracts/avalonPeople";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useEffect, useEffectEvent, useState } from "react";

import type { AvalonArrival } from "../avalonShownOnce.ts";
import type { AvalonHookApp } from "./avalonHookApp.ts";
import { avalonSchedule } from "./avalonPeopleHooks.ts";

const SAY_AGAIN_MS = 2_000;

/** Something the host just made and is waiting to hear about. */
export interface AvalonReceipt {
  readonly environmentId: EnvironmentId;
  readonly input: AvalonPeopleReceivedInput;
}

export function makeAvalonShownOnceHooks<R, ER>(app: AvalonHookApp<R, ER>) {
  /**
   * Tells the host that what this window shows arrived, again until it answers. Only its answer
   * says `gone`: when just the answer was lost, the thing works however long that takes to hear.
   * Null while nothing is shown, and for an older host, which waits for nothing.
   */
  function useAvalonArrival(receipt: AvalonReceipt | null): AvalonArrival {
    const say = app.useAtomCommand(app.avalonClient.received, { reportFailure: false });
    const key = receipt === null ? null : JSON.stringify(receipt.input);
    const [held, setHeld] = useState<{ key: string; arrival: AvalonArrival } | null>(null);
    const tell = useEffectEvent(async () => {
      if (receipt === null) return null;
      const answer = await say({ environmentId: receipt.environmentId, input: receipt.input });
      if (AsyncResult.isSuccess(answer)) return answer.value.works ? "works" : "gone";
      return "waiting";
    });
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the host what reached this screen, and tries again while the connection is down
    useEffect(() => {
      if (key === null) return;
      let live = true;
      // A call made while the connection is down may hold until it is back: say so meanwhile.
      const slow = avalonSchedule(() => setHeld({ key, arrival: "waiting" }), SAY_AGAIN_MS);
      let again = () => {};
      const run = async () => {
        const arrival = await tell();
        if (!live || arrival === null) return;
        slow();
        setHeld({ key, arrival });
        if (arrival === "waiting") again = avalonSchedule(() => void run(), SAY_AGAIN_MS);
      };
      void run();
      return () => {
        live = false;
        slow();
        again();
      };
    }, [key]);
    if (key === null) return "works";
    return held?.key === key ? held.arrival : "telling";
  }

  return { useAvalonArrival };
}
