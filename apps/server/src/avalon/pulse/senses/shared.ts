import type {
  AvalonAgentId,
  AvalonOrgId,
  AvalonPulseActor,
  AvalonPulseFact,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

/** What every sense reads with: the org, the instant, the owner's zone and who acts by default. */
export interface SenseContext {
  readonly orgId: AvalonOrgId;
  readonly at: number;
  readonly zone: string;
  /** The Chief of staff, else the first live agent. */
  readonly chief: AvalonAgentId | undefined;
  readonly liveAgents: ReadonlySet<string>;
}

/** A fact before its stored handling is joined on. */
export type SensedFact = Omit<AvalonPulseFact, "handled"> & {
  /** When it stops being sensed on its own; "I've got it" holds at least until then. */
  readonly endsAt?: number;
};

export const agentOrOwner = (agentId: AvalonAgentId | undefined): AvalonPulseActor =>
  agentId === undefined ? { _tag: "owner" } : { _tag: "agent", agentId };

/** An instant as facts carry it. */
export const iso = (ms: number) => DateTime.makeUnsafe(ms);
