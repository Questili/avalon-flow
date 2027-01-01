import {
  AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import {
  AvalonScheduledId,
  type AvalonScheduledDetail,
  type AvalonScheduledList,
  type AvalonScheduledRow,
} from "@t3tools/contracts/avalonScheduled";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const { state } = vi.hoisted(() => ({
  state: {
    list: null as unknown,
    detail: null as unknown,
    host: { _tag: "host", connected: true } as Record<string, unknown>,
    resume: (async () => null) as () => Promise<unknown>,
    pushed: [] as Array<unknown>,
    sent: [] as Array<{ readonly command: string; readonly input: unknown }>,
    asked: [] as Array<string>,
    briefs: [] as unknown[],
    checkIns: null as unknown,
    refreshed: [] as Array<string>,
    /** Whether leaving the page now would ask first. */
    asksToLeave: false,
    discard: () => {},
    confirm: () => {},
    toasts: [] as Array<string>,
  },
}));

vi.mock("./AvalonBriefs", () => ({ AvalonBriefsSection: () => null }));
vi.mock("react-native", () => ({
  RefreshControl: () => null,
  View: ({ children }: Props) => <div>{children}</div>,
}));
vi.mock("@react-navigation/native", () => ({
  StackActions: { push: (name: string, params: unknown) => ({ name, params }) },
  useNavigation: () => ({
    goBack: () => {},
    dispatch: (action: unknown) => state.pushed.push(action),
  }),
}));
vi.mock("@effect/atom-react", async () => {
  const { AsyncResult: Result } = await import("effect/reactivity");
  return {
    useAtomValue: (atom: { readonly read: string }) =>
      atom.read === "briefs"
        ? Result.success({ briefs: state.briefs })
        : atom.read === "list"
          ? state.list === null
            ? Result.initial()
            : Result.success(state.list)
          : atom.read === "get"
            ? Result.success(state.detail)
            : atom.read === "checkIns"
              ? state.checkIns === null
                ? Result.initial()
                : Result.success(state.checkIns)
              : true,
  };
});
vi.mock("./state/avalonScheduled", () => ({
  avalonScheduled: {
    list: (key: { readonly input: { readonly scope: string } }) => ({
      read: "list",
      scope: key.input.scope,
    }),
    get: () => ({ read: "get" }),
    listRead: { permissionAtom: () => ({ read: "allowed" }) },
    pause: "pause",
    resume: "resume",
    runNow: "runNow",
    delete: "delete",
    edit: "edit",
  },
}));
vi.mock("./AvalonScheduledEdit", () => ({
  AvalonScheduledEditView: ({ draft, onChange, onSave, onCancel }: Props) => {
    const typed = draft as { readonly at: string; readonly days: ReadonlyArray<number> };
    return (
      <div>
        <p data-clock="">{typed.at}</p>
        <button
          type="button"
          onClick={() =>
            (onChange as (next: unknown) => void)({ ...typed, days: [...typed.days, 0] })
          }
        >
          Sun
        </button>
        <button type="button" onClick={onSave as () => void}>
          Save
        </button>
        <button type="button" onClick={onCancel as () => void}>
          Cancel
        </button>
      </div>
    );
  },
}));
vi.mock("./state/avalonClient", () => ({
  avalonClient: {
    briefs: () => ({ read: "briefs" }),
    briefSave: { permissionAtom: () => ({ read: "allowed" }) },
    checkInSave: { permissionAtom: () => ({ read: "allowed" }) },
    checkIns: () => ({ read: "checkIns" }),
    checkInAct: Object.assign("checkInAct", { permissionAtom: () => ({ read: "allowed" }) }),
  },
  refreshAvalonBriefs: () => {},
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: string) =>
    command === "resume"
      ? () => state.resume()
      : async ({ input }: { readonly input: unknown }) => {
          state.sent.push({ command, input });
          const { AsyncResult: Result } = await import("effect/reactivity");
          return Result.success(null);
        },
}));
vi.mock("./state/useAvalonHost", () => ({ useAvalonHostAt: () => state.host }));
vi.mock("../../state/atom-registry", () => ({
  appAtomRegistry: {
    get: () => null,
    set: (_atom: unknown, said: { readonly text: string } | null) =>
      void (said === null ? undefined : state.toasts.push(said.text)),
    refresh: (atom: { readonly read?: string; readonly scope?: string }) =>
      void state.refreshed.push(
        atom.scope === undefined ? String(atom.read) : `list:${atom.scope}`,
      ),
  },
}));
vi.mock("../../lib/clock", () => ({
  useNowMinuteMs: () => Date.parse("2026-12-07T07:00:00.000Z"),
}));
vi.mock("../../components/ui/AppBar", () => ({ AppBar: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Props) => <span>{children}</span>,
}));
vi.mock("../../components/ui/Button", () => ({
  Button: ({ label, onPress, disabled }: Props) => (
    <button type="button" disabled={disabled === true} onClick={onPress as () => void}>
      {String(label)}
    </button>
  ),
}));
vi.mock("../../components/ui/Dialog", () => ({
  confirm: ({ onConfirm }: { readonly onConfirm: () => void }) => {
    state.asked.push("confirm");
    state.confirm = onConfirm;
  },
  prompt: () => state.asked.push("prompt"),
}));
vi.mock("../../components/ui/EmptyState", () => ({
  EmptyState: ({ title, detail }: Props) => (
    <p data-empty="">
      {String(title)}: {String(detail)}
    </p>
  ),
}));
vi.mock("../../components/ui/ListRow", () => ({
  ListRow: ({ label }: Props) => <p data-row="">{String(label)}</p>,
}));
vi.mock("../../components/ui/ListSection", () => ({
  ListSection: ({ title, children }: Props) => (
    <section data-title={title === undefined ? "" : String(title)}>{children}</section>
  ),
}));
vi.mock("../../components/ui/Notice", () => ({
  Notice: ({ message }: Props) => <p role="alert">{String(message)}</p>,
}));
vi.mock("../../components/ui/ScreenContent", () => ({
  ScreenContent: ({ children }: Props) => <div>{children}</div>,
}));
vi.mock("./components/AvalonScrollView", () => ({
  AvalonScrollView: ({ children }: Props) => <div>{children}</div>,
}));
vi.mock("./components/AvalonSegmentedControl", () => ({
  AvalonSegmentedControl: ({ options }: Props) => (
    <div data-switch="">
      {(options as ReadonlyArray<{ readonly label: string }>).map((one) => one.label).join("|")}
    </div>
  ),
}));
vi.mock("./components/AvalonLoadFailed", () => ({ AvalonLoadFailed: () => <p>failed</p> }));
vi.mock("./components/AvalonWorkPieces", () => ({
  askAvalonDiscard: (discard: () => void) => {
    state.asked.push("discard");
    state.discard = discard;
  },
  AvalonWorkLoading: () => <p>loading</p>,
  AvalonWorkStaleNotice: () => <p>stale</p>,
  useAvalonAskBeforeDiscard: (typed: boolean) => void (state.asksToLeave = typed),
}));

