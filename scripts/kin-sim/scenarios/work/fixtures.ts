import { readState, type Failure } from "./read-states.ts";
import {
  clientPage,
  clients,
  entries,
  projectPage,
  projects,
  taskRecord,
  tasks,
} from "./surfaces.ts";

const mobileFailure = {
  offline: "offline",
  "refused-device": "device-refused",
  busy: "busy",
} as const;

export function clientsRead(state: Failure | "loading") {
  return readState(
    clients,
    state,
    state === "loading"
      ? ["web.clients.loading-kin-clients-loadfailed", "phone.clients.loading"]
      : [
          `phone.clients.list-failed-${mobileFailure[state]}`,
          ...(state === "busy"
            ? [
                "web.kin-work-parts.load-failed:error-retry",
                "web.work-shared-parts-notices-load-failed.failed-failure-retry",
              ]
            : []),
        ],
  );
}

export function projectsRead(state: Failure | "loading") {
  return readState(
    projects,
    state,
    state === "loading" ? ["web.clients.loading-kin-projects-loadfailed"] : [],
  );
}

export function tasksRead(state: Failure | "loading") {
  return readState(
    tasks,
    state,
    state === "loading"
      ? ["web.tasks.loading-kin-work-load-failed", "phone.tasks.loading"]
      : [`phone.tasks.list-failed-${mobileFailure[state]}`],
  );
}

export function entriesRead(state: Failure | "loading") {
  return readState(
    entries,
    state,
    state === "loading"
      ? ["web.one-list.loading-state-loading", "web.one-list.loading-kin-lists-entriesfailed"]
      : [],
  );
}

export function clientRead(state: Exclude<Failure, "refused-device"> | "loading") {
  return readState(clientPage, state, [
    state === "loading"
      ? "web.clients.loading-kin-client-gone"
      : `web.clients.failed-kin-client-failed-title.${state}`,
  ]);
}

export function projectRead(state: Exclude<Failure, "refused-device"> | "loading") {
  return readState(
    projectPage,
    state,
    state === "loading"
      ? ["web.project-page.loading-kin-project-gone", "phone.project.loading"]
      : [
          `web.project-page.failed-kin-project-failed-title.${state}`,
          ...(state === "offline" ? ["phone.project.failed"] : []),
        ],
  );
}

export const taskLoading = () =>
  readState(taskRecord, "loading", [
    "web.task-record-sheet.loading-state-tag-loading",
    "web.task-record-sheet.loading",
    "phone.task.loading",
  ]);
