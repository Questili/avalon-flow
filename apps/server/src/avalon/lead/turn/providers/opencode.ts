import type { PermissionRequest, PermissionRuleset, ToolPart } from "@opencode-ai/sdk/v2";
import { OpenCodeRuntimeError } from "@t3tools/provider-opencode/server/OpenCodeRuntime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Scope from "effect/Scope";

import { OpenCodeSessionShaper } from "../../../../../../../packages/provider-opencode/src/server/adapter.ts";
import { launchInFence } from "../../../fence/scope.ts";
import { SESSION_REFUSAL } from "../../Audience.ts";
import { normalizeWebAddress } from "../../OutsideContent.ts";
import { AvalonSessions, type AvalonSessionPlan, OTHER_SERVER_REFUSAL } from "../session.ts";
import { shellOutsideRead } from "../shellOutsideRead.ts";
import { openCodeKeyEnvironment } from "./apiKeys.ts";
import { type AvalonProvider, seatVariable } from "./provider.ts";

const DRIVER = "opencode";
const checked = new Set([
  "bash",
  "read",
  "glob",
  "grep",
  "edit",
  "external_directory",
  "webfetch",
  "websearch",
]);

// Last match wins. No child tasks: OpenCode children inherit denials but not the parent's asks.
const rules = (plan: AvalonSessionPlan): PermissionRuleset => [
  { permission: "*", pattern: "*", action: "deny" },
  { permission: "t3-code_*", pattern: "*", action: "allow" },
  ...(plan.seat === "owner" || plan.seat === "delegated"
    ? Array.from(checked, (permission) => ({ permission, pattern: "*", action: "ask" as const }))
    : []),
];

export const refusal = Effect.fn("AvalonOpenCode.refusal")(
  function* (plan: AvalonSessionPlan, request: PermissionRequest) {
    const { permission, patterns, metadata } = request;
    if (plan.seat !== "owner" && plan.seat !== "delegated") return SESSION_REFUSAL.shared;
    if (!checked.has(permission)) return OTHER_SERVER_REFUSAL;
    if (permission === "websearch") return yield* plan.providerWebSearch;
    if (permission === "webfetch") {
      const [url] = patterns;
      if (
        patterns.length !== 1 ||
        !url ||
        normalizeWebAddress(url) === undefined ||
        (metadata.url !== undefined && metadata.url !== url)
      )
        return SESSION_REFUSAL.none;
      return (yield* plan.providerWebFetch(url, { exactSpelling: true })).refusal;
    }
    const why = yield* plan.refusal;
    if (why !== undefined) return why;
    if (
      plan.fileRead !== undefined &&
      (permission === "read" || permission === "grep" || permission === "glob")
    ) {
      // Search patterns are queries, not the directory or file the provider will inspect.
      const paths = permission === "read" ? patterns : [metadata.path];
      if (paths.length === 0) return SESSION_REFUSAL.none;
      for (const path of paths) {
        if (typeof path !== "string" || !path.trim()) return SESSION_REFUSAL.none;
        const denied = yield* plan.fileRead(path);
        if (denied !== undefined) return denied;
      }
    }
    if (permission === "bash") {
      // OpenCode sends the parsed commands as separate patterns, not an argv array.
      const commands =
        typeof metadata.command === "string" ? [metadata.command, ...patterns] : patterns;
      if (!commands.length) return SESSION_REFUSAL.none;
      for (const command of commands) {
        const read = shellOutsideRead(command);
        if (read) return yield* plan.webRead(read.host);
      }
    }
    return undefined;
  },
  (effect, plan, request) =>
    effect.pipe(
      Effect.tap((why) =>
        why === undefined
          ? Effect.void
          : (plan.recordRefusal?.(request.permission, why) ?? Effect.void),
      ),
    ),
);

const WEB_LINK_TOOLS: ReadonlySet<string> = new Set(["websearch", "webfetch"]);
const IGNORED_META_KEYS: ReadonlySet<string> = new Set(["query", "prompt", "command"]);

const collectMetadataStrings = (
  value: unknown,
  out: Array<string>,
  budget: { remaining: number },
  depth = 0,
): void => {
  if (budget.remaining <= 0 || depth > 8 || value === null || value === undefined) return;
  if (typeof value === "string") {
    if (value !== "") {
      out.push(value);
      budget.remaining -= 1;
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      if (budget.remaining <= 0) return;
      collectMetadataStrings(item, out, budget, depth + 1);
    }
    return;
  }
  if (Predicate.isObject(value)) {
    for (const [key, item] of Object.entries(value)) {
      if (budget.remaining <= 0) return;
      if (IGNORED_META_KEYS.has(key)) continue;
      collectMetadataStrings(item, out, budget, depth + 1);
    }
  }
};

export interface OpenCodeWebLinkTracker {
  readonly approve: (request: PermissionRequest) => void;
  readonly observe: (plan: AvalonSessionPlan, part: ToolPart) => Effect.Effect<void>;
}

