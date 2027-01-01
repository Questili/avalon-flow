import {
  AvalonChatId,
  type AvalonMessage,
  type AvalonMessageRef,
  type AvalonMessageRefInput,
} from "@t3tools/contracts/avalonChat";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentPresentation } from "../connection/presentation.ts";
import { avalonDocRef, avalonRecordRef } from "./avalonDocs.ts";
import { createAvalonOutboxDelivery } from "./avalonOutboxDelivery.ts";

describe("createAvalonOutboxDelivery", () => {
  it("serializes doc, record, and space refs via avalonDocRefInput when sending", async () => {
    const registry = AtomRegistry.make();
    const environmentId = EnvironmentId.make("env-1");
    const chatId = AvalonChatId.make("chat-1");
    const sentRefs: Array<ReadonlyArray<AvalonMessageRefInput> | undefined> = [];
    const authors: Array<string | undefined> = [];
    let stored: string | null = null;
    let seq = 0;

    const orgsAtom = Atom.make(
      AsyncResult.success({
        orgs: [{ orgId: "org-1", name: "Ambermill", agents: [] }],
        me: [{ orgId: "org-1", personId: "owner-1", role: "owner" }],
      }),
    );

    const sendCommand = {
      run: (
        _registry: AtomRegistry.AtomRegistry,
        payload: {
          readonly environmentId: EnvironmentId;
          readonly input: {
            readonly refs?: ReadonlyArray<AvalonMessageRefInput>;
            readonly writtenAs?: string;
          };
        },
      ) =>
        Effect.sync(() => {
          sentRefs.push(payload.input.refs);
          authors.push(payload.input.writtenAs);
          return { messageId: "m-1" } as unknown as AvalonMessage;
        }),
    };

    const presentationsAtom = Atom.make<ReadonlyMap<EnvironmentId, EnvironmentPresentation>>(
      new Map([[environmentId, { connection: { phase: "connected" } } as EnvironmentPresentation]]),
    );

    const delivery = createAvalonOutboxDelivery({
      runtime: {} as never,
      registry,
      avalonClient: {
        orgs: () => orgsAtom as never,
        send: sendCommand as never,
      },
      presentationsAtom,
      storage: {
        load: () => Promise.resolve(stored),
        save: (value) => {
          stored = value;
          return Promise.resolve();
        },
      },
      makeId: () => `msg-${++seq}`,
      isForeground: () => true,
    });

    const refs: ReadonlyArray<AvalonMessageRef> = [
      avalonDocRef(
        {
          key: "DOC-3" as never,
          title: "Launch plan",
          version: { version: 2 } as never,
          outline: [{ id: "pricing", title: "Pricing", level: 2, chars: 40, hash: "h" }],
        },
        "pricing",
      ),
      avalonRecordRef({
        key: "INV-14",
        title: "Dolphin Die Cast",
        kind: "entry",
        number: "QST/26-27/014",
      }),
      {
        _tag: "space" as const,
        space: "sales",
        page: "pipeline",
        title: "Sales",
      },
    ];

    await delivery.avalonOutbox.enqueue({
      environmentId,
      chatId,
      body: "Check these three items",
      refs,
    });
    await delivery.avalonOutbox.deliverConnected(() => new Set([environmentId]), true);

    expect(sentRefs).toEqual([
      [
        { _tag: "doc", key: "DOC-3", version: 2, section: "pricing" },
        { _tag: "record", key: "INV-14" },
        { _tag: "space", space: "sales", page: "pipeline" },
      ],
    ]);
    // The host refuses it from anyone else, should this browser's session have changed hands.
    expect(authors).toEqual(["owner-1"]);
  });
});
