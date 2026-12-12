// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-fetch -- loopback Expo dev launcher adapter.
import * as NodeHttp from "node:http";
import { safePort } from "../kit/phone/device.ts";

export function useJavaScriptBundle(manifest: unknown, metro: number) {
  const value = manifest as { launchAsset?: { url?: unknown } };
  if (typeof value?.launchAsset?.url !== "string") throw new Error("No Expo launch asset");
  const asset = new URL(value.launchAsset.url);
  if (asset.origin !== `http://127.0.0.1:${metro}` || !asset.pathname.endsWith(".bundle"))
    throw new Error("Expo launch asset is not on the requested loopback Metro");
  asset.searchParams.delete("transform.bytecode");
  return { ...value, launchAsset: { ...value.launchAsset, url: asset.href } };
}

export function serveJavaScriptManifest(metro: number, port: number) {
  const manifestOrigin = `http://127.0.0.1:${metro}/`;
  return NodeHttp.createServer((request, response) => {
    if (request.method !== "GET" || request.url !== "/") {
      response.writeHead(404).end();
      return;
    }
    void (async () => {
      try {
        const upstream = await fetch(manifestOrigin, {
          headers: {
            accept: "application/expo+json",
            "expo-platform": "ios",
            "expo-protocol-version": "0",
          },
          redirect: "error",
          signal: AbortSignal.timeout(15_000),
        });
        if (!upstream.ok) throw new Error("Metro did not return a manifest");
        const manifest = useJavaScriptBundle(await upstream.json(), metro);
        response
          .writeHead(200, {
            "content-type": "application/expo+json",
            "expo-protocol-version": "0",
            "expo-sfv-version": "0",
          })
          .end(JSON.stringify(manifest));
      } catch {
        response.writeHead(502).end("Cannot read a JavaScript launch manifest from local Metro");
      }
    })();
  }).listen(port, "127.0.0.1");
}

if (import.meta.main) {
  const [metro, port] = process.argv.slice(2);
  if (!metro || !port) throw new Error("Usage: metro-manifest.ts <metro-port> <manifest-port>");
  serveJavaScriptManifest(safePort(metro), safePort(port));
}
