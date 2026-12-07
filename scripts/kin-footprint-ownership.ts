const globPattern = (glob: string) =>
  new RegExp(
    `^${glob
      .split(/(\*\*\/|\*\*|\*)/)
      .map((part) =>
        part === "**/"
          ? "(?:.*/)?"
          : part === "**"
            ? ".*"
            : part === "*"
              ? "[^/]*"
              : part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"),
      )
      .join("")}$`,
    "s",
  );
export const ownership = (patterns: readonly string[]) => {
  const globs = patterns.map(globPattern);
  return (file: string) => globs.some((pattern) => pattern.test(file));
};
