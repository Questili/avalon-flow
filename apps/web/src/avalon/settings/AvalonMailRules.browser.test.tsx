import type { EnvironmentId, AvalonMailRule, AvalonOrgId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";

import { render } from "../../../test/render";
import { AppAtomRegistryProvider } from "../../rpc/atomRegistry";
import { AvalonMailRulePage, AvalonMailRulesBlock } from "./AvalonMailRules";

const { MAILBOX, RULE, host } = vi.hoisted(() => ({
  MAILBOX: "con_01JDCXB3M5N7P9Q2R4S6T8V0WX",
  RULE: "rule_9b1c4e7a2d5f8c3b6e9a1d4f7c2b5e8a3d6f9c1b4e7a2d5f8c3b6e9a1d4f7c2b",
  host: {
    limitsOn: true,
    paused: false,
    leads: [{ agentId: "agt_finance", name: "Finance" }] as Array<Record<string, unknown>>,
    resumed: [] as Array<string>,
    stopped: [] as Array<string>,
    reread: () => {},
  },
}));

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
  const granted = A.make("granted" as const);
  const allowed = A.make(() => true);
  const rules = A.make(() =>
    R.success({
      rules: [host.paused ? { ...rule, state: "paused", pausedWhy: "person" } : rule],
      limitsOn: host.limitsOn,
    }),
  ).pipe(A.keepAlive);
  const agents = A.make(() => R.success({ leads: host.leads })).pipe(A.keepAlive);
  host.reread = () => {
    registry.refresh(rules);
    registry.refresh(agents);
  };
  const history = A.make(() => R.success({ entries: [] }));
  // Spread through a type parameter, so each fake keeps the real command's type.
  const fake = <C extends object>(real: C, extra: object): C => ({ ...real, ...extra });
  const permitted = <C extends object>(command: C) =>
    fake(command, { permissionAtom: () => allowed });
  const client = real.avalonClient;
  return {
    ...real,
    avalonClient: {
      ...client,
      agents: (() => agents) as unknown as typeof client.agents,
      mailRules: (() => rules) as unknown as typeof client.mailRules,
      mailRuleHistory: (() => history) as unknown as typeof client.mailRuleHistory,
      mailRulesList: fake(client.mailRulesList, { permissionStateAtom: () => granted }),
      mailRuleCreate: permitted(client.mailRuleCreate),
      mailRulePause: permitted(client.mailRulePause),
      mailRuleResume: permitted(client.mailRuleResume),
      mailRuleRemove: permitted(client.mailRuleRemove),
      mailRuleHistoryRead: permitted(client.mailRuleHistoryRead),
      mailRulePreview: permitted(client.mailRulePreview),
      mailRuleRunNow: permitted(client.mailRuleRunNow),
      mailRuleSetLimit: permitted(client.mailRuleSetLimit),
    },
  };
});

const RUN_NOW_ON = "Runs it once on the newest mail it matches, even past its monthly limit.";
const RUN_NOW_OFF = "Runs it once on the newest mail it matches.";

function setup(
  limitsOn: boolean,
  paused = false,
  leads: Array<Record<string, unknown>> = [{ agentId: "agt_finance", name: "Finance" }],
) {
  host.limitsOn = limitsOn;
  host.paused = paused;
  host.leads = leads;
  host.resumed = [];
  host.stopped = [];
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
});
