import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonMailRule } from "@t3tools/contracts/avalonMailRules";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";

import { render } from "../../../test/render";
import { AppAtomRegistryProvider } from "../../rpc/atomRegistry";
import { AvalonMailRulePage, AvalonMailRulesBlock } from "./AvalonMailRules";

const { MAILBOX, SUPPORT, RULE, host } = vi.hoisted(() => ({
  MAILBOX: "con_01JDCXB3M5N7P9Q2R4S6T8V0WX",
  SUPPORT: "con_01JDCXB3M5N7P9Q2R4S6T8V0WY",
  RULE: "rule_9b1c4e7a2d5f8c3b6e9a1d4f7c2b5e8a3d6f9c1b4e7a2d5f8c3b6e9a1d4f7c2b",
  host: {
    limitsOn: true,
    paused: false,
    mailboxUnavailable: false,
    monthlyCap: 30,
    updatedAt: Date.UTC(2026, 10, 24),
    ownerCommands: true,
    viewer: { access: "owner", handovers: [] } as {
      readonly access: "owner" | "co_owner" | "member";
      readonly handovers?: ReadonlyArray<{ readonly thing: "mailbox"; readonly scope?: string }>;
    } | null,
    leads: [{ agentId: "agt_finance", name: "Finance" }] as Array<Record<string, unknown>>,
    resumed: [] as Array<string>,
    stopped: [] as Array<string>,
    historyReads: 0,
    reread: () => {},
    rereadMe: () => {},
  },
}));

vi.mock("@t3tools/client-runtime/avalon/avalonAccess", async (importOriginal) => {
  const real = await importOriginal<typeof import("@t3tools/client-runtime/avalon/avalonAccess")>();
  const { Atom: A } = await import("effect/reactivity");
  const { appAtomRegistry: registry } = await import("../../rpc/atomRegistry");
  const me = A.make(() => host.viewer as never).pipe(A.keepAlive);
  host.rereadMe = () => registry.refresh(me);
  return {
    ...real,
    avalonAccessMeAtom: () => me,
  };
});

vi.mock(import("../useAvalonHost"), async (importOriginal) => ({
  ...(await importOriginal()),
  avalonHostConnected: () => true,
}));

// Resume records which lead it was sent with, Pause its rule; every other send is the real one.
vi.mock("@t3tools/client-runtime/avalon/react/avalonMailRulesHooks", async (importOriginal) => {
  const real =
    await importOriginal<
      typeof import("@t3tools/client-runtime/avalon/react/avalonMailRulesHooks")
    >();
  return {
    makeAvalonMailRulesHooks: ((app) => {
      const hooks = real.makeAvalonMailRulesHooks(app);
      return {
        ...hooks,
        useMailRuleSends: (target) => ({
          ...hooks.useMailRuleSends(target),
          pause: async (ruleId) => {
            host.stopped.push(ruleId);
            return { ok: true, value: null as never } as const;
          },
          resume: async (_rule, agentId) => {
            host.resumed.push(agentId);
            return { ok: true } as const;
          },
        }),
      };
    }) as typeof real.makeAvalonMailRulesHooks,
  };
});

// Only who is looking is set here; the lines are the shared ones.

