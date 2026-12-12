// oxlint-disable effecttsgo/node-builtin-import -- isolates the chat marker on each restart replay.
import * as NodeCrypto from "node:crypto";
import { targetOf } from "../../capture/web-actions.ts";
import type { MultiScenario, Phase, View } from "../../multi/types.ts";
import { actor, group, text } from "./access.ts";
import { send, sendMethod, sends } from "./chat.ts";

async function dismissChatToast(view: View) {
  const dismiss = targetOf(view.page, "button:Dismiss notification")
    .filter({ visible: true })
    .first();
  if (await dismiss.isVisible()) await dismiss.click();
}

function restart(inFlight: boolean): MultiScenario {
  return {
    id: inFlight ? "restart-send-in-flight" : "restart-idle",
    title: inFlight
      ? "Restart after Send committed but before its reply arrived"
      : "Restart with both browsers open and idle",
    async prepare(host) {
      const title = `${inFlight ? "Proofs in flight" : "Print desk check-in"} ${NodeCrypto.randomUUID().slice(0, 6)}`;
      const { chatId } = await group(host, title);
      await host.sim.rpc("owner", sendMethod, {
        chatId,
        body: "This handoff was open before the restart.",
        clientMessageId: NodeCrypto.randomUUID(),
      });
      const waiting = `The print desk will pick up these copies ${NodeCrypto.randomUUID().slice(0, 6)}.`;
      const final = `We can see the recovered handoff ${NodeCrypto.randomUUID().slice(0, 6)}.`;
      const historyRow = { target: `css:a[aria-label*="${title}"]`, scroll: true };
      const offline = text("Offline. Showing the last update.");
      const phases: Phase[] = [
        { name: "both-connected", witness: { a: [text(title)], b: [historyRow] } },
      ];
      if (inFlight)
        phases.push({
          name: "committed-without-ack",
          before: async ({ sim }) => {
            await sim().clock(0);
            await sim().setRules([
              {
                id: "hold-send-reply",
                match: { method: sendMethod, payloadContains: { body: waiting } },
                action: { kind: "delay", ms: 1_000 },
              },
            ]);
          },
          a: async (view, session) => {
            const request = await send(view, waiting, false);
            // The other browser seeing the sent body means it committed, without relying on sleeps
            // or on the unacknowledged browser's optimistic outbox row.
            await targetOf(session.b.page, `css:a[aria-label*="${waiting}"]`)
              .filter({ visible: true })
              .first()
              .waitFor();
            if (request.exit || (await sends(session.sim(), chatId, waiting)).length !== 1)
              throw new Error("Expected one durable send and no exit on the sending browser");
            session.note("before-restart", { durableCount: 1, exitReceived: false });
            await dismissChatToast(session.b);
          },
          witness: {
            a: [text(waiting)],
            b: [{ target: `css:a[aria-label*="${waiting}"]`, scroll: true }],
          },
        });
      phases.push(
        {
          name: "host-stopped",
          different: { actor: "b", anchor: offline },
          after: async ({ a, b, stopHost, note }) => {
            const prior = [a.wire.closed(), b.wire.closed()];
            stopHost();
            await Promise.all([a.wire.waitClose(prior[0]!), b.wire.waitClose(prior[1]!)]);
            note("both-sockets-closed", true);
            if (inFlight) await dismissChatToast(b);
          },
          witness: { a: [text(inFlight ? waiting : title)], b: [offline, historyRow] },
        },
        {
          name: "same-pages-reconnected",
          before: async ({ startHost, b }) => {
            await startHost();
            await targetOf(b.page, offline.target)
              .first()
              .waitFor({ state: "hidden", timeout: 40_000 });
          },
          a: async (view) => {
            await view.page.bringToFront();
            // Wait for the client to clear its own offline status, not a fixed restart delay.
            await targetOf(view.page, 'css:textarea[aria-label^="Message "]').waitFor();
          },
          witness: {
            a: [text(inFlight ? waiting : title)],
            b: [historyRow, { ...offline, hidden: true }],
          },
        },
        {
          name: "other-device-receives-after-restart",
          different: { actor: "b", anchor: text(final) },
          b: async (view) => {
            await view.go(chatId);
            await targetOf(view.page, `text:${title}`).first().waitFor();
          },
          a: async (view) => {
            await send(view, final);
          },
          after: async (session) => {
            if (inFlight && (await sends(session.sim(), chatId, waiting)).length !== 1)
              throw new Error("The original send was lost or duplicated across restart");
            session.note("after-restart-original-count", inFlight ? 1 : null);
          },
          witness: { a: [text(final)], b: [text(final)] },
        },
      );
      return { actors: { a: actor("owner", chatId), b: actor("zoya", "home") }, phases };
    },
  };
}

