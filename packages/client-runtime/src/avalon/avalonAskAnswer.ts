import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import {
  avalonAskTapInput,
  type AvalonAskButtonView,
  type AvalonAskFilled,
  type AvalonAskView,
} from "./avalonAskBlocks.ts";
import {
  avalonChoiceFailureNotice,
  type AvalonChoiceCardView,
} from "./avalonChoicePresentation.ts";
import { createAvalonCardActions } from "./avalonDeferralPresentation.ts";

type AvalonAskTap = Pick<AvalonChoiceCardView, "widgetId" | "revision"> & {
  readonly view: Extract<AvalonAskView, { kind: "blocks" }>;
  readonly button: AvalonAskButtonView;
};
type AvalonAskSend = ReturnType<typeof createAvalonCardActions<AvalonAskTap, string>>;

/** An ask's answer on this device until the host takes it: a row that scrolls away keeps it. */
interface AvalonAskAnswer {
  readonly filled: AvalonAskFilled;
  readonly tried: { readonly filled: AvalonAskFilled; readonly send: AvalonAskSend } | null;
}
const EMPTY: AvalonAskAnswer = { filled: {}, tried: null };

/** By `avalonSendEditHeldKey`, as a mail's edits are: one per environment, person and card. */
export const avalonAskAnswerAtom = Atom.family((_key: string) =>
  Atom.make<AvalonAskAnswer>(EMPTY).pipe(Atom.keepAlive),
);

export function fillAvalonAsk(
  registry: AtomRegistry.AtomRegistry,
  key: string,
  id: string,
  value: string,
): void {
  const atom = avalonAskAnswerAtom(key);
  const held = registry.get(atom);
  registry.set(atom, { ...held, filled: { ...held.filled, [id]: value } });
}

export function clearAvalonAsk(registry: AtomRegistry.AtomRegistry, key: string): void {
  registry.set(avalonAskAnswerAtom(key), EMPTY);
}

const sameAnswer = (a: AvalonAskFilled, b: AvalonAskFilled) =>
  Object.keys(a).length === Object.keys(b).length &&
  Object.entries(a).every(([id, value]) => b[id] === value);

/**
 * Sends an ask's fields. The same answer tried again keeps its id, since the host may have taken
 * the first; changed words are a new answer, which the host must not mistake for the first.
 */
export function avalonAskSend(
  registry: AtomRegistry.AtomRegistry,
  key: string,
  filled: AvalonAskFilled,
  options: Pick<
    Parameters<typeof createAvalonCardActions<AvalonAskTap, string>>[0],
    "newId" | "post"
  >,
): AvalonAskSend {
  const atom = avalonAskAnswerAtom(key);
  const held = registry.get(atom);
  if (held.tried !== null && sameAnswer(held.tried.filled, filled)) return held.tried.send;
  const send = createAvalonCardActions<AvalonAskTap, string>({
    ...options,
    toInput: (tap, _buttonId, id) => avalonAskTapInput(tap, tap.view, tap.button, filled, id),
    failureNotice: avalonChoiceFailureNotice,
  });
  registry.set(atom, { ...held, tried: { filled, send } });
  return send;
}
