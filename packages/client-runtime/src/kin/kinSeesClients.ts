import { kinOwnerLevel, type KinAccessMeResult } from "@t3tools/contracts";
import type { KinClientsFilter } from "./kinWorkClients.ts";

export const KIN_CLIENTS_DEFAULT_FILTER: KinClientsFilter = {
  show: "open",
  lookedAfter: "anyone",
  text: "",
};

export const kinSeesClients = (
  me: Pick<KinAccessMeResult, "access" | "places"> | null | undefined,
): boolean => me != null && (kinOwnerLevel(me.access) || me.places?.clients === true);

/** A teammate with Clients on starts on their own; the owner level starts on everyone's. */
export function kinClientsStartFilter(
  me: Pick<KinAccessMeResult, "access" | "places" | "personId"> | null | undefined,
): KinClientsFilter {
  if (me == null || kinOwnerLevel(me.access) || me.places?.clients !== true)
    return KIN_CLIENTS_DEFAULT_FILTER;
  return {
    ...KIN_CLIENTS_DEFAULT_FILTER,
    lookedAfter: { _tag: "person", personId: me.personId },
  };
}
