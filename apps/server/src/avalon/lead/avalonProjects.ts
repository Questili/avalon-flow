/** Every lead's own project id starts so (`leadProjectId`); its wake-ups run on that project's threads. */
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
export const AVALON_LEAD_PROJECT_PREFIX = STORED_ID.prefix;

/**
 * Avalon brings back a turn a stop cut off by requeueing its messages (`requeueUnfinished`), and
 * honours a paused agent and the stop switch. T3's restart continuation on the same thread would
 * answer them a second time and release Avalon's held steer, so it never runs on a lead's project.
 */
export const avalonRestartsItself = (projectId: string | null) =>
  projectId?.startsWith(AVALON_LEAD_PROJECT_PREFIX) === true;
