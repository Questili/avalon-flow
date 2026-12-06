import { phoneOrg, phoneWork, type ReadSurface } from "./read-states.ts";

export const clients = {
  name: "clients",
  title: "Clients",
  method: "kin.work.parties",
  open: { web: "clients", phone: `${phoneWork}?show=clients` },
  what: "Couldn't load your clients",
  failedId: "web.clients.failed-kin-clients-loadfailed",
} satisfies ReadSurface;

export const projects = {
  name: "projects",
  title: "Projects",
  method: "kin.work.projects",
  open: { web: "clients?tab=projects", phone: `${phoneWork}?show=clients (Clients → Projects)` },
  what: "Couldn't load your projects",
  failedId: "web.clients.failed-kin-projects-loadfailed",
} satisfies ReadSurface;

export const clientPage = {
  name: "client-page",
  title: "Client",
  method: "kin.work.party",
  open: { web: "clients?client=C-1", phone: `${phoneOrg}/clients/C-1` },
  what: "Couldn't load this client",
} satisfies ReadSurface;

export const projectPage = {
  name: "project-page",
  title: "Project",
  method: "kin.work.project",
  open: { web: "clients?project=P-1", phone: `${phoneOrg}/projects/P-1` },
  what: "Couldn't load this project",
} satisfies ReadSurface;

export const tasks = {
  name: "tasks",
  title: "Tasks",
  method: "kin.work.list",
  match: { byMove: true },
  open: { web: "tasks", phone: `${phoneWork}?show=tasks` },
  what: "Couldn't load tasks",
  failedId: "web.tasks.failed-kin-work-load-failed",
} satisfies ReadSurface;

export const entries = {
  name: "list-entries",
  title: "Entries",
  method: "kin.work.list",
  match: { list: "quotes" },
  open: { web: "list/quotes", phone: `${phoneOrg}/lists/quotes` },
  what: "Couldn't load this list",
  failedId: "web.one-list.failed-kin-lists-entriesfailed",
} satisfies ReadSurface;

export const taskRecord = {
  name: "task-record",
  title: "Task",
  method: "kin.work.get",
  match: { key: "W-1" },
  open: { web: "tasks?task=W-1", phone: `${phoneWork}/W-1` },
  what: "Couldn't load this task",
} satisfies ReadSurface;
