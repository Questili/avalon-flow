import {
  EnvironmentId,
  KinAgentId,
  KinChatId,
  KinMemberId,
  KinOrgId,
  KinPersonId,
  KinWakeupId,
  ThreadId,
  type KinBlock,
  type KinBlockGroup,
  type KinBlocksRecentInput,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { AsyncResult, Atom } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";

import { render } from "../../test/render";
import { AppAtomRegistryProvider, appAtomRegistry } from "../rpc/atomRegistry";
import { KinDeveloperHost, KinDeveloperSetting, KinDeveloperTurnHint } from "./KinDeveloper";
import {
  kinDeveloperMarkerHiddenAtom,
  kinDeveloperOnAtom,
  kinDeveloperPanelAtom,
  setKinDeveloperOn,
} from "./kinDeveloperState";

const environmentId = EnvironmentId.make("env-1");
const orgId = KinOrgId.make("org-1");

const host = vi.hoisted(() => ({
  permitted: true,
  groups: [] as ReadonlyArray<KinBlockGroup>,
  recent: [] as ReadonlyArray<{
    input: Partial<KinBlocksRecentInput>;
    blocks: ReadonlyArray<KinBlock>;
  }>,
  asked: [] as Array<KinBlocksRecentInput>,
}));

vi.mock(import("../state/use-atom-command"), () => ({ useAtomCommand: () => vi.fn() }) as never);
vi.mock(import("@tanstack/react-router"), async (importOriginal) => ({
  ...(await importOriginal()),
  useParams: (() => ({ environmentId: "env-1", chatId: "chat-1" })) as never,
}));
vi.mock(
  import("./useKinHost"),
  () =>
    ({
      useKinHost: () => ({ _tag: "host" }),
      kinHostTarget: () => ({ environmentId: "env-1", orgId: "org-1" }),
    }) as never,
);
vi.mock(import("./kinClient"), () => {
  const answer = (value: unknown) => Atom.make(AsyncResult.success(value));
  const matches = (want: Partial<KinBlocksRecentInput>, input: KinBlocksRecentInput) =>
    (Object.keys(want) as Array<keyof KinBlocksRecentInput>).every(
      (key) => JSON.stringify(want[key]) === JSON.stringify(input[key]),
    );
  return {
    kinClient: {
      blocksTopRead: { permissionAtom: () => Atom.make(host.permitted) },
      blocksTop: () => answer({ groups: host.groups }),
      blocksRecent: ({ input }: { input: KinBlocksRecentInput }) => {
        host.asked.push(input);
        const found = host.recent.find((one) => matches(one.input, input));
        return answer({ blocks: found?.blocks ?? [], next: null });
      },
      blocksRecentRead: {},
    },
  } as never;
});

// Invented blocks of an invented agent and teammate.
const growth = { agentId: KinAgentId.make("growth"), name: "Growth" };
const zoya = { personId: KinPersonId.make("zoya"), name: "Zoya" };
const block = (seq: number, rule: string, attempted: string, turn: string): KinBlock => ({
  seq,
  at: DateTime.makeUnsafe(Date.UTC(2026, 11, 5, 9, seq)),
  rule,
  attempted,
  place: "shared",
  agent: growth,
  person: zoya,
  wakeupId: KinWakeupId.make(turn),
});

function seed(permitted = true) {
  const reset = resetOnDispose();
  host.permitted = permitted;
  host.asked = [];
  host.groups = [
    { rule: "session.outside", attempted: "shell", place: "shared", count: 2 },
    { rule: "tool.later", attempted: "kin_memory_write", place: "owner", count: 1 },
  ];
  host.recent = [
    {
      input: { rule: "session.outside" },
      blocks: [
        block(2, "session.outside", "shell", "w-1"),
        block(1, "session.outside", "shell", "w-1"),
      ],
    },
    {
      input: { chatId: KinChatId.make("chat-1"), wakeupId: KinWakeupId.make("w-2") },
      blocks: [block(4, "tool.shared", "kin_memory_write", "w-2")],
    },
    {
      input: { wakeupId: KinWakeupId.make("w-2") },
      blocks: [
        block(4, "tool.shared", "kin_memory_write", "w-2"),
        block(3, "tool.shared", "web_fetch", "w-2"),
      ],
    },
    {
      input: { chatId: KinChatId.make("chat-1") },
      blocks: [
        {
          ...block(5, "hold.quiet", "notice", "w-3"),
          wakeupId: null,
          chatId: KinChatId.make("chat-1"),
          detail: "silent",
          releaseAt: DateTime.makeUnsafe(Date.UTC(2026, 11, 6, 7)),
        },
        block(4, "tool.shared", "kin_memory_write", "w-2"),
        block(2, "session.outside", "shell", "w-1"),
      ],
    },
  ];
  return reset;
}

/** Developer mode back off on this device when the test ends. */
const resetOnDispose = (): Disposable => ({
  [Symbol.dispose]: () => {
    appAtomRegistry.set(kinDeveloperOnAtom, false);
    appAtomRegistry.set(kinDeveloperPanelAtom, null);
    appAtomRegistry.set(kinDeveloperMarkerHiddenAtom, false);
    window.localStorage.clear();
  },
});

const agentSaid = (turn: string) => ({
  seq: 7,
  sourceWakeupId: KinWakeupId.make(turn),
  author: {
    _tag: "agent" as const,
    agentId: growth.agentId,
    memberId: KinMemberId.make("m-growth"),
    ownerPersonId: KinPersonId.make("owner"),
    threadId: ThreadId.make("thread-1"),
  },
});

describe("the developer panel", () => {
  it("shows nothing until developer mode is on, then counts, explains and turns off", async () => {
    using _reset = seed();
    await using screen = await render(
      <AppAtomRegistryProvider>
        <KinDeveloperHost />
      </AppAtomRegistryProvider>,
    );
    expect(screen.container.textContent).toBe("");

    setKinDeveloperOn(true);
    expect(window.localStorage.getItem("t3code:kin:developer")).toBe("1");
    const marker = page.getByRole("button", { name: "3 blocks in the last 24 hours" });
    await userEvent.click(marker);

    const top = page.getByRole("region", { name: "Top blocks" });
    await expect.element(top.getByText("Read outside content")).toBeVisible();
    await expect.element(top.getByText("a shell command in a shared chat, 2 times")).toBeVisible();
    // A rule this app doesn't know shows its raw id.
    await expect.element(top.getByText("tool.later", { exact: true })).toBeVisible();
    await expect.element(page.getByText(/kept seven days and hold no message text/)).toBeVisible();

    await userEvent.click(top.getByRole("button", { name: /Read outside content/ }));
    await expect
      .element(top.getByText(/What they were told: “Blocked: this turn read outside content/))
      .toBeVisible();
    await expect.element(top.getByText(/Growth · Zoya · Turn w-1/).first()).toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "This chat" }));
    const chat = page.getByRole("region", { name: "This chat" });
    await expect.element(chat.getByText("Shared chat")).toBeVisible();
    await expect.element(chat.getByText("Quiet hours", { exact: true })).toBeVisible();
    await expect.element(chat.getByText(/Scheduled to release at/)).toBeVisible();
    await expect.element(chat.getByText("kin_memory_write in a shared chat")).toBeVisible();
    await expect.element(chat.getByText("Read outside content")).toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "Turn off developer mode" }));
    await expect.element(marker).not.toBeInTheDocument();
    expect(window.localStorage.getItem("t3code:kin:developer")).toBeNull();
  });

  it("says when nothing was blocked, and lets the marker be put away until reload", async () => {
    using _reset = seed();
    host.groups = [];
    setKinDeveloperOn(true);
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <KinDeveloperHost />
      </AppAtomRegistryProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: "0 blocks in the last 24 hours" }));
    await expect.element(page.getByText("Nothing was blocked in this time.")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(page.getByRole("button", { name: "Hide until reload" }));
    await expect
      .element(page.getByRole("button", { name: "0 blocks in the last 24 hours" }))
      .not.toBeInTheDocument();
    expect(appAtomRegistry.get(kinDeveloperOnAtom)).toBe(true);
  });

  it("is invisible to a teammate, even with the switch left on", async () => {
    using _reset = seed(false);
    setKinDeveloperOn(true);
    await using screen = await render(
      <AppAtomRegistryProvider>
        <KinDeveloperHost />
        <KinDeveloperSetting environmentId={environmentId} />
        <KinDeveloperTurnHint
          environmentId={environmentId}
          orgId={orgId}
          messages={[agentSaid("w-2")]}
        />
      </AppAtomRegistryProvider>,
    );
    expect(screen.container.textContent).toBe("");
    expect(host.asked).toEqual([]);
  });

  it("marks the latest reply's blocks and opens the panel on that reply", async () => {
    using _reset = seed();
    setKinDeveloperOn(true);
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <KinDeveloperHost />
        <KinDeveloperTurnHint
          environmentId={environmentId}
          orgId={orgId}
          messages={[agentSaid("w-2")]}
        />
      </AppAtomRegistryProvider>,
    );
    await userEvent.click(
      page.getByRole("button", { name: "2 things were blocked in this reply" }),
    );
    const chat = page.getByRole("region", { name: "This chat" });
    await expect
      .element(chat.getByRole("button", { name: "This reply" }))
      .toHaveAttribute("aria-pressed", "true");
    await expect.element(chat.getByText("kin_memory_write in a shared chat")).toBeVisible();
    expect(host.asked).toContainEqual({ orgId, days: 7, chatId: "chat-1", wakeupId: "w-2" });

    await userEvent.click(chat.getByRole("button", { name: "Whole chat" }));
    await expect.element(chat.getByText("Read outside content")).toBeVisible();
  });

  it("offers the switch in Settings for the owner level", async () => {
    using _reset = seed();
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <KinDeveloperSetting environmentId={environmentId} />
      </AppAtomRegistryProvider>,
    );
    const toggle = page.getByRole("switch", { name: "Developer mode" });
    await expect.element(toggle).not.toBeChecked();
    await userEvent.click(toggle);
    await expect.element(toggle).toBeChecked();
    expect(appAtomRegistry.get(kinDeveloperOnAtom)).toBe(true);
  });
});
