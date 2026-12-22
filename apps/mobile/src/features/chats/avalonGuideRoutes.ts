import type { AvalonGuideActionTarget } from "@t3tools/client-runtime/avalon/avalonGuides";

/**
 * The company screen a guide or setup step opens; each takes the team's `{ environmentId, orgId }`.
 * Connections is the company's list for the owner level and the person's own mailbox otherwise.
 */
export function avalonGuideTeamRoute(target: AvalonGuideActionTarget, companyConnections: boolean) {
  switch (target) {
    case "settings:company":
      return "AvalonCompany" as const;
    case "settings:agents":
      return "AvalonAgents" as const;
    case "settings:rules":
      return "AvalonRules" as const;
    case "settings:check-ins":
      return "AvalonScheduled" as const;
    case "settings:connections":
      return companyConnections ? ("AvalonConnections" as const) : ("AvalonMyMailbox" as const);
    case "settings:sections":
      return "AvalonSections" as const;
    case "settings:team":
      return "AvalonTeam" as const;
    default:
      return null;
  }
}
