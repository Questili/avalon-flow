import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import { AvalonCompanyProfile } from "@t3tools/contracts/avalonFinance";
import * as Schema from "effect/Schema";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const host = vi.hoisted(() => ({
  saved: [] as Array<unknown>,
  profile: null as AvalonCompanyProfile | null,
  /** What a teammate saved that this window hasn't heard of. */
  newer: null as AvalonCompanyProfile | null,
}));

vi.mock(import("./useAvalonHost"), async (importOriginal) => ({
  ...(await importOriginal()),
  avalonHostKeptTarget: () => ({ environmentId: "env-1", orgId: "org-1" }) as never,
  useAvalonHost: (() => ({})) as never,
  useAvalonGate: () => null,
  avalonHostConnected: () => true,
}));
vi.mock(import("./useAvalonCompany"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonCompanyProfile: (() => ({
    state: { _tag: "ready", value: host.profile },
    refresh: () => {},
  })) as never,
  useAvalonCountryNeeded: () => false,
}));
vi.mock(import("./AvalonBrand"), async (importOriginal) => ({
  ...(await importOriginal()),
  AvalonBrandSection: (() => null) as never,
}));
vi.mock(import("./AvalonTemplates"), async (importOriginal) => ({
  ...(await importOriginal()),
  AvalonTemplatesSection: (() => null) as never,
}));
vi.mock(import("./avalonClient"), async (importOriginal) => {
  const real = await importOriginal();
  const { Atom: A } = await import("effect/reactivity");
  const { fail, suspend, succeed, sync } = await import("effect/Effect");
  const allowed = A.make(true);
  return {
    ...real,
    avalonClient: {
      ...real.avalonClient,
      companyProfileSet: {
        ...real.avalonClient.companyProfileSet,
        permissionAtom: () => allowed,
        run: (_registry: unknown, request: { readonly input: { readonly rev: number } }) =>
          suspend(() => {
            if (host.newer !== null && request.input.rev !== host.newer.rev)
              return fail(new AvalonChatError({ reason: "conflict", message: "Invented" }));
            host.saved.push(request.input);
            return succeed(host.profile!);
          }),
      },
      companyRead: { ...real.avalonClient.companyRead, run: () => sync(() => host.newer!) },
    },
  };
});
vi.mock("../state/use-atom-command", async () => {
  const { runAtomCommand } = await import("@t3tools/client-runtime/state/runtime");
  const { appAtomRegistry } = await import("../rpc/atomRegistry");
  return {
    useAtomCommand: (command: Parameters<typeof runAtomCommand>[1]) => (input: unknown) =>
      runAtomCommand(appAtomRegistry, command, input),
  };
});

import "~/index.css";
import { render } from "../../test/render";
import { ToastProvider } from "../components/ui/toast";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { AvalonCompanyProfileSettings } from "./AvalonCompanyProfile";

// Invented company only.
const ambermill = Schema.decodeSync(AvalonCompanyProfile)({
  legalName: "Ambermill Studio Private Limited",
  tradeName: "Ambermill",
  address: null,
  gstin: null,
  pan: null,
  placeOfSupply: null,
  sac: null,
  bank: {
    accountName: null,
    accountNumber: null,
    ifsc: null,
    bankName: null,
    branch: null,
    upi: null,
  },
  country: "GB",
  rev: 3,
  updatedAt: null,
});

function setup() {
  host.saved.length = 0;
  host.profile = ambermill;
  host.newer = null;
}

const companyForm = () => page.getByRole("dialog", { name: "Edit company details" });
const ask = () => page.getByRole("alertdialog", { name: "Discard what you typed?" });

