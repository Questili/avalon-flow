import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

vi.mock("react-native", () => ({
  View: ({ children }: Props) => <div>{children}</div>,
}));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children, textRole, maxFontSizeMultiplier }: Props) => (
    <p data-role={textRole as string} data-max-scale={maxFontSizeMultiplier as number | undefined}>
      {children}
    </p>
  ),
}));

import { AvalonEmptyChat } from "./AvalonEmptyChat";

it("an empty chat's title stops growing at one and a half times; its explanation still grows", () => {
  const html = renderToStaticMarkup(
    <AvalonEmptyChat title="No messages yet" detail="Messages in this chat show here." />,
  );
  expect(html).toContain('<p data-role="title" data-max-scale="1.5">No messages yet</p>');
  expect(html).toContain('<p data-role="body">Messages in this chat show here.</p>');
});
