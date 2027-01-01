import { useAtomValue } from "@effect/atom-react";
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
import { useMessages } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../../components/ui/Dialog";
import { environmentSession } from "../../../state/session";
import { avalonHookApp } from "./avalonHookApp";

const { useAvalonArrival } = makeAvalonShownOnceHooks(avalonHookApp);

/** What is asked before something shown a single time goes. */
export type AvalonShownOnceQuestion = NonNullable<ReturnType<typeof avalonShownOnceAsk>>;

/** Asks before something shown a single time leaves the screen; Keep open is the safe answer. */
export function useAvalonAskShownOnce() {
  const m = useMessages();
  return (ask: AvalonShownOnceQuestion, onClose: () => void) =>
    void Dialog.confirm({
      title: m(ask.title),
      message: m(ask.detail),
      cancelText: m(AVALON_SHOWN_ONCE_COPY.keep),
      confirmText: m(AVALON_SHOWN_ONCE_COPY.close),
      destructive: true,
      onConfirm: onClose,
    });
}

/**
 * For a screen showing something a single time: tells the host it arrived, and says whether leaving
 * asks first. Leave through `close`, and show `notice` above what it is about.
 */
export function useAvalonShownOnce(input: {
  readonly what: AvalonShownOnce;
  /** On screen, still to be used, and not yet copied, shared or saved. */
  readonly unsaved: boolean;
  /** Nothing is on screen, or nothing is left to lose: the link was used, or has run out. */
  readonly over: boolean;
  readonly receipt: AvalonReceipt | null;
}) {
  const m = useMessages();
  const askFirst = useAvalonAskShownOnce();
  const arrival = useAvalonArrival(input.over ? null : input.receipt);
  const notice = avalonShownOnceNotice(arrival);
  const ask = input.over ? null : avalonShownOnceAsk({ ...input, arrival });
  return {
    ask,
    asks: ask !== null,
    close: (onClose: () => void) => (ask === null ? onClose() : askFirst(ask, onClose)),
    notice: input.over || notice === null ? null : m(notice),
  };
}

/** The connection's address, kept through a drop: what is on screen still has to be read. */
export function useAvalonHeldConnection(environmentId: EnvironmentId) {
  const now =
    Option.getOrNull(useAtomValue(environmentSession.preparedConnectionValueAtom(environmentId)))
      ?.httpBaseUrl ?? null;
  const [held, setHeld] = useState(now);
  if (now !== null && now !== held) setHeld(now);
  const httpBaseUrl = now ?? held;
  return httpBaseUrl === null ? null : { httpBaseUrl };
}
