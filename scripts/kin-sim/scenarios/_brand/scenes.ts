import type { Page } from "playwright-core";
import { inViewport } from "../../capture/web-actions.ts";
import type { Host } from "../../capture/host.ts";
import type { Role, WebAnchor } from "../../types.ts";
import {
  bootFault,
  connectionFault,
  diskPressure,
  pairingReply,
  providerConfig,
  providerFixtureLabel,
  providerCallback,
  storedDeviceLabels,
} from "./fixtures.ts";

export interface BrandScene {
  readonly id: string;
  readonly route: string;
  readonly label: string;
  readonly as?: Role;
  readonly public?: true;
  readonly locale?: string;
  readonly probe?: true;
  readonly narrowOnly?: true;
  readonly settings?: string;
  readonly setup?: (page: Page, host: Host) => Promise<(() => Promise<void>) | void>;
  readonly act?: (page: Page, host: Host) => Promise<ReadonlyArray<string> | void>;
  readonly witness: WebAnchor;
}

const text = (page: Page, label: string) =>
  page.getByText(label, { exact: true }).filter({ visible: true }).first();
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true }).first();

async function reveal(page: Page, label: string) {
  const match = text(page, label);
  await match.waitFor();
  const initiallyPainted = await inViewport(match);
  await match.scrollIntoViewIfNeeded();
  return initiallyPainted
    ? []
    : ["Wrong-state control: the witness was outside the viewport before scrolling."];
}

const settings = (
  id: string,
  settingsLabel: string,
  label: string,
  details: Partial<BrandScene> = {},
): BrandScene => ({
  id,
  route: "/kin?settings=",
  label,
  settings: settingsLabel,
  witness: { target: `text:${label}`, scroll: true },
  ...details,
});

