import * as NodeFS from "node:fs";
import * as NodeURL from "node:url";
import { describe, expect, it } from "vite-plus/test";

const read = (path: string) =>
  NodeFS.readFileSync(NodeURL.fileURLToPath(new URL(path, import.meta.url)), "utf8");

// Roboto Medium's advance per glyph, in thousandths of an em, for the letters these labels use.
const GLYPHS = " ACDEFGIMNPRSTUWZabcdefghijklmnorstuvwyzÄäçèéõöłżВИЛНЧавезийклмнопрстуфыь";
const ADVANCE = [
  249, 663, 653, 652, 565, 550, 681, 284, 874, 709, 638, 629, 605, 609, 654, 880, 604, 538, 562,
  522, 563, 536, 353, 567, 555, 256, 251, 521, 254, 872, 556, 567, 354, 514, 333, 556, 496, 742,
  490, 504, 663, 538, 522, 536, 536, 567, 567, 291, 504, 631, 706, 708, 709, 690, 538, 568, 536,
  511, 571, 571, 553, 572, 751, 570, 567, 571, 562, 522, 498, 490, 729, 804, 551,
];
/** A label's width in dp at a drawn size, with Material's 0.5sp letter spacing at 1.3× text. */
const labelWidth = (label: string, size: number) =>
  [...label].reduce((sum, glyph) => {
    const index = GLYPHS.indexOf(glyph);
    return sum + ((index < 0 ? 1000 : ADVANCE[index]!) / 1000) * size + 0.65;
  }, 0);

// Five tabs on a 360dp phone, 8dp apart. A label starts at the bar's standard 12dp at normal text
// size, so one that fits there is never shrunk toward T3's 9sp floor.
const SLOT = (360 - 8 * 4) / 5;
const STANDARD = 12;
const TABS = {
  chats: "1cddd78588e82fc5",
  pulls: "266afba0a5935799",
  issues: "307416b42698c471",
  workflows: "7fff1526d95995cd",
  usage: "3230b4dad06dff84",
  settings: "1d2837a414edb583",
};
// Labels with no shorter everyday word; they end in an ellipsis on the narrowest bar.
const NO_SHORTER = new Set(["de:settings", "sv:settings", "ru:settings", "pl:issues"]);
const LOCALES = ["de", "en", "es", "fr", "ja", "ko", "pl", "pt-BR", "ru", "sv", "zh"];

describe("Android tab labels", () => {
  it.each(LOCALES)("%s: every label fits one line at the standard 12dp", (locale) => {
    const catalog = JSON.parse(read(`../../../i18n/translations/${locale}.json`)) as Record<
      string,
      unknown
    >;
    for (const [tab, key] of Object.entries(TABS)) {
      const label = catalog[key];
      expect(typeof label, `${locale}:${tab}`).toBe("string");
      if (NO_SHORTER.has(`${locale}:${tab}`)) continue;
      expect(
        labelWidth(label as string, STANDARD),
        `${locale}:${tab} "${label}"`,
      ).toBeLessThanOrEqual(SLOT);
    }
  });

  it("draws one line that shrinks to the floor before it is cut short", () => {
    const kotlin = read(
      "../../../../modules/t3-native-controls/android/src/main/java/expo/modules/t3nativecontrols/T3WorkspaceNavigationModule.kt",
    );
    const label = kotlin.slice(kotlin.indexOf("tabTitle(tab),"));
    expect(label).toMatch(/^[^}]*?TextAutoSize\.StepBased\(\s*minFontSize = 9\.sp/);
    expect(label).toMatch(/^[^}]*?maxLines = 1,\s+overflow = TextOverflow\.Ellipsis/);
  });
});
