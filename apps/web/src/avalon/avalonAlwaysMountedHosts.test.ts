// oxlint-disable effecttsgo/node-builtin-import -- checks the split between the root and the lazy coding chunk.
import * as NodeFS from "node:fs";
import { parseSync } from "vite-plus";
import { expect, it } from "vite-plus/test";

function staticImports(file: string) {
  const source = NodeFS.readFileSync(new URL(file, import.meta.url), "utf8");
  return parseSync(file, source).module.staticImports.map(({ moduleRequest }) =>
    moduleRequest.value.split("/").at(-1),
  );
}

it("keeps shared hosts out of the coding chunk and the coding chunk out of startup", () => {
  const root = staticImports("../routes/__root.tsx");
  const coding = staticImports("./T3CodingHosts.tsx");
  for (const host of [
    "ConfirmDialogHost",
    "ConnectDeviceApprovalCoordinator",
    "RunningThreadKeepAlive",
    "DesktopAppActivationCoordinator",
    "DesktopWebLinkCoordinator",
    "SshPasswordPromptDialog",
    "ThemeEditorHost",
  ]) {
    expect(root).toContain(host);
    expect(coding).not.toContain(host);
  }
  expect(root).toContain("AvalonCodingHosts");
  expect(coding).not.toContain("SnapShotCoordinator");
  expect([...root, ...staticImports("./AvalonCodingHosts.tsx")]).not.toContain("T3CodingHosts");
});
