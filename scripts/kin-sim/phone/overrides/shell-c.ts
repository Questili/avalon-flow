import type { PhoneOverride } from "./chat-shell.ts";
import { chatRecipes } from "./shell-c/chat-scenes.ts";
import { at, badOrg, chief, hold, noAnswer, org, returnValue, waiting } from "./shell-c/recipe.ts";
import { marketingRecipes } from "./shell-c/marketing.ts";
import { ruleRecipes } from "./shell-c/rules.ts";
import { subscriptionRecipes } from "./shell-c/subscriptions.ts";
import { screenRecipes } from "./shell-c/screens.ts";
import { transitionRecipes } from "./shell-c/transitions.ts";
import { queueRecipes } from "./shell-c/waiting-queue.ts";
import { waitingRecipes } from "./shell-c/waiting.ts";
import { watchRecipes } from "./shell-c/watches.ts";

const subscriptions = org + "/subscriptions";

const recipes: Readonly<Record<string, PhoneOverride>> = {
  ...chatRecipes,
  ...marketingRecipes,
  ...ruleRecipes,
  ...screenRecipes,
  ...subscriptionRecipes,
  ...waitingRecipes,
  ...queueRecipes,
  ...transitionRecipes,
  ...watchRecipes,
  "subscriptions.bad-link": at(badOrg + "/subscriptions", "This link doesn't open Subscriptions"),
  "subscriptions.only-owner": at(subscriptions, "Money isn't open to you"),
  "subscriptions.failed": at(subscriptions, "Couldn't load subscriptions", {
    rules: [noAnswer("kin.work.lists")],
  }),
  "subscriptions.loading": at(subscriptions, "Loading subscriptions", {
    rules: [hold("kin.work.lists")],
  }),
  "subscriptions.none": at(subscriptions, "No subscriptions yet"),
  "sections.gate-refused": at(
    org + "/settings/sections",
    "The owner or a co-owner chooses the sections this company uses.",
  ),
  "sections.ready": at(org + "/settings/sections", "Turning one off hides it for everyone"),
  "waiting.empty": at(waiting, "Nothing is waiting on you."),
  "waiting.failed": at(waiting, "Retry"),
  "waiting.loading": at(waiting, "Loading Avalon Flow", { rules: [hold("kin.chats.subscribe")] }),
  "waiting.loading-slow": at(waiting, "This is taking longer than usual.", {
    rules: [hold("kin.chats.subscribe")],
    settle: { text: "This is taking longer than usual." },
  }),
  "waiting.no-identity": at(waiting, "You're not in Avalon Flow on this server yet"),
  "waiting.no-identity-teammate": at(waiting, "You're not on this team yet"),
  "waiting.unauthorized": at(waiting, "This phone can't read your chats"),
  "waiting.unauthorized-teammate": at(waiting, "Join with a new link"),
  "waiting.offline": at(waiting, "Avalon Flow is offline"),
  "intro.ready": at(chief, "What can you do?", {
    rules: [
      returnValue("kin.chat.subscribe", { _tag: "backlog", messages: [], widgets: [], lastSeq: 0 }),
    ],
  }),
  "notification.message": {
    unavailable: "The isolated host has no APNs delivery in the development simulator.",
  },
  "notification.approval": {
    unavailable: "The isolated host has no APNs delivery in the development simulator.",
  },
  "notification.choice": {
    unavailable: "The isolated host has no APNs delivery in the development simulator.",
  },
  "notification.deferral": {
    unavailable: "The isolated host has no APNs delivery in the development simulator.",
  },
  "notification.coalesced": {
    unavailable: "Requires multiple delivered APNs notifications for this installation.",
  },
  "notification.action-refused": {
    unavailable: "Requires a delivered interactive APNs notification to drive the native action.",
  },
  "notification.open-routes": {
    unavailable:
      "Opening a route directly would skip the requested OS notification tap; this fixture has no APNs delivery.",
  },
  "notification.cleared": {
    unavailable: "Requires a delivered notification in Notification Center to observe its removal.",
  },
  "push-watch.watching": {
    unavailable:
      "The push watch is background behavior, not an on-screen state; this development fixture has no APNs delivery.",
  },
  "update.updating": {
    unavailable: "The development client does not run the signed OTA update service.",
  },
};

export const shellCOverrides: Readonly<Record<string, PhoneOverride>> = Object.fromEntries(
  Object.entries(recipes).map(([id, recipe]) => ["phone." + id, recipe]),
);
