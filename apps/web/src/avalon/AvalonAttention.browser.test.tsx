import {
  avalonNotNowUntil,
  type AvalonAttentionRow,
} from "@t3tools/client-runtime/avalon/avalonAttention";
import { EnvironmentId, AvalonOrgId, AvalonRecordKey } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const NOW = Date.UTC(2026, 10, 20, 9);

vi.mock(import("./useAvalonClock"), async (importOriginal) => ({
  ...(await importOriginal()),
  useNowMinuteMs: () => NOW,
}));
vi.mock(import("./useAvalonAttention"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonAskAbout: () => () => null,
}));

import "~/index.css";
import { render } from "../../test/render";
import { AvalonAttentionItem } from "./AvalonAttention";

const target = { environmentId: EnvironmentId.make("env-1"), orgId: AvalonOrgId.make("org-1") };
const deal = AvalonRecordKey.make("DL-4");
const row = (whatsNext: AvalonRecordKey | null): AvalonAttentionRow => ({
  id: "deal_no_next_step:DL-4:1",
  factKey: "deal_no_next_step:DL-4:1",
  title: "Stock and orders system",
  detail: "Stock and orders system for Corran Tiles has no next step.",
  about: "DL-4 · Corran Tiles",
  urgent: false,
  open: { type: "record", key: deal },
  agentId: null,
  askDraft: "",
  handled: null,
  money: false,
  record: deal,
  whatsNext,
});
const handler = () => ({
  busy: null,
  problem: null,
  aside: vi.fn(async () => true),
  send: vi.fn(async () => true),
});

describe("a deal with no next step in Needs you", () => {
  it("offers What's next?, which opens the deal, and Not now, its own hold for two weeks", async () => {
    const onOpen = vi.fn();
    const answers = handler();
    await using _screen = await render(
      <ul>
        <AvalonAttentionItem
          {...target}
          row={row(deal)}
          handler={answers as never}
          onOpen={onOpen}
        />
      </ul>,
    );
    expect(page.getByRole("button", { name: "I've got it" }).elements()).toHaveLength(0);
    await userEvent.click(page.getByRole("button", { name: "What's next?" }));
    expect(onOpen).toHaveBeenCalledWith({ type: "record", key: deal });
    await userEvent.click(page.getByRole("button", { name: "Not now · Dec 4" }));
    expect(answers.aside).toHaveBeenCalledWith(
      deal,
      "set",
      avalonNotNowUntil(new Date(NOW)),
      "deal_no_next_step:DL-4:1",
    );
  });

  it("keeps I've got it on every other row", async () => {
    await using _screen = await render(
      <ul>
        <AvalonAttentionItem
          {...target}
          row={row(null)}
          handler={handler() as never}
          onOpen={vi.fn()}
        />
      </ul>,
    );
    await expect.element(page.getByRole("button", { name: "I've got it" })).toBeVisible();
    expect(page.getByRole("button", { name: "What's next?" }).elements()).toHaveLength(0);
  });

  it("offers Later and Dismiss reminder in the menu, mapping record rows to set-aside and non-record rows to got_it", async () => {
    const answers = handler();
    await using screen = await render(
      <ul>
        <AvalonAttentionItem
          {...target}
          row={row(null)}
          handler={answers as never}
          onOpen={vi.fn()}
        />
      </ul>,
    );
    const trigger = page.getByRole("button", {
      name: "Snooze or dismiss reminder for Stock and orders system",
    });
    await userEvent.click(trigger);
    await expect.element(page.getByRole("menuitem", { name: "Later · just for me" })).toBeVisible();
    await expect.element(page.getByRole("menuitem", { name: "Dismiss reminder" })).toBeVisible();
    expect(page.getByRole("menuitem", { name: "Snooze until tomorrow" }).elements()).toHaveLength(
      0,
    );
    expect(page.getByRole("menuitem", { name: "Not a problem" }).elements()).toHaveLength(0);

    // Keyboard reach into Later -> Tomorrow uses the set-aside store for a row with a record.
    await userEvent.keyboard("{ArrowDown}{ArrowRight}");
    await expect.element(page.getByRole("menuitem", { name: "Tomorrow · Nov 21" })).toBeVisible();
    await expect.element(page.getByRole("menuitem", { name: "Monday · Nov 23" })).toBeVisible();
    await expect.element(page.getByRole("menuitem", { name: "A week · Nov 27" })).toBeVisible();
    await expect.element(page.getByRole("menuitem", { name: "Pick a day" })).toBeVisible();
    await userEvent.click(page.getByRole("menuitem", { name: "Tomorrow · Nov 21" }));
    expect(answers.aside).toHaveBeenCalledWith(
      deal,
      "set",
      "2026-11-21",
      "deal_no_next_step:DL-4:1",
    );

    // Pick a day on a record row opens the set-aside dialog with "Until I lift it".
    await userEvent.click(trigger);
    await userEvent.click(page.getByRole("menuitem", { name: "Later · just for me" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Pick a day" }));
    await expect.element(page.getByRole("button", { name: "Until I lift it" })).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Set aside" }));
    expect(answers.aside).toHaveBeenCalledWith(
      deal,
      "set",
      "2026-12-20",
      "deal_no_next_step:DL-4:1",
    );

    // Dismiss reminder maps to not_a_problem.
    await userEvent.click(trigger);
    await userEvent.click(page.getByRole("menuitem", { name: "Dismiss reminder" }));
    expect(answers.send).toHaveBeenCalledWith(
      "deal_no_next_step:DL-4:1",
      "not_a_problem",
      undefined,
    );

    // Non-record row: Later -> Tomorrow uses got_it with that day, and Pick a day has no "Until I lift it".
    const plainAnswers = handler();
    const plainRow: AvalonAttentionRow = {
      ...row(null),
      id: "budget_over:BUD-1",
      factKey: "budget_over:BUD-1",
      title: "Cloud spend",
      record: null,
      open: { type: "money" },
    };
    await screen.rerender(
      <ul>
        <AvalonAttentionItem
          {...target}
          row={plainRow}
          handler={plainAnswers as never}
          onOpen={vi.fn()}
        />
      </ul>,
    );
    const plainTrigger = page.getByRole("button", {
      name: "Snooze or dismiss reminder for Cloud spend",
    });
    await userEvent.click(plainTrigger);
    await userEvent.click(page.getByRole("menuitem", { name: "Later · just for me" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Tomorrow · Nov 21" }));
    expect(plainAnswers.send).toHaveBeenCalledWith("budget_over:BUD-1", "got_it", "2026-11-21");

    await userEvent.click(plainTrigger);
    await userEvent.click(page.getByRole("menuitem", { name: "Later · just for me" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Pick a day" }));
    expect(page.getByRole("button", { name: "Until I lift it" }).elements()).toHaveLength(0);
    await userEvent.click(page.getByRole("button", { name: "Later" }));
    expect(plainAnswers.send).toHaveBeenCalledWith("budget_over:BUD-1", "got_it", "2026-12-20");
  });
});
