import { AuthSessionState } from "@t3tools/contracts/auth";
import type { AvalonWidget } from "@t3tools/contracts/avalonChat";
import type {
  AvalonHostRestartHandledInput,
  AvalonHostStatus,
  AvalonHostStatusRow,
  AvalonHostRestartHandledResult,
} from "@t3tools/contracts/avalonHostCare";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as Schema from "effect/Schema";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";

import { render } from "../../../test/render";
import { AppAtomRegistryProvider } from "../../rpc/atomRegistry";
import {
  __resetServerAuthBootstrapForTests,
  resolveInitialServerAuthGateState,
} from "../../environments/primary";
import { isChatOnlySession } from "../avalonChatOnlySession";
import { AvalonHostTroubleCard } from "../AvalonHostTroubleCard";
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
const encodeSession = Schema.encodeSync(AuthSessionState);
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
  status: null as AvalonHostStatus | null,
  taps: [] as Array<string>,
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
  const { AvalonChatError } = await import("@t3tools/contracts/avalonChat");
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
  const unread = A.make(R.initial(true));
  const status = A.make(() =>
    host.status === null ? R.initial(true) : R.success(host.status),
  ).pipe(A.keepAlive);
  host.refresh = () => {
    registry.refresh(list);
    registry.refresh(status);
    registry.refresh(permission);
  };
  const fake = <C extends object>(command: C, over: object) => ({ ...command, ...over });
  return {
    ...real,
    refreshAvalonHost: () => host.refresh(),
    avalonClient: {
      ...real.avalonClient,
      hostStatusList: (() => list) as unknown as typeof real.avalonClient.hostStatusList,
      hostStatusRead: fake(real.avalonClient.hostStatusRead, { permissionAtom: () => permission }),
      appBuilds: (() => unread) as unknown as typeof real.avalonClient.appBuilds,
      hostStatus: (() => status) as unknown as typeof real.avalonClient.hostStatus,
      hostFreeSpace: fake(real.avalonClient.hostFreeSpace, { permissionAtom: () => canMark }),
      hostRetry: fake(real.avalonClient.hostRetry, {
        run: async () => {
          host.taps.push("retry");
          return R.success({ requeued: 2 });
        },
      }),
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

  it("shows one quiet line when every area is fine", async () => {
    answer({ rows: AREAS.map(fine) });
    await using _screen = await render(part);
    await expect.element(page.getByText(/^Everything is working\. Checked /)).toBeVisible();
    await expect.element(page.getByRole("list", { name: "Status" })).not.toBeInTheDocument();
  });

  it("lists failing, then needs attention, and Mark as handled settles the restart", async () => {
    answer({
      rows: AREAS.map((area) =>
        area === "last_restart" ? skipped : area === "memory_online" ? memory : fine(area),
      ),
    });
    await using _screen = await render(part);
    await expect.element(rows().first()).toHaveAccessibleName(/^Online copy of memory\. Failing\./);
    await expect.element(rows().nth(1)).toHaveAccessibleName(/^Last restart\. Needs attention\./);
    expect(rows().elements()).toHaveLength(2);
    await expect.element(page.getByText(/is working/)).not.toBeInTheDocument();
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
    expect(rows().elements()).toHaveLength(1);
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
    await expect
      .element(
        page.getByText(
          "Only owners and teammates who manage company settings can see this status.",
        ),
      )
      .toBeVisible();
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

  const trouble = (cause: string, more: object = {}) =>
    ({
      widgetId: `trouble-${cause}`,
      card: {
        cause,
        agents: [{ agentId: "ledger", name: "Ledger", instanceId: "claudeAgent" }],
        count: 2,
        openedAt: "2026-12-06T09:00:00.000Z",
        closed: null,
        ...more,
      },
    }) as unknown as AvalonHostStatus["agents"]["troubles"][number];
  const computer = (
    troubles: AvalonHostStatus["agents"]["troubles"],
    over: Partial<AvalonHostStatus> = {},
  ): AvalonHostStatus => ({
    host: true,
    space: null,
    backup: null,
    agents: { running: 0, held: 2, troubles },
    version: "1.0.0",
    startedAt: "2026-12-06T08:00:00.000Z",
    ...over,
  });
  const failing = (area: AvalonHostStatusRow["area"]): AvalonHostStatusRow => ({
    ...fine(area),
    state: "failing",
  });
  const renderPage = () =>
    render(
      <AppAtomRegistryProvider>
        <AvalonHostPage environmentId={"env-1" as never} orgId={"org-1" as never} />
      </AppAtomRegistryProvider>,
      { router: "/avalon?settings=maintenance" },
    );

  it("gives a problem that three places describe one button", async () => {
    host.taps = [];
    host.status = computer([trouble("unreachable")]);
    answer({ rows: [failing("agents")] });
    await using _screen = await renderPage();
    await expect.element(page.getByText("AI provider unreachable")).toBeVisible();
    await expect.element(rows().first()).toHaveAccessibleName(/^Agents\. Failing\./);
    const again = page.getByRole("button", { name: "Try again" });
    expect(again.elements()).toHaveLength(1);
    await again.click();
    await vi.waitFor(() => expect(host.taps).toEqual(["retry"]));
    await expect.element(page.getByText("Trying 2 waiting things again")).toBeVisible();
  });

  it("puts a problem's button on its Status row, not on its section too", async () => {
    host.status = computer([], {
      agents: { running: 0, held: 0, troubles: [] },
      backup: { configured: true, lastGoodAt: null, lastTriedAt: null, failed: "Disk error." },
    });
    answer({ rows: [failing("backup")] });
    await using _screen = await renderPage();
    await expect.element(rows().getByRole("button", { name: "Back up now" })).toBeVisible();
    expect(page.getByRole("button", { name: "Back up now" }).elements()).toHaveLength(1);
    // Fine again, the section has it back.
    answer({ rows: [fine("backup")] });
    await expect
      .element(
        page.getByRole("region", { name: "Backups" }).getByRole("button", { name: "Back up now" }),
      )
      .toBeVisible();
  });

  it.each([
    ["signin", "Sign in again", "?settings=providers&find=claudeAgent", {}],
    ["model", "Open agent", "?settings=agents&open=ledger", {}],
    ["daily_limit", "Open Daily limit", "?settings=company&at=avalon-daily-limit", {}],
    [
      "connection",
      "Open connection",
      "?settings=connections&open=conn-1",
      { connection: { connectionId: "conn-1", name: "Sentry" } },
    ],
  ] as const)("leads %s to its own place in Settings", async (cause, button, search, more) => {
    host.status = computer([trouble(cause, more)]);
    answer({ rows: [failing("agents"), failing("connections")] });
    await using view = await renderPage();
    const lead = page.getByRole("button", { name: button });
    await expect.element(lead).toBeVisible();
    expect(lead.elements()).toHaveLength(1);
    // The card leads; the Agents section below adds no Try again of its own.
    const agents = page.getByRole("region", { name: "Agents" });
    await expect.element(agents).toBeVisible();
    expect(agents.getByRole("button", { name: "Try again" }).query()).toBeNull();
    await lead.click();
    await vi.waitFor(() => expect(view.router!.state.location.searchStr).toBe(search));
  });

  it("offers one Try again where this session can't sign the AI account in", async () => {
    using _fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json(
        encodeSession({
          authenticated: true,
          auth: {
            policy: "loopback-browser",
            bootstrapMethods: ["one-time-token"],
            sessionMethods: ["browser-session-cookie"],
            sessionCookieName: "t3_session",
          },
          permissions: [`${STORED_ID.prefix}chat`],
          sessionMethod: "browser-session-cookie",
        }),
      ),
    );
    __resetServerAuthBootstrapForTests();
    await resolveInitialServerAuthGateState();
    expect(isChatOnlySession()).toBe(true);
    host.status = computer([trouble("signin")]);
    answer({ rows: [failing("agents")] });
    await using _screen = await renderPage();
    const again = page.getByRole("button", { name: "Try again" });
    await expect.element(again.first()).toBeVisible();
    expect(page.getByRole("button", { name: "Sign in again" }).query()).toBeNull();
    expect(again.elements()).toHaveLength(1);
    const agents = page.getByRole("region", { name: "Agents" });
    expect(agents.getByRole("button", { name: "Try again" }).query()).toBeNull();
    __resetServerAuthBootstrapForTests();
  });

  it("opens the agent as the chat's sheet from a card in a chat, and keeps Try again in the fold", async () => {
    host.taps = [];
    await using view = await render(
      <AppAtomRegistryProvider>
        <AvalonHostTroubleCard
          widget={
            {
              type: "host_trouble",
              orgId: "org-1",
              state: trouble("model").card,
            } as unknown as Pick<AvalonWidget, "type" | "state" | "orgId">
          }
          environmentId={"env-1" as never}
        />
      </AppAtomRegistryProvider>,
      { router: "/avalon/env-1/org-1/chat-ledger" },
    );
    await page.getByText("More ways to fix it").click();
    await page.getByRole("button", { name: "Try again" }).click();
    await vi.waitFor(() => expect(host.taps).toEqual(["retry"]));
    await page.getByRole("button", { name: "Open agent" }).click();
    await vi.waitFor(() => expect(view.router!.state.location.searchStr).toBe("?agent=ledger"));
  });
});
