import type { AvalonAgentId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode; readonly className?: string } & Record<
  string,
  unknown
>;

vi.mock("react-native", () => ({
  View: ({ children, className }: Props) => <div className={className}>{children}</div>,
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => true }));
vi.mock("gt-react-native", () => ({ useMessages: () => () => "" }));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children }: Props) => <p>{children}</p>,
}));
vi.mock("../../../components/ui/Button", () => ({
  Button: ({ label }: Props) => <button type="button">{String(label)}</button>,
}));
vi.mock("../../../state/use-atom-command", () => ({ useAtomCommand: () => async () => null }));
vi.mock("../state/avalonClient", () => ({
  avalonClient: { leadResume: { permissionAtom: () => null } },
}));

import { AvalonPausedLine } from "./AvalonPausedLine";

it("sits on its own solid band, so a chat scrolled up behind it never shows through its words or Resume", () => {
  const html = renderToStaticMarkup(
    <AvalonPausedLine
      environmentId={"env-1" as EnvironmentId}
      orgId={"org-1" as AvalonOrgId}
      agentId={"agent-chief" as AvalonAgentId}
      name="Chief of staff"
    />,
  );
  const band = /^<div class="([^"]*)"/.exec(html)?.[1]?.split(" ") ?? [];
  expect(band).toContain("bg-screen");
  expect(html).toContain("<button");
});