vi.mock("./engine/EngineDoneToast", () => ({ EngineDoneToast: () => null }));

import { AvalonScheduledItemScreen, AvalonScheduledScreen } from "./AvalonScheduledScreen";

const none = { pause: false, resume: false, delete: false, runNow: false, edit: false };
const row = (id: string, patch: Partial<AvalonScheduledRow> = {}): AvalonScheduledRow => ({
  id: AvalonScheduledId.make(id),
  owner: { personId: AvalonPersonId.make("p-rhea"), name: "Rhea Kapoor" },
  title: id,
  agentRuns: true,
  completed: false,
  agent: { agentId: AvalonAgentId.make("a-fin"), name: "Finance" },
  destination: { chatId: AvalonChatId.make("c-1"), name: "Release group" },
  createdAt: "2026-12-01T09:00:00.000Z",
  schedule: { type: "fixed_time", timeOfDay: "9:30", weekdays: [1, 2, 3, 4, 5] },
  timeZone: "Europe/London",
  nextAt: "2026-12-07T09:30:00.000Z",
  waitsUntil: null,
  pause: null,
  lastRun: null,
  can: { ...none, pause: true, delete: true },
  ...patch,
});
const finished = (id: string, at: string) =>
  row(id, {
    completed: true,
    nextAt: null,
    lastRun: { at, outcome: "posted" },
    can: { ...none, delete: true },
  });
