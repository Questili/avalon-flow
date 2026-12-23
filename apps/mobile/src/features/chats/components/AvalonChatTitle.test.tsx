import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

vi.mock("react-native", () => ({
  Pressable: ({ children, accessibilityLabel }: Props) => (
    <button type="button" aria-label={String(accessibilityLabel)}>
      {children}
    </button>
  ),
  View: ({ children }: Props) => <div>{children}</div>,
}));
vi.mock("../../../components/ui/AppSymbol", () => ({
  SymbolView: ({ name }: Props) => <i data-symbol={String(name)} />,
}));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children }: Props) => <span>{children}</span>,
}));
vi.mock("./AvalonAvatar", () => ({ AvalonAvatar: () => null }));
vi.mock("./AvalonWorkStateSymbol", () => ({
  AVALON_TASK_MARK_SIZE: { bar: 24 },
  AvalonTaskChatMark: () => null,
}));

import { AvalonChatTitle } from "./AvalonChatTitle";

const title = (muted: boolean) =>
  renderToStaticMarkup(
    <AvalonChatTitle
      title="Proofs"
      avatar={{ kind: "agent", seed: "chat:c-1" } as never}
      detail={null}
      muted={muted}
      onPress={() => {}}
    />,
  );

describe("a chat's title in the bar", () => {
  it("shows the bell beside the name while the chat is muted, and says so aloud", () => {
    const muted = title(true);
    expect(muted).toContain('data-symbol="bell.slash"');
    expect(muted).toContain('aria-label="Proofs. Muted."');
    const heard = title(false);
    expect(heard).not.toContain("bell.slash");
    expect(heard).not.toContain("Muted");
  });
});
