import * as NodeFS from "node:fs";
import * as NodeURL from "node:url";
import { expect, it } from "vite-plus/test";

const source = (file: string) =>
  NodeFS.readFileSync(NodeURL.fileURLToPath(new URL(file, import.meta.url)), "utf8");

// A Space, the Tasks list and a task's page say "late" and "today" by the host's day
// (`avalonHostNowMs`), never the phone's clock alone, so they agree with each other and the host.
it.each([
  [
    "./AvalonWorkItemScreen.tsx",
    /avalonHostNowMs\(\s*useNowMinuteMs\(\),\s*work\._tag === "ready" \? work\.live\.summary : null/,
  ],
  ["./AvalonTasksList.tsx", /avalonHostNowMs\(\s*useNowMinuteMs\(\),\s*live\.summary\s*\)/],
  ["./AvalonSpacesScreen.tsx", /avalonHostNowMs\(\s*localNow,\s*view\s*\)|view\.dayEndsAt - 1/],
])("%s counts days from the host's clock", (file, reads) => {
  const text = source(file);
  expect(text).toMatch(reads);
  expect(text).not.toMatch(/const now = new Date\(useNowMinuteMs\(\)\)/);
});
