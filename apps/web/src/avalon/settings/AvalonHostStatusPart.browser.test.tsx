import { STORED_ID } from "@t3tools/contracts";
import type {
  AvalonHostRestartHandledInput,
  AvalonHostStatusRow,
  AvalonHostRestartHandledResult,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";

import { render } from "../../../test/render";
import { AppAtomRegistryProvider } from "../../rpc/atomRegistry";
import { AvalonHostPage } from "./AvalonHostPage";
import { AvalonHostStatusPart } from "./AvalonHostStatusPart";

const NOW = Date.parse("2026-12-06T10:00:00.000Z");
const AREAS = [
  "memory_online",
  "memory_writes",
  "memory_nightly",
  "backup",
  "disk_space",
  "last_restart",
  "provider_plan",
  "agents",
  "connections",
] as const;
const fine = (area: AvalonHostStatusRow["area"]): AvalonHostStatusRow => ({
  area,
  state: "ok",
  since: "2026-12-06T08:00:00.000Z",
  checkedAt: "2026-12-06T09:30:00.000Z",
  sentence:
    area === "last_restart" ? "Avalon Flow restarted after being offline." : `All good: ${area}.`,
  action: null,
});
const EPISODE = "1796540000000";
const skipped: AvalonHostStatusRow = {
  ...fine("last_restart"),
  state: "needs_attention",
  sentence: "Avalon Flow restarted and skipped some work that arrived while it was offline.",
  action: "Open the affected chat or scheduled task to try the work again.",
  episode: EPISODE,
};
const memory: AvalonHostStatusRow = {
  ...fine("memory_online"),
  state: "failing",
  sentence: "Memory is saved on this server, but the online copy is behind.",
};

const host = vi.hoisted(() => ({
  /** What the next read answers: rows, or a failure tagged by kind. */
  answer: { rows: [] } as
    | { readonly rows: ReadonlyArray<AvalonHostStatusRow> }
    | { readonly fail: "refused" | "offline" }
    | { readonly loading: true },
  connected: true,
  canRead: true,
  handled: [] as Array<AvalonHostRestartHandledInput>,
  refresh: () => {},
  refreshConnection: () => {},
}));

vi.mock("../../components/chat/GlobalVoiceInputIndicator", () => ({
  GlobalVoiceInputIndicator: () => null,
}));

vi.mock(import("../useAvalonClock"), async (importOriginal) => ({
  ...(await importOriginal()),
  useNowMinuteMs: () => NOW,
}));

vi.mock(import("../useAvalonHost"), async (importOriginal) => {
  const { Atom: A } = await import("effect/reactivity");
  const { appAtomRegistry: registry } = await import("../../rpc/atomRegistry");
  const connection = A.make(() => ({ _tag: "host", connected: host.connected })).pipe(A.keepAlive);
  host.refreshConnection = () => registry.refresh(connection);
  return { ...(await importOriginal()), avalonRouteHostAtom: (() => connection) as never };
});

vi.mock(import("../avalonClient"), async (importOriginal) => {
  const real = await importOriginal();
  const { Atom: A, AsyncResult: R } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  const { AvalonChatError } = await import("@t3tools/contracts");
  const { appAtomRegistry: registry } = await import("../../rpc/atomRegistry");
  const list = A.make(() => {
    const answer = host.answer;
    if ("loading" in answer) return R.initial(true);
    if ("fail" in answer)
      return R.failure(
        Cause.fail(
          answer.fail === "refused"
            ? new AvalonChatError({ reason: "not_allowed", message: "Only the owner." })
            : new AvalonChatError({ reason: "unavailable", message: "Down." }),
        ),
      );
    return R.success(answer.rows);
  }).pipe(A.keepAlive);
  const permission = A.make(() => host.canRead).pipe(A.keepAlive);
  const canMark = A.make(true);
  host.refresh = () => registry.refresh(list);
  const fake = <C extends object>(command: C, over: object) => ({ ...command, ...over });
  return {
    ...real,
    refreshAvalonHost: () => host.refresh(),
    avalonClient: {
      ...real.avalonClient,
      hostStatusList: (() => list) as unknown as typeof real.avalonClient.hostStatusList,
      hostStatusRead: fake(real.avalonClient.hostStatusRead, { permissionAtom: () => permission }),
      hostRestartHandled: fake(real.avalonClient.hostRestartHandled, {
        permissionAtom: () => canMark,
        run: async (
          _registry: unknown,
          { input }: { readonly input: AvalonHostRestartHandledInput },
        ) => {
          host.handled.push(input);
          const rows = "rows" in host.answer ? host.answer.rows : [];
          const open = rows.some((row) => row.episode === input.episode);
          host.answer = {
            rows: rows.map((row) => (row.episode === input.episode ? fine(row.area) : row)),
          };
          return R.success({ cleared: open } satisfies AvalonHostRestartHandledResult);
        },
      }),
    },
  };
});

vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand:
    (command: { run: (registry: unknown, input: unknown) => Promise<unknown> }) =>
    (input: unknown) =>
      command.run(null, input),
}));

function answer(next: typeof host.answer, connected = true) {
  host.answer = next;
  host.connected = connected;
  host.handled.length = 0;
  host.refresh();
  host.refreshConnection();
}

