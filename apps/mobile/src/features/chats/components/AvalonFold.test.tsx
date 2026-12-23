import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

type Style = { readonly maxHeight?: number; readonly overflow?: string } | undefined;
type ViewProps = {
  readonly children?: ReactNode;
  readonly style?: Style;
  readonly onLayout?: (event: { nativeEvent: { layout: { height: number } } }) => void;
};

/** How tall the long message's words are drawn: well past twenty lines. */
const NATURAL_HEIGHT = 1200;

vi.mock("react-native", async () => {
  const { createContext: make, useContext: read, useEffect: after } = await import("react");
  const parent = make<Style>(undefined);
  // As Yoga lays out: a box with a maxHeight measures its child at most that tall, unless the box
  // scrolls, in which case the child is measured whole.
  function View(props: ViewProps) {
    const above = read(parent);
    const { onLayout } = props;
    after(() => {
      if (onLayout === undefined) return;
      const capped = above?.maxHeight !== undefined && above.overflow !== "scroll";
      const height = capped ? Math.min(NATURAL_HEIGHT, above.maxHeight!) : NATURAL_HEIGHT;
      onLayout({ nativeEvent: { layout: { height } } });
    }, [onLayout, above]);
    return (
      <parent.Provider value={props.style}>
        <div>{props.children}</div>
      </parent.Provider>
    );
  }
  return {
    View,
    Pressable: ({ children, onPress }: { children?: ReactNode; onPress?: () => void }) => (
      <button type="button" onClick={onPress}>
        {children}
      </button>
    ),
    useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1.3 }),
  };
});
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));

const { AVALON_FOLD_MESSAGE } = await import("@t3tools/client-runtime/avalon/avalonFold");
const { AvalonFoldText } = await import("./AvalonFold");

let host: HTMLDivElement | null = null;
afterEach(() => {
  host?.remove();
  host = null;
});

async function show(text: string) {
  host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(
      <AvalonFoldText text={text} fold={AVALON_FOLD_MESSAGE}>
        {(shown) => <p>{shown}</p>}
      </AvalonFoldText>,
    );
  });
  return host;
}

describe("AvalonFoldText", () => {
  // The Android walk: an 820-character plain message, drawn taller than twenty lines, was cut off
  // mid-line with no way to read the rest.
  it("offers Show more for a message under the character fold that is drawn taller than the cap", async () => {
    const text = "The clinic asked again about the booking flow. ".repeat(18);
    expect(text.length).toBeLessThan(AVALON_FOLD_MESSAGE.chars);
    const page = await show(text);
    const more = [...page.querySelectorAll("button")].find(
      (one) => one.textContent === "Show more",
    );
    expect(more).toBeDefined();
    await act(async () => more!.click());
    expect(page.textContent).toContain("Show less");
    expect(page.querySelector("p")?.textContent).toBe(text);
  });
});
