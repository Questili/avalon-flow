// oxlint-disable effecttsgo/node-builtin-import -- a dev fake's file, read and written in place.
import * as NodeFS from "node:fs";

import type {
  AvalonDecisionResponse,
  AvalonDecisionVerdict,
} from "@t3tools/contracts/avalonDecisionModel";
import * as McpProtocol from "effect/ai/McpProtocol";
import * as McpSchema from "effect/ai/McpSchema";
// oxlint-disable-next-line t3code/no-raw-mcp-registration -- an invented vendor's server for avalon-verify, not Avalon's tools.
import * as McpServer from "effect/ai/McpServer";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpRouter from "effect/http/HttpRouter";

import { DecisionModelError, type AvalonDecisionModel } from "./marking.ts";

/**
 * A vendor's tool server for `avalon-verify` (`AVALON_VERIFY_FAKE_TOOLS`), answered inside the process.
 * It owns one invented host that no resolver answers, so the egress guard checks its URL like any
 * other and nothing else changes: loopback and private addresses stay refused.
 */
const FAKE_TOOLS_HOST = "tools.fake-vendor.example";
export const FAKE_TOOLS_URL = `https://${FAKE_TOOLS_HOST}/mcp`;

export interface FakeTool {
  readonly name: string;
  readonly title?: string;
  readonly description: string;
  /** The MCP hints the vendor sends with the tool, such as `readOnlyHint`. */
  readonly annotations?: Readonly<Record<string, boolean>>;
  /** The JSON Schema of what it takes; one `amount` number when left out. */
  readonly input?: Readonly<Record<string, unknown>>;
  /** What a call gives back; "<name>: done" when left out. */
  readonly answer?: string;
  /** Every call fails with `answer`. */
  readonly fails?: boolean;
  /** Answers with the file's `rows` of the `kind` asked for, page by page, newest state each call. */
  readonly lists?: boolean;
  /** What the fake decision model answers for this tool; a question left out is "unsure". */
  readonly verdicts?: Partial<
    Record<
      "sendsMoney" | "sendsMail" | "changesAccess" | "irreversibleDelete",
      AvalonDecisionVerdict
    >
  >;
}

export interface FakeToolsState {
  readonly tools: ReadonlyArray<FakeTool>;
  /** The decision model fails, as when it is down: tools come in not looked at yet. */
  readonly modelDown?: boolean;
  /** What a tool that `lists` holds, by kind. Each row has an `id`. */
  readonly rows?: Readonly<Record<string, ReadonlyArray<Readonly<Record<string, unknown>>>>>;
  /** The list breaks off after the first page, as when the vendor can't finish it. */
  readonly cut?: boolean;
  /** Every request is answered with this HTTP status: 401 a refused key, 503 a vendor that is down. */
  readonly status?: number;
  readonly calls?: ReadonlyArray<{ readonly tool: string; readonly args: unknown }>;
}

const read = (path: string): FakeToolsState => {
  try {
    return JSON.parse(NodeFS.readFileSync(path, "utf8")) as FakeToolsState;
  } catch {
    return { tools: [] };
  }
};

const write = (path: string, state: FakeToolsState) =>
  NodeFS.writeFileSync(path, `${JSON.stringify(state, null, 2)}\n`);

const PAGE = 200;
/** One page after the row `cursor` names, in the order of the ids. */
const page = ({ rows, cut }: FakeToolsState, args: Readonly<Record<string, unknown>>) => {
  const all = (rows?.[String(args.kind)] ?? []).toSorted((a, b) =>
    String(a.id) < String(b.id) ? -1 : 1,
  );
  const left = all.filter((row) => args.cursor === undefined || String(row.id) > `${args.cursor}`);
  const items = left.slice(0, PAGE);
  const more = left.length > items.length && cut !== true;
  return {
    kind: args.kind,
    items,
    ...(more ? { next: String(items.at(-1)!.id) } : {}),
    whole: !more && cut !== true,
  };
};

