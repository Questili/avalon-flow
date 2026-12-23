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
  it("shows presence, plain-word diff, translated problem places and per-problem fix asks", async () => {
    const onFixOne = vi.fn();
    const onFixAll = vi.fn();
    const problems = [
      {
        place: "kinds.visits.rules.no_overlap",
        say: "Two visits can overlap on the same slot.",
        fits: ["Add unique over slot"],
        steps: ["Add first visit", "Add second visit at same time"],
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
          joinedCheck={false}
          busy={false}
          online
          mayPublish
          zone="UTC"
          problem={null}
          onCheck={() => undefined}
          onFixOne={onFixOne}
          onFixAll={onFixAll}
          onClarifyAnswer={null}
          onOpenLive={() => undefined}
          onConnect={vi.fn()}
          onPublish={() => undefined}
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

    await userEvent.click(screen.getByRole("button", { name: "Ask to fix", exact: true }));
    expect(onFixOne).toHaveBeenCalledWith(problems[0]);

    await userEvent.click(screen.getByRole("button", { name: "Ask to fix this" }));
    expect(onFixAll).toHaveBeenCalledOnce();
  });

  it("gates publish on worked-example answer, sends optional why note, and offers Chief recovery on mismatch", async () => {
    const onPublish = vi.fn();
    const onClarify = vi.fn();
    const card: AvalonEnginePublishCard = {
      draftId: "bookings",
      checkId: "chk-1",
      name: "Bookings",
      lines: ["Staff will see some visits (but not fee).", "Adds room field to visits."],
      question: {
        ask: "After two visits are completed, how many remain open?",
        answers: ["0", "1", "2"],
      },
      can: {
        sees: "Owners, Asha (Staff).",
        itself: ["Tells you when a visit is late."],
        connects: [{ need: "mail", label: "mail", ready: false }],
      },
    };
    const onConnect = vi.fn();
    await using screen = await render(
      <div className="bg-background p-4 text-foreground">
        <EnginePublish
          card={card}
          first={false}
          busy={false}
          online
          mayPublish
          statesChecked={420}
          problem="This Space comes to a different answer. Say what it should be, and your agent will change it."
          onClarifyAnswer={onClarify}
          onConnect={onConnect}
          onPublish={onPublish}
        />
      </div>,
    );

    const publishButton = screen.getByRole("button", { name: "Put this version live" });
    await expect.element(publishButton).toBeDisabled();
    await expect.element(screen.getByText("Tells you when a visit is late.")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Connect mail" }));
    expect(onConnect).toHaveBeenCalledOnce();
    await expect.element(screen.getByText(/Tried in 420 situations/)).toBeVisible();

    await userEvent.click(screen.getByRole("radio", { name: "0" }));
    await userEvent.type(
      screen.getByLabelText("Note for version history (optional)"),
      "Track room per visit",
    );
    await expect.element(publishButton).toBeEnabled();
    await userEvent.click(publishButton);
    expect(onPublish).toHaveBeenCalledWith(card, "0", "Track room per visit");

    await userEvent.click(screen.getByRole("button", { name: "Tell Chief of staff" }));
    expect(onClarify).toHaveBeenCalledWith(
      "After two visits are completed, how many remain open?",
      "0",
    );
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
