// oxlint-disable effecttsgo/global-fetch, effecttsgo/node-builtin-import -- sends invented bytes to this isolated verify instance.
import * as NodeCrypto from "node:crypto";
import {
  AttachmentCreateUploadUrlResult,
  ChatAttachmentId,
  KinChat,
  KinChatHistoryResult,
  KinChatMembersResult,
  KinMessage,
  KinMessageId,
  KinOrgsListResult,
  type KinAttachment,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import sharp from "sharp";
import type { SimHandle } from "../../types.ts";
import { backlogRule } from "./fixtures.ts";

export const attachmentName = "Cover stock pickup notes.txt";
export const longName =
  "A very long filename for the clinic’s corrected paper proof schedule with customer markups and second-round corrections from both studio teams before the print-and-bind pickup on Thursday afternoon.txt";

const decodeUpload = Schema.decodeUnknownSync(AttachmentCreateUploadUrlResult);
const decodeOrgs = Schema.decodeUnknownSync(KinOrgsListResult);
const decodeChat = Schema.decodeUnknownSync(KinChat);
const decodeMembers = Schema.decodeUnknownSync(KinChatMembersResult);
const decodeMessage = Schema.decodeUnknownSync(KinMessage);
const decodeHistory = Schema.decodeUnknownSync(KinChatHistoryResult);

export async function madeUpFile(name: string) {
  if (name.endsWith(".png")) {
    const colors = name.startsWith("Vellum") ? ["#304256", "#eae2c5"] : ["#533129", "#e9b87e"];
    const svg = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240"><rect width="320" height="240" fill="${colors[0]}"/><rect x="58" y="15" width="204" height="210" rx="2" fill="${colors[1]}"/><path d="M85 54h150m-150 30h110m-110 60h150m-150 18h126" stroke="${colors[0]}" stroke-width="3"/><circle cx="197" cy="119" r="13" fill="${colors[0]}"/></svg>`,
    );
    return { name, mimeType: "image/png", buffer: await sharp(svg).png().toBuffer() };
  }
  if (name.endsWith(".pdf")) {
    const contents = "BT /F1 18 Tf 40 150 Td (Cover proofs ready on Thursday) Tj ET";
    const objects = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 360 220] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      `<< /Length ${contents.length} >>\nstream\n${contents}\nendstream`,
    ];
    let pdf = "%PDF-1.4\n";
    const offsets = objects.map((object, index) => {
      const offset = pdf.length;
      pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
      return offset;
    });
    const xref = pdf.length;
    pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return { name, mimeType: "application/pdf", buffer: Buffer.from(pdf) };
  }
  if (name.endsWith(".txt")) {
    return {
      name,
      mimeType: "text/plain",
      buffer: Buffer.from("Mockup Press\nCollect the cover proofs on Thursday.\n"),
    };
  }
  throw new Error(`Unsupported paper studio fixture: ${name}`);
}

export async function postAttachments(sim: SimHandle, names: ReadonlyArray<string>, body: string) {
  const who = "owner";
  const orgs = decodeOrgs(await sim.rpc(who, "kin.orgs.list"));
  const finance = orgs.orgs[0]?.agents.find((agent) => agent.displayName === "Finance");
  if (finance === undefined) throw new Error("The lifecycle seed must provide Finance");
  const { chatId, lastSeq } = decodeChat(
    await sim.rpc(who, "kin.chats.createDirect", { agentId: finance.agentId }),
  );
  const clientMessageId = `sim-files-${NodeCrypto.createHash("sha256")
    .update(JSON.stringify([names, body]))
    .digest("hex")
    .slice(0, 20)}`;
  if (lastSeq > 0) {
    const history = decodeHistory(
      await sim.rpc(who, "kin.chat.history", { chatId, beforeSeq: lastSeq + 1, limit: 100 }),
    );
    const existing = history.messages.find(
      (message) => message.clientMessageId === clientMessageId,
    );
    if (existing !== undefined) return existing;
  }
  const attachments: KinAttachment[] = [];
  for (const name of names) {
    const file = await madeUpFile(name);
    const type = file.mimeType === "image/png" ? "image" : "file";
    const descriptor = { name, mimeType: file.mimeType, sizeBytes: file.buffer.length };
    const upload = decodeUpload(
      await sim.rpc(who, "attachments.createUploadUrl", { type, ...descriptor }),
    );
    const response = await fetch(new URL(upload.relativeUrl, sim.server), {
      method: "POST",
      headers: { "content-type": file.mimeType },
      body: new Uint8Array(file.buffer),
      redirect: "error",
    });
    if (!response.ok)
      throw new Error(`The isolated host refused the invented file (${response.status})`);
    const id = ChatAttachmentId.make(upload.attachmentId);
    attachments.push(
      type === "image"
        ? { id, type, name, sizeBytes: descriptor.sizeBytes, mimeType: "image/png" }
        : { id, type, ...descriptor },
    );
  }
  return decodeMessage(
    await sim.rpc(who, "kin.messages.send", {
      chatId,
      body,
      clientMessageId,
      attachments,
    }),
  );
}