const listOf = (
  items: ReadonlyArray<AvalonScheduledRow>,
  canListEveryone = true,
): AvalonScheduledList => ({
  items: [...items],
  canListEveryone,
  allowance: { usedToday: 1, cap: 60, resetsAt: "2026-12-07T18:30:00.000Z" },
});
const paused = { by: { personId: AvalonPersonId.make("p-meera"), name: "Meera Iyer" }, note: null };

let unmount: (() => Promise<void>) | null = null;
afterEach(async () => {
  await unmount?.();
  unmount = null;
  state.host = { _tag: "host", connected: true };
  state.checkIns = null;
  state.briefs = [];
});

async function render(node: ReactNode) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(node));
  unmount = () => act(async () => root.unmount());
  return container;
}

const listScreen = () =>
  render(
    <AvalonScheduledScreen
      route={{ params: { environmentId: "env-1", orgId: "org-1" } } as never}
    />,
  );
const itemScreen = (item: AvalonScheduledRow, runs: AvalonScheduledDetail["runs"] = []) => {
  state.detail = { item, words: "Read the list.", runs } satisfies AvalonScheduledDetail;
  return render(
    <AvalonScheduledItemScreen
      route={{ params: { environmentId: "env-1", orgId: "org-1", id: item.id } } as never}
    />,
  );
};
const rows = (container: HTMLElement) =>
  [...container.querySelectorAll("[data-row]")].map((one) => one.textContent);
const buttons = (container: HTMLElement) =>
  [...container.querySelectorAll("button")].map((one) => one.textContent);

