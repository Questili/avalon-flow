import type { AvalonChatId } from "@t3tools/contracts/avalonChat";
import * as Atom from "effect/reactivity/Atom";

/** Set by "Add teammate" outside the Team page, which opens the form when it shows. */
export const avalonTeamAddRequestAtom = Atom.make(false).pipe(
  Atom.keepAlive,
  Atom.withLabel("avalon:team-add-request"),
);

/** The chat whose details should be open on arrival: a teammate's row leads to a lead's. */
export const avalonProfileRequestAtom = Atom.make<AvalonChatId | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("avalon:profile-request"),
);
