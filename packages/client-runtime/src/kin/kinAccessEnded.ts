export const kinAccessEnded = <A>(emptyRows: A) => ({
  access: "ended" as const,
  value: emptyRows,
  live: false,
  savedAt: null,
});
