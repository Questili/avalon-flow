// oxlint-disable-next-line effecttsgo/node-builtin-import -- Vite loads this config before Effect runtime initialization.
import * as NodeFS from "node:fs";
import type { OxlintConfig } from "vite-plus/lint";

// Cached test runs never invoke oxlint; reading these lists here makes Vite Task's auto-input
// tracker miss every server test cache entry whenever a file is registered or a mock is moved.
const readList = <T>(name: string, none: T): T =>
  process.env.T3_CACHED_TEST_INCLUDE === "1"
    ? none
    : (JSON.parse(NodeFS.readFileSync(new URL(name, import.meta.url), "utf8")) as T);

export const avalonOwnedCopyExcludes = readList<{ readonly avalonOwned: ReadonlyArray<string> }>(
  "./avalon-t3-footprint.json",
  { avalonOwned: [] },
).avalonOwned;

const legacyMocks = readList<Readonly<Record<string, Array<string>>>>(
  "./avalon-legacy-test-mocks.json",
  {},
);

// Avalon's own lint rules, spread into the root vite.config.ts overrides in place.
export const avalonLintOverrides = [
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
        "t3code/no-mock-soup-in-tests": "off",
        "t3code/avalon-mock-ceiling": ["error", { maxOccurrences: Number(count) }],
      },
    }),
  ),
  {
    files: [
      "apps/web/src/avalon/**/*.{ts,tsx}",
      "apps/mobile/src/features/chats/**/*.{ts,tsx}",
      "packages/client-runtime/src/avalon/**/*.{ts,tsx}",
    ],
    excludeFiles: [
      "**/*.{test,spec,bench,testkit,fixture,stories}.{ts,tsx}",
      "**/{test,testkit,testing,fixtures}/**",
    ],
    rules: { "t3code/avalon-untranslated-copy": "error" },
  },
  {
    // Lifted out of McpHttpServer, which this rule exempts: gates and visibility, no tool registered.
    files: ["apps/server/src/avalon/mcp/toolPolicy.ts"],
    rules: { "t3code/no-raw-mcp-registration": "off" },
  },
  {
    // A person's read applies `personSees` through a required `AvalonViewer`; docs/avalon/RULES.md.
    files: ["apps/server/src/avalon/**"],
    excludeFiles: ["**/*.{test,testkit}.ts"],
    rules: {
      "t3code/avalon-viewer-scoped-reads": "error",
      "t3code/avalon-owner-level": "error",
      "t3code/avalon-messages-to-people": "error",
    },
  },
  {
    // Files' items and bytes are read through the one rule for files (`fileOpen`), in Files itself.
    files: ["apps/server/src/avalon/**"],
    excludeFiles: [
      "**/*.{test,testkit}.ts",
      "apps/server/src/avalon/files/**",
      "apps/server/src/avalon/work/teamView.ts",
      "apps/server/src/avalon/persistence/migrations/**",
    ],
    rules: { "t3code/avalon-file-reads": "error" },
  },
  {
    // A failure's words come from client-runtime's avalon/avalonAnswers.ts; docs/avalon/RULES.md.
    files: [
      "packages/client-runtime/src/avalon/**",
      "apps/web/src/avalon/**",
      "apps/web/src/components/settings/Avalon*.tsx",
      "apps/mobile/src/features/chats/**",
    ],
    // Approvals (Face ID, keychain) and joining (before any Avalon answers) fail on the device.
    excludeFiles: [
      "**/*.test.{ts,tsx}",
      "packages/client-runtime/src/avalon/avalonAnswers.ts",
      "packages/client-runtime/src/avalon/avalonJoin.ts",
      "apps/mobile/src/features/chats/approvals/**",
    ],
    rules: { "t3code/avalon-failure-words": "error" },
  },
  {
    // The gate, the floor, the chat service and the turn's own reply are the floor's path.
    files: [
      "apps/server/src/avalon/lead/LevelGate.ts",
      "apps/server/src/avalon/floor/**",
      "apps/server/src/avalon/chat/AvalonChatService.ts",
      "apps/server/src/avalon/reply/AvalonReplyBridge.ts",
      "apps/server/src/avalon/mcp/AvalonChatToolkit.ts",
    ],
    rules: { "t3code/avalon-messages-to-people": "off" },
  },
  {
    // The server's own zone is no person's; a client's device zone is its viewer's.
    files: ["apps/server/src/avalon/**"],
    excludeFiles: ["**/*.{test,testkit}.ts"],
    rules: { "t3code/avalon-zoned-time": "error" },
  },
  {
    // Money, days, times and local hosts each have one source in contracts; docs/avalon/RULES.md.
    files: [
      "apps/server/src/avalon/**",
      "packages/client-runtime/src/avalon/**",
      "packages/contracts/src/avalon*.ts",
      "apps/web/src/avalon/**",
      "apps/web/src/components/settings/Avalon*.tsx",
      "apps/web/src/components/settings/ApprovalsSettings.tsx",
      "apps/mobile/src/features/chats/**",
    ],
    excludeFiles: [
      "**/*.{test,testkit}.{ts,tsx}",
      "packages/contracts/src/avalonCurrency.ts",
      "packages/contracts/src/avalonWhen.ts",
      "packages/contracts/src/avalonPeople.ts",
    ],
    rules: { "t3code/avalon-one-format": "error" },
  },
  {
    // An iPhone's engine lacks parts of `Intl` that Node and browsers have; using one closes the app.
    files: [
      "packages/client-runtime/src/avalon/**",
      "packages/client-runtime/src/avalon*.ts",
      "packages/contracts/src/avalon*.ts",
      "packages/shared/src/avalon*.ts",
      "apps/mobile/src/features/chats/**",
      "apps/mobile/src/lib/avalon*.{ts,tsx}",
    ],
    excludeFiles: ["**/*.{test,testkit}.{ts,tsx}"],
    rules: { "t3code/avalon-phone-intl": "error" },
  },
  {
    // The one place that answers "may act as owner" and "is the owner himself".
    files: ["apps/server/src/avalon/people/AvalonAccess.ts"],
    rules: { "t3code/avalon-owner-level": "off" },
  },
  {
    files: [
      "apps/server/src/avalon/work/projectSpine.ts",
      "apps/server/src/avalon/work/leadWork.ts",
      "apps/server/src/avalon/docs/leadDocs.ts",
      "apps/server/src/avalon/work/leadMoney.ts",
      "apps/server/src/avalon/work/owner*.ts",
      "apps/server/src/avalon/pulse/people.ts",
      "apps/server/src/avalon/pulse/checkIns.ts",
    ],
    rules: { "t3code/avalon-viewer-scoped-reads": ["error", { readModel: true }] },
  },
  {
    files: [
      "apps/server/src/avalon/**/rpcHandlers.ts",
      "apps/server/src/avalon/**/mcp.ts",
      "apps/server/src/avalon/**/mcp/**",
      "apps/server/src/avalon/mcp/**",
    ],
    excludeFiles: ["**/*.{test,testkit}.ts"],
    rules: { "t3code/avalon-viewer-scoped-reads": ["error", { transport: true }] },
  },
  {
    // Mobile chat alerts and confirmations go through components/ui/Dialog so Android renders themed Material 3 dialogs.
    files: ["apps/mobile/src/features/chats/**/*.{ts,tsx}"],
    excludeFiles: ["**/*.{test,spec,testkit}.{ts,tsx}"],
    rules: { "t3code/avalon-no-raw-alert": "error" },
  },
] satisfies NonNullable<OxlintConfig["overrides"]>;
