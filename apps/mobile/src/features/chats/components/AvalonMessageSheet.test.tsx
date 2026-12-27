import { AVALON_MESSAGE_MAX_LENGTH } from "@t3tools/client-runtime/avalon/avalonOutbox";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const { box, laidOut, selectionAsync, sheetProps } = vi.hoisted(() => ({
  box: ({ children }: { readonly children?: ReactNode }) => <div>{children}</div>,
  // What the phone would measure: the top row, and each list's full content.
  laidOut: { top: 0, content: 0 },
  selectionAsync: vi.fn(async () => {}),
  sheetProps: {
    onBack: undefined as (() => void) | undefined,
    dismissDisabled: undefined as boolean | undefined,
  },
}));

vi.mock("expo-haptics", () => ({ selectionAsync }));

vi.mock("react-native", async () => {
  const { useEffect } = await import("react");
  return {
    ActivityIndicator: () => null,
    Platform: { OS: process.env.T3_MOBILE_TEST_PLATFORM ?? "ios" },
    Pressable: ({ children, onPress, accessibilityLabel, disabled }: Props) =>
      typeof onPress === "function" ? (
        <button
          type="button"
          disabled={Boolean(disabled)}
          aria-label={accessibilityLabel as string}
          onClick={onPress as () => void}
        >
          {children as ReactNode}
        </button>
      ) : (
        <div>{children as ReactNode}</div>
      ),
    ScrollView: ({ children, style, onContentSizeChange }: Props) => {
      useEffect(() => (onContentSizeChange as (w: number, h: number) => void)(0, laidOut.content));
      return (
        <section data-height={(style as { height: number }).height}>
          {children as ReactNode}
        </section>
      );
    },
    Text: box,
    TextInput: ({ value, onChangeText, accessibilityLabel }: Props) => (
      <textarea
        aria-label={String(accessibilityLabel ?? "")}
        value={String(value ?? "")}
        onChange={(event) => (onChangeText as (next: string) => void)?.(event.target.value)}
      />
    ),
    View: ({ children, onLayout }: Props) => {
      useEffect(() => {
        if (typeof onLayout === "function")
          onLayout({ nativeEvent: { layout: { height: laidOut.top } } });
      });
      return <div>{children as ReactNode}</div>;
    },
    useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 3.1 }),
  };
});
vi.mock("../../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children }: Props) => <p>{children}</p>,
}));
vi.mock("../../../components/ui/IconButton", () => ({
  IconButton: ({ accessibilityLabel, onPress }: Props) => (
    <button type="button" onClick={onPress as () => void}>
      {String(accessibilityLabel)}
    </button>
  ),
}));
vi.mock("../../../components/ui/ListActionRow", () => ({
  ListActionRow: ({ label, onPress }: Props) => (
    <button type="button" onClick={onPress as () => void}>
      {String(label)}
    </button>
  ),
}));
vi.mock("../../../components/ui/ListSection", () => ({ ListSection: box }));
vi.mock("../../../lib/copyTextWithHaptic", () => ({ copyTextWithHaptic: () => {} }));
vi.mock("../../../native/SelectableMarkdownText", () => ({ SelectableMarkdownText: () => null }));
vi.mock("./AvalonPlainSheet", () => ({
  AvalonPlainSheet: ({ children, onBack, dismissDisabled }: Props) => {
    sheetProps.onBack = onBack as (() => void) | undefined;
    sheetProps.dismissDisabled = dismissDisabled as boolean | undefined;
    return <div>{children}</div>;
  },
}));

import { AvalonEditMessageSheet, AvalonMessageSheet } from "./AvalonMessageSheet";

