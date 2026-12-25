import type { AvalonEngineDraftCard, AvalonEngineStarter } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { avalonReadyMade } from "./readyMade.ts";

const starter = (space: string, status: AvalonEngineStarter["status"]): AvalonEngineStarter => ({
  space,
  name: space,
  summary: `${space} summary`,
  kinds: [],
  roles: [],
  needs: [],
  status,
});

const draft = (draftId: string): AvalonEngineDraftCard => ({
  draftId,
  name: draftId,
  changes: false,
});

describe("avalonReadyMade", () => {
  it("reports no choices when nothing is listed (empty, loading, or all live)", () => {
    expect(avalonReadyMade([])).toEqual({ drafts: [], offered: [], hasChoices: false });
    expect(avalonReadyMade([starter("tasks", "live")])).toEqual({
      drafts: [],
      offered: [],
      hasChoices: false,
    });
  });

  it("reports choices for offered starters or drafts, and keeps them when a draft matches an offered starter", () => {
    const onlyDraft = avalonReadyMade([], [draft("bookings")]);
    expect(onlyDraft.hasChoices).toBe(true);
    expect(onlyDraft.drafts.map((one) => one.draftId)).toEqual(["bookings"]);

    const loaded = avalonReadyMade(
      [starter("tasks", "live"), starter("bookings", "draft")],
      [draft("bookings"), draft("custom")],
    );
    expect(loaded.hasChoices).toBe(true);
    expect(loaded.offered.map((one) => one.space)).toEqual(["bookings"]);
    expect(loaded.drafts.map((one) => one.draftId)).toEqual(["custom"]);
  });
});
