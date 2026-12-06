export async function withCleanup<A>(
  run: () => Promise<A>,
  cleanup: () => Promise<unknown>,
  onBoth: string,
): Promise<A> {
  const result = await Promise.resolve()
    .then(run)
    .then(
      (value) => ({ ok: true, value }) as const,
      (error: unknown) => ({ ok: false, error }) as const,
    );
  try {
    await cleanup();
  } catch (error) {
    if (!result.ok) throw new AggregateError([result.error, error], onBoth, { cause: error });
    throw error;
  }
  if (!result.ok) throw result.error;
  return result.value;
}
