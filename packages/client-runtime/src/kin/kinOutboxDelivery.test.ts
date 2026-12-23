import {
  EnvironmentId,
  KinChatId,
  type KinMessage,
  type KinMessageRef,
  type KinMessageRefInput,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentPresentation } from "../connection/presentation.ts";
import { kinDocRef, kinRecordRef } from "./kinDocs.ts";
import { createKinOutboxDelivery } from "./kinOutboxDelivery.ts";

describe("createKinOutboxDelivery", () => {
  it("serializes doc, record, and space refs via kinDocRefInput when sending", async () => {
    const registry = AtomRegistry.make();
    const environmentId = EnvironmentId.make("env-1");
    const chatId = KinChatId.make("chat-1");
    const sentRefs: Array<ReadonlyArray<KinMessageRefInput> | undefined> = [];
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
          readonly input: { readonly refs?: ReadonlyArray<KinMessageRefInput> };
        },
      ) =>
        Effect.sync(() => {
          sentRefs.push(payload.input.refs);
          return { messageId: "m-1" } as unknown as KinMessage;
        }),
    };

    const presentationsAtom = Atom.make<ReadonlyMap<EnvironmentId, EnvironmentPresentation>>(
      new Map([[environmentId, { connection: { phase: "connected" } } as EnvironmentPresentation]]),
    );

    const delivery = createKinOutboxDelivery({
      runtime: {} as never,
      registry,
      kinClient: {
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

    const refs: ReadonlyArray<KinMessageRef> = [
      kinDocRef(
        {
          key: "DOC-3" as never,
          title: "Launch plan",
          version: { version: 2 } as never,
          outline: [{ id: "pricing", title: "Pricing", level: 2, chars: 40, hash: "h" }],
        },
        "pricing",
      ),
      kinRecordRef({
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

    await delivery.kinOutbox.enqueue({
      environmentId,
      chatId,
      body: "Check these three items",
      refs,
    });
    await delivery.kinOutbox.deliverConnected(() => new Set([environmentId]), true);

    expect(sentRefs).toEqual([
      [
        { _tag: "doc", key: "DOC-3", version: 2, section: "pricing" },
        { _tag: "record", key: "INV-14" },
        { _tag: "space", space: "sales", page: "pipeline" },
      ],
    ]);
  });
});