const part = (
  <AppAtomRegistryProvider>
    <AvalonHostStatusPart
      environmentId={"env-1" as never}
      orgId={"org-1" as never}
      can={null}
      taps={null}
    />
  </AppAtomRegistryProvider>
);
const rows = () => page.getByRole("list", { name: "Status" }).getByRole("listitem");

describe("AvalonHostStatusPart", () => {
  it("opens the event with the current action and retires that action on recovery", async () => {
    const body = "No agent was running at the time.";
    answer({ rows: [{ ...fine("agents"), state: "failing", action: "Resume an agent." }] });
    await using screen = await render(
      <AppAtomRegistryProvider>
        <AvalonHostStatusPart
          environmentId={"env-1" as never}
          orgId={"org-1" as never}
          can={null}
          taps={null}
          notices={[
            {
              messageId: `${STORED_ID.noLead}org-1:since:1` as never,
              body,
              createdAt: "2026-12-06T09:00:00.000Z",
              waiting: true,
            },
          ]}
        />
      </AppAtomRegistryProvider>,
    );
    await page.getByRole("button", { name: /Recent notices/ }).click();
    await page
      .getByText(/^Agents/)
      .last()
      .click();
    await expect.element(page.getByText(body)).toBeVisible();
    await expect.element(page.getByText("Now: Failing")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Open Agents" })).toBeVisible();
    answer({ rows: [fine("agents")] });
    await expect.element(page.getByText("Now: Fine")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Open Agents" })).not.toBeInTheDocument();
    expect(screen.container.querySelector("details[open]")).not.toBeNull();
  });

  it("shows one quiet line when every area is fine, with the last restart", async () => {
    answer({ rows: AREAS.map(fine) });
    await using _screen = await render(part);
    await expect.element(page.getByText(/^Everything is working\. Checked /)).toBeVisible();
    await expect
      .element(page.getByText(/^Last restart at .+: Avalon Flow restarted after being offline\.$/))
      .toBeVisible();
    await expect.element(page.getByRole("list", { name: "Status" })).not.toBeInTheDocument();
  });

  it("lists failing, then needs attention, then the fine areas, and Mark as handled settles the restart", async () => {
    answer({
      rows: AREAS.map((area) =>
        area === "last_restart" ? skipped : area === "memory_online" ? memory : fine(area),
      ),
    });
    await using _screen = await render(part);
    await expect.element(rows().first()).toHaveAccessibleName(/^Online copy of memory\. Failing\./);
    await expect.element(rows().nth(1)).toHaveAccessibleName(/^Last restart\. Needs attention\./);
    await expect.element(rows().nth(2)).toHaveAccessibleName(/^Saving memory\. Fine\./);
    expect(rows().elements()).toHaveLength(9);
    await expect
      .element(page.getByText("Open the affected chat or scheduled task to try the work again."))
      .toBeVisible();

    await page.getByRole("button", { name: "Mark as handled" }).click();
    expect(host.handled).toEqual([{ orgId: "org-1", episode: EPISODE }]);
    await expect.element(page.getByText("Marked as handled.")).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Mark as handled" }))
      .not.toBeInTheDocument();
    await expect.element(rows().first()).toHaveAccessibleName(/^Online copy of memory\. Failing\./);
    await expect.element(rows().nth(1)).toHaveAccessibleName(/^Saving memory\. Fine\./);
  });

  it("says a failed read with Try again, which reads again", async () => {
    answer({ fail: "offline" });
    await using _screen = await render(part);
    await expect
      .element(page.getByRole("alert"))
      .toHaveTextContent(
        "Couldn't read the status of Avalon Flow's computer. Avalon Flow isn't answering right now. Try again in a moment.",
      );
    host.answer = { rows: AREAS.map(fine) };
    await page.getByRole("button", { name: "Try again" }).click();
    await expect.element(page.getByText(/^Everything is working\./)).toBeVisible();
  });

  it("says a refusal without a retry", async () => {
    answer({ fail: "refused" });
    await using _screen = await render(part);
    await expect.element(page.getByText("Only an owner can see this status.")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("shows loading, the empty state, and a reconnecting note over the last rows", async () => {
    answer({ loading: true });
    await using _screen = await render(part);
    await expect.element(page.getByRole("status", { name: "Loading…" })).toBeInTheDocument();
    answer({ rows: [] });
    await expect
      .element(page.getByText("Avalon Flow hasn't reported any status yet."))
      .toBeVisible();
    answer({ rows: [memory] }, false);
    await expect
      .element(page.getByText("Reconnecting. These are from before the connection dropped."))
      .toBeVisible();
    await expect.element(rows().first()).toHaveAccessibleName(/^Online copy of memory\./);
  });
});

describe("AvalonHostPage", () => {
  it("hides the page and its Status part without permission to read them", async () => {
    answer({ rows: [memory] });
    host.canRead = false;
    await using screen = await render(
      <AppAtomRegistryProvider>
        <AvalonHostPage environmentId={"env-1" as never} orgId={"org-1" as never} />
      </AppAtomRegistryProvider>,
    );
    await expect.element(page.getByRole("region", { name: "Status" })).not.toBeInTheDocument();
    expect(screen.container.textContent).toBe("");
    host.canRead = true;
  });
});
