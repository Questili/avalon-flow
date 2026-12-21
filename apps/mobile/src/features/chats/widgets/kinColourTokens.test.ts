import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";

// A class naming a colour the theme doesn't define draws in the default colour: near-black text
// on a dark card. "Posted" did this with text-success-foreground.
const CHATS = NodePath.resolve(import.meta.dirname, "..");
const THEMES = NodePath.resolve(import.meta.dirname, "../../../../generated-uniwind-themes.css");

function sources(directory: string): string[] {
  return NodeFS.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = NodePath.join(directory, entry.name);
    if (entry.isDirectory()) return sources(path);
    return entry.name.endsWith(".tsx") && !entry.name.endsWith(".test.tsx") ? [path] : [];
  });
}

it("chat screens, cards and pieces use only the theme's own colours", () => {
  const defined = new Set(
    [...NodeFS.readFileSync(THEMES, "utf8").matchAll(/--color-([a-z0-9-]+):/g)].map(
      (match) => match[1],
    ),
  );
  // `accent-` is how an icon's tint names its colour, so `accent-accent` names `accent`.
  const family =
    /\b(?:text|bg|border|accent)-((?:accent|surface|success|danger|warning|adaptive-[a-z]+)\b[a-z0-9-]*)/g;
  const unknown = [
    ...["KinChatsScreen.tsx", "KinGuidesScreen.tsx", "KinOnboardingCard.tsx"].map((name) =>
      NodePath.join(CHATS, name),
    ),
    ...sources(NodePath.join(CHATS, "widgets")),
    ...sources(NodePath.join(CHATS, "components")),
  ].flatMap((file) =>
    [...NodeFS.readFileSync(file, "utf8").matchAll(family)]
      .map((match) => match[1]!.replace(/\/\d+$/, ""))
      .filter((token) => !defined.has(token))
      .map((token) => `${NodePath.relative(CHATS, file)}: ${token}`),
  );
  expect(unknown).toEqual([]);
});
