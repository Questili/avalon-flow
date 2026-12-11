import * as NodeFS from "node:fs";
import * as NodeURL from "node:url";
import { expect, it } from "vite-plus/test";

import { kinTaskPageTyped } from "./kinTaskPageTyped";

const page = NodeFS.readFileSync(
  NodeURL.fileURLToPath(new URL("./KinWorkItemScreen.tsx", import.meta.url)),
  "utf8",
);
const words = { title: "Design the booking flow screens", notes: "" };

it("asks before leaving a task page with a step typed, as with an edited title or brief", () => {
  const shown = { stepShown: true };
  expect(kinTaskPageTyped(null, "Send the mockups", shown)).toBe(true);
  expect(
    kinTaskPageTyped({ ...words, notes: "Use the clinic colours", from: words }, "", shown),
  ).toBe(true);
  expect(kinTaskPageTyped(null, "   ", shown)).toBe(false);
  expect(kinTaskPageTyped({ ...words, from: words }, "", shown)).toBe(false);
  expect(page).toMatch(/useKinAskBeforeDiscard\(\s*kinTaskPageTyped\(/);
});

it("doesn't ask for a step typed into a field no longer drawn, nor on leaving the task", () => {
  expect(kinTaskPageTyped(null, "Send the mockups", { stepShown: false })).toBe(false);
  // Leaving the task goes back unasked: the reader may no longer see what they typed.
  expect(page).toMatch(/leaveUnasked\(\);\s*back\(\);/);
});

it("keeps the native Back on a task page, so the iOS swipe-back can start and ask", () => {
  // A guarded Back hides UIKit's back button, and with it UIKit never starts the edge swipe.
  expect(page).not.toMatch(/\bguardBack\b/);
});
