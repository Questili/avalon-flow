// @effect-diagnostics nodeBuiltinImport:off - synchronous source traversal for catalogue generation.
import * as NodeFS from "node:fs";

const rules = [
  ["failed", /<KinLoadFailed\b/],
  [
    "older",
    /^(?!\s*(import|\} from|\/\/|\*)).*(kinHostLacksCall|HostLacks|olderHost|\.older\b|hostOlder|isOlderServer|VersionMismatch|versionMismatch|kinHostFailed|unsupported=)/,
  ],
  ["notice", /<KinWorkNotice\b/],
  ["empty", /<Empty\b|<EmptyTitle\b|EmptyState\b/],
  [
    "loading",
    /<\w*Skeletons?\b|<Spinner\b|<LoaderCircle|<Loader2|LoaderIcon|<Loader\b|animate-spin/,
  ],
  ["toast", /toastManager\.(add|promise)\(|anchoredToastManager\.add|kinUndoToast|showUndoToast/],
  ["alert", /<Alert\b|<AlertTitle\b/],
  ["dialog", /<(Alert)?DialogPopup\b|<DialogTitle\b/],
  ["sheet", /<SheetPopup\b|<SheetTitle\b/],
  ["menu", /<MenuPopup\b|<ContextMenuPopup\b|<MenuSubPopup\b/],
  [
    "popover",
    /<PopoverPopup\b|<ComboboxPopup\b|<AutocompletePopup\b|<SelectPopup\b|<PreviewCardPopup\b/,
  ],
  [
    "failure-branch",
    /AsyncResult\.isFailure|\.isFailure\(|_tag === "Failure"|isError\b|error !== null|error \?|errorMessage &&|failed &&|\bfailure\b &&/,
  ],
  ["badge", /<Badge\b/],
  ["early-return", /^\s*if \(.*\)\s*return\s*(\(|<|null)/],
  [
    "pending",
    /disabled=\{[^}]*(pending|Pending|busy|Busy|saving|Saving|working|sending|Sending|submitting)/,
  ],
  ["conditional", /^\s*\{?!?[\w.?()[\]"' =!<>&|]+\s*(\?\s*\(|&&\s*\(?\s*<)/],
] as const;

export function scan(root: string, read: (path: string) => string) {
  const hits: Array<{ path: string; lineNo: number; kind: string; snippet: string }> = [];
  for (const path of NodeFS.globSync("apps/{web,desktop}/src/**/*.{ts,tsx}", { cwd: root })
    .filter(
      (path) => !path.includes("test") && !path.endsWith(".d.ts") && !path.includes(".stories."),
    )
    .sort()) {
    const source = read(path);
    if (path.endsWith(".ts") && !/toastManager|<\w/.test(source)) continue;
    source.split("\n").forEach((line, i) => {
      const hit = rules.find(([, re]) => re.test(line));
      if (hit !== undefined)
        hits.push({ path, lineNo: i + 1, kind: hit[0], snippet: line.trim().slice(0, 150) });
    });
  }
  return hits;
}
