/** Every lead's own project id starts so (`leadProjectId`); its wake-ups run on that project's threads. */
export const KIN_LEAD_PROJECT_PREFIX = "kin:";

/**
 * Kin brings back a turn a stop cut off by requeueing its messages (`requeueUnfinished`), and
 * honours a paused agent and the stop switch. T3's restart continuation on the same thread would
 * answer them a second time and release Kin's held steer, so it never runs on a lead's project.
 */
export const kinRestartsItself = (projectId: string | null) =>
  projectId?.startsWith(KIN_LEAD_PROJECT_PREFIX) === true;
