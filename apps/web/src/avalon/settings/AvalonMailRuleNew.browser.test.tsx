import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonMailRule, AvalonMailRuleCreateInput } from "@t3tools/contracts/avalonMailRules";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";

import { avalonMailRuleMailboxOff } from "@t3tools/client-runtime/avalon/avalonMailRuleDraft";
import { render } from "../../../test/render";
import { avalonDraftAtom, avalonDraftKey } from "../avalonDraft";
import { AppAtomRegistryProvider, appAtomRegistry } from "../../rpc/atomRegistry";
import { AvalonMailRuleEdit, AvalonMailRuleNew } from "./AvalonMailRuleNew";
import { AvalonMailRulesBlock } from "./AvalonMailRules";

const host = vi.hoisted(() => ({
  allowed: true,
  leads: [] as Array<{ agentId: string; name: string; retired?: true }>,
  created: [] as Array<unknown>,
  messages: [] as Array<unknown>,
  updated: [] as Array<unknown>,
  chats: [] as Array<unknown>,
  refuse: null as string | null,
  rules: [] as Array<unknown>,
  reread: () => {},
}));

vi.mock(import("../useAvalonHost"), async (importOriginal) => ({
  ...(await importOriginal()),
  avalonHostConnected: () => true,
}));

vi.mock(import("../avalonClient"), async (importOriginal) => {
  const real = await importOriginal();
  const { Atom: A, AsyncResult: R } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  const { AvalonChatError } = await import("@t3tools/contracts/avalonChat");
  const granted = A.make("granted" as const);
  const holdsMailbox = A.make(true);
  const { appAtomRegistry: registry } = await import("../../rpc/atomRegistry");
  const agents = A.make(() => R.success({ leads: [...host.leads] })).pipe(A.keepAlive);
  host.reread = () => registry.refresh(agents);
  const allowed = A.make(() => host.allowed);
  const listed = A.make(() => R.success({ rules: [...host.rules] as Array<AvalonMailRule> }));
  // Spread through a type parameter, so the fake keeps the real command's type.
  const fake = <C extends object>(real: C, extra: object) => ({ ...real, ...extra });
  return {
    ...real,
    avalonClient: {
      ...real.avalonClient,
      agents: (() => agents) as unknown as typeof real.avalonClient.agents,
      mailRulesList: fake(real.avalonClient.mailRulesList, { permissionStateAtom: () => granted }),
      mailRuleResume: fake(real.avalonClient.mailRuleResume, {
        permissionAtom: () => holdsMailbox,
      }),
      mailRules: (() => listed) as unknown as typeof real.avalonClient.mailRules,
      mailRuleCreate: fake(real.avalonClient.mailRuleCreate, {
        permissionAtom: () => allowed,
        run: async (_registry: unknown, { input }: { readonly input: unknown }) => {
          host.created.push(input);
          if (host.refuse !== null)
            return R.failure(
              Cause.fail(new AvalonChatError({ reason: "invalid_state", message: host.refuse })),
            );
          return R.success({ ...(input as object), ruleId: "rule_new" });
        },
      }),
      mailRuleUpdate: fake(real.avalonClient.mailRuleUpdate, {
        permissionAtom: () => allowed,
        run: async (_registry: unknown, { input }: { readonly input: unknown }) => {
          host.updated.push(input);
          if (host.refuse !== null)
            return R.failure(
              Cause.fail(new AvalonChatError({ reason: "invalid_state", message: host.refuse })),
            );
          return R.success({ ...(input as object) });
        },
      }),
      send: fake(real.avalonClient.send, {
        permissionAtom: () => allowed,
        run: async (_registry: unknown, { input }: { readonly input: unknown }) => {
          host.messages.push(input);
          return R.success({});
        },
      }),
      chatWithAgent: fake(real.avalonClient.chatWithAgent, {
        permissionAtom: () => allowed,
        run: async (_registry: unknown, { input }: { readonly input: unknown }) => {
          host.chats.push(input);
          return R.success({ chatId: "chat_direct" });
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

const target = {
  environmentId: "env_1" as EnvironmentId,
  orgId: "org_1" as AvalonOrgId,
};

function setup(leads: typeof host.leads = [{ agentId: "agent_finance", name: "Ledger" }]) {
  host.allowed = true;
  host.leads = leads;
  host.created = [];
  host.messages = [];
  host.updated = [];
  host.chats = [];
  host.refuse = null;
  host.rules = [];
  host.reread();
}

const ON = [{ connectionId: "conn_mail", name: "accounts@example.org" }];

const screen = () => (
  <AppAtomRegistryProvider>
    <AvalonMailRuleNew {...target} connectionId="conn_mail" mailboxes={ON} />
  </AppAtomRegistryProvider>
);

describe("AvalonMailRuleNew: Settings' New rule", () => {
  it("sends only a reviewed request to the chosen lead, never a rule or an email", async () => {
    setup([
      { agentId: "agent_finance", name: "Ledger" },
      { agentId: "agent_ops", name: "Ops" },
    ]);
    await using _view = await render(
      <AppAtomRegistryProvider>
        <AvalonMailRulesBlock
          {...target}
          mailboxes={[{ connectionId: "conn_mail", name: "accounts@example.org" }]}
          onOpen={() => {}}
        />
      </AppAtomRegistryProvider>,
    );
    const draft = avalonDraftAtom(
      avalonDraftKey(target.environmentId, target.orgId, "chat_direct"),
    );
    appAtomRegistry.set(draft, "Unfinished direct message");
    await page.getByRole("button", { name: "Ask an agent for a rule" }).click();
    await page.getByRole("combobox", { name: "Agent" }).click();
    await page.getByRole("option", { name: "Ops" }).click();
    await userEvent.fill(page.getByLabelText("Your request"), "Propose a rule to flag invoices.");
    expect(host.chats).toEqual([]);
    expect(host.messages).toEqual([]);
    expect(appAtomRegistry.get(draft)).toBe("Unfinished direct message");
    expect(host.created).toEqual([]);
    await page.getByRole("button", { name: "Send request" }).click();
    await expect
      .element(page.getByText("Request sent. Check your chat with Ops for the proposal."))
      .toBeVisible();
    expect(host.chats).toEqual([{ orgId: target.orgId, agentId: "agent_ops" }]);
    expect(host.messages).toEqual([
      {
        chatId: "chat_direct",
        clientMessageId: expect.any(String),
        body: "accounts@example.org\nPropose a rule to flag invoices.",
      },
    ]);
    expect(host.created).toEqual([]);
    expect(appAtomRegistry.get(draft)).toBe("Unfinished direct message");
    appAtomRegistry.set(draft, "");
  });

  it("turns a rule on from the card's fields, in the viewer's chat with the lead", async () => {
    setup();
    await using _view = await render(screen());
    await page.getByRole("button", { name: "New rule" }).click();
    await expect.element(page.getByRole("dialog", { name: "New mail rule" })).toBeVisible();

    await userEvent.fill(page.getByLabelText("From"), "billing@junipercold.example");
    await userEvent.fill(page.getByLabelText("Subject has"), "Invoice");
    await page.getByText("Only mail with a file").click();
    await expect
      .element(page.getByText("Newsletters and other automated mail"))
      .not.toBeInTheDocument();
    await page.getByRole("button", { name: "More filters" }).click();
    await page.getByText("Newsletters and other automated mail").click();
    await expect.element(page.getByRole("button", { name: "More filters · 1 on" })).toBeVisible();
    await userEvent.fill(page.getByLabelText("What the agent does"), "File the bill.");
    await expect.element(page.getByLabelText("Monthly limit")).not.toBeInTheDocument();
    await page.getByRole("button", { name: "Turn on" }).click();

    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    expect(host.chats).toEqual([{ orgId: "org_1", agentId: "agent_finance" }]);
    expect(host.created).toHaveLength(1);
    const sent = host.created[0] as AvalonMailRuleCreateInput;
    expect({ ...sent, tapId: "tap" }).toEqual({
      orgId: "org_1",
      connectionId: "conn_mail",
      agentId: "agent_finance",
      chatId: "chat_direct",
      tapId: "tap",
      match: {
        from: [{ address: "billing@junipercold.example" }],
        subjectHas: ["Invoice"],
        withFile: true,
        classes: ["automated"],
      },
      what: "File the bill.",
    });
    expect(sent.tapId).not.toBe("");
  });

  it("shows each field's problem before sending, and the host's reason after", async () => {
    setup();
    await using _view = await render(screen());
    await page.getByRole("button", { name: "New rule" }).click();
    await userEvent.fill(page.getByLabelText("From"), "nobody");
    await page.getByRole("button", { name: "Turn on" }).click();
    await expect
      .element(page.getByText("nobody isn't an email address or a domain."))
      .toBeVisible();
    await expect.element(page.getByText("Say what the agent should do.")).toBeVisible();
    expect(host.created).toEqual([]);

    host.refuse = "com is a domain ending that many companies share.";
    await userEvent.fill(page.getByLabelText("From"), "com.example");
    await userEvent.fill(page.getByLabelText("What the agent does"), "File it.");
    await page.getByRole("button", { name: "Turn on" }).click();
    await expect
      .element(page.getByText("com is a domain ending that many companies share."))
      .toBeVisible();
    await expect.element(page.getByRole("dialog", { name: "New mail rule" })).toBeVisible();
  });

  it("asks which mailbox on the list of every mailbox's rules", async () => {
    setup();
    await using _view = await render(
      <AppAtomRegistryProvider>
        <AvalonMailRuleNew
          {...target}
          mailboxes={[
            { connectionId: "conn_a", name: "accounts@ours.example" },
            { connectionId: "conn_b", name: "hello@ours.example" },
          ]}
        />
      </AppAtomRegistryProvider>,
    );
    await page.getByRole("button", { name: "New rule" }).click();
    await userEvent.fill(page.getByLabelText("What the agent does"), "File it.");
    await page.getByRole("button", { name: "Turn on" }).click();
    await expect.element(page.getByText("Choose a mailbox.")).toBeVisible();
    expect(host.created).toEqual([]);
  });

  it("isn't offered on the list of every mailbox's rules when no mailbox is on", async () => {
    setup();
    await using _view = await render(
      <AppAtomRegistryProvider>
        <AvalonMailRuleNew {...target} mailboxes={[]} />
      </AppAtomRegistryProvider>,
    );
    await expect.element(page.getByRole("button", { name: "New rule" })).not.toBeInTheDocument();
  });

  it("waits with a reason when no lead is active", async () => {
    setup([{ agentId: "agent_old", name: "Old", retired: true }]);
    await using _view = await render(screen());
    await page.getByRole("button", { name: "New rule" }).click();
    await expect
      .element(page.getByText("There's no active agent to run it. Add or restore one first."))
      .toBeVisible();
    await expect.element(page.getByRole("button", { name: "Turn on" })).toBeDisabled();
  });

  it("an empty Rules list points to New rule only for someone who has it", async () => {
    setup();
    const rules = () => (
      <AppAtomRegistryProvider>
        <AvalonMailRulesBlock
          {...target}
          connectionId="conn_mail"
          mailboxes={ON}
          onOpen={() => {}}
        />
      </AppAtomRegistryProvider>
    );
    {
      await using _view = await render(rules());
      await expect
        .element(page.getByText("No rules yet. Make one with New rule, or ask an agent in chat."))
        .toBeVisible();
    }
    host.allowed = false;
    await using _view = await render(rules());
    await expect
      .element(
        page.getByText(
          "No rules yet. Ask an agent in chat for one. It turns on when you tap its card.",
        ),
      )
      .toBeVisible();
  });

  it("a paused mailbox's own page offers no new rule, and says to resume it", async () => {
    setup();
    await using _view = await render(
      <AppAtomRegistryProvider>
        <AvalonMailRulesBlock
          {...target}
          connectionId="conn_mail"
          mailboxes={[]}
          mailboxOff={avalonMailRuleMailboxOff({ state: "active", paused: true })}
          onOpen={() => {}}
        />
      </AppAtomRegistryProvider>,
    );
    await expect
      .element(page.getByText("This mailbox is paused. Resume it to make a rule."))
      .toBeVisible();
    expect(page.getByRole("button", { name: /New rule|Ask an agent/ }).elements()).toEqual([]);
  });

  it("an empty list of every mailbox's rules with no mailbox on doesn't point to New rule", async () => {
    setup();
    await using _view = await render(
      <AppAtomRegistryProvider>
        <AvalonMailRuleNew {...target} mailboxes={[]} />
        <AvalonMailRulesBlock {...target} mailboxes={[]} onOpen={() => {}} />
      </AppAtomRegistryProvider>,
    );
    await expect
      .element(
        page.getByText(
          "No rules yet. A rule needs a company mailbox that's on; then ask an agent in chat for one.",
        ),
      )
      .toBeVisible();
    await expect.element(page.getByRole("button", { name: "New rule" })).not.toBeInTheDocument();
    await expect.element(page.getByText(/Make one with New rule/)).not.toBeInTheDocument();
  });

  it("isn't offered to someone the host won't let make rules", async () => {
    setup();
    host.allowed = false;
    await using _view = await render(screen());
    await expect.element(page.getByRole("button", { name: "New rule" })).not.toBeInTheDocument();
  });
});

describe("AvalonMailRuleEdit: a rule's Edit", () => {
  const rule = {
    orgId: "org_1",
    connectionId: "conn_mail",
    ruleId: "rule_1",
    agentId: "agent_finance",
    chatId: "chat_direct",
    match: {
      from: [{ domain: "junipercold.example" }],
      subjectHas: ["Invoice"],
      withFile: true,
      classes: ["automated"],
    },
    wordingChanged: false,
    what: "File the bill.",
    saidBy: "person_owner",
    setterName: "Rhea",
    state: "on",
    pausedWhy: null,
    monthlyCap: 12,
    month: "2026-12",
    fired: 0,
    atLimit: false,
    lastWakeAt: null,
    createdAt: 0,
    updatedAt: 0,
  } as unknown as AvalonMailRule;
  const edit = () => (
    <AppAtomRegistryProvider>
      <AvalonMailRuleEdit {...target} rule={rule} />
    </AppAtomRegistryProvider>
  );

  it("opens the New rule form filled in and saves onto the same rule", async () => {
    setup();
    await using _view = await render(edit());
    await page.getByRole("button", { name: "Edit" }).click();
    await expect.element(page.getByRole("dialog", { name: "Edit mail rule" })).toBeVisible();
    await expect.element(page.getByLabelText("From")).toHaveValue("junipercold.example");
    await expect.element(page.getByLabelText("Subject has")).toHaveValue("Invoice");
    await expect.element(page.getByLabelText("Monthly limit")).not.toBeInTheDocument();
    await expect.element(page.getByLabelText("Mailbox")).not.toBeInTheDocument();
    await expect.element(page.getByLabelText("Agent")).not.toBeInTheDocument();

    await userEvent.fill(page.getByLabelText("What the agent does"), "File it and tell me.");
    await page.getByRole("button", { name: "Save" }).click();

    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    expect(host.created).toEqual([]);
    expect(host.chats).toEqual([]);
    expect(host.updated).toEqual([
      {
        orgId: "org_1",
        ruleId: "rule_1",
        match: rule.match,
        what: "File it and tell me.",
      },
    ]);
  });

  it("keeps the form open with the host's reason when it refuses", async () => {
    setup();
    host.refuse = "Avalon Flow can't find that mail rule.";
    await using _view = await render(edit());
    await page.getByRole("button", { name: "Edit" }).click();
    await page.getByRole("button", { name: "Save" }).click();
    await expect.element(page.getByText("Avalon Flow can't find that mail rule.")).toBeVisible();
    await expect.element(page.getByRole("dialog", { name: "Edit mail rule" })).toBeVisible();
  });

  it("names the agent it keeps", async () => {
    setup();
    await using _view = await render(edit());
    await page.getByRole("button", { name: "Edit" }).click();
    await expect
      .element(page.getByRole("dialog", { name: "Edit mail rule" }).getByText("Ledger"))
      .toBeVisible();
  });

  it("omits known_biller from the picker and marks an existing stored rule as unable to run", async () => {
    setup();
    const retiredRule = {
      ...rule,
      ruleId: "rule_retired",
      match: { from: [], subjectHas: [], withFile: null, classes: ["known_biller"] },
    } as unknown as AvalonMailRule;
    host.rules = [retiredRule];
    const view = await render(
      <AppAtomRegistryProvider>
        <AvalonMailRulesBlock
          {...target}
          connectionId="conn_mail"
          mailboxes={ON}
          onOpen={() => {}}
        />
      </AppAtomRegistryProvider>,
    );
    await expect.element(page.getByText("This rule can't run")).toBeVisible();
    await expect
      .element(page.getByText("Edit this rule to choose another condition, or remove it."))
      .toBeVisible();

    await page.getByRole("button", { name: "New rule" }).click();
    await page.getByRole("button", { name: "More filters" }).click();
    await expect.element(page.getByText("Mail from a known contact")).toBeVisible();
    await expect
      .element(page.getByText("Mail from a sender whose bill was filed before"))
      .not.toBeInTheDocument();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect.element(page.getByLabelText("From")).not.toBeInTheDocument();
    await view.unmount();

    await using _edit = await render(
      <AppAtomRegistryProvider>
        <AvalonMailRuleEdit {...target} rule={retiredRule} />
      </AppAtomRegistryProvider>,
    );
    await page.getByRole("button", { name: "Edit" }).click();
    await expect
      .element(page.getByText("Mail from a sender whose bill was filed before"))
      .not.toBeInTheDocument();
    await expect
      .element(page.getByText(/condition, mail from a sender whose bill was filed before, isn't/))
      .toBeVisible();
    await page.getByRole("button", { name: "Save" }).click();
    await expect
      .element(
        page.getByText("Choose a filter to replace the condition that isn't supported anymore."),
      )
      .toBeVisible();
    expect(host.updated).toEqual([]);

    await userEvent.fill(page.getByLabelText("From"), "junipercold.example");
    await page.getByRole("button", { name: "Save" }).click();
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    expect(host.updated).toEqual([
      {
        orgId: "org_1",
        ruleId: "rule_retired",
        match: {
          from: [{ domain: "junipercold.example" }],
          subjectHas: [],
          withFile: null,
          classes: null,
        },
        what: "File the bill.",
      },
    ]);
  });
});
