/** Kin's work, each reached straight from the sidebar. There is no hub page above them. */
export type KinPlace = "tasks" | "money" | "clients" | "files";

export const KIN_PLACE_PATH = {
  tasks: "/kin/$environmentId/$orgId/tasks",
  money: "/kin/$environmentId/$orgId/money",
  clients: "/kin/$environmentId/$orgId/clients",
  files: "/kin/$environmentId/$orgId/files",
} as const satisfies Record<KinPlace, string>;

export const KIN_SPACE_PATH = "/kin/$environmentId/$orgId/space/$space";
export const KIN_PROSPECTS_SPACE = "prospects";
