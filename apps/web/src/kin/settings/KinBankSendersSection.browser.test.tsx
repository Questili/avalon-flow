import type { KinBankSendersResult } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";

import { KIN_CHANGED } from "@t3tools/client-runtime/kin/kinAnswers";

import { render } from "../../../test/render";
import { AppAtomRegistryProvider } from "../../rpc/atomRegistry";
import { KinBankSendersSection } from "./KinBankSendersSection";

type Row = KinBankSendersResult["rows"][number];

const host = vi.hoisted(() => ({
  rows: [] as Array<Row>,
  calls: [] as Array<unknown>,
  allowed: true,
  refuse: null as string | null,
  show: () => {},
}));

vi.mock(import("../useKinHost"), async (importOriginal) => ({
  ...(await importOriginal()),
  kinHostConnected: () => true,
  useKinGate: () => null,
}));

vi.mock(import("../kinPictures"), async (importOriginal) => {
  const { AsyncResult } = await import("effect/reactivity");
  return { ...(await importOriginal()), useKinProfiles: () => AsyncResult.initial() };
});

vi.mock(import("../kinClient"), async (importOriginal) => {
  const real = await importOriginal();
  const { Atom: A, AsyncResult: R } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  const { appAtomRegistry: registry } = await import("../../rpc/atomRegistry");
  const { KinChatError } = await import("@t3tools/contracts");
  const read = A.make(() => R.success({ rows: [...host.rows] })).pipe(A.keepAlive);
  const noCompany = A.make(R.initial());
  const granted = A.make("granted" as const);
  const allowed = A.make(() => host.allowed);
  host.show = () => registry.refresh(read);
  const command = <C extends object>(real: C, name: string, state: Row["state"] | null) => ({
    ...real,
    permissionAtom: () => allowed,
    run: async (
      _registry: unknown,
      { input }: { readonly input: { readonly address: string } },
    ) => {
      host.calls.push({ name, ...input });
      if (host.refuse !== null)
        return R.failure(
          Cause.fail(new KinChatError({ reason: "conflict", message: host.refuse })),
        );
      host.rows = host.rows.flatMap((row) =>
        row.address !== input.address
          ? [row]
          : state === null
            ? []
            : [{ ...row, state, decidedBy: "Rhea", decidedAt: Date.UTC(2026, 10, 27) }],
      );
      return R.success(undefined);
    },
  });
  return {
    ...real,
    kinClient: {
      ...real.kinClient,
      bankSenders: (() => read) as unknown as typeof real.kinClient.bankSenders,
      companyProfile: (() => noCompany) as unknown as typeof real.kinClient.companyProfile,
      bankSendersList: { ...real.kinClient.bankSendersList, permissionStateAtom: () => granted },
      bankSendersAdd: command(real.kinClient.bankSendersAdd, "add", "approved"),
      bankSendersRemove: command(real.kinClient.bankSendersRemove, "remove", null),
      bankSendersApprove: command(real.kinClient.bankSendersApprove, "approve", "approved"),
      bankSendersDecline: command(real.kinClient.bankSendersDecline, "decline", "declined"),
    },
  };
});

vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand:
    (command: { run: (registry: unknown, input: unknown) => Promise<unknown> }) =>
    (input: unknown) =>
      command.run(null, input),
}));

const row = (overrides: Partial<Row>): Row => ({
  address: "alerts@harborbank.example",
  bankName: "Harbor Bank",
  state: "waiting",
  accounts: ["4821", "5530"],
  firstSeenAt: Date.UTC(2026, 10, 20),
  decidedAt: null,
  decidedBy: null,
  recordedCount: 0,
  heldCount: 2,
  askedInChat: true,
  ...overrides,
});

function setup(rows: Array<Row> = [row({})]) {
  host.rows = rows;
  host.calls.length = 0;
  host.allowed = true;
  host.refuse = null;
  host.show();
}

const section = () => (
  <AppAtomRegistryProvider>
    <KinBankSendersSection environmentId={"env-1" as never} orgId={"org-1" as never} />
  </AppAtomRegistryProvider>
);

describe("Settings → Bank alert addresses: a waiting address", () => {
  it("approves with the endings its alerts named, through its question", async () => {
    setup();
    await using _screen = await render(section());
    await expect.element(page.getByText("Harbor Bank · Accounts ending 4821, 5530")).toBeVisible();
    await expect.element(page.getByText(/answer in chat/)).not.toBeInTheDocument();

    const approve = page.getByRole("button", { name: "Approve: alerts@harborbank.example" });
    await userEvent.click(approve);
    const ask = page.getByRole("alertdialog");
    await expect
      .element(ask.getByText("Count alerts from alerts@harborbank.example?"))
      .toBeVisible();
    await expect
      .element(
        ask.getByText(
          "Its alerts about Harbor Bank accounts ending 4821, 5530 become Bank transactions, held ones too. Nothing is marked paid without a tap.",
        ),
      )
      .toBeVisible();
    await userEvent.click(ask.getByRole("button", { name: "Cancel" }));
    expect(host.calls).toEqual([]);

    await userEvent.click(approve);
    await userEvent.click(page.getByRole("alertdialog").getByRole("button", { name: "Approve" }));
    expect(host.calls).toEqual([
      {
        name: "approve",
        orgId: "org-1",
        address: "alerts@harborbank.example",
        accounts: ["4821", "5530"],
      },
    ]);
    await expect.element(page.getByText("Counting")).toBeVisible();
    await expect.element(page.getByRole("button", { name: /^Approve/ })).not.toBeInTheDocument();
  });

  it("declines, and says so when the address already changed", async () => {
    setup();
    await using _screen = await render(section());
    host.refuse = "This bank alert address has already changed.";
    await userEvent.click(page.getByRole("button", { name: "Decline: alerts@harborbank.example" }));
    await expect
      .element(page.getByRole("alertdialog").getByText("Decline alerts@harborbank.example?"))
      .toBeVisible();
    await userEvent.click(page.getByRole("alertdialog").getByRole("button", { name: "Decline" }));
    await expect.element(page.getByText(KIN_CHANGED)).toBeVisible();

    host.refuse = null;
    await userEvent.click(page.getByRole("button", { name: "Decline: alerts@harborbank.example" }));
    await userEvent.click(page.getByRole("alertdialog").getByRole("button", { name: "Decline" }));
    await expect.element(page.getByText("Not counted")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Count alerts" })).toBeVisible();
  });

  it("keeps the chat hint when an older host sent no endings", async () => {
    setup([row({ accounts: [] })]);
    await using _screen = await render(section());
    await expect.element(page.getByText("Waiting for the owner to answer in chat")).toBeVisible();
    await expect.element(page.getByRole("button", { name: /^Approve/ })).not.toBeInTheDocument();
  });

  it("keeps the chat hint and offers no answer to a session the host won't let answer", async () => {
    setup();
    host.allowed = false;
    await using _screen = await render(section());
    await expect.element(page.getByText("Waiting for the owner to answer in chat")).toBeVisible();
    await expect.element(page.getByRole("button", { name: /^Approve/ })).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: /^Decline/ })).not.toBeInTheDocument();
    expect(host.calls).toEqual([]);
  });
});
