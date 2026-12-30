import type { AvalonSpaceField, AvalonSpaceListBlock } from "@t3tools/contracts/avalonSpace";
import { describe, expect, it } from "vite-plus/test";

import { avalonSpaceCalendarField } from "./avalonSpaceBlocks.ts";

const FIELDS: ReadonlyArray<AvalonSpaceField> = [
  { name: "title", label: "Title", kind: "text", writes: true },
  {
    name: "state",
    label: "Stage",
    kind: "choice",
    writes: true,
    options: [{ id: "open", name: "Open" }],
  },
  { name: "owner", label: "Owner", kind: "person", writes: false },
  { name: "due", label: "Due", kind: "date", writes: false },
  { name: "start", label: "Start", kind: "date", writes: false },
];

const listBlock = (overrides: Partial<AvalonSpaceListBlock> = {}): AvalonSpaceListBlock =>
  ({
    type: "list",
    id: "tasks",
    layout: "rows",
    source: { list: "work" },
    columns: ["title", "state", "owner", "due"],
    ...overrides,
  }) as AvalonSpaceListBlock;

describe("avalonSpaceBlocks", () => {
  it("picks the calendar date field from dateField, columns, due, then first date field", () => {
    expect(
      avalonSpaceCalendarField(
        listBlock({ layout: "calendar", dateField: "start", columns: ["title", "due"] }),
        FIELDS,
      )?.name,
    ).toBe("start");
    expect(avalonSpaceCalendarField(listBlock({ columns: ["title", "start"] }), FIELDS)?.name).toBe(
      "start",
    );
    expect(avalonSpaceCalendarField(listBlock({ columns: ["title"] }), FIELDS)?.name).toBe("due");
    expect(
      avalonSpaceCalendarField(
        listBlock({ columns: ["title"] }),
        FIELDS.filter((one) => one.name !== "due"),
      )?.name,
    ).toBe("start");
  });
});
