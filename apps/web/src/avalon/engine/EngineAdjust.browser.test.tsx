import {
  useAvalonAdjustForm,
  useAvalonCheckOnArrival,
} from "@t3tools/client-runtime/avalon/engine/adjustForm";
import { avalonAddStep } from "@t3tools/client-runtime/avalon/engine/adjustEdit";
import type {
  AvalonEngineAdjustPatch,
  AvalonEngineAdjustPreview,
  AvalonEngineAdjustView,
} from "@t3tools/contracts/avalonEngineAdjust";
import { useState } from "react";
import { describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import {
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetPopup,
  SheetTitle,
} from "../../components/ui/sheet";
import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import { EngineAdjustEditor } from "./EngineAdjust";

const SAMPLE_VIEW: AvalonEngineAdjustView = {
  space: "deals",
  name: "Deals",
  version: 1,
  draftWaits: false,
  kinds: [
    {
      kind: "deals",
      one: "Deal",
      many: "Deals",
      add: "New deal",
      posted: false,
      records: 4,
      stages: [
        {
          id: "new",
          label: "New",
          locks: false,
          records: 1,
          pinned: false,
          done: false,
          canReceive: true,
        },
        {
          id: "in_talks",
          label: "In talks",
          locks: false,
          records: 1,
          pinned: false,
          done: false,
          canReceive: true,
        },
        {
          id: "proposal",
          label: "Proposal",
          locks: false,
          records: 2,
          pinned: false,
          done: false,
          canReceive: true,
        },
        {
          id: "deciding",
          label: "Deciding",
          locks: false,
          records: 0,
          pinned: false,
          done: false,
          canReceive: true,
        },
        {
          id: "won",
          label: "Won",
          locks: false,
          records: 0,
          pinned: true,
          pinnedReason: "used by rules or totals",
          done: true,
          canReceive: false,
        },
        {
          id: "lost",
          label: "Lost",
          locks: false,
          records: 0,
          pinned: true,
          pinnedReason: "used by rules or totals",
          done: true,
          canReceive: false,
        },
      ],
      fields: [
        { name: "name", label: "Deal", type: { _tag: "text" }, auto: false, need: true },
        {
          name: "category",
          label: "Category",
          type: {
            _tag: "choice",
            of: [
              { id: "design", label: "Design" },
              { id: "build", label: "Build" },
              { id: "support", label: "Support" },
            ],
          },
          auto: false,
          need: false,
          choices: [
            { id: "design", records: 2, pinned: false },
            { id: "build", records: 1, pinned: false },
            { id: "support", records: 1, pinned: false },
          ],
        },
      ],
      moves: [{ id: "win", label: "Mark won" }],
      numbers: [
        {
          id: "rule:max_seats:0",
          where: "rule",
          name: "max_seats",
          label: "At most 30 seats per deal.",
          say: "At most 30 seats per deal.",
          value: 30,
          unit: "seats",
          formula: "blank(seats) or seats <= 30",
        },
      ],
    },
  ],
  screens: [
    {
      screen: "home",
      label: "Deals",
      blocks: [
        {
          id: "pipeline",
          label: "Pipeline",
          kind: "deals",
          mode: "list",
          shown: ["name", "category", "stage"],
          available: [
            { name: "name", label: "Deal" },
            { name: "category", label: "Category" },
            { name: "stage", label: "Stage" },
            { name: "seats", label: "Seats" },
          ],
        },
      ],
    },
  ],
};

function Harness(props: {
  readonly onPreview: (
    version: number,
    patch: AvalonEngineAdjustPatch,
  ) => Promise<AvalonEngineAdjustPreview>;
  readonly onApply: (version: number, patch: AvalonEngineAdjustPatch) => Promise<boolean>;
  readonly onUndo?: (version: number, backTo: number) => Promise<void>;
}) {
  const [view, setView] = useState(SAMPLE_VIEW);
  const [lastUndo, setLastUndo] = useState<{
    readonly version: number;
    readonly backTo: number;
    readonly summary: ReadonlyArray<string>;
  } | null>(null);

  return (
    <Sheet open>
      <SheetPopup side="right">
        <SheetHeader>
          <SheetTitle className="me-8 wrap-anywhere">Manage Deals</SheetTitle>
          <SheetDescription>
            Only owners can open this. Changes here are for everyone who uses the Space, not just
            you.
          </SheetDescription>
          <ToggleGroup variant="segmented" className="mt-2" value={["settings"]}>
            <Toggle value="people">People</Toggle>
            <Toggle value="settings">Settings</Toggle>
            <Toggle value="versions">Versions</Toggle>
            <Toggle value="status">Status</Toggle>
          </ToggleGroup>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-6 pb-8">
          <EngineAdjustEditor
            key={view.space}
            view={view}
            online
            may
            busy={false}
            problem={null}
            lastUndo={lastUndo}
            onClearUndo={() => setLastUndo(null)}
            onUndo={async (version, backTo) => {
              await props.onUndo?.(version, backTo);
              setView((prev) => ({ ...prev, name: SAMPLE_VIEW.name, version: prev.version + 1 }));
              setLastUndo(null);
            }}
            onPreview={props.onPreview}
            onApply={async (version, patch) => {
              const ok = await props.onApply(version, patch);
              if (ok && patch.name) {
                const nextVersion = version + 1;
                setView((prev) => ({ ...prev, name: patch.name!, version: nextVersion }));
                setLastUndo({
                  version: nextVersion,
                  backTo: version,
                  summary: [`Renames the Space to “${patch.name}”.`],
                });
              }
              return ok;
            }}
          />
        </div>
      </SheetPopup>
    </Sheet>
  );
}

describe("EngineAdjustEditor", () => {
  it("applies display-only edits immediately with undo and asks where records go when removing a stage", async () => {
    const applied: Array<AvalonEngineAdjustPatch> = [];
    let undone = false;

    await using screen = await render(
      <Harness
        onPreview={async (_version, patch) => {
          const removedProposal = patch.kinds?.[0]?.stages?.every((s) => s.id !== "proposal");
          if (removedProposal) {
            const move = patch.kinds?.[0]?.stageMoves?.find((m) => m.from === "proposal");
            return {
              kind: "meaning",
              summary: ["Removes stage “Proposal” and moves its records to “Deciding”."],
              impact: [
                {
                  kind: "deals",
                  kindLabel: "deals",
                  records: 2,
                  say: move
                    ? `2 deals at “Proposal” will move to “${move.to}” when you publish.`
                    : "2 deals are at “Proposal”. Pick where they go.",
                  severity: move ? "move" : "block",
                },
              ],
              problems: [],
              canApply: move !== undefined,
            };
          }
          return {
            kind: "looks",
            summary: [`Renames the Space to “${patch.name ?? "Deals"}”.`],
            impact: [],
            problems: [],
            canApply: true,
          };
        }}
        onApply={async (_version, patch) => {
          applied.push(patch);
          return true;
        }}
        onUndo={async () => {
          undone = true;
        }}
      />,
    );

    await page.viewport(1440, 900);
    document.documentElement.classList.remove("dark");

    // 1. Looks-only rename -> Save -> Undo
    const nameInput = page.getByRole("textbox", { name: "Space name" });
    await userEvent.clear(nameInput);
    await userEvent.type(nameInput, "Sales Deals");
    await userEvent.click(page.getByRole("button", { name: "Icon: squares. Change it" }));
    await userEvent.click(page.getByRole("button", { name: "truck", exact: true }));

    await expect.element(page.getByText("Display only: updates for everyone now")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Save", exact: true }));

    await expect.element(page.getByText("Updated for everyone")).toBeVisible();
    expect(applied[0]).toEqual({ name: "Sales Deals", icon: "truck" });
    await userEvent.click(page.getByRole("button", { name: "Undo" }));
    expect(undone).toBe(true);
    await expect.element(page.getByRole("textbox", { name: "Space name" })).toHaveValue("Deals");

    // 2. Remove Proposal (2 deals) -> shows destination picker & meaning preview -> Review
    await userEvent.click(page.getByRole("button", { name: "Remove Proposal" }));
    await expect.element(page.getByText(/2 deals at “Proposal”\. Move to:/)).toBeVisible();
    await expect.element(page.getByText("Changes how it works: read it first")).toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "Review" }));
    expect(applied.at(-1)?.kinds?.[0]?.stageMoves?.[0]?.from).toBe("proposal");

    // 3. Verify narrow 390px layout doesn't horizontally overflow the sheet container.
    await page.viewport(390, 844);
    const overflow = document.documentElement.scrollWidth > document.documentElement.clientWidth;
    expect(overflow).toBe(false);
    expect(screen.container).toBeTruthy();
  });
});

