import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { describe, expect, it } from "vite-plus/test";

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

describe("Kin phone chrome", () => {
  it("keys the Tasks tab and its fallback by both host and company", () => {
    // A ready host can replace another without a loading screen. Both can have a W-1.
    for (const file of ["KinWorkScreen.tsx", "KinSpaceWorkHome.tsx"]) {
      const screen = sources.find(({ name }) => name === file)?.text ?? "";
      const mount = screen.match(/<(?:KinWorkPlace|KinTasksList)\s[^>]+>/)?.[0];
      expect(mount, file).toMatch(/\bkey=\{[^}]*\benvironmentId\b[^}]*\borgId\b/);
    }
  });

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

  it("puts Settings on every tab's bar", () => {
    // Settings itself, and Chats, which Home hands Settings directly.
    const exempt = new Set(["KinSettings.tsx", "KinChatsScreen.tsx"]);
    const missing = sources
      .filter(({ text }) => text.includes("useKinTab()") && text.includes("<AppBar"))
      .filter(({ name, text }) => !exempt.has(name) && !text.includes("kinTabActions("))
      .map(({ name }) => name);
    expect(missing).toEqual([]);
    const home = sources.find(({ name }) => name === "KinHomeScreen.tsx")?.text ?? "";
    expect(home).toContain("value={docked ? { bottomClearance, settings, holdDraft } : null}");
    expect(home).not.toContain('navigate("KinBarPlaces"');
    expect(home).toContain("actions={[settings]}");
  });

  it("clears Android's gesture bar under every page's last row", () => {
    // A chat clears it with its composer; these sheets add Android's inset to their foot.
    const own = new Set([
      "components/KinScrollView.tsx",
      "KinChatScreen.tsx",
      "components/KinAskSheet.tsx",
      "components/KinAway.tsx",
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
          !own.has(name) && text.includes("<LegendList") && /paddingBottom: /.test(text),
      )
      .filter(({ text }) => !text.includes("useKinBottomInset()"))
      .map(({ name }) => name);
    expect(lists).toEqual([]);
    // A sheet draws to the screen's foot on Android too: its scroll adds the bar's inset.
    const sheets = sources
      .filter(({ text }) => /<(Fit)?Sheet\b/.test(text))
      .filter(({ text }) => /<(ScrollView|ScreenScrollView|LegendList)\b/.test(text))
      .filter(({ text }) => !/use(Unadjusted|Kin)BottomInset\(\)/.test(text))
      .map(({ name }) => name);
    expect(sheets).toEqual([]);
  });

  it("offers the phone's language in the company's Settings", () => {
    const settings = sources.find(({ name }) => name === "KinSettings.tsx")?.text ?? "";
    expect(settings).toContain("<KinLanguageRow />");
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
  it("leaves room under Tasks' compact Mine/Team for its touch area on Android", () => {
    // The control's slop reaches 8 below its track; the list header ends there, and the first
    // row below takes any tap past the header's edge.
    const tasks = sources.find(({ name }) => name === "KinTasksList.tsx")?.text ?? "";
    expect(tasks).toMatch(/paddingBottom: Platform\.OS === "android" \? 8 : 0/);
  });
  it("never squeezes a History time into a column too narrow for it", () => {
    // A fixed 56dp column broke "12:30 AM" into "12:30 A" over "M".
    const squeezed = sources
      .filter(({ text }) => /className="w-16[^"]*"[^>]*>\s*\{line\.when\}/.test(text))
      .map(({ name }) => name);
    expect(squeezed).toEqual([]);
    // At the largest sizes the time goes above its line instead.
    const unstacked = sources
      .filter(({ text }) => text.includes("{line.when}") && !text.includes("useKinTimeStacks()"))
      .map(({ name }) => name);
    expect(unstacked).toEqual([]);
  });
  it("lets a screen reader and larger text through the main journeys", () => {
    const text = (file: string) => sources.find(({ name }) => name.endsWith(file))?.text ?? "";
    // A Menu's label is read only when the Menu is the element; else its bare icon is.
    expect(text("KinAttention.tsx")).toMatch(/<Menu\s+title=\{row\.title\}\s+accessible\s/);
    // The iOS dock's labels grow to the tab label cap inside its fixed bar.
    expect(text("KinDockBar.tsx")).toContain("maxFontSizeMultiplier: TAB_LABEL_MAX_FONT_SCALE");
    expect(text("KinDockBar.tsx")).not.toContain("allowFontScaling={!ios}");
    for (const file of ["KinChatRow.tsx", "KinSendToChatSheet.tsx"])
      expect(text(file), file).not.toContain("numberOfLines={1}");
    // A section that folds is a button; a late task chat says it is late, not only in red.
    expect(text("KinMessagePage.tsx")).toMatch(
      /<Pressable\s+accessibilityRole="button"\s+accessibilityLabel=\{props\.title\}\s+accessibilityState=\{\{ expanded: open \}\}/,
    );
    expect(text("KinChatRow.tsx")).toContain("task.late ? taskWords.lateTaskChat");
    const button = NodeFS.readFileSync(
      NodePath.join(root, "../../components/ui/Button.tsx"),
      "utf8",
    );
    // 40pt drawn plus 2pt each side is the 44pt a finger needs.
    expect(button).toContain('hitSlop={props.size === "compact" ? 2 : undefined}');
  });
});
