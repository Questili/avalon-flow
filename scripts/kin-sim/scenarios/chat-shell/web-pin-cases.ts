import { delay, hang, inbox, printableGroup, reject, replace, toChat, webCase } from "./fixture.ts";
import type { SimHandle } from "./types.local.ts";

const pin = (id: string) => "web.chat-pins-strip." + id;
const view = (id: string) => "web.kin-chat." + id;
const pickPin = (id: string) => "web.pin-to-chat-dialog." + id;
const tap = (target: string) => ({ do: "tap", target }) as const;
const unpinnedGroup = (sim: SimHandle) =>
  printableGroup(sim, "Paper sample exchange").then((id) => toChat(sim, id));

const taskRoute = async (sim: SimHandle) => (await toChat(sim, "tasks")) + "?task=W-1";
const openPinDialog = [tap('css:button[aria-label="More"]'), tap("Pin to a chat")];
const pickChief = [...openPinDialog, tap('css:[role="dialog"] button:has-text("Chief of staff")')];

async function seedPin(sim: SimHandle, count: 1 | 2) {
  const chatId = await printableGroup(
    sim,
    count === 1 ? "Printer proofs and one pin" : "Printer proofs and two pins",
  );
  await sim.rpc("owner", "kin.chat.pin", { chatId, key: "W-1" });
  if (count === 2) await sim.rpc("owner", "kin.chat.pin", { chatId, key: "W-2" });
  return toChat(sim, chatId);
}
export const pinCases = {
  "pin-strip-empty": webCase(
    "pin-strip-empty",
    "No pinned strip on a chat without pins",
    [pin("empty-supported-strip-count-0-strip-first-null")],
    { text: "No messages yet" },
    {
      setup: unpinnedGroup,
      rules: [replace("kin.chat.pins", { pins: [] })],
    },
  ),
  "pin-strip-one": webCase(
    "pin-strip-one",
    "One task pinned under the chat title",
    [
      pin("empty-supported-strip-count-0-strip-first-null.one"),
      pin("first-run-firstopens-null"),
      pin("loading-strip-more-null"),
      view("variant-pinsready"),
    ],
    { label: "Show pinned item" },
    { setup: (sim) => seedPin(sim, 1) },
  ),
  "pin-strip-menu": webCase(
    "pin-strip-menu",
    "Two pinned tasks, each with an unpin action",
    [
      pin("popover-kin-pins-copy-sheettitle"),
      pin("variant-opens-null"),
      pin("variant-item-canunpin"),
    ],
    { css: 'button[aria-label^="Unpin "]' },
    { setup: (sim) => seedPin(sim, 2), steps: [tap('css:[aria-label="Show all 2 pinned items"]')] },
  ),
  "pin-strip-unpin-failed": webCase(
    "pin-strip-unpin-failed",
    "Unpin fails while the pinned task stays visible",
    [pin("failed-asyncresult-isfailure-outcome")],
    { text: "The pinned task couldn't be removed." },
    {
      setup: (sim) => seedPin(sim, 2),
      rules: [reject("kin.chat.unpin", "invalid_state", "The pinned task couldn't be removed.")],
      steps: [
        tap('css:[aria-label="Show all 2 pinned items"]'),
        tap('css:button[aria-label^="Unpin "]'),
      ],
    },
  ),
  "pin-dialog-loading": webCase(
    "pin-dialog-loading",
    "Pin picker opened while waiting for chat destinations",
    [
      pickPin("dialog-kin-pins-copy-pintochat"),
      pickPin("loading-chats-null"),
      pickPin("loading-kin-pins-copy-loadingchats"),
    ],
    { text: "Loading chats…" },
    { setup: taskRoute, steps: openPinDialog, rules: [hang(inbox)] },
  ),
  "pin-dialog-pending": webCase(
    "pin-dialog-pending",
    "Pinning a task is in progress",
    [pickPin("pending"), pickPin("loading")],
    { css: '[role="dialog"] button:disabled:has-text("Chief of staff")' },
    { setup: taskRoute, steps: pickChief, rules: [delay("kin.chat.pin")] },
  ),
  "pin-dialog-failed": webCase(
    "pin-dialog-failed",
    "Pinning fails and the destination picker stays open",
    [pickPin("failed-asyncresult-isfailure-outcome"), pickPin("banner-error")],
    { text: "The task wasn't pinned." },
    {
      setup: taskRoute,
      steps: pickChief,
      rules: [reject("kin.chat.pin", "invalid_state", "The task wasn't pinned.")],
    },
  ),
  "pin-dialog-success": webCase(
    "pin-dialog-success",
    "Pinning finishes and names the destination",
    [pickPin("toast-success-kin-pins-copy-pinnedto")],
    { text: "Pinned to Chief of staff." },
    { setup: taskRoute, steps: pickChief },
  ),
} as const;
