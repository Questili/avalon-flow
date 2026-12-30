import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerSettings } from "@t3tools/contracts/settings";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

vi.mock(import("../../state/managedPolicy"), async (original) => ({
  ...(await original()),
  useManagedPolicy: () => ({
    organization: "Example Corp",
    lockedSettings: ["avalonNonClaudeAgents"],
  }),
}));

import { render } from "../../../test/render";
import { Switch } from "../../components/ui/switch";
import {
  AvalonManagedDetail,
  avalonManagedControlProps,
  useAvalonManagedBy,
} from "./AvalonManagedSetting";
import { AvalonSettingsRow } from "./AvalonSettingsLayout";
import "~/index.css";

function Row(props: { readonly setting: keyof ServerSettings; readonly onSave: () => void }) {
  const managedBy = useAvalonManagedBy("env-1" as EnvironmentId, props.setting);
  return (
    <AvalonSettingsRow
      title={props.setting}
      detail={
        <AvalonManagedDetail managedBy={managedBy} id={`${props.setting}-lock`}>
          What it does.
        </AvalonManagedDetail>
      }
      control={
        <Switch
          checked={false}
          onCheckedChange={props.onSave}
          aria-label={props.setting}
          {...avalonManagedControlProps(managedBy, `${props.setting}-lock`)}
        />
      }
    />
  );
}

describe("an Avalon Flow settings row for a server setting", () => {
  it("shows a setting the policy locks as managed and does not save it", async () => {
    const saveLocked = vi.fn();
    const saveOpen = vi.fn();
    await using _screen = await render(
      <>
        <Row setting="avalonNonClaudeAgents" onSave={saveLocked} />
        <Row setting="avalonClearUpdatesAfterReply" onSave={saveOpen} />
      </>,
    );
    const locked = page.getByRole("switch", { name: "avalonNonClaudeAgents" });
    await expect.element(locked).toBeDisabled();
    await expect.element(locked).toHaveAccessibleDescription("Managed by Example Corp.");
    await userEvent.click(locked, { force: true });
    expect(saveLocked).not.toHaveBeenCalled();
    expect(page.getByText(/Managed by/).elements()).toHaveLength(1);

    await userEvent.click(page.getByRole("switch", { name: "avalonClearUpdatesAfterReply" }));
    expect(saveOpen).toHaveBeenCalledOnce();
  });
});
