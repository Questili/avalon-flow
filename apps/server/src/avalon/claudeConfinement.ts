import type { HookCallbackMatcher } from "@anthropic-ai/claude-agent-sdk";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { AVALON_ATTACHMENT_ID_PREFIX } from "../attachmentStore.ts";
import type * as ClaudeAdapter from "../orchestration-v2/Adapters/ClaudeAdapterSupport.ts";
import { resolveClaudeHomePath } from "../provider/Drivers/ClaudeHome.ts";

/** What an Avalon session's built-in tools may touch. `root` is a real path; without one, nothing. */
export interface FileScope {
  readonly root: string | undefined;
  readonly tools: ReadonlyArray<string>;
  /** Real attachments directory: `Read` may open an Avalon chat attachment directly inside it. */
  readonly attachments?: string;
  /** `false` refuses every MCP tool too, for a session that must have none. */
  readonly mcp?: boolean;
}

const pathLimit = 4096;
/** Entries a Grep or Glob tree may hold; a bigger one is refused, not searched unchecked. */
const treeLimit = 1_000_000;
const walkConcurrency = 64;
const unsafeCharacters = /[\u0000-\u001f\u007f\\]/;
// Attachment ids end in a random UUID or a content hash, so only a turn that was handed one names it.
const attachmentName = new RegExp(
  `^${AVALON_ATTACHMENT_ID_PREFIX}[A-Za-z0-9_-]+(?:\\.[A-Za-z0-9]{1,10}){0,2}$`,
);

const textField = (input: unknown, key: string): string | undefined | null => {
  if (typeof input !== "object" || input === null || !(key in input)) return undefined;
  const value = (input as Record<string, unknown>)[key];
  return typeof value === "string" ? value : null;
};

/** The paths and globs a call names, or `undefined` for a tool whose input this doesn't know. */
const callTargets = (tool: string, input: unknown) => {
  if (tool === "Read" || tool === "Edit" || tool === "Write") {
    const file = textField(input, "file_path");
    return typeof file === "string" ? { paths: [file], globs: [] } : undefined;
  }
  if (tool === "Glob" || tool === "Grep") {
    const searched = textField(input, "path");
    const glob = textField(input, tool === "Glob" ? "pattern" : "glob");
    if (searched === null || glob === null || (tool === "Glob" && glob === undefined))
      return undefined;
    return { paths: [searched ?? "."], globs: glob === undefined ? [] : [glob] };
  }
  return undefined;
};

/**
 * Client-side git hooks, from githooks(5). A relative `core.hooksPath` resolves inside a checkout,
 * so an edited tracked hook there runs the next time this server's git touches it.
 */
const gitHooks = new Set([
  "applypatch-msg",
  "pre-applypatch",
  "post-applypatch",
  "pre-commit",
  "pre-merge-commit",
  "prepare-commit-msg",
  "commit-msg",
  "post-commit",
  "pre-rebase",
  "post-checkout",
  "post-merge",
  "pre-push",
  "reference-transaction",
  "pre-auto-gc",
  "post-rewrite",
  "sendemail-validate",
  "fsmonitor-watchman",
  "p4-changelist",
  "p4-prepare-changelist",
  "p4-post-changelist",
  "p4-pre-submit",
  "post-index-change",
]);

const safeText = (text: string) =>
  text.length <= pathLimit && !unsafeCharacters.test(text) && !text.includes("://");

