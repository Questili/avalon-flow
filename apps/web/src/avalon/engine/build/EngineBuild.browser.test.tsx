import { AVALON_DRAFT_OWNER } from "@t3tools/client-runtime/avalon/engine/drafts";
import type {
  AvalonEngineDraftStudio,
  AvalonEngineDraftView,
  AvalonEnginePublishCard,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../../test/render";
import { EngineDraftFrame, EnginePublish } from "../EngineDraft";
import { DraftRoleBar } from "./DraftRoleBar";

const BASE_DRAFT: AvalonEngineDraftView = {
  draftId: "bookings",
  space: "bookings",
  body: "space: bookings\nname: Bookings\n",
  rev: 2,
  over: 1,
  name: "Bookings",
  problems: [],
  card: null,
};

const BASE_STUDIO: AvalonEngineDraftStudio = {
  draftId: "bookings",
  rev: 2,
  savedBy: { id: "meera", name: "Meera Iyer" },
  savedAt: Date.parse("2026-12-22T10:00:00Z"),
  roles: [
    { id: AVALON_DRAFT_OWNER, name: "Owner", says: [] },
    {
      id: "staff",
      name: "Staff",
      says: [{ of: "Visits", sees: "only those where staff is them" }],
    },
  ],
  people: [],
  sinceLive: ["Added room to Visits."],
  sinceLast: ["Added room to Visits."],
  sandboxDirty: false,
  viewers: [{ id: "meera", name: "Meera Iyer" }],
};

describe("EngineDraftFrame and DraftRoleBar", () => {
  it("shows presence, plain-word diff, translated problem places, fix asks and Discard", async () => {
    const onFixOne = vi.fn();
    const onFixAll = vi.fn();
    const onDiscard = vi.fn();
    const problems = [
      {
        place: "kinds.visits.rules.no_overlap",
        say: "Two visits can overlap on the same slot.",
        fits: ["Add unique over slot"],
        steps: ["Add first visit", "Add second visit at same time"],
      },
      {
        place: "visits: kinds.visits.values.is_tall",
        say: 'No example would notice if "floor > 2" read "floor >= 2".',
        fits: ["{expect: {mill.is_tall: 1}}"],
      },
    ];
    await using screen = await render(
      <div className="bg-background p-4 text-foreground">
        <EngineDraftFrame
          draft={{ ...BASE_DRAFT, problems }}
          studio={BASE_STUDIO}
          viewers={BASE_STUDIO.viewers}
          updatedNotice="Meera Iyer changed this draft. The sample records started again."
          onDismissUpdated={() => undefined}
          progress={null}
          checking={false}
          busy={false}
          online
          mayPublish
          zone="UTC"
          problem={null}
          onCheck={() => undefined}
          onFixOne={onFixOne}
          onFixAll={onFixAll}
          onOpenLive={() => undefined}
          onConnect={vi.fn()}
          onPublish={() => undefined}
          onDiscard={onDiscard}
        />
      </div>,
    );

    await expect.element(screen.getByText("Meera Iyer is also looking")).toBeVisible();
    await expect.element(screen.getByText(/Meera Iyer changed this draft/)).toBeVisible();
    await expect.element(screen.getByText("Added room to Visits.")).toBeVisible();
    // Place key is translated into plain words, never raw dotted internal keys.
    await expect.element(screen.getByText("Visits · rules (no overlap)")).toBeVisible();
    await expect
      .element(screen.getByText("Two visits can overlap on the same slot."))
      .toBeVisible();
    await expect.element(screen.getByText("Add second visit at same time")).toBeVisible();

    // What the check says in the definition's own terms is the agent's to read.
    await expect.element(screen.getByText("Visits · calculations (is tall)")).toBeVisible();
    await expect.element(screen.getByText(/found something here/)).toBeVisible();
    expect(document.body.textContent).not.toMatch(/floor >|expect:/);

    await userEvent.click(screen.getByRole("button", { name: "Ask to fix", exact: true }).first());
    expect(onFixOne).toHaveBeenCalledWith(problems[0]);

    await userEvent.click(screen.getByRole("button", { name: "Ask to fix all" }));
    expect(onFixAll).toHaveBeenCalledOnce();

    // Thrown away only once they said so.
    await userEvent.click(screen.getByRole("button", { name: "Discard" }));
    const ask = screen.getByRole("alertdialog", { name: "Discard these changes?" });
    expect(onDiscard).not.toHaveBeenCalled();
    await userEvent.click(ask.getByRole("button", { name: "Discard" }));
    expect(onDiscard).toHaveBeenCalledOnce();
  });

  it("says what an update changes, links what it needs, and sends the note with one tap", async () => {
    const onPublish = vi.fn();
    const onConnect = vi.fn();
    const card: AvalonEnginePublishCard = {
      draftId: "bookings",
      checkId: "chk-1",
      name: "Bookings",
      isNew: false,
      lines: ["Tells you when a visit is late.", "Adds room to visits."],
      itself: [],
      connects: [{ need: "mail", label: "mail", ready: false }],
    };
    await using screen = await render(
      <div className="bg-background p-4 text-foreground">
        <EnginePublish
          card={card}
          busy={false}
          online
          mayPublish
          problem={null}
          onConnect={onConnect}
          onPublish={onPublish}
        />
      </div>,
    );

    await expect.element(screen.getByText("Update Bookings?")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Connect mail" }));
    expect(onConnect).toHaveBeenCalledOnce();
    await userEvent.type(screen.getByLabelText("Why this change (optional)"), "Track rooms");
    await userEvent.click(screen.getByRole("button", { name: "Update", exact: true }));
    expect(onPublish).toHaveBeenCalledWith(card, "Track rooms");
  });

  it("switches roles and enables Reset sample records only when sandbox is dirty", async () => {
    const onRole = vi.fn();
    const onReset = vi.fn();
    await using screen = await render(
      <div className="bg-background p-4 text-foreground">
        <DraftRoleBar
          roles={BASE_STUDIO.roles}
          role={AVALON_DRAFT_OWNER}
          onRole={onRole}
          dirty
          onReset={onReset}
          interactive
        />
      </div>,
    );

    await userEvent.click(screen.getByRole("button", { name: "Staff" }));
    expect(onRole).toHaveBeenCalledWith("staff");

    await userEvent.click(screen.getByRole("button", { name: "Reset sample records" }));
    expect(onReset).toHaveBeenCalledOnce();
  });
});
