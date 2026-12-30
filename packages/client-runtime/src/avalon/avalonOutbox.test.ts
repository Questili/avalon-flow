// oxlint-disable effecttsgo/global-date -- Fixtures build ISO times relative to a fixed clock.
import {
  AuthOrchestrationOperateScope,
  EnvironmentAuthorizationError,
} from "@t3tools/contracts/auth";
import {
  AvalonChatError,
  AvalonChatId,
  AvalonOrgId,
  AvalonPersonId,
  type AvalonMessage,
  type AvalonMessageId,
  type AvalonOrgsListResult,
} from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it, vi } from "vite-plus/test";

import { PrimaryConnectionTarget } from "../connection/model.ts";
import type { EnvironmentPresentation } from "../connection/presentation.ts";
import { EnvironmentRegistry } from "../connection/registry.ts";
import * as runtimeState from "../state/runtime.ts";
import { AVALON_FIXTURE_CHAT_ID, makeAvalonFixtureMessages } from "./avalonChatFixtures.ts";
import {
  classifyAvalonSendFailure,
  createAvalonOutbox,
  AVALON_MESSAGE_MAX_LENGTH,
  AVALON_OUTBOX_STUCK_MS,
  avalonMessageEdit,
  avalonOutboxRetractable,
  avalonPendingStatus,
  avalonUndelivered,
  splitAvalonOutbox,
  type AvalonOutboxEntry,
  type AvalonOutboxRecord,
  type AvalonOutboxStorage,
  type AvalonSendOutcome,
} from "./avalonOutbox.ts";
import { createAvalonOutboxDelivery } from "./avalonOutboxDelivery.ts";
import { createAvalonOutboxRetry } from "./avalonOutboxRetry.ts";

const ENV = "env-avalon" as EnvironmentId;
const CHAT = AVALON_FIXTURE_CHAT_ID;
const ownTemplate = makeAvalonFixtureMessages(1)[0]!;

/** The host's dedupe: one row per `clientMessageId`, and a repeat returns the first row. */
function makeHost() {
  const rows = new Map<string, AvalonMessage>();
  let online = false;
  let dropReplies = false;
  let refuse: string | null = null;
  // Answers a test scripts by hand, before the host's own; undefined falls through.
  let scripted: () => AvalonSendOutcome | undefined = () => undefined;
  const calls: string[] = [];
  const send = async (record: AvalonOutboxRecord): Promise<AvalonSendOutcome> => {
    calls.push(record.clientMessageId);
    const answer = scripted();
    if (answer !== undefined) return answer;
    if (!online) return { _tag: "offline" };
    if (refuse !== null) return { _tag: "rejected", message: refuse };
    let row = rows.get(record.clientMessageId);
    if (row === undefined) {
      row = {
        ...ownTemplate,
        messageId: `m${rows.size + 1}` as AvalonMessageId,
        seq: rows.size + 1,
        body: record.body,
        clientMessageId: record.clientMessageId,
      };
      rows.set(record.clientMessageId, row);
    }
    // The row committed but the reply never made it back.
    return dropReplies ? { _tag: "offline" } : { _tag: "sent", message: row };
  };
  return {
    rows,
    calls,
    send,
    setOnline: (value: boolean) => void (online = value),
    setDropReplies: (value: boolean) => void (dropReplies = value),
    setRefuse: (value: string | null) => void (refuse = value),
    answerWith: (next: () => AvalonSendOutcome | undefined) => void (scripted = next),
  };
}

function makeStorage(initial: string | null = null) {
  let payload: string | null = initial;
  const storage: AvalonOutboxStorage = {
    load: async () => payload,
    save: async (next) => void (payload = next),
  };
  return { storage, saved: () => (payload === null ? [] : JSON.parse(payload).entries) };
}

function setup(
  host = makeHost(),
  disk = makeStorage(),
  send: (record: AvalonOutboxRecord) => Promise<AvalonSendOutcome> = host.send,
  extra: {
    readonly maxEntries?: number;
    readonly warn?: (message: string) => void;
    readonly makeId?: () => string;
  } = {},
) {
  let id = 0;
  // Who this phone's session on the host is; undefined until the host has said.
  let person: string | null | undefined = "person-meera";
  const registry = AtomRegistry.make();
  const outbox = createAvalonOutbox({
    registry,
    storage: disk.storage,
    send,
    identity: () => person,
    makeId: () => `client-${++id}`,
    now: () => new Date("2026-11-08T09:00:00.000Z"),
    ...extra,
  });
  const chat = () => registry.get(outbox.chatAtom(ENV, CHAT));
  const full = () => registry.get(outbox.fullAtom(ENV));
  const pairAs = (next: string | null | undefined) => void (person = next);
  return { host, disk, outbox, chat, full, pairAs };
}

