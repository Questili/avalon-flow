import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { describe, expect, it } from "vite-plus/test";

import { avalonOverlayRoom } from "./components/avalonOverlayRoom";

// Guards for what a first-time phone user got stuck on: a hidden add button, Settings on one
// tab only, rows under Android's gesture bar, and an Open button beside what opens itself.
const root = NodeURL.fileURLToPath(new URL(".", import.meta.url));
const sources = (function walk(dir: string): string[] {
  return NodeFS.readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? walk(NodePath.join(dir, entry.name))
      : /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)
        ? [NodePath.join(dir, entry.name)]
        : [],
  );
})(root).map((path) => ({
  name: NodePath.relative(root, path),
  text: NodeFS.readFileSync(path, "utf8"),
}));

/** The object literal around `index`: from its unmatched `{` to the matching `}`. */
function enclosingObject(text: string, index: number) {
  let depth = 0;
  let start = index;
  for (; start > 0; start--) {
    if (text[start] === "}") depth++;
    if (text[start] === "{" && depth-- === 0) break;
  }
  depth = 0;
  let end = index;
  for (; end < text.length; end++) {
    if (text[end] === "{") depth++;
    if (text[end] === "}" && depth-- === 0) break;
  }
  return text.slice(start, end + 1);
}

describe("Avalon phone chrome", () => {
  it("keeps every list's add button out of Android's overflow menu", () => {
    const folded = sources.flatMap(({ name, text }) =>
      [...text.matchAll(/icon: "plus"/g)]
        .map((match) => enclosingObject(text, match.index))
        // A bar action (labelled) or an add menu (with items); a plain menu row is neither.
        .filter(
          (object) =>
            (object.includes("accessibilityLabel") || object.includes("items:")) &&
            !object.includes("primary: true"),
        )
        .map((object) => `${name}: ${object.replace(/\s+/g, " ").slice(0, 80)}`),
    );
    expect(folded).toEqual([]);
  });

  it("gives every tab the bell and Settings, from the one bar that all of them draw", () => {
    const home = sources.find(({ name }) => name === "AvalonHomeScreen.tsx")?.text ?? "";
    expect(home).toContain("value={docked ? { bottomClearance, holdDraft } : null}");
    expect(home).toContain("actions: bell === null ? [settings] : [bell, settings]");
    for (const tab of ["AvalonChatsScreen.tsx", "AvalonFilesScreen.tsx"])
      expect(sources.find(({ name }) => name === tab)?.text).toContain('/AvalonAppBar"');
    for (const tab of ["engine/AvalonEnginePage.tsx", "components/AvalonWorkPieces.tsx"])
      expect(sources.find(({ name }) => name === tab)?.text).toContain('AvalonAppBar"');
    const chats = sources.find(({ name }) => name === "AvalonChatsScreen.tsx")?.text ?? "";
    expect(home + chats).not.toContain('navigate("AvalonBarPlaces"');
  });

  it("draws every tab and every route inside the boundary that keeps the rest of the app", () => {
    const home = sources.find(({ name }) => name === "AvalonHomeScreen.tsx")?.text ?? "";
    expect(home).toMatch(/<AvalonScreenBoundary [^>]*place="tab">\s*\{renderTab\(id\)\}/);
    const navigator = NodeFS.readFileSync(
      NodePath.join(root, "../../lib/avalonOnlyStackNavigator.ts"),
      "utf8",
    );
    expect(navigator).toContain("withAvalonScreenBoundary(withAvalonUpdateGate(AVALON_SCREENS))");
  });

  it("uses the native header search on Chats without an always-present search row", () => {
    const chats = sources.find(({ name }) => name === "AvalonChatsScreen.tsx")?.text ?? "";
    expect(chats).toContain("Search by chat name");
    expect(chats).toContain('navigation.navigate("AvalonSearch"');
    expect(chats).not.toContain("AVALON_SEARCH.mobilePlaceholder");
  });

  it("clears Android's gesture bar under every page's last row", () => {
    // A chat clears it with its composer; these sheets add Android's inset to their foot.
    const own = new Set([
      "components/AvalonScrollView.tsx",
      "AvalonChatScreen.tsx",
      "components/AvalonAskSheet.tsx",
      "components/AvalonAway.tsx",
    ]);
    const bare = sources
      .filter(
        ({ name, text }) =>
          !own.has(name) && /import \{[^}]*\bScreenScrollView\b[^}]*\} from/.test(text),
      )
      .filter(({ text }) => !/import type \{ ScreenScrollView \}/.test(text))
      .map(({ name }) => name);
    expect(bare).toEqual([]);
    const lists = sources
      .filter(
        ({ name, text }) =>
          !own.has(name) &&
          /<(LegendList|AvalonRowList)\b/.test(text) &&
          /paddingBottom: /.test(text),
      )
      .filter(({ text }) => !text.includes("useAvalonBottomInset()"))
      .map(({ name }) => name);
    expect(lists).toEqual([]);
    // A sheet draws to the screen's foot on Android too: its scroll adds the bar's inset.
    const sheets = sources
      .filter(({ text }) => /<(Fit)?Sheet\b/.test(text))
      .filter(({ text }) => /<(ScrollView|ScreenScrollView|LegendList|AvalonRowList)\b/.test(text))
      .filter(({ text }) => !/use(Unadjusted|Avalon)BottomInset\(\)/.test(text))
      .map(({ name }) => name);
    expect(sheets).toEqual([]);
  });

  it("keeps the box and the bar on a small phone with the keyboard up, however long the queue and steps", () => {
    // An iPhone SE: its bar and status bar, then a header for each open list, and the box.
    const [phone, keyboard, bar, heads, box] = [667, 260, 64, 44 + 40, 60];
    const lists = 2 * avalonOverlayRoom(phone, keyboard);
    expect(bar + heads + lists + box).toBeLessThan(phone - keyboard);
    const text = (file: string) => sources.find(({ name }) => name === file)?.text ?? "";
    for (const [file, rows] of [
      ["components/AvalonWorkTrail.tsx", "trail.steps.map("],
      ["components/AvalonComposerContextStrip.tsx", "context.queued.map("],
    ] as const) {
      const list = text(file).match(/<AvalonOverlayList[\s\S]*?<\/AvalonOverlayList>/)?.[0];
      expect(list, file).toContain(rows);
    }
    // A reply's changes scroll under a Close that stays put.
    const receipt = text("components/AvalonTurnReceiptSheet.tsx");
    const scrolls = receipt.match(/<ScrollView[\s\S]*?<\/ScrollView>/)?.[0];
    expect(scrolls).toContain("rows.map(");
    expect(scrolls).not.toContain("onPress={onClose}");
    expect(receipt).toContain("onPress={onClose}");
  });

  it("offers the phone's language in the company's Settings", () => {
    const settings = sources.find(({ name }) => name === "AvalonSettings.tsx")?.text ?? "";
    expect(settings).toContain("<AvalonLanguageRow />");
  });
  it("opens a card, a link row or a file from the thing itself, not an Open button beside it", () => {
    const openButtons = sources.flatMap(({ name, text }) =>
      [
        ...text.matchAll(
          /<(Chip|ListActionRow|Button)\b[^>]*?label=(\{?["'`]Open["'`]\}?|\{[^}]*(chipLabel|openPdf|openInvoice)\b[^}]*\})/gs,
        ),
      ].map((match) => `${name}: ${match[0].replace(/\s+/g, " ").slice(0, 80)}`),
    );
    expect(openButtons).toEqual([]);
  });
  it("shows a chevron on a chat card that opens on a tap, now that it has no Open button", () => {
    const silent = sources
      .filter(({ name }) => name.startsWith("widgets/"))
      .filter(
        ({ text }) => /accessibilityHint="Opens /.test(text) && !text.includes('"chevron.right"'),
      )
      .map(({ name }) => name);
    expect(silent).toEqual([]);
  });
  it("never squeezes a History time into a column too narrow for it", () => {
    // A fixed 56dp column broke "12:30 AM" into "12:30 A" over "M".
    const squeezed = sources
      .filter(({ text }) => /className="w-16[^"]*"[^>]*>\s*\{line\.when\}/.test(text))
      .map(({ name }) => name);
    expect(squeezed).toEqual([]);
    // At the largest sizes the time goes above its line instead.
    const unstacked = sources
      .filter(({ text }) => text.includes("{line.when}") && !text.includes("useAvalonTextStacks()"))
      .map(({ name }) => name);
    expect(unstacked).toEqual([]);
  });
});
