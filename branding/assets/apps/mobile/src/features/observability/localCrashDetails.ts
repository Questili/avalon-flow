import Constants from "expo-constants";
import { File, Paths } from "expo-file-system";
import type { ErrorUtils } from "react-native";

const file = () => new File(Paths.cache, "avalon-last-crash.txt");
const errorKinds = new Set(["Error", "TypeError", "ReferenceError", "RangeError", "SyntaxError"]);

export function rememberPhoneCrash(error: unknown): void {
  try {
    const version = Constants.expoConfig?.version ?? "unknown";
    const stack = error instanceof Error ? (error.stack ?? "").slice(0, 16_384) : "";
    const kind = error instanceof Error && errorKinds.has(error.name) ? error.name : "Error";
    // Keep only bundle offsets. Messages, file paths and function names can contain private data.
    const frames = [...stack.matchAll(/\b((?:index\.android\.bundle|main\.jsbundle):\d+:\d+)/g)]
      .slice(0, 12)
      .map((match) => match[1]);
    file().writeSync(
      [`Avalon Flow ${version}`, new Date().toISOString(), kind, ...frames].join("\n"),
    );
  } catch {
    // Best effort: the original crash handler still runs even without a writable cache.
  }
}

export function readLastPhoneCrash(): string | null {
  try {
    return file().textSync() || null;
  } catch {
    return null;
  }
}

export function installLocalCrashCapture(): void {
  const errors: ErrorUtils | undefined = Reflect.get(globalThis, "ErrorUtils");
  const previous = errors?.getGlobalHandler();
  if (!previous) return;
  errors?.setGlobalHandler((error, isFatal) => {
    if (isFatal) rememberPhoneCrash(error);
    previous(error, isFatal);
  });
}
