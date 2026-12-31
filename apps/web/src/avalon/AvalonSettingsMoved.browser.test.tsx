import type { AvalonSettingsPage } from "@t3tools/client-runtime/avalon/avalonNavigation";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

vi.mock(import("./useAvalonHost"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonHost: () =>
    ({
      _tag: "host",
      environmentId: "env-1",
      connected: true,
      probe: { _tag: "ready", orgs: { me: [{ orgId: "org-1", personId: "owner" }] } },
    }) as never,
}));

import { render } from "../../test/render";
import type { SettingsPath } from "../components/settings/settingsSearch";
import {
  AVALON_SETTINGS_SEARCH_ITEMS,
  AVALON_SETTINGS_SECTION_LABELS,
} from "./avalonSettingsSearch";
import { useAvalonSettingLanding } from "./avalonSettingsAddress";
import { AvalonSettingsMoved } from "./AvalonSettingsView";

// The page each moved app address hands Avalon's Settings, as its route file passes it.
const ROUTE_PAGE: Partial<Record<SettingsPath, AvalonSettingsPage>> = {
  "/settings/company": "company",
  "/settings/avalon-connections": "connections",
  "/settings/avalon-profile": "profile",
};

// The page of Avalon's Settings that draws each Avalon setting the app's search offers.
const HOLDS: Readonly<Record<string, AvalonSettingsPage>> = {
  "avalon-my-check-ins": "notifications",
  "company-details": "company",
  "avalon-working-days": "company",
  "avalon-bill-senders": "connections",
  "avalon-time-zone": "company",
  "avalon-daily-limit": "company",
  "avalon-stop": "agents",
  "avalon-agents": "agents",
  "avalon-agent-model": "agents",
  "avalon-talk-to": "agents",
  "avalon-team": "team",
  "avalon-invite": "team",
  "avalon-brand": "company",
  "avalon-templates": "company",
  "avalon-export": "company",
  "avalon-promises": "company",
  "avalon-company-changes": "company",
  "avalon-company-text": "company",
  "avalon-company-mail": "connections",
  "avalon-github": "connections",
  "avalon-other-services": "connections",
  "avalon-own-mail": "connections",
  "avalon-own-connections": "connections",
  "avalon-visual-hosts": "connections",
  "avalon-profile": "profile",
  "avalon-devices": "devices",
  "avalon-link-device": "devices",
  "avalon-recovery": "devices",
  "avalon-sign-out": "devices",
  "avalon-leave-team": "devices",
  "avalon-theme": "appearance",
  "avalon-backups": "host",
  "avalon-host-space": "host",
  "avalon-guides": "guides",
  "avalon-who-can-message": "team",
  "avalon-connections": "connections",
  "avalon-mail-rules": "connections",
  "avalon-quiet-hours": "notifications",
  "avalon-working-hours": "profile",
  "avalon-away": "profile",
  "avalon-github-username": "profile",
  "avalon-coding-agent-keys": "devices",
  "avalon-notifications": "notifications",
  "avalon-settle-read-chats": "appearance",
  "avalon-chat-opens-in": "appearance",
  "avalon-memory": "memory",
  "avalon-rules": "rules",
  "avalon-host": "host",
};

// Found by the page's own name: the page opens with no row to land on, so none is asked for.
const WHOLE_PAGE: ReadonlySet<string> = new Set([
  "avalon-profile",
  "avalon-team",
  "avalon-connections",
  "avalon-agents",
  "avalon-rules",
  "avalon-memory",
  "avalon-host",
  "avalon-guides",
]);

// Kept in a subpage of the page above, which the address opens too.
const SUBPAGE: Readonly<Record<string, string>> = {
  "avalon-mail-rules": "mail-rules",
  "avalon-bill-senders": "billing-senders",
};

const avalonEntries = () => AVALON_SETTINGS_SEARCH_ITEMS;

describe("an app settings address that moved into Avalon's Settings", () => {
  it("opens every Avalon setting the app's search offers on the page that holds it", async () => {
    expect(Object.keys(ROUTE_PAGE).toSorted()).toEqual(
      Object.keys(AVALON_SETTINGS_SECTION_LABELS).toSorted(),
    );
    // A new Avalon entry fails here until the page that draws it is named above.
    expect(
      avalonEntries()
        .map((item) => item.id)
        .toSorted(),
    ).toEqual(Object.keys(HOLDS).toSorted());

    for (const item of avalonEntries()) {
      const found = "targetId" in item && item.targetId !== undefined ? item.targetId : item.id;
      await using screen = await render(
        <AvalonSettingsMoved page={ROUTE_PAGE[item.to]!} fallback={null} />,
        { router: `${item.to}#${found}` },
      );
      await vi.waitFor(() =>
        expect(screen.router!.state.location.href).toBe(
          WHOLE_PAGE.has(item.id)
            ? `/avalon?settings=${HOLDS[item.id]}`
            : `/avalon?settings=${HOLDS[item.id]}&at=${found}${item.id in SUBPAGE ? `&open=${SUBPAGE[item.id]}` : ""}`,
        ),
      );
    }
  });

  it("lands on the found row once it draws, keeps it in view as the page settles, and lets go when touched", async () => {
    await using screen = await render(<SettingsPage loaded={false} />, {
      router: "/avalon?settings=company&at=avalon-daily-limit",
    });
    // The company's details and the row draw once their data comes in.
    screen.rerender(<SettingsPage loaded />);
    const row = () => document.getElementById("avalon-daily-limit")!;
    await vi.waitFor(() => expect(document.activeElement).toBe(row()));
    expect(row().hasAttribute("data-avalon-setting-found")).toBe(true);
    const box = document.querySelector("[data-settings-page-scroll]")!.getBoundingClientRect();
    expect(row().getBoundingClientRect().top).toBeGreaterThanOrEqual(box.top);
    expect(row().getBoundingClientRect().bottom).toBeLessThanOrEqual(box.bottom);

    await userEvent.click(page.getByText("Company details"));
    await vi.waitFor(() =>
      expect(screen.router!.state.location.searchStr).toBe("?settings=company"),
    );
    expect(row().hasAttribute("data-avalon-setting-found")).toBe(false);
  });
});

function SettingsPage(props: { readonly loaded: boolean }) {
  const landing = useAvalonSettingLanding();
  return (
    <div ref={landing} className="flex h-60 flex-col">
      <div data-settings-page-scroll className="flex-1 overflow-y-auto">
        {props.loaded ? (
          <>
            <p className="h-[600px]">Company details</p>
            <section id="avalon-daily-limit" tabIndex={-1} className="h-20">
              Daily limit
            </section>
          </>
        ) : null}
        <p className="h-[600px]">Agents</p>
      </div>
    </div>
  );
}
