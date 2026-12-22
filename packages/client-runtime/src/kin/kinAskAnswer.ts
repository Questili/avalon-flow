import { Atom, type AtomRegistry } from "effect/reactivity";

import {
  kinAskTapInput,
  type KinAskButtonView,
  type KinAskFilled,
  type KinAskView,
} from "./kinAskBlocks.ts";
import { kinChoiceFailureNotice, type KinChoiceCardView } from "./kinChoicePresentation.ts";
import { createKinCardActions } from "./kinDeferralPresentation.ts";

type KinAskTap = Pick<KinChoiceCardView, "widgetId" | "revision"> & {
  readonly view: Extract<KinAskView, { kind: "blocks" }>;
  readonly button: KinAskButtonView;
};
type KinAskSend = ReturnType<typeof createKinCardActions<KinAskTap, string>>;

/** An ask's answer on this device until the host takes it: a row that scrolls away keeps it. */
interface KinAskAnswer {
  readonly filled: KinAskFilled;
  readonly tried: { readonly filled: KinAskFilled; readonly send: KinAskSend } | null;
}
const EMPTY: KinAskAnswer = { filled: {}, tried: null };

/** By `kinSendEditHeldKey`, as a mail's edits are: one per environment, person and card. */
export const kinAskAnswerAtom = Atom.family((_key: string) =>
  Atom.make<KinAskAnswer>(EMPTY).pipe(Atom.keepAlive),
);

export function fillKinAsk(
  registry: AtomRegistry.AtomRegistry,
  key: string,
  id: string,
  value: string,
): void {
  const atom = kinAskAnswerAtom(key);
  const held = registry.get(atom);
  registry.set(atom, { ...held, filled: { ...held.filled, [id]: value } });
}

export function clearKinAsk(registry: AtomRegistry.AtomRegistry, key: string): void {
  registry.set(kinAskAnswerAtom(key), EMPTY);
}

const sameAnswer = (a: KinAskFilled, b: KinAskFilled) =>
  Object.keys(a).length === Object.keys(b).length &&
  Object.entries(a).every(([id, value]) => b[id] === value);

/**
 * Sends an ask's fields. The same answer tried again keeps its id, since the host may have taken
 * the first; changed words are a new answer, which the host must not mistake for the first.
 */
export function kinAskSend(
  registry: AtomRegistry.AtomRegistry,
  key: string,
  filled: KinAskFilled,
  options: Pick<Parameters<typeof createKinCardActions<KinAskTap, string>>[0], "newId" | "post">,
): KinAskSend {
  const atom = kinAskAnswerAtom(key);
  const held = registry.get(atom);
  if (held.tried !== null && sameAnswer(held.tried.filled, filled)) return held.tried.send;
  const send = createKinCardActions<KinAskTap, string>({
    ...options,
    toInput: (tap, _buttonId, id) => kinAskTapInput(tap, tap.view, tap.button, filled, id),
    failureNotice: kinChoiceFailureNotice,
  });
  registry.set(atom, { ...held, tried: { filled, send } });
  return send;
}
