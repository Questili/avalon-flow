import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { PrimaryConnectionTarget } from "@t3tools/client-runtime/connection";
import * as Option from "effect/Option";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { AppRouteModal } from "../AppRouteModal";
import { EnvironmentsMap } from "./EnvironmentsMap";

vi.mock("../chat/GlobalVoiceInputIndicator", () => ({ GlobalVoiceInputIndicator: () => null }));
// The only host, connected, whose links this browser can't read: the longest status a card says.
vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  useEnvironments: () => ({
    isReady: true,
    networkStatus: "online" as const,
    environments: [
      {
        environmentId: EnvironmentId.make("studio"),
        label: "Ambermill Studio test host",
        displayUrl: "http://localhost:12345",
        relayManaged: false,
        pinned: false,
        entry: {
          target: new PrimaryConnectionTarget({
            environmentId: EnvironmentId.make("studio"),
            label: "Ambermill Studio test host",
            httpBaseUrl: "http://localhost:12345",
            wsBaseUrl: "ws://localhost:12345/ws",
          }),
          profile: Option.none(),
          enabled: true,
        },
        connection: { phase: "connected", error: null, traceId: null },
        refusedRouteIds: [],
        serverConfig: null,
      },
    ],
    presentationById: new Map(),
  }),
}));

describe("EnvironmentsMap at 1440", () => {
  it("shows the only host's whole status on its card", async () => {
    await page.viewport(1440, 900);
    await using _screen = await render(
      <AppRouteModal label="Settings">
        <EnvironmentsMap
          onAddEnvironment={() => {}}
          renderSavedEnvironment={() => null}
          renderConnectMachine={() => null}
        />
      </AppRouteModal>,
      { router: "/settings/connections" },
    );

    const card = page.getByRole("button", { name: /^Ambermill Studio test host,/ });
    await expect.element(card).toBeVisible();
    const lines = [...card.element().querySelectorAll<HTMLElement>("span.text-2xs")];
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line.textContent).not.toBe("");
      expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth);
      expect(line.scrollHeight).toBeLessThanOrEqual(line.clientHeight);
    }
  });
});
