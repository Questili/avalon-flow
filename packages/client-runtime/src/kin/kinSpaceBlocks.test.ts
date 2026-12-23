import type { KinSpaceField, KinSpaceListBlock } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { kinSpaceCalendarField } from "./kinSpaceBlocks.ts";

const FIELDS: ReadonlyArray<KinSpaceField> = [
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

const listBlock = (overrides: Partial<KinSpaceListBlock> = {}): KinSpaceListBlock =>
  ({
    type: "list",
    id: "tasks",
    layout: "rows",
    source: { list: "work" },
    columns: ["title", "state", "owner", "due"],
    ...overrides,
  }) as KinSpaceListBlock;

describe("kinSpaceBlocks", () => {
  it("picks the calendar date field from dateField, columns, due, then first date field", () => {
    expect(
      kinSpaceCalendarField(
        listBlock({ layout: "calendar", dateField: "start", columns: ["title", "due"] }),
        FIELDS,
      )?.name,
    ).toBe("start");
    expect(kinSpaceCalendarField(listBlock({ columns: ["title", "start"] }), FIELDS)?.name).toBe(
      "start",
    );
    expect(kinSpaceCalendarField(listBlock({ columns: ["title"] }), FIELDS)?.name).toBe("due");
    expect(
      kinSpaceCalendarField(
        listBlock({ columns: ["title"] }),
        FIELDS.filter((one) => one.name !== "due"),
      )?.name,
    ).toBe("start");
  });
});
