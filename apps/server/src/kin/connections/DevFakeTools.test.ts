import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ServerConfig } from "../../config.ts";
import { devFakeTools } from "./DevFakeTools.ts";
import { urlRefusal } from "./EgressGuard.ts";
import { FAKE_TOOLS_URL, makeFakeTools } from "./FakeTools.ts";

const withServer = (devUrl: URL | undefined) =>
  Layer.effect(
    ServerConfig,
    Effect.map(ServerConfig, (config) => ({ ...config, devUrl })),
  ).pipe(
    Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "kin-fake-tools-" })),
    Layer.provideMerge(NodeServices.layer),
    Layer.provideMerge(
      ConfigProvider.layer(ConfigProvider.fromUnknown({ KIN_DEV_FAKE_TOOLS: "1" })),
    ),
  );

it.effect("the fake vendor exists only on a dev server, and never loosens the guard", () =>
  Effect.gen(function* () {
    // An installed host has no dev URL: the flag alone turns nothing on.
    const installed = yield* devFakeTools.pipe(Effect.provide(withServer(undefined)));
    const dev = yield* devFakeTools.pipe(
      Effect.provide(withServer(new URL("http://127.0.0.1:5733"))),
    );
    assert.isUndefined(installed);
    assert.isDefined(dev);

    // The fake's own address passes the guard like any public one; this machine never does.
    assert.isUndefined(urlRefusal(new URL(FAKE_TOOLS_URL)));
    for (const loopback of [
      "http://127.0.0.1:4100/mcp",
      "https://127.0.0.1/mcp",
      "https://localhost/mcp",
      "https://[::1]/mcp",
      "https://10.0.0.5/mcp",
    ])
      assert.isDefined(urlRefusal(new URL(loopback)), loopback);

    // It answers only its own host; any other request goes where it would have gone.
    const passedOn: Array<string> = [];
    const fetch = makeFakeTools(`${process.cwd()}/no-such-fake-tools.json`).handle(
      async (input) => {
        passedOn.push(new Request(input).url);
        return new Response("not the fake", { status: 502 });
      },
    );
    const local = yield* Effect.promise(() => fetch("https://127.0.0.1/mcp"));
    assert.strictEqual(local.status, 502);
    assert.deepStrictEqual(passedOn, ["https://127.0.0.1/mcp"]);
  }),
);
