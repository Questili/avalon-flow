import type { AvalonMailRule } from "@t3tools/contracts";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const { MAILBOX, RULE, state } = vi.hoisted(() => ({
  MAILBOX: "con_01JDCXB3M5N7P9Q2R4S6T8V0WX",
  RULE: "rule_9b1c4e7a2d5f8c3b6e9a1d4f7c2b5e8a3d6f9c1b4e7a2d5f8c3b6e9a1d4f7c2b",
  state: {
    limitsOn: true,
    viewer: "owner" as "owner" | "co_owner",
    paused: false,
    classes: null as ReadonlyArray<string> | null,
    leads: [{ agentId: "agt_finance", name: "Finance" }] as Array<Record<string, unknown>>,
    resumed: [] as Array<string>,
    asked: [] as Array<string>,
  },
}));
const { plain } = vi.hoisted(() => ({
  plain: ({ children }: { readonly children?: unknown }) => children,
}));

const rule = (): AvalonMailRule =>
  ({
    orgId: "org-1",
    connectionId: MAILBOX,
    ruleId: RULE,
    match: {
      from: [{ domain: "junipercold.example" }],
      subjectHas: ["invoice"],
      withFile: true,
      classes: state.classes,
    },
    wordingChanged: false,
    what: "File the bill and tell me the amount.",
    agentId: "agt_finance",
    chatId: "chat_finance",
    saidBy: "per_rhea",
    setterName: "Rhea",
    state: "on",
    pausedWhy: null,
    monthlyCap: 30,
    month: "2026-11",
    fired: 12,
    atLimit: false,
    lastWakeAt: null,
    lastRanAt: null,
    createdAt: Date.UTC(2026, 10, 24),
    updatedAt: Date.UTC(2026, 10, 24),
  }) as unknown as AvalonMailRule;

