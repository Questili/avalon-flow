// oxlint-disable effecttsgo/node-builtin-import -- records an isolated simulator through its own control API.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { agentOf, directChat, rpcAs } from "../../kin-verify/actors.ts";
import { ORG, readSeed, type Instance } from "../../kin-verify/instance.ts";
import { DEFAULT_SIM_HOST_LABEL } from "../core/host-label.ts";
import { simHandle } from "../core/handle.ts";
import { captureHostLabel } from "../core/instance.ts";
import type { TapeEntry } from "../types.ts";
import { plan } from "./plan.ts";
import type { Prompt } from "./prompts.ts";
import type { HostedModel, Generation } from "./provider.ts";

export const methods = {
  list: "kin.chats.subscribe",
  chat: "kin.chat.subscribe",
  members: "kin.chat.members",
} as const;

const asProvider = { instanceId: "kinAgentTapeScript", model: "script" };

export interface AgentTapeHeader {
  readonly tape: 1;
  readonly commit: string;
  readonly seed: string;
  readonly recordedAt: string;
  readonly agentTape: {
    readonly model: HostedModel | null;
    readonly source: "hosted" | "offline-fixture";
    readonly prompt: Prompt;
    readonly chatId: string;
    readonly host: string;
    readonly terminal: "settled" | "interrupted";
    readonly generations: ReadonlyArray<Generation>;
    readonly rejected: ReadonlyArray<ReturnType<typeof plan>["rejected"]>;
    readonly outcomes: ReadonlyArray<ReadonlyArray<{ name: string; status: string }>>;
    readonly concurrentWriters: number;
    readonly observations?: ReadonlyArray<string>;
  };
}

export function readTape(path: string) {
  const [header, ...lines] = NodeFS.readFileSync(path, "utf8").trimEnd().split("\n");
  const metadata = JSON.parse(header ?? "") as AgentTapeHeader;
  if (metadata.tape !== 1 || !metadata.agentTape) throw new Error("Not an agent tape");
  return { header: metadata, entries: lines.map((line) => JSON.parse(line) as TapeEntry) };
}

export function playbackRules(chatId: string) {
  return [
    {
      id: "agent-tape-list",
      match: { method: methods.list, person: "owner" },
      action: { kind: "tape" },
    },
    {
      id: "agent-tape-chat",
      match: { method: methods.chat, person: "owner", payloadContains: { chatId } },
      action: { kind: "tape" },
    },
    {
      id: "agent-tape-read-mark",
      match: { method: "kin.messages.markRead", person: "owner", payloadContains: { chatId } },
      action: { kind: "replace", value: {} },
    },
    {
      id: "agent-tape-members",
      match: { method: methods.members, person: "owner", payloadContains: { chatId } },
      action: { kind: "tape" },
    },
  ] as const;
}

type Event = {
  readonly _tag: string;
  readonly agentId?: string;
  readonly draftId?: string;
  readonly sourceWakeupId?: string;
  readonly end?: { messageId: string | null };
  readonly presence?: { wakeupId?: string; state?: string } | null;
};

export function selectedEntries(entries: ReadonlyArray<TapeEntry>, chatId: string) {
  const requestIds = new Map<string, string>();
  const key = (entry: TapeEntry) => JSON.stringify([entry.conn, entry.id]);
  for (const method of Object.values(methods)) {
    const candidates = entries.filter(
      (entry) =>
        entry.kind === "request" &&
        entry.method === method &&
        (method === methods.list
          ? (entry.payload as { orgId?: string })?.orgId === ORG
          : (entry.payload as { chatId?: string })?.chatId === chatId),
    );
    if (candidates.length > 1)
      throw new Error(`More than one recording request for ${method}; disconnect other clients`);
    if (candidates[0] !== undefined) requestIds.set(key(candidates[0]), method);
  }
  return entries.filter((entry) => {
    const method = requestIds.get(key(entry));
    if (method === undefined) return false;
    // The two captured subscriptions remain open on replay. Only unary members has a terminal exit.
    return entry.kind !== "exit" || method === methods.members;
  });
}

export async function assertRecordingInstance(instance: Instance) {
  const host = captureHostLabel(instance);
  if (host !== DEFAULT_SIM_HOST_LABEL || readSeed(instance)?.name !== "lifecycle")
    throw new Error("Recording requires the lifecycle seed and the default invented host label");
  const sim = simHandle(instance);
  const state = await sim.state();
  if (state.tape.recording || state.tape.loaded || state.rules.length || state.clock.scale !== 1)
    throw new Error("Recording requires a fresh simulator without any tape or rules");
  return { host, sim };
}

