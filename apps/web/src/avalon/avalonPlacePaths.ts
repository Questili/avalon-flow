/** Avalon's work, each reached straight from the sidebar. There is no hub page above them. */
export type AvalonPlace = "tasks" | "money" | "clients" | "files";

export const AVALON_PLACE_PATH = {
  tasks: "/avalon/$environmentId/$orgId/tasks",
  money: "/avalon/$environmentId/$orgId/money",
  clients: "/avalon/$environmentId/$orgId/clients",
  files: "/avalon/$environmentId/$orgId/files",
} as const satisfies Record<AvalonPlace, string>;

export const AVALON_SPACE_PATH = "/avalon/$environmentId/$orgId/space/$space";
export const AVALON_PROSPECTS_SPACE = "prospects";
