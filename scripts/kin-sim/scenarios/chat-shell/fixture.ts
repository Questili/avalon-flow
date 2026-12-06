import { Schema } from "effect";
import {
  AuthKinChatScope,
  KinChat,
  KinChatListEvent,
  KinOpenEvent,
  KinOrgsListResult,
  type KinChatSummary,
  type KinWaitingItem,
} from "@t3tools/contracts";
import { instanceOf, ORG, readSeed } from "../../../kin-verify/instance.ts";
import type { SimHandle, SimRule, SimScenario } from "./types.local.ts";

const decodeChat = Schema.decodeUnknownSync(KinChat);
const decodeInbox = Schema.decodeUnknownSync(Schema.Array(KinChatListEvent));
const decodeOpen = Schema.decodeUnknownSync(KinOpenEvent);
const decodeListEvent = Schema.decodeUnknownSync(KinChatListEvent);
const decodeDirectory = Schema.decodeUnknownSync(KinOrgsListResult);

export const inbox = "kin.chats.subscribe";
export const orgs = "kin.orgs.list";
export const chat = "kin.chat.subscribe";
export const primaryRoute = "/kin/$environmentId/" + ORG;
export const blankChat = { _tag: "backlog", messages: [], widgets: [], lastSeq: 0 } as const;

export const reject = (method: string, reason: string, message: string): SimRule => ({
  id: method + ":" + reason,
  match: { method },
  action: { kind: "fail", error: { _tag: "KinChatError", reason, message } },
});

export const defect = (method: string, message: string): SimRule => ({
  id: method + ":defect",
  match: { method },
  action: { kind: "defect", message },
});

export const unauthorized = (method: string): SimRule => ({
  id: method + ":authorization",
  match: { method },
  action: {
    kind: "fail",
    error: {
      _tag: "EnvironmentAuthorizationError",
      message: "This device no longer has access.",
      requiredScope: AuthKinChatScope,
    },
  },
});

export const hang = (method: string): SimRule => ({
  id: method + ":hang",
  match: { method },
  action: { kind: "hang" },
});

export const delay = (method: string, ms = 60_000): SimRule => ({
  id: method + ":delay",
  match: { method },
  action: { kind: "delay", ms },
});

export const replace = (method: string, value: unknown): SimRule => ({
  id: method + ":replace",
  match: { method },
  action: { kind: "replace", value },
});

export const snapshot = (chats: ReadonlyArray<unknown> = []) => ({
  _tag: "snapshot",
  chats,
  waiting: [],
});

export function waitingRules(
  chats: ReadonlyArray<KinChatSummary>,
  waiting: ReadonlyArray<unknown>,
) {
  const list = decodeListEvent({ ...snapshot(chats), waiting });
  if (list._tag !== "snapshot") throw new Error("Expected a waiting inbox snapshot.");
  const unassigned = list.waiting.filter((item) => item.waitsFor === undefined).length;
  const open = decodeOpen({
    _tag: "snapshot",
    hash: "chat-shell-waiting",
    read: {
      asOf: "2026-12-06T09:05:00.000Z",
      counts: { needsYou: unassigned, waiting: unassigned },
      rows: list.waiting.map((item: KinWaitingItem) => ({
        id: "waiting:" + item.waitingId,
        late: false,
        item: { _tag: "waiting", waiting: item },
      })),
    },
  });
  return [replace(inbox, list), replace("kin.open.subscribe", open)];
}

export const seedFor = async (sim: SimHandle) => {
  const { instance } = await sim.state();
  if (!instance) throw new Error("The chat-shell fixtures need a named simulator.");
  const seed = readSeed(instanceOf(instance));
  if (!seed || seed.name !== "lifecycle") throw new Error("Start kin-sim with the lifecycle seed.");
  return seed;
};

export async function chatPath(sim: SimHandle, id: string) {
  return primaryRoute.replace("$environmentId", (await seedFor(sim)).environmentId) + "/" + id;
}

export async function mainChat(sim: SimHandle, as: SimScenario["as"] = "owner", agent = "chief") {
  const row = (await seedFor(sim)).agents[agent];
  if (!row) throw new Error("Unknown seeded agent " + agent);
  if (as === "owner") return row.ownerChatId;
  return decodeChat(await sim.rpc(as, "kin.chats.createDirect", { agentId: row.agentId })).chatId;
}