describe("Settings → Company details form", () => {
  it("asks before throwing away typing, on Close and on Escape, and closes at once untouched", async () => {
    setup();
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonCompanyProfileSettings />
      </AppAtomRegistryProvider>,
    );
    const edit = page.getByRole("button", { name: "Edit", exact: true });

    await userEvent.click(edit);
    await expect.element(companyForm()).toBeVisible();
    await userEvent.click(companyForm().getByRole("button", { name: "Close" }));
    await expect.element(companyForm()).not.toBeInTheDocument();
    expect(ask().elements()).toHaveLength(0);

    await userEvent.click(edit);
    const tradingName = companyForm().getByRole("textbox", { name: "Trading name" });
    await userEvent.fill(tradingName, "Ambermill Works");
    await userEvent.click(companyForm().getByRole("button", { name: "Close" }));
    await userEvent.click(ask().getByRole("button", { name: "Keep editing" }));
    await expect.element(ask()).not.toBeInTheDocument();
    await expect.element(tradingName).toHaveValue("Ambermill Works");

    await userEvent.keyboard("{Escape}");
    await userEvent.click(ask().getByRole("button", { name: "Discard" }));
    await expect.element(companyForm()).not.toBeInTheDocument();
    expect(host.saved).toEqual([]);
  });

  it("saves over a teammate's other field in one tap, and asks when it was the same one", async () => {
    setup();
    host.newer = { ...ambermill, rev: 4, tradeName: "Ambermill Group" };
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <ToastProvider>
          <AvalonCompanyProfileSettings />
        </ToastProvider>
      </AppAtomRegistryProvider>,
    );
    const edit = page.getByRole("button", { name: "Edit", exact: true });
    const save = companyForm().getByRole("button", { name: "Save details" });

    await userEvent.click(edit);
    await userEvent.fill(companyForm().getByRole("textbox", { name: "Bank", exact: true }), "HSBC");
    await userEvent.click(save);
    await expect.element(companyForm()).not.toBeInTheDocument();
    await expect
      .element(page.getByText("Changes made while you were editing are in too.", { exact: false }))
      .toBeVisible();
    expect(host.saved).toEqual([{ orgId: "org-1", rev: 4, bank: { bankName: "HSBC" } }]);

    await userEvent.click(edit);
    const tradingName = companyForm().getByRole("textbox", { name: "Trading name" });
    await userEvent.fill(tradingName, "Ambermill Works");
    await userEvent.click(save);
    await expect.element(companyForm().getByText(/Trading name: Ambermill Group\./)).toBeVisible();
    await expect.element(tradingName).toHaveValue("Ambermill Works");
    await userEvent.click(save);
    await expect.element(companyForm()).not.toBeInTheDocument();
    expect(host.saved.at(-1)).toEqual({ orgId: "org-1", rev: 4, tradeName: "Ambermill Works" });
  });

  it("shows the country by name, searches by name or code, and saves the ISO code", async () => {
    setup();
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonCompanyProfileSettings />
      </AppAtomRegistryProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: "Edit", exact: true }));
    const country = companyForm().getByRole("combobox", { name: "Country" });
    await expect.element(country).toHaveValue("United Kingdom");

    await userEvent.fill(country, "Atlantis");
    await expect.element(page.getByText("No country matches that.")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(ask()).not.toBeInTheDocument();
    await userEvent.click(companyForm().getByRole("button", { name: "Save details" }));
    await expect
      .element(companyForm().getByText("Pick a country from the list, or type its name or code."))
      .toBeVisible();
    expect(host.saved).toEqual([]);

    await userEvent.fill(country, "japan");
    await userEvent.click(page.getByRole("option", { name: /Japan/ }));
    await expect.element(country).toHaveValue("Japan");
    await userEvent.click(companyForm().getByRole("button", { name: "Save details" }));
    expect(host.saved).toEqual([{ orgId: "org-1", rev: 3, country: "JP" }]);
  });

  it("takes a pasted list of holidays, names the line it can't read, and saves only what changed", async () => {
    setup();
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonCompanyProfileSettings />
      </AppAtomRegistryProvider>,
    );
    await expect.element(page.getByText("Saturday, Sunday")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Edit working days and hours" }));
    const form = page.getByRole("dialog", { name: "Edit working days and hours" });
    await userEvent.click(form.getByRole("button", { name: "Saturday" }));
    const holidays = form.getByRole("textbox", { name: "Holidays" });
    await userEvent.fill(holidays, "26 January 2027\tRepublic Day\n04/05/2027\tSpring");
    const save = form.getByRole("button", { name: "Save working days and hours" });
    await userEvent.click(save);
    await expect.element(form.getByText(/^Line 2: 04\/05\/2027 could be two days/)).toBeVisible();
    expect(host.saved).toEqual([]);
    await userEvent.fill(holidays, "26 January 2027\tRepublic Day");
    await userEvent.click(save);
    await expect.element(form).not.toBeInTheDocument();
    expect(host.saved).toEqual([
      {
        orgId: "org-1",
        rev: 3,
        daysOff: [0],
        holidays: [{ day: "2027-01-26", name: "Republic Day" }],
      },
    ]);
  });
});
