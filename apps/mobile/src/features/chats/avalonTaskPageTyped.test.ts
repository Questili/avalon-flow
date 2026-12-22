import * as NodeFS from "node:fs";
import * as NodeURL from "node:url";
import {
  EnvironmentId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonRecordId,
  type AvalonRecordDetail,
} from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { avalonTaskLeftFor } from "./state/avalonTaskLeft";
import { avalonTaskPageFields, avalonTaskPageTyped } from "./avalonTaskPageTyped";

const page = NodeFS.readFileSync(
  NodeURL.fileURLToPath(new URL("./AvalonWorkItemScreen.tsx", import.meta.url)),
  "utf8",
);
const words = { title: "Design the booking flow screens", notes: "" };

it("asks before leaving a task page with a step typed, as with an edited title or brief", () => {
  const shown = { editShown: true, stepShown: true };
  expect(avalonTaskPageTyped(null, "Send the mockups", shown)).toBe(true);
  expect(
    avalonTaskPageTyped({ ...words, notes: "Use the clinic colours", from: words }, "", shown),
  ).toBe(true);
  expect(avalonTaskPageTyped(null, "   ", shown)).toBe(false);
  expect(avalonTaskPageTyped({ ...words, from: words }, "", shown)).toBe(false);
  expect(page).toMatch(/useAvalonAskBeforeDiscard\(\s*avalonTaskPageTyped\(/);
});

it("doesn't ask for a step typed into a field no longer drawn, nor on leaving the task", () => {
  expect(avalonTaskPageTyped(null, "Send the mockups", { editShown: true, stepShown: false })).toBe(
    false,
  );
  // Leaving the task goes back unasked: the reader may no longer see what they typed.
  expect(page).toMatch(/leaveUnasked\(\);\s*back\(\);/);
});

it("doesn't ask once the task is gone, nor for a step where the host keeps none", () => {
  const edited = { ...words, title: "Design the booking screens", from: words };
  const gone = avalonTaskPageFields(null, true);
  expect(gone).toEqual({ editShown: false, stepShown: false });
  expect(avalonTaskPageTyped(edited, "Send the mockups", gone)).toBe(false);
  const task = { list: undefined, checklist: [], can: { edit: true } } as const;
  expect(avalonTaskPageFields(task, true)).toEqual({ editShown: true, stepShown: true });
  expect(avalonTaskPageFields({ ...task, checklist: undefined }, true).stepShown).toBe(false);
  expect(avalonTaskPageFields(task, false).stepShown).toBe(false);
  expect(avalonTaskPageFields({ ...task, can: { edit: false } }, true).stepShown).toBe(false);
  expect(page).toMatch(
    /avalonTaskPageFields\(state\._tag === "ready" \? state\.item : null, canChange\)/,
  );
});

it("keeps the native Back on a task page, so the iOS swipe-back can start and ask", () => {
  // A guarded Back hides UIKit's back button, and with it UIKit never starts the edge swipe.
  expect(page).not.toMatch(/\bguardBack\b/);
});

it("never offers a previous viewer's Leave undo or restores membership over a newer edit", () => {
  const target = { environmentId: EnvironmentId.make("host"), orgId: AvalonOrgId.make("team") };
  const viewer = AvalonPersonId.make("rhea");
  const who = { _tag: "person", personId: viewer } as const;
  const undo = { type: "alsoOn", said: "back", who, alsoOn: [who] } as const;
  const key = "W-1";
  const recordId = AvalonRecordId.make("task");
  const left = { ...target, viewer, key, recordId, rev: 3, undo, text: "You left the task." };
  let answer = { key, recordId, rev: 3 } as AvalonRecordDetail;
  const answers = { get: () => answer, put: () => {} };
  expect(avalonTaskLeftFor(left, target, viewer, true, answers, [])?.undo).toBe(undo);
  expect(
    avalonTaskLeftFor(left, target, AvalonPersonId.make("zoya"), true, answers, []),
  ).toBeNull();
  expect(avalonTaskLeftFor(left, target, viewer, false, answers, [])?.undo).toBeNull();
  const newer = { ...answer, rev: 4 };
  expect(avalonTaskLeftFor(left, target, viewer, true, answers, [newer])).toBeNull();
  answer = newer;
  expect(avalonTaskLeftFor(left, target, viewer, true, answers, [])).toBeNull();
});
