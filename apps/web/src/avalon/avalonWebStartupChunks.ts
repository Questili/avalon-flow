import type { CodeSplittingOptions } from "vite/rolldown";

export const avalonWebStartupChunks: CodeSplittingOptions = {
  groups: [
    // Reserve the bootstrap and EPUB entry dependencies before grouping main's imports.
    { name: "entry-dependencies", tags: ["$initial"], entriesAware: true, priority: 1 },
    { name: "app-shell", test: /[/\\]src[/\\]main\.tsx$/ },
    // Chats and Tasks as one request after the shell: split, their route chunks arrived in waves.
    {
      name: "avalon-start",
      test: /[/\\]src[/\\]routes[/\\]_chat\.avalon(?:\.index|\.\$environmentId\.\$orgId\._places(?:\.tasks)?)?\.tsx\?tsr-split=component/,
    },
  ],
};
