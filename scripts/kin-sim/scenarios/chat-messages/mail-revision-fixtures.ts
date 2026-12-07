// @effect-diagnostics nodeBuiltinImport:off - produces an ephemeral tape for a seeded chat.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  KinChatStreamEvent,
  KinChoiceCardState,
  KinOrgsListResult,
  type KinWidget,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type { SimHandle, SimScenario, TapeEntry } from "../../types.ts";
import { sendCard } from "./choice-fixtures.ts";
import { at, method } from "./fixtures.ts";

const decodeOrgs = Schema.decodeUnknownSync(KinOrgsListResult);
const decodeEvent = Schema.decodeUnknownSync(KinChatStreamEvent);
const encodeEvent = Schema.encodeSync(KinChatStreamEvent);
const decodeChoice = Schema.decodeUnknownSync(KinChoiceCardState);

async function stageRevision(
  sim: SimHandle,
  update: (widget: KinWidget, state: KinChoiceCardState) => KinWidget,
) {
  const who = decodeOrgs(await sim.rpc("owner", "kin.orgs.list")).me[0];
  const { rules } = await sim.state();
  const baseline = rules.find(
    (rule) => rule.match.method === method && rule.action.kind === "replace",
  );
  if (who === undefined || baseline?.action.kind !== "replace")
    throw new Error("The mail timeline needs the owner's backlog rule");
  const initial = decodeEvent(baseline.action.value);
  if (initial._tag !== "backlog") throw new Error("Expected a chat backlog");
  const widget = initial.widgets[0];
  if (widget === undefined || widget.type !== "choice")
    throw new Error("Expected a mail card in the initial backlog");
  const next = update(widget, decodeChoice(widget.state));
  const payload = { chatId: widget.chatId };
  const request = {
    t: 0,
    conn: "mail-editor",
    id: "chat-subscribe",
    person: who.personId,
    method,
  };
  const entries: ReadonlyArray<TapeEntry> = [
    { ...request, kind: "request", payload },
    { ...request, kind: "item", payload: encodeEvent(initial) },
    { ...request, t: 1, kind: "item", payload: encodeEvent({ _tag: "widget", widget: next }) },
  ];
  using dir = NodeFS.mkdtempDisposableSync(NodePath.join(NodeOS.tmpdir(), "scchatmsg-mail-"));
  const path = NodePath.join(dir.path, "editor.ndjson");
  const header = { tape: 1, commit: "synthetic-fixture", seed: "lifecycle", recordedAt: at };
  NodeFS.writeFileSync(
    path,
    [header, ...entries].map((entry) => JSON.stringify(entry)).join("\n") + "\n",
    {
      flag: "wx",
      mode: 0o600,
    },
  );
  await sim.loadTape(path);
  await sim.setRules([
    { id: baseline.id, match: baseline.match, action: { kind: "tape" } },
    ...rules.filter((rule) => rule.id !== baseline.id),
  ]);
}

export function mailRevisionScene(
  name: string,
  title: string,
  scene: Parameters<typeof sendCard>[2],
  update: Parameters<typeof stageRevision>[1],
): SimScenario {
  const baseline = sendCard(name, title, scene);
  return {
    ...baseline,
    // A positive scale delivers the zero-time backlog while holding the revision until resume.
    clock: 0.000001,
    setup: async (sim) => {
      await baseline.setup?.(sim);
      await stageRevision(sim, update);
    },
  };
}