async function paint(view: View) {
  return await view.page.evaluate(() => ({
    paints: performance
      .getEntriesByType("paint")
      .map(({ name, startTime }) => ({ name, atMs: startTime })),
    observedAtMs: performance.now(),
    resourceEntries: performance.getEntriesByType("resource").length,
  }));
}

const coldStart: MultiScenario = {
  id: "cold-vs-warm",
  title: "A fresh and a warmed browser start on the same paced inbox",
  async prepare(host) {
    const title = `Cold start press desk ${NodeCrypto.randomUUID().slice(0, 6)}`;
    const { chatId } = await group(host, title);
    await host.sim.rpc("owner", sendMethod, {
      chatId,
      body: "The press notes are ready.",
      clientMessageId: NodeCrypto.randomUUID(),
    });
    const inbox = "kin.chats.subscribe";
    const row = { target: `css:a[aria-label*="${title}"]`, scroll: true };
    const skeleton = { target: "role:status:Loading chats" };
    return {
      actors: { a: { person: "owner" }, b: actor("owner", "home") },
      phases: [
        {
          name: "cold-skeleton-with-warm-reference",
          before: async ({ a, b, sim, note }) => {
            const state = await a.page.context().storageState({ indexedDB: true });
            if (
              a.page.url() !== "about:blank" ||
              state.origins.length !== 0 ||
              state.cookies.length === 0
            )
              throw new Error(
                "Cold profile must have only a new session cookie, no document storage",
              );
            await targetOf(b.page, row.target).filter({ visible: true }).first().waitFor();
            await sim().clock(0);
            await sim().setRules([
              {
                id: "slow-inbox",
                match: { method: inbox },
                action: { kind: "bandwidth", bytesPerSecond: 25_000 },
              },
            ]);
            note("cold-storage", "no origins; fresh browser-session cookie only");
          },
          a: async (view) => {
            await view.go("home");
          },
          after: async ({ a, b, sim, note }) => {
            await targetOf(a.page, skeleton.target).waitFor();
            if (!(await sim().state()).ruleHits?.["slow-inbox"])
              throw new Error("The slow inbox fault was not exercised");
            note("cold-before-rows", await paint(a));
            note("warm-reference", await paint(b));
          },
          witness: { a: [skeleton, { ...row, hidden: true }], b: [row] },
        },
        {
          name: "cold-ready-warm-reload",
          different: { actor: "a", anchor: row },
          a: async (_view, { sim }) => {
            await sim().clock(1);
          },
          b: async (view) => {
            await view.page.reload({ waitUntil: "domcontentloaded" });
          },
          witness: { a: [row], b: [row] },
          after: async ({ a, b, note }) => {
            await Promise.all(
              [a, b].map((view) =>
                targetOf(view.page, row.target).filter({ visible: true }).first().waitFor(),
              ),
            );
            note("cold-ready", await paint(a));
            note("warm-reload-ready", await paint(b));
          },
        },
      ],
    };
  },
};

export const recovery = [restart(false), restart(true), coldStart] as const;
