import type { EnvironmentId, AvalonChatId, AvalonOrgId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

/** The group form that is open: a new group when `chatId` is null, else the one being added to. */
export interface AvalonGroupFormTarget {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly chatId: AvalonChatId | null;
}

/** One form at a time, opened from the chat list's "+" or a group's details. */
export const avalonGroupFormAtom = Atom.make<AvalonGroupFormTarget | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("avalon:group-form"),
);