describe("avalonOutbox", () => {
  it("sends a message written offline once the host reconnects, and only once", async () => {
    const { host, disk, outbox, chat } = setup();
    await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Ship it" });
    await outbox.deliver(ENV);
    expect(chat().map((entry) => entry.state)).toEqual(["waiting"]);
    expect(disk.saved()).toHaveLength(1);

    host.setOnline(true);
    await outbox.deliver(ENV);
    await outbox.deliver(ENV);
    expect([...host.rows.values()].map((row) => row.body)).toEqual(["Ship it"]);
    expect(chat().map((entry) => [entry.state, entry.sent?.messageId])).toEqual([["sent", "m1"]]);
    expect(disk.saved()).toEqual([]);
  });

  it("keeps the message a reply answers across a restart and sends it with the reply", async () => {
    const host = makeHost();
    const disk = makeStorage();
    const first = setup(host, disk);
    const replyTo = "m-asked" as AvalonMessageId;
    await first.outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Yes, Friday", replyTo });
    await first.outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Plain", replyTo: null });
    expect(disk.saved().map((entry: AvalonOutboxRecord) => entry.replyTo)).toEqual([
      replyTo,
      undefined,
    ]);

    const sent: Array<AvalonOutboxRecord> = [];
    const second = setup(host, disk, (record) => {
      sent.push(record);
      return host.send(record);
    });
    await second.outbox.load();
    host.setOnline(true);
    await second.outbox.deliver(ENV);
    expect(sent.map((record) => [record.body, record.replyTo])).toEqual([
      ["Yes, Friday", replyTo],
      ["Plain", undefined],
    ]);
  });

  it("resends a send whose reply was lost under the same id, so the host keeps one row", async () => {
    const { host, outbox, chat } = setup();
    host.setOnline(true);
    host.setDropReplies(true);
    await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Hello" });
    await outbox.deliver(ENV);
    expect(chat()[0]?.state).toBe("waiting");

    host.setDropReplies(false);
    await outbox.deliver(ENV);
    expect(host.calls).toEqual(["client-1", "client-1"]);
    expect(host.rows.size).toBe(1);
    expect(chat()[0]?.sent?.messageId).toBe("m1");
  });

  it("resends after an app restart mid-send, and the host still keeps one row", async () => {
    const host = makeHost();
    const disk = makeStorage();
    host.setOnline(true);
    // The first app commits the row on the host, then dies before the reply lands.
    const first = setup(host, disk, (record) => {
      void host.send(record);
      return new Promise(() => {});
    });
    await first.outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Before restart" });
    void first.outbox.deliver(ENV);
    // Claimed on disk before the host sees it.
    await vi.waitFor(() => expect(first.chat()[0]?.state).toBe("sending"));
    expect(disk.saved()).toHaveLength(1);

    const second = setup(host, disk);
    await second.outbox.load();
    expect(second.chat().map((entry) => [entry.clientMessageId, entry.state])).toEqual([
      ["client-1", "waiting"],
    ]);
    await second.outbox.deliver(ENV);
    expect(host.rows.size).toBe(1);
    expect(second.chat()[0]?.state).toBe("sent");
    expect(disk.saved()).toEqual([]);
  });

  it("never sends or shows a removed person's queued messages to whoever joins next", async () => {
    const { host, disk, outbox, chat, pairAs } = setup();
    // One written before the host said who this is, one after.
    pairAs(undefined);
    await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Meera's first" });
    pairAs("person-meera");
    await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Meera's second" });
    // Her access ends: the phone drops the company, its outbox first (`avalonDropCompanies`).
    await outbox.clearEnvironment(ENV);
    // Dev joins on the same phone. The device cache went too, so it can't tell the person changed.
    pairAs("person-dev");
    await outbox.syncIdentity(ENV, "person-dev", false);
    host.setOnline(true);
    await outbox.deliver(ENV);
    expect(host.calls).toEqual([]);
    expect(chat()).toEqual([]);
    expect(disk.saved()).toEqual([]);
  });

  it("sends an unsent message only as the person who wrote it, across a re-pair", async () => {
    const legacy = {
      environmentId: ENV,
      chatId: CHAT,
      clientMessageId: "client-old",
      body: "Written before authors were kept",
      createdAt: "2026-11-08T08:00:00.000Z",
      error: null,
    };
    for (const changed of [true, false]) {
      const { host, disk, outbox, chat, pairAs } = setup(
        makeHost(),
        makeStorage(JSON.stringify({ version: 1, entries: [legacy] })),
      );
      await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Meera's draft" });
      host.setOnline(true);
      // Re-paired as Dev: nothing goes out until the host says who this session is.
      pairAs(undefined);
      await outbox.deliver(ENV);
      pairAs("person-dev");
      await outbox.deliver(ENV);
      expect(host.calls).toEqual([]);

      await outbox.syncIdentity(ENV, "person-dev", changed);
      await outbox.deliver(ENV);
      if (changed) {
        // Dev changed places with Meera: neither her message nor the unowned one is his to send.
        expect(chat()).toEqual([]);
        expect(disk.saved()).toEqual([]);
        expect(host.calls).toEqual([]);
      } else {
        // The person never changed, so the unowned one was this session's and is Dev's now;
        // Meera's authored entry stays hidden from Dev until Meera signs back in.
        expect(host.calls).toEqual(["client-old"]);
        expect(chat().map((entry) => [entry.clientMessageId, entry.state])).toEqual([
          ["client-old", "sent"],
        ]);
        pairAs("person-meera");
        await outbox.deliver(ENV);
        expect(host.calls).toEqual(["client-old", "client-1"]);
        expect(chat().map((entry) => [entry.clientMessageId, entry.state])).toEqual([
          ["client-1", "sent"],
        ]);
      }
    }
  });

  it("shows a duplicate ack and the stream's echo as one message", async () => {
    const { host, outbox, chat } = setup();
    host.setOnline(true);
    host.setDropReplies(true);
    await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Once" });
    await outbox.deliver(ENV);
    const echoed = [...host.rows.values()];

    // Two reconnect triggers at once: the second waits behind the first, nothing is sent twice.
    host.setDropReplies(false);
    await Promise.all([outbox.deliver(ENV), outbox.deliver(ENV)]);
    expect(host.calls).toEqual(["client-1", "client-1"]);
    const ack = chat()[0]!.sent!;
    expect(ack).toEqual(echoed[0]);

    // Settled entries are never sent again.
    await outbox.deliver(ENV);
    expect(host.calls).toHaveLength(2);

    expect(splitAvalonOutbox(chat(), [])).toEqual({ acked: [ack], pending: [], echoed: [] });
    expect(splitAvalonOutbox(chat(), echoed)).toEqual({
      acked: [],
      pending: [],
      echoed: ["client-1"],
    });
  });

  it("settles a send the stream carries by clientMessageId, even with its reply lost", async () => {
    const { host, disk, outbox, chat } = setup();
    host.setOnline(true);
    host.setDropReplies(true);
    await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Once" });
    await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Twice" });
    await outbox.deliver(ENV);
    expect(chat().map((entry) => entry.state)).toEqual(["waiting", "waiting"]);

    // The host holds only the first; the second is still pending.
    const streamed = [host.rows.get("client-1")!];
    const split = splitAvalonOutbox(chat(), streamed);
    expect(split).toMatchObject({ acked: [], echoed: ["client-1"] });
    expect(split.pending.map((entry) => entry.clientMessageId)).toEqual(["client-2"]);

    outbox.forgetEchoed(new Set(split.echoed));
    await outbox.flushWrites();
    expect(chat().map((entry) => entry.clientMessageId)).toEqual(["client-2"]);
    expect(disk.saved().map((entry: AvalonOutboxRecord) => entry.clientMessageId)).toEqual([
      "client-2",
    ]);
    host.setDropReplies(false);
    host.calls.length = 0;
    await outbox.deliver(ENV);
    expect(host.calls).toEqual(["client-2"]);
  });

  it("fails a refused send for good: kept across a restart, never resent, editable", async () => {
    const host = makeHost();
    const disk = makeStorage();
    host.setOnline(true);
    host.setRefuse("over the limit");
    const first = setup(host, disk);
    await first.outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Nope" });
    await first.outbox.deliver(ENV);
    expect(first.chat().map((entry) => [entry.state, entry.error])).toEqual([
      ["failed", "over the limit"],
    ]);

    const second = setup(host, disk);
    await second.outbox.load();
    host.setRefuse(null);
    await second.outbox.deliver(ENV);
    expect(second.chat()[0]?.state).toBe("failed");
    expect(host.calls).toEqual(["client-1"]);

    // Edit takes the body back and drops the entry, so the same id never goes out again.
    expect(await second.outbox.discard("client-1")).toBe("Nope");
    expect(second.chat()).toEqual([]);
    expect(disk.saved()).toEqual([]);
  });

  it("waits, not fails, when a send gets no reply, then resends under the same id", async () => {
    vi.useFakeTimers();
    try {
      const host = makeHost();
      host.setOnline(true);
      let hang = true;
      const { outbox, chat } = setup(host, makeStorage(), (record) =>
        hang ? new Promise(() => {}) : host.send(record),
      );
      await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Hello?" });
      const delivery = outbox.deliver(ENV);
      await vi.advanceTimersByTimeAsync(29_999);
      expect(chat()[0]?.state).toBe("sending");
      await vi.advanceTimersByTimeAsync(1);
      await delivery;
      expect(chat()[0]?.state).toBe("waiting");

      hang = false;
      await outbox.deliver(ENV);
      expect(chat()[0]?.state).toBe("sent");
      expect(host.calls).toEqual(["client-1"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops saying Sending… once a send times out, and fails it when the refusal comes late", async () => {
    vi.useFakeTimers();
    try {
      const host = makeHost();
      host.setOnline(true);
      // The host answers only after the page gave up waiting, and it refuses.
      let answer: (outcome: AvalonSendOutcome) => void = () => {};
      const { outbox, chat } = setup(
        host,
        makeStorage(),
        () => new Promise((resolve) => (answer = resolve)),
      );
      await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Invented note" });
      const delivery = outbox.deliver(ENV);
      await vi.advanceTimersByTimeAsync(30_000);
      await delivery;
      const now = Date.parse("2026-11-08T09:00:31.000Z");
      // Connected, nothing in flight: the row says it wasn't sent and offers Try again.
      expect(avalonPendingStatus(chat()[0]!, true, now)).toEqual({
        kind: "stuck",
        text: "Not sent yet",
      });

      answer({ _tag: "rejected", message: "you can't post here" });
      await vi.advanceTimersByTimeAsync(0);
      expect(chat()[0]?.state).toBe("failed");
      expect(avalonPendingStatus(chat()[0]!, true, now).text).toBe("Not sent: you can't post here");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a newer try's message when an older try's refusal comes late, and its ack posts it", async () => {
    vi.useFakeTimers();
    try {
      const host = makeHost();
      host.setOnline(true);
      // Try 1 hangs past the timeout; try 2 is still in flight when try 1's refusal arrives.
      const answers: Array<(outcome: AvalonSendOutcome) => void> = [];
      const { outbox, chat } = setup(
        host,
        makeStorage(),
        () => new Promise((resolve) => void answers.push(resolve)),
      );
      await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Invented note" });
      const first = outbox.deliver(ENV);
      await vi.advanceTimersByTimeAsync(30_000);
      await first;
      const second = outbox.deliver(ENV);
      await vi.advanceTimersByTimeAsync(0);
      expect(chat()[0]?.state).toBe("sending");

      answers[0]!({ _tag: "rejected", message: "you can't post here" });
      await vi.advanceTimersByTimeAsync(0);
      // Try 2 may still post: no Edit or Delete, still on its way.
      expect(chat()[0]?.state).toBe("sending");
      expect(avalonOutboxRetractable(chat()[0]!)).toBe(false);

      answers[1]!(await host.send(chat()[0]!));
      await second;
      expect(chat()[0]?.state).toBe("sent");
    } finally {
      vi.useRealTimers();
    }
  });

  it("posts a message when an older try's ack comes late while a newer try is out", async () => {
    vi.useFakeTimers();
    try {
      const host = makeHost();
      host.setOnline(true);
      const answers: Array<(outcome: AvalonSendOutcome) => void> = [];
      const { outbox, chat } = setup(
        host,
        makeStorage(),
        () => new Promise((resolve) => void answers.push(resolve)),
      );
      await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Invented note" });
      const first = outbox.deliver(ENV);
      await vi.advanceTimersByTimeAsync(30_000);
      await first;
      void outbox.deliver(ENV);
      await vi.advanceTimersByTimeAsync(0);
      answers[0]!(await host.send(chat()[0]!));
      await vi.advanceTimersByTimeAsync(0);
      expect(chat()[0]?.state).toBe("sent");
    } finally {
      vi.useRealTimers();
    }
  });

  it("says not sent yet, not Sending…, for a tried send read back after a restart", async () => {
    const host = makeHost();
    const disk = makeStorage();
    // The send is handed over only once the tried mark is on disk.
    let handed: () => void = () => {};
    const handedOver = new Promise<void>((resolve) => (handed = resolve));
    const first = setup(host, disk, () => {
      handed();
      return new Promise(() => {});
    });
    await first.outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Invented note" });
    void first.outbox.deliver(ENV);
    await handedOver;
    await first.outbox.flushWrites();
    const second = setup(host, disk);
    await second.outbox.load();
    const now = Date.parse("2026-11-08T09:00:40.000Z");
    expect(avalonPendingStatus(second.chat()[0]!, true, now).kind).toBe("stuck");
  });

  it("says not sent, not Sending…, after a send the host couldn't take, until it tries again", async () => {
    const host = makeHost();
    host.setOnline(true);
    let busy = true;
    const { outbox, chat } = setup(host, makeStorage(), (record) =>
      busy ? Promise.resolve({ _tag: "offline" }) : host.send(record),
    );
    await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Invented note" });
    await outbox.deliver(ENV);
    const now = Date.parse("2026-11-08T09:00:05.000Z");
    expect(avalonPendingStatus(chat()[0]!, true, now).kind).toBe("stuck");
    // Offline, it waits for the connection as before.
    expect(avalonPendingStatus(chat()[0]!, false, now).kind).toBe("waiting");
    busy = false;
    await outbox.deliver(ENV);
    expect(chat()[0]?.state).toBe("sent");
  });

  it("can't take back a send that timed out, even after a restart: the host may hold it", async () => {
    vi.useFakeTimers();
    try {
      const host = makeHost();
      const disk = makeStorage();
      host.setOnline(true);
      // The host commits the row; the reply never arrives.
      const first = setup(host, disk, (record) => {
        void host.send(record);
        return new Promise(() => {});
      });
      await first.outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Maybe posted" });
      expect(avalonOutboxRetractable(first.chat()[0]!)).toBe(true);
      const delivery = first.outbox.deliver(ENV);
      await vi.advanceTimersByTimeAsync(30_000);
      await delivery;
      expect(first.chat()[0]?.state).toBe("waiting");
      expect(avalonOutboxRetractable(first.chat()[0]!)).toBe(false);
      expect(await first.outbox.discard("client-1")).toBeNull();

      const second = setup(host, disk);
      await second.outbox.load();
      expect(avalonOutboxRetractable(second.chat()[0]!)).toBe(false);
      expect(await second.outbox.discard("client-1")).toBeNull();
      await second.outbox.deliver(ENV);
      expect(second.chat()[0]?.state).toBe("sent");
      expect(host.rows.size).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("sends at once when the host comes back on a new session, with the backoff reset", async () => {
    vi.useFakeTimers();
    try {
      const { host, outbox } = setup();
      const retry = createAvalonOutboxRetry({
        deliver: (fresh) => outbox.deliverConnected(() => new Set([ENV]), fresh),
        isForeground: () => true,
      });
      const connect = (session: number) => retry.sessionsChanged(new Set([`${ENV}:${session}`]));
      await connect(1);
      // Connected but failing: each queued send tries once, and the retries back off to a minute.
      for (const body of ["one", "two", "three"]) {
        await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body });
        await retry.run();
      }
      await vi.advanceTimersByTimeAsync(5_000 + 10_000 + 20_000 + 40_000);
      expect(host.calls.length).toBe(3 + 4);

      // The host restarts on a new session, read as connected throughout. Nothing waits out
      // the minute.
      host.setOnline(true);
      await connect(2);
      expect([...host.rows.values()].map((row) => row.body)).toEqual(["one", "two", "three"]);
      expect(host.calls.length).toBe(7 + 3);

      // Failing again starts over at 5 s.
      host.setOnline(false);
      await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "four" });
      await retry.run();
      const calls = host.calls.length;
      await vi.advanceTimersByTimeAsync(4_999);
      expect(host.calls.length).toBe(calls);
      await vi.advanceTimersByTimeAsync(1);
      expect(host.calls.length).toBe(calls + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the readable entries of a damaged file and warns", async () => {
    const good = {
      environmentId: ENV,
      chatId: CHAT,
      clientMessageId: "client-7",
      body: "Survivor",
      createdAt: "2026-11-08T09:00:00.000Z",
      error: null,
    };
    const warnings: string[] = [];
    const disk = makeStorage(
      JSON.stringify({ version: 1, entries: [{ clientMessageId: 3 }, good, "junk"] }),
    );
    const { outbox, chat } = setup(makeHost(), disk, undefined, {
      warn: (message) => void warnings.push(message),
    });
    await outbox.load();
    expect(chat().map((entry) => [entry.clientMessageId, entry.state])).toEqual([
      ["client-7", "waiting"],
    ]);
    expect(warnings).toEqual(["[avalon-outbox] skipped corrupt entries"]);
    // An older build wrote no `attempted`, even mid-send, so it may be posted: no Delete.
    expect(avalonOutboxRetractable(chat()[0]!)).toBe(false);
  });

  it("queues a long message whole, past the 16,000 characters it once refused", async () => {
    const { outbox, chat } = setup(makeHost(), makeStorage());
    const long = "Invented notes from the site visit. ".repeat(1500);
    expect(long.length).toBeGreaterThan(16_000);
    expect(await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: long })).not.toEqual({
      _tag: "too_long",
    });
    expect(chat().map((entry) => entry.body)).toEqual([long]);
  });

  it("refuses a body over the limit and a send past the cap, queuing neither", async () => {
    const { host, outbox, chat, full } = setup(makeHost(), makeStorage(), undefined, {
      maxEntries: 2,
    });
    const long = "x".repeat(AVALON_MESSAGE_MAX_LENGTH + 1);
    expect(await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: long })).toEqual({
      _tag: "too_long",
    });
    await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "one" });
    expect(full()).toBe(false);
    await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "two" });
    // Full before the next send is tried, so the composer can disable Send up front.
    expect(full()).toBe(true);
    expect(await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "three" })).toEqual({
      _tag: "full",
    });
    expect(chat().map((entry) => entry.body)).toEqual(["one", "two"]);
    await outbox.discard(chat()[0]!.clientMessageId);
    expect(full()).toBe(false);
    // A sent message waiting for its echo no longer counts toward the cap.
    host.setOnline(true);
    await outbox.deliver(ENV);
    await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "three" });
    expect(chat().map((entry) => entry.state)).toEqual(["sent", "waiting"]);
    expect(full()).toBe(false);
  });

  it("says whether a queued message is on disk, so a box keeps words this device never kept", async () => {
    const disk = makeStorage();
    let full = true;
    const failing = {
      ...disk,
      storage: {
        ...disk.storage,
        save: (next: string) =>
          full ? Promise.reject(new Error("disk full")) : disk.storage.save(next),
      },
    };
    const { outbox } = setup(makeHost(), failing, undefined, { warn: () => undefined });
    const send = (body: string) => outbox.enqueue({ environmentId: ENV, chatId: CHAT, body });
    expect(await send("Rent for March")).toMatchObject({ _tag: "queued", saved: false });
    expect(disk.saved()).toEqual([]);
    full = false;
    expect(await send("Rent for April")).toMatchObject({ _tag: "queued", saved: true });
    expect(disk.saved().map((entry: { body: string }) => entry.body)).toContain("Rent for April");
  });

  it("fails a session's sweep when the outbox can't be saved, so the cache that notices stays", async () => {
    const disk = makeStorage();
    const failing = {
      ...disk,
      storage: { ...disk.storage, save: () => Promise.reject(new Error("disk full")) },
    };
    const { outbox } = setup(makeHost(), failing, undefined, { warn: () => undefined });
    await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Rent for March" });
    await expect(outbox.clearEnvironment(ENV)).rejects.toThrow();
    await expect(outbox.syncIdentity(ENV, "person-dev", true)).rejects.toThrow();
  });

  it("forgets acked entries the stream holds, and a removed environment's entries", async () => {
    const { host, disk, outbox, chat } = setup();
    host.setOnline(true);
    await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "acked" });
    await outbox.deliver(ENV);
    outbox.forgetEchoed(new Set(["client-1"]));
    expect(chat()).toEqual([]);

    host.setOnline(false);
    await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "unsent" });
    await outbox.clearEnvironment(ENV);
    expect(chat()).toEqual([]);
    expect(disk.saved()).toEqual([]);
  });

  it("keeps another tab's unsent message on disk when this tab saves its own", async () => {
    const host = makeHost();
    const disk = makeStorage();
    const first = setup(host, disk);
    let id = 0;
    const second = setup(host, disk, host.send, { makeId: () => `tab-b-${++id}` });
    await first.outbox.load();
    await second.outbox.load();
    await first.outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Written in tab A" });
    await second.outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Written in tab B" });
    expect(disk.saved().map((entry: { body: string }) => entry.body)).toEqual([
      "Written in tab A",
      "Written in tab B",
    ]);
    // Tab B sends its own and forgets it; tab A's still waits on disk for the next load.
    host.setOnline(true);
    await second.outbox.deliver(ENV);
    expect(disk.saved().map((entry: { body: string }) => entry.body)).toEqual(["Written in tab A"]);
    // A tab that removes the environment takes every tab's messages there with it.
    await second.outbox.clearEnvironment(ENV);
    expect(disk.saved()).toEqual([]);
  });

  it("hides another person's authored rows without deleting them or breaking sign-out cancellation", async () => {
    const host = makeHost();
    const raw = makeStorage(
      JSON.stringify({
        version: 1,
        entries: [
          {
            environmentId: ENV,
            chatId: CHAT,
            clientMessageId: "alice-row",
            author: "person-alice",
            body: "Alice private draft",
            createdAt: "2026-11-08T09:00:00.000Z",
            error: null,
          },
        ],
      }),
    );
    const bob = setup(host, raw);
    bob.pairAs("person-bob");
    await bob.outbox.load();
    await bob.outbox.syncIdentity(ENV, "person-bob", false);
    host.setOnline(true);
    await bob.outbox.deliver(ENV);
    // Not listed, counted or retried for Bob, and untouched on disk.
    expect(bob.chat()).toEqual([]);
    expect(host.calls).toEqual([]);
    expect(raw.saved().map((entry: AvalonOutboxRecord) => entry.clientMessageId)).toEqual([
      "alice-row",
    ]);

    // A queued claim waiting for a shared lock is still cancelled when sign-out runs before it opens.
    const gate = Promise.withResolvers<void>();
    const lockedDisk = {
      storage: {
        ...raw.storage,
        shared: true,
        exclusive: async <A>(run: () => Promise<A>) => {
          await gate.promise;
          return run();
        },
      },
      saved: raw.saved,
    };
    const alice = setup(host, lockedDisk);
    alice.pairAs("person-alice");
    await alice.outbox.load();
    const sending = alice.outbox.deliver(ENV);
    const signingOut = alice.outbox.clearEnvironment(ENV);
    gate.resolve();
    await Promise.all([sending, signingOut]);
    expect(host.calls).toEqual([]);
  });

  it("cancels a queued claim if identity switches before or during the claim write, and gates discard", async () => {
    const host = makeHost();
    host.setOnline(true);

    // 1) Switch to Bob while waiting for the lock (syncIdentity with changed=false).
    const lockGate = Promise.withResolvers<void>();
    const disk1 = makeStorage();
    const gated1 = {
      ...disk1,
      storage: {
        ...disk1.storage,
        shared: true,
        exclusive: async <A>(run: () => Promise<A>) => {
          await lockGate.promise;
          return run();
        },
      },
    };
    const one = setup(host, gated1);
    one.pairAs("person-alice");
    lockGate.resolve();
    await one.outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Alice locked" });
    const nextGate = Promise.withResolvers<void>();
    gated1.storage.exclusive = async <A>(run: () => Promise<A>) => {
      await nextGate.promise;
      return run();
    };
    const sending1 = one.outbox.deliver(ENV);
    one.pairAs("person-bob");
    const sync1 = one.outbox.syncIdentity(ENV, "person-bob", false);
    nextGate.resolve();
    await Promise.all([sending1, sync1]);
    expect(host.calls).toEqual([]);
    // Bob cannot discard Alice's row by id.
    gated1.storage.exclusive = (run) => run();
    expect(await one.outbox.discard("client-1")).toBeNull();

    // 2) Switch to Bob DURING the claim write (changed=false): no send, row returns to waiting (not stranded in sending).
    const disk2 = makeStorage();
    const saveStarted = Promise.withResolvers<void>();
    const saveFinish = Promise.withResolvers<void>();
    let intercept = false;
    const gated2 = {
      ...disk2,
      storage: {
        ...disk2.storage,
        save: async (payload: string) => {
          if (!intercept) return disk2.storage.save(payload);
          intercept = false;
          saveStarted.resolve();
          await saveFinish.promise;
          return disk2.storage.save(payload);
        },
      },
    };
    const two = setup(host, gated2);
    two.pairAs("person-alice");
    await two.outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Alice mid-write" });
    intercept = true;
    const sending2 = two.outbox.deliver(ENV);
    await saveStarted.promise;
    two.pairAs("person-bob");
    const sync2 = two.outbox.syncIdentity(ENV, "person-bob", false);
    saveFinish.resolve();
    await Promise.all([sending2, sync2]);
    expect(host.calls).toEqual([]);
    // Switching back to Alice still sees her row in waiting (not stranded in sending) and delivers it.
    two.pairAs("person-alice");
    await two.outbox.syncIdentity(ENV, "person-alice", false);
    expect(two.chat()[0]?.state).toBe("waiting");
    await two.outbox.deliver(ENV);
    expect([...host.rows.values()].map((row) => row.body)).toEqual(["Alice mid-write"]);

    // 3) Switch to Bob DURING the claim write with changed=true: no send.
    const host3 = makeHost();
    host3.setOnline(true);
    const disk3 = makeStorage();
    const save3Started = Promise.withResolvers<void>();
    const save3Finish = Promise.withResolvers<void>();
    let intercept3 = false;
    const gated3 = {
      ...disk3,
      storage: {
        ...disk3.storage,
        save: async (payload: string) => {
          if (!intercept3) return disk3.storage.save(payload);
          intercept3 = false;
          save3Started.resolve();
          await save3Finish.promise;
          return disk3.storage.save(payload);
        },
      },
    };
    const three = setup(host3, gated3);
    three.pairAs("person-alice");
    await three.outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Alice cleared" });
    intercept3 = true;
    const sending3 = three.outbox.deliver(ENV);
    await save3Started.promise;
    three.pairAs("person-bob");
    const sync3 = three.outbox.syncIdentity(ENV, "person-bob", true);
    save3Finish.resolve();
    await Promise.all([sending3, sync3]);
    expect(host3.calls).toEqual([]);
  });

  it("drops a discarded send from memory and disk", async () => {
    const { host, disk, outbox, chat } = setup();
    await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Never mind" });
    expect(await outbox.discard("client-1")).toBe("Never mind");
    expect(chat()).toEqual([]);
    expect(disk.saved()).toEqual([]);
    // A queued message deleted before the host came back never goes out.
    host.setOnline(true);
    await outbox.deliver(ENV);
    expect(host.calls).toEqual([]);
  });

  it("does not return text for Edit or confirm Delete before the removal survives a restart", async () => {
    const disk = makeStorage();
    const { outbox, chat } = setup(makeHost(), disk, undefined, { warn: () => undefined });
    await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Keep me" });
    const saving = Promise.withResolvers<void>();
    const write = Promise.withResolvers<void>();
    using _save = vi.spyOn(disk.storage, "save").mockImplementationOnce(() => {
      saving.resolve();
      return write.promise;
    });
    const discard = outbox.discard("client-1");
    await saving.promise;
    const visibleDuringSave = chat().map((entry) => entry.body);
    write.reject(new Error("disk full"));
    expect(await discard).toBeNull();
    expect(visibleDuringSave).toEqual(["Keep me"]);
    expect(chat().map((entry) => entry.body)).toEqual(["Keep me"]);

    const restarted = setup(makeHost(), disk);
    await restarted.outbox.load();
    expect(restarted.chat().map((entry) => entry.body)).toEqual(["Keep me"]);
    expect(await restarted.outbox.discard("client-1")).toBe("Keep me");
    const final = setup(makeHost(), disk);
    final.host.setOnline(true);
    await final.outbox.deliver(ENV);
    expect(final.host.calls).toEqual([]);
  });

  it("still lets the composer reclaim a send that never reached disk", async () => {
    const disk = makeStorage();
    const failing = {
      ...disk,
      storage: { ...disk.storage, save: () => Promise.reject(new Error("disk full")) },
    };
    const { outbox, chat } = setup(makeHost(), failing, undefined, { warn: () => undefined });
    expect(await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Draft" })).toMatchObject(
      { saved: false },
    );
    expect(await outbox.discard("client-1")).toBe("Draft");
    expect(chat()).toEqual([]);
  });

  it("refuses to discard a send already in flight, which still settles as sent", async () => {
    const host = makeHost();
    host.setOnline(true);
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let started = () => {};
    const inFlight = new Promise<void>((resolve) => (started = resolve));
    const { outbox, chat } = setup(host, makeStorage(), (record) => {
      started();
      return gate.then(() => host.send(record));
    });
    await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Racing" });
    const delivering = outbox.deliver(ENV);
    await inFlight;
    expect(chat()[0]?.state).toBe("sending");
    expect(await outbox.discard("client-1")).toBeNull();
    release();
    await delivering;
    expect([...host.rows.values()].map((row) => row.body)).toEqual(["Racing"]);
    expect(chat().map((entry) => entry.state)).toEqual(["sent"]);
  });

  it("fails one refused message for good while the rest of the line still goes", async () => {
    const { host, outbox, chat } = setup();
    for (const body of ["refused", "next", "last"]) {
      await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body });
    }
    host.setOnline(true);
    let first = true;
    host.answerWith(() => {
      if (!first) return undefined;
      first = false;
      return classifyAvalonSendFailure(
        new AvalonChatError({ reason: "not_allowed", message: "No" }),
      );
    });
    await outbox.deliver(ENV);
    expect([...host.rows.values()].map((row) => row.body)).toEqual(["next", "last"]);
    expect(splitAvalonOutbox(chat(), []).pending.map((entry) => [entry.body, entry.state])).toEqual(
      [["refused", "failed"]],
    );
    // A later pass never sends it again on its own.
    await outbox.deliverConnected(() => new Set([ENV]));
    expect(host.calls).toHaveLength(3);
  });

  it("stops retrying a host that never answers after its tries, without failing the message", async () => {
    const { host, outbox, chat } = setup();
    await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "unanswered" });
    host.setOnline(false);
    for (let pass = 0; pass < 5; pass++) await outbox.deliverConnected(() => new Set([ENV]));
    expect(host.calls).toHaveLength(3);
    expect(chat()[0]).toMatchObject({ state: "waiting", stopped: true });
    // A new session gives it another go.
    host.setOnline(true);
    expect(await outbox.deliverConnected(() => new Set([ENV]), true)).toBe(false);
    expect([...host.rows.values()].map((row) => row.body)).toEqual(["unanswered"]);
  });

  it("delivers in the order written and keeps pending bubbles in that order", async () => {
    const { host, outbox, chat } = setup();
    await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "one" });
    await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "two" });
    expect(splitAvalonOutbox(chat(), []).pending.map((entry) => entry.body)).toEqual([
      "one",
      "two",
    ]);
    host.setOnline(true);
    await outbox.deliver(ENV);
    expect([...host.rows.values()].map((row) => [row.seq, row.body])).toEqual([
      [1, "one"],
      [2, "two"],
    ]);
  });
});