it("keeps an owner's typing when another owner saves the Space, and says so", async () => {
  const applied: Array<readonly [number, AvalonEngineAdjustPatch]> = [];
  let isRefused = true;
  const editor = (view: AvalonEngineAdjustView, by?: string) => (
    <EngineAdjustEditor
      key={view.space}
      view={view}
      by={by}
      online
      may
      busy={false}
      problem={null}
      lastUndo={null}
      onClearUndo={() => {}}
      onUndo={async () => {}}
      onPreview={async () => ({
        kind: "looks",
        summary: [],
        impact: [],
        problems: [],
        canApply: true,
      })}
      onApply={async (version, patch) => {
        applied.push([version, patch]);
        return !isRefused;
      }}
    />
  );
  await using screen = await render(editor(SAMPLE_VIEW));
  const name = page.getByRole("textbox", { name: "Space name" });
  await userEvent.fill(name, "Sales");
  // Another owner was first, and this one's save is refused before their version is shown here.
  await userEvent.click(page.getByRole("button", { name: "Save", exact: true }));
  expect(applied).toEqual([[1, { name: "Sales" }]]);
  await expect.element(name).toHaveValue("Sales");
  isRefused = false;
  const [kind] = SAMPLE_VIEW.kinds;
  await screen.rerender(
    editor(
      { ...SAMPLE_VIEW, name: "Orders", version: 2, kinds: [{ ...kind!, one: "Order" }] },
      "Meera",
    ),
  );
  await expect.element(name).toHaveValue("Sales");
  await expect
    .element(page.getByRole("textbox", { name: "One", exact: true }))
    .toHaveValue("Order");
  await expect
    .element(page.getByText("Meera changed this Space while you were editing."))
    .toBeVisible();
  await expect.element(page.getByText(/Live now: “Orders”/)).toBeVisible();
  // Nothing goes over the other owner's words before this one has read what they are.
  await userEvent.click(page.getByRole("button", { name: "Save", exact: true }));
  const ask = page.getByRole("alertdialog", { name: "Replace what Meera changed?" });
  await expect.element(ask.getByText(/Live now: “Orders”/)).toBeVisible();
  expect(applied).toHaveLength(1);
  await userEvent.click(ask.getByRole("button", { name: "Replace" }));
  // Only what this owner typed is sent, over the version they were shown.
  expect(applied.slice(1)).toEqual([[2, { name: "Sales" }]]);
  await expect.element(page.getByText(/while you were editing/)).not.toBeInTheDocument();
});

