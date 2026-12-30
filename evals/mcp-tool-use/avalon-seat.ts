import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { visibleOnAvalonEndpoint } from "../../apps/server/src/avalon/lead/AgentSession.ts";
import { REVIEW_TOOLS } from "../../apps/server/src/avalon/lead/outsideReview.ts";
import { TRIAGE_THREAD_PREFIX } from "../../apps/server/src/avalon/lead/outsideTriage.ts";

export const AvalonSeat = Schema.Literals(["outside-triage", "outside-review"]);
export type AvalonSeat = typeof AvalonSeat.Type;

export const avalonSeatOf = ({
  setup,
}: {
  readonly setup: { readonly world?: { readonly avalonSeat?: AvalonSeat | undefined } | undefined };
}) => setup.world?.avalonSeat;

const triageThread = ThreadId.make(`${TRIAGE_THREAD_PREFIX}eval`);
export const triageToolVisible = (name: string) =>
  Effect.runSync(visibleOnAvalonEndpoint(name, triageThread));
/** An outside review's tools (`AgentSession.ts`); the product also needs the GitHub login it runs on. */
export const reviewToolVisible = (name: string) => REVIEW_TOOLS.has(name);
