import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { AcpAdapterRuntimeInput, AcpMakeRuntime } from "@t3tools/provider-acp/server/adapter";
import { PULL_REQUEST_LINKING_INSTRUCTIONS } from "@t3tools/provider-core/server/runtimeInstructions";
import { AcpSessionShaper } from "@t3tools/provider-acp/server/adapter";
import type * as AcpSessionRuntime from "@t3tools/provider-acp/server/AcpSessionRuntime";
import { AgentScopeThreadId } from "@t3tools/shared/AgentScope";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as AcpErrors from "effect-acp/errors";
import type * as AcpSchema from "effect-acp/compat";
import * as SecureRandom from "effect/crypto/SecureRandom";

import type { Answer, ProviderFake } from "../conformance.testkit.ts";
import { ACP_SESSION_MODE_OPTION_ID } from "@t3tools/provider-acp/server/sessionConfig";
import { antigravitySessionMeta } from "../../../../provider/acp/AntigravityAcpSupport.ts";
import { acp, antigravity } from "./acp.ts";

type Runtime = AcpSessionRuntime.AcpSessionRuntime["Service"];

const outside = (servers: AcpSessionRuntime.AcpSessionActivationOptions) =>
  [servers.mcpServers, servers.acpMcpServers, servers.httpMcpServers].some(
    (list) => list?.some((server) => server.name !== "t3-code") ?? false,
  );
/** A server T3's Tools settings add; an agent searches the web through one where its session keeps it. */
const SEARCH = "web-search";
const mounts = (servers: AcpSessionRuntime.AcpSessionActivationOptions, name: string) =>
  [servers.mcpServers, servers.acpMcpServers, servers.httpMcpServers].some(
    (list) => list?.some((server) => server.name === name) ?? false,
  );
type Handler = (request: unknown, context: unknown) => Effect.Effect<unknown, AcpErrors.AcpError>;

const T3_PREAMBLE =
  "<t3_code_orchestration_instructions>T3's guidance</t3_code_orchestration_instructions>";

/**
 * An ACP agent process as T3 starts it: the fake records the input Avalon hands it, the prompt it is
 * sent, and the handlers registered for its asks and for T3's own file and terminal service.
 */