function setupDelivery() {
  vi.useFakeTimers();
  const disk = makeStorage();
  const host = makeHost();
  const registry = AtomRegistry.make();
  const generation = Atom.make(1);
  const generationSpy = vi
    .spyOn(runtimeState, "environmentSessionGenerationAtom")
    .mockReturnValue(generation);
  const orgs = Atom.make<AsyncResult.AsyncResult<AvalonOrgsListResult>>(AsyncResult.initial()).pipe(
    Atom.keepAlive,
  );
  const presentationsAtom = Atom.make(
    new Map<EnvironmentId, EnvironmentPresentation>([
      [
        ENV,
        {
          entry: {
            target: new PrimaryConnectionTarget({
              environmentId: ENV,
              label: "Ambermill",
              httpBaseUrl: "http://ambermill.example.test",
              wsBaseUrl: "ws://ambermill.example.test",
            }),
            profile: Option.none(),
            enabled: true,
          },
          connection: { phase: "connected", error: null, traceId: null },
          serverConfig: null,
          refusedRouteIds: [],
        },
      ],
    ]),
  );
  let id = 0;
  let replyGate: Promise<void> | undefined;
  let unsubscribe: (() => void) | undefined;
  const delivery = createAvalonOutboxDelivery({
    runtime: Atom.runtime(
      Layer.effect(EnvironmentRegistry, Effect.die("Unexpected registry read")),
    ),
    registry,
    avalonClient: {
      orgs: () => orgs,
      send: {
        label: "test.send",
        requiredScopes: () => [],
        permissionAtom: () => Atom.make(true),
        permissionStateAtom: () => Atom.make<"granted">("granted"),
        run: (_, { environmentId, input: { chatId, clientMessageId, body } }) =>
          Effect.gen(function* () {
            // Bounds a resend loop so a regression still reaches the assertion.
            if (host.calls.length === 10) host.setDropReplies(false);
            const outcome = yield* Effect.promise(() =>
              host.send({
                environmentId,
                chatId,
                clientMessageId,
                body,
                error: null,
                createdAt: "2026-11-08T09:00:00.000Z",
              }),
            );
            const gate = replyGate;
            if (gate !== undefined) yield* Effect.promise(() => gate);
            if (outcome._tag === "sent") return outcome.message;
            if (outcome._tag === "rejected" && outcome.message === "not_allowed")
              return yield* new AvalonChatError({ reason: "not_allowed", message: "Not allowed" });
            // The request reached the host, but what came back couldn't be read.
            if (outcome._tag === "offline" && outcome.reached === true)
              return yield* Effect.die(new Error("Unreadable reply"));
            return yield* new AvalonChatError({ reason: "unavailable", message: "No reply" });
          }),
      },
    },
    presentationsAtom,
    storage: disk.storage,
    makeId: () => `client-${++id}`,
    isForeground: () => true,
  });
  host.setOnline(true);
  const pairAs = (person: string | undefined) =>
    registry.set(
      orgs,
      person === undefined
        ? AsyncResult.initial()
        : AsyncResult.success({
            orgs: [],
            me: [{ orgId: AvalonOrgId.make("ambermill"), personId: AvalonPersonId.make(person) }],
          }),
    );
  pairAs("meera");
  return {
    host,
    disk,
    holdReply: () => {
      const gate = Promise.withResolvers<void>();
      replyGate = gate.promise;
      return () => {
        replyGate = undefined;
        gate.resolve();
      };
    },
    pairAs,
    retry: delivery.retry,
    outbox: delivery.avalonOutbox,
    reconnect: () => registry.update(generation, (current) => current + 1),
    followSessions: () => {
      unsubscribe = delivery.followSessions();
      return vi.advanceTimersByTimeAsync(0);
    },
    enqueue: (body: string) =>
      delivery.avalonOutbox.enqueue({ environmentId: ENV, chatId: CHAT, body }),
    chat: () => registry.get(delivery.avalonOutbox.chatAtom(ENV, CHAT)),
    retryCount: () => registry.get(delivery.avalonOutbox.retryCountAtom(ENV)),
    expectNextAfter: async (ms: number) => {
      const before = host.calls.length;
      await vi.advanceTimersByTimeAsync(ms - 1);
      expect(host.calls).toHaveLength(before);
      await vi.advanceTimersByTimeAsync(1);
      expect(host.calls).toHaveLength(before + 1);
    },
    [Symbol.dispose]: () => {
      unsubscribe?.();
      delivery.retry.pause();
      registry.dispose();
      generationSpy.mockRestore();
      vi.useRealTimers();
    },
  };
}

