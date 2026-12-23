import { type KinDocFile } from "@t3tools/contracts";

import { kinFileSize } from "./kinFiles.ts";

/** A preview's file, sent as base64, as bytes a client can show or save. */
export function kinBase64Bytes(base64: string): Uint8Array {
  const binary = globalThis.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** A made file's one line: "PDF · 2 pages · 142 KB · QST/2026-27/008", or "Draft" before its number. */
export function kinDocFileLine(file: KinDocFile): string {
  const kind =
    file.mimeType === "application/pdf"
      ? "PDF"
      : (file.name.split(".").at(-1) ?? "File").toUpperCase();
  return [
    kind,
    file.pages === null ? null : file.pages === 1 ? "1 page" : `${file.pages} pages`,
    kinFileSize(file.bytes),
    file.draft ? "Draft" : file.number,
  ]
    .filter((part) => part !== null)
    .join(" · ");
}