const maxBraceExpansions = 256;
const maxBraceDepth = 16;
const extglobSyntax = /[@+*?!]\(/;
const gitSegment = ".git";

const findClosingBracket = (pattern: string, open: number): number => {
  let i = open + 1;
  if (i < pattern.length && (pattern[i] === "!" || pattern[i] === "^")) i++;
  if (i < pattern.length && pattern[i] === "]") i++;
  while (i < pattern.length) {
    if (pattern[i] === "]") return i;
    if (
      pattern[i] === "[" &&
      i + 1 < pattern.length &&
      (pattern[i + 1] === ":" || pattern[i + 1] === "=" || pattern[i + 1] === ".")
    ) {
      const close = pattern.indexOf(`${pattern[i + 1]}]`, i + 2);
      if (close !== -1) {
        i = close + 2;
        continue;
      }
    }
    i++;
  }
  return -1;
};

const expandBraces = (glob: string, depth = 0): Array<string> | undefined => {
  if (depth > maxBraceDepth) return undefined;
  let open = -1;
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === "[") {
      const closeBracket = findClosingBracket(glob, i);
      if (closeBracket === -1) return undefined;
      i = closeBracket;
    } else if (ch === "}") {
      return undefined;
    } else if (ch === "{") {
      open = i;
      break;
    }
  }
  if (open === -1) return [glob];

  const alternatives: Array<string> = [];
  let braceDepth = 0;
  let partStart = open + 1;
  let close = -1;
  for (let i = open; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === "[") {
      const closeBracket = findClosingBracket(glob, i);
      if (closeBracket === -1) return undefined;
      i = closeBracket;
    } else if (ch === "{") {
      braceDepth++;
    } else if (ch === "}") {
      braceDepth--;
      if (braceDepth === 0) {
        alternatives.push(glob.slice(partStart, i));
        close = i;
        break;
      }
    } else if (ch === "," && braceDepth === 1) {
      alternatives.push(glob.slice(partStart, i));
      partStart = i + 1;
    }
  }
  if (close === -1) return undefined;

  const prefix = glob.slice(0, open);
  const suffixes = expandBraces(glob.slice(close + 1), depth + 1);
  if (suffixes === undefined) return undefined;

  const results: Array<string> = [];
  for (const alternative of alternatives) {
    const expandedAlternatives = expandBraces(alternative, depth + 1);
    if (expandedAlternatives === undefined) return undefined;
    for (const part of expandedAlternatives) {
      for (const suffix of suffixes) {
        results.push(`${prefix}${part}${suffix}`);
        if (results.length > maxBraceExpansions) return undefined;
      }
    }
  }
  return results;
};

const matchCharClass = (body: string, ch: string): boolean => {
  let negated = false;
  let i = 0;
  if (body[0] === "!" || body[0] === "^") {
    negated = true;
    i = 1;
  }
  let matched = false;
  const code = ch.charCodeAt(0);
  while (i < body.length) {
    if (
      body[i] === "[" &&
      i + 1 < body.length &&
      (body[i + 1] === ":" || body[i + 1] === "=" || body[i + 1] === ".")
    ) {
      const close = body.indexOf(`${body[i + 1]}]`, i + 2);
      if (close !== -1) return true;
    }
    const start = body[i]!;
    if (i + 2 < body.length && body[i + 1] === "-") {
      const end = body[i + 2]!;
      const lo = start.charCodeAt(0);
      const hi = end.charCodeAt(0);
      if (code >= Math.min(lo, hi) && code <= Math.max(lo, hi)) matched = true;
      i += 3;
    } else {
      if (ch === start) matched = true;
      i++;
    }
  }
  return negated ? !matched : matched;
};

const matchesGitSegment = (segment: string): boolean => {
  if (segment === "*" || segment === "**") return false;
  let dp = [true, false, false, false, false];
  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i]!;
    if (ch === "*") {
      for (let j = 1; j <= gitSegment.length; j++) {
        if (dp[j - 1]) dp[j] = true;
      }
      continue;
    }
    let pred: (target: string) => boolean;
    if (ch === "?") {
      pred = () => true;
    } else if (ch === "[") {
      const close = findClosingBracket(segment, i);
      if (close === -1) return true;
      const body = segment.slice(i + 1, close);
      pred = (target) =>
        matchCharClass(body, target.toLowerCase()) || matchCharClass(body, target.toUpperCase());
      i = close;
    } else {
      const lower = ch.toLowerCase();
      pred = (target) => target === lower;
    }
    const next = [false, false, false, false, false];
    for (let j = 0; j < gitSegment.length; j++) {
      if (dp[j] && pred(gitSegment[j]!)) next[j + 1] = true;
    }
    dp = next;
  }
  return dp[gitSegment.length]!;
};

/** A glob stays relative to the searched directory: no root, home, parent or `.git` part. */
const safeGlob = (glob: string) => {
  if (!safeText(glob) || glob.includes("~") || glob.includes("..") || extglobSyntax.test(glob))
    return false;
  const expanded = expandBraces(glob);
  if (expanded === undefined) return false;
  return expanded.every((pattern) => {
    const normalized = pattern.replace(/^!+/, "");
    return !/^\s*\//.test(normalized) && !normalized.split("/").some(matchesGitSegment);
  });
};

/**
 * Decides one tool call. MCP tools pass unless the scope refuses them; built-in tools reach only
 * the scope's real paths.
 */
