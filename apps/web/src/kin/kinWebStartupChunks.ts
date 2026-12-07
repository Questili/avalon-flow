import type { CodeSplittingOptions } from "vite/rolldown";

export const kinWebStartupChunks: CodeSplittingOptions = {
  groups: [
    // Reserve the bootstrap and EPUB entry dependencies before grouping main's imports.
    { name: "entry-dependencies", tags: ["$initial"], entriesAware: true, priority: 1 },
    { name: "app-shell", test: /[/\\]src[/\\]main\.tsx$/ },
  ],
};
