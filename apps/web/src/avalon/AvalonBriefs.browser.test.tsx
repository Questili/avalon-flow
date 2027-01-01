import { AVALON_FORM_DISCARD } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonBrief, AvalonBriefSaveInput } from "@t3tools/contracts/avalonPulse";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";

import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { AvalonBriefsSetting } from "./AvalonBriefs";

const host = vi.hoisted(() => ({
  briefs: [] as AvalonBrief[],
  saves: [] as Omit<AvalonBriefSaveInput, "orgId">[],
  fail: false as boolean | "refused" | "revoked",
  show: () => {},
}));

vi.mock(import("./avalonClient"), async (importOriginal) => {
  const real = await importOriginal();
  const { Atom: A, AsyncResult: R } = await import("effect/reactivity");
  const { sync } = await import("effect/Effect");
  const { fail } = await import("effect/Cause");
  const { AvalonChatError } = await import("@t3tools/contracts/avalonChat");
  const { appAtomRegistry: registry } = await import("../rpc/atomRegistry");
  const { some } = await import("effect/Option");
  const read = A.make(() =>
    host.fail === "revoked"
      ? R.failure(
          fail(new AvalonChatError({ reason: "not_allowed", message: "Not for this key." })),
          {
            previousSuccess: some(R.success({ zone: "Pacific/Auckland", briefs: host.briefs })),
          },
        )
      : host.fail === "refused"
        ? R.failure(
            fail(new AvalonChatError({ reason: "not_allowed", message: "Not for this key." })),
          )
        : host.fail
          ? R.failure(fail(new Error("socket closed")))
          : R.success({ zone: "Pacific/Auckland", briefs: host.briefs }),
  ).pipe(A.keepAlive);
  host.show = () => registry.refresh(read);
  return {
    ...real,
    refreshAvalonBriefs: () => host.show(),
    avalonClient: {
      ...real.avalonClient,
      briefs: () => read,
      briefSave: {
        ...real.avalonClient.briefSave,
        run: (_registry: unknown, { input }: { readonly input: AvalonBriefSaveInput }) =>
          sync(() => {
            const { orgId: _orgId, ...change } = input;
            host.saves.push(change);
            host.briefs = host.briefs.map((brief) =>
              brief.kind === input.kind
                ? { ...brief, at: input.at, days: input.days, on: input.on }
                : brief,
            );
            return { zone: "Pacific/Auckland", briefs: host.briefs };
          }),
      },
    },
  } as never;
});

vi.mock(import("./useAvalonHost"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonHostAt: () => ({ _tag: "host", environmentId: "env-1", connected: true }) as never,
}));

vi.mock("../state/use-atom-command", async () => {
  const { runAtomCommand } = await import("@t3tools/client-runtime/state/runtime");
  const { appAtomRegistry } = await import("../rpc/atomRegistry");
  return {
    useAtomCommand: (command: Parameters<typeof runAtomCommand>[1]) => (input: unknown) =>
      runAtomCommand(appAtomRegistry, command, input),
  };
});

const weekdays = [1, 2, 3, 4, 5];

function setup(briefs: AvalonBrief[], fail: typeof host.fail = false) {
  host.briefs = briefs;
  host.fail = fail;
  host.saves.length = 0;
  host.show();
}

const setting = () => (
  <AppAtomRegistryProvider>
    <AvalonBriefsSetting environmentId={"env-1" as EnvironmentId} orgId={"org-1" as AvalonOrgId} />
  </AppAtomRegistryProvider>
);

