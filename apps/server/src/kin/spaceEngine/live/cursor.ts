// oxlint-disable effecttsgo/node-builtin-import -- synchronous AEAD sealing of opaque stream cursors.
import * as NodeCrypto from "node:crypto";

const PREFIX = "v1.";
const NONCE_BYTES = 12;
const TAG_BYTES = 12;
const PAYLOAD_BYTES = 8;

/**
 * Seals `(orgId, personId, seq)` into a random-looking cursor so non-owners cannot read global
 * sequence numbers or count hidden writes between two events. It opens only on the company's day
 * it was sealed on: a page away while the day turned reads again, as its dates moved.
 */
export interface LiveCursorCodec {
  readonly seal: (orgId: string, personId: string, today: string, seq: number) => string;
  readonly open: (
    orgId: string,
    personId: string,
    today: string,
    cursor: string,
  ) => number | undefined;
}

export const makeLiveCursorCodec = (
  secret: Buffer = NodeCrypto.randomBytes(32),
): LiveCursorCodec => {
  const aadOf = (...of: ReadonlyArray<string>) => Buffer.from(of.join("\0"), "utf8");

  return {
    seal: (orgId, personId, today, seq) => {
      const nonce = NodeCrypto.randomBytes(NONCE_BYTES);
      const plain = Buffer.alloc(PAYLOAD_BYTES);
      plain.writeBigUInt64BE(BigInt(Math.max(0, Math.trunc(seq))), 0);
      const cipher = NodeCrypto.createCipheriv("aes-256-gcm", secret, nonce, {
        authTagLength: TAG_BYTES,
      });
      cipher.setAAD(aadOf(orgId, personId, today));
      const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
      const tag = cipher.getAuthTag();
      return `${PREFIX}${Buffer.concat([nonce, encrypted, tag]).toString("base64url")}`;
    },
    open: (orgId, personId, today, cursor) => {
      if (!cursor.startsWith(PREFIX)) return undefined;
      try {
        const raw = Buffer.from(cursor.slice(PREFIX.length), "base64url");
        if (raw.length !== NONCE_BYTES + PAYLOAD_BYTES + TAG_BYTES) return undefined;
        const nonce = raw.subarray(0, NONCE_BYTES);
        const encrypted = raw.subarray(NONCE_BYTES, NONCE_BYTES + PAYLOAD_BYTES);
        const tag = raw.subarray(NONCE_BYTES + PAYLOAD_BYTES);
        const decipher = NodeCrypto.createDecipheriv("aes-256-gcm", secret, nonce, {
          authTagLength: TAG_BYTES,
        });
        decipher.setAAD(aadOf(orgId, personId, today));
        decipher.setAuthTag(tag);
        const plain = Buffer.concat([decipher.update(encrypted), decipher.final()]);
        const value = Number(plain.readBigUInt64BE(0));
        return Number.isSafeInteger(value) ? value : undefined;
      } catch {
        return undefined;
      }
    },
  };
};
