import { STORED_ID } from "@t3tools/contracts";
import {
  avalonSettingsGroups,
  avalonSettingsHubOf,
  type AvalonSettingsPage,
} from "@t3tools/client-runtime/avalon/avalonNavigation";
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
  "/settings/check-ins": "check-ins",
  "/settings/company": "company",
  "/settings/deals": "deals",
  "/settings/sections": "sections",
  "/settings/avalon-connections": "connections",
  "/settings/avalon-profile": "profile",
};

// The page of Avalon's Settings that draws each Avalon setting the app's search offers.
const HOLDS: Readonly<Record<string, AvalonSettingsPage>> = {
  "avalon-check-ins": "check-ins",
  "avalon-my-check-ins": "profile",
  "avalon-deals": "deals",
  "avalon-sections": "sections",
  "company-details": "company",
  "avalon-bank-senders": "connections",
  "avalon-bill-senders": "connections",
  "avalon-time-zone": "company",
  "avalon-daily-limit": "company",
  "avalon-stop": "agents",
  "avalon-agents": "agents",
  "avalon-who-can-message": "team",
  "avalon-connections": "connections",
  "avalon-mail-rules": "connections",
  "avalon-quiet-hours": "profile",
  "avalon-working-hours": "profile",
  "avalon-away": "profile",
  "avalon-github-username": "profile",
  "avalon-coding-agent-keys": "profile",
  "avalon-notifications": "notifications",
  "avalon-settle-read-chats": "notifications",
  "avalon-chat-opens-in": "appearance",
  "avalon-memory": "memory",
  "avalon-rules": "rules",
  [STORED_ID.hostSubject]: "host",
};

// Found by the page's own name: the page opens with no row to land on, so none is asked for.
const WHOLE_PAGE: ReadonlySet<string> = new Set([
  "avalon-sections",
  "avalon-memory",
  "avalon-rules",
  STORED_ID.hostSubject,
]);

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

    // Settings lists seven pages; each page a setting lands on is a tab of the one that holds it.
    const hubs = avalonSettingsGroups({
      ownerLevel: true,
      computer: false,
      notifications: true,
      deals: true,
      rules: true,
    }).flatMap((group) => group.hubs);
    expect(hubs).toHaveLength(7);
    for (const held of [...Object.values(HOLDS), ...Object.values(ROUTE_PAGE)])
      expect(hubs.find((hub) => hub.id === avalonSettingsHubOf(held))?.pages).toContain(held);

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
            : `/avalon?settings=${HOLDS[item.id]}&at=${found}`,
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
