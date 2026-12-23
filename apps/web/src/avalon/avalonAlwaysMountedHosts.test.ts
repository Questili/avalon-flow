// oxlint-disable effecttsgo/node-builtin-import -- reads the root and host sources on disk.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { describe, expect, it } from "vite-plus/test";

const SRC = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "..");
const read = (path: string) => NodeFS.readFileSync(NodePath.join(SRC, path), "utf8");

// Hosts every route needs, Avalon Flow's included: they must never wait for a coding screen.
const ALWAYS_MOUNTED = [
  "ConfirmDialogHost",
  "ConnectDeviceApprovalCoordinator",
  "RunningThreadKeepAlive",
  "DesktopAppActivationCoordinator",
  "DesktopWebLinkCoordinator",
  "SshPasswordPromptDialog",
  "ThemeEditorHost",
];

describe("hosts mounted on every route", () => {
  const root = read("routes/__root.tsx");
  const codingHosts = read("avalon/T3CodingHosts.tsx");

  it.each(ALWAYS_MOUNTED)("%s renders in the root, not in the coding-screen chunk", (host) => {
    expect(root).toContain(`<${host} />`);
    expect(codingHosts).not.toContain(host);
  });

  it("the root renders the coding-screen hosts through their lazy gate only", () => {
    expect(root).toContain("<AvalonCodingHosts ");
    expect(root).not.toMatch(/from "\.\.\/avalon\/T3CodingHosts"/);
  });

  it("the desktop's capture shortcut is answered on every route, not after a coding screen", () => {
    const gate = read("avalon/AvalonCodingHosts.tsx");
    expect(gate).toMatch(/\{isElectron \? \(\s*<AvalonLazy[^>]*>\s*<SnapShotCoordinator \/>/);
    expect(codingHosts).not.toContain("SnapShotCoordinator");
  });
});
