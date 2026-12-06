import { KIN_TASKS_KEY_PATH } from "@t3tools/contracts";
import { answer, tap, type } from "./fixtures.ts";

export const keyLabel = "Paper catalogue workstation";
const key = {
  sessionId: "session_settings_demo",
  personId: "person_settings_demo",
  label: keyLabel,
  createdAt: "2026-12-01T09:00:00.000Z",
  expiresAt: "2027-12-01T09:00:00.000Z",
  lastUsedAt: null,
  canRevoke: true,
  reach: "tasks",
};

export const keysListed = answer("kin.tasksKeys.list", {
  keys: [key],
  origin: "https://host.paper.example",
});
export const dummyKeyIssued = answer("kin.tasksKeys.issue", {
  key,
  secret: "not-a-real-key-settings-proof",
  path: KIN_TASKS_KEY_PATH,
  origin: "https://host.paper.example",
});

export const expandKeys = tap(
  'css=section[aria-label="Coding agent keys"] button:has-text("Show")',
);
export const makeKey = [
  expandKeys,
  tap("Make a key"),
  type("What is it for?", keyLabel),
  tap("Make key"),
];