export async function inboxRows(sim: SimHandle, as: SimScenario["as"] = "owner") {
  const [raw] = decodeInbox(await sim.rpc(as, inbox));
  if (raw?._tag !== "snapshot") throw new Error("Expected the first live inbox snapshot.");
  return raw.chats;
}

export async function noIdentity(sim: SimHandle, as: SimScenario["as"] = "owner") {
  const directory = decodeDirectory(await sim.rpc(as, orgs));
  return replace(orgs, { ...directory, me: [] });
}

export const ownerOf = {
  owner: "owner",
  "co-owner": "meera",
  lead: "dev",
  teammate: "zoya",
} as const;

export type Check =
  | { readonly label: string }
  | { readonly text: string }
  | { readonly css: string };

type WebOptions = Pick<SimScenario, "as" | "rules" | "steps" | "motion">;
interface WebFixture extends Omit<Partial<WebOptions>, "as"> {
  readonly as?: SimScenario["as"];
  readonly phone?: string;
  readonly route?: string;
  readonly when?: Check;
  readonly onPage?: (sim: SimHandle) => Promise<void>;
  readonly afterSteps?: (sim: SimHandle) => Promise<void>;
  readonly reload?: boolean;
  readonly transient?: boolean;
  readonly screenAt?: number;
  readonly hits?: ReadonlyArray<string>;
  readonly setup?: (sim: SimHandle) => Promise<string>;
}

export function webCase(
  key: string,
  title: string,
  covers: ReadonlyArray<string>,
  check: Check,
  options: WebFixture = {},
) {
  const open = {
    web: options.route ?? (options.setup ? primaryRoute + "/$chatId" : "/kin"),
    ...(options.phone ? { phone: options.phone } : {}),
  };
  const anchor = (value: Check) => ({
    target:
      "label" in value
        ? `label=${value.label}`
        : "css" in value
          ? `css=${value.css}`
          : `text:${value.text}`,
  });
  const scenario: SimScenario = {
    id: "chat-shell." + key,
    title,
    covers,
    as: options.as ?? "owner",
    open,
    ...(options.setup
      ? {
          setup: async (sim) => ({ webRoute: await options.setup!(sim) }),
        }
      : {}),
    ...(options.rules ? { rules: options.rules } : {}),
    ...(options.steps ? { steps: options.steps } : {}),
    ...(options.motion ? { motion: true } : {}),
    settle: "text" in check ? check : "idle",
    webProof: {
      witness: [anchor(check)],
      exactPath: true,
      public: open.web.startsWith("/kin/invite"),
      steady: !options.transient,
      ...(options.screenAt === undefined ? {} : { screenAt: options.screenAt }),
      ...(options.hits || options.rules
        ? { expectedRules: options.hits ?? options.rules?.map((rule) => rule.id) ?? [] }
        : {}),
      ...(options.when ? { before: [{ do: "check", anchor: anchor(options.when) }] } : {}),
      ...(options.onPage ? { afterPaint: options.onPage } : {}),
      ...(options.afterSteps ? { afterSteps: options.afterSteps } : {}),
      ...(options.reload ? { steps: [{ do: "reload" }, ...(options.steps ?? [])] } : {}),
    },
  };
  return {
    scenario,
    check,
    hits: options.hits ?? options.rules?.map((rule) => rule.id) ?? [],
    prepare: options.setup,
    when: options.when,
    onPage: options.onPage,
    afterSteps: options.afterSteps,
    reload: options.reload ?? false,
    transient: options.transient ?? false,
  };
}

export const toMainChat = async (sim: SimHandle) => chatPath(sim, await mainChat(sim));
export const toChat = async (sim: SimHandle, chatId: string) => chatPath(sim, chatId);

export async function printableGroup(
  sim: SimHandle,
  title = "Print planning desk",
  options: { readonly agents?: boolean; readonly people?: ReadonlyArray<string> } = {},
) {
  const previous = (await inboxRows(sim)).find((row) => row.title === title);
  if (previous) return previous.chatId;
  const seed = await seedFor(sim);
  return decodeChat(
    await sim.rpc("owner", "kin.groups.create", {
      title,
      agentIds: options.agents ? [seed.agents.chief!.agentId, seed.agents.finance!.agentId] : [],
      personIds: (options.people ?? ["zoya", "dev"]).map((key) => seed.people[key]!.personId),
    }),
  ).chatId;
}
