// @effect-diagnostics nodeBuiltinImport:off -- deterministic Glean chunk hashing uses node:crypto SHA-256 directly.
import * as NodeCrypto from "node:crypto";

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as BlobStore from "./BlobStore.ts";

export const MEMORY_SLOT_CHARS = 2_400;
export const USER_SLOT_CHARS = 1_500;

const PRIVATE_SCOPE_PREFIX = "private:";
const JOURNAL_PATH_PATTERN = /^journal\/(\d{4})-(\d{2})-(\d{2})\.md$/;
const ATX_HEADING_PATTERN = /^(#{1,6})\s+(.+?)\s*#*$/;
const FENCE_OPEN_PATTERN = /^(`{3,}|~{3,})/;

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
    reason: Schema.Literals(["empty_pattern"]),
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
    readonly buildCachedPrefix: (entries: ReadonlyArray<CachedPrefixEntry>) => string;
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
>()("t3/kin/storage/ScopedMarkdownMemory") {}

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
    /\p{Cc}/u.test(scopeId)
  ) {
    return Effect.fail(new MarkdownInvalidSlotError({ scopeId, path, reason: "invalid_scope" }));
  }

  if (path === "MEMORY.md" || path === "RULES.md") {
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

  return Effect.fail(new MarkdownInvalidSlotError({ scopeId, path, reason: "unsupported_slot" }));
};

const slotCharLimit = (path: string): number | null => {
  if (path === "MEMORY.md") return MEMORY_SLOT_CHARS;
  if (path === "USER.md") return USER_SLOT_CHARS;
  return null;
};

const hashChunk = (scopeId: string, path: string, heading: string, text: string): string =>
  NodeCrypto.createHash("sha256").update(`${scopeId}\0${path}\0${heading}\0${text}`).digest("hex");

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
    const trimmed = line.trimStart();
    if (activeFenceChar !== null) {
      currentLines.push(line);
      if (
        trimmed.startsWith(activeFenceChar.repeat(activeFenceLength)) &&
        trimmed.slice(activeFenceLength).replaceAll(activeFenceChar, "").trim().length === 0
      ) {
        activeFenceChar = null;
        activeFenceLength = 0;
      }
      continue;
    }

    const fenceMatch = FENCE_OPEN_PATTERN.exec(trimmed);
    if (fenceMatch !== null) {
      const marker = fenceMatch[1]!;
      activeFenceChar = marker[0]!;
      activeFenceLength = marker.length;
      currentLines.push(line);
      continue;
    }

    const headingMatch = ATX_HEADING_PATTERN.exec(line);
    if (headingMatch !== null) {
      flush();
      currentHeading = headingMatch[2]!.trim();
      currentLines = [line];
      continue;
    }

    currentLines.push(line);
  }

  flush();
  return chunks;
};

const compareCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export const buildCachedPrefix = (entries: ReadonlyArray<CachedPrefixEntry>): string => {
  const pinned = entries
    .filter((entry) => Object.hasOwn(PINNED_SLOT_ORDER, entry.path))
    .map((entry) => ({
      scopeId: entry.scopeId,
      path: entry.path,
      slotRank: PINNED_SLOT_ORDER[entry.path]!,
      content: entry.content.replace(/\r\n/g, "\n").trim(),
    }))
    .filter((entry) => entry.content.length > 0)
    .toSorted((a, b) => a.slotRank - b.slotRank || compareCodeUnits(a.scopeId, b.scopeId));

  return pinned
    .map((entry) => `<!-- scope: ${entry.scopeId} | slot: ${entry.path} -->\n${entry.content}`)
    .join("\n\n");
};

const applyRedaction = (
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
    const parts = content.split(redactPattern);
    return Effect.succeed({
      nextContent: parts.join(""),
      erasedCount: parts.length - 1,
    });
  }

  const flags = redactPattern.flags.includes("g") ? redactPattern.flags : `${redactPattern.flags}g`;
  const globalPattern = new RegExp(redactPattern.source, flags);
  let erasedCount = 0;
  const nextContent = content.replace(globalPattern, (match) => {
    if (match.length > 0) {
      erasedCount += 1;
    }
    return "";
  });
  return Effect.succeed({ nextContent, erasedCount });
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
    if (limitChars !== null && input.content.length > limitChars) {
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
