import type { KinGuideActionTarget } from "@t3tools/client-runtime/kin/kinGuides";

/**
 * The company screen a guide or setup step opens; each takes the team's `{ environmentId, orgId }`.
 * Connections is the company's list for the owner level and the person's own mailbox otherwise.
 */
export function kinGuideTeamRoute(target: KinGuideActionTarget, companyConnections: boolean) {
  switch (target) {
    case "settings:company":
      return "KinCompany" as const;
    case "settings:agents":
      return "KinAgents" as const;
    case "settings:rules":
      return "KinRules" as const;
    case "settings:check-ins":
      return "KinScheduled" as const;
    case "settings:connections":
      return companyConnections ? ("KinConnections" as const) : ("KinMyMailbox" as const);
    case "settings:sections":
      return "KinSections" as const;
    case "settings:team":
      return "KinTeam" as const;
    default:
      return null;
  }
}
