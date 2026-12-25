import { afterAll, afterEach } from "vite-plus/test";

// Vitest leaves the last isolated file's frame alive while other projects finish.
// Its connection runtime would keep polling for the primary host in the meantime.
afterAll(async () => {
  // Importing the registry in setup loads @effect/atom-react before files can mock it.
  const registry: { reset?: () => void } = (await import("../rpc/atomRegistry")).appAtomRegistry;
  // A file that mocks the registry holds no connection runtime to release.
  registry.reset?.();
});

// An overlay open as its test ends still closes for a moment, over the next one's page.
afterEach(() => {
  for (const one of document.querySelectorAll("[data-base-ui-portal][inert]")) one.remove();
});