export const permits = Effect.fn("AvalonClaudeConfinement.permits")(function* (
  scope: FileScope,
  tool: string,
  input: unknown,
) {
  if (tool.startsWith("mcp__")) return scope.mcp !== false;
  // Loads deferred MCP schemas; it reads no file.
  if (tool === "ToolSearch") return scope.mcp !== false;
  const root = scope.root;
  if (root === undefined || !scope.tools.includes(tool)) return false;
  const targets = callTargets(tool, input);
  if (targets === undefined || !targets.globs.every(safeGlob)) return false;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const inside = (parent: string, child: string) => {
    const relative = path.relative(parent, child);
    return (
      !path.isAbsolute(relative) &&
      relative.split(path.sep)[0] !== ".." &&
      !relative.split(path.sep).some((part) => part.toLowerCase() === ".git")
    );
  };
  // A missing tail is fine (Write makes it); a link that exists but resolves nowhere is not.
  const realTarget = Effect.fnUntraced(function* (target: string) {
    const tail: Array<string> = [];
    let current = target;
    while (true) {
      const real = yield* fs.realPath(current).pipe(Effect.orElseSucceed(() => undefined));
      if (real !== undefined) return path.join(real, ...tail.toReversed());
      const present = yield* fs.lstat(current).pipe(
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      );
      const parent = path.dirname(current);
      if (present || parent === current) return undefined;
      tail.push(path.basename(current));
      current = parent;
    }
  });
  // Grep and Glob walk the whole tree they are given, so every link in it must stay in the root;
  // read on each call, since a setup script can add links after the session starts.
  const treeInside = Effect.fnUntraced(function* (top: string) {
    let frontier = [top];
    let seen = 0;
    while (frontier.length > 0) {
      const listed = yield* Effect.forEach(
        frontier,
        (directory) =>
          fs.readDirectoryEntries(directory).pipe(
            Effect.map((entries) => entries.map((entry) => ({ entry, directory }))),
            Effect.orElseSucceed(() => undefined),
          ),
        { concurrency: walkConcurrency },
      );
      if (listed.some((entries) => entries === undefined)) return false;
      const entries = listed.flatMap((each) => each ?? []);
      seen += entries.length;
      if (seen > treeLimit) return false;
      const links = entries.flatMap(({ entry, directory }) =>
        entry.type === "SymbolicLink" ? [path.join(directory, entry.name)] : [],
      );
      const resolved = yield* Effect.forEach(
        links,
        (link) => fs.realPath(link).pipe(Effect.orElseSucceed(() => undefined)),
        { concurrency: walkConcurrency },
      );
      if (resolved.some((real) => real === undefined || !inside(root, real))) return false;
      frontier = entries.flatMap(({ entry, directory }) =>
        entry.type === "Directory" ? [path.join(directory, entry.name)] : [],
      );
    }
    return true;
  });
  for (const raw of targets.paths) {
    if (!safeText(raw) || raw.startsWith("~") || /^file:/i.test(raw)) return false;
    if (raw.split("/").includes("..")) return false;
    if (tool !== "Read" && gitHooks.has(path.basename(raw).toLowerCase())) return false;
    const lexical = path.resolve(root, raw);
    const real = yield* realTarget(lexical);
    if (real === undefined) return false;
    if (inside(root, lexical) && inside(root, real)) {
      if (tool !== "Grep" && tool !== "Glob") continue;
      const info = yield* fs.stat(real).pipe(Effect.orElseSucceed(() => undefined));
      if (info?.type !== "Directory" || (yield* treeInside(real))) continue;
      return false;
    }
    const attachment =
      tool === "Read" &&
      scope.attachments !== undefined &&
      path.dirname(real) === scope.attachments &&
      attachmentName.test(path.basename(real));
    if (!attachment) return false;
  }
  return true;
});

/** Adds the confinement hook after any the session already runs; a deny from any hook wins. */
export const withConfinementHook = (
  hooks: ClaudeAdapter.ClaudeAgentSdkQueryOptions["hooks"],
  matcher: HookCallbackMatcher,
) => ({ ...hooks, PreToolUse: [...(hooks?.PreToolUse ?? []), matcher] });

/** What Claude Code needs to start and reach its model; Avalon's own settings and tokens stay out. */
const keptVariables = new Set([
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "LANG",
  "LANGUAGE",
  "TZ",
  "TERM",
  "TMPDIR",
  "DBUS_SESSION_BUS_ADDRESS",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "ALL_PROXY",
  "http_proxy",
  "https_proxy",
  "no_proxy",
  "all_proxy",
  "NODE_EXTRA_CA_CERTS",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "CLOUD_ML_REGION",
  "GOOGLE_APPLICATION_CREDENTIALS",
  "ENABLE_TOOL_SEARCH",
  "MAX_THINKING_TOKENS",
  "MAX_MCP_OUTPUT_TOKENS",
  "MCP_TIMEOUT",
  "MCP_TOOL_TIMEOUT",
  "API_TIMEOUT_MS",
]);
const keptPrefixList = [
  "ANTHROPIC_",
  "CLAUDE_",
  "LC_",
  "XDG_",
  "AWS_",
  "VERTEX_REGION_",
  "DISABLE_",
];
const keptPrefixes = new RegExp(`^(?:${keptPrefixList.join("|")})`);
/** The same keep list as globs, for a Codex shell's `shell_environment_policy.include_only`. */
export const sessionVariablePatterns = [
  ...keptVariables,
  ...keptPrefixList.map((prefix) => `${prefix}*`),
];

