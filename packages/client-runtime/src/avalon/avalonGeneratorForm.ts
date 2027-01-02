import { type M, mSource } from "gt-i18n";

import type { ProvidersEnvironment } from "../providersMatrix.ts";
import { isBlankSecretDraft, secretSettingDraft } from "../secretRequest.ts";
import { type TextGeneratorForm, textGeneratorView } from "../textGenerators.ts";
import {
  AVALON_KEY_CLEARED,
  type AvalonKeyAddress,
  avalonKeyAddress,
  avalonKeyAddressLeft,
} from "./avalonKeyAddress.ts";

/** T3's text generator form, with the address its key goes with. */
type Form = TextGeneratorForm & {
  readonly keyAt?: AvalonKeyAddress;
  /** Says the key was cleared, until another is typed. */
  readonly keyGone?: boolean;
  /** Counts the clears, for a field that keeps its own text. */
  readonly keyRound?: number;
};

const cleared = (form: Form) => ({
  key: secretSettingDraft(undefined),
  keyRound: avalonGeneratorKeyRound(form) + 1,
});

export const avalonGeneratorKeyRound = (form: Form): number => form.keyRound ?? 0;

function left(form: Form): Form {
  // Only a server of one's own has an address to change.
  if (form.editing === null && form.preset !== "custom") return form;
  const at = form.keyAt ?? avalonKeyAddress(form.editing?.config.baseUrl);
  const hasKey = !isBlankSecretDraft(form.key);
  const next = avalonKeyAddressLeft(at, form.baseUrl, hasKey);
  if (next === at) return form;
  return next.cleared && hasKey
    ? { ...form, ...cleared(form), keyAt: next, keyGone: true }
    : { ...form, keyAt: next };
}

/** One edit of the form. Any but the address's own means the person has left the address. */
export function avalonGeneratorChange(form: Form, patch: Partial<TextGeneratorForm>): Form {
  if (patch.preset !== undefined) {
    if (patch.preset === form.preset) return form;
    const fresh = { baseUrl: "", keyAt: avalonKeyAddress(), keyGone: false, attempted: false };
    return { ...form, ...patch, ...cleared(form), ...fresh };
  }
  // An address that was tried counts as left, also where its field is still being edited.
  const tried = form.choice.attempt?.draft.draft.baseUrl === form.baseUrl.trim();
  const now = patch.baseUrl === undefined || tried ? left(form) : form;
  // What is typed onto a key that just went would bring it back.
  if (patch.key !== undefined)
    return now.key === form.key ? { ...now, ...patch, keyGone: false } : now;
  const { keyAt } = now;
  const told = patch.attempted === true && keyAt?.cleared === true;
  return { ...now, ...patch, ...(told ? { keyAt: { ...keyAt, cleared: false } } : {}) };
}

/** `textGeneratorView`, which stops one save and says so when the key was cleared. */
export function avalonGeneratorView(
  form: Form,
  environments: ReadonlyArray<ProvidersEnvironment>,
  resolve: M = mSource,
): ReturnType<typeof textGeneratorView> {
  const view = textGeneratorView(form, environments, resolve);
  const now = left(form);
  if (now.keyGone !== true) return view;
  const generator = now.keyAt?.cleared === true ? null : view.generator;
  return { ...view, generator, keyNote: resolve(AVALON_KEY_CLEARED) };
}
