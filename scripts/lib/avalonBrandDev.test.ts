// oxlint-disable effecttsgo/node-builtin-import -- reads test fixtures from the repository.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { assert, describe, it } from "@effect/vitest";

import { avalonBrandDevPlugin, makeAvalonBrandDev } from "./avalonBrandDev.ts";

const ROOT = NodePath.resolve(import.meta.dirname, "../..");
const read = (file: string) => NodeFS.readFileSync(NodePath.join(ROOT, file), "utf8");

describe("avalonBrandDev", () => {
  const brand = makeAvalonBrandDev(ROOT);

  it("serves the web app's text as the host's build has it", () => {
    const boot = brand.transform(
      "apps/web/src/lib/bootError.ts",
      read("apps/web/src/lib/bootError.ts"),
    );
    assert.include(boot, '"Avalon Flow failed to start"');
    assert.notInclude(boot, '"T3 Code failed to start"');
    const devices = brand.transform(
      "apps/web/src/connection/clientMetadata.ts",
      read("apps/web/src/connection/clientMetadata.ts"),
    );
    assert.include(devices, '"Avalon Flow Web"');
    const html = brand.transform("apps/web/index.html", "<title>T3 Code (Dev)</title>");
    assert.strictEqual(html, "<title>Avalon Flow (Dev)</title>");
  });

  it("keeps every screen: no Avalon-only switch, no tests, nothing outside the scopes", () => {
    assert.isUndefined(
      brand.transform(
        "apps/web/src/avalon/avalonWebOnly.ts",
        read("apps/web/src/avalon/avalonWebOnly.ts"),
      ),
    );
    assert.isUndefined(brand.transform("apps/web/src/a.test.ts", 'const a = "T3 Code";'));
    assert.isUndefined(brand.transform("apps/desktop/src/a.ts", 'const a = "T3 Code";'));
  });

  it("serves Avalon Flow's icons and install manifest", () => {
    assert.deepStrictEqual(
      brand.publicFile("/favicon.ico"),
      new Uint8Array(
        NodeFS.readFileSync(NodePath.join(ROOT, "branding/assets/apps/web/public/favicon.ico")),
      ),
    );
    assert.include(String(brand.publicFile("/manifest.webmanifest")), '"name": "Avalon Flow"');
    assert.isUndefined(brand.publicFile("/../package.json"));
    assert.isUndefined(brand.publicFile("/robots.txt"));
  });

  it("runs for dev and built dev unless AVALON_UNBRANDED_DEV is set", () => {
    const serve = { command: "serve" };
    const build = { command: "build" };
    assert.isTrue(avalonBrandDevPlugin({}).apply({}, serve));
    assert.isFalse(avalonBrandDevPlugin({}).apply({}, build));
    assert.isTrue(avalonBrandDevPlugin({ T3CODE_BUILT_DEV: "1" }).apply({}, build));
    assert.isFalse(avalonBrandDevPlugin({ AVALON_UNBRANDED_DEV: "1" }).apply({}, serve));
    assert.isFalse(avalonBrandDevPlugin({ VITEST: "true" }).apply({}, serve));
  });
});
