import type { AvalonLeadDraft } from "@t3tools/client-runtime/avalon/avalonLeadPresentation";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonManagedLead } from "@t3tools/contracts/avalonLead";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";

/** The lead form that is open: a new lead when `lead` is null, else the one being edited. */
export interface AvalonLeadFormTarget {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly lead: AvalonManagedLead | null;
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
