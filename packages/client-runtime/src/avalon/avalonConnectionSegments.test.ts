import type { AvalonConnectionsView, AvalonMyMailbox } from "@t3tools/contracts/avalonConnections";
import { describe, expect, it } from "vite-plus/test";

import {
  avalonBrokenFirst,
  avalonBrokenSegments,
  avalonConnectionSegmentAt,
  avalonTeamConnectionsEmpty,
} from "./avalonConnectionSegments.ts";

describe("the segments of Connections", () => {
  it("marks a segment with a problem in it, and never counts the reader's own as a teammate's", () => {
    const lapsed = { personId: "rhea", connectionId: "c1", account: null, state: "needs_sign_in" };
    const view = { connections: [], mailboxes: [lapsed], theirs: [] };
    const broken = (me: string | null) => [
      ...avalonBrokenSegments(view as unknown as AvalonConnectionsView, null, me),
    ];
    expect(broken("rhea")).toEqual([]);
    expect(broken("zoya")).toEqual(["team"]);
    const mine = {
      mailbox: null,
      services: [],
      signInAddress: "",
      keyConnections: [{ connectionId: "c2", state: "error" }],
    } as unknown as AvalonMyMailbox;
    expect([...avalonBrokenSegments(null, mine, "rhea")]).toEqual(["mine"]);
  });

  it("puts what needs a person first and keeps the rest in order", () => {
    const states = ["active", "needs_review", "active", "error"] as const;
    expect(
      avalonBrokenFirst(states.map((state, id) => ({ id, state }))).map((one) => one.id),
    ).toEqual([3, 1, 0, 2]);
  });

  it("says nobody connected anything only to an owner, who is the one told", () => {
    expect(avalonTeamConnectionsEmpty(true)).toBe(
      "No teammate has connected mail or a service of their own yet.",
    );
    expect(avalonTeamConnectionsEmpty(false)).toBe("Only owners see what teammates connected.");
  });

  it("finds the segment a settings search lands in", () => {
    expect(avalonConnectionSegmentAt("avalon-own-mail")).toBe("mine");
    expect(avalonConnectionSegmentAt("avalon-github")).toBe("company");
    expect(avalonConnectionSegmentAt("")).toBeNull();
  });
});
