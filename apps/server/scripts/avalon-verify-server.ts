// The avalon-verify rig's server: the normal CLI, with fake vendors in front of Avalon's connections.
// The shipped server never loads this file, so nothing in a release can turn the fakes on.
//   AVALON_VERIFY_FAKE_MAIL=google:a@x.example,microsoft:b@x.example   fake mail accounts
//   AVALON_VERIFY_FAKE_TOOLS=1                                          the fake tool vendor
import { installAvalonDevFakes } from "../src/avalon/connections/DevFakes.ts";
import { avalonDevFakes } from "../src/avalon/connections/DevFakeVendors.ts";

installAvalonDevFakes(
  avalonDevFakes({
    mail: process.env.AVALON_VERIFY_FAKE_MAIL,
    tools: process.env.AVALON_VERIFY_FAKE_TOOLS === "1",
  }),
);

// As `src/bin.ts`: a closed output pipe drops the line instead of crashing the process.
process.stdout.on("error", () => {});
process.stderr.on("error", () => {});
const { runCliCommand } = await import("../src/binMain.ts");
await runCliCommand();
