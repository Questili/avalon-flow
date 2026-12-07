import type { EnvironmentId, KinMailRuleCreateInput, KinOrgId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";

import { render } from "../../../test/render";
import { AppAtomRegistryProvider } from "../../rpc/atomRegistry";
import { KinMailRuleNew } from "./KinMailRuleNew";
import { KinMailRulesBlock } from "./KinMailRules";

const host = vi.hoisted(() => ({
  allowed: true,
  leads: [] as Array<{ agentId: string; name: string; retired?: true }>,
  created: [] as Array<unknown>,
  chats: [] as Array<unknown>,
  refuse: null as string | null,
  reread: () => {},
}));

vi.mock(import("../useKinHost"), async (importOriginal) => ({
  ...(await importOriginal()),
  kinHostConnected: () => true,
}));

vi.mock(import("../kinClient"), async (importOriginal) => {
  const real = await importOriginal();
  const { Atom: A, AsyncResult: R } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  const { KinChatError } = await import("@t3tools/contracts");
  const granted = A.make("granted" as const);
  const { appAtomRegistry: registry } = await import("../../rpc/atomRegistry");
  const agents = A.make(() => R.success({ leads: [...host.leads] })).pipe(A.keepAlive);
  host.reread = () => registry.refresh(agents);
  const allowed = A.make(() => host.allowed);
  const noRules = A.make(() => R.success({ rules: [] }));
  // Spread through a type parameter, so the fake keeps the real command's type.
  const fake = <C extends object>(real: C, extra: object) => ({ ...real, ...extra });
  return {
    ...real,
    kinClient: {
      ...real.kinClient,
      agents: (() => agents) as unknown as typeof real.kinClient.agents,
      mailRulesList: fake(real.kinClient.mailRulesList, { permissionStateAtom: () => granted }),
      mailRules: (() => noRules) as unknown as typeof real.kinClient.mailRules,
      mailRuleCreate: fake(real.kinClient.mailRuleCreate, {
        permissionAtom: () => allowed,
        run: async (_registry: unknown, { input }: { readonly input: unknown }) => {
          host.created.push(input);
          if (host.refuse !== null)
            return R.failure(
              Cause.fail(new KinChatError({ reason: "invalid_state", message: host.refuse })),
            );
          return R.success({ ...(input as object), ruleId: "rule_new" });
        },
      }),
      chatWithAgent: fake(real.kinClient.chatWithAgent, {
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
  orgId: "org_1" as KinOrgId,
};

function setup(leads: typeof host.leads = [{ agentId: "agent_finance", name: "Ledger" }]) {
  host.allowed = true;
  host.leads = leads;
  host.created = [];
  host.chats = [];
  host.refuse = null;
  host.reread();
}

const screen = () => (
  <AppAtomRegistryProvider>
    <KinMailRuleNew {...target} connectionId="conn_mail" />
  </AppAtomRegistryProvider>
);

describe("KinMailRuleNew: Settings' New rule", () => {
  it("turns a rule on from the card's fields, in the viewer's chat with the lead", async () => {
    setup();
    await using _view = await render(screen());
    await page.getByRole("button", { name: "New rule" }).click();
    await expect.element(page.getByRole("dialog", { name: "New mail rule" })).toBeVisible();

    await userEvent.fill(page.getByLabelText("From"), "billing@junipercold.example");
    await userEvent.fill(page.getByLabelText("Subject has"), "Invoice");
    await page.getByText("Only mail with a file").click();
    await page.getByText("Newsletters and other automated mail").click();
    await userEvent.fill(page.getByLabelText("What the lead does"), "File the bill.");
    await expect.element(page.getByLabelText("Monthly limit")).not.toBeInTheDocument();
    await page.getByRole("button", { name: "Turn on" }).click();

    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    expect(host.chats).toEqual([{ orgId: "org_1", agentId: "agent_finance" }]);
    expect(host.created).toHaveLength(1);
    const sent = host.created[0] as KinMailRuleCreateInput;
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
    await expect.element(page.getByText("Say what the lead should do.")).toBeVisible();
    expect(host.created).toEqual([]);

    host.refuse = "com is a domain ending that many companies share.";
    await userEvent.fill(page.getByLabelText("From"), "com.example");
    await userEvent.fill(page.getByLabelText("What the lead does"), "File it.");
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
        <KinMailRuleNew
          {...target}
          mailboxes={[
            { connectionId: "conn_a", name: "accounts@ours.example" },
            { connectionId: "conn_b", name: "hello@ours.example" },
          ]}
        />
      </AppAtomRegistryProvider>,
    );
    await page.getByRole("button", { name: "New rule" }).click();
    await userEvent.fill(page.getByLabelText("What the lead does"), "File it.");
    await page.getByRole("button", { name: "Turn on" }).click();
    await expect.element(page.getByText("Choose a mailbox.")).toBeVisible();
    expect(host.created).toEqual([]);
  });

  it("isn't offered on the list of every mailbox's rules when no mailbox is on", async () => {
    setup();
    await using _view = await render(
      <AppAtomRegistryProvider>
        <KinMailRuleNew {...target} mailboxes={[]} />
      </AppAtomRegistryProvider>,
    );
    await expect.element(page.getByRole("button", { name: "New rule" })).not.toBeInTheDocument();
  });

  it("waits with a reason when no lead is active", async () => {
    setup([{ agentId: "agent_old", name: "Old", retired: true }]);
    await using _view = await render(screen());
    await page.getByRole("button", { name: "New rule" }).click();
    await expect
      .element(page.getByText("There's no active lead to run it. Add or restore a lead first."))
      .toBeVisible();
    await expect.element(page.getByRole("button", { name: "Turn on" })).toBeDisabled();
  });

  it("an empty Rules list points to New rule only for someone who has it", async () => {
    setup();
    const rules = () => (
      <AppAtomRegistryProvider>
        <KinMailRulesBlock {...target} connectionId="conn_mail" onOpen={() => {}} />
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

  it("an empty list of every mailbox's rules with no mailbox on doesn't point to New rule", async () => {
    setup();
    await using _view = await render(
      <AppAtomRegistryProvider>
        <KinMailRuleNew {...target} mailboxes={[]} />
        <KinMailRulesBlock {...target} mailboxes={[]} onOpen={() => {}} />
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
