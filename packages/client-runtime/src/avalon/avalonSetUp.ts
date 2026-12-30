import { avalonCharacterSeat } from "@t3tools/contracts/avalonLead";

/** A lead in the Chief of staff's seat, by the same reading of its area as the host's. */
const avalonIsChiefOfStaff = (domain: string) => avalonCharacterSeat(domain) === "chief-of-staff";

/** The live Chief of staff the action asks, by id so every client picks the same one. */
export const avalonSetUpChief = <
  Lead extends { readonly agentId: string; readonly domain: string; readonly retired?: unknown },
>(
  leads: ReadonlyArray<Lead>,
): Lead | null =>
  [...leads]
    .filter((lead) => avalonIsChiefOfStaff(lead.domain) && lead.retired === undefined)
    .sort((a, b) => (a.agentId < b.agentId ? -1 : a.agentId > b.agentId ? 1 : 0))[0] ?? null;