export async function showPostedAttachments(
  sim: SimHandle,
  id: string,
  rows: ReadonlyArray<KinMessage>,
) {
  const last = rows.at(-1);
  if (last === undefined || rows.some((row) => row.chatId !== last.chatId)) {
    throw new Error("The attachment proof needs messages from one chat");
  }
  await sim.setRules([
    backlogRule(id, last.chatId, {
      _tag: "backlog",
      messages: rows,
      widgets: [],
      lastSeq: last.seq,
      readSeq: last.seq,
    }),
  ]);
}

/**
 * Stages invented attachments as a shaped backlog instead of sending them for real, so the files
 * render only while this scenario's replace rule is armed. The bytes are uploaded (the host serves
 * them), but no message reaches the host, so the rules-off replay shows the ordinary chat.
 */
export async function stageAttachments(
  sim: SimHandle,
  id: string,
  specs: ReadonlyArray<{ readonly names: ReadonlyArray<string>; readonly body: string }>,
) {
  const who = "owner";
  const orgs = decodeOrgs(await sim.rpc(who, "kin.orgs.list"));
  const finance = orgs.orgs[0]?.agents.find((agent) => agent.displayName === "Finance");
  const viewer = orgs.me[0];
  if (finance === undefined || viewer === undefined)
    throw new Error("The lifecycle seed must provide Finance and the owner");
  const chat = decodeChat(
    await sim.rpc(who, "kin.chats.createDirect", { agentId: finance.agentId }),
  );
  const { members } = decodeMembers(
    await sim.rpc(who, "kin.chat.members", { chatId: chat.chatId }),
  );
  const human = members.find(
    ({ principal }) => principal._tag === "person" && principal.personId === viewer.personId,
  );
  if (human === undefined) throw new Error("The fixture chat must contain the owner");
  const createdAt = "2026-12-01T10:00:00.000Z";
  const rows: KinMessage[] = [];
  for (const [index, spec] of specs.entries()) {
    const attachments: KinAttachment[] = [];
    for (const name of spec.names) {
      const file = await madeUpFile(name);
      const type = file.mimeType === "image/png" ? "image" : "file";
      const descriptor = { name, mimeType: file.mimeType, sizeBytes: file.buffer.length };
      const upload = decodeUpload(
        await sim.rpc(who, "attachments.createUploadUrl", { type, ...descriptor }),
      );
      const response = await fetch(new URL(upload.relativeUrl, sim.server), {
        method: "POST",
        headers: { "content-type": file.mimeType },
        body: new Uint8Array(file.buffer),
        redirect: "error",
      });
      if (!response.ok)
        throw new Error(`The isolated host refused the invented file (${response.status})`);
      const attachmentId = ChatAttachmentId.make(upload.attachmentId);
      attachments.push(
        type === "image"
          ? { id: attachmentId, type, name, sizeBytes: descriptor.sizeBytes, mimeType: "image/png" }
          : { id: attachmentId, type, ...descriptor },
      );
    }
    rows.push({
      orgId: chat.orgId,
      chatId: chat.chatId,
      messageId: KinMessageId.make(`sim-${id}-${index + 1}`),
      seq: index + 1,
      author: { _tag: "human", personId: viewer.personId, memberId: human.memberId },
      authorRole: "owner",
      kind: "text",
      body: spec.body,
      attachments,
      intent: null,
      mentions: [],
      replyTo: null,
      widgetId: null,
      floorRunId: null,
      status: "posted",
      sentBy: null,
      createdAt,
      editedAt: null,
    });
  }
  await sim.setRules([
    backlogRule(id, chat.chatId, {
      _tag: "backlog",
      messages: rows,
      widgets: [],
      lastSeq: rows.length,
      readSeq: rows.length,
    }),
  ]);
  return rows;
}