describe("Settings → Briefs", () => {
  it("a teammate's morning page: off and on again, and its own time and days", async () => {
    setup([{ kind: "morning", at: "08:00", days: weekdays, around: false, on: true, page: true }]);
    await using _screen = await render(setting());
    await expect.element(page.getByText("Morning message")).toBeVisible();
    await expect.element(page.getByText("8:00 AM · Weekdays")).toBeVisible();
    await expect.element(page.getByText(/Times are in/)).toBeVisible();

    // The switch says on or off; the line keeps saying when.
    await userEvent.click(page.getByRole("switch", { name: "Morning message: On" }));
    await expect
      .element(page.getByRole("switch", { name: "Morning message: Off" }))
      .not.toBeChecked();
    await expect.element(page.getByText("8:00 AM · Weekdays", { exact: true })).toBeVisible();
    await userEvent.click(page.getByRole("switch", { name: "Morning message: Off" }));
    await expect.element(page.getByRole("switch", { name: "Morning message: On" })).toBeChecked();
    expect(host.saves.map((save) => [save.on, save.changed])).toEqual([
      [false, ["on"]],
      [true, ["on"]],
    ]);

    await userEvent.click(page.getByRole("button", { name: "Edit check-in: Morning message" }));
    const sheet = page.getByRole("dialog");
    await expect.element(sheet.getByText("Morning message")).toBeVisible();
    await userEvent.fill(sheet.getByLabelText("Time"), "07:15");
    await userEvent.click(sheet.getByRole("button", { name: "Fri" }));
    await userEvent.click(sheet.getByRole("button", { name: "Save check-in" }));
    await expect.element(sheet).not.toBeInTheDocument();
    await expect.element(page.getByText("7:15 AM · Mon, Tue, Wed, Thu")).toBeVisible();
    expect(host.saves.at(-1)).toEqual({
      kind: "morning",
      at: "07:15",
      days: [1, 2, 3, 4],
      on: true,
      changed: ["at", "days"],
    });
  });

  it("the owner's morning brief keeps coming: it has no switch", async () => {
    setup([{ kind: "morning", at: "09:30", days: [0, 1, 2, 3, 4, 5, 6], around: true, on: true }]);
    await using _screen = await render(setting());
    await expect.element(page.getByText("Morning check-in")).toBeVisible();
    await expect.element(page.getByText("Around 9:30 AM · Every day")).toBeVisible();
    expect(page.getByRole("switch").elements()).toHaveLength(0);
  });

  it("the owner's morning brief switched off in Check-ins says Off, never Always on", async () => {
    setup([{ kind: "morning", at: "09:30", days: [0, 1, 2, 3, 4, 5, 6], around: true, on: false }]);
    await using screen = await render(setting());
    await expect.element(page.getByText("Morning check-in")).toBeVisible();
    await expect.element(page.getByText("Off", { exact: true })).toBeVisible();
    expect(screen.container.textContent).not.toContain("Always on");
  });

  it("a read that failed says so with Try again, which reads them again", async () => {
    setup(
      [{ kind: "morning", at: "08:00", days: weekdays, around: false, on: true, page: true }],
      true,
    );
    await using _screen = await render(setting());
    await expect.element(page.getByRole("alert")).toBeVisible();
    await expect
      .element(
        page.getByText(
          "Couldn't load your check-ins. Couldn't reach Avalon Flow. If other websites open, ask whoever runs its computer to check it. If they don't, check your internet connection.",
        ),
      )
      .toBeVisible();
    host.fail = false;
    await userEvent.click(page.getByRole("button", { name: "Try again" }));
    await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
    await expect.element(page.getByRole("switch")).toBeVisible();
    // Focus stays on the frame that now holds the briefs.
    expect(document.activeElement?.getAttribute("tabindex")).toBe("-1");
    expect(document.activeElement?.contains(page.getByRole("switch").element())).toBe(true);
  });

  it("a refused read says so in the section instead of hiding it", async () => {
    setup([], "refused");
    await using _screen = await render(setting());
    await expect.element(page.getByText("You can't see your check-ins here.")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("a refusal after briefs were read says so, instead of showing the old ones", async () => {
    setup([{ kind: "morning", at: "08:00", days: weekdays, around: false, on: true, page: true }]);
    await using _screen = await render(setting());
    await expect.element(page.getByRole("switch")).toBeVisible();
    host.fail = "revoked";
    host.show();
    await expect.element(page.getByText("You can't see your check-ins here.")).toBeVisible();
    await expect.element(page.getByRole("switch")).not.toBeInTheDocument();
  });

  it("asks before discarding unsaved brief edits, closes untouched immediately, and saves cleanly", async () => {
    setup([{ kind: "morning", at: "08:00", days: weekdays, around: false, on: true, page: true }]);
    await using _screen = await render(setting());

    await userEvent.click(page.getByRole("button", { name: "Edit check-in: Morning message" }));
    await userEvent.click(page.getByRole("button", { name: "Cancel" }));
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();

    await userEvent.click(page.getByRole("button", { name: "Edit check-in: Morning message" }));
    const sheet = page.getByRole("dialog");
    await userEvent.fill(sheet.getByLabelText("Time"), "07:30");
    await userEvent.click(sheet.getByRole("button", { name: "Cancel" }));
    await expect.element(page.getByText(AVALON_FORM_DISCARD.title)).toBeVisible();

    await userEvent.click(page.getByRole("button", { name: AVALON_FORM_DISCARD.keep }));
    await expect.element(page.getByText(AVALON_FORM_DISCARD.title)).not.toBeInTheDocument();
    await expect.element(sheet.getByLabelText("Time")).toHaveValue("07:30");

    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByText(AVALON_FORM_DISCARD.title)).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: AVALON_FORM_DISCARD.discard }));
    await expect.element(sheet).not.toBeInTheDocument();
  });
});
