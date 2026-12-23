import * as NodeFS from "node:fs";
import * as NodeURL from "node:url";

import { expect, it } from "vite-plus/test";

const root = NodeURL.fileURLToPath(new URL(".", import.meta.url));
const files = NodeFS.readdirSync(root)
  .filter((name) => /\.tsx?$/.test(name) && !name.includes(".test."))
  .map((name) => ({ name, text: NodeFS.readFileSync(`${root}${name}`, "utf8") }));

/** Layout and facts about the screen. Everything a person sees or touches is one of the app's parts. */
const NATIVE = new Set([
  "View",
  "Platform",
  "useWindowDimensions",
  "TextInputInstance",
  "ScrollViewInstance",
]);
const FROM =
  /^(\.\/|\.\.\/(components|state|widgets)\/|\.\.\/(avalonFormNavigation|avalonHaptics)$|\.\.\/\.\.\/\.\.\/(components\/ui|lib|native|state)\/|@t3tools\/(client-runtime|contracts)|react$|react-native$|gt-react-native$|effect\/|@effect\/atom-react$|@react-navigation\/native$|@legendapp\/list\/react-native$)/;
const LOOKS = [
  /\b(rounded|shadow|font-(sans|mono|\[)|text-(xs|sm|base|lg|xl|\[))/,
  /\bbg-(?!screen\b)/,
  /#[0-9a-f]{3,8}["'\s;]|\b(rgba?|hsla?|oklch)\(/i,
  /\b(StyleSheet|fontSize|fontFamily|fontWeight|borderRadius|boxShadow|elevation|backgroundColor)\b/,
];

it("draws every Space from the app's own parts, never from parts of its own", () => {
  expect(files.length).toBeGreaterThan(5);
  const found = files.flatMap(({ name, text }) => {
    const imports = [...text.matchAll(/import\s+(?:type\s+)?([\s\S]*?)\s+from\s+"([^"]+)"/g)];
    return [
      ...imports
        .filter(([, , from = ""]) => !FROM.test(from))
        .map(([, , from]) => `${name} imports ${from}`),
      ...imports
        .filter(([, , from]) => from === "react-native")
        .flatMap(([, names = ""]) => names.replace(/[{}]|\btype\b/g, "").split(","))
        .map((one) => one.trim())
        .filter((one) => one !== "" && !NATIVE.has(one))
        .map((one) => `${name} draws with react-native's ${one}`),
      ...LOOKS.flatMap((look) => look.exec(text)?.[0] ?? []).map(
        (look) => `${name} styles with ${look}`,
      ),
    ];
  });
  expect(found).toEqual([]);
});

it("writes lists with the shared helper, since the phone's engine has no Intl.ListFormat", () => {
  const chats = NodeURL.fileURLToPath(new URL("../", import.meta.url));
  const calls = (NodeFS.readdirSync(chats, { recursive: true }) as Array<string>)
    .filter((path) => /\.tsx?$/.test(path) && !path.includes(".test"))
    .filter((path) => /new Intl\.ListFormat/.test(NodeFS.readFileSync(`${chats}${path}`, "utf8")));
  expect(calls).toEqual([]);
});
