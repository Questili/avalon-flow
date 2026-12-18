import { describe, expect, it } from "vite-plus/test";

import {
  kinMoneyNothingShown,
  kinNothingOwed,
  kinNothingShown,
  kinScopeNote,
  kinViewerScope,
} from "./kinViewerScope.ts";

const me = (
  access: "owner" | "co_owner" | "member",
  leads: ReadonlyArray<string> = [],
  money = true,
) =>
  ({
    access,
    places: { clients: true, docs: true, money },
    leads: leads.map((title, index) => ({ recordId: `p${index}`, key: `P-${index}`, title })),
  }) as unknown as Parameters<typeof kinViewerScope>[0];

describe("kinViewerScope", () => {
  it("says an empty place is empty only to the owner level, and to anyone else what they can see", () => {
    for (const access of ["owner", "co_owner"] as const) {
      const scope = kinViewerScope(me(access));
      expect(kinScopeNote("money", scope)).toBeNull();
      expect(kinNothingShown("money", scope)).toBeNull();
      expect(kinNothingOwed(scope)).toBe("Nobody owes you anything right now.");
    }
    const member = kinViewerScope(me("member"));
    expect(kinNothingShown("money", member)?.title).toBe("Nothing here");
    expect(kinNothingOwed(member)).toContain("An owner decides");
    // Before the host has said who this is, never overclaim.
    expect(kinNothingShown("clients", kinViewerScope(null))?.title).toBe("No clients you can see");
  });

  it("promises no project's money to its lead: leading is a label", () => {
    const lead = kinViewerScope(me("member", ["Invented launch"], false));
    expect(lead.money).toBe(false);
    expect(kinScopeNote("money", lead)).toBe("Only figures shared with the team.");
    expect(kinNothingShown("money", lead)?.detail).toBe(
      "An owner shares invoices, payments and expenses with the team. None are shared yet.",
    );
  });

  it("names a Money teammate's projects, and tells a books keeper only what stays hidden", () => {
    const member = kinViewerScope(me("member", ["Invented launch"]));
    expect(kinScopeNote("money", member)).toBe("Figures shared with you and from your projects.");
    expect(kinMoneyNothingShown(member, false)).toEqual({
      title: "Nothing here",
      detail: "Figures shared with you or from your projects show here.",
    });
    expect(kinMoneyNothingShown(member, true)).toEqual({
      title: "Nothing to show yet",
      detail: "Labelled entries and bank rows stay with the owners.",
    });
    // The owner level keeps its own words, books or not.
    expect(kinMoneyNothingShown(kinViewerScope(me("owner")), true)).toBeNull();
  });
});
