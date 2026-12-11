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
  expect(kinTaskPageTyped(null, "Send the mockups")).toBe(true);
  expect(kinTaskPageTyped({ ...words, notes: "Use the clinic colours", from: words }, "")).toBe(
    true,
  );
  expect(kinTaskPageTyped(null, "   ")).toBe(false);
  expect(kinTaskPageTyped({ ...words, from: words }, "")).toBe(false);
  expect(page).toContain("useKinAskBeforeDiscard(kinTaskPageTyped(");
});

it("keeps the native Back on a task page, so the iOS swipe-back can start and ask", () => {
  // A guarded Back hides UIKit's back button, and with it UIKit never starts the edge swipe.
  expect(page).not.toMatch(/\bguardBack\b/);
});