const sheet = (body: string) =>
  renderToStaticMarkup(
    <AvalonMessageSheet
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
    expect(html).toContain(">Close</button>");
    const excerpt = html.indexOf("The matte proofs are at the north desk.");
    expect(excerpt).toBeGreaterThan(-1);
    expect(excerpt).toBeLessThan(html.indexOf(">Copy<"));
  });

  it("keeps Close for a message with no words", () => {
    expect(sheet("")).toContain(">Close</button>");
  });

  it("keeps the whole sheet, its top row and Android's padding too, within seven tenths of a large-text screen, and Close closes it", async () => {
    laidOut.top = 160;
    laidOut.content = 2400;
    let closed = 0;
    const host = document.createElement("div");
    const root = createRoot(host);
    await act(async () =>
      root.render(
        <AvalonMessageSheet
          body="The matte proofs are at the north desk."
          markdownStyle={{} as never}
          mine={new Set()}
          onReact={() => {}}
          opens={[]}
          onOpen={() => {}}
          onClose={() => (closed += 1)}
        />,
      ),
    );
    const list = Number(host.querySelector("section")!.dataset.height);
    expect(list).toBeGreaterThan(0);
    // The top row as measured, and on Android the 16 pt its plain sheet pads above it
    // (`Platform.OS` is fixed per test run: T3_MOBILE_TEST_PLATFORM=android runs it as Android).
    const padding = process.env.T3_MOBILE_TEST_PLATFORM === "android" ? 16 : 0;
    expect(list + laidOut.top + padding).toBeLessThanOrEqual(844 * 0.7);
    await act(async () =>
      [...host.querySelectorAll("button")].find((each) => each.textContent === "Close")!.click(),
    );
    expect(closed).toBe(1);
    await act(async () => root.unmount());
  });

  it("goes back from Select text to the message's actions", async () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    await act(async () =>
      root.render(
        <AvalonMessageSheet
          body="The matte proofs are at the north desk."
          markdownStyle={{} as never}
          mine={new Set()}
          onReact={null}
          opens={[]}
          onOpen={() => {}}
          onClose={() => {}}
        />,
      ),
    );
    const labels = () => [...host.querySelectorAll("button")].map((each) => each.textContent);
    const tap = (label: string) =>
      act(async () =>
        [...host.querySelectorAll("button")].find((each) => each.textContent === label)!.click(),
      );
    const menu = labels();
    expect(menu).not.toContain("Back");
    expect(sheetProps.onBack).toBeUndefined();
    await tap("Select text");
    expect(labels()).toEqual(["Back", "Close"]);
    // Android BottomSheetDialog native dismiss/back invokes AvalonPlainSheet's onBack instead of closing.
    expect(sheetProps.onBack).toBeTypeOf("function");
    await act(async () => {
      sheetProps.onBack?.();
    });
    expect(labels()).toEqual(menu);
    expect(sheetProps.onBack).toBeUndefined();
    await tap("Select text");
    expect(labels()).toEqual(["Back", "Close"]);
    await tap("Back");
    expect(labels()).toEqual(menu);
    await act(async () => root.unmount());
  });

  it("triggers selection haptic when tapping an emoji reaction", async () => {
    selectionAsync.mockClear();
    const reacted: string[] = [];
    let closed = 0;
    const host = document.createElement("div");
    const root = createRoot(host);
    await act(async () =>
      root.render(
        <AvalonMessageSheet
          body="The matte proofs are at the north desk."
          markdownStyle={{} as never}
          mine={new Set()}
          onReact={(emoji) => reacted.push(emoji)}
          opens={[]}
          onOpen={() => {}}
          onClose={() => (closed += 1)}
        />,
      ),
    );
    const thumb = [...host.querySelectorAll("button")].find((each) =>
      each.textContent?.includes("👍"),
    );
    expect(thumb).toBeDefined();
    await act(async () => thumb!.click());
    expect(selectionAsync).toHaveBeenCalledTimes(1);
    expect(reacted).toEqual(["👍"]);
    expect(closed).toBe(1);
    await act(async () => root.unmount());
  });

  it("shows Edit and Delete for own messages and invokes callbacks on tap", async () => {
    const onEdit = vi.fn();
    const onDelete = vi.fn();
    const onClose = vi.fn();
    const host = document.createElement("div");
    const root = createRoot(host);
    await act(async () =>
      root.render(
        <AvalonMessageSheet
          body="My own message"
          markdownStyle={{} as never}
          mine={new Set()}
          onReact={null}
          opens={[]}
          onOpen={() => {}}
          onEdit={onEdit}
          onDelete={onDelete}
          onClose={onClose}
        />,
      ),
    );
    const findButton = (label: string) =>
      [...host.querySelectorAll("button")].find((each) => each.textContent === label);
    expect(findButton("Edit")).toBeDefined();
    expect(findButton("Delete")).toBeDefined();
    await act(async () => findButton("Edit")!.click());
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    await act(async () => findButton("Delete")!.click());
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(2);
    await act(async () => root.unmount());
  });

  it("AvalonEditMessageSheet disables Save when unchanged and submits updated text", async () => {
    const onSave = vi.fn();
    const onClose = vi.fn();
    const host = document.createElement("div");
    const root = createRoot(host);
    await act(async () =>
      root.render(
        <AvalonEditMessageSheet
          initialBody="Original mobile text"
          saving={false}
          error="Could not save"
          onSave={onSave}
          onClose={onClose}
        />,
      ),
    );
    expect(host.textContent).toContain("Could not save");
    const saveButton = () =>
      [...host.querySelectorAll("button")].find((each) => each.textContent === "Save")!;
    expect(saveButton().disabled).toBe(true);
    const textarea = host.querySelector("textarea")!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype,
        "value",
      )!.set!;
      setter.call(textarea, "Updated mobile text");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(saveButton().disabled).toBe(false);
    await act(async () => saveButton().click());
    expect(onSave).toHaveBeenCalledWith("Updated mobile text");

    // Enforces AVALON_MESSAGE_MAX_LENGTH with composer limit notice and disables Save.
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype,
        "value",
      )!.set!;
      setter.call(textarea, "a".repeat(AVALON_MESSAGE_MAX_LENGTH + 1));
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(saveButton().disabled).toBe(true);
    expect(host.textContent).toContain("Too long to send");

    // Blocks native dismiss while saving.
    await act(async () =>
      root.render(
        <AvalonEditMessageSheet
          initialBody="Original mobile text"
          saving={true}
          error={null}
          onSave={onSave}
          onClose={onClose}
        />,
      ),
    );
    expect(sheetProps.dismissDisabled).toBe(true);
    await act(async () => root.unmount());
  });
});
