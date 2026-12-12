// oxlint-disable effecttsgo/node-builtin-import -- reads test fixtures from the repository.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { assert, describe, it } from "@effect/vitest";

import { kinBrandDevPlugin, makeKinBrandDev } from "./kinBrandDev.ts";

const ROOT = NodePath.resolve(import.meta.dirname, "../..");
const read = (file: string) => NodeFS.readFileSync(NodePath.join(ROOT, file), "utf8");

describe("kinBrandDev", () => {
  const brand = makeKinBrandDev(ROOT);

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

  it("keeps every screen: no Kin-only switch, no tests, nothing outside the scopes", () => {
    assert.isUndefined(
      brand.transform("apps/web/src/kin/kinWebOnly.ts", read("apps/web/src/kin/kinWebOnly.ts")),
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

  it("runs for dev and built dev unless KIN_UNBRANDED_DEV is set", () => {
    const serve = { command: "serve" };
    const build = { command: "build" };
    assert.isTrue(kinBrandDevPlugin({}).apply({}, serve));
    assert.isFalse(kinBrandDevPlugin({}).apply({}, build));
    assert.isTrue(kinBrandDevPlugin({ T3CODE_BUILT_DEV: "1" }).apply({}, build));
    assert.isFalse(kinBrandDevPlugin({ KIN_UNBRANDED_DEV: "1" }).apply({}, serve));
    assert.isFalse(kinBrandDevPlugin({ VITEST: "true" }).apply({}, serve));
  });
});
