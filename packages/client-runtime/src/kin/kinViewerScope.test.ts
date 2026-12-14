import { describe, expect, it } from "vite-plus/test";

import { kinNothingOwed, kinNothingShown, kinScopeNote, kinViewerScope } from "./kinViewerScope.ts";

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
    expect(kinNothingShown("money", member)?.title).toBe("Nothing shared with you");
    expect(kinNothingOwed(member)).toContain("The owner or a co-owner decides");
    // Before the host has said who this is, never overclaim.
    expect(kinNothingShown("clients", kinViewerScope(null))?.title).toBe("No clients you can see");
  });

  it("names team figures on Money only to someone with Can see Money", () => {
    const projects = ["Invented launch", "Invented app"];
    expect(kinScopeNote("money", kinViewerScope(me("member")))).toBe(
      "Only figures shared with the team.",
    );
    expect(kinScopeNote("money", kinViewerScope(me("member", projects)))).toBe(
      "Only figures shared with the team, and money filed under Invented launch and Invented app.",
    );
    const leadOnly = kinViewerScope(me("member", projects, false));
    expect(kinScopeNote("money", leadOnly)).toBe(
      "Only money filed under Invented launch and Invented app.",
    );
    expect(kinNothingShown("money", leadOnly)?.detail).toBe(
      "Money filed under Invented launch and Invented app shows here. There is none yet.",
    );

    // The names join in the reader's language, not English "and".
    expect(kinScopeNote("money", leadOnly, undefined, "fr")).toBe(
      "Only money filed under Invented launch et Invented app.",
    );
    expect(kinNothingShown("money", leadOnly, undefined, "de")?.detail).toBe(
      "Money filed under Invented launch und Invented app shows here. There is none yet.",
    );
  });
});
