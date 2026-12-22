import { describe, expect, it } from "vite-plus/test";

import {
  avalonMoneyNothingShown,
  avalonNothingOwed,
  avalonNothingShown,
  avalonScopeNote,
  avalonViewerScope,
} from "./avalonViewerScope.ts";

const me = (
  access: "owner" | "co_owner" | "member",
  leads: ReadonlyArray<string> = [],
  money = true,
) =>
  ({
    access,
    places: { clients: true, docs: true, money },
    leads: leads.map((title, index) => ({ recordId: `p${index}`, key: `P-${index}`, title })),
  }) as unknown as Parameters<typeof avalonViewerScope>[0];

describe("avalonViewerScope", () => {
  it("says an empty place is empty only to the owner level, and to anyone else what they can see", () => {
    for (const access of ["owner", "co_owner"] as const) {
      const scope = avalonViewerScope(me(access));
      expect(avalonScopeNote("money", scope)).toBeNull();
      expect(avalonNothingShown("money", scope)).toBeNull();
      expect(avalonNothingOwed(scope)).toBe("Nobody owes you anything right now.");
    }
    const member = avalonViewerScope(me("member"));
    expect(avalonNothingShown("money", member)?.title).toBe("Nothing here");
    expect(avalonNothingOwed(member)).toContain("An owner decides");
    // Before the host has said who this is, never overclaim.
    expect(avalonNothingShown("clients", avalonViewerScope(null))?.title).toBe(
      "No clients you can see",
    );
  });

  it("promises no project's money to its lead: leading is a label", () => {
    const lead = avalonViewerScope(me("member", ["Invented launch"], false));
    expect(lead.money).toBe(false);
    expect(avalonScopeNote("money", lead)).toBe("Only figures shared with the team.");
    expect(avalonNothingShown("money", lead)?.detail).toBe(
      "An owner shares invoices, payments and expenses with the team. None are shared yet.",
    );
  });

  it("names a Money teammate's projects, and tells a books keeper only what stays hidden", () => {
    const member = avalonViewerScope(me("member", ["Invented launch"]));
    expect(avalonScopeNote("money", member)).toBe(
      "Figures shared with you and from your projects.",
    );
    expect(avalonMoneyNothingShown(member, false)).toEqual({
      title: "Nothing here",
      detail: "Figures shared with you or from your projects show here.",
    });
    expect(avalonMoneyNothingShown(member, true)).toEqual({
      title: "Nothing to show yet",
      detail: "Labelled entries and bank rows stay with the owners.",
    });
    // The owner level keeps its own words, books or not.
    expect(avalonMoneyNothingShown(avalonViewerScope(me("owner")), true)).toBeNull();
  });
});
