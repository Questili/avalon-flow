import {
  KIN_CLEAR_UPDATES,
  KIN_OTHER_PROVIDER_AGENTS,
} from "@t3tools/client-runtime/kin/kinLeadPresentation";
import { DEFAULT_SERVER_SETTINGS, EnvironmentId } from "@t3tools/contracts";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

const { mocks } = vi.hoisted(() => ({
  mocks: {
    config: null as unknown,
    canWrite: true,
    updateSettings: vi.fn(),
    row: null as Record<string, unknown> | null,
  },
}));

vi.mock("../../../state/entities", () => ({ useEnvironmentServerConfig: () => mocks.config }));
vi.mock("../../../state/server", () => ({ serverEnvironment: { updateSettings: {} } }));
vi.mock("../../../state/session", () => ({ useEnvironmentScope: () => mocks.canWrite }));
vi.mock("../../../state/use-atom-command", () => ({
  useAtomCommand: () => mocks.updateSettings,
}));
vi.mock("../../settings/components/SettingsSection", () => ({
  SettingsSection: ({ children }: { children?: ReactNode }) => children,
}));
vi.mock("../../settings/components/SettingsSwitchRow", () => ({
  SettingsSwitchRow: (props: Record<string, unknown>) => {
    mocks.row = props;
    return null;
  },
}));

import { KinClearUpdatesSection } from "./KinClearUpdatesSection";
import { KinOtherProvidersSection, KinProvidersOtherAgents } from "./KinOtherProvidersSection";

const environmentId = EnvironmentId.make("local");
const config = (managedPolicy?: unknown, settings?: Partial<typeof DEFAULT_SERVER_SETTINGS>) => ({
  settings: { ...DEFAULT_SERVER_SETTINGS, kinClearUpdatesAfterReply: true, ...settings },
  ...(managedPolicy === undefined ? {} : { managedPolicy }),
});

const readRow = (): Record<string, unknown> | null => mocks.row;

const render = () => {
  mocks.row = null;
  renderToStaticMarkup(<KinClearUpdatesSection environmentId={environmentId} />);
  const { onValueChange: _save, ...shown } = readRow() ?? {};
  return shown;
};

const renderOtherProviders = () => {
  mocks.row = null;
  renderToStaticMarkup(<KinOtherProvidersSection environmentId={environmentId} />);
  return readRow();
};

describe("KinClearUpdatesSection", () => {
  it("locks the switch and says who manages it; an unlocked host keeps today's row", () => {
    mocks.canWrite = true;
    mocks.config = config({
      organization: "Tidewater Freight",
      lockedSettings: ["kinClearUpdatesAfterReply"],
    });
    expect(render()).toEqual({
      icon: "text.bubble",
      label: KIN_CLEAR_UPDATES.row,
      subtitle: `${KIN_CLEAR_UPDATES.rowDetail}\nManaged by Tidewater Freight.`,
      disabled: true,
      value: true,
    });

    mocks.config = config();
    expect(render()).toEqual({
      icon: "text.bubble",
      label: KIN_CLEAR_UPDATES.row,
      subtitle: KIN_CLEAR_UPDATES.rowDetail,
      value: true,
    });
  });
});

describe("KinOtherProvidersSection", () => {
  it("follows kinNonClaudeAgents and writes it on flip", () => {
    mocks.canWrite = true;
    mocks.updateSettings.mockReset();

    mocks.config = config(undefined, { kinNonClaudeAgents: false });
    const off = renderOtherProviders();
    expect(off).toMatchObject({
      icon: "robot",
      label: KIN_OTHER_PROVIDER_AGENTS.row,
      subtitle: KIN_OTHER_PROVIDER_AGENTS.rowDetail("Providers"),
      value: false,
    });
    const flipOn = off?.onValueChange as (next: boolean) => void;
    flipOn(true);
    expect(mocks.updateSettings).toHaveBeenCalledWith({
      environmentId,
      input: { patch: { kinNonClaudeAgents: true } },
    });

    mocks.config = config(undefined, { kinNonClaudeAgents: true });
    const on = renderOtherProviders();
    expect(on?.value).toBe(true);
    const flipOff = on?.onValueChange as (next: boolean) => void;
    flipOff(false);
    expect(mocks.updateSettings).toHaveBeenLastCalledWith({
      environmentId,
      input: { patch: { kinNonClaudeAgents: false } },
    });
  });

  it("hides the switch when the session cannot write settings (such as a member)", () => {
    mocks.canWrite = false;
    mocks.config = config(undefined, { kinNonClaudeAgents: false });
    expect(renderOtherProviders()).toBeNull();
  });

  it("locks the switch when managed policy locks kinNonClaudeAgents and gates Providers on kinOnly", () => {
    mocks.canWrite = true;
    mocks.config = config(
      {
        organization: "Tidewater Freight",
        lockedSettings: ["kinNonClaudeAgents"],
      },
      { kinNonClaudeAgents: true },
    );
    expect(renderOtherProviders()).toMatchObject({
      label: KIN_OTHER_PROVIDER_AGENTS.row,
      subtitle: `${KIN_OTHER_PROVIDER_AGENTS.rowDetail("Providers")}\nManaged by Tidewater Freight.`,
      disabled: true,
      value: true,
    });

    mocks.row = null;
    renderToStaticMarkup(<KinProvidersOtherAgents targets={[{ environmentId }]} kinOnly={false} />);
    expect(mocks.row).toBeNull();

    renderToStaticMarkup(<KinProvidersOtherAgents targets={[{ environmentId }]} kinOnly />);
    expect(mocks.row).toMatchObject({ label: KIN_OTHER_PROVIDER_AGENTS.row });
  });
});
