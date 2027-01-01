import "../../avalonButtonsStood.testkit";
import { AVALON_DRAFT_OWNER } from "@t3tools/client-runtime/avalon/engine/drafts";
import type {
  AvalonEngineDraftView,
  AvalonEnginePublishCard,
} from "@t3tools/contracts/avalonEngine";
import type { AvalonEngineDraftStudio } from "@t3tools/contracts/avalonEngineBuild";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../../test/render";
import { EngineChangeWaits, EnginePublish } from "../EngineChangeCard";
import { EngineDraftFrame } from "../EngineDraft";
import { DraftRoleBar } from "./DraftRoleBar";

const BASE_DRAFT: AvalonEngineDraftView = {
  draftId: "bookings",
  space: "bookings",
  body: "space: bookings\nname: Bookings\n",
  rev: 2,
  over: null,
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
  it("shows presence, plain-word diff, and Discard without exposing the checker", async () => {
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
          updatedNotice="Meera Iyer changed this. The sample records started again."
          onDismissUpdated={() => undefined}
          checking={false}
          busy={false}
          online
          mayPublish
          problem={null}
          onOpenLive={() => undefined}
          onConnect={vi.fn()}
          onPublish={() => undefined}
          onDiscard={onDiscard}
        />
      </div>,
    );

    await expect.element(screen.getByText("Meera Iyer is also looking")).toBeVisible();
    await expect.element(screen.getByText(/Meera Iyer changed this/)).toBeVisible();
    await expect.element(screen.getByText("Added room to Visits.")).toBeVisible();
    expect(screen.container.textContent).not.toMatch(
      /Check again|Check it|Ask to fix|Two visits can overlap|floor >|expect:|kinds.visits/,
    );

    // Thrown away only once they said so.
    await userEvent.click(screen.getByRole("button", { name: "Discard" }));
    const ask = screen.getByRole("alertdialog", { name: "Discard this Space?" });
    expect(onDiscard).not.toHaveBeenCalled();
    await userEvent.click(ask.getByRole("button", { name: "Discard" }));
    expect(onDiscard).toHaveBeenCalledOnce();
  });

  it("says what is new, what goes and who can do more, folds the rest, and sends the note", async () => {
    const onPublish = vi.fn();
    const onConnect = vi.fn();
    const onClose = vi.fn();
    const onDiscard = vi.fn();
    const rest = "Adds “room” to visits.";
    const card: AvalonEnginePublishCard = {
      draftId: "bookings",
      checkId: "chk-1",
      name: "Bookings",
      isNew: false,
      lines: ["Takes “desk” off visits.", "Staff can also delete visits.", rest],
      itself: [],
      says: {
        news: ["See visits on a calendar."],
        goes: ["Takes “desk” off visits."],
        who: ["Staff can also delete visits."],
        itself: [],
        rest: [{ about: "Visits", lines: [rest] }],
      },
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
          outs={{ by: "By Meera Iyer", onClose, onDiscard }}
          onConnect={onConnect}
          onPublish={onPublish}
        />
      </div>,
    );

    await expect.element(screen.getByText("By Meera Iyer")).toBeVisible();
    for (const line of [...card.says!.news, ...card.says!.goes, ...card.says!.who])
      await expect.element(screen.getByText(line)).toBeVisible();
    await expect.element(screen.getByText(rest)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "All changes" }));
    await expect.element(screen.getByText(rest)).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "Connect mail" }));
    expect(onConnect).toHaveBeenCalledOnce();
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledOnce();
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Add a note" }));
    await userEvent.type(screen.getByLabelText("Why this change (optional)"), "Track rooms");
    await userEvent.click(screen.getByRole("button", { name: "Update Bookings" }));
    expect(onPublish).toHaveBeenCalledWith(card, "Track rooms");
    expect(onDiscard).not.toHaveBeenCalled();

    const onKeep = vi.fn();
    const starter = { by: null, starter: true, onClose, onDiscard: null, onKeep };
    await screen.rerender(
      <EngineChangeWaits
        outs={starter}
        online
        busy={false}
        say="Checking your records…"
        checked={0.5}
      />,
    );
    await expect.element(screen.getByRole("button", { name: "Close" })).toBeVisible();
    expect(screen.container.querySelectorAll("button")).toHaveLength(1);
    await screen.rerender(
      <EngineChangeWaits
        outs={starter}
        online
        busy={false}
        say="The check could not finish."
        act={{ label: "Try again", run: () => {} }}
      />,
    );
    await expect.element(screen.getByRole("button", { name: "Try again" })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Close" })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "More" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Keep current version" }));
    expect(onKeep).toHaveBeenCalledOnce();
    await screen.rerender(
      <EnginePublish
        card={card}
        busy={false}
        online
        problem={null}
        outs={starter}
        onConnect={onConnect}
        onPublish={onPublish}
      />,
    );
    await expect
      .element(screen.getByRole("button", { name: "Keep current version" }))
      .toBeVisible();
    await expect.element(screen.getByRole("button", { name: "More" })).not.toBeInTheDocument();
    await expect
      .element(screen.getByRole("button", { name: "Work out with an agent" }))
      .not.toBeInTheDocument();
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
