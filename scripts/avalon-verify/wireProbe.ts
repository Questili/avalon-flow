import * as NodeZlib from "node:zlib";

import type { Page } from "playwright-core";

/** permessage-deflate keeps its 32 KB window across a socket's messages (`server.ts`). */
const DEFLATE_WINDOW = 32 * 1024;

/**
 * About the bytes one message costs on a socket that compresses with context takeover: deflated
 * with the socket's previous 32 KB as its dictionary, less the 4-byte tail the extension drops.
 * Chrome's log only has the inflated text.
 */
function deflatedSize(payload: string, window: Buffer): number {
  const raw = Buffer.from(payload);
  const out = NodeZlib.deflateRawSync(raw, {
    windowBits: 15,
    ...(window.length === 0 ? {} : { dictionary: window }),
  });
  return Math.max(1, out.length - 4);
}

/** Count only what avalon-verify wire prints, without retaining the page's frames. */
export async function watchWire(page: Page, find?: string) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  const windows = new Map<string, Buffer>();
  const methods: Record<string, number> = {};
  const counts = { framesIn: 0, bytesIn: 0, deflatedIn: 0, requests: 0, methods, found: 0 };
  cdp.on("Network.webSocketFrameReceived", ({ requestId, response: { payloadData } }) => {
    const window = windows.get(requestId) ?? Buffer.alloc(0);
    counts.framesIn++;
    counts.bytesIn += Buffer.byteLength(payloadData);
    counts.deflatedIn += deflatedSize(payloadData, window);
    windows.set(
      requestId,
      Buffer.concat([window, Buffer.from(payloadData)]).subarray(-DEFLATE_WINDOW),
    );
    if (find !== undefined && payloadData.includes(find)) counts.found++;
  });
  cdp.on("Network.webSocketFrameSent", ({ response: { payloadData } }) => {
    if (!payloadData.includes('"_tag":"Request"')) return;
    counts.requests++;
    const method = /"_tag":"Request".*?"tag":"([^"]+)"/.exec(payloadData)?.[1];
    if (method !== undefined) methods[method] = (methods[method] ?? 0) + 1;
  });
  return counts;
}
