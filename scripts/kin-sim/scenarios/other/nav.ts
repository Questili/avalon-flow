import { otherWebProof } from "./proof-expectations.ts";
import { KinChatListEvent } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { replace } from "./list-variants.ts";
import { hang } from "./read-faults.ts";
import type { SimScenario } from "./types.local.ts";

const method = "kin.chats.subscribe";
const decode = Schema.decodeUnknownSync(Schema.Array(Schema.toCodecJson(KinChatListEvent)));
const open = {
  web: "/kin",
  phone: "Open Chats, then inspect the dock's Chats count",
};
const steps = [{ do: "tap", target: "Toggle main sidebar" }] as const;
export const navBadge = {
  id: "other.nav.unread-badge",
  webProof: otherWebProof("other.nav.unread-badge"),
  title: "Sidebar: Chats has nine unread messages",
  covers: ["web.kin-navigation.badge-destination"],
  as: "owner",
  open,
  steps,
  async setup(sim) {
    const events = decode(await sim.rpc("owner", method));
    const snapshot = events.find((item) => item._tag === "snapshot");
    if (!snapshot || snapshot.chats[0] === undefined) throw new Error("Expected a seeded chat");
    await sim.setRules([
      replace(method, {
        ...snapshot,
        chats: snapshot.chats.map((item, index) => ({ ...item, unread: index === 0 ? 9 : 0 })),
      }),
    ]);
  },
  settle: { text: "9 unread" },
} satisfies SimScenario;

export const navFilesNotReady = {
  id: "other.nav.files-not-ready",
  webProof: otherWebProof("other.nav.files-not-ready"),
  title: "Sidebar: Files is absent before the host's first files read",
  covers: ["web.kin-navigation.variant-on"],
  as: "owner",
  open,
  steps,
  rules: [hang("kin.files.list")],
  settle: { text: "Scheduled" },
} satisfies SimScenario;