describe("createAvalonOutboxDelivery", () => {
  it("counts what manual retry can restart across chats, not a different host or author", async () => {
    using t = setupDelivery();
    t.host.setOnline(false);
    await t.enqueue("The older message");
    for (let i = 0; i < 3; i++) await t.outbox.deliverConnected(() => new Set([ENV]));
    expect(t.chat()[0]?.stopped).toBe(true);
    await t.outbox.enqueue({
      environmentId: ENV,
      chatId: AvalonChatId.make("other-chat"),
      body: "The newer message",
    });
    await t.outbox.enqueue({
      environmentId: "other" as EnvironmentId,
      chatId: CHAT,
      body: "Elsewhere",
    });
    t.pairAs("rhea");
    await t.enqueue("Not Meera's");
    expect(t.retryCount()).toBe(1);
    t.pairAs("meera");
    expect(t.retryCount()).toBe(2);
    await t.outbox.deliver(ENV);
    expect(t.host.calls.slice(3)).toEqual(["client-1"]);
    expect(t.retryCount()).toBe(2);
    t.host.setOnline(true);
    await t.outbox.deliver(ENV);
    expect(t.host.calls.slice(4)).toEqual(["client-1", "client-2"]);
    expect(t.retryCount()).toBe(0);
  });

  it("backs off on a connected host and keeps one message and ID through a lost reply", async () => {
    using t = setupDelivery();
    t.host.setDropReplies(true);
    await t.followSessions();
    const release = t.holdReply();
    await t.enqueue("Send the invoice");
    const sending = t.retry.run();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.host.calls).toEqual(["client-1"]);
    release();
    await sending;
    await vi.advanceTimersByTimeAsync(0);

    expect(t.host.calls).toEqual(["client-1"]);
    for (const ms of [5_000, 10_000]) await t.expectNextAfter(ms);
    // Three tries on its own, then it stops and says so; only Try again sends it now.
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(t.host.calls).toHaveLength(3);
    expect(t.chat()).toMatchObject([
      { state: "waiting", stopped: true, clientMessageId: "client-1" },
    ]);
    expect(
      avalonPendingStatus(t.chat()[0]!, true, Date.parse("2026-11-08T09:01:00.000Z")).text,
    ).toBe("Not sent after 3 tries");
    expect(t.disk.saved()).toMatchObject([
      { body: "Send the invoice", clientMessageId: "client-1" },
    ]);

    t.host.setDropReplies(false);
    await t.outbox.deliver(ENV);
    expect(t.host.calls).toEqual(Array.from({ length: 4 }, () => "client-1"));
    expect([...t.host.rows.values()]).toMatchObject([{ body: "Send the invoice" }]);
    expect(t.chat()).toMatchObject([{ state: "sent", clientMessageId: "client-1" }]);
    expect(t.disk.saved()).toEqual([]);
  });

  it("never resends a refusal that may yet be overtaken on its own, only by Try again", async () => {
    using t = setupDelivery();
    await t.followSessions();
    const replies: Array<() => AvalonSendOutcome> = [
      () => ({ _tag: "offline", reached: true }),
      () => ({ _tag: "rejected", message: "not_allowed" }),
    ];
    t.host.answerWith(() => replies.shift()?.());
    await t.enqueue("Send the invoice");
    await t.retry.run();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(t.host.calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(0);
    await t.outbox.flushWrites();
    expect(t.chat()[0]?.refusal).toBe("not_allowed");
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(t.host.calls).toHaveLength(2);
  });

  it("wakes immediately for a new generation and on resume, each resetting the wait", async () => {
    using t = setupDelivery();
    t.host.setDropReplies(true);
    await t.enqueue("Send the invoice");
    await t.followSessions();
    await t.expectNextAfter(5_000);
    await t.expectNextAfter(10_000);

    t.reconnect();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.host.calls).toHaveLength(4);
    await t.expectNextAfter(5_000);

    t.retry.pause();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.host.calls).toHaveLength(5);
    await t.retry.resume();
    expect(t.host.calls).toHaveLength(6);
    await t.expectNextAfter(5_000);

    const release = t.holdReply();
    await t.expectNextAfter(10_000);
    t.reconnect();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.host.calls).toHaveLength(8);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.host.calls).toHaveLength(9);
    await t.expectNextAfter(5_000);
  });

  it("wakes on identity resolution and re-pairing, sending only as the current person", async () => {
    using t = setupDelivery();
    await t.enqueue("Meera's message");
    t.pairAs("rhea");
    await t.enqueue("Rhea's message");
    t.pairAs(undefined);
    await t.followSessions();
    expect(t.host.calls).toEqual([]);

    t.host.setDropReplies(true);
    t.pairAs("meera");
    await vi.advanceTimersByTimeAsync(0);
    expect(t.host.calls).toEqual(["client-1"]);
    expect(t.chat()).toMatchObject([{ clientMessageId: "client-1", state: "waiting" }]);

    t.host.setDropReplies(false);
    t.pairAs("rhea");
    await vi.advanceTimersByTimeAsync(0);
    expect(t.host.calls).toEqual(["client-1", "client-2"]);
    expect(t.chat()).toMatchObject([{ clientMessageId: "client-2", state: "sent" }]);

    t.pairAs("meera");
    await vi.advanceTimersByTimeAsync(0);
    expect(t.host.calls).toEqual(["client-1", "client-2", "client-1"]);
    expect(t.chat()).toMatchObject([{ clientMessageId: "client-1", state: "sent" }]);
  });
});