const asText = (value: unknown) => JSON.stringify(value);

const serverFor = (path: string, tools: ReadonlyArray<FakeTool>) =>
  HttpRouter.toWebHandler(
    Layer.effectDiscard(
      Effect.gen(function* () {
        const server = yield* McpServer.McpServer;
        for (const tool of tools)
          // oxlint-disable-next-line t3code/no-raw-mcp-registration -- an invented vendor's server.
          yield* server.addTool({
            tool: new McpSchema.Tool({
              name: tool.name,
              ...(tool.title === undefined ? {} : { title: tool.title }),
              description: tool.description,
              ...(tool.annotations === undefined ? {} : { annotations: tool.annotations }),
              inputSchema: tool.input ?? {
                type: "object",
                properties: { amount: { type: "number" } },
              },
            }),
            annotations: Context.empty(),
            handle: (args) =>
              Effect.sync(() => {
                const state = read(path);
                write(path, {
                  ...state,
                  calls: [...(state.calls ?? []), { tool: tool.name, args }],
                });
                if (tool.lists === true) {
                  const structuredContent = page(state, args as Record<string, unknown>);
                  return new McpSchema.CallToolResult({
                    content: [{ type: "text", text: asText(structuredContent) }],
                    structuredContent,
                  });
                }
                return new McpSchema.CallToolResult({
                  content: [{ type: "text", text: tool.answer ?? `${tool.name}: done` }],
                  ...(tool.fails === true ? { isError: true } : {}),
                });
              }),
          });
      }),
    ).pipe(
      Layer.provideMerge(
        McpServer.layerHttp({
          name: "fake-vendor",
          version: "1.0.0",
          path: "/mcp",
          protocols: [McpProtocol.v2026_07_28, McpProtocol.v2025_11_25],
        }),
      ),
    ),
    { disableLogger: true },
  );

/** The fake server over the file at `path`, rebuilt whenever its tool list changes. */
export const makeFakeTools = (path: string) => {
  let built: { readonly key: string; readonly server: ReturnType<typeof serverFor> } | undefined;
  const handle = (fallback: typeof globalThis.fetch) =>
    Object.assign(
      async (input: string | URL | Request, init?: RequestInit) => {
        const request = new Request(input, init);
        if (new URL(request.url).host !== FAKE_TOOLS_HOST) return fallback(request);
        const { tools, status } = read(path);
        if (status !== undefined) return new Response(null, { status });
        const key = JSON.stringify(tools);
        if (built?.key !== key) {
          await built?.server.dispose();
          built = { key, server: serverFor(path, tools) };
        }
        return built.server.handler(request);
      },
      { preconnect() {} },
    ) satisfies typeof globalThis.fetch;

  /** Answers from each tool's `verdicts` in the file; anything not written there is unsure. */
  const decisionModel: AvalonDecisionModel["Service"] = {
    decide: (request) =>
      Effect.suspend(() => {
        const state = read(path);
        if (state.modelDown === true)
          return Effect.fail(new DecisionModelError({ reason: "unavailable" }));
        const byName = new Map(state.tools.map((tool) => [tool.name, tool]));
        const answers: Record<string, AvalonDecisionResponse["answers"][string]> = {};
        for (const question of request.questions) {
          const [tool = "", key = ""] = question.id.split(":");
          const verdicts: Record<string, AvalonDecisionVerdict | undefined> =
            byName.get(tool)?.verdicts ?? {};
          answers[question.id] = {
            _tag: "uncalibrated",
            questionId: question.id,
            verdict: verdicts[key] ?? "unsure",
            probability: null,
          };
        }
        return Effect.succeed({ providerKind: "fake", model: "fake-vendor", answers });
      }),
  };

  return {
    owns: (url: URL) => url.protocol === "https:" && url.host === FAKE_TOOLS_HOST,
    handle,
    decisionModel,
  };
};
