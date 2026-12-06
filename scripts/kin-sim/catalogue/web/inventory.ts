import type { CatalogueEntry } from "../../types.ts";
import { screenFor } from "./screens.ts";
import { MANUAL } from "./manual.ts";
import { scan } from "./scan.ts";

export interface Candidate extends CatalogueEntry {
  readonly origin: string;
  readonly failureVariant?: string;
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "x";

function labelOf(text: string) {
  const m =
    text.match(/\bm\(\s*([A-Z_][A-Z0-9_]*\.[\w.]+)/) ||
    text.match(/\b(KIN_[A-Z0-9_]+\.[\w.]+)/) ||
    text.match(/\b(KIN_[A-Z0-9_]+)\b/) ||
    text.match(/\bt\(\s*"([^"]+)"/) ||
    text.match(/(?:title|label|what|aria-label|description)=\{?\s*"([^"]{2,60})"/) ||
    text.match(/msg`([^`]{2,60})`/) ||
    text.match(/(?:title|what|label):\s*"([^"]{2,60})"/) ||
    text.match(/>\s*([A-Z][^<>{}]{2,60})\s*</) ||
    text.match(/\btitle:\s*([A-Za-z_][\w.]*(?:\([^)]{0,40}\))?)/);
  return m?.[1]?.trim() ?? null;
}

function condOf(line: string) {
  let c = line
    .replace(/^\s*\{?/, "")
    .replace(/^if \(/, "")
    .replace(/^return\s+/, "")
    .replace(/\)\s*return.*$/, "")
    .replace(/\s*(\?\s*\(|&&\s*\(?\s*<.*)$/, "")
    .replace(/\s+/g, " ")
    .trim();
  return c.slice(0, 80);
}

function classifyCond(c: string) {
  const s = c.toLowerCase();
  if (/=== 0\b|length === 0|\.length < 1|isempty|empty|nothing|none\b|=== null && .*items/.test(s))
    return "empty";
  if (/lackscall|older|outdated|skew|unsupported|tooold/.test(s)) return "older-server";
  if (/offline|reconnect|disconnect|connecting|link ===|unreachable|connection/.test(s))
    return "offline";
  if (/stream|typing|working|running|thinking/.test(s)) return "streaming";
  if (/error|fail|problem|refus|denied|forbidden|invalid|rejected|why !==/.test(s)) return "failed";
  if (/pending|loading|busy|saving|sending|waiting|isfetching|=== undefined|=== null/.test(s))
    return "loading";
  if (/held|queue|outbox|paused|stopped|snooz/.test(s)) return "held";
  if (/expired|declin|confirm|approved|answered|cancel|done|settled|resolved/.test(s))
    return "status";
  if (
    /ownerlevel|owner|canedit|canchange|permission|readonly|role|lead|member|teammate|chatonly|may/.test(
      s,
    )
  )
    return "role";
  if (/disabled/.test(s)) return "disabled";
  if (/length > |\.length >|many|more|overflow|truncat|limit/.test(s)) return "many";
  if (/first|onboard|welcome|setup|new\b/.test(s)) return "first-run";
  return "variant";
}

function toastType(lines: string[], i: number) {
  const win = lines.slice(i, i + 5).join(" ");
  const t = win.match(/type:\s*"(\w+)"/);
  if (t) return t[1];
  if (/promise\(/.test(win)) return "promise";
  return /error|fail/i.test(win) ? "error" : "success";
}

export function webCandidates(root: string, read: (path: string) => string) {
  const entries: Candidate[] = [];
  const seen = new Map<string, number>();
  const lastAt = new Map<string, number>();
  for (const { path, lineNo, kind, snippet } of scan(root, read)) {
    if (!path.endsWith(".tsx") && !["toast"].includes(kind)) continue;
    if (/components\/ui\//.test(path) && !["toast", "alert"].includes(kind)) continue;
    if (
      /(epubPreviewMain|ComposerPromptEditorTiptap|test-fixtures|routeTree\.gen)\.tsx?$/.test(
        path,
      ) &&
      ["conditional", "early-return", "failure-branch"].includes(kind)
    )
      continue;
    if (
      /\/(kinOverlayParts|KinPinnedTable|KinBreakable|KinSenderAddress)\.tsx$/.test(path) &&
      ["conditional", "early-return"].includes(kind)
    )
      continue;
    const lines = read(path).split("\n");
    const win = lines.slice(lineNo - 1, lineNo + (kind === "toast" ? 8 : 4)).join(" ");
    const label = labelOf(win);
    let state;

    switch (kind) {
      case "failed":
        state = `failed:${label ?? "load"}`;
        break;
      case "older":
        state = `older-server${label ? `:${label}` : ""}`;
        break;
      case "notice":
        state = `notice:${label ?? "notice"}`;
        break;
      case "empty":
        state = `empty${label ? `:${label}` : ""}`;
        break;
      case "loading":
        state = `loading${label ? `:${label}` : ""}`;
        break;
      case "toast":
        state = `toast:${toastType(lines, lineNo - 1)}${label ? `:${label}` : ""}`;
        break;
      case "alert": {
        const v = win.match(/variant="(\w+)"/);
        state = `banner:${v ? v[1] : "default"}${label ? `:${label}` : ""}`;
        break;
      }
      case "dialog":
      case "sheet":
      case "menu":
      case "popover":
        state = `${kind}${label ? `:${label}` : ""}`;
        break;
      case "badge": {
        const v = win.match(/variant=\{?"?([\w.[\]]+)/);
        state = `badge:${v ? v[1] : "default"}${label ? `:${label}` : ""}`;
        break;
      }
      case "pending":
        state = `pending${label ? `:${label}` : ""}`;
        break;
      case "failure-branch":
      case "early-return":
      case "conditional": {
        if (!/\.tsx$/.test(path)) continue;
        if (
          kind === "conditional" &&
          !/^\s*\{|\?\s*\($|&&\s*\(?\s*<|^\s*[\w.!]+.*\?\s*\($/.test(snippet)
        )
          continue;
        if (kind === "early-return" && !/return\s*(\(|<|null)/.test(snippet)) continue;
        const c = condOf(snippet);
        if (c.length < 2) continue;
        const cls = kind === "failure-branch" ? "failed" : classifyCond(c);
        state = `${cls}:${c}`;

        break;
      }
      default:
        continue;
    }
    const dedupeKey = `${path}|${kind === "conditional" || kind === "early-return" ? state : state.split(":").slice(0, 2).join(":")}`;
    const prev = lastAt.get(dedupeKey);
    lastAt.set(dedupeKey, lineNo);
    if (
      prev !== undefined &&
      lineNo - prev <= 8 &&
      !["conditional", "early-return", "failure-branch", "pending"].includes(kind)
    )
      continue;
    const where = screenFor(path);
    const roles = where.roles;
    const screenSlug = slug(where.screen);
    let id = `${where.surface}.${screenSlug}.${slug(state)}`;
    const n = (seen.get(id) ?? 0) + 1;
    seen.set(id, n);
    if (n > 1) id = `${id}-${n}`;
    const entry: Candidate = {
      id,
      surface: where.surface,
      screen: where.screen,
      reach: where.reach,
      state: state.slice(0, 140),
      roles,
      source: `${path}:${lineNo}`,
      cause: "",
      origin: kind,
    };
    if (kind === "failed" && /<KinLoadFailed\b/.test(snippet)) {
      for (const variant of [
        "offline",
        "refused",
        "refused-device",
        "gone",
        "changed",
        "busy",
        "invalid",
      ]) {
        entries.push({
          ...entry,
          id: `${id}.${variant}`,
          state: `${entry.state}:${variant}`,
          failureVariant: variant,
        });
      }
      continue;
    }
    entries.push(entry);
    if (entry.state.startsWith("empty"))
      for (const size of ["one", "huge"])
        entries.push({ ...entry, id: `${id}.${size}`, state: size, origin: "cardinality-clone" });
  }
  for (const e0 of MANUAL) {
    const e = { ...e0, state: normalize(e0.state), origin: "reviewed" };
    let id = e.id;
    const n = (seen.get(id) ?? 0) + 1;
    seen.set(id, n);
    if (n > 1) id = `${id}-${n}`;
    entries.push({ ...e, id });
  }

  return entries;
}

const VOCAB = new Set([
  "loading",
  "empty",
  "one",
  "many",
  "huge",
  "streaming",
  "failed",
  "refused",
  "offline",
  "reconnecting",
  "held",
  "pending",
  "status",
  "role",
  "variant",
  "first-run",
  "older-server",
  "toast",
  "banner",
  "dialog",
  "sheet",
  "menu",
  "popover",
  "badge",
  "notice",
  "disabled",
]);
function normalize(state: string): string {
  const head = state.split(":")[0] ?? "";
  if (VOCAB.has(head)) return state;
  if (head === "card") {
    const rest = state.slice(5);
    if (/:(failed|tap-failed|notice:error)$/.test(rest) || rest.endsWith(":failed"))
      return `failed:card:${rest}`;
    if (
      /:(sending|tap-pending|editing:saving|post:scheduling|post:undoing|executing|uploading|adding|awaiting_approval)$/.test(
        rest,
      )
    )
      return `pending:card:${rest}`;
    if (/:shown$/.test(rest)) return `one:card:${rest}`;
    return `status:card:${rest}`;
  }
  const map: Record<string, (rest: string) => string | undefined> = {
    gone: (r) => (r === "left" || r === "not-found" ? `refused:chat-${r}` : `refused:chat-${r}`),
    "no-host": () => "refused:no-host",
    unpaired: () => "refused:unpaired",
    unauthorized: () => "refused:unauthorized",
    "no-identity": () => "refused:no-identity",
    stale: (r) => (r.startsWith("offline") ? `offline:${r}` : `reconnecting:${r}`),
    "stream-failed-over-cache": () => "failed:stream-over-cache",
    intro: (r) => `first-run:${r}`,
    "composer-notice": () => "refused:composer-notice",
    image: (r) =>
      ({ loading: "loading:image", failed: "failed:image", many: "many:images", one: "one:image" })[
        r
      ] ?? `variant:image:${r}`,
    file: (r) => (r === "huge-name" ? "huge:file-name" : `one:file:${r}`),
    composer: (r) =>
      ({
        uploading: "pending:upload",
        "upload-failed": "failed:upload",
        "photos-shrinking": "pending:photos-shrinking",
      })[r] ?? `variant:composer:${r}`,
    dot: (r) =>
      ({
        connected: "one:connected",
        connecting: "reconnecting:first-connect",
        reconnecting: "reconnecting",
        error: "offline:connection-error",
      })[r],
    "browser-offline": () => "offline:browser",
    "kin-settings": (r) => (r === "offline" ? "offline:kin-settings" : "reconnecting:kin-settings"),
    "kin-chat-list": (r) =>
      r === "error"
        ? "failed:chat-list"
        : r === "offline"
          ? "offline:chat-list"
          : `refused:chat-list-${r}`,
    "load-failed": (r) => (r === "gone-info" ? "failed:gone" : "failed:retry"),
    gate: (r) =>
      ({
        refused: "refused:gate",
        offline: "offline:gate",
        failed: "failed:gate",
        loading: "loading:gate",
      })[r],
    update: (r) =>
      ({
        checking: "pending:update-check",
        downloading: "pending:update-download",
        error: "failed:update",
      })[r] ?? `status:update:${r}`,
    "huge-body": () => "huge:message-body",
    "rtl-body": () => "variant:rtl-message-body",
    reactions: (r) => (r === "none-allowed" ? "refused:reactions" : "variant:reactions"),
    system: (r) => (r === "retry" ? "failed:reply-with-retry" : `variant:system:${r}`),
    withdrawn: (r) => (r ? `role:withdrawn-${r}` : "status:withdrawn"),
    deleted: () => "status:deleted",
    suggested: () => "status:suggested",
    dismissed: () => "status:dismissed",
    "progress-update": () => "streaming:progress-update",
    fold: (r) => `streaming:fold-${r}`,
    "ask-ref": (r) => `status:ask-${r}`,
    page: (r) =>
      r.startsWith("unreachable")
        ? `offline:${r}`
        : r === "stopped"
          ? "failed:stopped"
          : `variant:page-${r}`,
    join: (r) => `variant:join-${r}`,
    notification: (r) => `notice:${r}`,
  };
  const rest = state.slice(head.length + 1);
  const f = map[head];
  return (f && f(rest)) || `variant:${state}`;
}