vi.mock("react-native", () => ({
  View: ({ children }: Props) => <div>{children}</div>,
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ goBack: () => {}, navigate: () => {} }),
}));
vi.mock("@effect/atom-react", async () => {
  const { AsyncResult } = await import("effect/reactivity");
  return {
    useAtomValue: (atom: unknown) =>
      atom === "rules"
        ? AsyncResult.success({
            rules: [state.paused ? { ...rule(), state: "paused", pausedWhy: "person" } : rule()],
            limitsOn: state.limitsOn,
          })
        : atom === "connection"
          ? AsyncResult.success({ connection: { accountLabel: "accounts@ambermill.example" } })
          : atom === "history"
            ? AsyncResult.success({ entries: [] })
            : AsyncResult.initial(),
    useAtomRefresh: () => () => {},
  };
});
vi.mock("../state/avalonClient", () => ({
  avalonClient: {
    mailRules: () => "rules",
    mailRuleHistory: () => "history",
    connection: () => "connection",
    mailRulePreview: "preview",
    mailRuleRunNow: "run-now",
    mailRuleSetLimit: "set-limit",
  },
  retryAvalonAccess: () => {},
}));
vi.mock("../state/avalonHookApp", () => ({ avalonHookApp: {} }));
vi.mock("../state/useAvalonHost", () => ({ avalonHostConnected: () => true }));
vi.mock("../../../state/use-atom-command", () => ({ useAtomCommand: () => async () => null }));
vi.mock("../../../lib/clock", () => ({ useNowMinuteMs: () => Date.UTC(2026, 10, 27, 12) }));
vi.mock("./avalonConnectionTarget", () => ({
  decodeConnectionsTarget: () => ({ environmentId: "env-1", orgId: "org-1" }),
  decodeConnectionId: () => MAILBOX,
  AvalonConnectionsMissing: () => null,
}));
// Everything the owner level may do; who is looking only decides the limits-off lines.
vi.mock("@t3tools/client-runtime/avalon/react/avalonMailRulesHooks", async () => {
  const { avalonMailRulePermissions } =
    await import("@t3tools/client-runtime/avalon/avalonMailRules");
  const can = avalonMailRulePermissions({
    list: "granted",
    create: true,
    pause: true,
    resume: true,
    remove: true,
    history: true,
    preview: true,
    runNow: true,
    setLimit: true,
    update: true,
  });
  return {
    makeAvalonMailRulesHooks: () => ({
      useMailRulePermissions: () => ({ list: "granted", can }),
      useMailRuleLeads: () => state.leads,
      useMailRuleSends: () => ({
        resume: async (_rule: unknown, agentId: string) => {
          state.resumed.push(agentId);
          return { ok: true };
        },
      }),
      useMailRuleSettle: () => ({
        busy: null,
        problem: null,
        settle: async (_key: string, _failed: string, send: () => Promise<unknown>) => {
          await send();
          return true;
        },
      }),
    }),
  };
});
vi.mock("@t3tools/client-runtime/avalon/react/avalonLimitsOffHooks", async () => {
  const { avalonLimitsOffLines } = await import("@t3tools/client-runtime/avalon/avalonLimitsOff");
  return {
    makeAvalonLimitsOffHooks: () => ({
      useAvalonLimitsOffLines: () => avalonLimitsOffLines(state.viewer),
    }),
  };
});
vi.mock("../../../components/ui/AppBar", () => ({ AppBar: () => null }));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children }: Props) => <span>{children}</span>,
}));
vi.mock("../../../components/ui/Dialog", () => ({
  confirm: () => state.asked.push("confirm"),
  prompt: () => state.asked.push("prompt"),
}));
vi.mock("../../../components/ui/EmptyState", () => ({ EmptyState: () => null }));
vi.mock("../../../components/ui/ErrorBanner", () => ({
  ErrorBanner: ({ message }: Props) => <p role="alert">{String(message)}</p>,
}));
vi.mock("../../../components/ui/ListActionRow", () => ({
  ListActionRow: ({ label, onPress, disabled }: Props) => (
    <button type="button" disabled={disabled === true} onClick={onPress as () => void}>
      {String(label)}
    </button>
  ),
}));
vi.mock("../../../components/ui/ListChoiceRow", () => ({
  ListChoiceRow: ({ label, onPress }: Props) => (
    <button type="button" onClick={onPress as () => void}>
      {String(label)}
    </button>
  ),
}));
vi.mock("../../../components/ui/ListRow", () => ({
  ListRow: ({ label, description, detail }: Props) => (
    <p data-row>
      <span>{String(description)}</span>
      <span data-value>{String(label)}</span>
      <button type="button">{String(detail)}</button>
    </p>
  ),
}));
vi.mock("../../../components/ui/ListRowLayout", () => ({
  ListRowLayout: ({ label, description }: Props) => (
    <p data-row>
      {description === undefined ? null : <span>{String(description)}</span>}
      <span data-value>{String(label)}</span>
    </p>
  ),
}));
vi.mock("../../../components/ui/ListSection", () => ({
  ListSection: ({ title, footer, children }: Props) => (
    <section>
      {title === undefined ? null : <h2>{String(title)}</h2>}
      {children}
      {footer === undefined ? null : <footer>{String(footer)}</footer>}
    </section>
  ),
}));
vi.mock("../../../components/ui/ScreenContent", () => ({ ScreenContent: plain }));
vi.mock("../../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: plain }));
vi.mock("../components/AvalonScrollView", () => ({ AvalonScrollView: plain }));
vi.mock("../../settings/components/SettingsRow", () => ({ SettingsRow: () => null }));
vi.mock("../components/AvalonWorkPieces", () => ({
  AvalonFoldSection: plain,
  AvalonWorkLoading: () => <p>Loading</p>,
}));

import { AvalonMailRuleScreen } from "./AvalonMailRules";

const OFF = "Limits are switched off on Avalon Flow's computer.";
const WHERE = "To turn them on, set AVALON_AGENT_WORK_LIMITS=true where Avalon Flow is installed.";
const RUN_NOW_ON = "Runs it once on the newest mail it matches, even past its monthly limit.";
const RUN_NOW_OFF = "Runs it once on the newest mail it matches.";

let unmount: (() => Promise<void>) | null = null;
afterEach(async () => {
  await unmount?.();
  unmount = null;
});

async function render(
  limitsOn: boolean,
  viewer: "owner" | "co_owner" = "owner",
  paused = false,
  leads: Array<Record<string, unknown>> = [{ agentId: "agt_finance", name: "Finance" }],
) {
  state.limitsOn = limitsOn;
  state.viewer = viewer;
  state.paused = paused;
  state.classes = null;
  state.leads = leads;
  state.resumed = [];
  state.asked = [];
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () =>
    root.render(<AvalonMailRuleScreen route={{ params: { ruleId: RULE } } as never} />),
  );
  unmount = () => act(async () => root.unmount());
  return container;
}

