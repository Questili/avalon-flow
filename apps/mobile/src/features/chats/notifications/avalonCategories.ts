import { msg, type Msg } from "gt-react-native";
import type { AvalonDeferralCardAction } from "@t3tools/contracts/avalonLead";
import type { AvalonPushCategory, AvalonPushChannel } from "@t3tools/contracts/avalonPush";

export interface AvalonNotificationAction {
  /**
   * For deferrals, the card's own `actionId`, so the button posts what the card would. For a
   * question, which of the push's `choices` it picks.
   */
  readonly identifier: "review" | AvalonDeferralCardAction | AvalonChoiceAnswer;
  readonly buttonTitle: string | Msg;
  readonly options: {
    readonly opensAppToForeground: true;
    readonly isAuthenticationRequired?: true;
    readonly isDestructive?: true;
  };
}

/** A question's buttons in order: the banner lists its answers as "1 · …" and "2 · …". */
export const AVALON_CHOICE_ANSWERS = ["answer_1", "answer_2"] as const;
export type AvalonChoiceAnswer = (typeof AVALON_CHOICE_ANSWERS)[number];

// Every action opens the app: a background action is not delivered reliably to a killed app.
const openAfterUnlock = { opensAppToForeground: true, isAuthenticationRequired: true } as const;

/** The buttons each `aps.category` shows. `kin.message` has none: a tap opens the chat. */
export const AVALON_NOTIFICATION_CATEGORIES = {
  // New hosts never send this category; an old notification’s Review still opens Chats.
  "kin.approval": [
    {
      identifier: "review",
      buttonTitle: msg({ context: "verb, opens what is new to look at it first" })`Review`,
      options: openAfterUnlock,
    },
  ],
  // Unlocked first, so the answer goes on this phone's own session, as a tap on the card would.
  "kin.choice": [
    { identifier: "answer_1", buttonTitle: msg("Answer 1"), options: openAfterUnlock },
    { identifier: "answer_2", buttonTitle: msg("Answer 2"), options: openAfterUnlock },
  ],
  // The confirm card's only tap is Undo, which the card itself offers.
  "kin.deferral.confirmed": [],
  // New hosts never send this category: the card says what would start, so it is answered there.
  "kin.deferral.heads_up": [
    { identifier: "start_now", buttonTitle: msg("Start now"), options: openAfterUnlock },
    { identifier: "monday", buttonTitle: msg("Monday"), options: openAfterUnlock },
    {
      identifier: "cancel",
      buttonTitle: msg("Cancel"),
      options: { ...openAfterUnlock, isDestructive: true },
    },
  ],
  "kin.message": [],
} as const satisfies Record<AvalonPushCategory, ReadonlyArray<AvalonNotificationAction>>;

/**
 * Android's channels, named as the phone's settings list them, so each kind can be silenced. A
 * `quiet` one is low importance: listed, with no sound, banner or lit screen.
 */
export const AVALON_ANDROID_CHANNELS = {
  "kin.messages": { name: msg("Messages"), description: msg("Messages and updates in your chats") },
  "kin.questions": {
    name: msg("Questions and decisions"),
    description: msg("Questions and decisions waiting on you"),
  },
  "kin.briefs": {
    name: msg("Check-ins"),
    description: msg("Morning, evening and weekly check-ins"),
  },
  "kin.account": { name: msg("Devices and security"), description: msg("A new device") },
  "kin.quiet": {
    name: msg("Quiet hours"),
    description: msg("What arrives in your quiet hours, waiting without a sound"),
    quiet: true,
  },
} as const satisfies Record<AvalonPushChannel, { name: string; description: string; quiet?: true }>;