describe("Scheduled on the phone", () => {
  it("lists upcoming soonest first, undated after, then Finished newest first", async () => {
    state.list = listOf([
      row("undated", { nextAt: null }),
      finished("old reminder", "2026-12-02T10:00:00.000Z"),
      row("later", { nextAt: "2026-12-09T09:30:00.000Z" }),
      row("soon"),
      finished("new reminder", "2026-12-05T10:00:00.000Z"),
    ]);
    const screen = await listScreen();
    expect(rows(screen)).toEqual(["soon", "later", "undated", "new reminder", "old reminder"]);
    const sections = [...screen.querySelectorAll("section")].map((one) => one.dataset.title);
    expect(sections).toEqual(["", "Finished"]);
    expect(screen.querySelector("[data-switch]")?.textContent).toBe("Mine|Everyone's");
    expect(screen.textContent).toContain("1 of 60 agent runs used today");
  });

  it("shows every finished item the host sends, which it caps at 50, with no switch for a teammate", async () => {
    state.list = listOf(
      Array.from({ length: 50 }, (_, at) =>
        finished(`done ${at}`, new Date(Date.UTC(2026, 10, 1, 0, at)).toISOString()),
      ),
      false,
    );
    const screen = await listScreen();
    expect(rows(screen)).toHaveLength(50);
    expect(rows(screen)[0]).toBe("done 49");
    expect(screen.querySelector("[data-switch]")).toBeNull();
  });

  it("says how items get made when there are none, and keeps the rows it read while offline", async () => {
    state.list = listOf([], false);
    const empty = await listScreen();
    expect(empty.querySelector("[data-empty]")?.textContent).toContain("Nothing scheduled yet");
    await unmount?.();
    state.list = listOf([row("soon")]);
    state.host = { _tag: "host", connected: false, connecting: false };
    const offline = await listScreen();
    expect(rows(offline)).toEqual(["soon"]);
    expect(offline.textContent).toContain("stale");
    await unmount?.();
    state.list = null;
    const unread = await listScreen();
    expect(unread.querySelector("[data-empty]")?.textContent).toContain("You're offline");
  });

  it("keeps an item open offline with nothing to press", async () => {
    state.host = { _tag: "host", connected: false, connecting: false };
    const screen = await itemScreen(row("a"));
    expect(screen.textContent).toContain("Read the list.");
    const held = [...screen.querySelectorAll("button")];
    expect(held.map((one) => [one.textContent, one.disabled])).toEqual([
      ["Pause", true],
      ["Delete", true],
    ]);
  });

  it("offers only the controls the host allows each viewer", async () => {
    const cells: ReadonlyArray<readonly [string, AvalonScheduledRow, ReadonlyArray<string>]> = [
      ["setter or owner level, active", row("a"), ["Pause", "Delete"]],
      [
        "co-owner on a company item the owner paused",
        row("b", { pause: paused, nextAt: null, can: { ...none, resume: true, delete: true } }),
        ["Resume", "Delete"],
      ],
      [
        "co-owner on the owner's private item",
        row("c", { pause: paused, nextAt: null, can: { ...none, delete: true } }),
        ["Delete"],
      ],
      [
        "teammate on their own item under an owner-level pause",
        row("d", { pause: paused, nextAt: null, can: { ...none, delete: true } }),
        ["Delete"],
      ],
      ["anyone on a finished reminder", finished("e", "2026-12-05T10:00:00.000Z"), ["Delete"]],
      ["a viewer the host allows nothing", row("native:locked", { can: none }), []],
    ];
    for (const [, item, expected] of cells) {
      const screen = await itemScreen(item);
      expect(buttons(screen)).toEqual(expected);
      await unmount?.();
      unmount = null;
    }
  });

  it("offers a paused native check-in its own controls and opens the matching editor", async () => {
    state.briefs = [{ kind: "afternoon" }];
    state.checkIns = {
      zone: "Europe/London",
      agents: [],
      checkIns: [{ scheduleId: "checkin-afternoon", on: false }],
    };
    state.sent = [];
    state.refreshed = [];
    const screen = await itemScreen(
      row("native:checkin-afternoon", { pause: paused, nextAt: null, can: none }),
    );
    expect(buttons(screen)).toEqual(["Resume", "Change time", "Run now"]);
    await act(async () => screen.querySelectorAll("button")[1]?.click());
    expect(state.pushed.at(-1)).toMatchObject({
      name: "AvalonBriefForm",
      params: { kind: "afternoon" },
    });
    await act(async () => screen.querySelector("button")?.click());
    expect(state.sent.map((one) => ({ ...one, command: String(one.command) }))).toEqual([
      {
        command: "checkInAct",
        input: { orgId: "org-1", scheduleId: "checkin-afternoon", action: "turn_on" },
      },
    ]);
    // The list behind it reads again at once, both scopes.
    expect(state.refreshed).toEqual(expect.arrayContaining(["list:mine", "list:everyone"]));
  });

  it("does not edit a co-owner’s personal morning page from the shared schedule", async () => {
    state.briefs = [{ kind: "morning", page: true }];
    state.checkIns = { checkIns: [{ scheduleId: "checkin-morning", on: true }] };
    const screen = await itemScreen(row("native:checkin-morning", { can: none }));
    await act(async () =>
      [...screen.querySelectorAll("button")]
        .find((one) => one.textContent === "Change time")
        ?.click(),
    );
    expect(state.pushed.at(-1)).toMatchObject({
      name: "AvalonCheckInForm",
      params: { checkIn: "checkin-morning" },
    });
  });

  it("pauses on one tap and asks before deleting", async () => {
    state.sent = [];
    state.asked = [];
    const screen = await itemScreen(row("a"));
    const tap = (label: string) =>
      [...screen.querySelectorAll("button")].find((one) => one.textContent === label)?.click();
    await act(async () => tap("Pause"));
    expect(state.asked).toEqual([]);
    expect(state.sent).toEqual([{ command: "pause", input: { orgId: "org-1", id: "a" } }]);
    await act(async () => tap("Delete"));
    expect(state.asked).toEqual(["confirm"]);
    expect(state.sent).toHaveLength(1);
    await act(async () => state.confirm());
    expect(state.sent.at(-1)).toEqual({ command: "delete", input: { orgId: "org-1", id: "a" } });
    expect(state.toasts).toEqual(["Deleted"]);
  });

  it("runs and edits any other item when the host allows it, as the web does", async () => {
    state.sent = [];
    const screen = await itemScreen(
      row("native:standup", {
        title: "standup",
        can: { ...none, pause: true, runNow: true, edit: true },
      }),
    );
    expect(buttons(screen)).toEqual(["Pause", "Edit", "Run now"]);
    const tap = (label: string) =>
      [...screen.querySelectorAll("button")].find((one) => one.textContent === label)?.click();
    await act(async () => tap("Run now"));
    expect(state.sent).toEqual([
      { command: "runNow", input: { orgId: "org-1", id: "native:standup" } },
    ]);
    expect(screen.textContent).toContain("It runs in a moment");
    await act(async () => tap("Edit"));
    expect(state.asksToLeave).toBe(false);
    // The form starts from the item as it is, with its time padded for the clock picker.
    expect(screen.querySelector("[data-clock]")?.textContent).toBe("09:30");
    await act(async () => tap("Sun"));
    expect(state.asksToLeave).toBe(true);
    // Cancel asks as Back does: what was typed stays until Discard.
    state.asked = [];
    await act(async () => tap("Cancel"));
    expect(state.asked).toEqual(["discard"]);
    expect(buttons(screen)).toContain("Save");
    await act(async () => state.discard());
    expect(buttons(screen)).toEqual(["Pause", "Edit", "Run now"]);
    await act(async () => tap("Edit"));
    await act(async () => tap("Cancel"));
    expect(state.asked).toEqual(["discard"]);
    await act(async () => tap("Edit"));
    await act(async () => tap("Sun"));
    await act(async () => tap("Save"));
    expect(state.sent.at(-1)).toEqual({
      command: "edit",
      input: {
        orgId: "org-1",
        id: "native:standup",
        title: "standup",
        words: "Read the list.",
        every: { at: "09:30", days: [0, 1, 2, 3, 4, 5] },
      },
    });
    expect(buttons(screen)).toEqual(["Pause", "Edit", "Run now"]);
    expect(state.asksToLeave).toBe(false);
  });

  it("offers no Edit for a time that isn't fixed, and no Run now the host refuses", async () => {
    const screen = await itemScreen(
      row("relative", {
        schedule: { type: "interval", everyMs: 3_600_000 },
        can: { ...none, edit: true },
      }),
    );
    expect(buttons(screen)).toEqual([]);
  });

  it("shows the failed run's reason once, in its history", async () => {
    const failure = {
      at: "2026-12-06T09:30:00.000Z",
      outcome: "could_not_run",
      reason: "The source did not answer.",
    } as const;
    const screen = await itemScreen(row("inventory", { lastRun: failure }), [failure]);
    expect(screen.textContent?.split(failure.reason)).toHaveLength(2);
  });

  it("shows the host's own sentence when it refuses a tap", async () => {
    const words =
      "This is the owner's own, in their private chat or just for them. Only they can resume it.";
    state.resume = async () =>
      AsyncResult.failure(
        Cause.fail(new AvalonChatError({ reason: "not_allowed", message: words })),
      );
    const screen = await itemScreen(
      row("g", { pause: paused, nextAt: null, can: { ...none, resume: true } }),
    );
    const resume = [...screen.querySelectorAll("button")].find(
      (one) => one.textContent === "Resume",
    );
    await act(async () => resume?.click());
    expect(screen.querySelector("[role=alert]")?.textContent).toBe(words);
  });
});