export async function recordTape(
  instance: Instance,
  prompt: Prompt,
  model: HostedModel | null,
  generations: ReadonlyArray<Generation>,
  destination: string,
) {
  const count = prompt.mode === "group" || prompt.mode === "overlap" ? 2 : 1;
  if (generations.length !== count) throw new Error("Wrong number of generations for the prompt");
  const { host, sim } = await assertRecordingInstance(instance);
  const rpc = await rpcAs(instance, "owner");
  const watch = await rpcAs(instance, "owner").catch((error: unknown) => {
    rpc.close();
    throw error;
  });
  const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "kin-agent-tape-"));
  const raw = NodePath.join(directory, "wire.ndjson");
  const plans = generations.map(plan);
  const agents =
    prompt.mode === "group" || prompt.mode === "overlap"
      ? [agentOf(instance, "chief"), agentOf(instance, "finance")]
      : [agentOf(instance, prompt.agent)];
  const turns = NodePath.join(instance.meta, "turns");
  const ids = agents.map(() => `tape-${NodeCrypto.randomUUID()}`);

  let recording = false;
  try {
    await rpc.call("server.updateSettings", {
      patch: {
        providerInstances: {
          [asProvider.instanceId]: {
            driver: "acpRegistry",
            displayName: "Agent tape bridge",
            config: {
              source: "local",
              commandPath: process.execPath,
              commandArgs: [NodeURL.fileURLToPath(new URL("./bridge.ts", import.meta.url))],
            },
          },
        },
      },
    });
    for (const agent of agents)
      await rpc.call("kin.lead.update", { orgId: ORG, agentId: agent.agentId, model: asProvider });

    const chatId =
      agents.length === 1
        ? await directChat(rpc, agents[0]!.agentId)
        : (
            (await rpc.call("kin.groups.create", {
              orgId: ORG,
              title: "Orbit Dental review",
              agentIds: agents.map((agent) => agent.agentId),
              personIds: [],
            })) as { chatId: string }
          ).chatId;
    const { members } = (await rpc.call(methods.members, { chatId })) as {
      members: ReadonlyArray<{
        memberId: string;
        principal: { _tag: string; agentId?: string };
      }>;
    };

    NodeFS.mkdirSync(turns, { recursive: true });
    for (const [index, { calls, timeline }] of plans.entries()) {
      NodeFS.writeFileSync(
        NodePath.join(turns, `${ids[index]}.json`),
        JSON.stringify({ calls, reply: "" }),
        {
          flag: "wx",
          mode: 0o600,
        },
      );
      NodeFS.writeFileSync(
        NodePath.join(turns, `${ids[index]}.timeline.json`),
        JSON.stringify(timeline),
        {
          flag: "wx",
          mode: 0o600,
        },
      );
    }

    await sim.recordTape(raw);
    recording = true;
    await rpc.call(methods.list, { orgId: ORG });
    await rpc.call(methods.members, { chatId });

    let ready!: () => void;
    const backlog = new Promise<void>((resolve) => {
      ready = resolve;
    });
    const started = new Set<string>();
    const complete = new Set<string>();
    const drafts = new Set<string>();
    const writing = new Set<string>();
    let concurrentWriters = 0;
    let interruption: Promise<unknown> | undefined;
    let startSecond!: () => void;
    const firstDraft = new Promise<void>((resolve) => {
      startSecond = resolve;
    });
    const observed = watch.call(
      methods.chat,
      { chatId },
      {
        timeoutMs: 32_000,
        until: (items) => {
          for (const event of items as ReadonlyArray<Event>) {
            if (event._tag === "backlog" || event._tag === "reset") ready();
            if (event.agentId === undefined) continue;
            if (event._tag === "draft" && event.draftId !== undefined) {
              if (event.end !== undefined) drafts.delete(event.draftId);
              else {
                drafts.add(event.draftId);
                startSecond();
                if (
                  prompt.mode === "interrupt" &&
                  interruption === undefined &&
                  event.sourceWakeupId !== undefined
                ) {
                  interruption = rpc.call("kin.lead.interrupt", {
                    orgId: ORG,
                    wakeupId: event.sourceWakeupId,
                  });
                  void interruption.catch(() => undefined);
                }
              }
            }
            if (
              event._tag === "presence" &&
              event.presence?.wakeupId &&
              event.presence.state !== "seen"
            ) {
              started.add(event.agentId);
              if (event.presence.state === "writing") {
                writing.add(event.agentId);
                concurrentWriters = Math.max(concurrentWriters, writing.size);
                startSecond();
                if (prompt.mode === "interrupt" && interruption === undefined) {
                  interruption = rpc.call("kin.lead.interrupt", {
                    orgId: ORG,
                    wakeupId: event.presence.wakeupId,
                  });
                  void interruption.catch(() => undefined);
                }
              }
            }
            if (event._tag === "presence" && event.presence?.state !== "writing")
              writing.delete(event.agentId);
            if (event._tag === "presence" && event.presence === null && started.has(event.agentId))
              complete.add(event.agentId);
          }
          return agents.every((agent) => complete.has(agent.agentId)) && drafts.size === 0;
        },
      },
    );
    void observed.catch(() => undefined);
    await Promise.race([
      backlog,
      observed.then(() => {
        throw new Error("Chat closed before the backlog");
      }),
    ]);
    const send = async (index: number) => {
      const member = members.find((entry) => entry.principal.agentId === agents[index]!.agentId);
      const mention = agents.length === 1 ? undefined : member?.memberId;
      if (agents.length > 1 && mention === undefined)
        throw new Error("Group is missing its agent member");
      return rpc.call("kin.messages.send", {
        chatId,
        clientMessageId: ids[index],
        body: `[kv:${ids[index]}] ${mention === undefined ? "" : `@${agents[index]!.name} `}${prompt.text}`,
        ...(mention === undefined ? {} : { mentions: [mention] }),
      });
    };

    await send(0);
    if (agents.length > 1) {
      if (prompt.mode === "overlap" && generations[0]!.chunks.length)
        await Promise.race([firstDraft, observed]);
      await send(1);
    }
    await observed;
    if (prompt.mode === "interrupt") {
      const result = (await interruption) as { interrupted?: boolean } | undefined;
      if (result?.interrupted !== true)
        throw new Error("The requested live interruption was not observed");
    }

    await sim.stopTape();
    recording = false;
    const [rawHeader, ...lines] = NodeFS.readFileSync(raw, "utf8").trimEnd().split("\n");
    const standard = JSON.parse(rawHeader ?? "") as AgentTapeHeader;
    const metadata = {
      tape: standard.tape,
      commit: standard.commit,
      seed: standard.seed,
      recordedAt: standard.recordedAt,
      agentTape: {
        model,
        source: model === null ? "offline-fixture" : "hosted",
        prompt,
        chatId,
        host,
        terminal: prompt.mode === "interrupt" ? "interrupted" : "settled",
        generations,
        rejected: plans.map((entry) => entry.rejected),
        concurrentWriters,
        observations: generations.flatMap((generation, index) => {
          const text = generation.chunks
            .map((item) => item.text)
            .join("")
            .trim();
          return [
            ...(generation.proposalError === undefined ? [] : [generation.proposalError]),
            ...(plans[index]!.rejected.length === 0 ? [] : ["At least one tool proposal rejected"]),
            ...(text.length > 240 && prompt.shape === "one-line"
              ? ["Rambled in a one-line prompt"]
              : []),
            ...(text === "" ? ["No visible model text"] : []),
            ...(/can(?:not|'t) access|cannot provide|won't pretend|I can’t/i.test(text)
              ? ["Refusal wording"]
              : []),
            ...(generation.finish !== "stop" && model !== null
              ? [`Provider finish: ${generation.finish}`]
              : []),
            ...(prompt.mode === "overlap" && concurrentWriters < 2
              ? ["No simultaneous writers observed"]
              : []),
          ];
        }),
        outcomes: ids.map((id) => {
          try {
            const saved = JSON.parse(
              NodeFS.readFileSync(NodePath.join(turns, `${id}.result.json`), "utf8"),
            ) as {
              results: ReadonlyArray<{
                name: string;
                error?: string;
                response?: {
                  error?: unknown;
                  result?: { isError?: boolean };
                };
              }>;
            };
            return saved.results.map(({ name, error, response }) => ({
              name,
              status:
                error || response?.error || response?.result?.isError === true
                  ? "error"
                  : "returned",
            }));
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
            throw error;
          }
        }),
      },
    } as AgentTapeHeader;
    const entries = selectedEntries(
      lines.map((line) => JSON.parse(line) as TapeEntry),
      chatId,
    );
    if (
      !entries.some(
        (entry) => entry.kind === "item" && (entry.payload as Event)?._tag === "backlog",
      )
    )
      throw new Error("The tape is missing its chat backlog");
    NodeFS.writeFileSync(
      destination,
      [metadata, ...entries].map((entry) => JSON.stringify(entry)).join("\n") + "\n",
      { flag: "wx", mode: 0o600 },
    );
  } finally {
    rpc.close();
    watch.close();
    if (recording) await sim.stopTape().catch(() => undefined);
    NodeFS.rmSync(directory, { recursive: true, force: true });
  }
}
