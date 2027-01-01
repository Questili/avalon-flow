import type { ServerProvider } from "./server.ts";

/**
 * The built-ins an Avalon agent may use in its owner's own chats, each step checked by Avalon. A chat
 * others read gets none of them on any provider.
 */
export const AVALON_CAPABILITIES = [
  "shell",
  "backgroundShell",
  "readFiles",
  "editFiles",
  "webSearch",
  "webFetch",
  "viewImage",
  "subAgents",
] as const;
export type AvalonCapability = (typeof AVALON_CAPABILITIES)[number];

/** What the agent's page and its own instructions say it can't do there. */
export const AVALON_CAPABILITY_WORDS: Readonly<Record<AvalonCapability, string>> = {
  shell: "run commands",
  backgroundShell: "keep a command running in the background",
  readFiles: "read files",
  editFiles: "edit files",
  webSearch: "search the web",
  webFetch: "open a web page directly",
  viewImage: "look at an image file",
  subAgents: "start sub-agents",
};

/**
 * What Avalon can't promise on a provider: its own config (skills, settings) still loads, tools the
 * agent runs without asking can't be taken from a chat others read, or its shell inherits the
 * server's environment.
 */
export type AvalonProviderLimit = "ownConfigLoads" | "ownToolsStay" | "hostEnvironment";

