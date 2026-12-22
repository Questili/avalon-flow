import type {
  AvalonDeferralCardAction,
  AvalonPushCategory,
  AvalonPushChannel,
} from "@t3tools/contracts";

export interface AvalonNotificationAction {
  /**
   * For deferrals, the card's own `actionId`, so the button posts what the card would. For a
   * question, which of the push's `choices` it picks.
   */
  readonly identifier: "review" | AvalonDeferralCardAction | AvalonChoiceAnswer;
  readonly buttonTitle: string;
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

/** The buttons each `aps.category` shows. `avalon.message` has none: a tap opens the chat. */
export const AVALON_NOTIFICATION_CATEGORIES = {
  // New hosts never send this category; an old notification’s Review still opens Chats.
  "avalon.approval": [{ identifier: "review", buttonTitle: "Review", options: openAfterUnlock }],
  // Unlocked first, so the answer goes on this phone's own session, as a tap on the card would.
  "avalon.choice": [
    { identifier: "answer_1", buttonTitle: "Answer 1", options: openAfterUnlock },
    { identifier: "answer_2", buttonTitle: "Answer 2", options: openAfterUnlock },
  ],
  // The confirm card's only tap is Undo, which the card itself offers.
  "avalon.deferral.confirmed": [],
  "avalon.deferral.heads_up": [
    { identifier: "start_now", buttonTitle: "Start now", options: openAfterUnlock },
    { identifier: "monday", buttonTitle: "Monday", options: openAfterUnlock },
    {
      identifier: "cancel",
      buttonTitle: "Cancel",
      options: { ...openAfterUnlock, isDestructive: true },
    },
  ],
  "avalon.message": [],
} as const satisfies Record<AvalonPushCategory, ReadonlyArray<AvalonNotificationAction>>;

/**
 * Android's channels, named as the phone's settings list them, so each kind can be silenced. A
 * `quiet` one is low importance: listed, with no sound, banner or lit screen.
 */
export const AVALON_ANDROID_CHANNELS = {
  "avalon.messages": { name: "Messages", description: "Messages and updates in your chats" },
  "avalon.questions": {
    name: "Questions and decisions",
    description: "Questions and decisions waiting on you",
  },
  "avalon.briefs": { name: "Briefs", description: "Morning briefs, check-ins and summaries" },
  "avalon.account": { name: "Devices and security", description: "A new device" },
  "avalon.quiet": {
    name: "Quiet hours",
    description: "What arrives in your quiet hours, waiting without a sound",
    quiet: true,
  },
} as const satisfies Record<AvalonPushChannel, { name: string; description: string; quiet?: true }>;
