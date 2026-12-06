import {
  KinChat,
  KinChatHistoryResult,
  KinOrgsListResult,
  type KinVisualCardState,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type { SimHandle, SimRule, SimScenario } from "../../types.ts";
import { backlogScene, chatScenario } from "./fixtures.ts";

export const visualTitle = "Print pickup schedule";
export const visualAttachment = "sim-print-pickup-html";

export function visualScene(
  name: string,
  title: string,
  scene: Pick<SimScenario, "covers" | "steps" | "settle"> & {
    readonly rules?: ReadonlyArray<SimRule>;
  },
) {
  return backlogScene(name, title, {
    ...scene,
    messages: [{ body: "" }],
    cards: [
      {
        row: 0,
        widget: {
          type: "visual",
          state: {
            title: visualTitle,
            height: 160,
            attachmentId: visualAttachment,
          } satisfies KinVisualCardState,
        },
      },
    ],
  });
}

export const visualHeading = "Thursday at the workshop";
export const visualLink = "Workshop collection notes";
export const visualAssetTitle = "Press pickup timeline";
export const exportTitle = "Draft cover swatch export";
export const exportButton = "Download swatch";
const decodeOrgs = Schema.decodeUnknownSync(KinOrgsListResult);
const decodeChat = Schema.decodeUnknownSync(KinChat);
const decodeHistory = Schema.decodeUnknownSync(KinChatHistoryResult);

async function postedVisual(sim: SimHandle, title: string, html: string) {
  const { orgs } = decodeOrgs(await sim.rpc("owner", "kin.orgs.list"));
  const chief = orgs[0]?.agents.find((item) => item.displayName === "Chief of staff");
  if (chief === undefined) throw new Error("Chief of staff is missing from the lifecycle seed");
  const direct = async () =>
    decodeChat(
      await sim.rpc("owner", "kin.chats.createDirect", {
        agentId: chief.agentId,
      }),
    );
  const find = async () => {
    const { chatId, lastSeq } = await direct();
    if (lastSeq === 0) return;
    const history = decodeHistory(
      await sim.rpc("owner", "kin.chat.history", {
        chatId,
        beforeSeq: lastSeq + 1,
        limit: 100,
      }),
    );
    for (const message of history.messages) {
      const embed = message.embeds?.find((item) => item._tag === "visual" && item.title === title);
      if (embed?._tag === "visual") return embed;
    }
  };
  const existing = await find();
  if (existing !== undefined) return existing;
  const [call] = await sim.agentSay({
    agent: "chief",
    person: "owner",
    say: `Show the workshop a visual titled “${title}”.`,
    reply: "Bring the signed proof to the counter first.",
    calls: [{ name: "kin_visual", arguments: { title, html, height: 150 } }],
  });
  if (call === undefined || call.error !== undefined)
    throw new Error(call?.error ?? "No visual tool result");
  const embed = await find();
  if (embed === undefined) throw new Error("The scripted visual did not land in chat history");
  return embed;
}

type StoredVisual = Pick<SimScenario, "covers" | "steps" | "settle"> & {
  readonly rules?: ReadonlyArray<SimRule>;
  readonly blockedHost?: boolean;
  readonly invalidExport?: boolean;
  readonly embed?: boolean;
  readonly sensitive?: boolean;
};

export function storedVisualScene(
  name: string,
  title: string,
  { blockedHost, invalidExport, embed, sensitive, rules, ...scene }: StoredVisual,
): SimScenario {
  const assetTitle = invalidExport
    ? exportTitle
    : blockedHost
      ? "Press pickup preview"
      : visualAssetTitle;
  const html = [
    `<section style="font:16px Georgia,serif;padding:12px"><strong>${visualHeading}</strong>`,
    "<p><b>3:30</b> Review the matte proof • <b>4:00</b> Collect the signed set</p>",
    invalidExport
      ? `<button type="button" id="save-swatch">${exportButton}</button><script>
          document.getElementById("save-swatch").addEventListener("click", () => {
            kin.save("swatch.svg", "These are plain paper-sample notes.", "image/svg+xml");
          });
        </script>`
      : blockedHost
        ? '<img src="https://print-previews.example/proof.png" alt="Print proof preview">'
        : `<a href="https://workshop-notes.example/collection">${visualLink}</a>`,
    "</section>",
  ].join("");
  const shell = chatScenario(name, title, scene);
  return {
    ...shell,
    setup: async (sim) => {
      const resource = await postedVisual(sim, assetTitle, html);
      const visual = { ...resource, ...(sensitive ? { sensitive: true as const } : {}) };
      const replay = backlogScene(name, title, {
        ...scene,
        ...(rules === undefined ? {} : { rules }),
        messages: embed
          ? [
              {
                body: `Bring the signed proof to the counter first.

\`\`\`kin_visual ${assetTitle}
fixture-press-visual
\`\`\``,
                embeds: [visual],
              },
            ]
          : [{ body: "" }],
        cards: embed ? [] : [{ row: 0, widget: { type: "visual", state: visual } }],
      });
      await replay.setup?.(sim);
    },
  };
}