describe("avalonPendingStatus", () => {
  it("says a message left unsent for a few minutes is not sent yet, connected or not", () => {
    const written = Date.parse("2026-11-17T09:00:00.000Z");
    const entry = (state: "waiting" | "sending" | "failed") => ({
      environmentId: ENV,
      chatId: CHAT,
      clientMessageId: "client-1",
      body: "Invented note",
      createdAt: new Date(written).toISOString(),
      error: state === "failed" ? "this chat is gone" : null,
      state,
      sent: null,
    });
    const early = written + 60_000;
    const late = written + AVALON_OUTBOX_STUCK_MS;
    expect(avalonPendingStatus(entry("waiting"), false, early)).toEqual({
      kind: "waiting",
      text: "Waiting for connection",
      stuckInMs: AVALON_OUTBOX_STUCK_MS - 60_000,
    });
    expect(avalonPendingStatus(entry("waiting"), true, early)).toMatchObject({
      kind: "sending",
      stuckInMs: AVALON_OUTBOX_STUCK_MS - 60_000,
    });
    expect(avalonPendingStatus(entry("waiting"), false, late)).toEqual({
      kind: "stuck",
      text: "Not sent yet",
    });
    // A page that reads as connected but never gets it out doesn't keep saying "Sending…".
    expect(avalonPendingStatus(entry("waiting"), true, late).kind).toBe("stuck");
    // An attempt under way is still on its way; a refusal says why, however old.
    expect(avalonPendingStatus(entry("sending"), false, late).kind).toBe("sending");
    expect(avalonPendingStatus(entry("failed"), false, late).text).toBe(
      "Not sent: this chat is gone",
    );
  });

  it("tells a chat's row in the list of what stopped, not of what is on its way", async () => {
    const host = makeHost();
    host.setOnline(true);
    host.setRefuse("limit");
    const { outbox, chat } = setup(host);
    const now = Date.parse("2026-11-08T09:00:00.000Z");
    const row = (at: Partial<Parameters<typeof avalonUndelivered>[1]> = {}) =>
      avalonUndelivered(chat(), { connected: false, now, ...at });
    await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Invented note" });
    expect(row()).toBeNull();
    expect(row({ now: now + AVALON_OUTBOX_STUCK_MS })).toEqual({
      count: 1,
      failed: false,
      text: "Not sent yet",
    });
    // The list already shows it as the chat's last message: it arrived, though its reply was lost.
    expect(row({ now: now + AVALON_OUTBOX_STUCK_MS, lastMessageId: "client-1" })).toBeNull();

    await outbox.deliver(ENV);
    expect(row()).toEqual({ count: 1, failed: true, text: "Not sent: over the limit" });
    host.setRefuse(null);
    await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Another" });
    await outbox.deliver(ENV);
    expect(row()).toMatchObject({ count: 1, failed: true });
  });

  it("blames the attached item or the chat when a message with a reference isn't found", () => {
    const said = (refs?: AvalonOutboxEntry["refs"]) =>
      avalonPendingStatus(
        {
          environmentId: ENV,
          chatId: CHAT,
          clientMessageId: "client-1",
          body: "Invented note",
          createdAt: "2026-11-17T09:00:00.000Z",
          error: "not_found",
          state: "failed",
          sent: null,
          ...(refs === undefined ? {} : { refs }),
        },
        true,
        0,
      ).text;
    expect(said()).toBe("Not sent: this chat is gone");
    expect(said([])).toBe("Not sent: this chat is gone");
    expect(said([{ _tag: "space", space: "sales", title: "Sales" }])).toBe(
      "Not sent: that attached item or chat is no longer available. Remove it or edit your message.",
    );
  });
});

