import * as NodeFS from "node:fs";
import * as NodeURL from "node:url";
import { expect, it } from "vite-plus/test";

const source = (file: string) =>
  NodeFS.readFileSync(NodeURL.fileURLToPath(new URL(file, import.meta.url)), "utf8");

// A Space, the Tasks list and a task's page say "late" and "today" by the host's day
// (`kinHostNowMs`), never the phone's clock alone, so they agree with each other and the host.
it.each([
  [
    "./KinWorkItemScreen.tsx",
    /kinHostNowMs\(\s*useNowMinuteMs\(\),\s*work\._tag === "ready" \? work\.live\.summary : null/,
  ],
  ["./KinTasksList.tsx", /kinHostNowMs\(\s*useNowMinuteMs\(\),\s*live\.summary\s*\)/],
  ["./KinSpacesScreen.tsx", /kinHostNowMs\(\s*localNow,\s*view\s*\)|view\.dayEndsAt - 1/],
])("%s counts days from the host's clock", (file, reads) => {
  const text = source(file);
  expect(text).toMatch(reads);
  expect(text).not.toMatch(/const now = new Date\(useNowMinuteMs\(\)\)/);
});
