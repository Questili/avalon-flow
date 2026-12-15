// oxlint-disable-next-line effecttsgo/node-builtin-import -- Vite loads this config before Effect runtime initialization.
import * as NodeFS from "node:fs";
import type { OxlintConfig } from "vite-plus/lint";
import legacyMocks from "./kin-legacy-test-mocks.json" with { type: "json" };

// Cached test runs never invoke oxlint; reading kin-t3-footprint.json here makes Vite Task's
// auto-input tracker miss every server test cache entry whenever a file is registered.
export const kinOwnedCopyExcludes: ReadonlyArray<string> =
  process.env.T3_CACHED_TEST_INCLUDE === "1"
    ? []
    : (
        JSON.parse(
          NodeFS.readFileSync(new URL("./kin-t3-footprint.json", import.meta.url), "utf8"),
        ) as { readonly kinOwned: ReadonlyArray<string> }
      ).kinOwned;

// Kin's own lint rules, spread into the root vite.config.ts overrides in place.
export const kinLintOverrides = [
  {
    // The mobile replacement runs under the same native clock as its destination.
    files: ["branding/assets/apps/mobile/src/features/observability/localCrashDetails.ts"],
    rules: { "effecttsgo/global-date": "off" },
  },
  // Unlike upstream's file exclusions, a pre-sync suite cannot add even one more mock.
  ...Object.entries(legacyMocks).map<NonNullable<OxlintConfig["overrides"]>[number]>(
    ([count, files]) => ({
      files,
      rules: {
        "t3code/no-mock-soup-in-tests": ["error", { maxOccurrences: Number(count) }],
      },
    }),
  ),
  {
    files: [
      "apps/web/src/kin/**/*.{ts,tsx}",
      "apps/mobile/src/features/chats/**/*.{ts,tsx}",
      "packages/client-runtime/src/kin/**/*.{ts,tsx}",
    ],
    excludeFiles: [
      "**/*.{test,spec,bench,testkit,fixture,stories}.{ts,tsx}",
      "**/{test,testkit,testing,fixtures}/**",
    ],
    rules: { "t3code/kin-untranslated-copy": "error" },
  },
  {
    // Lifted out of McpHttpServer, which this rule exempts: gates and visibility, no tool registered.
    files: ["apps/server/src/kin/mcp/toolPolicy.ts"],
    rules: { "t3code/no-raw-mcp-registration": "off" },
  },
  {
    // A person's read applies `personSees` through a required `KinViewer`; docs/kin/RULES.md.
    files: ["apps/server/src/kin/**"],
    excludeFiles: ["**/*.{test,testkit}.ts"],
    rules: {
      "t3code/kin-viewer-scoped-reads": "error",
      "t3code/kin-owner-level": "error",
      "t3code/kin-messages-to-people": "error",
    },
  },
  {
    // Files' items and bytes are read through the one rule for files (`fileOpen`), in Files itself.
    files: ["apps/server/src/kin/**"],
    excludeFiles: [
      "**/*.{test,testkit}.ts",
      "apps/server/src/kin/files/**",
      "apps/server/src/kin/work/teamView.ts",
      "apps/server/src/kin/persistence/migrations/**",
    ],
    rules: { "t3code/kin-file-reads": "error" },
  },
  {
    // A failure's words come from client-runtime's kin/kinAnswers.ts; docs/kin/RULES.md.
    files: [
      "packages/client-runtime/src/kin/**",
      "apps/web/src/kin/**",
      "apps/web/src/components/settings/Kin*.tsx",
      "apps/mobile/src/features/chats/**",
    ],
    // Approvals (Face ID, keychain) and joining (before any Kin answers) fail on the device.
    excludeFiles: [
      "**/*.test.{ts,tsx}",
      "packages/client-runtime/src/kin/kinAnswers.ts",
      "packages/client-runtime/src/kin/kinApprovalPresentation.ts",
      "packages/client-runtime/src/kin/kinJoin.ts",
      "apps/mobile/src/features/chats/approvals/**",
    ],
    rules: { "t3code/kin-failure-words": "error" },
  },
  {
    // The gate, the floor, the chat service and the turn's own reply are the floor's path.
    files: [
      "apps/server/src/kin/lead/LevelGate.ts",
      "apps/server/src/kin/floor/**",
      "apps/server/src/kin/chat/KinChatService.ts",
      "apps/server/src/kin/reply/KinReplyBridge.ts",
      "apps/server/src/kin/mcp/KinChatToolkit.ts",
    ],
    rules: { "t3code/kin-messages-to-people": "off" },
  },
  {
    // The server's own zone is no person's; a client's device zone is its viewer's.
    files: ["apps/server/src/kin/**"],
    excludeFiles: ["**/*.{test,testkit}.ts"],
    rules: { "t3code/kin-zoned-time": "error" },
  },
  {
    // Money, days, times and local hosts each have one source in contracts; docs/kin/RULES.md.
    files: [
      "apps/server/src/kin/**",
      "packages/client-runtime/src/kin/**",
      "packages/contracts/src/kin*.ts",
      "apps/web/src/kin/**",
      "apps/web/src/components/settings/Kin*.tsx",
      "apps/web/src/components/settings/ApprovalsSettings.tsx",
      "apps/mobile/src/features/chats/**",
    ],
    excludeFiles: [
      "**/*.{test,testkit}.{ts,tsx}",
      "packages/contracts/src/kinCurrency.ts",
      "packages/contracts/src/kinWhen.ts",
      "packages/contracts/src/kinPeople.ts",
    ],
    rules: { "t3code/kin-one-format": "error" },
  },
  {
    // The one place that answers "may act as owner" and "is the owner himself".
    files: ["apps/server/src/kin/people/KinAccess.ts"],
    rules: { "t3code/kin-owner-level": "off" },
  },
  {
    files: [
      "apps/server/src/kin/work/crm.ts",
      "apps/server/src/kin/work/projectSpine.ts",
      "apps/server/src/kin/work/leadSpine.ts",
      "apps/server/src/kin/work/leadWork.ts",
      "apps/server/src/kin/work/leadDocs.ts",
      "apps/server/src/kin/work/leadClients.ts",
      "apps/server/src/kin/work/leadMoney.ts",
      "apps/server/src/kin/work/owner*.ts",
      "apps/server/src/kin/work/moneyViews.ts",
      "apps/server/src/kin/work/search.ts",
      "apps/server/src/kin/work/goals.ts",
      "apps/server/src/kin/pulse/people.ts",
      "apps/server/src/kin/pulse/checkIns.ts",
    ],
    rules: { "t3code/kin-viewer-scoped-reads": ["error", { readModel: true }] },
  },
  {
    files: [
      "apps/server/src/kin/**/rpcHandlers.ts",
      "apps/server/src/kin/**/mcp.ts",
      "apps/server/src/kin/**/mcp/**",
      "apps/server/src/kin/mcp/**",
    ],
    excludeFiles: ["**/*.{test,testkit}.ts"],
    rules: { "t3code/kin-viewer-scoped-reads": ["error", { transport: true }] },
  },
  {
    // Mobile chat alerts and confirmations go through components/ui/Dialog so Android renders themed Material 3 dialogs.
    files: ["apps/mobile/src/features/chats/**/*.{ts,tsx}"],
    excludeFiles: ["**/*.{test,spec,testkit}.{ts,tsx}"],
    rules: { "t3code/kin-no-raw-alert": "error" },
  },
] satisfies NonNullable<OxlintConfig["overrides"]>;
