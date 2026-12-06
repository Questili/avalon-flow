import { readFault } from "./read-faults.ts";
import type { SimScenario } from "./types.local.ts";

const busy = readFault("kin.orgs.list", "busy");
export default {
  id: "other.kin-frame.no-host",
  title: "Chats: no connected server runs Avalon Flow",
  covers: ["web.kin-page-frame.empty-host-tag-none", "web.kin-navigation.loading-target-null"],
  as: "owner",
  open: {
    web: "/kin",
    phone: "Open Chats on a paired test server whose Avalon Flow probe reports disabled",
  },
  rules: [
    {
      ...busy,
      id: "other.host-reports-kin-disabled",
      action: {
        kind: "fail",
        error: {
          _tag: "KinChatError",
          reason: "disabled",
          message: "Avalon Flow is not enabled on this test server.",
        },
      },
    },
  ],
  settle: { text: "No server with Avalon Flow" },
} satisfies SimScenario;
