import type { AvalonGuideActionTarget } from "@t3tools/client-runtime/avalon/avalonGuides";

/** Connections: the company's list for the owner level or a teammate handed connections, and the person's own mailbox otherwise. */
export const avalonConnectionsRoute = (companyConnections: boolean) =>
  companyConnections ? ("AvalonConnections" as const) : ("AvalonMyMailbox" as const);

/** Only key-authenticated connections with `connections.setKey` permission offer Replace key. */
export const avalonCanReplaceConnectionKey = (input: {
  readonly auth: string;
  readonly canSetKey: boolean;
}) => input.auth === "key" && input.canSetKey;

/** The company screen a guide or setup step opens; each takes the team's `{ environmentId, orgId }`. */
export function avalonGuideTeamRoute(target: AvalonGuideActionTarget, companyConnections: boolean) {
  switch (target) {
    case "settings:company":
      return "AvalonCompany" as const;
    case "settings:agents":
      return "AvalonAgents" as const;
    case "settings:rules":
      return "AvalonRules" as const;
    case "scheduled":
      return "AvalonScheduled" as const;
    case "settings:connections":
      return avalonConnectionsRoute(companyConnections);
    case "settings:team":
      return "AvalonTeam" as const;
    default:
      return null;
  }
}