export const sessionEnvironment = (environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv =>
  Object.fromEntries(
    Object.entries(environment).filter(
      ([name, value]) =>
        value !== undefined && (keptVariables.has(name) || keptPrefixes.test(name)),
    ),
  );

// How Claude reaches its model (a gateway, Bedrock, Vertex). Read from the owner's user settings
// only, never an Avalon checkout's project settings.
const authEnv = /^(ANTHROPIC_|CLAUDE_CODE_USE_|CLOUD_ML_REGION$|AWS_|VERTEX_REGION)/;
// Flag settings (`--settings`) outrank `settingSources: []`, so only model-selection keys survive.
export const MODEL_SETTINGS = new Set([
  "alwaysThinkingEnabled",
  "fastMode",
  "ultracode",
  "showThinkingSummaries",
  "autoCompactWindow",
]);

/** `--settings` as a company seat takes it: how Claude picks and reaches its model, nothing else. */
export const modelSettingsOnly = (settings: unknown): Record<string, unknown> => {
  if (typeof settings !== "object" || settings === null) return {};
  const kept = Object.entries(settings).filter(([key]) => MODEL_SETTINGS.has(key));
  const env = (settings as { env?: unknown }).env;
  const auth =
    typeof env === "object" && env !== null
      ? Object.entries(env).filter(([key]) => authEnv.test(key))
      : [];
  return {
    ...Object.fromEntries(kept),
    ...(auth.length === 0 ? {} : { env: Object.fromEntries(auth) }),
  };
};
const AuthFields = Schema.Struct({
  apiKeyHelper: Schema.optional(Schema.String),
  env: Schema.optional(Schema.Record(Schema.String, Schema.String)),
});
const UserAuthSettings = Schema.fromJsonString(AuthFields);
export type AuthSettings = {
  apiKeyHelper?: string;
  env?: Record<string, string>;
};

/**
 * The owner's model credentials from their user settings, for a session that loads no settings
 * file: user settings also carry hooks, plugins and env that an Avalon session must not inherit.
 */
const ownerAuth = Effect.fn("AvalonClaudeConfinement.ownerAuth")(function* (
  env: ClaudeAdapter.ClaudeAgentSdkQueryOptions["env"],
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* resolveClaudeHomePath({ homePath: "" }, env ?? process.env);
  const parsed = yield* fs.readFileString(path.join(home, "settings.json")).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(UserAuthSettings)),
    Effect.orElseSucceed(() => ({}) as AuthSettings),
  );
  const authOnly = Object.entries(parsed.env ?? {}).filter(([key]) => authEnv.test(key));
  return {
    ...(parsed.apiKeyHelper === undefined ? {} : { apiKeyHelper: parsed.apiKeyHelper }),
    ...(authOnly.length === 0 ? {} : { env: Object.fromEntries(authOnly) }),
  } satisfies AuthSettings;
});

/** Built where the query runner is: a runner's `open` can't require the filesystem itself. */
export const makeConfiner = Effect.fn("AvalonClaudeConfinement.makeConfiner")(function* () {
  const context = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const fs = yield* FileSystem.FileSystem;
  const run = Effect.runPromiseWith(context);
  return {
    /** The session cwd's real path; a cwd that doesn't resolve leaves the file tools nothing. */
    root: (cwd: string | undefined) =>
      cwd === undefined
        ? Effect.undefined
        : fs.realPath(cwd).pipe(Effect.orElseSucceed(() => undefined)),
    ownerAuth: (env: ClaudeAdapter.ClaudeAgentSdkQueryOptions["env"]) =>
      ownerAuth(env).pipe(Effect.provide(context)),
    /**
     * A `PreToolUse` hook runs in this process before Claude Code's permission modes, so its deny
     * holds under bypassPermissions too. `block` refuses the call if the hook throws or times out.
     */
    hook: (scope: FileScope): HookCallbackMatcher => ({
      onFailure: "block",
      hooks: [
        async (input) =>
          input.hook_event_name !== "PreToolUse" ||
          (await run(permits(scope, input.tool_name, input.tool_input)))
            ? {}
            : { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny" } },
      ],
    }),
  };
});