/** "a, b or c": what a provider lacks, in the words the agent and its owner both read. */
export const avalonCantDo = (lacks: ReadonlyArray<AvalonCapability>) => {
  const words = lacks.map((capability) => AVALON_CAPABILITY_WORDS[capability]);
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} or ${words.at(-1)}`;
};

/** What clients and the host both know of a provider an agent may run on (`lead/turn/providers`). */
export interface AvalonProviderFacts {
  /** T3's driver kind. */
  readonly driver: string;
  readonly label: string;
  /** The model option that holds Avalon's one effort label. */
  readonly effortOption: string;
  /** Offered only with the host's switch for agents on other providers on. */
  readonly behindSwitch: boolean;
  /** Offered only on a dev server: the scripted provider that runs no model. */
  readonly devOnly: boolean;
  /** Built-ins it lacks; the agent is told, and so is the owner on the agent's page. */
  readonly lacks: ReadonlyArray<AvalonCapability>;
  readonly limits: ReadonlyArray<AvalonProviderLimit>;
  /** Words in a model id that mark its heaviest, costliest models; the owner is told what they cost. */
  readonly heavyModels: ReadonlyArray<string>;
  /**
   * Its sign-in types that are paid by use, so a whole company may share them. Anything else signed
   * in is a plan, which is for the person who bought it. Empty: its sign-in doesn't say which, so
   * only a key saved in AI accounts counts. Absent: it has no account at all.
   */
  readonly paidByUse?: ReadonlyArray<string>;
  /** The provider's page where credit is added to such an account. */
  readonly billingUrl?: string;
  /** When its ready model list says all it offers (`hasFinalModelList`); absent: whenever ready. */
  readonly modelList?: {
    /** Only after its full check: before that a ready snapshot lists a placeholder. */
    readonly afterFullCheck?: true;
    /** A list it marks incomplete misses models on these sign-in types (an endpoint's own). */
    readonly incompleteOn?: ReadonlyArray<string>;
  };
}

export const AVALON_PROVIDER_FACTS: ReadonlyArray<AvalonProviderFacts> = [
  {
    driver: "claudeAgent",
    label: "Claude",
    effortOption: "effort",
    behindSwitch: false,
    devOnly: false,
    lacks: [],
    limits: [],
    heavyModels: ["opus", "mythos", "fable"],
    paidByUse: ["apiKey", "customEndpoint", "bedrock", "cloudProvider"],
    billingUrl: "https://platform.claude.com/settings/billing",
    // Every first-party list says it may be incomplete; only an endpoint's own models are missing.
    modelList: { incompleteOn: ["customEndpoint", "bedrock"] },
  },
  {
    driver: "codex",
    label: "OpenAI",
    effortOption: "reasoningEffort",
    behindSwitch: false,
    devOnly: false,
    // Under full access Codex sends stdin to an open session unasked (`stdin_approval.rs`).
    lacks: ["backgroundShell", "webFetch"],
    limits: [],
    heavyModels: ["-sol"],
    paidByUse: ["apiKey", "amazonBedrock", "gcp"],
    billingUrl: "https://platform.openai.com/settings/organization/billing",
  },
  {
    driver: "acpRegistry",
    label: "ACP agent (dev)",
    effortOption: "effort",
    behindSwitch: false,
    devOnly: true,
    // Avalon serves an ACP agent no built-ins; what it brings of its own, Avalon sees only when it asks.
    lacks: [...AVALON_CAPABILITIES],
    limits: ["ownConfigLoads", "ownToolsStay", "hostEnvironment"],
    heavyModels: [],
    modelList: { afterFullCheck: true },
  },
  {
    driver: "antigravity",
    label: "Gemini",
    effortOption: "thinking_level",
    behindSwitch: false,
    devOnly: false,
    lacks: [...AVALON_CAPABILITIES],
    limits: ["ownToolsStay"],
    heavyModels: [],
    paidByUse: ["gemini-api-key", "agent-platform"],
    billingUrl: "https://aistudio.google.com/billing",
  },
  {
    driver: "opencode",
    label: "OpenCode",
    effortOption: "variant",
    behindSwitch: false,
    devOnly: false,
    lacks: ["backgroundShell", "subAgents"],
    limits: [],
    heavyModels: [],
    paidByUse: [],
    billingUrl: "https://opencode.ai/console",
  },
];

export const avalonProviderFacts = (driver: string | undefined) =>
  AVALON_PROVIDER_FACTS.find((facts) => facts.driver === driver);

/** Whether an agent may run on this driver, by the host's switch and whether it's a dev server. */
export const avalonAgentDriverAllowed = (
  driver: string | undefined,
  otherProviders: boolean,
  devServer = false,
) => {
  const facts = avalonProviderFacts(driver);
  return (
    facts !== undefined && (!facts.behindSwitch || otherProviders) && (!facts.devOnly || devServer)
  );
};

/** Whether `model` is one of its provider's heaviest models, which use up an allowance fastest. */
export const avalonHeavyModel = (driver: string | undefined, model: string) => {
  const slug = model.toLowerCase();
  return avalonProviderFacts(driver)?.heavyModels.some((word) => slug.includes(word)) ?? false;
};

/**
 * What pays for an account's work: the company's `key` (or another sign-in paid by use), one
 * person's `plan`, or `none` when nobody is signed in. `unknown` while its check hasn't said.
 */
export const avalonAccountKind = ({
  driver,
  auth,
  setup,
}: Pick<ServerProvider, "driver" | "auth" | "setup">): "key" | "plan" | "none" | "unknown" => {
  const paidByUse = avalonProviderFacts(driver)?.paidByUse;
  if (paidByUse === undefined) return "none";
  if (setup?.apiKey === "configured") return "key";
  if (auth.status === "unauthenticated") return "none";
  if (auth.type === undefined) return auth.status === "authenticated" ? "plan" : "unknown";
  return paidByUse.includes(auth.type) && auth.subscriptionSharing !== true ? "key" : "plan";
};

// New drivers stay unavailable on key-only hosts until they have an isolated launch profile.
export const AVALON_API_KEY_DRIVERS = ["claudeAgent", "codex", "antigravity", "opencode"] as const;
export const supportsAvalonApiKey = (
  driver: string,
): driver is (typeof AVALON_API_KEY_DRIVERS)[number] =>
  AVALON_API_KEY_DRIVERS.some((kind) => kind === driver);

// Reserved instance variables use the host's existing redacted settings and secret store.
// The adapter translates them to native credentials only for the chosen driver.
export const AVALON_PROVIDER_KEY = "AVALON_PROVIDER_API_KEY";
export const AVALON_PROVIDER_URL = "AVALON_PROVIDER_BASE_URL";

export function validProviderBaseUrl(value: string, fenced = false): boolean {
  if (!value) return true;
  if (value.length > 2048 || !/^https:\/\/[^/]/i.test(value) || /[\s\\?#]/.test(value))
    return false;
  try {
    const url = new URL(value);
    if (url.username || url.password || url.protocol !== "https:") return false;
    if (!fenced) return true;
    // The standalone credential proxy accepts only DNS names with a public suffix on HTTPS port 443.
    const host = url.hostname.replace(/\.$/, "");
    const labels = host.split(".");
    return (
      !url.port &&
      host.length <= 253 &&
      labels.length > 1 &&
      !host.endsWith(".localhost") &&
      !/^\d+$/.test(labels.at(-1)!) &&
      labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
    );
  } catch {
    return false;
  }
}