// Long values are broken with invisible marks for the phone's line wrapping.
const seen = (element: Element | null | undefined) =>
  element?.textContent?.replace(/[​⁠­]/g, "") ?? "";
const limitFact = (container: HTMLElement) =>
  [...container.querySelectorAll("[data-row]")].find((row) =>
    row.textContent?.startsWith("Monthly limit"),
  );
const runNowNote = (container: HTMLElement) =>
  [...container.querySelectorAll("section")]
    .find((section) => section.querySelector("h2")?.textContent === "Run now")
    ?.querySelector("footer");
const buttons = (container: HTMLElement) =>
  [...container.querySelectorAll("button")].map((one) => one.textContent);
const tap = (container: HTMLElement, label: string) =>
  act(async () =>
    [...container.querySelectorAll("button")].find((one) => one.textContent === label)?.click(),
  );

describe("a mail rule's page on the phone", () => {
  it("while the host switches limits off, says so where the limit was, keeps the count and claims no limit", async () => {
    const container = await render(false);
    expect(seen(limitFact(container)?.querySelector("[data-value]"))).toBe(
      ["12 this month", OFF, WHERE].join("\n"),
    );
    expect(seen(runNowNote(container))).toBe(RUN_NOW_OFF);
    expect(seen(container)).not.toContain("Runs at most");
    expect(seen(container)).not.toContain("monthly limit");
    expect(buttons(container)).not.toContain("Change limit");
  });

  it("tells both owners where limits are switched on", async () => {
    const container = await render(false, "co_owner");
    expect(seen(limitFact(container)?.querySelector("[data-value]"))).toBe(
      ["12 this month", OFF, WHERE].join("\n"),
    );
  });

  it("with limits on, shows the limit, offers to change it, and Run now says it goes past it", async () => {
    const container = await render(true);
    expect(seen(limitFact(container)?.querySelector("[data-value]"))).toBe(
      "Runs at most 30 times a month · 12 this month",
    );
    expect(buttons(container)).toContain("Change limit");
    expect(seen(runNowNote(container))).toBe(RUN_NOW_ON);
    expect(seen(container)).not.toContain(OFF);
  });

  it("resumes a paused rule on one tap while its own lead is still active", async () => {
    const container = await render(true, "owner", true);
    await tap(container, "Resume");
    expect(state.asked).toEqual([]);
    expect(state.resumed).toEqual(["agt_finance"]);
  });

  it("has a person pick a lead when the rule's own retired, then resumes on that tap", async () => {
    const container = await render(true, "owner", true, [
      { agentId: "agt_finance", name: "Finance", retired: true },
      { agentId: "agt_ops", name: "Ops" },
    ]);
    await tap(container, "Resume");
    expect(state.resumed).toEqual([]);
    await tap(container, "Ops");
    await tap(container, "Resume");
    expect(state.asked).toEqual([]);
    expect(state.resumed).toEqual(["agt_ops"]);
  });

  it("marks a stored rule with known_biller as unable to run while keeping Remove", async () => {
    state.classes = ["known_biller"];
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () =>
      root.render(<AvalonMailRuleScreen route={{ params: { ruleId: RULE } } as never} />),
    );
    unmount = () => act(async () => root.unmount());
    expect(seen(container)).toContain("This rule can't run");
    expect(seen(container)).toContain("Edit this rule to choose another condition, or remove it.");
    expect(buttons(container)).toContain("Remove");
    expect(buttons(container)).not.toContain("Run now");
    expect(buttons(container)).not.toContain("Preview");
    expect(buttons(container)).not.toContain("Pause");
  });
});
