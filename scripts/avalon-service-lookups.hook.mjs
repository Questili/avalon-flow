// Loaded with `node --import` into the server by avalon-service-lookups.ts: writes down every
// optional service lookup, whether it found the service, and where it was asked for.
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";

const found = new Set();
const missed = new Map();
const source = "/apps/server/src/";

globalThis.avalonServiceLookup = {
  site: () => {
    const before = Error.stackTraceLimit;
    Error.stackTraceLimit = 25;
    const line = new Error().stack.split("\n").find((one) => one.includes(source));
    Error.stackTraceLimit = before;
    return line?.slice(line.indexOf(source) + source.length).replace(/:\d+\)?$/, "");
  },
  came: (service, site, hit) => {
    if (hit) found.add(service);
    else if (site) missed.set(`${service} ${site}`, { service, site });
  },
};
process.on("exit", () => {
  // The server's own child processes load this too; only it looks up hundreds.
  if (found.size > 20)
    NodeFS.writeFileSync(
      process.env.AVALON_SERVICE_LOOKUPS,
      JSON.stringify({ found: [...found], missed: [...missed.values()] }),
    );
});

const lookup =
  "export const serviceOption = service => withFiber(fiber => succeed(Context.getOption(fiber.context, service)));";
const watched = `export const serviceOption = service => {
  const site = globalThis.avalonServiceLookup.site();
  return withFiber(fiber => {
    const got = Context.getOption(fiber.context, service);
    globalThis.avalonServiceLookup.came(service.key, site, got._tag === "Some");
    return succeed(got);
  });
};`;
NodeModule.registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    if (!url.endsWith("/effect/dist/internal/effect.js")) return loaded;
    const text = Buffer.from(loaded.source).toString("utf8");
    if (!text.includes(lookup))
      throw new Error("Effect.serviceOption changed; update avalon-service-lookups.hook.mjs");
    return { ...loaded, source: text.replace(lookup, watched) };
  },
});
