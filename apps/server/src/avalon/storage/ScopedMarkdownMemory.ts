// oxlint-disable effecttsgo/node-builtin-import -- deterministic Glean chunk hashing uses node:crypto SHA-256 directly.
import * as NodeCrypto from "node:crypto";

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as BlobStore from "./BlobStore.ts";

// Caps count UTF-16 code units (`string.length`); astral characters such as emoji count as 2.
export const MEMORY_SLOT_CHARS = 2_400;
export const USER_SLOT_CHARS = 1_500;
export const LARGE_SLOT_CHARS = 256 * 1024;

const PRIVATE_SCOPE_PREFIX = "private:";
const JOURNAL_PATH_PATTERN = /^journal\/(\d{4})[-/](\d{2})-(\d{2})\.md$/;
const FENCE_OPEN_PATTERN = /^(`{3,}|~{3,})/;

export const MEMORY_ITEM_FOLDERS = [
  "objectives",
  "commitments",
  "deferrals",
  "decisions",
  "people",
  "claims",
  "relationships",
] as const;

// Lowercased: macOS and Windows resolve `agents.md` to `AGENTS.md`.
const AGENT_CONFIG_NAMES = new Set([
  "agents.md",
  "agents.override.md",
  "agent.md",
  "claude.md",
  "claude.local.md",
  "gemini.md",
  "skill.md",
]);
// ASCII only: Windows splits on `\` and resolves `:` streams, and APFS opens `AGENTſ.md` as `AGENTS.md`.
const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
// Windows opens these as devices whatever the extension, so a write to `people/CON.md` never lands.
const WINDOWS_DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;

export const isMemoryItemPath = (path: string): boolean =>
  path.endsWith(".md") && MEMORY_ITEM_FOLDERS.some((folder) => path.startsWith(`${folder}/`));

const hasSafeSegments = (path: string): boolean => {
  const segments = path.split("/");
  if (!segments.every((segment) => SAFE_SEGMENT.test(segment) && !WINDOWS_DEVICE.test(segment)))
    return false;
  return !AGENT_CONFIG_NAMES.has(segments.at(-1)!.toLowerCase());
};

/** Whether `path` is a valid Avalon memory document path (rules, index, item, or journal). */
export const isAllowedMemoryPath = (path: string): boolean => {
  if (!hasSafeSegments(path)) return false;
  if (path === "rules.md" || path === "INDEX.md") return true;
  if (isMemoryItemPath(path)) return true;
  const journalMatch = JOURNAL_PATH_PATTERN.exec(path);
  if (journalMatch !== null) {
    return isValidCalendarDate(
      Number(journalMatch[1]),
      Number(journalMatch[2]),
      Number(journalMatch[3]),
    );
  }
  return false;
};

const PINNED_SLOT_ORDER: Readonly<Record<string, number>> = {
  "RULES.md": 0,
  "MEMORY.md": 1,
  "USER.md": 2,
};

export class MarkdownInvalidSlotError extends Schema.TaggedError<MarkdownInvalidSlotError>()(
  "MarkdownInvalidSlotError",
  {
    scopeId: Schema.String,
    path: Schema.String,
    reason: Schema.Literals([
      "invalid_scope",
      "unsupported_slot",
      "user_slot_requires_private_scope",
      "invalid_journal_date",
    ]),
  },
) {
  override get message(): string {
    return `Invalid scoped markdown slot '${this.path}' for scope '${this.scopeId}' (${this.reason}).`;
  }
}

export class MarkdownSlotCapExceededError extends Schema.TaggedError<MarkdownSlotCapExceededError>()(
  "MarkdownSlotCapExceededError",
  {
    scopeId: Schema.String,
    path: Schema.String,
    actualChars: Schema.Number,
    limitChars: Schema.Number,
  },
) {
  override get message(): string {
    return `Markdown slot '${this.path}' in scope '${this.scopeId}' exceeds cap: ${this.actualChars} chars (limit ${this.limitChars}).`;
  }
}

export class MarkdownInvalidRedactionError extends Schema.TaggedError<MarkdownInvalidRedactionError>()(
  "MarkdownInvalidRedactionError",
  {
    reason: Schema.Literals(["empty_pattern", "sticky_flag"]),
  },
) {
  override get message(): string {
    return `Invalid redaction pattern (${this.reason}).`;
  }
}

export interface MarkdownSectionChunk {
  readonly scopeId: string;
  readonly path: string;
  readonly heading: string;
  readonly text: string;
  readonly chunkHash: string;
}

export interface PutMarkdownResult {
  readonly sha256: string;
  readonly bytes: number;
  readonly created: boolean;
  readonly chunks: ReadonlyArray<MarkdownSectionChunk>;
}

export interface CachedPrefixEntry {
  readonly scopeId: string;
  readonly path: string;
  readonly content: string;
}

export interface EraseMarkdownResult {
  readonly previousSha256: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly created: boolean;
  readonly erasedCount: number;
  readonly chunks: ReadonlyArray<MarkdownSectionChunk>;
}

export class ScopedMarkdownMemory extends Context.Service<
  ScopedMarkdownMemory,
  {
    readonly putMarkdown: (input: {
      readonly scopeId: string;
      readonly path: string;
      readonly content: string;
    }) => Effect.Effect<
      PutMarkdownResult,
      | MarkdownInvalidSlotError
      | MarkdownSlotCapExceededError
      | BlobStore.BlobCorruptError
      | BlobStore.BlobStorageError
    >;
    readonly buildCachedPrefix: (
      entries: ReadonlyArray<CachedPrefixEntry>,
    ) => Effect.Effect<string, MarkdownInvalidSlotError>;
    readonly eraseText: (input: {
      readonly scopeId: string;
      readonly path: string;
      readonly currentSha256: string;
      readonly redactPattern: string | RegExp;
    }) => Effect.Effect<
      EraseMarkdownResult,
      | MarkdownInvalidSlotError
      | MarkdownSlotCapExceededError
      | MarkdownInvalidRedactionError
      | BlobStore.BlobStoreError
    >;
  }
>()("t3/avalon/storage/ScopedMarkdownMemory") {}

const isLeapYear = (year: number): boolean =>
  (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

const daysInMonth = (year: number, month: number): number => {
  switch (month) {
    case 2:
      return isLeapYear(year) ? 29 : 28;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    default:
      return 31;
  }
};

const isValidCalendarDate = (year: number, month: number, day: number): boolean =>
  month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);

const validateScopeAndSlot = (
  scopeId: string,
  path: string,
): Effect.Effect<void, MarkdownInvalidSlotError> => {
  if (
    scopeId.length === 0 ||
    scopeId.trim() !== scopeId ||
    scopeId.includes("\0") ||
    /\p{Cc}/u.test(scopeId) ||
    scopeId.includes("<!--") ||
    scopeId.includes("-->")
  ) {
    return Effect.fail(new MarkdownInvalidSlotError({ scopeId, path, reason: "invalid_scope" }));
  }

  if (path === "MEMORY.md" || path === "RULES.md" || path === "rules.md" || path === "INDEX.md") {
    return Effect.void;
  }

  if (path === "USER.md") {
    if (
      !scopeId.startsWith(PRIVATE_SCOPE_PREFIX) ||
      scopeId.length <= PRIVATE_SCOPE_PREFIX.length
    ) {
      return Effect.fail(
        new MarkdownInvalidSlotError({
          scopeId,
          path,
          reason: "user_slot_requires_private_scope",
        }),
      );
    }
    return Effect.void;
  }

  const journalMatch = JOURNAL_PATH_PATTERN.exec(path);
  if (journalMatch !== null) {
    const year = Number(journalMatch[1]);
    const month = Number(journalMatch[2]);
    const day = Number(journalMatch[3]);
    if (!isValidCalendarDate(year, month, day)) {
      return Effect.fail(
        new MarkdownInvalidSlotError({ scopeId, path, reason: "invalid_journal_date" }),
      );
    }
    return Effect.void;
  }

  if (isMemoryItemPath(path) && hasSafeSegments(path)) {
    return Effect.void;
  }

  return Effect.fail(new MarkdownInvalidSlotError({ scopeId, path, reason: "unsupported_slot" }));
};

const slotCharLimit = (path: string): number => {
  if (path === "MEMORY.md") return MEMORY_SLOT_CHARS;
  if (path === "USER.md") return USER_SLOT_CHARS;
  return LARGE_SLOT_CHARS;
};

const hashChunk = (scopeId: string, path: string, heading: string, text: string): string =>
  NodeCrypto.createHash("sha256").update(`${scopeId}\0${path}\0${heading}\0${text}`).digest("hex");

const countLeadingSpaces = (line: string): number => {
  let i = 0;
  while (i < line.length && line[i] === " ") {
    i += 1;
  }
  return i;
};

// Linear-time CommonMark ATX heading parser (0-3 leading spaces, 1-6 `#`, space/tab, optional closing `#` preceded by space/tab).
const parseAtxHeading = (line: string): string | null => {
  const indent = countLeadingSpaces(line);
  if (indent > 3) return null;

  let i = indent;
  while (i < line.length && line[i] === "#") {
    i += 1;
  }
  const hashCount = i - indent;
  if (hashCount === 0 || hashCount > 6) return null;
  if (i >= line.length || (line[i] !== " " && line[i] !== "\t")) return null;

  let start = i;
  while (start < line.length && (line[start] === " " || line[start] === "\t")) {
    start += 1;
  }

  let end = line.length;
  while (end > start && (line[end - 1] === " " || line[end - 1] === "\t")) {
    end -= 1;
  }

  if (end > start && line[end - 1] === "#") {
    let hashStart = end;
    while (hashStart > start && line[hashStart - 1] === "#") {
      hashStart -= 1;
    }
    if (hashStart === start) {
      end = start;
    } else if (line[hashStart - 1] === " " || line[hashStart - 1] === "\t") {
      end = hashStart;
      while (end > start && (line[end - 1] === " " || line[end - 1] === "\t")) {
        end -= 1;
      }
    }
  }

  if (end <= start) return null;
  return line.slice(start, end);
};

export const extractMarkdownChunks = (
  scopeId: string,
  path: string,
  content: string,
): ReadonlyArray<MarkdownSectionChunk> => {
  const normalized = content.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const chunks: Array<MarkdownSectionChunk> = [];

  let currentHeading = "";
  let currentLines: Array<string> = [];
  let activeFenceChar: string | null = null;
  let activeFenceLength = 0;

  const flush = () => {
    const text = currentLines.join("\n").trim();
    if (text.length === 0) return;
    chunks.push({
      scopeId,
      path,
      heading: currentHeading,
      text,
      chunkHash: hashChunk(scopeId, path, currentHeading, text),
    });
  };

  for (const line of lines) {
    const indent = countLeadingSpaces(line);
    const afterIndent = line.slice(indent);
    if (activeFenceChar !== null) {
      currentLines.push(line);
      if (
        indent <= 3 &&
        afterIndent.startsWith(activeFenceChar.repeat(activeFenceLength)) &&
        afterIndent.slice(activeFenceLength).replaceAll(activeFenceChar, "").trim().length === 0
      ) {
        activeFenceChar = null;
        activeFenceLength = 0;
      }
      continue;
    }

    if (indent <= 3) {
      const fenceMatch = FENCE_OPEN_PATTERN.exec(afterIndent);
      if (fenceMatch !== null) {
        const marker = fenceMatch[1]!;
        activeFenceChar = marker[0]!;
        activeFenceLength = marker.length;
        currentLines.push(line);
        continue;
      }
    }

    const heading = parseAtxHeading(line);
    if (heading !== null) {
      flush();
      currentHeading = heading;
      currentLines = [line];
      continue;
    }

    currentLines.push(line);
  }

  flush();
  return chunks;
};

const compareCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const neutralizeBoundaryMarkers = (content: string): string =>
  content.replaceAll("<!--", "&lt;!--").replaceAll("-->", "--&gt;");

export const buildCachedPrefix = Effect.fn("ScopedMarkdownMemory.buildCachedPrefix")(function* (
  entries: ReadonlyArray<CachedPrefixEntry>,
) {
  const pinned: Array<{
    readonly scopeId: string;
    readonly path: string;
    readonly slotRank: number;
    readonly content: string;
  }> = [];

  for (const entry of entries) {
    yield* validateScopeAndSlot(entry.scopeId, entry.path);
    if (!Object.hasOwn(PINNED_SLOT_ORDER, entry.path)) continue;
    const normalized = entry.content.replace(/\r\n/g, "\n").trim();
    if (normalized.length === 0) continue;
    pinned.push({
      scopeId: entry.scopeId,
      path: entry.path,
      slotRank: PINNED_SLOT_ORDER[entry.path]!,
      content: neutralizeBoundaryMarkers(normalized),
    });
  }

  pinned.sort((a, b) => a.slotRank - b.slotRank || compareCodeUnits(a.scopeId, b.scopeId));

  return pinned
    .map((entry) => `<!-- scope: ${entry.scopeId} | slot: ${entry.path} -->\n${entry.content}`)
    .join("\n\n");
});

// String patterns match literally (not as regexes). Both string and RegExp patterns iterate to a
// fixpoint so nested occurrences like "sesecretcret" cannot re-form the secret after one pass.
export const applyRedaction = (
  content: string,
  redactPattern: string | RegExp,
): Effect.Effect<
  { readonly nextContent: string; readonly erasedCount: number },
  MarkdownInvalidRedactionError
> => {
  if (typeof redactPattern === "string") {
    if (redactPattern.length === 0) {
      return Effect.fail(new MarkdownInvalidRedactionError({ reason: "empty_pattern" }));
    }
    let current = content;
    let erasedCount = 0;
    const maxPasses = current.length;
    for (let pass = 0; pass <= maxPasses; pass += 1) {
      const parts = current.split(redactPattern);
      if (parts.length === 1) break;
      erasedCount += parts.length - 1;
      current = parts.join("");
    }
    return Effect.succeed({ nextContent: current, erasedCount });
  }

  if (redactPattern.sticky) {
    return Effect.fail(new MarkdownInvalidRedactionError({ reason: "sticky_flag" }));
  }

  const flags = redactPattern.flags.includes("g") ? redactPattern.flags : `${redactPattern.flags}g`;
  const globalPattern = new RegExp(redactPattern.source, flags);
  let current = content;
  let erasedCount = 0;
  const maxPasses = current.length;
  for (let pass = 0; pass <= maxPasses; pass += 1) {
    globalPattern.lastIndex = 0;
    let passCount = 0;
    const next = current.replace(globalPattern, (match) => {
      if (match.length > 0) {
        passCount += 1;
      }
      return "";
    });
    if (passCount === 0 || next === current) break;
    erasedCount += passCount;
    current = next;
  }
  return Effect.succeed({ nextContent: current, erasedCount });
};

const make = Effect.gen(function* () {
  const blobStore = yield* BlobStore.BlobStore;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder("utf-8");

  const putMarkdown = Effect.fn("ScopedMarkdownMemory.putMarkdown")(function* (input: {
    readonly scopeId: string;
    readonly path: string;
    readonly content: string;
  }) {
    yield* validateScopeAndSlot(input.scopeId, input.path);

    const limitChars = slotCharLimit(input.path);
    if (input.content.length > limitChars) {
      return yield* new MarkdownSlotCapExceededError({
        scopeId: input.scopeId,
        path: input.path,
        actualChars: input.content.length,
        limitChars,
      });
    }

    const encoded = encoder.encode(input.content);
    const stored = yield* blobStore.put(encoded);
    const chunks = extractMarkdownChunks(input.scopeId, input.path, input.content);

    return {
      sha256: stored.sha256,
      bytes: stored.bytes,
      created: stored.created,
      chunks,
    };
  });

  const eraseText = Effect.fn("ScopedMarkdownMemory.eraseText")(function* (input: {
    readonly scopeId: string;
    readonly path: string;
    readonly currentSha256: string;
    readonly redactPattern: string | RegExp;
  }) {
    yield* validateScopeAndSlot(input.scopeId, input.path);

    const rawBytes = yield* blobStore.get(input.currentSha256, { verify: true });
    const currentText = decoder.decode(rawBytes);
    const { nextContent, erasedCount } = yield* applyRedaction(currentText, input.redactPattern);
    const stored = yield* putMarkdown({
      scopeId: input.scopeId,
      path: input.path,
      content: nextContent,
    });

    return {
      previousSha256: input.currentSha256,
      sha256: stored.sha256,
      bytes: stored.bytes,
      created: stored.created,
      erasedCount,
      chunks: stored.chunks,
    };
  });

  return ScopedMarkdownMemory.of({
    putMarkdown,
    buildCachedPrefix,
    eraseText,
  });
});

export const layer = Layer.effect(ScopedMarkdownMemory, make);