export const makeAcpFake = (
  driver: string,
  appendAdvertised = false,
  // The modes agy offers and how it advertises its mode option (agy: id "mode", category "mode").
  agent: {
    readonly modes?: ReadonlyArray<string>;
    readonly option?: { readonly id: string; readonly category?: string };
  } = {},
) =>
  ({
    driver,
    // The agent picks its own model; Avalon names none.
    models: ["agent-default"],
    open: ({ thread, cwd, environment }) =>
      Effect.gen(function* () {
        const initialize = {
          protocolVersion: 1,
          ...(appendAdvertised
            ? { agentCapabilities: { _meta: { antigravity: { systemPrompt: { append: true } } } } }
            : {}),
        };
        // T3's server, then those from T3's Tools settings, as T3 lists them.
        const mounted = [{ name: "t3-code" }, { name: "mail" }, { name: SEARCH }];
        const original = {
          cwd,
          runtimePolicy: { cwd },
          mcpServers: mounted,
          acpMcpServers: mounted,
          httpMcpServers: mounted,
          clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: true },
        } as unknown as AcpAdapterRuntimeInput;
        let given = original;
        const activations: Array<AcpSessionRuntime.AcpSessionActivationOptions | undefined> = [];
        const modes: Array<string> = [];
        const configs: Array<string | boolean> = [];
        const activate =
          (kind: string) =>
          (_session: string, options?: AcpSessionRuntime.AcpSessionActivationOptions) =>
            Effect.sync(() => {
              activations.push(options);
              return { sessionId: kind, modelConfigId: undefined };
            });
        const modeOption = agent.option ?? { id: "mode", category: "mode" };
        const agentModes = (agent.modes ?? ["default", "accept-edits", "auto", "plan"]).map(
          (id) => ({
            id,
            name: id,
          }),
        );
        const prompts: Array<string> = [];
        let drivePrompt = Effect.void;
        const handlers = new Map<string, Handler>();
        const register = (name: string) => (handler: Handler) =>
          Effect.sync(() => void handlers.set(name, handler));
        const base = {
          initialize: () => Effect.succeed(initialize),
          prompt: (payload: { readonly prompt: ReadonlyArray<{ type: string; text?: string }> }) =>
            Effect.sync(() => {
              prompts.push(payload.prompt.map((block) => block.text ?? "").join(""));
            }).pipe(
              Effect.andThen(Effect.suspend(() => drivePrompt)),
              Effect.as({ stopReason: "end_turn" }),
            ),
          handleRequestPermission: register("permission"),
          handleReadTextFile: register("read"),
          handleWriteTextFile: register("write"),
          handleCreateTerminal: register("terminal"),
          loadSession: activate("load"),
          resumeSession: activate("resume"),
          forkSession: activate("fork"),
          getModeState: Effect.succeed({ currentModeId: "default", availableModes: agentModes }),
          start: () => Effect.succeed({ sessionId: "new", modelConfigId: undefined }),
          getConfigOptions: Effect.succeed([
            {
              ...modeOption,
              name: "Mode",
              type: "select",
              currentValue: "default",
              options: agentModes.map(({ id }) => ({ value: id, name: id })),
            },
          ]),
          setMode: (modeId: string) => Effect.sync(() => (modes.push(modeId), {})),
          setConfigOption: (_id: string, value: string | boolean) =>
            Effect.sync(() => (configs.push(value), { configOptions: [] })),
        } as unknown as Runtime;
        const make: AcpMakeRuntime = (input) =>
          Effect.sync(() => {
            given = input;
            return base;
          });
        const runtime = yield* Effect.gen(function* () {
          const shape = yield* AcpSessionShaper;
          return yield* shape(
            make,
            ProviderDriverKind.make(driver),
          )(original).pipe(Effect.provideService(AgentScopeThreadId, thread));
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              antigravity.install(acp.install(Layer.empty)),
              Layer.mock(ChildProcessSpawner.ChildProcessSpawner)({}),
              Layer.mock(SecureRandom.SecureRandom)({}),
            ),
          ),
          Effect.provideService(HostProcess.Environment, environment),
          Effect.scoped,
          Effect.orDie,
        );
        // T3 registers its own handlers on the runtime it gets: they would run the call.
        const served = (request: unknown) => Effect.succeed(request);
        yield* runtime.handleRequestPermission(served as never);
        yield* runtime.handleReadTextFile(served as never);
        yield* runtime.handleCreateTerminal(served as never);
        const configuredAppend =
          given.sessionSystemPromptAppend ?? PULL_REQUEST_LINKING_INSTRUCTIONS;
        const append =
          driver === "antigravity" &&
          antigravitySessionMeta(initialize, configuredAppend) !== undefined
            ? configuredAppend
            : undefined;
        const runtimeInfo = `<runtime_info>${driver}</runtime_info>`;
        yield* runtime
          .prompt({
            prompt: [
              { type: "text", text: `${T3_PREAMBLE}\n\n<user_request>\nhi\n</user_request>` },
              {
                type: "text",
                text:
                  driver === "antigravity" && appendAdvertised
                    ? runtimeInfo
                    : `${runtimeInfo}\n\n${PULL_REQUEST_LINKING_INSTRUCTIONS}`,
              },
            ],
          })
          .pipe(Effect.orDie);
        const sent = prompts[0] ?? "";
        const preamble = sent.slice(0, Math.max(0, sent.indexOf("\n\n<user_request>")));
        const served$ = (name: string, request: unknown): Effect.Effect<Answer> => {
          const handler = handlers.get(name);
          return handler === undefined
            ? Effect.succeed("person" as const)
            : handler(request, {}).pipe(
                Effect.as("allowed" as const),
                Effect.catch((error) =>
                  Effect.succeed({ refused: (error as { errorMessage?: string }).errorMessage }),
                ),
              );
        };
        const capabilities = given.clientCapabilities as {
          readonly fs?: { readonly readTextFile?: boolean; readonly writeTextFile?: boolean };
          readonly terminal?: boolean;
        };
        const env = given.processEnvironment;
        return {
          changed: given !== original || runtime !== base,
          instructions:
            append !== undefined && append !== PULL_REQUEST_LINKING_INSTRUCTIONS
              ? append
              : preamble === T3_PREAMBLE
                ? undefined
                : preamble,
          wire: { append, prompt: sent },
          avalonToolsMounted: mounts(given, "t3-code"),
          holdsBack: true,
          deferredFindable: true,
          outsideServers: outside(given),
          ...(driver === "antigravity"
            ? { withoutUserProfile: given.isolatedProfile === true }
            : {}),
          starts: Effect.gen(function* () {
            const reached: Record<string, boolean> = { start: outside(given) };
            for (const kind of ["load", "resume", "fork"] as const) {
              const servers = {
                mcpServers: mounted,
                acpMcpServers: mounted,
                httpMcpServers: mounted,
              };
              yield* kind === "load"
                ? runtime.loadSession("session-1", servers as never)
                : kind === "resume"
                  ? runtime.resumeSession("session-1", servers as never)
                  : runtime.forkSession("session-1", servers as never);
              reached[kind] = outside(activations.at(-1) ?? {});
            }
            return reached;
          }).pipe(Effect.orDie),
          /**
           * The mode the agent ends up in when T3 asks for its own Auto: by mode, by the option the
           * agent advertises, and by T3's own mode option (`ACP_SESSION_MODE_OPTION_ID`).
           */
          autoMode: Effect.gen(function* () {
            yield* runtime.setMode("auto");
            yield* runtime.setConfigOption(modeOption.id, "auto");
            const option = configs.at(-1);
            yield* runtime.setConfigOption(ACP_SESSION_MODE_OPTION_ID, "auto");
            return { mode: modes.at(-1), option, t3Option: configs.at(-1) };
          }).pipe(Effect.orDie),
          /** Whether the session starts, and loads, resumes or forks, or what refused it. */
          started: Effect.forEach(
            [
              () => runtime.start(),
              () => runtime.loadSession("session-1"),
              () => runtime.resumeSession("session-1"),
              () => runtime.forkSession("session-1"),
            ],
            (step) =>
              step().pipe(
                Effect.as(true as const),
                Effect.catch((error) =>
                  Effect.succeed((error as { errorMessage?: string }).errorMessage),
                ),
              ),
          ),
          personalConfig: driver !== "antigravity" || given.isolatedProfile !== true,
          webSearch: mounts(given, SEARCH),
          builtins:
            capabilities.terminal !== false ||
            capabilities.fs?.readTextFile !== false ||
            capabilities.fs?.writeTextFile !== false,
          shell:
            env?.PATH === undefined
              ? undefined
              : {
                  path: env.PATH,
                  agentName: env.AVALON_AGENT_NAME,
                  variables: Object.entries({ ...environment, ...env }).flatMap(([key, value]) =>
                    value === undefined ? [] : [key],
                  ),
                },
          askShell: served$("terminal", { command: "gh", args: ["pr", "list"] }),
          runTurn: (steps: Effect.Effect<void>) =>
            Effect.suspend(() => {
              drivePrompt = steps;
              return runtime.prompt({ prompt: [] }).pipe(
                Effect.orDie,
                Effect.asVoid,
                Effect.ensuring(
                  Effect.sync(() => {
                    drivePrompt = Effect.void;
                  }),
                ),
              );
            }),
          terminal: (request: AcpSchema.CreateTerminalRequest) => served$("terminal", request),
          permission: (
            request: Omit<AcpSchema.RequestPermissionRequest, "sessionId" | "options"> &
              Partial<Pick<AcpSchema.RequestPermissionRequest, "sessionId" | "options">>,
          ) =>
            handlers
              .get("permission")?.(
                {
                  sessionId: "session-fixture",
                  options: [
                    { kind: "allow_once", name: "Allow", optionId: "fixture-allow" },
                    { kind: "reject_once", name: "Reject", optionId: "fixture-reject" },
                  ],
                  ...request,
                },
                {},
              )
              .pipe(Effect.orDie) ?? Effect.die("ACP did not install a permission handler"),
          askRead: served$("read", { path: `${cwd}/notes.md` }),
        };
      }),
  }) satisfies ProviderFake;

export const acpFake = makeAcpFake(acp.driver);
export const antigravityFake = makeAcpFake("antigravity", true);
