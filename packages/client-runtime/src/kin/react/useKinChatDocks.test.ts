import type { KinMessage, KinPersonId, KinWidget } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { kinChatDocks, kinDockPosition } from "./useKinChatDocks.ts";

const POSTED = "2026-11-08T09:00:00.000Z";
const NOW = Date.parse(POSTED) + 60_000;
const meera = "meera" as KinPersonId;

const card = (id: string, messageId: string, overrides: Record<string, unknown> = {}) =>
  ({
    orgId: "org",
    chatId: "chat",
    widgetId: id,
    messageId,
    widgetClass: "native",
    type: "choice",
    revision: 1,
    state: {
      question: `Question ${id}?`,
      detail: null,
      options: [
        { optionId: "yes", label: "Go ahead", kind: "yes" },
        { optionId: "no", label: "Not now", kind: "no" },
      ],
      answer: null,
    },
    source: null,
    feed: null,
    awaiting: [meera],
    pinnedAt: null,
    closedAt: null,
    updatedAt: POSTED,
    ...overrides,
  }) as unknown as KinWidget;

const mail = (id: string, messageId: string) =>
  card(id, messageId, {
    state: {
      question: "Send this?",
      detail: null,
      options: [
        { optionId: "yes", label: "Confirm", kind: "yes" },
        { optionId: "no", label: "Cancel", kind: "no" },
      ],
      answer: null,
      send: {
        service: "Gmail",
        action: "email",
        from: "meera@ambermill.example",
        to: ["anita@orbitdental.example"],
        cc: [],
        subject: "Invoice",
        body: "Attached.",
        attachments: [],
        outcome: null,
      },
    },
  });

const messages = [
  { messageId: "m1", seq: 1 },
  { messageId: "m2", seq: 2 },
  { messageId: "m3", seq: 3 },
  { messageId: "m4", seq: 4 },
] as unknown as ReadonlyArray<Pick<KinMessage, "messageId" | "seq">>;

describe("kinChatDocks", () => {
  const widgets = [
    mail("w-mail", "m3"),
    card("w-old", "m1"),
    card("w-closed", "m2", { closedAt: POSTED }),
    card("w-theirs", "m4", { awaiting: ["rhea"] }),
    { ...card("w-task", "m2"), type: "task" } as KinWidget,
  ];

  it("docks the open cards that ask the viewer, oldest first, a send card as an approval", () => {
    const docks = kinChatDocks({ widgets, messages, viewerPersonId: meera, nowMs: NOW });
    expect(docks.map((item) => [item.widget.widgetId, item.kind])).toEqual([
      ["w-old", "question"],
      ["w-mail", "approval"],
    ]);
    expect(docks[1]?.inline.content.editable?.subject).toBe("Invoice");
    expect(kinChatDocks({ widgets, messages, viewerPersonId: null, nowMs: NOW })).toEqual([]);
  });

  it("steps 1 of N, and moves on to the oldest still waiting once the shown one is answered", () => {
    const docks = kinChatDocks({ widgets, messages, viewerPersonId: meera, nowMs: NOW });
    expect(kinDockPosition(docks, null)).toMatchObject({ index: 0, label: "1 of 2" });
    expect(kinDockPosition(docks, "w-mail")).toMatchObject({ index: 1, label: "2 of 2" });
    const left = docks.filter((item) => item.widget.widgetId !== "w-mail");
    expect(kinDockPosition(left, "w-mail")).toMatchObject({ index: 0, label: null });
    expect(kinDockPosition([], "w-mail")).toEqual({ index: -1, item: null, label: null });
  });
});
