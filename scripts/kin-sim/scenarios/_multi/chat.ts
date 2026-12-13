// oxlint-disable effecttsgo/node-builtin-import -- fresh request IDs for invented chat traffic.
import * as NodeCrypto from "node:crypto";
import { KinChatHistoryResult } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { targetOf } from "../../capture/web-actions.ts";
import type { MultiScenario, View, Witness } from "../../multi/types.ts";
import type { SimHandle } from "../../types.ts";
import { actor, group, text } from "./access.ts";

export const sendMethod = "kin.messages.send";
const act = "kin.widgets.act";
const composer = 'css:textarea[aria-label^="Message "]';
const input = (view: View) => targetOf(view.page, composer);
const draft = (value: string): Witness => ({ target: composer, value, scroll: true });

export async function type(view: View, body: string) {
  await input(view).fill(body);
}

export async function send(view: View, body: string, exit = true) {
  const cursor = view.wire.cursor();
  await type(view, body);
  await input(view).press("Enter");
  const packet = await view.wire.request(sendMethod, cursor, {
    exit,
    match: (payload) => (payload as { body?: string }).body === body,
  });
  if (exit && !packet.exit?.ok) throw new Error("Chat send did not succeed");
  return packet;
}

const history = Schema.decodeUnknownSync(KinChatHistoryResult);
export async function sends(sim: SimHandle, chatId: string, body: string) {
  const result = history(
    await sim.rpc("owner", "kin.chat.history", {
      chatId,
      beforeSeq: Number.MAX_SAFE_INTEGER,
      limit: 100,
    }),
  );
  if (result.hasMore) throw new Error("The short restart chat overflowed its proof page");
  return result.messages.filter((message) => message.body === body);
}

