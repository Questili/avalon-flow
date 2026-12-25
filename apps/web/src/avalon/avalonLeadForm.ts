import type { AvalonLeadDraft } from "@t3tools/client-runtime/avalon/avalonLeadPresentation";
import type { EnvironmentId, AvalonLeadProfile, AvalonOrgId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

/** The lead form that is open: a new lead when `lead` is null, else the one being edited. */
export interface AvalonLeadFormTarget {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly lead: AvalonLeadProfile | null;
  /** Kept only for the round trip to AI accounts. */
  readonly draft?: AvalonLeadDraft & {
    readonly character: string;
    readonly writeForMe: boolean;
  };
  /** It sent the person to AI accounts, and waits out of sight for them to come back. */
  readonly signingIn?: boolean;
}

/** One form at a time, opened from the chat list, a lead's profile or the command palette. */
export const avalonLeadFormAtom = Atom.make<AvalonLeadFormTarget | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("avalon:lead-form"),
);
