#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- a dev CLI loading the phone's own code.
/**
 * A tap on a captured push, as the phone handles it: the push's payload goes through the phone
 * app's own `avalonNotificationRoute`, and this prints the screens it would open. No simulator.
 * Run as `node phoneTap.ts '<captured push JSON>'`; `avalon-verify push tap` calls it.
 */
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

// Its translation package loads React Native, whose Flow sources node can't read. A tap uses none.
const NO_PHONE = `data:text/javascript,${encodeURIComponent(`
  export const View = null, ActivityIndicator = null;
  export const StyleSheet = { create: (styles) => styles };
  export const Platform = { OS: "ios", select: (one) => one.ios ?? one.default };
  export const TurboModuleRegistry = { get: () => null, getEnforcing: () => ({}) };
`)}`;
// The phone's sources import without extensions (Metro resolves them); node needs the file.
NodeModule.registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "react-native") return { url: NO_PHONE, shortCircuit: true };
    try {
      return next(specifier, context);
    } catch (error) {
      if (!specifier.startsWith(".") || /\.[cm]?[jt]sx?$/.test(specifier)) throw error;
      for (const suffix of [".ts", ".tsx", "/index.ts"]) {
        try {
          return next(`${specifier}${suffix}`, context);
        } catch {}
      }
      throw error;
    }
  },
});

const PHONE_PUSH = NodePath.resolve(
  import.meta.dirname,
  "../../apps/mobile/src/features/chats/notifications/avalonPushPayload.ts",
);

interface Captured {
  readonly payload?: { readonly aps?: { readonly category?: string }; readonly body?: unknown };
  readonly data?: { readonly body?: string; readonly category?: string };
}

const captured = JSON.parse(process.argv[2] ?? "{}") as Captured;
// Typed here, not imported: the phone's sources are outside this project's typecheck.
interface PhonePush {
  readonly AVALON_DEFAULT_ACTION_IDENTIFIER: string;
  readonly avalonNotificationRoute: (
    response: unknown,
  ) => { readonly paths: ReadonlyArray<string> } | null;
}
const { AVALON_DEFAULT_ACTION_IDENTIFIER, avalonNotificationRoute } = (await import(
  NodeURL.pathToFileURL(PHONE_PUSH).href
)) as PhonePush;
// iOS hands the app the payload's custom keys as `data`; Android's FCM data carries it as `body`.
const data = captured.payload?.body ?? captured.data?.body;
const category = captured.payload?.aps?.category ?? captured.data?.category;
const route = avalonNotificationRoute({
  actionIdentifier: AVALON_DEFAULT_ACTION_IDENTIFIER,
  notification: {
    date: 0,
    request: { identifier: "avalon-verify-tap", content: { data, categoryIdentifier: category } },
  },
});
console.log(JSON.stringify(route === null ? { opens: null } : { opens: route.paths }));
