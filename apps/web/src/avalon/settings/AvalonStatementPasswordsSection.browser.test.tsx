import "~/index.css";

import { EnvironmentId, AvalonOrgId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const host = vi.hoisted(() => ({
  read: null as
    | null
    | "failed"
    | "refused"
    | ReadonlyArray<{ account: string; label: string; rememberedAt: string }>,
  forgets: [] as string[],
  refuseForget: false,
}));

vi.mock("../useAvalonHost", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../useAvalonHost")>()),
  useAvalonGate: () => null,
}));

vi.mock("../../state/use-atom-command", async () => {
  const { AsyncResult } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  const { AvalonChatError } = await import("@t3tools/contracts");
  return {
    useAtomCommand:
      (command: { readonly label: string }) =>
      async ({ input }: { readonly input: { readonly account?: string } }) => {
        if (command.label !== "avalon:statement:forget-account") return AsyncResult.success({});
        host.forgets.push(input.account ?? "");
        if (host.refuseForget)
          return AsyncResult.failure(
            Cause.fail(new AvalonChatError({ reason: "not_allowed", message: "Owner only." })),
          );
        if (Array.isArray(host.read))
          host.read = host.read.filter((one) => one.account !== input.account);
        return AsyncResult.success({ accounts: host.read });
      },
  };
});

vi.mock("../avalonClient", async (importOriginal) => {
  const real = await importOriginal<typeof import("../avalonClient")>();
  const { Atom, AsyncResult } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  const { AvalonChatError } = await import("@t3tools/contracts");
  const granted = Atom.make("granted" as const);
  const passwords = Atom.make(() =>
    host.read === null
      ? AsyncResult.initial(true)
      : host.read === "failed"
        ? AsyncResult.failure(
            Cause.fail(new AvalonChatError({ reason: "unavailable", message: "down" })),
          )
        : host.read === "refused"
          ? AsyncResult.failure(
              Cause.fail(new AvalonChatError({ reason: "not_allowed", message: "Owner only." })),
            )
          : AsyncResult.success({ accounts: host.read }),
  );
  return {
    ...real,
    avalonClient: {
      ...real.avalonClient,
      statementPasswordsList: {
        ...real.avalonClient.statementPasswordsList,
        permissionStateAtom: () => granted,
      },
      statementPasswords: () => passwords,
    },
  };
});

import { render } from "../../../test/render";
import { AppAtomRegistryProvider } from "../../rpc/atomRegistry";
import { AvalonStatementPasswordsSection } from "./AvalonStatementPasswordsSection";

const target = { environmentId: EnvironmentId.make("env-1"), orgId: AvalonOrgId.make("org-1") };
const saved = [
  {
    account: "acct-1",
    label: "Harbour Bank current ••4821",
    rememberedAt: "2026-11-02T09:00:00.000Z",
  },
  { account: "acct-2", label: "Lumen Savings ••0193", rememberedAt: "2026-12-01T09:00:00.000Z" },
];

function setup(read: (typeof host)["read"], refuseForget = false) {
  Object.assign(host, { read, forgets: [], refuseForget });
}

const screen = () => (
  <AppAtomRegistryProvider>
    <AvalonStatementPasswordsSection {...target} />
  </AppAtomRegistryProvider>
);

describe("saved statement passwords", () => {
  it("lists each account with when it was saved, never a password", async () => {
    setup(saved);
    await using _screen = await render(screen());
    await expect.element(page.getByText("Harbour Bank current ••4821")).toBeVisible();
    await expect.element(page.getByText("Lumen Savings ••0193")).toBeVisible();
    await expect.element(page.getByText(/^Saved /).first()).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Forget the password for Lumen Savings ••0193" }))
      .toBeVisible();
  });

  it("says plainly when none are saved", async () => {
    setup([]);
    await using _screen = await render(screen());
    await expect.element(page.getByText(/No statement passwords are saved/)).toBeVisible();
  });

  it("offers Try again when the list could not load", async () => {
    setup("failed");
    await using _screen = await render(screen());
    await expect.element(page.getByRole("button", { name: "Try again" })).toBeVisible();
  });

  it("shows nothing to someone the host refuses", async () => {
    setup("refused");
    await using screen_ = await render(screen());
    await expect.element(page.getByText("Statement passwords")).not.toBeInTheDocument();
    expect(screen_.container.textContent).toBe("");
  });

  it("forgets one account after saying what happens next: one request, row gone", async () => {
    setup(saved);
    await using _screen = await render(screen());
    await userEvent.click(
      page.getByRole("button", { name: "Forget the password for Harbour Bank current ••4821" }),
    );
    const confirm = page.getByRole("alertdialog");
    await expect
      .element(confirm.getByText(/asked for the password the next time a statement/))
      .toBeVisible();
    await userEvent.click(confirm.getByRole("button", { name: "Forget" }));
    await expect.element(page.getByText("Harbour Bank current ••4821")).not.toBeInTheDocument();
    expect(host.forgets).toEqual(["acct-1"]);
    await expect.element(page.getByText("Lumen Savings ••0193")).toBeVisible();
  });

  it("says so when the host refuses the forget", async () => {
    setup(saved, true);
    await using _screen = await render(screen());
    await userEvent.click(
      page.getByRole("button", { name: "Forget the password for Harbour Bank current ••4821" }),
    );
    await userEvent.click(page.getByRole("alertdialog").getByRole("button", { name: "Forget" }));
    await expect.element(page.getByText(/Only an owner can forget/)).toBeVisible();
  });
});