describe("classifyAvalonSendFailure", () => {
  it("fails only a typed refusal; an Avalon outage or any other error waits to resend", () => {
    const refused = (reason: AvalonChatError["reason"]) =>
      classifyAvalonSendFailure(new AvalonChatError({ reason, message: "Cannot do that" }));
    // The outbox keeps the reason's code; the row says it in the reader's language.
    expect(refused("limit")).toEqual({ _tag: "rejected", message: "limit" });
    expect(refused("invalid_state")._tag).toBe("rejected");
    expect(refused("not_allowed")._tag).toBe("rejected");
    expect(refused("disabled")).toEqual({ _tag: "rejected", message: "disabled" });
    expect(
      classifyAvalonSendFailure(
        new EnvironmentAuthorizationError({
          message: "no scope",
          requiredScope: AuthOrchestrationOperateScope,
        }),
      )._tag,
    ).toBe("rejected");
    // The host wants a newer app first: the message waits for the update.
    expect(
      classifyAvalonSendFailure(
        new EnvironmentAuthorizationError({
          message: "This app is too old.",
          requiredScope: AuthOrchestrationOperateScope,
          appTooOld: true,
        }),
      )._tag,
    ).toBe("offline");
    expect(refused("unavailable")._tag).toBe("offline");
    expect(classifyAvalonSendFailure({ _tag: "ConnectionTransientError" })._tag).toBe("offline");
    // A reply that fails to decode, or anything unknown, may hide a committed send.
    expect(classifyAvalonSendFailure(new Error("Expected AvalonMessage"))._tag).toBe("offline");
  });
});

