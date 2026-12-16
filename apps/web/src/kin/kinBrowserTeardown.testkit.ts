import { afterAll } from "vite-plus/test";
import { appAtomRegistry } from "../rpc/atomRegistry";

// Vitest leaves the last isolated file's frame alive while other projects finish.
// Its connection runtime would keep polling for the primary host in the meantime.
afterAll(() => appAtomRegistry.reset());