export const chatScenarios: readonly MultiScenario[] = [
  {
    id: "send-while-typing",
    title: "A sent message arrives without clearing the other person's draft",
    async prepare(host) {
      const title = "Press proof handoff";
      const { chatId } = await group(host, title);
      const unsent = "I am still checking the print setup.";
      const sent = "The proofs are on the north desk.";
      const continued = unsent + " I will send the dimensions next.";
      return {
        actors: { a: actor("owner", chatId), b: actor("zoya", chatId) },
        phases: [
          { name: "both-reading", witness: { a: [text(title)], b: [text(title)] } },
          {
            name: "teammate-typing",
            b: async (view) => type(view, unsent),
            witness: { a: [text(title)], b: [draft(unsent)] },
          },
          {
            name: "message-arrives-during-draft",
            different: { actor: "b", anchor: text(sent) },
            a: async (view) => {
              await send(view, sent);
            },
            b: async (view) => {
              await type(view, continued);
            },
            witness: {
              a: [text(sent), { ...text(continued), hidden: true }],
              b: [text(sent), draft(continued)],
            },
          },
        ],
      };
    },
  },
  {
    id: "device-draft-isolation",
    title: "One person's draft stays on its device while the other device sends",
    async prepare(host) {
      const { chatId } = await group(host, "Device draft handoff");
      const sent = "Send this version from my other device.";
      const unsent = "Keep these private drafting notes here.";
      return {
        actors: { a: actor("owner", chatId), b: actor("owner", chatId) },
        phases: [
          {
            name: "local-draft-only",
            a: async (view) => type(view, unsent),
            witness: { a: [draft(unsent)], b: [draft("")] },
          },
          {
            name: "other-device-sent",
            different: { actor: "a", anchor: text(sent) },
            b: async (view) => {
              await send(view, sent);
            },
            witness: { a: [text(sent), draft(unsent)], b: [text(sent), draft("")] },
          },
          {
            name: "draft-survives-local-reload",
            a: async (view) => {
              await view.go(chatId);
            },
            witness: { a: [draft(unsent)], b: [draft("")] },
          },
        ],
      };
    },
  },
  {
    id: "device-read-mark",
    title: "Reading an unread message on one device clears the other device's inbox badge",
    async prepare(host) {
      const title = `Device read-mark check ${NodeCrypto.randomUUID().slice(0, 6)}`;
      const { chatId } = await group(host, title);
      const body = "The sizing proofs are ready for review.";
      const posted = (await host.sim.rpc("zoya", sendMethod, {
        chatId,
        body,
        clientMessageId: NodeCrypto.randomUUID(),
      })) as { seq: number };
      const unread = {
        target: `css:a[aria-label*="${title}"][aria-label*=" unread"]`,
        scroll: true,
      };
      const read = {
        target: `css:a[aria-label*="${title}"]:not([aria-label*=" unread"])`,
        scroll: true,
      };
      return {
        actors: { a: actor("owner", "home"), b: actor("owner", "home") },
        phases: [
          { name: "both-unread", witness: { a: [unread], b: [unread] } },
          {
            name: "opened-on-one-device",
            different: { actor: "b", anchor: read },
            a: async (view, session) => {
              const cursor = view.wire.cursor();
              await view.page.bringToFront();
              await targetOf(view.page, unread.target).filter({ visible: true }).first().click();
              const result = await view.wire.request("kin.messages.markRead", cursor, {
                exit: true,
                match: (payload) => {
                  const mark = payload as { seq: number; chatId: string };
                  return mark.chatId === chatId && mark.seq === posted.seq;
                },
              });
              if (!result.exit?.ok) throw new Error("Read mark was not accepted");
              session.note("marked-seq", posted.seq);
            },
            witness: { a: [text(body)], b: [read] },
          },
        ],
      };
    },
  },
  {
    id: "answer-same-card",
    title: "One choice wins while the other device has an answer in flight",
    async prepare({ sim }) {
      const nonce = NodeCrypto.randomUUID().slice(0, 6);
      const question = `Which press slot should we book? (sample ${nonce})`;
      const first = `Use the morning slot ${nonce}`;
      const second = `Use the afternoon slot ${nonce}`;
      const result = await sim.agentSay({
        agent: "chief",
        person: "owner",
        say: "Ask me before booking the press.",
        reply: "Please choose a slot for the proofs.",
        calls: [
          {
            name: "kin_ask",
            arguments: {
              question,
              answers: [{ label: first }, { label: second }],
            },
          },
        ],
        timeoutMs: 35_000,
      });
      const reply = result[0]?.response as
        | { error?: { message?: string }; result?: { isError?: boolean } }
        | undefined;
      if (
        result.length !== 1 ||
        result[0]?.error ||
        reply?.error ||
        reply?.result?.isError !== false
      )
        throw new Error(
          `Scripted agent did not post the card: ${reply?.error?.message ?? "tool refused"}`,
        );
      const choose = (value: string) => `button:${value}`;
      const answered = text(`You chose “${first}”.`);
      let pending: number;
      return {
        actors: { a: actor("owner", "chat:chief"), b: actor("owner", "chat:chief", true) },
        phases: [
          {
            name: "both-can-answer",
            witness: {
              a: [{ target: choose(first), scroll: true }],
              b: [{ target: choose(second), scroll: true }],
            },
          },
          {
            name: "second-answer-in-flight",
            b: async (view) => {
              view.wire.arm(act);
              pending = view.wire.cursor();
              await targetOf(view.page, choose(second)).click();
              await view.wire.request(act, pending);
            },
            witness: { a: [text(question)], b: [text(question)] },
          },
          {
            name: "one-answer-on-both-devices",
            different: { actor: "b", anchor: answered },
            a: async (view) => {
              const cursor = view.wire.cursor();
              await targetOf(view.page, choose(first)).click();
              if (!(await view.wire.request(act, cursor, { exit: true })).exit?.ok)
                throw new Error("Winning choice failed");
            },
            after: async (session) => {
              session.b.wire.release();
              const losing = await session.b.wire.request(act, pending, { exit: true });
              session.note("second-answer-exit", losing.exit);
              if (losing.exit?.ok || losing.exit?.reason !== "widget_changed")
                throw new Error("Second answer did not hit the already-answered guard");
            },
            witness: { a: [answered], b: [answered, { target: choose(second), hidden: true }] },
          },
        ],
      };
    },
  },
  {
    id: "agent-reply-two-viewers",
    title: "The scripted reply arrives for the same person on two devices",
    async prepare({ sim }) {
      const reply = `The sample sheets have been checked for handoff ${NodeCrypto.randomUUID().slice(0, 6)}.`;
      return {
        actors: { a: actor("owner", "chat:chief"), b: actor("owner", "chat:chief") },
        phases: [
          { name: "both-viewing-the-chat", witness: { a: [draft("")], b: [draft("")] } },
          {
            name: "both-see-scripted-reply",
            different: { actor: "b", anchor: text(reply) },
            a: async () => {
              await sim.agentSay({
                agent: "chief",
                person: "owner",
                say: "Check the sample sheets before handoff.",
                reply,
                timeoutMs: 35_000,
              });
            },
            witness: { a: [text(reply)], b: [text(reply)] },
          },
        ],
      };
    },
  },
];
