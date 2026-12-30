import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
export const AVALON_COMMAND_PREFIX = STORED_ID.prefix;
// Upstream names a task created with a commandId `scheduled-task:${commandId}`.
export const AVALON_TASK_PREFIX = `scheduled-task:${AVALON_COMMAND_PREFIX}`;
export const AVALON_SCHEDULE_TASK_PREFIX = `${AVALON_TASK_PREFIX}schedule:`;

/** A native task an older Avalon left behind: Avalon's prefix, not a schedule, and no Avalon row names it. */
export const isStrayAvalonTask = (taskId: string, hasSourceRow: boolean) =>
  taskId.startsWith(AVALON_TASK_PREFIX) &&
  !taskId.startsWith(AVALON_SCHEDULE_TASK_PREFIX) &&
  !hasSourceRow;
