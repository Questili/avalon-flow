const errorKinds = new Set(["Error", "TypeError", "ReferenceError", "RangeError", "SyntaxError"]);

export function rememberWebCrash(
  error: unknown,
  version: string,
  storage: () => Pick<Storage, "setItem"> = () => globalThis.localStorage,
): void {
  try {
    const kind = error instanceof Error && errorKinds.has(error.name) ? error.name : "Error";
    const stack = error instanceof Error ? (error.stack ?? "").slice(0, 16_384) : "";
    // Exception text, route paths and full frame URLs can contain workspace data or tokens.
    const frameLines = stack.slice(stack.indexOf("\n") + 1);
    const frames = [
      ...frameLines.matchAll(/^\s*at [^\r\n]+\/assets\/([\w.-]+-[\w-]{8}\.js:\d+:\d+)/gm),
    ]
      .slice(0, 12)
      .map((match) => match[1]);
    storage().setItem(
      "kin:last-web-crash",
      [`Avalon Flow ${version}`, new Date().toISOString(), kind, ...frames].join("\n"),
    );
  } catch {
    // Storage must never break the recovery screen.
  }
}