export const deepScenes: ReadonlyArray<BrandScene> = [
  {
    id: "profile-devices",
    route: "/kin?settings=profile",
    as: "teammate",
    label: "Browser device in Profile",
    async act(page) {
      await text(page, "Your devices").waitFor();
      return reveal(page, "Browser");
    },
    witness: { target: "text:Browser" },
  },
  {
    id: "team-devices",
    route: "/kin?settings=team",
    label: "Browser device in Team",
    async act(page) {
      await page.getByText("Zoya Sheikh", { exact: true }).click();
      await text(page, "Devices").waitFor();
      return reveal(page, "Browser");
    },
    witness: { target: "text:Browser" },
  },
  {
    id: "stored-device-labels",
    route: "/kin?settings=profile",
    as: "teammate",
    label: "Stored upstream device labels",
    setup: storedDeviceLabels,
    async act(page) {
      await text(page, "Your devices").waitFor();
      await reveal(page, "T3 Code Mobile");
      return [
        "Device records are seeded with the upstream clients’ stored labels; no native app was launched.",
      ];
    },
    witness: { target: "text:T3 Code Web", scroll: true },
  },
  settings("computer-appearance", "All app settings", "T3 Chat"),
  settings("theme-import", "All app settings", "Drop T3 Code or VS Code .json files", {
    async act(page) {
      if (await text(page, "Drop T3 Code or VS Code .json files").isVisible())
        throw new Error("Theme-import witness passed before opening it");
      await button(page, "Add theme").click();
      return [
        "Wrong-state control: the theme-import instruction was absent before opening Add theme.",
      ];
    },
  }),
  settings("computer-environments", "Environments", "Add environment", {
    witness: { target: "button:Add environment", scroll: true },
  }),
  settings("connection-diagnosis", "Environments", "Copy diagnostics", {
    narrowOnly: true,
    setup: connectionFault.setup,
    act: connectionFault.act,
    witness: { target: "button:Copy diagnostics", scroll: true },
  }),
  settings("authorized-clients", "Sharing & access", "This device", {
    async act(page) {
      const section = page.getByRole("button", { name: /Authorized clients/ }).first();
      if (await text(page, "This device").count())
        throw new Error("Authorized client witness passed with the fold closed");
      await section.click();
      await reveal(page, "This device");
      return ["Wrong-state control: the current client row was absent with the fold closed."];
    },
  }),
  settings("pairing-link", "Sharing & access", "Ambermill demo device", {
    setup: pairingReply,
    async act(page) {
      await button(page, "Create link").click();
      const dialog = page.getByRole("dialog", { name: "Create pairing link" });
      await dialog.getByRole("textbox").fill("Ambermill demo device");
      await dialog.getByRole("button", { name: "Create link", exact: true }).click();
    },
    witness: { target: "text:Ambermill demo device", scroll: true },
  }),
  settings("providers", "Providers and models", providerFixtureLabel("managed")),
  settings(
    "provider-disabled",
    "Providers and models",
    "This provider is installed but disabled for new sessions in T3 Code.",
    {
      probe: true,
      setup: providerConfig("disabled"),
      async act(page) {
        await text(page, providerFixtureLabel("disabled")).click();
      },
    },
  ),
  {
    id: "provider-welcome",
    route: "home",
    label: "Your ChatGPT plan is connected",
    setup: providerConfig("welcome"),
    witness: { target: "role:dialog:Your ChatGPT plan is connected" },
  },
  settings("provider-multiple-accounts", "Providers and models", "More info", {
    setup: providerConfig("multiple"),
    async act(page) {
      await button(page, "Add provider").click();
      await page
        .getByRole("radio", {
          name: new RegExp(`^${RegExp.escape(providerFixtureLabel("multiple"))}`),
        })
        .click();
    },
    witness: { target: "link:More info", scroll: true },
  }),
  settings("provider-managed", "Providers and models", "Selected by T3 Code.", {
    setup: providerConfig("managed"),
    async act(page) {
      if (await text(page, "Selected by T3 Code.").isVisible())
        throw new Error("Managed runtime copy was visible with Runtime closed");
      await button(page, "Runtime").click();
      return ["Wrong-state control: the managed runtime label was absent with Runtime closed."];
    },
  }),
  {
    id: "provider-callback",
    route: "/auth/callback",
    public: true,
    label: "Sign-in couldn't finish",
    setup: providerCallback,
    witness: { target: "role:heading:Sign-in couldn't finish" },
  },
  settings("legal", "About", "Open source licenses", {
    async act(page) {
      await text(page, "Open source licenses").scrollIntoViewIfNeeded();
      if (await page.getByRole("link", { name: "View policy" }).count())
        throw new Error("A web privacy link is present; inspect its target");
      return ["The branded web Legal section shows licenses, not the phone's privacy/terms links."];
    },
  }),
  settings("keybinding-condition", "Keybindings", "Unknown condition: ambermillCondition", {
    async act(page) {
      await button(page, "Edit when clause for Usage: Toggle").click();
      const expression = page.getByRole("textbox", { name: "When expression" });
      const warning = page
        .getByLabel("Unknown condition: ambermillCondition", { exact: true })
        .and(page.locator('[tabindex="0"]'));
      if (await warning.count()) throw new Error("Warning appeared for the stock condition");
      await expression.fill("ambermillCondition");
      await warning.hover();
      return [
        "Wrong-state control: the stock condition didn't show the unknown-condition warning.",
      ];
    },
    witness: { target: "contains:T3 Code does not recognize this condition yet" },
  }),
  settings("palette-mcp", "About", "Command palette search for MCP", {
    async act(page) {
      await text(page, "Open source licenses").waitFor();
      await page.keyboard.press("Meta+k");
      const input = page.getByRole("combobox").filter({ visible: true }).last();
      await input.fill(">mcp");
      const command = text(page, "Use T3 Code in another app (MCP)");
      await command.or(text(page, "No matching actions.")).first().waitFor();
      return [
        (await command.isVisible())
          ? "The upstream MCP action was listed on the scoped web build."
          : "Search returned No matching actions; the upstream command was not reproduced.",
      ];
    },
    witness: { target: "role:combobox" },
  }),
  {
    id: "french-appearance",
    route: "/settings/appearance",
    label: "T3 Chat in French settings",
    locale: "fr-FR",
    async setup(page) {
      await page.addInitScript(() =>
        localStorage.setItem("t3code:client-settings:v1", JSON.stringify({ language: "fr" })),
      );
    },
    async act(page) {
      await page.getByText("Jeu de couleurs", { exact: true }).waitFor();
      return ["The heading “Jeu de couleurs” confirms French; theme names stay unchanged."];
    },
    witness: { target: "text:T3 Chat", scroll: true },
  },
  {
    id: "sidebar-disk",
    probe: true,
    route: "home",
    label: "Host disk is almost full",
    setup: diskPressure,
    async act(page) {
      const warning = page.locator("[data-host-pressure]");
      if (page.viewportSize()?.width === 390) await button(page, "Toggle main sidebar").click();
      await warning.click();
    },
    witness: { target: "contains:left where T3 Code keeps its data and worktrees" },
  },
  {
    id: "boot-failure",
    route: "/",
    public: true,
    label: "T3 Code failed to start",
    setup: bootFault.setup,
    act: bootFault.act,
    witness: { target: "role:heading:T3 Code failed to start" },
  },
];