// Edit and Delete only once every try for a message is known to have failed.
describe("avalonOutbox: a refusal while another try may still post", () => {
  const refusal: AvalonSendOutcome = { _tag: "rejected", message: "you can't post here" };
  const now = Date.parse("2026-11-08T09:01:00.000Z");

  /** Try 1 hangs past the timeout, then try 2 starts; each answer is released by hand. */
  async function twoTries() {
    const host = makeHost();
    host.setOnline(true);
    const answers: Array<(outcome: AvalonSendOutcome) => void> = [];
    const ready = setup(
      host,
      makeStorage(),
      () => new Promise((resolve) => void answers.push(resolve)),
    );
    await ready.outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Invented note" });
    const first = ready.outbox.deliver(ENV);
    await vi.advanceTimersByTimeAsync(30_000);
    await first;
    const second = ready.outbox.deliver(ENV);
    await vi.advanceTimersByTimeAsync(0);
    return { ...ready, host, answers, second };
  }

  it("newer refused, then the older try's ack: never Edit or Delete, then posted", async () => {
    vi.useFakeTimers();
    try {
      const { chat, answers, second, host } = await twoTries();
      answers[1]!(refusal);
      await second;
      // Try 1 may still post: it says why, offers Try again, and can't be taken back.
      expect(chat()[0]?.state).toBe("waiting");
      expect(avalonOutboxRetractable(chat()[0]!)).toBe(false);
      expect(avalonPendingStatus(chat()[0]!, true, now)).toEqual({
        kind: "stuck",
        text: "Not sent: you can't post here",
      });
      answers[0]!(await host.send(chat()[0]!));
      await vi.advanceTimersByTimeAsync(0);
      expect(chat()[0]?.state).toBe("sent");
    } finally {
      vi.useRealTimers();
    }
  });

  it("newer refused, then the older try refused too: now Edit and Delete", async () => {
    vi.useFakeTimers();
    try {
      const { chat, answers, second } = await twoTries();
      answers[1]!(refusal);
      await second;
      expect(avalonOutboxRetractable(chat()[0]!)).toBe(false);
      answers[0]!({ _tag: "rejected", message: "this chat is closed" });
      await vi.advanceTimersByTimeAsync(0);
      expect(chat()[0]?.state).toBe("failed");
      expect(avalonOutboxRetractable(chat()[0]!)).toBe(true);
      // The newer try's reason is the one it was showing.
      expect(avalonPendingStatus(chat()[0]!, true, now).text).toBe("Not sent: you can't post here");
    } finally {
      vi.useRealTimers();
    }
  });

  it("older try's ack first, then the newer refusal: it stays posted", async () => {
    vi.useFakeTimers();
    try {
      const { chat, answers, second, host } = await twoTries();
      answers[0]!(await host.send(chat()[0]!));
      await vi.advanceTimersByTimeAsync(0);
      expect(chat()[0]?.state).toBe("sent");
      answers[1]!(refusal);
      await second;
      expect(chat()[0]?.state).toBe("sent");
    } finally {
      vi.useRealTimers();
    }
  });

  it("a try cut off mid-line may have posted: a later refusal can't be taken back", async () => {
    const host = makeHost();
    host.setOnline(true);
    const replies: Array<() => Promise<AvalonSendOutcome>> = [
      () => Promise.reject(new Error("socket closed")),
      () => Promise.resolve(refusal),
    ];
    const { outbox, chat } = setup(host, makeStorage(), () => replies.shift()!());
    await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Invented note" });
    await outbox.deliver(ENV);
    await outbox.deliver(ENV);
    expect(chat()[0]?.state).toBe("waiting");
    expect(avalonOutboxRetractable(chat()[0]!)).toBe(false);
    expect(avalonPendingStatus(chat()[0]!, true, now).text).toBe("Not sent: you can't post here");
    // The stream carrying it is the host's word that try 1 posted.
    outbox.forgetEchoed(new Set([chat()[0]!.clientMessageId]));
    expect(chat()).toEqual([]);
  });

  it("a try from before a restart may have posted: a refusal after it can't be taken back", async () => {
    const host = makeHost();
    const disk = makeStorage();
    let handed: () => void = () => {};
    const handedOver = new Promise<void>((resolve) => (handed = resolve));
    const first = setup(host, disk, () => {
      handed();
      return new Promise(() => {});
    });
    await first.outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Invented note" });
    void first.outbox.deliver(ENV);
    await handedOver;
    await first.outbox.flushWrites();
    host.setOnline(true);
    const second = setup(host, disk, () => Promise.resolve(refusal));
    await second.outbox.deliver(ENV);
    expect(second.chat()[0]?.state).toBe("waiting");
    expect(avalonOutboxRetractable(second.chat()[0]!)).toBe(false);
  });

  it("a host that said it couldn't take it posted nothing: its refusal later is final", async () => {
    const host = makeHost();
    host.setOnline(true);
    const replies: Array<AvalonSendOutcome> = [{ _tag: "offline" }, refusal];
    const { outbox, chat } = setup(host, makeStorage(), async () => replies.shift()!);
    await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Invented note" });
    await outbox.deliver(ENV);
    await outbox.deliver(ENV);
    expect(chat()[0]?.state).toBe("failed");
    expect(avalonOutboxRetractable(chat()[0]!)).toBe(true);
  });
});

