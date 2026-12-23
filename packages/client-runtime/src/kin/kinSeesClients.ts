import { kinOwnerLevel, type KinAccessMeResult } from "@t3tools/contracts";

export const kinSeesClients = (
  me: Pick<KinAccessMeResult, "access" | "places"> | null | undefined,
): boolean => me != null && (kinOwnerLevel(me.access) || me.places?.clients === true);
