/**
 * Runs one thing at a time: a call made while another is on its way does nothing and answers
 * undefined. A screen's own busy state can't say so to a second press in the same frame, which
 * still sees the screen as it was drawn before the first. Made once per screen, in `useState`.
 */
export function avalonOneAtATime() {
  let running = false;
  return async <A>(run: () => Promise<A>): Promise<A | undefined> => {
    if (running) return undefined;
    running = true;
    try {
      return await run();
    } finally {
      running = false;
    }
  };
}