/** Tracks approved `websearch` / `webfetch` calls and records links from their outputs. */
export const makeOpenCodeWebLinkTracker = (): OpenCodeWebLinkTracker => {
  const approvedCallIds = new Set<string>();
  const recordedCallIds = new Set<string>();
  let approvedUnidentified = 0;
  return {
    approve: (request) => {
      if (!WEB_LINK_TOOLS.has(request.permission)) return;
      const callId = request.tool?.callID;
      if (typeof callId === "string" && callId !== "") approvedCallIds.add(callId);
      else approvedUnidentified += 1;
    },
    observe: Effect.fn("AvalonOpenCode.observeWebLinks")(function* (plan, part) {
      if (!WEB_LINK_TOOLS.has(part.tool) || part.state.status !== "completed") return;
      if (recordedCallIds.has(part.callID)) return;
      const approved = approvedCallIds.delete(part.callID);
      if (!approved) {
        if (approvedUnidentified <= 0) return;
        approvedUnidentified -= 1;
      }
      recordedCallIds.add(part.callID);
      const urls: Array<string> = [];
      const texts: Array<string> = [];
      if (typeof part.state.output === "string" && part.state.output !== "")
        texts.push(part.state.output);
      if (Predicate.isObject(part.state.metadata))
        collectMetadataStrings(part.state.metadata, texts, { remaining: 512 });
      if (part.tool === "webfetch" && typeof part.state.input.url === "string") {
        const normalized = normalizeWebAddress(part.state.input.url.trim());
        if (normalized !== undefined) urls.push(normalized);
      }
      if (urls.length > 0 || texts.length > 0) yield* plan.recordWebLinks({ urls, texts });
    }),
  };
};

// The driver selects its protocol lazily. Never hand back a shared runtime that skipped this seam.
export const openCodeSeat = Context.Reference<{ shaped: boolean } | undefined>(
  "t3/avalon/openCodeSeat",
  { defaultValue: () => undefined },
);

const install = <E, R>(base: Layer.Layer<never, E, R>) =>
  Layer.effect(
    OpenCodeSessionShaper,
    Effect.gen(function* () {
      const sessions = yield* AvalonSessions;
      const before = yield* OpenCodeSessionShaper;
      if (!sessions.enabled) return before;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      return OpenCodeSessionShaper.of(
        Effect.fn("AvalonOpenCode.shape")(function* (threadId, environment) {
          const plan = yield* sessions.plan({ threadId, driver: DRIVER, path: environment.PATH });
          if (plan === undefined) return yield* before(threadId, environment);
          const seat = yield* openCodeSeat;
          if (seat) seat.shaped = true;
          const webLinks = makeOpenCodeWebLinkTracker();
          return {
            permission: rules(plan),
            system: plan.instructions?.text,
            includeUserServers: false,
            answer: (request) =>
              refusal(plan, request).pipe(
                Effect.map((message) => {
                  if (message === undefined) {
                    webLinks.approve(request);
                    return { requestID: request.id, reply: "once" as const };
                  }
                  return { requestID: request.id, reply: "reject" as const, message };
                }),
              ),
            observe: (part) => webLinks.observe(plan, part),
            connect: (connect) =>
              Effect.fn("AvalonOpenCode.connect")(function* (input) {
                const failed = (detail: string, cause?: unknown) =>
                  new OpenCodeRuntimeError({ operation: "connect", detail, cause });
                if (input.serverUrl?.trim()) {
                  const reason =
                    "Company work requires a private OpenCode server. Clear the server URL in provider settings.";
                  yield* plan.recordRefusal?.("openSession", reason) ?? Effect.void;
                  return yield* failed(reason);
                }
                const scope = yield* Scope.fork(yield* Scope.Scope);
                const home = yield* fs
                  .makeTempDirectoryScoped({ prefix: "avalon-opencode-" })
                  .pipe(
                    Effect.mapError((cause) =>
                      failed("Could not isolate the OpenCode profile.", cause),
                    ),
                  );
                // Keep the instance's sign-in and native sessions, not its config, plugins or skills.
                const data =
                  environment.XDG_DATA_HOME ??
                  (environment.HOME && path.join(environment.HOME, ".local", "share"));
                const opened = connect({
                  ...input,
                  environment: {
                    ...Object.fromEntries(
                      Object.entries(environment).filter(([key]) => seatVariable(key)),
                    ),
                    HOME: home,
                    XDG_CONFIG_HOME: home,
                    ...(data ? { XDG_DATA_HOME: data } : {}),
                    ...(environment.AVALON_PROVIDER_KEY_MODE === "1" && environment.OPENCODE_API_KEY
                      ? openCodeKeyEnvironment(
                          environment.OPENCODE_API_KEY,
                          environment.OPENCODE_BASE_URL ?? "",
                        )
                      : { OPENCODE_CONFIG_CONTENT: "{}" }),
                    OPENCODE_DISABLE_PROJECT_CONFIG: "1",
                    OPENCODE_DISABLE_CLAUDE_CODE: "1",
                    OPENCODE_DISABLE_EXTERNAL_SKILLS: "1",
                    ...(plan.shell
                      ? { PATH: plan.shell.path, AVALON_AGENT_NAME: plan.shell.agentName }
                      : {}),
                  },
                }).pipe(Effect.provideService(Scope.Scope, scope));
                return yield* launchInFence(plan.fence, opened, () =>
                  Scope.close(scope, Exit.void),
                ).pipe(
                  Effect.catchTags({
                    AvalonUnfencedLaunch: (cause) =>
                      (plan.recordRefusal?.("openSession", cause.message) ?? Effect.void).pipe(
                        Effect.andThen(Effect.fail(failed(cause.message, cause))),
                      ),
                  }),
                );
              }),
          };
        }),
      );
    }),
  ).pipe(Layer.provide(Layer.merge(base, AvalonSessions.layer)));

export const opencode = {
  driver: DRIVER,
  lookup: "avalon",
  sessionCarry: "live",
  turnContextBeside: false,
  instructionPlacement: "system",
  capabilities: {
    shell: ["bash"],
    readFiles: ["read", "glob", "grep"],
    editFiles: ["edit", "write", "apply_patch"],
    viewImage: ["read"],
    webSearch: ["websearch"],
    webFetch: ["webfetch"],
  },
  install,
} satisfies AvalonProvider<never>;
