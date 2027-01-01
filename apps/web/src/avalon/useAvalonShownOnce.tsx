import {
  AVALON_SHOWN_ONCE_COPY,
  avalonShownOnceAsk,
  avalonShownOnceNotice,
  type AvalonShownOnce,
} from "@t3tools/client-runtime/avalon/avalonShownOnce";
import {
  makeAvalonShownOnceHooks,
  type AvalonReceipt,
} from "@t3tools/client-runtime/avalon/react/avalonShownOnceHooks";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import { useMessages } from "gt-react";
import { useState } from "react";

import { Alert, AlertDescription } from "../components/ui/alert";
import { usePreparedConnection } from "../state/session";
import { useAvalonGuardedLeave } from "./AvalonFormDiscard";
import { avalonHookApp } from "./avalonHookApp";

const { useAvalonArrival } = makeAvalonShownOnceHooks(avalonHookApp);

/**
 * For a window showing something a single time. Route Escape, a press outside and Done through
 * `close`, call `take` once it is copied, shared or saved, and render `ask` and `notice` inside.
 */
export function useAvalonShownOnce(input: {
  readonly what: AvalonShownOnce;
  /** Which one is on screen; null while there is none. */
  readonly id: string | null;
  readonly receipt: AvalonReceipt | null;
  /** Nothing is on screen, or nothing is left to lose: the link was used, or has run out. */
  readonly over?: boolean;
  readonly onClose: () => void;
}) {
  const m = useMessages();
  const over = input.id === null || input.over === true;
  const arrival = useAvalonArrival(over ? null : input.receipt);
  const notice = avalonShownOnceNotice(arrival);
  const [taken, setTaken] = useState<string | null>(null);
  const ask = over
    ? null
    : avalonShownOnceAsk({ what: input.what, unsaved: taken !== input.id, arrival });
  const guard = useAvalonGuardedLeave(
    ask === null
      ? null
      : {
          title: m(ask.title),
          detail: m(ask.detail),
          keep: m(AVALON_SHOWN_ONCE_COPY.keep),
          leave: m(AVALON_SHOWN_ONCE_COPY.close),
        },
  );
  const close = async () => {
    if (ask === null || (await guard.askBeforeClose())) input.onClose();
  };
  return {
    close: () => void close(),
    take: () => setTaken(input.id),
    ask: guard.ask,
    notice:
      over || notice === null ? null : (
        <Alert variant={arrival === "gone" ? "error" : "warning"}>
          <AlertDescription>{m(notice)}</AlertDescription>
        </Alert>
      ),
  };
}

/** The connection's address, kept through a drop: what is on screen still has to be read. */
export function useAvalonHeldConnection(environmentId: EnvironmentId) {
  const now = Option.getOrNull(usePreparedConnection(environmentId))?.httpBaseUrl ?? null;
  const [held, setHeld] = useState(now);
  if (now !== null && now !== held) setHeld(now);
  const httpBaseUrl = now ?? held;
  return httpBaseUrl === null ? null : { httpBaseUrl };
}
