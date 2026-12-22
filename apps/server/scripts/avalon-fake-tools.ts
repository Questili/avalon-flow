// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- a dev command's file and output.
// Sets what a dev server's fake vendor lists (AVALON_VERIFY_FAKE_TOOLS). Invented data only.
//   node scripts/avalon-fake-tools.ts <stateDir>/avalon-fake-tools.json set '{"tools":[{"name":"refund_payment","description":"…","verdicts":{"sendsMoney":"yes"}}]}'
//   node scripts/avalon-fake-tools.ts <file> calls          the calls the vendor got, as JSON
//   node scripts/avalon-fake-tools.ts <file> url            the address to connect it at
import * as NodeFS from "node:fs";

import { FAKE_TOOLS_URL, type FakeToolsState } from "../src/avalon/connections/FakeTools.ts";

const [path, command, json] = process.argv.slice(2);
const usage = "Usage: avalon-fake-tools.ts <fake.json> set '<json>' | calls | url";
if (path === undefined || command === undefined) {
  console.error(usage);
  process.exit(2);
}
const read = (): FakeToolsState =>
  NodeFS.existsSync(path) ? JSON.parse(NodeFS.readFileSync(path, "utf8")) : { tools: [] };

switch (command) {
  case "set": {
    if (json === undefined) {
      console.error("set needs the JSON for the tools.");
      process.exit(2);
    }
    const next = JSON.parse(json) as FakeToolsState;
    // The calls the vendor already got stay: a new tool list is the vendor changing, not a reset.
    NodeFS.writeFileSync(
      path,
      `${JSON.stringify({ ...next, calls: read().calls ?? [] }, null, 2)}\n`,
    );
    console.log(`${next.tools.length} tools`);
    break;
  }
  case "calls":
    console.log(JSON.stringify(read().calls ?? []));
    break;
  case "url":
    console.log(FAKE_TOOLS_URL);
    break;
  default:
    console.error(usage);
    process.exit(2);
}
