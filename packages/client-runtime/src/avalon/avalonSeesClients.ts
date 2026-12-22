import { avalonOwnerLevel, type AvalonAccessMeResult } from "@t3tools/contracts";
import type { AvalonClientsFilter } from "./avalonWorkClients.ts";

export const AVALON_CLIENTS_DEFAULT_FILTER: AvalonClientsFilter = {
  show: "open",
  lookedAfter: "anyone",
  text: "",
};

export const avalonSeesClients = (
  me: Pick<AvalonAccessMeResult, "access" | "places"> | null | undefined,
): boolean => me != null && (avalonOwnerLevel(me.access) || me.places?.clients === true);

/** A teammate with Clients on starts on their own; the owner level starts on everyone's. */
export function avalonClientsStartFilter(
  me: Pick<AvalonAccessMeResult, "access" | "places" | "personId"> | null | undefined,
): AvalonClientsFilter {
  if (me == null || avalonOwnerLevel(me.access) || me.places?.clients !== true)
    return AVALON_CLIENTS_DEFAULT_FILTER;
  return {
    ...AVALON_CLIENTS_DEFAULT_FILTER,
    lookedAfter: { _tag: "person", personId: me.personId },
  };
}
