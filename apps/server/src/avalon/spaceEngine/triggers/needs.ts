import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { AvalonEngineNeed } from "@t3tools/contracts/avalonEngineTriggers";
import * as Effect from "effect/Effect";

import {
  liveConnections,
  personConnections,
  type ConnectionRow,
} from "../../connections/ConnectionRows.ts";
import { SERVICES } from "../../connections/presets.ts";
import { readyLabels, serviceIdOf } from "../../connections/readyServices.ts";
import { capital } from "../build/words.ts";

/** Both come from the one sign-in the app has for a mailbox. */
const OWN = new Set(["mail", "calendar"]);
const plain = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
const labels = [...SERVICES.filter((one) => one.service !== "custom"), ...readyLabels];

const works = (row: ConnectionRow) =>
  row.pausedAt === null && (row.state === "active" || row.state === "needs_review");
const answers = (row: ConnectionRow, need: string) =>
  OWN.has(need)
    ? row.kind === "builtin"
    : [serviceIdOf(row) ?? "", row.label].some((name) => plain(name) === plain(need));

/** Which connected apps these name, as this person may use them: the company's and their own. */
export const readNeeds = Effect.fn("SpaceTriggers.needs")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  needs: ReadonlyArray<string>,
) {
  if (needs.length === 0) return [];
  const rows = [
    ...(yield* liveConnections(orgId)),
    ...(yield* personConnections(orgId, personId)),
  ].filter(works);
  return needs.map((need): AvalonEngineNeed => {
    const found = rows.find((row) => answers(row, need));
    const service = labels.find((one) => plain(one.service) === plain(need));
    return {
      need,
      label: OWN.has(need) ? need : (service?.label ?? found?.label ?? capital(need)),
      ready: found !== undefined,
    };
  });
});
