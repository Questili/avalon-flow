import { createAvalonPressGuard } from "@t3tools/client-runtime/avalon/avalonCardPress";
import type { AvalonOddDayAsk } from "@t3tools/client-runtime/avalon/engine/oddDays";
import { useRef, useState } from "react";

import * as Dialog from "../../../components/ui/Dialog";

/**
 * Asks about a day that may be a slip. Two quick taps on Save bring up one question, and a tap that
 * lands on its yes too soon to have been read brings it up again: the phone draws the question
 * itself, so its buttons can't be kept from an early tap as a card's are.
 */
export function useEngineDayAsk() {
  const asking = useRef(false);
  const [guard] = useState(createAvalonPressGuard);
  return (ask: AvalonOddDayAsk, answer: { readonly yes: () => void; readonly no?: () => void }) => {
    if (asking.current) return;
    asking.current = true;
    const close = () => {
      asking.current = false;
      guard.leaves(performance.now());
    };
    const show = () => {
      guard.shows(ask.key, performance.now());
      void Dialog.confirm({
        title: ask.title,
        message: ask.detail,
        confirmText: ask.action,
        cancelText: ask.cancel,
        onConfirm: () => {
          if (!guard.takes(performance.now())) return show();
          close();
          answer.yes();
        },
        onCancel: () => {
          close();
          answer.no?.();
        },
      });
    };
    show();
  };
}
