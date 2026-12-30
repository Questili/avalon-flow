import { avalonBytesText } from "@t3tools/contracts/avalonHostCare";
import { AVALON_IMPORT_MAX_FILE_BYTES } from "@t3tools/contracts/avalonImport";

/** Said before the file is sent, in the host's own sentence. */
export const avalonImportTooBig = (bytes: number) =>
  bytes > AVALON_IMPORT_MAX_FILE_BYTES
    ? `The file is over ${avalonBytesText(AVALON_IMPORT_MAX_FILE_BYTES)}; Avalon Flow takes up to ${avalonBytesText(AVALON_IMPORT_MAX_FILE_BYTES)} at a time. Split it into smaller files and import each.`
    : null;

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
/** A file's bytes as the request carries them. */
export const avalonImportBase64 = (bytes: Uint8Array) => {
  const out: Array<string> = [];
  for (let index = 0; index < bytes.length; index += 3) {
    const [a, b, c] = [bytes[index]!, bytes[index + 1], bytes[index + 2]];
    const n = (a << 16) | ((b ?? 0) << 8) | (c ?? 0);
    out.push(
      B64[(n >> 18) & 63]! +
        B64[(n >> 12) & 63]! +
        (b === undefined ? "=" : B64[(n >> 6) & 63]!) +
        (c === undefined ? "=" : B64[n & 63]!),
    );
  }
  return out.join("");
};
