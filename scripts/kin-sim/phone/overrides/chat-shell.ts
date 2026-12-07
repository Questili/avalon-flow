import type { Step, SimHandle, SimScenario, SimRule } from "../../types.ts";
import type { PhoneWitness } from "../witness.ts";

export type PhoneStep =
  | Step
  | { readonly do: "longpress"; readonly target: string; readonly ms?: number }
  | { readonly do: "find-text"; readonly target: string }
  | { readonly do: "offline"; readonly ms: number; readonly target?: undefined };

export type PhoneOverride =
  | {
      readonly route: string;
      readonly witness: PhoneWitness;
      readonly android?:
        | {
            readonly witness: PhoneWitness;
            readonly rules?: readonly SimRule[];
            readonly ruleHits?: readonly string[];
          }
        | { readonly unavailable: string };
      readonly withoutPairing?: true;
      readonly steps?: ReadonlyArray<PhoneStep>;
      readonly resolveRoute?: (sim: SimHandle, route: string) => Promise<string>;
      readonly afterSteps?: (sim: SimHandle) => Promise<void>;
      readonly ruleHits?: ReadonlyArray<string>;
      readonly settle?: SimScenario["settle"];
      readonly setup?: SimScenario["setup"] | null;
      readonly as?: SimScenario["as"];
      readonly rules?: SimScenario["rules"] | null;
      readonly motion?: boolean;
      readonly startWithShelfClosed?: true;
      readonly freshJoin?: true;
    }
  | { readonly unavailable: string };

const chats = "kin";
const chief = "kin/{environmentId}/{orgId}/chats/{chiefChat}";
const home = (text: string) => ({ route: chats, witness: { text } });
const chat = (text: string) => ({ route: chief, witness: { text } });
const skeleton = () => ({
  route: chats,
  witness: { text: "Loading chats" },
  settle: { ms: 0 },
});

const scheduledRow = {
  route: chats,
  witness: { text: "Reminders and repeating agent runs", aboveDock: true },
} as const;

export const overrides: Readonly<Record<string, PhoneOverride>> = {
  "phone.chats.loading": skeleton(),
  "phone.chats.skeleton": skeleton(),
  "phone.chats.scheduled-entry": scheduledRow,
  "phone.scheduled.entry-row": scheduledRow,
  "phone.chats.intro-line": home("Avalon Flow is your company's assistant"),
  "phone.chats.settled-shelf-open": {
    ...home("Team room"),
    witness: { text: "Team room", aboveDock: true },
    startWithShelfClosed: true,
    steps: [{ do: "tap", target: 'label="2 settled threads"' }],
    motion: true,
  },
  "phone.chats.settled-shelf-closed": {
    route: chats,
    witness: { text: "settled threads", aboveDock: true, expanded: false },
    startWithShelfClosed: true,
  },
  "phone.chat.composer": chat("Message Chief of staff"),
  "phone.waiting.empty": {
    route: "kin/waiting",
    witness: { text: "Nothing waiting" },
  },
  "phone.scheduled.empty": {
    route: "kin/{environmentId}/{orgId}/scheduled",
    witness: { text: "Nothing scheduled yet" },
    rules: [
      {
        id: "phone-scheduled-empty",
        match: { method: "kin.scheduled.list" },
        action: { kind: "synth", profile: "empty" },
      },
    ],
  },
  "phone.chat.offline": chat("Avalon Flow is offline"),
  "phone.chat.offline-reconnect-failed": {
    ...chat("Couldn't reconnect to Avalon Flow"),
    steps: [{ do: "tap", target: 'label="Reconnect"' }],
  },
  "phone.chats.row.skeleton": skeleton(),
  "phone.chats.failed": home("Retry"),
  "phone.chats.offline": home("Avalon Flow is offline"),
  "phone.chats.unauthorized": home("This phone can't read your chats"),
  "phone.chats.empty": home("No chats yet"),
  "phone.chats.empty-first-agent": home("Create your first agent"),
  "phone.chats.one": {
    route: chats,
    witness: { text: "Chief of staff", aboveDock: true, scroll: "down" },
    ruleHits: ["kin.chats.subscribe:replace"],
  },
  "phone.chats.many": home("Print desk 001"),
  "phone.chats.huge": home("Print desk 001"),
  "phone.chats.row.unread": home("8 unread"),
  "phone.chats.row.unread-huge": home("999 unread"),
  "phone.chat.gone-disabled": chat("Avalon Flow is turned off on this server"),
  "phone.chat.gone-limit": chat("Too many chats are open"),
  "phone.chat.gone-not-found": chat("This chat isn't available"),
  "phone.chat.error-chat": chat("Retry"),
  "phone.chat.unauthorized": chat("This phone can't read your chats"),
  "phone.chat.no-identity": chat("You're not on this team"),
  "phone.chat.empty-say-hello": chat("Say hello"),
  "phone.chat.unpaired": {
    route: "kin/8cf4b9de-2509-4569-85f8-ad21d6dbb39b/{orgId}/chats/{chiefChat}",
    witness: { text: "This phone isn't connected to that Avalon Flow", unobscured: true },
  },
  "phone.update.updating": {
    unavailable:
      "Needs a signed OTA test channel; the installed development client does not exercise its update service.",
  },
  "phone.update.store": { unavailable: "Needs the distribution build and App Store update gate." },
  "phone.update.store-open-failed": {
    unavailable: "Needs the distribution build's store handoff, not a development-client URL.",
  },
};
