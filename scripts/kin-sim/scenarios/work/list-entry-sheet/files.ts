import { fixture, rule } from "../read-states.ts";
import quote from "./quote.ts";

const none = "No files in your chats yet. Send one to an agent, then add it here.";
export function quoteFiles(state: "loading" | "failed" | "empty") {
  return fixture({
    id: `work.list-entry-sheet.files-${state}`,
    title: `Files from chats for a quote: ${state}`,
    as: "owner",
    open: quote.open,
    steps: [
      { do: "tap", target: "role:button:Add a file" },
      {
        do: "scroll",
        target:
          state === "empty"
            ? none
            : state === "failed"
              ? "role:button:Try again"
              : 'css:[role="status"][aria-label="Loading files"]',
      },
    ],
    covers: {
      loading: ["web.entry-field-edit.loading-state-tag-loading", "web.entry-field-edit.loading"],
      failed: ["web.entry-field-edit.banner-error-kin-lists-entry-filesfailed"],
      empty: ["web.list-entry-sheet.variant-picking"],
    }[state],
    rules: [
      rule(
        "kin.work.files",
        state === "loading"
          ? { kind: "hang" }
          : state === "failed"
            ? { kind: "defect", message: "The fixture file index could not answer." }
            : { kind: "replace", value: { files: [], nextCursor: null } },
      ),
    ],
    marker:
      state === "loading"
        ? { status: "Loading files" }
        : state === "failed"
          ? { text: "Couldn't load your files.", inDialog: true, retry: true }
          : {
              text: none,
              inDialog: true,
            },
  });
}