vi.mock(import("../avalonClient"), async (importOriginal) => {
  const real = await importOriginal();
  const { Effect } = await import("effect");
  const { Atom: A, AsyncResult: R } = await import("effect/reactivity");
  const { appAtomRegistry: registry } = await import("../../rpc/atomRegistry");
  const rule = {
    orgId: "org_1",
    connectionId: MAILBOX,
    ruleId: RULE,
    match: {
      from: [{ domain: "junipercold.example" }],
      subjectHas: ["invoice"],
      withFile: true,
      classes: null,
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
    createdAt: Date.UTC(2026, 10, 24),
    updatedAt: Date.UTC(2026, 10, 24),
  } as unknown as AvalonMailRule;
  const currentRule = (): AvalonMailRule => ({
    ...rule,
    monthlyCap: host.monthlyCap,
    updatedAt: host.updatedAt,
    ...(host.paused ? { state: "paused" as const, pausedWhy: "person" as const } : {}),
    ...(host.mailboxUnavailable ? { mailboxUnavailable: true as const } : {}),
  });
  const granted = A.make("granted" as const);
  const allowed = A.make(() => true);
  const ownerOnly = A.make(() => host.ownerCommands).pipe(A.keepAlive);
  const rules = A.make(() =>
    R.success({
      rules: [currentRule()],
      limitsOn: host.limitsOn,
    }),
  ).pipe(A.keepAlive);
  const agents = A.make(() => R.success({ leads: host.leads })).pipe(A.keepAlive);
  host.reread = () => {
    registry.refresh(rules);
    registry.refresh(agents);
    registry.refresh(ownerOnly);
    host.rereadMe();
  };
  const history = A.make(() => {
    host.historyReads += 1;
    return R.success({ entries: [] });
  });
  // Spread through a type parameter, so each fake keeps the real command's type.
  const fake = <C extends object>(real: C, extra: object): C => ({ ...real, ...extra });
  const permitted = <C extends object>(command: C, gate = allowed) =>
    fake(command, { permissionAtom: () => gate });
  const client = real.avalonClient;
  return {
    ...real,
    avalonClient: {
      ...client,
      agents: (() => agents) as unknown as typeof client.agents,
      mailRules: (() => rules) as unknown as typeof client.mailRules,
      mailRuleHistory: (() => history) as unknown as typeof client.mailRuleHistory,
      mailRulesList: fake(client.mailRulesList, { permissionStateAtom: () => granted }),
      mailRuleCreate: permitted(client.mailRuleCreate, ownerOnly),
      mailRulePause: permitted(client.mailRulePause),
      mailRuleResume: permitted(client.mailRuleResume),
      mailRuleRemove: permitted(client.mailRuleRemove),
      mailRuleHistoryRead: permitted(client.mailRuleHistoryRead),
      mailRulePreview: permitted(client.mailRulePreview, ownerOnly),
      mailRuleRunNow: permitted(client.mailRuleRunNow, ownerOnly),
      mailRuleSetLimit: fake(permitted(client.mailRuleSetLimit, ownerOnly), {
        run: (_registry: unknown, { input }: { readonly input: { readonly monthlyCap: number } }) =>
          Effect.sync(() => {
            host.monthlyCap = input.monthlyCap;
            host.updatedAt += 1000;
            return currentRule();
          }),
      }),
      mailRuleUpdate: permitted(client.mailRuleUpdate, ownerOnly),
    },
  };
});

const RUN_NOW_ON = "Runs it once on the newest mail it matches, even past its monthly limit.";
const RUN_NOW_OFF = "Runs it once on the newest mail it matches.";

function setup(
  limitsOn: boolean,
  paused = false,
  leads: Array<Record<string, unknown>> = [{ agentId: "agt_finance", name: "Finance" }],
  viewer: typeof host.viewer = { access: "owner", handovers: [] },
) {
  host.limitsOn = limitsOn;
  host.paused = paused;
  host.mailboxUnavailable = false;
  host.monthlyCap = 30;
  host.updatedAt = Date.UTC(2026, 10, 24);
  host.ownerCommands = viewer?.access !== "member";
  host.viewer = viewer;
  host.leads = leads;
  host.resumed = [];
  host.stopped = [];
  host.historyReads = 0;
  host.reread();
}

const screen = () => (
  <AppAtomRegistryProvider>
    <AvalonMailRulePage
      environmentId={"env_1" as EnvironmentId}
      orgId={"org_1" as AvalonOrgId}
      connectionId={MAILBOX}
      ruleId={RULE}
      mailbox="accounts@ambermill.example"
      onGone={() => {}}
    />
  </AppAtomRegistryProvider>
);

/** The page once its rule has loaded, as a person reads it. */
async function shown() {
  await expect.element(page.getByText("What the agent is asked to do")).toBeVisible();
  return document.body.innerText;
}

describe("Settings → Connections → a mail rule's page", () => {
  it("while the host switches limits off, says nothing of a limit", async () => {
    setup(false);
    await using _screen = await render(screen());
    const text = await shown();
    expect(text).not.toContain("Monthly limit");
    expect(text).toContain(`Run now\n${RUN_NOW_OFF}\n`);
    expect(text).not.toContain(RUN_NOW_ON);
    expect(text).not.toContain("Runs at most");
    expect(page.getByRole("button", { name: "Change limit" }).elements()).toHaveLength(0);
  });

  it("with limits on, shows the limit, offers to change it, and Run now says it goes past it", async () => {
    setup(true);
    await using _screen = await render(screen());
    const text = await shown();
    expect(text).toContain("Runs at most 30 times a month · 12 this month");
    expect(text).toContain(`Run now\n${RUN_NOW_ON}\n`);
    await expect.element(page.getByRole("button", { name: "Change limit" })).toBeVisible();
  });

  it("resumes a paused rule on one tap while its own lead is still active", async () => {
    setup(true, true);
    await using _screen = await render(screen());
    await shown();
    await page.getByRole("button", { name: "Resume", exact: true }).click();
    await vi.waitFor(() => expect(host.resumed).toEqual(["agt_finance"]));
    expect(page.getByRole("alertdialog").elements()).toHaveLength(0);
  });

  it("asks which lead before resuming a rule whose lead retired", async () => {
    setup(true, true, [
      { agentId: "agt_finance", name: "Finance", retired: true },
      { agentId: "agt_ops", name: "Ops" },
    ]);
    await using _screen = await render(screen());
    await shown();
    await page.getByRole("button", { name: "Resume", exact: true }).click();
    const ask = page.getByRole("alertdialog");
    await expect.element(ask.getByRole("combobox")).toBeVisible();
    expect(host.resumed).toEqual([]);
  });

  it("hides Resume and does not read history for a teammate whose handover is for another mailbox", async () => {
    setup(true, true, [{ agentId: "agt_finance", name: "Finance" }], {
      access: "member",
      handovers: [{ thing: "mailbox", scope: SUPPORT }],
    });
    {
      await using _screen = await render(screen());
      await shown();
      expect(page.getByRole("button", { name: "Resume", exact: true }).elements()).toHaveLength(0);
      expect(page.getByRole("button", { name: "Details", exact: true }).elements()).toHaveLength(0);
      await expect.element(page.getByRole("button", { name: "Remove", exact: true })).toBeVisible();
      expect(host.historyReads).toBe(0);
    }
    // With the rule's own mailbox handed over, Resume and history are offered again.
    setup(true, true, [{ agentId: "agt_finance", name: "Finance" }], {
      access: "member",
      handovers: [{ thing: "mailbox", scope: MAILBOX }],
    });
    await using _screen = await render(screen());
    await shown();
    await expect.element(page.getByRole("button", { name: "Resume", exact: true })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Details", exact: true })).toBeVisible();
    expect(host.historyReads).toBeGreaterThan(0);
  });

  it("a paused rule offers no Run now, and hides Resume and Preview only while its mailbox is unavailable, even after a limit change", async () => {
    setup(true, true);
    await using _screen = await render(screen());
    await shown();
    // Save a new limit so the page holds `saved` at the same `updatedAt` as the refreshed list.
    await page.getByRole("button", { name: "Change limit", exact: true }).click();
    await page.getByRole("textbox", { name: "Runs a month, at most" }).fill("40");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect
      .element(page.getByText("Runs at most 40 times a month · 12 this month"))
      .toBeVisible();
    await expect.element(page.getByRole("button", { name: "Resume", exact: true })).toBeVisible();
    expect(page.getByRole("button", { name: "Run now", exact: true }).elements()).toHaveLength(0);

    // Pause the mailbox without changing rule.updatedAt or reopening the page.
    host.mailboxUnavailable = true;
    host.reread();
    await vi.waitFor(() => {
      expect(page.getByRole("button", { name: "Resume", exact: true }).elements()).toHaveLength(0);
      expect(page.getByRole("button", { name: "Run now", exact: true }).elements()).toHaveLength(0);
    });
    await expect.element(page.getByRole("button", { name: "Remove", exact: true })).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Change limit", exact: true }))
      .toBeVisible();
    await page.getByRole("button", { name: "Details", exact: true }).click();
    expect(page.getByRole("button", { name: "Preview", exact: true }).elements()).toHaveLength(0);
    await expect.element(page.getByText("Runs in the last 30 days")).toBeVisible();

    // Resume the mailbox: buttons come back without reopening the page.
    host.mailboxUnavailable = false;
    host.reread();
    await expect.element(page.getByRole("button", { name: "Resume", exact: true })).toBeVisible();
    expect(page.getByRole("button", { name: "Run now", exact: true }).elements()).toHaveLength(0);
    await expect.element(page.getByRole("button", { name: "Preview", exact: true })).toBeVisible();
  });
});

describe("Settings → Connections → the list of mail rules", () => {
  const opened: Array<string> = [];
  const list = () => (
    <AppAtomRegistryProvider>
      <AvalonMailRulesBlock
        environmentId={"env_1" as EnvironmentId}
        orgId={"org_1" as AvalonOrgId}
        mailboxes={[]}
        onOpen={(ruleId) => opened.push(ruleId)}
      />
    </AppAtomRegistryProvider>
  );

  it("turns a rule off and on with its one switch, without opening it", async () => {
    setup(true);
    {
      await using _screen = await render(list());
      const flip = page.getByRole("switch");
      await expect.element(flip).toBeChecked();
      await flip.click();
      await vi.waitFor(() => expect(host.stopped).toEqual([RULE]));
      expect(page.getByRole("button", { name: /^(Edit|Pause|Remove)$/ }).elements()).toEqual([]);
    }
    setup(true, true);
    await using _screen = await render(list());
    await expect.element(page.getByRole("switch")).not.toBeChecked();
    await page.getByRole("switch").click();
    await vi.waitFor(() => expect(host.resumed).toEqual(["agt_finance"]));
    expect(opened).toEqual([]);
  });

  it("omits the switch on a paused rule for a mailbox the teammate doesn't hold, while keeping Pause on an active one", async () => {
    const supportOnly = {
      access: "member" as const,
      handovers: [{ thing: "mailbox" as const, scope: SUPPORT }],
    };
    setup(true, true, [{ agentId: "agt_finance", name: "Finance" }], supportOnly);
    {
      await using _screen = await render(list());
      await expect.element(page.getByText("Paused", { exact: true })).toBeVisible();
      expect(page.getByRole("switch").elements()).toHaveLength(0);
    }
    setup(true, false, [{ agentId: "agt_finance", name: "Finance" }], supportOnly);
    await using _screen = await render(list());
    await expect.element(page.getByRole("switch")).toBeChecked();
  });
});
