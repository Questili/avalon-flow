import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const { box } = vi.hoisted(() => ({
  box: ({ children }: { readonly children?: ReactNode }) => <div>{children}</div>,
}));

vi.mock("react-native", () => ({
  Pressable: box,
  ScrollView: box,
  Text: box,
  View: box,
  useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 3.1 }),
}));
vi.mock("../../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children }: Props) => <p>{children}</p>,
}));
vi.mock("../../../components/ui/IconButton", () => ({
  IconButton: ({ accessibilityLabel }: Props) => (
    <button type="button">{String(accessibilityLabel)}</button>
  ),
}));
vi.mock("../../../components/ui/ListActionRow", () => ({
  ListActionRow: ({ label }: Props) => <button type="button">{String(label)}</button>,
}));
vi.mock("../../../components/ui/ListSection", () => ({ ListSection: box }));
vi.mock("../../../lib/copyTextWithHaptic", () => ({ copyTextWithHaptic: () => {} }));
vi.mock("../../../native/SelectableMarkdownText", () => ({ SelectableMarkdownText: () => null }));
vi.mock("./KinPlainSheet", () => ({ KinPlainSheet: box }));

import { KinMessageSheet } from "./KinMessageSheet";

const sheet = (body: string) =>
  renderToStaticMarkup(
    <KinMessageSheet
      body={body}
      markdownStyle={{} as never}
      mine={new Set()}
      onReact={null}
      opens={[]}
      onOpen={() => {}}
      onClose={() => {}}
    />,
  );

describe("a message's long-press sheet", () => {
  it("has a Close and says, first, which message it acts on", () => {
    const html = sheet("The matte proofs are\n\nat the north desk.");
    expect(html).toContain('<button type="button">Close</button>');
    const excerpt = html.indexOf("The matte proofs are at the north desk.");
    expect(excerpt).toBeGreaterThan(-1);
    expect(excerpt).toBeLessThan(html.indexOf(">Copy<"));
  });

  it("keeps Close for a message with no words", () => {
    expect(sheet("")).toContain('<button type="button">Close</button>');
  });
});