describe("avalonOutbox: tabs that share the file, and tries it makes on its own", () => {
  const refusal: AvalonSendOutcome = { _tag: "rejected", message: "not_allowed" };
  const now = Date.parse("2026-11-08T09:01:00.000Z");

  /** One browser's file and the lock its tabs share. */
  function sharedDisk() {
    const disk = makeStorage();
    let chain: Promise<unknown> = Promise.resolve();
    const exclusive = <A>(run: () => Promise<A>): Promise<A> => {
      const next = chain.then(run, run);
      chain = next.catch(() => undefined);
      return next;
    };
    return { ...disk, storage: { ...disk.storage, shared: true, exclusive } };
  }
  /** A tab: its own outbox on the shared file, sending through `send`. */
  function tab(
    disk: ReturnType<typeof sharedDisk>,
    name: string,
    send: (record: AvalonOutboxRecord) => Promise<AvalonSendOutcome>,
  ) {
    let id = 0;
    const registry = AtomRegistry.make();
    const outbox = createAvalonOutbox({
      registry,
      storage: disk.storage,
      send,
      identity: () => "person-meera",
      makeId: () => `${name}-${++id}`,
      pageId: name,
      now: () => new Date("2026-11-08T09:00:00.000Z"),
    });
    return { outbox, chat: () => registry.get(outbox.chatAtom(ENV, CHAT)) };
  }

  it("a second tab's refusal can't make a message another tab may have posted retractable", async () => {
    const host = makeHost();
    host.setOnline(true);
    const disk = sharedDisk();
    // Tab A's try posts, but its reply is lost on the way back.
    const a = tab(disk, "a", async (record) => {
      await host.send(record);
      return { _tag: "offline", reached: true };
    });
    const b = tab(disk, "b", async () => refusal);
    await a.outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Invented note" });
    // Tab B read it before A tried it.
    await b.outbox.load();
    expect(avalonOutboxRetractable(b.chat()[0]!)).toBe(true);
    await a.outbox.deliver(ENV);
    expect(host.rows.size).toBe(1);
    // B tries it after its person lost write access: refused, but A's try may have posted.
    await b.outbox.deliver(ENV);
    expect(b.chat()[0]?.state).toBe("waiting");
    expect(avalonOutboxRetractable(b.chat()[0]!)).toBe(false);
    expect(avalonPendingStatus(b.chat()[0]!, true, now)).toEqual({
      kind: "stuck",
      text: "Not sent: you can't post here",
    });
    expect(await b.outbox.discard(b.chat()[0]!.clientMessageId)).toBeNull();
  });

  it("a tab that deleted a message first stops another tab from sending it", async () => {
    const host = makeHost();
    host.setOnline(true);
    const disk = sharedDisk();
    const a = tab(disk, "a", host.send);
    const b = tab(disk, "b", host.send);
    await a.outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Invented note" });
    await b.outbox.load();
    expect(await b.outbox.discard(b.chat()[0]!.clientMessageId)).toBe("Invented note");
    await a.outbox.deliver(ENV);
    expect(host.calls).toEqual([]);
    expect(a.chat()).toEqual([]);
  });

  it("a tab shows at once that another tab tried a message, and can't take it back", async () => {
    const disk = sharedDisk();
    const answers: Array<(outcome: AvalonSendOutcome) => void> = [];
    const a = tab(disk, "a", () => new Promise((resolve) => void answers.push(resolve)));
    const b = tab(disk, "b", async () => refusal);
    await a.outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Invented note" });
    await b.outbox.load();
    const stale = b.chat()[0]!;
    expect(avalonOutboxRetractable(stale)).toBe(true);
    const sending = a.outbox.deliver(ENV);
    await vi.waitFor(() => expect(answers).toHaveLength(1));

    await b.outbox.refresh();
    expect(b.chat()[0]?.attempted).toBe(true);
    expect(avalonOutboxRetractable(b.chat()[0]!)).toBe(false);
    expect(await b.outbox.discard(stale.clientMessageId)).toBeNull();
    answers[0]!(refusal);
    await sending;
  });

  it.each(["delivery", "delete"] as const)(
    "a delivery and a Delete at once in two tabs never both win, %s first",
    async (first) => {
      const host = makeHost();
      host.setOnline(true);
      const disk = sharedDisk();
      const a = tab(disk, "a", host.send);
      const b = tab(disk, "b", host.send);
      await a.outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Invented note" });
      await b.outbox.load();
      const id = b.chat()[0]!.clientMessageId;
      const [taken] =
        first === "delete"
          ? await Promise.all([b.outbox.discard(id), a.outbox.deliver(ENV)])
          : await Promise.all([a.outbox.deliver(ENV), b.outbox.discard(id)]).then(
              ([, body]) => [body] as const,
            );
      expect(host.rows.size).toBe(taken === null ? 1 : 0);
      expect(taken).toBe(first === "delete" ? "Invented note" : null);
    },
  );

  it("offline tabs deleting two messages while a third writes one: both stay deleted", async () => {
    const host = makeHost();
    const disk = sharedDisk();
    const a = tab(disk, "a", host.send);
    const b = tab(disk, "b", host.send);
    const c = tab(disk, "c", host.send);
    await a.outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "First note" });
    await a.outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Second note" });
    await Promise.all([b.outbox.load(), c.outbox.load()]);
    const [taken, alsoTaken] = await Promise.all([
      a.outbox.discard("a-1"),
      b.outbox.discard("a-2"),
      c.outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Third note" }),
    ]);
    expect([taken, alsoTaken]).toEqual(["First note", "Second note"]);

    // Every tab, and one opened later from the file, sends only what was kept.
    host.setOnline(true);
    const later = tab(disk, "later", host.send);
    for (const { outbox } of [later, a, b, c]) await outbox.deliver(ENV);
    expect([...host.rows.values()].map((row) => row.body)).toEqual(["Third note"]);
  });

  it("without a lock the tabs share, no tab can delete, so no delete can be undone by another", async () => {
    const locked = sharedDisk();
    const { exclusive: _exclusive, ...storage } = locked.storage;
    const disk = { ...locked, storage } as ReturnType<typeof sharedDisk>;
    const host = makeHost();
    const a = tab(disk, "a", host.send);
    const b = tab(disk, "b", host.send);
    await a.outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "First note" });
    await a.outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Second note" });
    await b.outbox.load();
    expect(a.outbox.exclusive).toBe(false);
    expect(await Promise.all([a.outbox.discard("a-1"), b.outbox.discard("a-2")])).toEqual([
      null,
      null,
    ]);
    for (const { chat } of [a, b])
      expect(chat().map((entry) => entry.body)).toEqual(["First note", "Second note"]);
  });

  it("two tabs whose tries were both refused: the message is the author's to edit or delete", async () => {
    const disk = sharedDisk();
    const answers: Array<(outcome: AvalonSendOutcome) => void> = [];
    const hold = () => new Promise<AvalonSendOutcome>((resolve) => void answers.push(resolve));
    const a = tab(disk, "a", hold);
    const b = tab(disk, "b", hold);
    await a.outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Invented note" });
    await b.outbox.load();
    const fromA = a.outbox.deliver(ENV);
    const fromB = b.outbox.deliver(ENV);
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    answers[0]!(refusal);
    await fromA;
    // B's try is still out: A can't call it refused for good.
    expect(avalonOutboxRetractable(a.chat()[0]!)).toBe(false);
    answers[1]!(refusal);
    await fromB;
    expect(b.chat()[0]?.state).toBe("failed");
    expect(avalonOutboxRetractable(b.chat()[0]!)).toBe(true);
  });

  it("without a lock the tabs share, a tried message that was refused is never retractable", async () => {
    const disk = makeStorage();
    const host = makeHost();
    host.setOnline(true);
    const { outbox, chat } = setup(
      host,
      { ...disk, storage: { ...disk.storage, shared: true } },
      async () => refusal,
    );
    await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Invented note" });
    await outbox.deliver(ENV);
    expect(chat()[0]?.state).toBe("waiting");
    expect(avalonOutboxRetractable(chat()[0]!)).toBe(false);
    expect(avalonPendingStatus(chat()[0]!, true, now).text).toBe("Not sent: you can't post here");
  });

  it("a refusal stays through a Try again the host was too busy for", async () => {
    const host = makeHost();
    host.setOnline(true);
    const replies: Array<() => Promise<AvalonSendOutcome>> = [
      () => Promise.reject(new Error("socket closed")),
      () => Promise.resolve(refusal),
      () => Promise.resolve({ _tag: "offline" }),
    ];
    const { outbox, chat } = setup(host, makeStorage(), () => replies.shift()!());
    await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Invented note" });
    await outbox.deliver(ENV);
    await outbox.deliver(ENV);
    expect(chat()[0]?.refusal).toBe("not_allowed");
    await outbox.deliver(ENV);
    expect(chat()[0]?.refusal).toBe("not_allowed");
    expect(avalonPendingStatus(chat()[0]!, true, now).text).toBe("Not sent: you can't post here");
  });

  it("the chat's stream not carrying a refused message, read well after its last try, settles it", async () => {
    const host = makeHost();
    host.setOnline(true);
    const replies: Array<() => Promise<AvalonSendOutcome>> = [
      () => Promise.reject(new Error("socket closed")),
      () => Promise.resolve(refusal),
    ];
    const { outbox, chat } = setup(host, makeStorage(), () => replies.shift()!());
    await outbox.enqueue({ environmentId: ENV, chatId: CHAT, body: "Invented note" });
    await outbox.deliver(ENV);
    await outbox.deliver(ENV);
    expect(avalonOutboxRetractable(chat()[0]!)).toBe(false);
    // Read too soon after the last try: a try may still land.
    await outbox.settleUnseen(ENV, CHAT, new Set(), new Date("2026-11-08T09:00:10.000Z"));
    expect(avalonOutboxRetractable(chat()[0]!)).toBe(false);
    await outbox.settleUnseen(ENV, CHAT, new Set(), new Date("2026-11-08T09:01:00.000Z"));
    expect(chat()[0]?.state).toBe("failed");
    expect(avalonOutboxRetractable(chat()[0]!)).toBe(true);
  });

  it("settleUnseen skips the cross-tab lock and file write when no refusal waits in this chat", async () => {
    const host = makeHost();
    let locked = 0;
    const disk = makeStorage();
    const { outbox } = setup(host, {
      ...disk,
      storage: {
        ...disk.storage,
        shared: true,
        exclusive: async (run) => {
          locked += 1;
          return run();
        },
      },
    });
    await outbox.settleUnseen(ENV, CHAT, new Set(), new Date("2026-11-08T09:01:00.000Z"));
    expect(locked).toBe(0);
  });
});

it("saves an edit only when its words changed and fit", () => {
  const edit = (draft: string) => avalonMessageEdit("Lunch at 2:30?", draft);
  for (const draft of ["", "  \n", "Lunch at 2:30?", " Lunch at 2:30? "]) {
    expect(edit(draft)).toMatchObject({ savable: false, tooLong: null });
  }
  expect(edit(" Lunch at 3? ")).toEqual({ words: "Lunch at 3?", savable: true, tooLong: null });
  const most = "a".repeat(AVALON_MESSAGE_MAX_LENGTH);
  expect(edit(`${most} `)).toMatchObject({ savable: true, tooLong: null });
  expect(edit(`${most}a`)).toMatchObject({
    savable: false,
    tooLong: "Too long to send: 1,000,001 of 1,000,000 characters.",
  });
});
