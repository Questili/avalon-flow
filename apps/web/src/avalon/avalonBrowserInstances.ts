import type { BrowserInstanceOption } from "vite-plus/test/node";

// CDP can't undo touch emulation: turning it off leaves the host's own hover and pointer, not
// Playwright's launch values, and a Linux runner has neither, so every later file on that page
// sees `(hover: none)`. A file that turns it on runs in its own instance, never on a shared page.
const touchEmulating = [
  "src/avalon/space/ClientsHome.browser.test.tsx",
  "src/components/Sidebar.search.browser.test.tsx",
];

export const avalonBrowserInstances: Array<BrowserInstanceOption> = [
  { browser: "chromium", exclude: touchEmulating },
  { browser: "chromium", name: "browser (touch)", include: touchEmulating },
];