function Arrival(props: {
  readonly draft: Parameters<typeof useAvalonCheckOnArrival>[0]["draft"];
  readonly log: Array<string>;
}) {
  useAvalonCheckOnArrival({
    made: 400,
    draft: props.draft,
    online: true,
    refresh: () => props.log.push("refresh"),
    check: () => props.log.push("check"),
  });
  return null;
}

describe("useAvalonCheckOnArrival", () => {
  const draft = { savedAt: 400, problems: [], card: null };
  it("reads a draft again that is older than the change, then checks it once", async () => {
    const log: Array<string> = [];
    // The one discarded before it was rev 1 too, and it is still what this page last read.
    const discarded = {
      savedAt: 300,
      problems: [{ place: "kinds", say: "No.", fits: [] }],
      card: null,
    };
    await using screen = await render(<Arrival draft={discarded} log={log} />);
    await screen.rerender(<Arrival draft={{ ...discarded }} log={log} />);
    expect(log).toEqual(["refresh"]);
    await screen.rerender(<Arrival draft={draft} log={log} />);
    await screen.rerender(<Arrival draft={{ ...draft }} log={log} />);
    expect(log).toEqual(["refresh", "check"]);
    // The agent fixed it while the owner was still looking.
    await screen.rerender(<Arrival draft={{ ...draft, savedAt: 500 }} log={log} />);
    expect(log).toEqual(["refresh", "check", "check"]);
  });
  it("asks for the card of one that passed after whoever started its check left", async () => {
    const log: Array<string> = [];
    const report = {
      result: "passed" as const,
      problems: [],
      notices: [],
      unchecked: [],
      states: 0,
      ms: 0,
      engine: "x",
    };
    await using screen = await render(<Arrival draft={null} log={log} />);
    await screen.rerender(<Arrival draft={{ ...draft, report }} log={log} />);
    expect(log).toEqual(["check"]);
  });
  it("leaves a draft alone that has problems or is being checked", async () => {
    const log: Array<string> = [];
    await using _checking = await render(
      <Arrival draft={{ ...draft, checking: true }} log={log} />,
    );
    await using _broken = await render(
      <Arrival
        draft={{ ...draft, problems: [{ place: "kinds", say: "No.", fits: [] }] }}
        log={log}
      />,
    );
    expect(log).not.toContain("check");
  });
});

function Typed(props: { readonly log: Array<unknown> }) {
  const form = useAvalonAdjustForm({
    view: SAMPLE_VIEW,
    online: false,
    preview: () => Promise.reject(new Error("offline")),
  });
  props.log.push(form.patch);
  return (
    <>
      <button
        onClick={() => form.setKind("deals", (was) => ({ ...was, newStep: "Signed" }))}
      >{`Type`}</button>
      {/* A phone's keyboard hands over a typed stage as it closes, after what was sent was read. */}
      <button
        onClick={() => {
          form.setKind("deals", (was) => avalonAddStep(SAMPLE_VIEW.kinds[0]!, was));
          form.saved();
        }}
      >{`Review`}</button>
    </>
  );
}

describe("useAvalonAdjustForm", () => {
  it("counts a stage as sent that was still being typed when it was", async () => {
    const log: Array<unknown> = [];
    await using _screen = await render(<Typed log={log} />);
    await userEvent.click(page.getByRole("button", { name: "Type" }));
    expect(log.at(-1)).not.toBeNull();
    await userEvent.click(page.getByRole("button", { name: "Review" }));
    expect(log.at(-1)).toBeNull();
  });
});
